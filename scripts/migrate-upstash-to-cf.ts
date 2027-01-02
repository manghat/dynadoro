#!/usr/bin/env bun
/**
 * One-shot migration script: copies existing Upstash Redis data into Cloudflare D1 + Durable Objects.
 *
 * Strictly read-only against Upstash (only SCAN and GET are allowed).
 *
 * Copies:
 *   - D1: accounts, sessions, plans, trials, server_meta (secret)
 *   - VaultDO: vaults
 *   - RoomDO: rooms, views
 *
 * Usage:
 *   UPSTASH_REDIS_REST_URL=... UPSTASH_REDIS_REST_TOKEN=... \
 *   CF_EDGE_URL=https://edge.dynadoro.app MIGRATION_SECRET=... \
 *   bun scripts/migrate-upstash-to-cf.ts [--dry-run] [--backup <new-file>] [--sql-out <file>] [--d1-exec <db-name>]
 */
import { createHash } from "node:crypto";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const sqlOutIdx = process.argv.indexOf("--sql-out");
// Holds the server secret and email addresses: outside the repo unless you say where, and readable only by you.
let sqlOut = sqlOutIdx >= 0 ? resolve(process.argv[sqlOutIdx + 1]) : "";
// Every record as Upstash holds it, for going back. As private as the SQL file, and never written over an older one.
const backupIdx = process.argv.indexOf("--backup");
const backupOut = backupIdx >= 0 ? resolve(process.argv[backupIdx + 1]) : "";
const kept: Record<string, string> = {};
const d1ExecIdx = process.argv.indexOf("--d1-exec");
const d1ExecDb = d1ExecIdx >= 0 ? process.argv[d1ExecIdx + 1] : null;

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
const PREFIX = process.env.REDIS_PREFIX || "dyna";
const EDGE_URL = (process.env.CF_EDGE_URL || "").replace(/\/+$/, "");
const MIGRATION_SECRET = process.env.MIGRATION_SECRET || "";

if (!REDIS_URL || !REDIS_TOKEN) {
  console.error("Missing UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN");
  process.exit(1);
}
if (!dryRun && (!EDGE_URL || !MIGRATION_SECRET)) {
  console.error("Missing CF_EDGE_URL / MIGRATION_SECRET (or pass --dry-run)");
  process.exit(1);
}

const READ_ONLY_REDIS = new Set(["SCAN", "GET"]);

async function redis(...cmd: unknown[]): Promise<unknown> {
  const op = String(cmd[0] ?? "").toUpperCase();
  if (!READ_ONLY_REDIS.has(op)) {
    throw new Error(`Blocked non-read-only Redis command: ${op}`);
  }
  const res = await fetch(REDIS_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${REDIS_TOKEN}` },
    body: JSON.stringify(cmd),
  });
  const out = (await res.json()) as { result?: unknown; error?: string };
  if (!res.ok || out.error) throw new Error(`redis ${op}: ${out.error || res.status}`);
  return out.result;
}

async function listKind(kind: string): Promise<string[]> {
  const head = `${PREFIX}:${kind}:`;
  const keys = new Set<string>();
  let cursor = "0";
  do {
    const [next, found] = (await redis("SCAN", cursor, "MATCH", `${head}*`, "COUNT", 500)) as [string, string[]];
    cursor = String(next);
    for (const k of found) keys.add(k.slice(head.length));
  } while (cursor !== "0");
  return [...keys];
}

async function getRecord<T>(kind: string, key: string): Promise<T | null> {
  const raw = (await redis("GET", `${PREFIX}:${kind}:${key}`)) as string | null;
  if (raw == null) return null;
  kept[`${PREFIX}:${kind}:${key}`] = raw;
  return JSON.parse(raw) as T;
}

const wanted: Record<string, string> = {}; // what each copy should hold: version and fingerprint
const markOf = (data: string, version: number) => `${version | 0}:${createHash("sha256").update(data).digest("base64url")}`;
// `--local` rehearses against `wrangler dev` and its own database.
const d1Where = args.has("--local") ? ["--local", "--persist-to", process.env.D1_PERSIST || ".wrangler/state"] : ["--remote"];
const edgeDir = join(import.meta.dir, "../apps/edge"); // where wrangler.jsonc names the live database

const sqlStr = (v: string) => `'${v.replace(/'/g, "''")}'`;

