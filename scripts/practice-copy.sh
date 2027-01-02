#!/bin/bash
# Backs up what Upstash holds and counts what a move would copy. Changes nothing, there or on Cloudflare.
# Asks for the key so it never lands in the shell's history.
set -euo pipefail
cd "$(dirname "$0")/.."
read -rp "KV_REST_API_URL (https://….upstash.io): " UPSTASH_REDIS_REST_URL
read -rsp "KV_REST_API_TOKEN (hidden as you paste): " UPSTASH_REDIS_REST_TOKEN; echo
export UPSTASH_REDIS_REST_URL UPSTASH_REDIS_REST_TOKEN
umask 077
DIR="${BACKUP_ROOT:-$HOME/Library/Application Support/Tempo/backups}/$(date +%Y%m%d-%H%M%S)-upstash"
mkdir -p "$DIR"
bun scripts/migrate-upstash-to-cf.ts --dry-run --backup "$DIR/upstash.json" 2>&1 | tee "$DIR/practice.log"
echo "Saved in $DIR"
