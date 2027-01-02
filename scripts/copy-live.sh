#!/bin/bash
# Copies every account, its pages and the shared links from Upstash to the live Cloudflare server, and checks the copy.
# Upstash is only read. Safe to run again: newer pages on Cloudflare are never replaced, it stops instead.
set -euo pipefail
cd "$(dirname "$0")/../apps/edge"
URL="https://dynadoro-edge.ashwinmanghat.workers.dev"
export WRANGLER_WRITE_LOGS=false
read -rp "KV_REST_API_URL (https://….upstash.io): " UPSTASH_REDIS_REST_URL
read -rsp "KV_REST_API_TOKEN (hidden as you paste): " UPSTASH_REDIS_REST_TOKEN; echo
export UPSTASH_REDIS_REST_URL UPSTASH_REDIS_REST_TOKEN
umask 077
DIR="$HOME/Library/Application Support/Tempo/backups/$(date +%Y%m%d-%H%M%S)-upstash"
mkdir -p "$DIR"

echo "Updating the live server…"
bunx wrangler deploy --env="" > "$DIR/deploy.log" 2>&1 || { tail -5 "$DIR/deploy.log"; exit 1; }

# A password for the copying route that only lasts as long as this does.
done_with_it() {
  rm -f "$DIR/load.sql"
  echo y | bunx wrangler secret delete MIGRATION_SECRET --env="" > /dev/null 2>&1 \
    && echo "Copying route closed." || echo "COULDN'T CLOSE THE COPYING ROUTE. Tell Claude."
}
trap done_with_it EXIT
MIGRATION_SECRET=$(openssl rand -hex 32); export MIGRATION_SECRET CF_EDGE_URL="$URL"
printf %s "$MIGRATION_SECRET" | bunx wrangler secret put MIGRATION_SECRET --env="" > /dev/null 2>&1

echo "Waiting for it to be ready…"
ok=0
for _ in $(seq 60); do
  code=$(curl -s -m 10 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H @<(echo "authorization: Bearer $MIGRATION_SECRET") -d '{}' "$URL/api/internal/migrate/verify" || true)
  if [ "$code" = 200 ]; then ok=$((ok + 1)); else ok=0; fi
  [ $ok -ge 5 ] && break
  sleep 1
done
[ $ok -ge 5 ] || { echo "The server never became ready. Nothing was copied."; exit 1; }

bun ../../scripts/migrate-upstash-to-cf.ts --backup "$DIR/upstash.json" --sql-out "$DIR/load.sql" --d1-exec dynadoro 2>&1 | tee "$DIR/copy.log"
echo "Saved in $DIR"
