// Let It Snow — a Christmas overlay for GNOME Shell.

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { Slider } from 'resource:///org/gnome/shell/ui/slider.js';
import St from 'gi://St';
import { QuickMenuToggle, SystemIndicator } from 'resource:///org/gnome/shell/ui/quickSettings.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { SnowScene } from './snow.js';

const LEVELS = ['Flurries', 'Snowfall', 'Buffalo lake-effect'];

// A labelled slider row bound to a double setting in [min, max].
function sliderItem(settings, key, label, min, max) {
    const item = new PopupMenu.PopupBaseMenuItem({ activate: false });
    item.add_child(new St.Label({ text: label, y_align: 2 /* center */, style: 'min-width: 4.5em;' }));
    const slider = new Slider(0);
    slider.x_expand = true;
    const sync = () => { slider.value = (settings.get_double(key) - min) / (max - min); };
    sync();
    const sid = settings.connect(`changed::${key}`, sync);
    slider.connect('notify::value', () => {
        const v = Math.round((min + slider.value * (max - min)) * 100) / 100;
        if (Math.abs(v - settings.get_double(key)) > 0.005) settings.set_double(key, v);
    });
    item.add_child(slider);
    item.connect('destroy', () => settings.disconnect(sid));
    return item;
}

const SnowToggle = GObject.registerClass(
class SnowToggle extends QuickMenuToggle {
    _init(ext) {
        super._init({ title: 'Let it snow', iconName: 'weather-snow-symbolic', toggleMode: true });
        this._settings = ext._settings;
        this._settings.bind('enabled', this, 'checked', Gio.SettingsBindFlags.DEFAULT);
        this.menu.setHeader('weather-snow-symbolic', 'Let it snow', 'How much snow?');

        this._items = LEVELS.map((name, i) => {
            const item = new PopupMenu.PopupMenuItem(name);
            item.connect('activate', () => {
                this._settings.set_int('intensity', i);
                this._settings.set_boolean('enabled', true);
            });
            this.menu.addMenuItem(item);
            return item;
        });
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addMenuItem(sliderItem(this._settings, 'flake-size', 'Size', 0.6, 2.2));
        this.menu.addMenuItem(sliderItem(this._settings, 'fall-speed', 'Speed', 0.4, 2.0));
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const trees = new PopupMenu.PopupSwitchMenuItem('Trees & lights in top bar',
            this._settings.get_boolean('panel-trees'));
        trees.connect('toggled', (_i, on) => this._settings.set_boolean('panel-trees', on));
        this.menu.addMenuItem(trees);
        const deer = new PopupMenu.PopupSwitchMenuItem('Reindeer fly over the top bar',
            this._settings.get_boolean('reindeer'));
        deer.connect('toggled', (_i, on) => this._settings.set_boolean('reindeer', on));
        this.menu.addMenuItem(deer);
        const plow = new PopupMenu.PopupMenuItem('Send the snowplow');
        plow.connect('activate', () => ext._scene?.sendPlow());
        this.menu.addMenuItem(plow);
        const fly = new PopupMenu.PopupMenuItem('Send the reindeer');
        fly.connect('activate', () => ext._scene?.sendReindeer());
        this.menu.addMenuItem(fly);

        this._sync();
        this._sid = this._settings.connect('changed::intensity', () => this._sync());
        this.connect('destroy', () => this._settings.disconnect(this._sid));
    }

    _sync() {
        const cur = this._settings.get_int('intensity');
        this._items.forEach((it, i) => it.setOrnament(i === cur
            ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE));
        this.subtitle = LEVELS[cur];
    }
});

const SnowIndicator = GObject.registerClass(
class SnowIndicator extends SystemIndicator {
    _init(ext) {
        super._init();
        this.quickSettingsItems.push(new SnowToggle(ext));
    }
});

