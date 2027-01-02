import { describe, expect, it } from "vitest";
import { buildWsUrl, createWsChannel, type WebSocketCtor } from "../src/ws";

class FakeWebSocket extends EventTarget {
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  closedCode: number | null = null;
  constructor(
    public url: string,
    public protocols?: string | string[],
  ) {
    super();
    FakeWebSocket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  receive(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: typeof data === "string" ? data : JSON.stringify(data) }));
  }
  send(data: string) {
    this.sent.push(data);
  }
  close(code = 1000) {
    this.readyState = 3;
    this.closedCode = code;
    this.dispatchEvent(new CloseEvent("close", { code }));
  }
}

describe("WebSocket channel", () => {
  it("builds wss/ws URLs with bearer subprotocol only and no token/pageId in query", () => {
    const v = buildWsUrl({ kind: "vault", server: "https://edge.dynadoro.app/", token: "tok_123" });
    expect(v.url).toBe("wss://edge.dynadoro.app/ws?kind=vault");
    expect(v.url).not.toContain("tok_123");
    expect(v.url).not.toContain("pageId");
    expect(v.protocols).toEqual(["dynadoro", "bearer.tok_123"]);

    const r = buildWsUrl({ kind: "rooms", server: "http://localhost:8787", id: "room_abc" });
    expect(r.url).toBe("ws://localhost:8787/ws?kind=rooms&id=room_abc");
    expect(r.protocols).toEqual(["dynadoro"]);

    const view = buildWsUrl({ kind: "views", server: "https://edge.dynadoro.app", id: "view_xyz" });
    expect(view.url).toBe("wss://edge.dynadoro.app/ws?kind=views&id=view_xyz");
    expect(view.protocols).toEqual(["dynadoro"]);
  });

  it("tracks connection state, hello, ver frames, and close without sending join", () => {
    FakeWebSocket.instances = [];
    const ch = createWsChannel(
      { kind: "vault", server: "https://edge.dynadoro.app", token: "tok" },
      { WebSocket: FakeWebSocket as unknown as WebSocketCtor, reconnectBaseMs: 20 },
    );
    const states: boolean[] = [];
    const versions: number[] = [];
    const hellos: Array<{ clientId: string; version: number }> = [];
    ch.onState((c) => states.push(c));
    ch.onMessage((m) => {
      if (m.t === "ver") versions.push(m.version);
      if (m.t === "hello") hellos.push({ clientId: m.clientId, version: m.version });
    });

    const sock = FakeWebSocket.instances[0]!;
    sock.open();
    expect(ch.connected()).toBe(true);
    expect(states).toEqual([true]);
    expect(sock.sent).toEqual([]);

    sock.receive({ t: "hello", clientId: "c1", version: 3 });
    expect(ch.clientId()).toBe("c1");
    expect(hellos).toEqual([{ clientId: "c1", version: 3 }]);

    sock.receive({ t: "ver", version: 4 });
    expect(versions).toEqual([4]);

    ch.close();
    expect(ch.connected()).toBe(false);
    expect(states).toEqual([true, false]);
    expect(sock.closedCode).toBe(1000);
    expect(sock.sent).toEqual([]);
  });
});
