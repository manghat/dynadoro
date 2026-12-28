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
      // Sounds and the big typeface are kept when they're first used (sw.ts), not on arrival.
      injectManifest: { globPatterns: ["**/*.{js,css,html,png,svg,woff2}"], globIgnores: ["fonts/Allo*", "icons/screen-*"] },
      manifest: {
        id: "/app/", start_url: "/app/", scope: "/app/", name: "Dynadoro", short_name: "Dynadoro", lang: "en", categories: ["productivity"],
        description: "Write your day like a note. It runs itself.",
        display: "standalone", background_color: "#0e0d0c", theme_color: "#0e0d0c",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          { src: "icons/mono-512.png", sizes: "512x512", type: "image/png", purpose: "monochrome" },
        ],
        shortcuts: [
          { name: "New plan", url: "./#/new?kind=plan", icons: [{ src: "icons/new-96.png", sizes: "96x96", type: "image/png" }] },
          { name: "Start today", url: "./#/start", icons: [{ src: "icons/start-96.png", sizes: "96x96", type: "image/png" }] },
        ],
        // Caught by the service worker (sw.ts): what's shared never goes to the server.
        share_target: { action: "share", method: "POST", enctype: "multipart/form-data", params: { title: "title", text: "text", url: "url" } },
      },
    }),
  ],
});
