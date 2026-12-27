import { defineConfig, devices } from "@playwright/test";
// The editor's own tests, on its own page (index.html here). `bunx playwright test -c e2e/editor`
const port = 3121;
export default defineConfig({
  testDir: ".", workers: 1, fullyParallel: false, timeout: 60_000, reporter: [["list"]], outputDir: "../../node_modules/.cache/editor-e2e",
  use: { baseURL: `http://localhost:${port}/app/e2e/editor/` },
  webServer: { command: `bunx vite dev --port ${port} --strictPort`, cwd: "../..", port, reuseExistingServer: false },
  projects: [
    { name: "desk", testIgnore: /phone/, use: { ...devices["Desktop Chrome"], viewport: { width: 1200, height: 900 } } },
    { name: "phone", testMatch: /phone|shots/, use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
    { name: "safari", testMatch: /keys/, use: { ...devices["Desktop Safari"], viewport: { width: 1200, height: 900 } } },
  ],
});
