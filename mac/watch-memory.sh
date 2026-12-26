#!/usr/bin/env bash
# Logs the running Dynadoro's memory every few seconds, to match spikes with what you were doing.
#   mac/watch-memory.sh [seconds between samples] [hours]     log: ~/Library/Logs/dynadoro-memory.log
# Records sizes, the main window's size and whether Dynadoro is in front. Never page text or screenshots.
set -uo pipefail
EVERY="${1:-10}"; HOURS="${2:-4}"; LOG="$HOME/Library/Logs/dynadoro-memory.log"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/dynadoro-watch.XXXXXX")"
# A WebKit helper belongs to the app macOS holds "responsible" for it; windows come from the window list.
cat > "$TMP/probe.swift" <<'SWIFT'
import Cocoa
typealias F = @convention(c) (pid_t) -> pid_t
let f = unsafeBitCast(dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid"), to: F.self)
let app = pid_t(CommandLine.arguments[1])!
print(CommandLine.arguments.dropFirst(2).compactMap { pid_t($0) }.filter { f($0) == app }.map(String.init).joined(separator: " "))
var main = "none"
for w in CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
where (w["kCGWindowOwnerPID"] as? Int32) == app && (w["kCGWindowLayer"] as? Int) == 0 {
    let b = w["kCGWindowBounds"] as! [String: Double]
    if b["Height"]! > 200 && !(b["Height"] == 500 && b["Width"] == 500) { main = "\(Int(b["Width"]!))x\(Int(b["Height"]!))" }
}
print("window=\(main) front=\(NSWorkspace.shared.frontmostApplication?.processIdentifier == app ? "yes" : "no")")
SWIFT
swiftc -O "$TMP/probe.swift" -o "$TMP/probe" || exit 1
END=$(( $(date +%s) + HOURS * 3600 ))
while [ "$(date +%s)" -lt "$END" ]; do
  app=$(pgrep -f "Applications/Dynadoro.app/Contents/MacOS/Dynadoro" | head -1)
  if [ -n "$app" ]; then
    out=$("$TMP/probe" "$app" $(pgrep -f com.apple.WebKit))
    total=0; parts=""
    for p in $app $(echo "$out" | head -1); do
      fp=$(footprint -f bytes "$p" 2>/dev/null) || continue
      name=$(echo "$fp" | grep -m1 'Footprint:' | awk '{print $1}' | sed 's/com.apple.WebKit.//')
      mb=$(( $(echo "$fp" | grep -m1 -oE 'Footprint: [0-9]+' | awk '{print $2}') / 1048576 ))
      gfx=$(echo "$fp" | awk '/\(graphics\)/ { s += $1 } END { printf "%d", s / 1048576 }')
      total=$(( total + mb )); parts="$parts $name=${mb}MB(gfx ${gfx})"
    done
    echo "$(date '+%F %T') pid=$app total=${total}MB $(echo "$out" | tail -1)$parts" >> "$LOG"
  fi
  sleep "$EVERY"
done
