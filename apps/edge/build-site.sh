#!/bin/bash
# Puts the whole site together for the live server, in apps/edge/.assets-live: the launch page, and the web app at /app/.
# What vercel.json's buildCommand and headers do on Vercel. Then: bunx wrangler deploy
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=apps/edge/.assets-live
mkdir -p "$OUT"
# What only builds or previews the page stays behind.
rsync -a --delete --delete-excluded --exclude=/app --exclude=/demo.js --exclude=.gitignore --exclude='*.ts' --exclude='*.mjs' --exclude=tsconfig.json site/ "$OUT/"
bun run --cwd apps/web build --outDir ../edge/.assets-live/app --emptyOutDir
bun build site/demo.ts --minify --outfile "$OUT/demo.js"
node - "$OUT" <<'JS'
// The same headers as vercel.json, so there's one place to change them.
const fs = require("fs"), out = process.argv[2], v = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
const rules = v.headers.map((h) => [h.source.replace("(.*)", "*"), ...h.headers.map((x) => `  ${x.key}: ${x.key === "Content-Security-Policy" ? x.value.replace("connect-src 'self' https:", "connect-src 'self' https: wss:") : x.value}`)].join("\n"));
// The server's own address isn't for search engines; dynadoro.app is.
rules.push("https://dynadoro-edge.:account.workers.dev/*\n  X-Robots-Tag: noindex");
fs.writeFileSync(`${out}/_headers`, rules.join("\n\n") + "\n");
JS
