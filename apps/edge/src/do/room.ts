// RoomDO: 1 Durable Object per live link or view-only link (keyed by `rooms:<id>` or `views:<id>`).
// Enforces owner-hash checks on REST writes/deletes, 30-day idle expiry via DO Alarm, and notify-only hibernating WebSockets.
import { DurableObject } from "cloudflare:workers";
import { sha256b64u, timingSafeEqual } from "../crypto";
import { DAY, type Env, ROOM_IDLE } from "../types";
import {
  acceptHibernatingSocket,
  broadcastVersion,
  getAttachment,
  getSnapshot,
  handleSyncWsMessage,
  initSyncSchema,
  safeSend,
} from "./sync-base";

const HERE_MAX_BYTES = 4096;
const HERE_MIN_INTERVAL_MS = 900;
const encoder = new TextEncoder();

export class RoomDO extends DurableObject<Env> {
  private lastHere = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    initSyncSchema(ctx.storage.sql);
    ctx.setWebSocketAutoResponse?.(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private broadcastPeers(except?: WebSocket, left?: string): void {
    const sockets = this.ctx.getWebSockets("rooms").filter((s) => s !== except);
    const frame = JSON.stringify(left ? { t: "peers", count: sockets.length, left } : { t: "peers", count: sockets.length });
    for (const ws of sockets) safeSend(ws, frame);
  }

  private async touchAlarm(usedAt: number): Promise<void> {
    await this.ctx.storage.setAlarm(usedAt + ROOM_IDLE);
  }

  private isExpired(usedAt: number): boolean {
    return Date.now() - usedAt > ROOM_IDLE;
  }

  private clearAll(): void {
    this.ctx.storage.sql.exec("DELETE FROM snapshot;");
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(4004, "gone");
      } catch {
        // ignore
      }
    }
  }

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const sql = this.ctx.storage.sql;

    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const snap = getSnapshot(sql);
      if (!snap || this.isExpired(snap.used_at)) {
        if (snap) this.clearAll();
        return Response.json({ error: "gone" }, { status: 404 });
      }
      const kind = url.searchParams.get("kind") === "views" ? "views" : "rooms";
      const res = acceptHibernatingSocket(this.ctx, req, { kind });
      if (kind === "rooms") this.broadcastPeers();
      return res;
    }

    if (url.pathname === "/room" && req.method === "POST") {
      const body = (await req.json()) as { data: string; ownerHash: string };
      const now = Date.now();
      sql.exec(
        `INSERT INTO snapshot (id, data, version, owner_hash, used_at) VALUES (1, ?, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, version = 1, owner_hash = excluded.owner_hash, used_at = excluded.used_at`,
        body.data,
        body.ownerHash,
        now,
      );
      await this.touchAlarm(now);
      return Response.json({ version: 1 });
    }

    if (url.pathname === "/room" && req.method === "GET") {
      const snap = getSnapshot(sql);
      if (!snap || this.isExpired(snap.used_at)) {
        if (snap) {
          this.clearAll();
          await this.ctx.storage.deleteAlarm();
        }
        return Response.json({ error: "gone" }, { status: 404 });
      }
      const now = Date.now();
      if (now - snap.used_at > DAY) {
        sql.exec("UPDATE snapshot SET used_at = ? WHERE id = 1", now);
        await this.touchAlarm(now);
      }
      const v = Number(url.searchParams.get("v") || 0);
      if (v > 0 && v === snap.version) return Response.json({ version: snap.version });
      return Response.json({ version: snap.version, data: snap.data });
    }

    if (url.pathname === "/room" && req.method === "PUT") {
      const body = (await req.json()) as { data: string; version: number; kind: "rooms" | "views"; bearerHash?: string };
      const snap = getSnapshot(sql);
      if (!snap || this.isExpired(snap.used_at)) {
        if (snap) {
          this.clearAll();
          await this.ctx.storage.deleteAlarm();
        }
        return Response.json({ error: "gone" }, { status: 404 });
      }
      if (body.kind === "views") {
        if (!snap.owner_hash || !body.bearerHash || !timingSafeEqual(body.bearerHash, snap.owner_hash)) {
          return Response.json({ error: "this link is view only" }, { status: 403 });
        }
      }
      const expectVer = body.version | 0;
      if (snap.version !== expectVer) return Response.json({ version: snap.version }, { status: 409 });
      const nextVer = snap.version + 1;
      const now = Date.now();
      sql.exec("UPDATE snapshot SET data = ?, version = ?, used_at = ? WHERE id = 1", body.data, nextVer, now);
      if (now - snap.used_at > DAY) await this.touchAlarm(now);
      broadcastVersion(this.ctx, nextVer, undefined, body.data);
      return Response.json({ version: nextVer });
    }

    if (url.pathname === "/room" && req.method === "DELETE") {
      const body = (await req.json()) as { bearerHash?: string };
      const snap = getSnapshot(sql);
      if (!snap || this.isExpired(snap.used_at)) {
        if (snap) {
          this.clearAll();
          await this.ctx.storage.deleteAlarm();
        }
        return Response.json({ error: "gone" }, { status: 404 });
      }
      if (!snap.owner_hash || !body.bearerHash || !timingSafeEqual(body.bearerHash, snap.owner_hash)) {
        return Response.json({ error: "only the person who made the link can end it" }, { status: 403 });
      }
      this.clearAll();
      await this.ctx.storage.deleteAlarm();
      return Response.json({});
    }

    if (url.pathname === "/migrate" && req.method === "POST") {
      const body = (await req.json()) as { data: string; version: number; ownerHash: string | null; usedAt: number };
      if (this.isExpired(body.usedAt)) return Response.json({ skipped: true });
      // Never put an older copy over newer words (a second run after people have moved over).
      const have = getSnapshot(sql);
      if (have && have.version > (body.version | 0)) return Response.json({ error: "newer here", version: have.version }, { status: 409 });
      sql.exec(
        `INSERT INTO snapshot (id, data, version, owner_hash, used_at) VALUES (1, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, version = excluded.version, owner_hash = excluded.owner_hash, used_at = excluded.used_at`,
        body.data,
        body.version | 0,
        body.ownerHash,
        body.usedAt,
      );
      await this.touchAlarm(body.usedAt);
      return Response.json({ ok: true });
    }

    if (url.pathname === "/stats" && req.method === "GET") {
      const snap = getSnapshot(sql);
      const active = snap && !this.isExpired(snap.used_at);
      return Response.json({
        version: active ? snap.version : 0,
        mark: active ? await sha256b64u(snap.data) : "",
        sockets: this.ctx.getWebSockets().length,
      });
    }

    return Response.json({ error: "not found" }, { status: 404 });
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message === "string" && message.startsWith("{")) {
      if (encoder.encode(message).length > HERE_MAX_BYTES) {
        safeSend(ws, { t: "err", code: 413, error: "too big" });
        return;
      }
      let msg: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = JSON.parse(message);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          msg = parsed as Record<string, unknown>;
        }
      } catch {
        return;
      }
      if (msg && msg.t === "here") {
        const meta = getAttachment(ws);
        if (meta.kind !== "rooms") {
          safeSend(ws, { t: "err", code: 403, error: "view only" });
          return;
        }
        if (typeof msg.data !== "string" || !msg.data.length) {
          safeSend(ws, { t: "err", code: 400, error: "invalid here" });
          return;
        }
        const now = Date.now();
        const prev = this.lastHere.get(meta.clientId) ?? 0;
        if (now - prev < HERE_MIN_INTERVAL_MS) {
          safeSend(ws, { t: "err", code: 429, error: "rate limited" });
          return;
        }
        this.lastHere.set(meta.clientId, now);
        const sockets = this.ctx.getWebSockets("rooms");
        if (sockets.length <= 1) return;
        const out = JSON.stringify({ t: "here", from: meta.clientId, data: msg.data });
        for (const other of sockets) {
          if (other !== ws) safeSend(other, out);
        }
        return;
      }
    }
    handleSyncWsMessage(ws, message);
  }

  override webSocketClose(ws: WebSocket): void {
    const meta = getAttachment(ws);
    this.lastHere.delete(meta.clientId);
    if (meta.kind === "rooms") this.broadcastPeers(ws, meta.clientId);
  }

  override webSocketError(ws: WebSocket): void {
    const meta = getAttachment(ws);
    this.lastHere.delete(meta.clientId);
    if (meta.kind === "rooms") this.broadcastPeers(ws, meta.clientId);
  }

  override async alarm(): Promise<void> {
    const snap = getSnapshot(this.ctx.storage.sql);
    if (!snap) return;
    if (this.isExpired(snap.used_at)) {
      this.clearAll();
      return;
    }
    await this.touchAlarm(snap.used_at);
  }
}
