// Lightweight hibernating WebSocket channel for instant sync notifications.

export type WsTarget =
  | { kind: "vault"; server: string; token: string }
  | { kind: "rooms"; server: string; id: string }
  | { kind: "views"; server: string; id: string };

export type WsIncoming =
  | { t: "hello"; clientId: string; version: number }
  | { t: "ver"; version: number; data?: string }
  | { t: "peers"; count: number; left?: string }
  | { t: "here"; from: string; data: string }
  | { t: "pong" }
  | { t: "err"; code: number; error: string };

export interface WsChannel {
  readonly key: string;
  connected(): boolean;
  clientId(): string;
  send(msg: unknown): boolean;
  onMessage(fn: (msg: WsIncoming) => void): () => void;
  onState(fn: (connected: boolean) => void): () => void;
  onClose(fn: (code: number) => void): () => void;
  close(): void;
}

export type WebSocketCtor = new (url: string, protocols?: string | string[]) => WebSocket;

export function buildWsUrl(target: WsTarget): { url: string; protocols: string[] } {
  const base = target.server.replace(/\/+$/, "").replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
  const params = new URLSearchParams();
  params.set("kind", target.kind);
  const protocols = ["dynadoro"];

  if (target.kind === "vault") {
    if (target.token) protocols.push(`bearer.${target.token}`);
  } else {
    params.set("id", target.id);
  }

  return { url: `${base}/ws?${params.toString()}`, protocols };
}

export function wsTargetKey(target: WsTarget): string {
  if (target.kind === "vault") return `vault:${target.server}`;
  return `${target.kind}:${target.server}:${target.id}`;
}

export function createWsChannel(
  target: WsTarget,
  opts: { WebSocket?: WebSocketCtor; reconnectBaseMs?: number; reconnectMaxMs?: number } = {},
): WsChannel {
  const WS = opts.WebSocket ?? (typeof WebSocket !== "undefined" ? WebSocket : null);
  const baseMs = opts.reconnectBaseMs ?? 1000;
  const maxMs = opts.reconnectMaxMs ?? 30_000;
  const key = wsTargetKey(target);

  let ws: WebSocket | null = null;
  let closed = false;
  let isOpen = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let myClientId = "";

  const msgSubs = new Set<(msg: WsIncoming) => void>();
  const stateSubs = new Set<(connected: boolean) => void>();
  const closeSubs = new Set<(code: number) => void>();

  const emitState = (next: boolean) => {
    if (next === isOpen) return;
    isOpen = next;
    for (const fn of stateSubs) fn(next);
  };

  const scheduleReconnect = () => {
    if (closed || retryTimer) return;
    const delay = Math.min(maxMs, baseMs * Math.pow(2, attempt++));
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      connect();
    }, delay);
  };

  const connect = () => {
    if (closed || !WS) return;
    const { url, protocols } = buildWsUrl(target);
    try {
      ws = new WS(url, protocols);
    } catch {
      scheduleReconnect();
      return;
    }

    ws.addEventListener("open", () => {
      attempt = 0;
      emitState(true);
    });

    ws.addEventListener("message", (ev) => {
      if (typeof ev.data !== "string" || !ev.data.startsWith("{")) return;
      let parsed: WsIncoming;
      try {
        parsed = JSON.parse(ev.data) as WsIncoming;
      } catch {
        return;
      }
      if (parsed.t === "hello") {
        myClientId = parsed.clientId;
      }
      for (const fn of msgSubs) fn(parsed);
    });

    ws.addEventListener("close", (ev) => {
      ws = null;
      emitState(false);
      for (const fn of closeSubs) fn(ev.code);
      // 4004 = room gone, 1000 = account deleted: do not spin reconnect
      if (!closed && ev.code !== 4004 && ev.code !== 1000) scheduleReconnect();
    });

    ws.addEventListener("error", () => {
      // close event follows and handles backoff
    });
  };

  connect();

  return {
    key,
    connected: () => isOpen,
    clientId: () => myClientId,
    send(msg) {
      if (!ws || !isOpen) return false;
      try {
        ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
        return true;
      } catch {
        return false;
      }
    },
    onMessage(fn) {
      msgSubs.add(fn);
      return () => {
        msgSubs.delete(fn);
      };
    },
    onState(fn) {
      stateSubs.add(fn);
      return () => {
        stateSubs.delete(fn);
      };
    },
    onClose(fn) {
      closeSubs.add(fn);
      return () => {
        closeSubs.delete(fn);
      };
    },
    close() {
      closed = true;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      if (ws) {
        try {
          ws.close(1000, "client close");
        } catch {
          // ignore
        }
        ws = null;
      }
      emitState(false);
      msgSubs.clear();
      stateSubs.clear();
      closeSubs.clear();
    },
  };
}
