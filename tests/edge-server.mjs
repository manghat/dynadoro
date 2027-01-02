// The Cloudflare server (apps/edge) behind the same createApp() as server/server.mjs, so the suites here can be run against
// either: `STORE=edge node --test tests/sync.test.mjs`. Each app is the real Worker, run by wrangler, with its own database
// and objects under DATA_DIR. Needs `bun install`.
import { createHash, createHmac } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const EDGE = fileURLToPath(new URL('../apps/edge/', import.meta.url)), require = createRequire(join(EDGE, 'package.json'));
const ID = { accounts: 'id', plans: 'account_id', trials: 'identity', sessions: 'token_hash', auth_codes: 'code_hash', server_meta: 'key', rate_limits: 'key' };
const SAID = { auth_codes: 'codes', server_meta: 'server', rate_limits: 'hits' }; // as server.mjs calls them
const running = new Map(), ahead = () => String(Math.round(Date.now() - performance.timeOrigin - performance.now()));

export async function createApp({ DATA_DIR: dir, ...vars }) {
  const { unstable_dev } = require('wrangler'), at = join(dir, 'edge'), was = running.get(dir), made = was?.made ?? new Map();
  await was?.worker.stop(); // started again: what's in memory goes, what's stored stays
  await mkdir(at, { recursive: true }); const site = join(at, 'site'); await mkdir(join(site, 'app'), { recursive: true }); await writeFile(join(site, 'app/index.html'), '<title>Dynadoro</title>');
  // The same settings as live, without the site's files.
  const settings = new Function(`return (${await readFile(join(EDGE, 'wrangler.jsonc'), 'utf8')})`)();
  const config = join(EDGE, `.wrangler-test-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
  const { routes: _r, env: _e, triggers: _t, vars: _v, ...kept } = settings;
  await writeFile(config, JSON.stringify({ ...kept, assets: { directory: site } }));
  let worker;
  try {
    worker = await unstable_dev(fileURLToPath(new URL('edge-clock.mjs', import.meta.url)), { config, persistTo: at, vars, logLevel: 'none', experimental: { disableExperimentalWarning: true } });
    running.set(dir, { worker, made });
    const url = `http://${worker.address}:${worker.port}`, files = async () => (await readdir(at, { recursive: true })).filter((f) => f.endsWith('.sqlite') && !f.endsWith('metadata.sqlite'));
    const open = async (fn) => { const f = (await files()).find((x) => x.includes('D1')), db = new DatabaseSync(join(at, f)); try { db.exec('PRAGMA busy_timeout = 3000'); return fn(db); } finally { db.close(); } };
    if (!was) {
      await fetch(`${url}/api/auth/redeem`, { method: 'POST', body: '{}' }); // the database's file is made when it's first asked
      for (const f of (await readdir(join(EDGE, 'migrations'))).sort()) { const sql = await readFile(join(EDGE, 'migrations', f), 'utf8'); await open((db) => db.exec(sql)); }
    }
    const rows = (t) => open((db) => db.prepare(`SELECT * FROM ${t}`).all());

    /** What each object has on disk. A file is called after its object's name, scrambled as Miniflare does it. An object nobody here made shows as “unknown”. */
    async function objects() {
      const names = new Map(), fileOf = (kind, name) => {
        const key = createHash('sha256').update(`${settings.name}-${kind}`).digest(), mac = (x) => createHmac('sha256', key).update(x).digest().subarray(0, 16), id = mac(name);
        return Buffer.concat([id, mac(id)]).toString('hex');
      };
      for (const [id, kind] of made) names.set(fileOf('RoomDO', `${kind}:${id}`), [kind, id]);
      for (const a of await rows('accounts')) names.set(fileOf('VaultDO', a.id), ['vaults', a.id]);
      const out = [];
      for (const f of await files()) {
        if (!/(Vault|Room)DO/.test(f)) continue;
        const db = new DatabaseSync(join(at, f), { readOnly: true, timeout: 3000 }); // the Worker may be writing
        try {
          if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'snapshot'").get()) continue;
          const r = db.prepare('SELECT * FROM snapshot').get(); if (!r) continue;
          const [kind, id] = names.get(f.slice(-71, -7)) ?? [f.includes('VaultDO') ? 'vaults' : 'unknown', f];
          out.push([kind, id, JSON.stringify({ data: r.data, version: r.version, owner: r.owner_hash, used: r.used_at })]);
        } finally { db.close(); }
      }
      return out;
    }
    return {
      async handler(req, res) {
        try {
          const body = []; for await (const c of req) body.push(c);
          const { host: _h, connection: _c, 'transfer-encoding': _t2, 'content-length': _l, ...headers } = req.headers;
          const got = await fetch(new URL(req.url, url), { method: req.method, headers: { ...headers, 'x-test-ahead': ahead() }, redirect: 'manual', ...(body.length ? { body: Buffer.concat(body) } : {}) }), text = Buffer.from(await got.arrayBuffer());
          const room = req.method === 'POST' && /^\/api\/(rooms|views)$/.exec(req.url); if (room && got.ok) made.set(JSON.parse(text).id, room[1]);
          const { 'content-encoding': _ce, 'content-length': _n, 'transfer-encoding': _x, connection: _k, ...back } = Object.fromEntries(got.headers);
          res.writeHead(got.status, back); res.end(text);
        } catch (e) { res.writeHead(599); res.end(String(e)); }
      },
      list: async (kind) => (/^(vaults|rooms|views)$/.test(kind) ? (await objects()).filter(([k]) => k === kind).map(([, id]) => id) : (await rows(kind)).map((r) => r[ID[kind]])),
      edit: (kind, fn) => open((db) => {
        for (const r of db.prepare(`SELECT * FROM ${kind}`).all()) { const { [ID[kind]]: id, ...had } = r, now = fn(had), set = Object.keys(now); db.prepare(`UPDATE ${kind} SET ${set.map((k) => `${k} = ?`).join(', ')} WHERE ${ID[kind]} = ?`).run(...set.map((k) => now[k]), id); }
      }),
      /** Everything stored, as [":kind:id", text]. */
      async stored() {
        const out = (await objects()).map(([kind, id, text]) => [`:${kind}:${id}`, text]);
        for (const t of Object.keys(ID)) for (const r of await rows(t)) out.push([`:${SAID[t] ?? t}:${r[ID[t]]}`, JSON.stringify(r)]);
        return out;
      },
      async close() { await worker.stop(); running.delete(dir); },
    };
  } catch (e) { await worker?.stop(); running.delete(dir); throw e; }
  finally { await rm(config, { force: true }); }
}
