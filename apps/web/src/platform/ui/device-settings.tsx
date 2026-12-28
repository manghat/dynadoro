// Settings → This device: what rings here and when, the screen, installing, and where the pages are kept.
import { Button } from "@dynadoro/ui/components/button";
import { Row, SwitchRow } from "@dynadoro/ui/components/settings";
import { useEffect } from "react";
import { useLive } from "@/state/live";
import type { Inside } from "../index";

export function deviceSettings(p: Inside) {
  const { device, push } = p;
  return function DeviceSettings() {
    const v = useLive(device.view), far = useLive(push.view), closed = far.can === "yes" && far.on;
    useEffect(() => push.look(), []);
    const cant = far.can === "yes" ? "" : far.can === "none" ? " This server can’t ring a closed one." : far.can === "failed" ? " Your browser wouldn’t sign up to ring a closed one." : " A closed one can’t ring.";
    const rings = {
      on: closed ? "On, also when Dynadoro is closed." : `On, while Dynadoro is open${v.ios ? "" : " in a tab or as an app"}.${cant}`,
      ask: "A block’s end shows even when you’re looking at something else.",
      blocked: "Your browser is blocking them. Allow notifications for this site in its settings.",
      "needs-install": "On iPhone they need Dynadoro on your Home Screen. Until then it chimes while it’s on screen.",
      never: "This browser can’t show them. It chimes while Dynadoro is open.",
    }[v.notify];
    return (
      <>
        <Row name="Notifications" sub={rings}>{v.notify === "ask" && <Button look="primary" onClick={() => void device.askNotify()}>Turn on</Button>}</Row>
        {v.notify === "on" && far.can === "yes" && <SwitchRow name="Ring when it’s closed" sub="The server is told when your blocks end, never what they are." on={far.on} onChange={(on) => void push.setOn(on)} />}
        {v.wakeLock && <SwitchRow name="Keep the screen on in focus mode" sub="While a block runs. The chime needs the screen on, on a phone." on={v.prefs.awake} onChange={device.setAwake} />}
        {!v.installed && (v.canInstall
          ? <Row name="Install Dynadoro" sub="Its own icon and window. Works with no connection."><Button onClick={() => void device.install()}>Install</Button></Row>
          : v.ios && (
            <Row name="Put it on your Home Screen" stack sub="It opens full screen, works with no connection, and can show notifications.">
              <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-ink-2">
                <li>Tap <ShareIcon /> Share in the browser’s bar.</li>
                <li>Choose Add to Home Screen, then Add.</li>
                <li>Open Dynadoro from there. It starts empty: sign in under Sync to bring your pages.</li>
              </ol>
            </Row>
          ))}
        <Row name="Your pages" sub={v.kept ? "Kept in this browser, which has agreed not to clear them by itself." : "Kept in this browser. Clearing its site data clears them, so sync or export what matters."} />
      </>
    );
  };
}
const ShareIcon = () => <svg viewBox="0 0 24 24" width="17" height="17" className="mx-0.5 inline align-[-3px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 15V3.5M8 7l4-3.5L16 7M7 11H5.5v9.5h13V11H17" /></svg>;
