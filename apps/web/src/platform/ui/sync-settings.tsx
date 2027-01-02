// Settings → Sync: sign in, unlock, the recovery key, add a device, your own server, delete. Rows for a shell Group.
import { Button } from "@dynadoro/ui/components/button";
import { Row } from "@dynadoro/ui/components/settings";
import { Sync } from "@dynadoro/sync";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLive } from "@/state/live";
import type { Inside } from "../index";
import { copyText } from "../links";
import { codeToKey, createReader, keyToCode, qr } from "../qr";

const FIELD = "h-9 min-w-0 rounded-md bg-tint/5 px-3 text-ink ring-1 ring-inset ring-line touch:h-11";
const ago = (t: number) => { const s = Math.round((Date.now() - t) / 1000); return s < 10 ? "just now" : s < 90 ? `${s}s ago` : `${Math.round(s / 60)}m ago`; };
const HIDE_AFTER = 60_000;

export function syncSettings(p: Inside) {
  const { sync } = p, unreachable = () => p.say("Couldn’t reach the sync server.");
  return function SyncSettings() {
    const v = useLive(sync.view), stray = useLive(p.stray);
    const a = v.account;
    return (
      <>
        {stray && <Stray p={p} code={stray} />}
        <DisplayName p={p} />
        {!a ? <SignIn p={p} /> : v.locked ? <Locked p={p} email={a.email} /> : <SignedIn p={p} />}
        <Server p={p} />
      </>
    );
  };

  function DisplayName({ p }: { p: Inside }) {
    const saved = String(p.core.state.settings.displayName ?? "");
    const [text, setText] = useState(saved);
    useEffect(() => { setText(saved); }, [saved]);
    const save = () => {
      const next = text.replace(/[\r\n\t]+/g, " ").trim().slice(0, 40);
      setText(next);
      if (next !== saved) p.core.dispatch({ do: "set", settings: { displayName: next } });
    };
    return (
      <Row name="Your name" sub="Shown on shared pages. Never taken from your email." htmlFor="sync-display-name">
        <input id="sync-display-name" className={`${FIELD} w-52 phone:w-full`} value={text} maxLength={40} placeholder="Add your name"
          onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} autoComplete="name" />
      </Row>
    );
  }

  function SignIn({ p }: { p: Inside }) {
    const v = useLive(sync.view), standalone = useLive(p.device.view).installed, [busy, setBusy] = useState(false), [code, setCode] = useState("");
    if (!v.available) return <Row name="Sync isn’t available here" sub="This copy of Dynadoro has no sync server, or you’re offline. Your pages stay in this browser." />;
    const go = async () => { setBusy(true); try { await p.signIn(); } catch { unreachable(); } setBusy(false); };
    return (
      <>
        <Row name="Sync across your devices" sub={`Optional. Your pages are encrypted before they leave this device. ${Sync.trialWords(v.prices)}`}>
          <Button look="primary" disabled={busy} onClick={() => void go()}>Sign in with Google</Button>
        </Row>
        {standalone && v.waiting && (
          <Row name="Signed in, but still seeing this?" sub="If Google brought you back to the browser instead of the app, copy the code it shows and paste it here." stack>
            <form className="flex w-full gap-2" onSubmit={(e) => { e.preventDefault(); void p.finishSignIn(code.trim()); }}>
              <input className={`${FIELD} flex-1`} value={code} onChange={(e) => setCode(e.target.value)} aria-label="Sign-in code" autoComplete="off" spellCheck={false} />
              <Button type="submit" disabled={!code.trim()}>Finish</Button>
            </form>
          </Row>
        )}
      </>
    );
  }

  function Stray({ p, code }: { p: Inside; code: string }) {
    return (
      <Row name="This sign-in was started somewhere else" sub="If that was the Dynadoro app on this device, copy this code, open the app, and paste it in Settings, Sync. It works once, for five minutes, and only there.">
        <span className="flex gap-2">
          <Button look="primary" onClick={() => void copyText(code).then(() => p.say("Code copied."), () => p.say("Your browser didn’t allow copying. Try again."))}>Copy code</Button>
          <Button look="quiet" onClick={() => p.stray.set(null)}>Close</Button>
        </span>
      </Row>
    );
  }

  function Locked({ p, email }: { p: Inside; email: string }) {
    const [text, setText] = useState(""), [scan, setScan] = useState(false), [wrong, setWrong] = useState(false), [busy, setBusy] = useState(false);
    const unlock = async (key: string) => {
      setBusy(true); setWrong(false);
      try { const ok = await sync.act((c) => c.enterKey(codeToKey(key) ?? key)); if (ok) p.say("Unlocked. Your pages are on their way."); else setWrong(true); }
      catch { unreachable(); }
      setBusy(false);
    };
    return (
      <>
        <Row name="Enter your recovery key" sub={<>Signed in as {email}. On your other device, open Settings, Sync and choose Add a device, then scan its code. Or type the key.</>}>
          <span className="flex gap-2">
            {!!navigator.mediaDevices?.getUserMedia && <Button look="primary" onClick={() => setScan(!scan)} aria-expanded={scan}>{scan ? "Stop" : "Scan code"}</Button>}
            <Button look="quiet" onClick={() => void sync.act((c) => c.signOut())}>Sign out</Button>
          </span>
        </Row>
        {scan && <Scanner onKey={(k) => { setScan(false); void unlock(k); }} />}
        <form className="flex flex-wrap items-center gap-2 py-3" onSubmit={(e: FormEvent) => { e.preventDefault(); void unlock(text); }}>
          <input className={`${FIELD} flex-[1_1_220px] font-mono text-[13px]`} value={text} onChange={(e) => { setText(e.target.value); setWrong(false); }} aria-label="Recovery key" aria-invalid={wrong} aria-describedby={wrong ? "key-wrong" : undefined}
            placeholder="XXXX-XXXX-…" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
          <Button type="submit" disabled={busy || !text.trim()}>Unlock</Button>
          {wrong && <p id="key-wrong" role="alert" className="basis-full text-[12.5px] text-over">That key doesn’t open your pages.</p>}
        </form>
      </>
    );
  }

  function SignedIn({ p }: { p: Inside }) {
    const v = useLive(sync.view), a = v.account!, [show, setShow] = useState<"" | "key" | "code">(""), [sure, setSure] = useState(false);
    // "Synced 12s ago" has to stay true while it's on screen.
    const [, beat] = useState(0);
    useEffect(() => { const t = setInterval(() => beat((n) => n + 1), 5000); return () => clearInterval(t); }, []);
    // The key isn't left on a screen someone walked away from.
    useEffect(() => { if (!show) return; const t = setTimeout(() => setShow(""), HIDE_AFTER); return () => clearTimeout(t); }, [show]);
    useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(false), 4000); return () => clearTimeout(t); }, [sure]);
    const state = a.plan?.state === "ended" ? "Signed in." : v.error ? (v.error === "offline" ? "Offline. Changes send when you’re back." : v.error) : v.at ? `Synced ${ago(v.at)}.` : "Ready.";
    const key = sync.client.recoveryKey(), open = a.isNew || show === "key";
    return (
      <>
        <Row name={a.email} sub={state}><Button onClick={() => void sync.act((c) => c.signOut())}>Sign out</Button></Row>
        <Plan p={p} />
        <Row name="Add a device" sub="Sign in with Google on the new device, then scan a code from this one.">
          <Button look={a.isNew || show === "code" ? "plain" : "primary"} aria-expanded={show === "code"} onClick={() => setShow(show === "code" ? "" : "code")}>{show === "code" ? "Hide" : "Show code"}</Button>
        </Row>
        {show === "code" && (
          <div className="flex flex-wrap items-center gap-5 py-4">
            <Code text={keyToCode(key)} />
            <ol className="flex flex-[1_1_220px] list-decimal flex-col gap-2 pl-5 text-ink-2">
              <li>Open Dynadoro on the new device. On iPhone, use the app on your Home Screen.</li>
              <li>In Settings, Sync, sign in with the same Google account.</li>
              <li>Choose Scan code and point it here.</li>
            </ol>
            <p className="basis-full text-[12.5px] leading-snug text-muted">Only show this to your own devices. It hides itself in a minute.</p>
          </div>
        )}
        <Row name="Recovery key" sub={open ? "Save this somewhere safe. A new device needs it, and we can’t get it back for you." : "For signing in on another device."}>
          {open ? (
            <span className="flex gap-2">
              <Button look={a.isNew ? "primary" : "plain"} onClick={() => void copyText(key).then(() => p.say("Recovery key copied."), () => p.say("Your browser didn’t allow copying. Select the key and copy it."))}>Copy</Button>
              <Button onClick={() => { setShow(""); void sync.act((c) => c.savedKey()); }}>I’ve saved it</Button>
            </span>
          ) : <Button onClick={() => setShow("key")}>Show</Button>}
        </Row>
        {open && <code className="block py-3 font-mono text-[13px] leading-relaxed break-words text-ink select-text">{key}</code>}
        <Row name="Delete account" sub={`Removes the synced copy${a.plan?.customer ? " and cancels your subscription" : ""}. Pages on your devices stay.`}>
          <Button look="danger" onClick={() => { if (!sure) return setSure(true); setSure(false); void sync.act((c) => c.deleteAccount()).catch((e: Error & { status?: number }) => p.say(e.status ? `Nothing was deleted: ${e.message}.` : "Couldn’t reach the server.")); }}>{sure ? "Delete for good?" : "Delete…"}</Button>
        </Row>
      </>
    );
  }

  /** The trial, what's been paid for, or that sync has stopped. Nothing on a server that doesn't charge. */
  function Plan({ p }: { p: Inside }) {
    const plan = useLive(sync.view).account?.plan, [busy, setBusy] = useState(false), says = Sync.planWords(plan), cost = plan?.prices;
    if (!says) return null;
    const go = async (what: "year" | "month" | "manage") => {
      setBusy(true);
      try {
        const url = await sync.act((c) => (what === "manage" ? c.manage() : c.checkout(what)));
        if (p.openURL) p.openURL(url); else location.assign(url);
      }
      catch (e) { const x = e as Error & { status?: number }; if (x.status && x.status !== 401) p.say(`That didn’t work: ${x.message}.`); else unreachable(); }
      setBusy(false);
    };
    return (
      <Row name={says.title} sub={says.sub}>
        <span className="flex flex-wrap gap-2">
          {says.buy && cost && <Button look="primary" disabled={busy} onClick={() => void go("year")}>{cost.year} a year</Button>}
          {says.buy && cost && <Button disabled={busy} onClick={() => void go("month")}>{cost.month} a month</Button>}
          {says.manage && <Button look="quiet" disabled={busy} onClick={() => void go("manage")}>Manage</Button>}
        </span>
      </Row>
    );
  }

  function Server({ p }: { p: Inside }) {
    const v = useLive(sync.view), [text, setText] = useState(v.server);
    useEffect(() => setText(v.server), [v.server]);
    const save = () => {
      if (text.trim() === v.server) return;
      if (v.account) { p.say("Sign out before changing the server."); return setText(v.server); }
      void sync.act((c) => c.setServer(text.trim())).then((ok) => { if (ok) sync.recheck(); else { p.say("That needs to be an https address."); setText(v.server); } });
    };
    return (
      <Row name="Server" sub="Ours, or one you run yourself. Used for sync and new live links." htmlFor="sync-server">
        <input id="sync-server" type="url" inputMode="url" className={`${FIELD} w-64 phone:w-full`} value={text} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </Row>
    );
  }
}

