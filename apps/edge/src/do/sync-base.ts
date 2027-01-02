// Shared SQLite snapshot schema + Hibernating WebSocket notify-only helpers for VaultDO and RoomDO.
// Instant-sync protocol:
//   - Server -> client: { t: "hello", clientId, version }, { t: "ver", version }, { t: "pong" } / "pong"
//   - Client -> server: "ping" or { t: "ping" }
//   - All writes go over REST (PUT /api/vault, PUT /api/rooms/:id, PUT /api/views/:id); WS never mutates state.
import { randomId } from "../crypto";

export interface SocketMeta {
  clientId: string;
  kind: "vault" | "rooms" | "views";
  accountId?: string;
  tokenHash?: string;
}

export interface SnapshotRow {
  data: string;
  version: number;
  owner_hash: string | null;
  used_at: number;
}

export function initSyncSchema(sql: SqlStorage): void {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS snapshot (
      id         INTEGER PRIMARY KEY CHECK (id = 1),
      data       TEXT NOT NULL,
      version    INTEGER NOT NULL,
      owner_hash TEXT,
      used_at    INTEGER NOT NULL
    );
  `);
}

export function getSnapshot(sql: SqlStorage): SnapshotRow | null {
  const rows = sql.exec("SELECT data, version, owner_hash, used_at FROM snapshot WHERE id = 1").toArray();
  if (!rows.length) return null;
  const r = rows[0]!;
  return {
    data: String(r.data),
    version: Number(r.version),
    owner_hash: r.owner_hash == null ? null : String(r.owner_hash),
    used_at: Number(r.used_at),
  };
}

export function safeSend(ws: WebSocket, msg: unknown): void {
  try {
    ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
  } catch {
    // Socket already closing/closed; hibernation lifecycle handles cleanup.
  }
}

export function getAttachment(ws: WebSocket): SocketMeta {
  const raw = ws.deserializeAttachment() as Partial<SocketMeta> | null;
  return {
    clientId: raw?.clientId || "",
    kind: raw?.kind || "vault",
    accountId: raw?.accountId,
    tokenHash: raw?.tokenHash,
  };
}

export function broadcastVersion(ctx: DurableObjectState, version: number, except?: WebSocket, data?: string): void {
  const frame = JSON.stringify(data !== undefined ? { t: "ver", version, data } : { t: "ver", version });
  for (const ws of ctx.getWebSockets()) {
    if (ws !== except) safeSend(ws, frame);
  }
}

export function acceptHibernatingSocket(
  ctx: DurableObjectState,
  req: Request,
  meta: Omit<SocketMeta, "clientId">,
): Response {
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
  const full: SocketMeta = { ...meta, clientId: randomId(8) };
  ctx.acceptWebSocket(server, [full.kind]);
  server.serializeAttachment(full);

  const snap = getSnapshot(ctx.storage.sql);
  safeSend(server, {
    t: "hello",
    clientId: full.clientId,
    version: snap ? snap.version : 0,
  });

  const headers = new Headers();
  const proto = req.headers.get("sec-websocket-protocol");
  if (proto) {
    const first = proto.split(",")[0]?.trim();
    if (first && !first.startsWith("bearer.")) headers.set("sec-websocket-protocol", first);
  }
  return new Response(null, { status: 101, webSocket: client, headers });
}

export function handleSyncWsMessage(ws: WebSocket, message: string | ArrayBuffer): void {
  if (typeof message !== "string") return;
  if (message === "ping") {
    safeSend(ws, "pong");
    return;
  }
  let msg: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(message);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
    msg = parsed as Record<string, unknown>;
  } catch {
    return;
  }

  if (msg.t === "ping") {
    safeSend(ws, { t: "pong" });
    return;
  }

  safeSend(ws, { t: "err", code: 400, error: "unsupported" });
}

export function handleSyncWsClose(): void {
  // No-op: notify-only sockets carry no presence/peer state.
}
