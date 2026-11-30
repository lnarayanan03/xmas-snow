#!/bin/bash
# Headless GNOME Shell with the user's extensions + this one, two test windows,
# screenshots saved to $1.
set -u
OUT=${1:-/tmp/xmas-test}; rm -rf "$OUT"; mkdir -p "$OUT"
HERE=$(cd "$(dirname "$0")" && pwd)
SB=$(mktemp -d); mkdir -p $SB/data/gnome-shell/extensions $SB/config/dconf $SB/runtime; chmod 700 $SB/runtime
for e in ~/.local/share/gnome-shell/extensions/*@*; do [ "$(basename $e)" = xmas-snow@ranga ] && continue; ln -s "$(readlink -f $e)" $SB/data/gnome-shell/extensions/"$(basename $e)" 2>/dev/null; done
rm -f $SB/data/gnome-shell/extensions/xmas-snow@ranga; ln -s $HERE $SB/data/gnome-shell/extensions/xmas-snow@ranga
cp ~/.config/dconf/user $SB/config/dconf/user 2>/dev/null
export XDG_DATA_HOME=$SB/data XDG_CONFIG_HOME=$SB/config XDG_RUNTIME_DIR=$SB/runtime XMAS_SNOW_TEST=$OUT
EN=$(gsettings get org.gnome.shell enabled-extensions | sed "s/]$/, 'xmas-snow@ranga']/")
dbus-run-session -- bash -c "
  gsettings set org.gnome.shell enabled-extensions \"$EN\"
  gsettings set org.gnome.shell disabled-extensions \"[]\"
  gsettings set org.gnome.shell.extensions.xmas-snow enabled true 2>/dev/null
  gnome-shell --headless --virtual-monitor 1920x1080 --no-x11 --wayland >$OUT/shell.log 2>&1 &
  pid=\$!
  sleep 3
  WAYLAND_DISPLAY=wayland-0 GDK_BACKEND=wayland python3 $HERE/tests/windows.py >$OUT/win.log 2>&1 &
  for i in \$(seq 110); do [ -f $OUT/done ] && break; sleep 0.5; done
  kill \$pid; wait \$pid 2>/dev/null" 2>/dev/null
rm -rf $SB 2>/dev/null
ls $OUT; grep -iE 'xmas-snow|JS ERROR' $OUT/shell.log | head -20
