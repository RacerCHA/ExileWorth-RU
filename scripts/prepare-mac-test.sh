#!/bin/bash
# Stage an update for ~/Applications/ExileWorth TEST.app without changing user permissions.
# Run with the path to a local build and a test version, then replace the closed test app.
set -eu
installed="$HOME/Applications/ExileWorth TEST.app"
id=com.vaaluation.exileworth.test
test -d "${1:?Supply a local ExileWorth.app}" && test -n "${2:?Supply a test version}" || exit 1
stage=$(mktemp -d "${TMPDIR:-/tmp}/ew-test.XXXXXX")
app="$stage/ExileWorth TEST.app"
ditto "$1" "$app"
plist="$app/Contents/Info.plist"
plutil -replace CFBundleIdentifier -string "$id" "$plist"
plutil -replace CFBundleName -string "ExileWorth TEST" "$plist"
plutil -replace CFBundleDisplayName -string "ExileWorth TEST" "$plist"
plutil -replace CFBundleShortVersionString -string "$2" "$plist"
for key in SUFeedURL SUPublicEDKey; do
  if plutil -extract "$key" raw "$plist" >/dev/null 2>&1; then plutil -remove "$key" "$plist"; fi
done
codesign --force --deep --sign "Apple Development" "$app"
codesign --verify --deep --strict "$app"
if [[ -d "$installed" ]]; then
  req=$(codesign -d -r- "$installed" 2>&1 | sed -n 's/^designated => //p')
  test -n "$req"
  codesign --verify -R "=$req" "$app"
fi
echo "Verified $app for installation at $installed"
