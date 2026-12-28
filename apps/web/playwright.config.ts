import { basename, resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// `bun run e2e` runs Chromium on a desktop and a phone. E2E_ALL=1 adds WebKit and a tablet. One of them: --project=phone.
// E2E_BUILD=1 tests the real build instead of the dev server: the service worker and offline only exist there.
// Every worktree gets its own port, so a session never tests another one's code.
const tree = basename(resolve(import.meta.dirname, "../.."));
const port = +(process.env.E2E_PORT ?? 4600 + [...tree].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 300, 7));
const url = `http://localhost:${port}/app/`;
const serve = `--port ${port} --strictPort`;

const desktop = { viewport: { width: 1440, height: 900 } };
const { defaultBrowserType: _p, ...pixel } = devices["Pixel 7"];
const { defaultBrowserType: _i, ...iphone } = devices["iPhone 14"];
const phone = { width: 390, height: 844 };

export default defineConfig({
  testDir: "e2e",
  // These open bare pages (e2e/editor/, e2e/platform.html) that only the dev server has.
  testIgnore: process.env.E2E_BUILD ? ["editor-*.spec.ts", "platform.spec.ts"] : [],
  outputDir: "node_modules/.e2e",
  workers: 1,
  fullyParallel: false,
  reporter: "line",
  timeout: 30_000,
  use: { baseURL: url, trace: "retain-on-failure", timezoneId: "Asia/Kolkata", locale: "en-US" },
  projects: [
    { name: "desktop", use: { browserName: "chromium", ...desktop } },
    { name: "phone", use: { ...pixel, browserName: "chromium", viewport: phone } },
    ...(process.env.E2E_ALL ? [
      { name: "tablet", use: { browserName: "chromium" as const, viewport: { width: 820, height: 1180 }, hasTouch: true } },
      { name: "webkit", use: { browserName: "webkit" as const, ...desktop } },
      { name: "iphone", use: { ...iphone, browserName: "webkit" as const, viewport: phone } },
    ] : []),
  ],
  webServer: {
    command: process.env.E2E_BUILD ? `bunx vite build && bunx vite preview ${serve}` : `bunx vite dev ${serve}`,
    url,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