export default class XmasSnowExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._indicator = new SnowIndicator(this);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);

        this._enabledId = this._settings.connect('changed::enabled', () => this._sync());
        // start once the shell has settled (panel sizes known)
        // (a timer, not a low-priority idle: a busy shell - e.g. a playing music pill - can starve idles)
        this._startId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._startId = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });

        const testDir = GLib.getenv('XMAS_SNOW_TEST');
        if (testDir) this._runTest(testDir);
        const groundDir = GLib.getenv('XMAS_SNOW_TEST_GROUND');
        if (groundDir) this._runGroundTest(groundDir);
    }

    _sync() {
        const on = this._settings.get_boolean('enabled');
        if (on && !this._scene) {
            try {
                this._scene = new SnowScene(this._settings);
            } catch (e) {
                console.error(`xmas-snow: could not start: ${e}\n${e.stack}`);
            }
        } else if (!on && this._scene) {
            this._scene.destroy();
            this._scene = null;
        }
    }

    // Headless self-test: screenshots at a few moments, then a 'done' file.
    _runTest(dir) {
        const shots = [[10, 'snow']];
        for (let k = 0; k < 30; k++) shots.push([11.5 + k * 0.7, `win${String(k).padStart(2, '0')}`]);
        shots.push([34, 'term1'], [36, 'term2'], [39, 'term3'], [42.5, 'beforeMove'],
            [43.25, 'jolt1'], [43.6, 'jolt2'], [44.4, 'jolt3'], [46, 'after']);
        let placed = false;
        const t0 = GLib.get_monotonic_time();
        const shooter = new Shell.Screenshot();
        let i = 0, step = 0;
        const win = title => global.get_window_actors().map(a => a.meta_window).find(w => w.get_title() === title);
        this._testId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            const t = (GLib.get_monotonic_time() - t0) / 1e6;
            if (t > 3 && Main.overview.visible) Main.overview.hide();
            if (placed === true && t > 5) {
                placed = 2;   // windows map late sometimes: place them again
                win('Editor').move_frame(true, 300, 300);
                win('Terminal').move_frame(true, 750, 200);
            }
            if (!placed && t > 1.5 && win('Editor') && win('Terminal')) {
                // Terminal covers the right part of the Editor's top edge
                placed = true;
                win('Editor').move_frame(true, 300, 300);
                win('Terminal').move_frame(true, 750, 200);
            }
            const sc = this._scene;
            if (step === 0 && t > 11 && sc) {
                step = 1;
                // partly covered Editor: in from under Terminal, push to the open side, kick, drive off, fall
                const part = sc._surfaces.find(x => x !== sc._ground &&
                    x.segments().some(g => g[0] === 0 && g[1] < x.h.length));
                if (part) sc.sendPlow(part, part.segments().find(g => g[0] === 0));
            }
            if (step === 1 && t > 33 && sc) {
                step = 2;
                sc._endPlow();
                // fully open Terminal: the truck is dropped in from above
                const term = sc._surfaces.find(x => x !== sc._ground && x.segments().length === 1 &&
                    x.segments()[0][0] === 0 && x.segments()[0][1] === x.h.length);
                if (term) sc.sendPlow(term, term.segments()[0]);
            }
            if (step === 2 && t > 42.6 && sc) {
                step = 3;
                sc._endPlow();
                // a quick drag to the right: snow should spill off the Terminal's left edge
                this._dragX = 750;
            }
            if (step === 3 && this._dragX < 1050) {
                this._dragX += 60;
                win('Terminal')?.move_frame(true, this._dragX, 200);
            }
            if (i < shots.length && t >= shots[i][0]) {
                const name = shots[i++][1];
                console.log(`xmas-snow test ${name}: ${JSON.stringify(this._scene?.stats())}`);
                const file = Gio.File.new_for_path(`${dir}/${name}.png`);
                const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
                shooter.screenshot(false, stream, (o, res) => {
                    try { o.screenshot_finish(res); } catch (e) { console.error(`xmas-snow test: ${e}`); }
                    stream.close(null);
                });
            }
            if (i >= shots.length) {
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 800, () => {
                    GLib.file_set_contents(`${dir}/done`, 'ok');
                    return GLib.SOURCE_REMOVE;
                });
                this._testId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    // Headless self-test of the ground plough: deep snow, one run, a shot a second.
    _runGroundTest(dir) {
        const t0 = GLib.get_monotonic_time();
        const shooter = new Shell.Screenshot();
        let sent = false, n = 0, last = 0;
        this._testId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            const t = (GLib.get_monotonic_time() - t0) / 1e6;
            const sc = this._scene;
            if (t > 2 && Main.overview.visible) Main.overview.hide();
            if (!sent && t > 4 && sc) {
                sent = true;
                const g = sc._ground, len = g.h.length;
                // more snow left of centre, so the middle part goes left
                for (let i = 0; i < len; i++) g.h[i] = Math.min(g.maxH, 6 + 5 * Math.exp(-(((i / len) - 0.42) ** 2) / 0.01));
                g.dirty = true;
                sc.sendPlow(g);
            }
            if (sent && t - last >= 1.5) {
                last = t;
                const name = `g${String(n++).padStart(2, '0')}`;
                console.log(`xmas-snow test ${name}: ${JSON.stringify(sc?.stats())}`);
                const file = Gio.File.new_for_path(`${dir}/${name}.png`);
                const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
                shooter.screenshot(false, stream, (o, res) => {
                    try { o.screenshot_finish(res); } catch (e) { console.error(`xmas-snow test: ${e}`); }
                    stream.close(null);
                });
            }
            if ((sent && !sc?._plow) || t > 90) {
                GLib.file_set_contents(`${dir}/done`, 'ok');
                this._testId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        if (this._testId) GLib.source_remove(this._testId);
        this._testId = 0;
        if (this._startId) GLib.source_remove(this._startId);
        this._startId = 0;
        this._settings?.disconnect(this._enabledId);
        this._scene?.destroy();
        this._scene = null;
        this._indicator?.quickSettingsItems.forEach(i => i.destroy());
        this._indicator?.destroy();
        this._indicator = null;
        this._settings = null;
    }
}
