// VaultDO: 1 Durable Object per account (SQLite snapshot + hibernating notify-only WebSockets).
// Handles REST GET/PUT/DELETE /api/vault and broadcasts { t: "ver", version } on writes.
import { DurableObject } from "cloudflare:workers";
import { sha256b64u } from "../crypto";
import type { Env } from "../types";
import {
  acceptHibernatingSocket,
  broadcastVersion,
  getAttachment,
  getSnapshot,
  handleSyncWsClose,
  handleSyncWsMessage,
  initSyncSchema,
} from "./sync-base";

export class VaultDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    initSyncSchema(ctx.storage.sql);
    ctx.setWebSocketAutoResponse?.(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const sql = this.ctx.storage.sql;

    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const accountId = url.searchParams.get("accountId") || "";
      const tokenHash = url.searchParams.get("tokenHash") || "";
      return acceptHibernatingSocket(this.ctx, req, {
        kind: "vault",
        accountId,
        tokenHash,
      });
    }

    if (url.pathname === "/revoke" && req.method === "POST") {
      const body = (await req.json()) as { tokenHash?: string };
      if (body.tokenHash) {
        for (const ws of this.ctx.getWebSockets()) {
          if (getAttachment(ws).tokenHash === body.tokenHash) {
            try { ws.close(1008, "signed out"); } catch { /* ignore */ }
          }
        }
      }
      return Response.json({});
    }

    if (url.pathname === "/exists" && req.method === "GET") {
      const snap = getSnapshot(sql);
      return Response.json({ exists: Boolean(snap) });
    }

    if (url.pathname === "/vault" && req.method === "GET") {
      const snap = getSnapshot(sql);
      if (!snap) return Response.json({ version: 0 });
      const v = Number(url.searchParams.get("v") || 0);
      if (v > 0 && v === snap.version) return Response.json({ version: snap.version });
      return Response.json({ version: snap.version, data: snap.data });
    }

    if (url.pathname === "/vault" && req.method === "PUT") {
      const body = (await req.json()) as { data: string; version: number };
      const expectVer = body.version | 0;
      const snap = getSnapshot(sql);
      if (!snap && expectVer > 0) return Response.json({ error: "gone" }, { status: 404 });
      const curVer = snap ? snap.version : 0;
      if (curVer !== expectVer) return Response.json({ version: curVer }, { status: 409 });
      const nextVer = curVer + 1;
      const now = Date.now();
      sql.exec(
        `INSERT INTO snapshot (id, data, version, owner_hash, used_at) VALUES (1, ?, ?, NULL, ?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, version = excluded.version, used_at = excluded.used_at`,
        body.data,
        nextVer,
        now,
      );
      broadcastVersion(this.ctx, nextVer);
      return Response.json({ version: nextVer });
    }

    if (url.pathname === "/vault" && req.method === "DELETE") {
      sql.exec("DELETE FROM snapshot;");
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(1000, "account deleted");
        } catch {
          // ignore
        }
      }
      return Response.json({});
    }

    // Internal one-shot migration endpoint (Upstash -> Cloudflare)
    if (url.pathname === "/migrate" && req.method === "POST") {
      const body = (await req.json()) as { data: string; version: number; usedAt?: number };
      // Never put an older copy over newer words (a second run after people have moved over).
      const have = getSnapshot(sql);
      if (have && have.version > (body.version | 0)) return Response.json({ error: "newer here", version: have.version }, { status: 409 });
      sql.exec(
        `INSERT INTO snapshot (id, data, version, owner_hash, used_at) VALUES (1, ?, ?, NULL, ?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, version = excluded.version, used_at = excluded.used_at`,
        body.data,
        body.version | 0,
        body.usedAt ?? Date.now(),
      );
      return Response.json({ ok: true });
    }

    // Diagnostics / internal verification
    if (url.pathname === "/stats" && req.method === "GET") {
      const snap = getSnapshot(sql);
      return Response.json({
        version: snap?.version ?? 0,
        mark: snap ? await sha256b64u(snap.data) : "",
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
}
