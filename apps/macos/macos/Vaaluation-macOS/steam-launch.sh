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

# Launch Services reopens an existing window or starts the installed copy.
# An unavailable desktop must not prevent Steam from starting the game.
app=${0%/Contents/Resources/steam-launch.sh}
if [ -d "$app/Contents/MacOS" ]; then
  /usr/bin/open "$app" || :
fi
exec "$game" "$@"
