// What sits between the shipped sync client and the network. The client notes each write in its own state before sending
// it, so it knows its own words when an answer is lost (docs/SYNC.md "When an answer is lost"). In the browser that state
// reaches the disk a moment later, not at once as with localStorage, so a write waits here until its note is saved:
// otherwise a tab killed on the way comes back not knowing the write was its own, and the words come back twice.
const TIMEOUT = 25_000;

export function createWire(o: {
  fetch: typeof fetch; /** False once another tab has taken over. */ allowed(): boolean;
  /** Resolves once the pages and the client's state are on disk. */ flush(): Promise<void>;
}): typeof fetch {
  const allow = () => { if (!o.allowed()) throw new TypeError("another tab is syncing"); };
  return (async (input: string, init: RequestInit = {}) => {
    allow();
    if (init.method === "PUT") { await o.flush().catch(() => {}); allow(); } // a full disk is no reason to stop sending
    const res = await o.fetch(input, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
    // The body too, so that a connection lost half way through counts as lost, and one that hangs ends.
    const body = await res.text();
    allow();
    return new Response(res.status === 204 ? null : body, { status: res.status, headers: res.headers });
  }) as typeof fetch;
}
