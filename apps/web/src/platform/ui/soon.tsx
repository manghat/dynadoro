// The Settings rows come once the app is up, so they don't slow its first paint. Offline they come from the service worker.
import { useEffect, useState, type ComponentType } from "react";

export function soon(load: () => Promise<ComponentType>): { Rows: ComponentType; fetch(): void } {
  let C: ComponentType | null = null, coming: Promise<void> | null = null;
  const fetch = () => (coming ??= load().then((c) => { C = c; }, () => { coming = null; /* tried again when next shown */ }));
  return {
    fetch: () => void fetch(),
    Rows() {
      const [, came] = useState(false);
      useEffect(() => { let here = true; if (!C) void fetch().then(() => { if (here) came(true); }); return () => { here = false; }; }, []);
      return C ? <C /> : null;
    },
  };
}