/** Always dark on white, whatever the theme: that's what cameras read. */
function Code({ text }: { text: string }) {
  const m = qr(text), n = m.length + 8;
  return (
    <svg viewBox={`0 0 ${n} ${n}`} role="img" aria-label="A code for your new device to scan" shapeRendering="crispEdges" className="size-52 shrink-0 rounded-lg">
      <rect width={n} height={n} fill="#fff" />
      <path fill="#0e0d0c" d={m.flatMap((r, y) => r.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("")} />
    </svg>
  );
}

function Scanner({ onKey }: { onKey(key: string): void }) {
  const ref = useRef<HTMLVideoElement>(null), done = useRef(onKey), [say, setSay] = useState("Point it at the code on your other device.");
  done.current = onKey;
  useEffect(() => {
    let stream: MediaStream | undefined, over = false, timer: ReturnType<typeof setTimeout>;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } });
        const v = ref.current; if (over || !v) return stream.getTracks().forEach((t) => t.stop());
        v.srcObject = stream; await v.play();
        const read = await createReader();
        const look = async () => {
          if (over) return;
          const text = await read(v).catch(() => null), key = text && codeToKey(text);
          if (over) return;
          if (key) { over = true; navigator.vibrate?.(20); return done.current(key); }
          if (text) setSay("That’s a different kind of code. On your other device: Settings, Sync, Add a device.");
          timer = setTimeout(() => void look(), 200);
        };
        void look();
      } catch (e) {
        if (!over) setSay((e as Error).name === "NotAllowedError" ? "Dynadoro can’t use the camera. Allow it in your browser’s settings, or type the key below." : "There’s no camera to use here. Type the key below.");
      }
    })();
    return () => { over = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  return (
    <div className="flex flex-col items-center gap-3 py-4">
      <video ref={ref} muted playsInline aria-label="Camera" className="aspect-square w-full max-w-80 rounded-xl bg-black object-cover" />
      <p role="status" className="text-center text-muted">{say}</p>
    </div>
  );
}