async function postMigrate(body: Record<string, unknown>): Promise<{ ok?: boolean; skipped?: boolean }> {
  const res = await fetch(`${EDGE_URL}/api/internal/migrate`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${MIGRATION_SECRET}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`migrate ${String(body.target)} failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as { ok?: boolean; skipped?: boolean };
}

interface VerifyResponse {
  d1: {
    accounts: number;
    sessions: number;
    plans: number;
    trials: number;
    server_meta: number;
  };
  dos: {
    marks: Record<string, string>;
    vaultsFound: number;
    roomsFound: number;
    viewsFound: number;
    missingVaults: string[];
    missingRooms: string[];
    missingViews: string[];
  };
}

async function postVerify(payload: {
  vaultIds: string[];
  roomIds: string[];
  viewIds: string[];
}): Promise<VerifyResponse> {
  const res = await fetch(`${EDGE_URL}/api/internal/migrate/verify`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${MIGRATION_SECRET}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`migrate verify failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as VerifyResponse;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function main() {
  const stmts: string[] = [];
  const counts = {
    server_meta: 0,
    accounts: 0,
    sessions: 0,
    plans: 0,
    trials: 0,
    vaults: 0,
    rooms: 0,
    views: 0,
    skippedRooms: 0,
    skippedViews: 0,
  };

  // 1. Server HMAC signing secret
  const secret = await getRecord<string>("server", "secret");
  if (typeof secret === "string" && secret) {
    stmts.push(`INSERT OR REPLACE INTO server_meta (key, value) VALUES ('secret', ${sqlStr(secret)});`);
    counts.server_meta = 1;
  }

  // 2. Accounts
  const accountKeys = await listKind("accounts");
  for (const id of accountKeys) {
    const a = await getRecord<{ id: string; identity: string; email?: string; created?: number }>("accounts", id);
    if (!a) continue;
    stmts.push(
      `INSERT OR REPLACE INTO accounts (id, identity, email, created_at) VALUES (${sqlStr(a.id)}, ${sqlStr(a.identity)}, ${sqlStr(a.email || "")}, ${Math.floor(a.created || Date.now())});`,
    );
    counts.accounts++;
  }

  // 3. Sessions
  const sessionKeys = await listKind("sessions");
  for (const tokenHash of sessionKeys) {
    const s = await getRecord<{ account: string; seen: number }>("sessions", tokenHash);
    if (!s) continue;
    stmts.push(
      `INSERT OR REPLACE INTO sessions (token_hash, account_id, seen_at) VALUES (${sqlStr(tokenHash)}, ${sqlStr(s.account)}, ${Math.floor(s.seen || Date.now())});`,
    );
    counts.sessions++;
  }

  // 4. Plans
  const planKeys = await listKind("plans");
  for (const accountId of planKeys) {
    const p = await getRecord<{ trial: number; paid?: number; renews?: boolean; due?: boolean; customer?: boolean; asked?: number }>("plans", accountId);
    if (!p) continue;
    stmts.push(
      `INSERT OR REPLACE INTO plans (account_id, trial, paid, renews, due, customer, asked) VALUES (${sqlStr(accountId)}, ${Math.floor(p.trial || 0)}, ${Math.floor(p.paid || 0)}, ${p.renews ? 1 : 0}, ${p.due ? 1 : 0}, ${p.customer ? 1 : 0}, ${Math.floor(p.asked || 0)});`,
    );
    counts.plans++;
  }

  // 5. Trials
  const trialKeys = await listKind("trials");
  const defaultExpiry = Date.now() + 400 * 864e5;
  for (const identity of trialKeys) {
    const t = await getRecord<{ trial: number }>("trials", identity);
    if (!t) continue;
    stmts.push(
      `INSERT OR REPLACE INTO trials (identity, trial, expires_at) VALUES (${sqlStr(identity)}, ${Math.floor(t.trial || 0)}, ${defaultExpiry});`,
    );
    counts.trials++;
  }

  if (!dryRun) {
    sqlOut ||= join(await mkdtemp(join(tmpdir(), "dynadoro-migrate-")), "d1-migrate.sql");
    await writeFile(sqlOut, `${stmts.join("\n")}\n`, { encoding: "utf8", mode: 0o600 });
    await chmod(sqlOut, 0o600);
    console.log(`Wrote ${stmts.length} D1 statements to ${sqlOut}. It holds the server secret: delete it once the migration is done.`);
  }

  if (!dryRun && d1ExecDb && sqlOut) {
    const res = spawnSync("bunx", ["wrangler", "d1", "execute", d1ExecDb, ...d1Where, "--env=", "--yes", `--file=${sqlOut}`], {
      cwd: edgeDir,
      stdio: "inherit",
    });
    if (res.status !== 0) throw new Error(`wrangler d1 execute exited with ${res.status}`);
  }

  // 6. Vaults -> VaultDO
  const copiedVaultIds: string[] = [];
  const vaultKeys = await listKind("vaults");
  for (const accountId of vaultKeys) {
    const v = await getRecord<{ data: string; version: number; used?: number }>("vaults", accountId);
    if (!v || !v.data) continue;
    if (!dryRun) {
      await postMigrate({ target: "vault", accountId, data: v.data, version: v.version, usedAt: v.used || Date.now() });
      copiedVaultIds.push(accountId);
      wanted[`vaults:${accountId}`] = markOf(v.data, v.version);
    }
    counts.vaults++;
  }

  // 7. Rooms & Views -> RoomDO
  const copiedRoomIds: string[] = [];
  const copiedViewIds: string[] = [];
  for (const kind of ["rooms", "views"] as const) {
    const keys = await listKind(kind);
    for (const id of keys) {
      const r = await getRecord<{ data: string; version: number; owner?: string; used?: number }>(kind, id);
      if (!r || !r.data) continue;
      if (!dryRun) {
        const res = await postMigrate({
          target: kind,
          id,
          data: r.data,
          version: r.version,
          ownerHash: r.owner ?? null,
          usedAt: r.used || Date.now(),
        });
        if (res.skipped) {
          if (kind === "rooms") counts.skippedRooms++;
          else counts.skippedViews++;
          continue;
        }
        wanted[`${kind}:${id}`] = markOf(r.data, r.version);
        if (kind === "rooms") copiedRoomIds.push(id);
        else copiedViewIds.push(id);
      }
      counts[kind]++;
    }
  }

  if (backupOut) {
    await writeFile(backupOut, JSON.stringify(kept), { encoding: "utf8", mode: 0o600, flag: "wx" });
    console.log(`Backed up ${Object.keys(kept).length} records.`);
  }

  if (dryRun) {
    console.log(`[DRY RUN] Planned D1 statements: ${stmts.length} (skipped SQL write, wrangler d1 execute, DO copies, and remote verify)`);
    console.log("[DRY RUN] Planned migration counts:", counts);
    return;
  }

  console.log("Migration copy summary:", counts);

  // 8. Post-copy verification against Cloudflare Edge Worker
  const BATCH_SIZE = 50;
  let d1Counts: VerifyResponse["d1"] | null = null;
  const marks: Record<string, string> = {};
  let vaultsFound = 0;
  let roomsFound = 0;
  let viewsFound = 0;
  const missingVaults: string[] = [];
  const missingRooms: string[] = [];
  const missingViews: string[] = [];

  const vaultBatches = chunk(copiedVaultIds, BATCH_SIZE);
  const roomBatches = chunk(copiedRoomIds, BATCH_SIZE);
  const viewBatches = chunk(copiedViewIds, BATCH_SIZE);
  const totalBatches = Math.max(1, vaultBatches.length, roomBatches.length, viewBatches.length);

  for (let i = 0; i < totalBatches; i++) {
    const verify = await postVerify({
      vaultIds: vaultBatches[i] ?? [],
      roomIds: roomBatches[i] ?? [],
      viewIds: viewBatches[i] ?? [],
    });
    if (!d1Counts) d1Counts = verify.d1;
    Object.assign(marks, verify.dos.marks);
    vaultsFound += verify.dos.vaultsFound;
    roomsFound += verify.dos.roomsFound;
    viewsFound += verify.dos.viewsFound;
    missingVaults.push(...verify.dos.missingVaults);
    missingRooms.push(...verify.dos.missingRooms);
    missingViews.push(...verify.dos.missingViews);
  }

  console.log("Post-copy verification:", {
    d1: d1Counts,
    dos: {
      vaultsFound,
      roomsFound,
      viewsFound,
      missingVaultsCount: missingVaults.length,
      missingRoomsCount: missingRooms.length,
      missingViewsCount: missingViews.length,
    },
  });

  const mismatches: string[] = [];
  if (missingVaults.length > 0 || vaultsFound !== copiedVaultIds.length) {
    mismatches.push(`vaults mismatch: found ${vaultsFound}/${copiedVaultIds.length} (missing: ${missingVaults.join(", ")})`);
  }
  if (missingRooms.length > 0 || roomsFound !== copiedRoomIds.length) {
    mismatches.push(`rooms mismatch: found ${roomsFound}/${copiedRoomIds.length} (missing: ${missingRooms.join(", ")})`);
  }
  if (missingViews.length > 0 || viewsFound !== copiedViewIds.length) {
    mismatches.push(`views mismatch: found ${viewsFound}/${copiedViewIds.length} (missing: ${missingViews.join(", ")})`);
  }

  const differ = Object.keys(wanted).filter((k) => marks[k] !== wanted[k]);
  if (differ.length > 0) mismatches.push(`contents differ: ${differ.join(", ")}`);

  // Every row read back as the SQL it was sent as, and compared here (so no secret is put on a command line).
  if (d1ExecDb) {
    const sent = stmts.map((s) => /^INSERT OR REPLACE INTO (\w+) \(([^)]*)\) VALUES \((.*)\);$/s.exec(s)!);
    const tables = [...new Map(sent.map((m) => [m[1]!, m[2]!]))];
    const sql = tables.map(([t, cols]) => `SELECT '${t}' AS t, ${cols.split(", ").map((c) => `quote(${c})`).join(" || ', ' || ")} AS v FROM ${t}`).join("; ");
    const res = spawnSync("bunx", ["wrangler", "d1", "execute", d1ExecDb, ...d1Where, "--env=", "--yes", "--json", "--command", sql], { cwd: edgeDir, encoding: "utf8" });
    if (res.status !== 0) throw new Error("couldn't read the database back");
    const got = JSON.parse(res.stdout.slice(res.stdout.indexOf("["))) as { results: { t: string; v: string }[] }[];
    const held = new Set(got.flatMap((r) => r.results.map((x) => `${x.t}:${x.v}`)));
    const right = sent.filter((m) => held.has(`${m[1]}:${m[3]}`)).length;
    console.log(`Contents checked: ${right}/${stmts.length} database rows, ${Object.keys(wanted).length - differ.length}/${Object.keys(wanted).length} vaults and links.`);
    if (right !== stmts.length) mismatches.push(`database rows: ${right}/${stmts.length} match`);
  }

  if (d1ExecDb && d1Counts) {
    if (d1Counts.accounts < counts.accounts) {
      mismatches.push(`D1 accounts count ${d1Counts.accounts} < copied ${counts.accounts}`);
    }
    if (d1Counts.sessions < counts.sessions) {
      mismatches.push(`D1 sessions count ${d1Counts.sessions} < copied ${counts.sessions}`);
    }
    if (d1Counts.plans < counts.plans) {
      mismatches.push(`D1 plans count ${d1Counts.plans} < copied ${counts.plans}`);
    }
    if (d1Counts.trials < counts.trials) {
      mismatches.push(`D1 trials count ${d1Counts.trials} < copied ${counts.trials}`);
    }
    if (counts.server_meta > 0 && d1Counts.server_meta < counts.server_meta) {
      mismatches.push(`D1 server_meta count ${d1Counts.server_meta} < copied ${counts.server_meta}`);
    }
  }

  if (mismatches.length > 0) {
    throw new Error(`Migration verification failed:\n- ${mismatches.join("\n- ")}`);
  }

  console.log("Migration verification passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
