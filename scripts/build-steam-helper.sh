#!/bin/bash
# Embed before the parent app's recursive signing step.
set -euo pipefail
contents="$1/Contents/Helpers/ExileWorthSteam.app/Contents"
source_file="$(dirname "$0")/../apps/macos/SteamLauncher.swift"
test -f "$1/Contents/Resources/steam-launch.sh"
mkdir -p "$contents/MacOS"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for arch in arm64 x86_64; do
  xcrun swiftc -O -target "$arch-apple-macos12.0" "$source_file" -o "$tmp/$arch"
done
xcrun lipo -create "$tmp/arm64" "$tmp/x86_64" -output "$contents/MacOS/ExileWorthSteam"
plist="$contents/Info.plist"
plutil -create xml1 "$plist"
plutil -insert CFBundleName -string ExileWorthSteam "$plist"
plutil -insert CFBundleExecutable -string ExileWorthSteam "$plist"
plutil -insert CFBundleIdentifier -string com.vaaluation.app.steam "$plist"
plutil -insert CFBundlePackageType -string APPL "$plist"
plutil -insert CFBundleVersion -string 1 "$plist"
plutil -insert LSUIElement -bool YES "$plist"
