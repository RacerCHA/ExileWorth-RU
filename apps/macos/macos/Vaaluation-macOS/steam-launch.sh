#!/bin/sh
# Steam passes the .app and its arguments separately. Never evaluate them as shell text.
game=$1
shift || exit 64
case "$game" in
  *.app)
    name=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$game/Contents/Info.plist") || exit 66
    case "$name" in ''|*/*) exit 66 ;; esac
    game="$game/Contents/MacOS/$name"
    ;;
esac
[ -x "$game" ] || exit 66

# This script lives inside the copy that generated the option. An existing
# instance already handles both games. Never block Play on an overlay failure.
app=${0%/Contents/Resources/steam-launch.sh}
if [ -d "$app/Contents/MacOS" ] && ! /usr/bin/pgrep -x -u "$(/usr/bin/id -u)" ExileWorth >/dev/null; then
  /usr/bin/open -g "$app" --args --with-game || :
fi
exec "$game" "$@"
