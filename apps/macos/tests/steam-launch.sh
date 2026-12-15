#!/bin/sh
# Exercise the packaged script with stand-in clients. Never start Steam or a real game.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
script=${1:-"$(dirname "$0")/../macos/Vaaluation-macOS/steam-launch.sh"}
fixture="$tmp/ExileWorth TEST.app"
mkdir -p "$fixture/Contents/Resources"
cp "$script" "$fixture/Contents/Resources/steam-launch.sh"
bash "$(dirname "$0")/../../../scripts/build-steam-helper.sh" "$fixture"
helper="$fixture/Contents/Helpers/ExileWorthSteam.app/Contents/MacOS/ExileWorthSteam"
for name in 'Path of Exile' 'Path of Exile 2'; do
  game="$tmp/$name/PathOfExileClient.app"
  mkdir -p "$game/Contents/MacOS"
  /usr/bin/plutil -create xml1 "$game/Contents/Info.plist"
  /usr/bin/plutil -insert CFBundleExecutable -string "$name" "$game/Contents/Info.plist"
  binary="$game/Contents/MacOS/$name"
  cat > "$binary" <<'CLIENT'
#!/bin/sh
printf '%s\n' "$0" "$@"
CLIENT
  chmod +x "$binary"
  for target in "$game" "$binary"; do
    arg='a & b; $(echo wrong)'
    output=$(/bin/sh "$script" "$target" --steam "$arg")
    test "$output" = "$(printf '%s\n' "$binary" --steam "$arg")"
  done
  output=$("$helper" "$game" --steam "$arg")
  test "$output" = "$(printf '%s\n' "$binary" --steam "$arg")"
  if "$helper" "$game"; then exit 1; else test "$?" = 64; fi
  echo "Passed $name bundle, executable and argument forwarding"
done
