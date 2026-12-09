# Let It Snow

A GNOME Shell extension that brings winter to your desktop. Big, fluffy snow
falls over the screen and piles up on the tops of your windows and along the
bottom of the screen. When it gets deep, little trucks come out and clear it.

**GNOME Shell 46** · Linux only

---

## Features

- **Falling snow**: soft flakes that flutter and drift in the wind. The ones in
  front are fluffier.
- **Snow that builds up**: it collects slowly into a smooth, rounded layer on
  the tops of your windows and at the bottom of the screen.
  - Move a window and its snow slides and shakes off.
  - Close or minimise a window and its snow drops onto the pile below.
  - Maximised windows don't collect snow.
- **Snowplough**: once the snow on the ground gets deep, an orange plough truck
  drives across and pushes it all off the screen. The snow builds up into a
  heap in front of the blade. The truck can get stuck, back off and ram
  through, with smoke from the exhaust.
- **Wheel loader**: a small yellow loader clears the tops of windows. It scoops
  the snow up in a few bucket loads and pours each load over the edge. Then it
  drives off the side and falls.
- **Top bar decorations**: pine trees with lights, and now and then a reindeer
  sleigh flying across.
- The snow hides itself in the Overview and over full-screen apps.

## Install

```bash
git clone https://github.com/lnarayanan03/xmas-snow.git \
  ~/.local/share/gnome-shell/extensions/xmas-snow@ranga
glib-compile-schemas ~/.local/share/gnome-shell/extensions/xmas-snow@ranga/schemas
```

Log out and back in (on Wayland), then turn it on:

```bash
gnome-extensions enable xmas-snow@ranga
```

To uninstall, run `gnome-extensions disable xmas-snow@ranga` and delete the
folder.

## Using it

The extension adds a **Let it snow** toggle to Quick Settings (the menu at the
top right). Click the toggle to turn the snow on or off. Open its menu to:

- choose how much snow falls: **Flurries**, **Snowfall** or **Buffalo
  lake-effect**
- set the flake **size** and the **speed** they fall at
- turn the **top bar trees and lights** and the **reindeer** on or off
- **send the snowplough** or **send the reindeer** right away

You can change the size, the speed and the extras in the Extensions app as well.

## Settings

The settings are stored in GSettings under `org.gnome.shell.extensions.xmas-snow`.

| Key | Default | What it does |
|---|---|---|
| `enabled` | `true` | Whether snow is falling |
| `intensity` | `1` | 0 Flurries, 1 Snowfall, 2 Buffalo lake-effect |
| `flake-size` | `1.4` | Flake size, from 0.6 (fine dust) to 2.2 (soft flakes) |
| `fall-speed` | `1.0` | How fast the snow falls, from 0.4 to 2.0 |
| `panel-trees` | `true` | Pine trees and lights in the top bar |
| `reindeer` | `true` | A reindeer sleigh flies across the top bar now and then |

## Files

| File | What it does |
|---|---|
| `extension.js` | Quick Settings toggle and menu, starts and stops the scene |
| `snow.js` | Snow simulation, build-up, window tracking, trucks and their physics |
| `draw.js` | Cairo drawing of the snow piles, trucks, trees and sleigh |
| `prefs.js` | Settings page in the Extensions app |
| `test.sh`, `tests/` | Headless test: runs a nested GNOME Shell with two test windows and saves screenshots |

## License

GPL-3.0. See [LICENSE](LICENSE).
