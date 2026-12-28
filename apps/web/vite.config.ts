import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// Served at /app/ on the same origin as the API. The service worker must stay at /app/sw.js: that's where the app it
// replaces registered one, and it's how people who visited before get the new version.
export default defineConfig({
  base: "/app/",
  // Nothing uses @lezer/common, but it doesn't say it's free of side effects, so it would ship anyway (7 KB gzipped).
  build: { rolldownOptions: { treeshake: { moduleSideEffects: (id) => !/@lezer.common/.test(id) } } },
  server: { port: +(process.env.PORT ?? 3001), proxy: { "/api": process.env.API ?? "http://localhost:4400" }, fs: { allow: ["../.."] } },
  resolve: { tsconfigPaths: true },
  plugins: [
    tailwindcss(),
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    react(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src/platform",
      filename: "sw.ts",
      injectRegister: false,
      injectManifest: { globPatterns: ["**/*.{js,css,html,png,svg,woff2}"] },
      manifest: {
        id: "/app/", start_url: "/app/", scope: "/app/", name: "Dynadoro", short_name: "Dynadoro",
        description: "Write your day like a note. It runs itself.",
        display: "standalone", background_color: "#0e0d0c", theme_color: "#0e0d0c",
        icons: [{ src: "icon.png", sizes: "512x512", type: "image/png" }],
      },
    }),
  ],
});
