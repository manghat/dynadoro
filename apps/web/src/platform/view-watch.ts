import { createWsChannel, Sync, type WsChannel } from "@dynadoro/sync";
import type { SharedPage } from "@/shell/ports";

export interface ViewWatchHandlers {
  onUpdate(got: { version: number; page: SharedPage }): void;
  onVersion(version: number): void;
  onEnded(): void;
  onState?(wsConnected: boolean): void;
}

export function watchView(code: string, h: ViewWatchHandlers): () => void {
  const link = Sync.readLink(code, "V");
  if (!link) return () => {};
  let closed = false;
  let ch: WsChannel | null = null;
  let latest = 0;

  void (async () => {
    try {
      const res = await fetch(`${link.s}/api/config`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (closed || !res.ok) return;
      const cfg = (await res.json()) as { ws?: boolean };
      if (closed || !cfg.ws) return;
      ch = createWsChannel({ kind: "views", server: link.s, id: link.r });
      ch.onState((connected) => {
        if (!closed) h.onState?.(connected);
      });
      ch.onClose((exitCode) => {
        if (!closed && exitCode === 4004) h.onEnded();
      });
      ch.onMessage((msg) => {
        if (closed) return;
        if (msg.t === "hello") {
          if (msg.version > latest) h.onVersion(msg.version);
          return;
        }
        if (msg.t === "ver") {
          if (msg.version <= latest) return;
          if (typeof msg.data === "string") {
            const ver = msg.version;
            void Sync.openView(code, msg.data).then(
              (page) => {
                if (closed || ver <= latest) return;
                latest = ver;
                h.onUpdate({ version: ver, page });
              },
              () => {
                if (!closed) h.onVersion(ver);
              },
            );
          } else {
            h.onVersion(msg.version);
          }
        }
      });
    } catch {
      // Fall back to polling in shared-view.tsx when config/WS is unavailable.
    }
  })();

  return () => {
    closed = true;
    ch?.close();
    ch = null;
  };
}
