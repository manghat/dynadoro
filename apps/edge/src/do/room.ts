// RoomDO: 1 Durable Object per live link or view-only link (keyed by `rooms:<id>` or `views:<id>`).
// Enforces owner-hash checks on REST writes/deletes, 30-day idle expiry via DO Alarm, and notify-only hibernating WebSockets.
import { DurableObject } from "cloudflare:workers";
import { sha256b64u, timingSafeEqual } from "../crypto";
import { DAY, type Env, ROOM_IDLE } from "../types";
import {
  acceptHibernatingSocket,
  broadcastVersion,
  getSnapshot,
  handleSyncWsClose,
  handleSyncWsMessage,
  initSyncSchema,
} from "./sync-base";

export class RoomDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    initSyncSchema(ctx.storage.sql);
    ctx.setWebSocketAutoResponse?.(new WebSocketRequestResponsePair("ping", "pong"));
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
      return acceptHibernatingSocket(this.ctx, req, { kind });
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
    handleSyncWsMessage(ws, message);
  }

  override webSocketClose(): void {
    handleSyncWsClose();
  }

  override webSocketError(): void {
    handleSyncWsClose();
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
