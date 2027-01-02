// Lazy-loaded Mac-only Settings sections (0 KB added to web bundle):
// - Pages folder picker, Show in Finder, iCloud/disk status
// - Menu bar style, title toggle, popover style, global hotkey, native auto-update status
import type { Core, Settings } from "@dynadoro/core";
import { Button } from "@dynadoro/ui/components/button";
import { Row, Segments, SwitchRow } from "@dynadoro/ui/components/settings";
import { useLive } from "@/state/live";
import type { MacInside } from "../mac";

const BAR_STYLES = [
  ["clock", "Clock"],
  ["minutes", "Minutes"],
  ["pie", "Pie"],
  ["bar", "Bar"],
  ["dots", "Dots"],
  ["moon", "Moon"],
  ["face", "Face"],
  ["words", "Words"],
  ["icon", "Ring"],
] as const;

const CLOUD_MARKERS = [
  "CloudDocs",
  "Library/Mobile Documents",
  "Library/CloudStorage",
  "/Dropbox",
  "/OneDrive",
  "/Google Drive",
] as const;

export function macPagesSettings(mac: MacInside) {
  return function MacPagesSettings() {
    const d = useLive(mac.disk);
    const inCloud = CLOUD_MARKERS.some((marker) => d.folder.includes(marker));
    const display = d.display || "~/Dynadoro";
    const status = !d.ok && d.error
      ? d.error
      : inCloud
        ? `${display} · in cloud storage. A local folder like ~/Dynadoro avoids sync conflicts.`
        : display;
    return (
      <Row name="Pages folder" sub={status}>
        <span className="flex flex-wrap gap-2">
          <Button onClick={() => mac.chooseFolder()}>Change…</Button>
          <Button look="quiet" onClick={() => mac.reveal()}>Show in Finder</Button>
        </span>
      </Row>
    );
  };
}

export function macDeviceSettings(core: Core, mac: MacInside) {
  const put = (patch: Partial<Settings>) => {
    core.dispatch({ do: "set", settings: patch });
  };

  return function MacDeviceSettings() {
    const upd = useLive(mac.update);
    const st = core.state.settings;
    const ready = upd?.status === "available" || upd?.status === "downloading";
    const updTitle = upd ? (ready ? `Dynadoro ${upd.latest} is ready` : `Dynadoro ${upd.current}`) : "Updates";
    const updSub = upd?.error || (upd
      ? {
          idle: "Checks automatically once a day.",
          checking: "Checking…",
          current: "You have the latest version.",
          downloading: "Downloading. Dynadoro restarts by itself.",
          available: `You have ${upd.current}. Dynadoro restarts to update; your pages and timer carry over.`,
          error: "Couldn’t check for updates.",
        }[upd.status]
      : "Checks automatically once a day.");

    return (
      <>
        <Row stack name="Menu bar timer" find="menu bar style clock pie bar dots moon face words icon" sub="How a running block shows in the Mac menu bar.">
          <Segments
            label="Menu bar timer"
            value={String(st.barStyle ?? "clock")}
            options={BAR_STYLES.map(([k, l]) => [k, l])}
            onChange={(v) => put({ barStyle: v })}
          />
        </Row>
        <SwitchRow
          name="Show block name in menu bar"
          sub="Puts the current step next to the countdown."
          on={Boolean(st.barTitle)}
          onChange={(v) => put({ barTitle: v })}
        />
        <Row name="Menu bar panel" find="popover glass solid translucent" sub="Translucent matches macOS; solid keeps contrast steady.">
          <Segments
            label="Menu bar panel"
            value={String(st.popStyle ?? "glass")}
            options={[["glass", "Glass"], ["solid", "Solid"]]}
            onChange={(v) => put({ popStyle: v })}
          />
        </Row>
        <Row name="Global shortcut" sub="Opens the menu bar panel from any app.">
          <kbd className="rounded-md bg-tint/7 px-2.5 py-1 font-mono text-[13px] text-ink-2 ring-1 ring-inset ring-line">⌃⌥Space</kbd>
        </Row>
        <SwitchRow
          name="Check for updates automatically"
          sub="Downloads only when you choose Update."
          on={st.autoUpdate !== false}
          onChange={(v) => put({ autoUpdate: v })}
        />
        <Row name={updTitle} sub={updSub}>
          <span className="flex gap-2">
            {ready && upd?.page && (
              <Button look="quiet" onClick={() => mac.openURL(upd.page)}>What’s new</Button>
            )}
            <Button
              look={ready ? "primary" : "plain"}
              disabled={upd?.status === "checking" || upd?.status === "downloading"}
              onClick={() => (ready ? mac.installUpdate() : mac.checkUpdate())}
            >
              {upd?.status === "downloading" ? "Updating…" : ready ? "Update" : "Check now"}
            </Button>
          </span>
        </Row>
      </>
    );
  };
}
