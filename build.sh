#!/usr/bin/env bash
# Builds dist/Dynadoro.app. Pass --install to copy it into ~/Applications and launch it,
# --universal for an Apple silicon + Intel build (used by release.sh),
# or --classic to bundle the old editor (web/) instead of apps/web (docs/WEBAPP.md "In the Mac app").
set -euo pipefail
cd "$(dirname "$0")"
APP=dist/Dynadoro.app
BUILD=.build
UNIVERSAL=0
INSTALL=0
CLASSIC=0
for arg in "$@"; do
  case "$arg" in
    --universal) UNIVERSAL=1 ;;
    --install) INSTALL=1 ;;
    --classic) CLASSIC=1 ;;
    --unified) ;; # the default since 2.17
    *) echo "Unknown option: $arg" >&2; exit 1 ;;
  esac
done
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$BUILD"

echo "→ Compiling"
FW=(-framework Cocoa -framework WebKit -framework UserNotifications -framework AVFoundation -framework Carbon)
if [ "$UNIVERSAL" = "1" ]; then
  # Apple silicon + Intel in one binary, for releases.
  for a in arm64 x86_64; do
    swiftc -O -swift-version 5 -target $a-apple-macos13.0 "${FW[@]}" mac/main.swift mac/FolderCheck.swift -o "$BUILD/Dynadoro-$a" 2>&1 | grep -v "libswiftCompatibilityPacks" || true
  done
  lipo -create "$BUILD/Dynadoro-arm64" "$BUILD/Dynadoro-x86_64" -output "$APP/Contents/MacOS/Dynadoro"
else
  swiftc -O -swift-version 5 -target arm64-apple-macos13.0 "${FW[@]}" mac/main.swift mac/FolderCheck.swift -o "$APP/Contents/MacOS/Dynadoro"
fi

echo "→ Icon"
if [ ! -f "$BUILD/AppIcon.icns" ] || [ mac/make-icon.swift -nt "$BUILD/AppIcon.icns" ]; then
  swiftc -O mac/make-icon.swift -o "$BUILD/make-icon"
  "$BUILD/make-icon" "$BUILD/icon-1024.png"
  ICONSET="$BUILD/AppIcon.iconset"; rm -rf "$ICONSET"; mkdir "$ICONSET"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$BUILD/icon-1024.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
    sips -z $((s*2)) $((s*2)) "$BUILD/icon-1024.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$BUILD/AppIcon.icns"
fi
cp "$BUILD/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"

echo "→ Bundling"
cp mac/Info.plist "$APP/Contents/Info.plist"
if [ "$CLASSIC" = "1" ]; then
  cp -R web "$APP/Contents/Resources/web"
else
  bun run --cwd apps/web build -- --base ./
  cp -R apps/web/dist "$APP/Contents/Resources/app"
  : > "$APP/Contents/Resources/empty.html" # OldSync in main.swift
  # Strip PWA-only assets to keep Dynadoro.app lean (~5-6 MB).
  rm -f "$APP/Contents/Resources/app/sw.js" \
        "$APP/Contents/Resources/app"/workbox-*.js \
        "$APP/Contents/Resources/app/manifest.webmanifest" \
        "$APP/Contents/Resources/app"/icons/screen-*.png
fi
codesign --force --deep --sign - "$APP" >/dev/null 2>&1

echo "✓ Built $APP"
if [ "$INSTALL" = "1" ]; then
  mkdir -p ~/Applications
  pkill -x Dynadoro 2>/dev/null || true
  pkill -x Tempo 2>/dev/null || true   # the app's name before 2.7
  rm -rf ~/Applications/Tempo.app ~/Applications/Dynadoro.app && cp -R "$APP" ~/Applications/
  open ~/Applications/Dynadoro.app
  echo "✓ Installed to ~/Applications/Dynadoro.app"
fi
