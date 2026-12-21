#!/bin/sh
# Exercise the actual launcher logic with stand-ins on a Unix .NET SDK host.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
root=$(cd "$(dirname "$0")/.." && pwd)
bin="$tmp/CHApoe Overlay test & tools"
dotnet build "$root/steam/SteamLauncher.csproj" -o "$bin" -v:q
cat > "$bin/CHApoeOverlay.exe" <<'TRAY'
#!/bin/sh
printf '%s\n' "$@" > "$PWD/tray.txt"
TRAY
chmod +x "$bin/CHApoeOverlay.exe"
for name in 'Path of Exile' 'Path of Exile 2'; do
  dir="$tmp/Steam Library/$name"
  mkdir -p "$dir"
  game="$dir/PathOfExileSteam.exe"
  cat > "$game" <<'GAME'
#!/bin/sh
printf '%s\n' "$@" > "$PWD/game.txt"
sleep 0.25
exit 17
GAME
  chmod +x "$game"
  dotnet "$bin/ExileWorthSteam.dll" "$game" --steam 'a & b' 'say "ok"' --tray || code=$?
  test "$code" = 17
  unset code
  test "$(cat "$dir/game.txt")" = "$(printf '%s\n' --steam 'a & b' 'say "ok"' --tray)"
  # Explorer is absent here. Never fall back to a persistent child.
  test ! -e "$bin/tray.txt"
  echo "PASS $name paths, arguments, working directories, exit code"
done
dotnet "$bin/ExileWorthSteam.dll" "$bin/CHApoeOverlay.exe" || code=$?
test "$code" = 2
test ! -e "$bin/tray.txt"
