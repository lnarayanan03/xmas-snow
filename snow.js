// The snow scene: falling flakes, piles on windows and the screen bottom,
// pine trees, panel lights and the snowplow.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { drawFlake, drawPile, drawPine, drawPlow, drawLightString, drawSleigh } from './draw.js';

const BIN = 4;                 // pile resolution, px
const WIN_AREA_H = 44;         // drawing room above a window's top edge (plow)
const GROUND_AREA_H = 64;      // drawing room at the bottom of the screen (plow)
const WIN_MAX = 6;             // deepest snow on a window, px: a fine dusting
const GROUND_MAX = 12;         // deepest snow on the ground, px
const MAX_CHUNKS = 40;

// Snow is fine dust: barely-there specks you notice only when you look.
// [speck count, landing mass, wind strength] per intensity
const INTENSITY = [
    { count: 120, mass: 1.0, wind: 6 },
    { count: 220, mass: 1.4, wind: 10 },
    { count: 360, mass: 1.9, wind: 16 },   // Buffalo lake-effect
];
// per depth (far, mid, near): size px, opacity, fall speed, sway
const DEPTH = [
    { size: [1.0, 1.6], opacity: 70, vy: 20, sway: 4 },
    { size: [1.6, 2.3], opacity: 115, vy: 30, sway: 6 },
    { size: [2.3, 3.0], opacity: 160, vy: 42, sway: 9 },
];

function paintOnce(area, fn) {
    area.connect('repaint', a => {
        const cr = a.get_context();
        try {
            fn(cr, ...a.get_surface_size());
        } catch (e) {
            console.error(`xmas-snow: draw failed: ${e}`);
        }
        cr.$dispose();
    });
}

class Surface {
    constructor(layer, kind, id) {
        this.kind = kind;
        this.id = id;
        this.h = new Float32Array(0);
        this.vis = new Uint8Array(0);
        this.x0 = 0;
        this.top = 0;
        this.width = 0;
        this.maxH = kind === 'ground' ? GROUND_MAX : WIN_MAX;
        this.areaH = kind === 'ground' ? GROUND_AREA_H : WIN_AREA_H;
        this.dirty = true;
        this.lastPaint = 0;
        this.plow = null;
        this.t = 0;
        this.area = new St.DrawingArea({ reactive: false });
        paintOnce(this.area, cr => this._draw(cr));
        layer.add_child(this.area);
    }

    place(x0, top, width) {
        const n = Math.max(1, Math.ceil(width / BIN));
        if (n !== this.h.length) {
            const old = this.h;
            this.h = new Float32Array(n);
            this.h.set(old.subarray(0, Math.min(n, old.length)));
            this.vis = new Uint8Array(n).fill(1);
        }
        this.x0 = x0;
        this.top = top;
        this.width = width;
        this.area.set_position(x0, top - this.areaH);
        this.area.set_size(width, this.areaH);
        this.dirty = true;
    }

    heightAt(x) {
        const b = Math.floor((x - this.x0) / BIN);
        if (b < 0 || b >= this.h.length || !this.vis[b]) return -1;
        return this.h[b];
    }

    // A flake landed at screen x: add snow, spread a little to neighbours.
    deposit(x, mass) {
        const b = Math.floor((x - this.x0) / BIN);
        const n = this.h.length;
        const seg = this.segmentAt(b);
        if (!seg) return;
        for (let d = -2; d <= 2; d++) {
            const i = b + d;
            if (i < seg[0] || i >= seg[1]) continue;
            const w = [0.15, 0.5, 1, 0.5, 0.15][d + 2];
            // snow does not pile as high right at an open edge; where another
            // window covers it, the pile just runs underneath
            const l = seg[0] === 0 ? i + 1 : 99, r = seg[1] === n ? n - i : 99;
            const edge = Math.min(l, r) * BIN;
            const cap = this.maxH * Math.min(1, 0.25 + edge / 60);
            this.h[i] = Math.min(cap, this.h[i] + mass * w * 0.55);
        }
        this.dirty = true;
    }

    // Snow slumps: steep steps slide down to neighbours.
    settle() {
        const h = this.h;
        for (let i = 1; i < h.length; i++) {
            if (!this.vis[i] || !this.vis[i - 1]) continue;
            const d = h[i] - h[i - 1];
            if (Math.abs(d) > 0.6) {
                const m = (Math.abs(d) - 0.6) * 0.35 * Math.sign(d);
                h[i] -= m;
                h[i - 1] += m;
            }
        }
    }

    // exposed runs of bins: [[start, end), ...]
    segments() {
        const out = [];
        let a = -1;
        for (let i = 0; i <= this.vis.length; i++) {
            const v = i < this.vis.length && this.vis[i];
            if (v && a < 0) a = i;
            else if (!v && a >= 0) { out.push([a, i]); a = -1; }
        }
        return out;
    }

    segmentAt(b) {
        if (b < 0 || b >= this.vis.length || !this.vis[b]) return null;
        let a = b, e = b + 1;
        while (a > 0 && this.vis[a - 1]) a--;
        while (e < this.vis.length && this.vis[e]) e++;
        return [a, e];
    }

    segMean([a, e]) {
        let s = 0;
        for (let i = a; i < e; i++) s += this.h[i];
        return e > a ? s / (e - a) : 0;
    }

    get mean() {
        let s = 0;
        for (const v of this.h) s += v;
        return this.h.length ? s / this.h.length : 0;
    }

    clear() {
        this.h.fill(0);
        this.dirty = true;
    }

    _draw(cr) {
        const baseY = this.areaH;
        // each exposed stretch is its own little pile
        for (const [a, e] of this.segments())
            drawPile(cr, this.h.subarray(a, e), BIN, baseY, a * BIN);
        const p = this.plow;
        if (p) {
            cr.save();
            if (p.clip) {
                // the plow drives out from under / in under the covering window
                cr.rectangle(p.clip[0] - this.x0, -100, p.clip[1] - p.clip[0], this.areaH + 200);
                cr.clip();
            }
            cr.pushGroup();
            drawPlow(cr, p.x - this.x0, baseY - Math.min(4, this.heightAt(p.x) > 0 ? 2 : 0),
                p.dir, p.scale, this.t, p.mound);
            cr.popGroupToSource();
            cr.paintWithAlpha(p.alpha);
            cr.restore();
        }
    }

    destroy() {
        this.area.destroy();
    }
}

export class SnowScene {
    constructor(settings) {
        this._settings = settings;
        this._fast = GLib.getenv('XMAS_SNOW_TEST') ? 8 : 1;
        const mon = Main.layoutManager.primaryMonitor;
        this._mon = mon;
        this._W = mon.width;
        this._H = mon.height;
        this._t = 0;
        this._wind = 0;
        this._windTarget = 0;
        this._nextGust = 3;
        this._refreshIn = 0;
        this._decoIn = 0;
        this._sinceGroundPlow = 0;
        this._sinceWinPlow = 0;
        this._windows = new Map();   // window id -> { surface, rect }
        this._chunks = [];

        // Layer over the windows, under the top bar, menus and notifications.
        this._layer = new Clutter.Actor({ reactive: false, x: mon.x, y: mon.y, width: mon.width, height: mon.height });
        const ui = Main.layoutManager.uiGroup;
        ui.insert_child_above(this._layer, global.window_group);
        this._surfaceLayer = new Clutter.Actor({ reactive: false });
        this._flakeLayer = new Clutter.Actor({ reactive: false });
        this._layer.add_child(this._surfaceLayer);
        this._layer.add_child(this._flakeLayer);

        this._ground = new Surface(this._surfaceLayer, 'ground', 'ground');
        this._ground.place(0, this._H, this._W);

        // Panel decoration sits above the top bar but lets clicks through.
        this._panelH = Main.panel.height || 32;
        this._deco = new St.DrawingArea({ reactive: false, x: mon.x, y: mon.y, width: mon.width, height: this._panelH + 16 });
        paintOnce(this._deco, cr => this._drawDeco(cr));
        ui.insert_child_above(this._deco, Main.layoutManager.panelBox);
        this._gaps = [];
        this._trees = [{ x: null, on: false, small: 0 }, { x: null, on: false, small: 0 }];

        // reindeer + sleigh: their own small actor that flies across the top bar
        this._sleighS = this._panelH * 0.85 / 26;
        this._sleighW = Math.ceil(150 * this._sleighS) + 8;
        this._sleigh = new St.DrawingArea({ reactive: false, visible: false,
            width: this._sleighW, height: this._panelH, opacity: 235 });
        paintOnce(this._sleigh, cr => {
            const f = this._flight;
            if (!f) return;
            if (f.dir < 0) { cr.translate(this._sleighW, 0); cr.scale(-1, 1); }
            drawSleigh(cr, 4, this._panelH * 0.86, this._sleighS, this._t);
        });
        ui.insert_child_above(this._sleigh, this._deco);
        this._flight = null;
        this._lastDir = Math.random() < 0.5 ? 1 : -1;   // flights alternate L->R, R->L
        this._readSpeed();
        this._nextFlight = GLib.getenv('XMAS_SNOW_TEST') ? 2 : 25;

        this._buildFlakes();

        this._sigs = [
            [this._settings, this._settings.connect('changed::intensity', () => this._buildFlakes())],
            [this._settings, this._settings.connect('changed::panel-trees', () => this._deco.queue_repaint())],
            [this._settings, this._settings.connect('changed::reindeer', () => this._endFlight())],
            [this._settings, this._settings.connect('changed::flake-size', () => this._queueRebuild())],
            [this._settings, this._settings.connect('changed::fall-speed', () => this._readSpeed())],
            [Main.overview, Main.overview.connect('showing', () => this._updateVisible())],
            [Main.overview, Main.overview.connect('hidden', () => this._updateVisible())],
            [global.display, global.display.connect('in-fullscreen-changed', () => this._updateVisible())],
        ];
        this._updateVisible();

        this._last = GLib.get_monotonic_time();
        this._timeline = new Clutter.Timeline({ actor: this._layer, duration: 1000, repeat_count: -1 });
        this._timeline.connect('new-frame', () => this._frame());
        this._timeline.start();
    }

    _updateVisible() {
        const full = global.display.get_monitor_in_fullscreen(this._mon.index);
        this._hidden = Main.overview.visible || full;
        this._layer.visible = !this._hidden;
        this._deco.visible = !Main.overview.visible && !full;
        if (!this._deco.visible && this._flight) this._endFlight();
    }

    // ---------- reindeer ----------

    sendReindeer() {
        if (this._flight || !this._deco.visible) return;
        const dir = -this._lastDir;
        this._lastDir = dir;
        const W = this._W, w = this._sleighW;
        this._flight = { dir, x: dir > 0 ? -w : W, end: dir > 0 ? W : -w, speed: 130, paintIn: 0 };
        this._sleigh.visible = true;
    }

    _endFlight() {
        this._flight = null;
        this._sleigh.visible = false;
        this._nextFlight = 100 + Math.random() * 120;
    }

    _stepFlight(dt) {
        if (!this._flight) {
            this._nextFlight -= dt;
            if (this._nextFlight <= 0) {
                if (this._settings.get_boolean('reindeer')) this.sendReindeer();
                else this._nextFlight = 30;
            }
            return;
        }
        const f = this._flight;
        f.x += f.dir * f.speed * dt;
        // a gentle rise and fall as they fly
        const y = Math.sin(this._t * 1.3) * 1.5 - 1;
        this._sleigh.set_position(this._mon.x + Math.round(f.x), this._mon.y + Math.round(y));
        f.paintIn -= dt;
        if (f.paintIn <= 0) {
            f.paintIn = 1 / 20;
            this._sleigh.queue_repaint();
        }
        if (f.dir > 0 ? f.x >= f.end : f.x <= f.end) this._endFlight();
    }

    // ---------- flakes ----------

    _readSpeed() {
        this._speed = Math.min(2, Math.max(0.4, this._settings.get_double('fall-speed')));
    }

    // slider drags fire many changes: rebuild the specks once it settles
    _queueRebuild() {
        if (this._rebuildId) GLib.source_remove(this._rebuildId);
        this._rebuildId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._rebuildId = 0;
            this._buildFlakes();
            return GLib.SOURCE_REMOVE;
        });
    }

    _buildFlakes() {
        this._flakeLayer.destroy_all_children();
        this._flakes = [];
        const k = Math.min(2.2, Math.max(0.6, this._settings.get_double('flake-size')));
        this._cfg = INTENSITY[this._settings.get_int('intensity')] ?? INTENSITY[1];
        for (let i = 0; i < this._cfg.count; i++) {
            const r = Math.random();
            // depth 0 = far (faintest, never lands), 2 = near
            const depth = r < 0.45 ? 0 : r < 0.82 ? 1 : 2;
            const d = DEPTH[depth];
            const size = k * (d.size[0] + Math.random() * (d.size[1] - d.size[0]));
            const area = new St.DrawingArea({
                reactive: false, width: Math.ceil(size) + 1, height: Math.ceil(size) + 1,
                opacity: Math.round(d.opacity * (0.7 + Math.random() * 0.4)),
            });
            paintOnce(area, cr => drawFlake(cr, size));
            this._flakeLayer.add_child(area);
            const f = {
                area, size, depth,
                x: Math.random() * this._W,
                y: Math.random() * this._H,
                vy: d.vy * (0.75 + Math.random() * 0.5),
                phase: Math.random() * 6.28,
                freq: 0.3 + Math.random() * 0.6,
                sway: d.sway * (0.5 + Math.random()),
            };
            this._flakes.push(f);
        }
    }

    _respawn(f) {
        f.y = this._panelH - f.size - Math.random() * 40;
        f.x = Math.random() * (this._W + 200) - 100 - this._wind * 2;
    }

    // ---------- windows ----------

    _refreshWindows() {
        const ws = global.workspace_manager.get_active_workspace();
        const wins = [];
        for (const actor of global.get_window_actors()) {
            const w = actor.meta_window;
            if (!w || w.minimized || w.skip_taskbar || !w.showing_on_its_workspace?.()) continue;
            if (!w.located_on_workspace(ws)) continue;
            const t = w.get_window_type();
            if (t !== Meta.WindowType.NORMAL && t !== Meta.WindowType.DIALOG && t !== Meta.WindowType.MODAL_DIALOG) continue;
            if (w.get_monitor() !== this._mon.index) continue;
            wins.push({ w, rect: w.get_frame_rect() });   // bottom -> top stacking
        }

        const seen = new Set();
        wins.forEach((info, idx) => {
            const { w, rect } = info;
            const id = w.get_id();
            const x = rect.x - this._mon.x, y = rect.y - this._mon.y;
            // maximized / touching the top bar: nothing can settle on it
            if (y <= this._panelH + 6 || rect.width < 120) return;
            seen.add(id);
            let rec = this._windows.get(id);
            if (!rec) {
                rec = { surface: new Surface(this._surfaceLayer, 'window', id), x, y, w: rect.width };
                this._windows.set(id, rec);
                rec.surface.place(x, y, rect.width);
            } else if (rec.x !== x || rec.y !== y || rec.w !== rect.width) {
                // window moved: the snow slides off it
                this._shakeOff(rec.surface);
                if (rec.surface.plow) this._endPlow();
                rec.x = x; rec.y = y; rec.w = rect.width;
                rec.surface.place(x, y, rect.width);
            }
            // a bin is hidden if a higher window covers the edge or the snow above it
            const s = rec.surface;
            const above = wins.slice(idx + 1).map(o => o.rect);
            let changed = false;
            for (let b = 0; b < s.vis.length; b++) {
                const px = rect.x + b * BIN + BIN / 2;
                const hidden = above.some(r => px >= r.x && px < r.x + r.width &&
                    rect.y + 2 >= r.y - 1 && rect.y - 30 < r.y + r.height);
                const v = hidden ? 0 : 1;
                if (s.vis[b] !== v) {
                    s.vis[b] = v;
                    if (!v) s.h[b] = 0;
                    changed = true;
                }
            }
            if (changed) {
                s.dirty = true;
                // the plow's stretch changed shape under it: it goes home
                if (s.plow) this._endPlow();
            }
            s.stack = idx;
        });

        for (const [id, rec] of this._windows) {
            if (seen.has(id)) continue;
            if (rec.surface.plow) this._endPlow();
            this._shakeOff(rec.surface);
            rec.surface.destroy();
            this._windows.delete(id);
        }
        // surfaces of higher windows win the landing test
        this._surfaces = [...this._windows.values()].map(r => r.surface)
            .sort((a, b) => b.stack - a.stack);
        this._surfaces.push(this._ground);
    }

    // ---------- chunks (snow falling off things, plow spray) ----------

    _chunk(x, y, vx, vy, size) {
        if (this._chunks.length >= MAX_CHUNKS) return;
        const a = new St.Widget({
            reactive: false, width: size, height: size,
            opacity: 170,
            style: `background-color: rgba(255,255,255,0.9); border-radius: ${size}px;`,
        });
        this._flakeLayer.add_child(a);
        this._chunks.push({ a, x, y, vx, vy, size });
    }

    _shakeOff(s) {
        const n = s.h.length;
        let total = 0;
        for (let i = 0; i < n; i += 3) {
            const m = s.h[i];
            total += m;
            if (m > 1.5 && Math.random() < 0.35)
                this._chunk(s.x0 + i * BIN, s.top - m / 2, (Math.random() - 0.5) * 40, -10 - Math.random() * 40, 2 + Math.min(2, m / 3));
        }
        s.clear();
    }

    // ---------- plow ----------

    // seg = [startBin, endBin) of an exposed stretch; default: the deepest one
    sendPlow(surface = this._ground, seg = null) {
        if (this._plow) return;
        const ground = surface === this._ground;
        const n = surface.h.length;
        if (!seg) {
            const segs = surface.segments().filter(g => ground || (g[1] - g[0]) * BIN >= 110);
            segs.sort((a, b) => surface.segMean(b) - surface.segMean(a));
            seg = segs[0];
        }
        if (!seg) return;
        const scale = ground ? 0.8 : 0.55;
        const A = surface.x0 + seg[0] * BIN, B = surface.x0 + seg[1] * BIN;
        // which ends are open (the window's real edge) vs. tucked under another window
        const openL = seg[0] === 0, openR = seg[1] === n;
        let dir;
        if (openL !== openR) dir = openR ? 1 : -1;      // push out the open side
        else dir = Math.random() < 0.5 ? 1 : -1;
        const hide = 64 * scale;                            // fully behind a covered edge
        const pos = (edge, open) => {
            if (ground) return edge === 'L' ? A - 70 : B + 70;
            if (!open) return edge === 'L' ? A - hide : B + hide;
            return edge === 'L' ? A + 26 : B - 26;
        };
        const start = dir > 0 ? pos('L', openL) : pos('R', openR);
        const end = dir > 0 ? pos('R', openR) : pos('L', openL);
        this._plow = {
            surface, dir, scale, seg,
            x: start, start, end,
            speed: ground ? 90 : 70,
            mound: 0,
            alpha: 1,
            fadeStart: !ground && (dir > 0 ? openL : openR),
            fadeEnd: !ground && (dir > 0 ? openR : openL),
            tumble: !ground && (dir > 0 ? openR : openL),
            clip: ground || (openL && openR) ? null : [A, B],
        };
        surface.plow = this._plow;
        if (ground) this._sinceGroundPlow = 0; else this._sinceWinPlow = 0;
    }

    _endPlow() {
        const p = this._plow;
        if (!p) return;
        p.surface.plow = null;
        p.surface.dirty = true;
        this._plow = null;
    }

    _stepPlow(dt) {
        const p = this._plow;
        if (!p) return;
        const s = p.surface;
        const prevBlade = p.x + p.dir * 36 * p.scale;
        p.x += p.dir * p.speed * dt;
        const blade = p.x + p.dir * 36 * p.scale;
        // scoop up everything the blade passed over, leave a thin layer
        const a = Math.min(prevBlade, blade), b = Math.max(prevBlade, blade);
        for (let x = a; x <= b + BIN; x += BIN) {
            const i = Math.floor((x - s.x0) / BIN);
            if (i < p.seg[0] || i >= p.seg[1]) continue;
            if (s.h[i] > 0.5) {
                p.mound += s.h[i] - 0.5;
                s.h[i] = 0.5;
            }
        }
        // spray off the blade
        if (p.mound > 10 && Math.random() < dt * 5) {
            this._chunk(blade + p.dir * 8, s.top - 8 * p.scale - Math.random() * 10,
                p.dir * (40 + Math.random() * 60), -60 - Math.random() * 80, 2 + Math.random() * 2);
        }
        const done = p.dir > 0 ? p.x >= p.end : p.x <= p.end;
        // on an open window edge it fades in/out; under a covering window it is clipped
        const fs = p.fadeStart ? Math.abs(p.x - p.start) / 40 : 1;
        const fe = p.fadeEnd ? Math.abs(p.end - p.x) / 40 : 1;
        p.alpha = Math.max(0, Math.min(1, fs, fe));
        s.dirty = true;
        if (done) {
            if (p.tumble) {
                // the pushed heap tumbles off the window's edge
                for (let k = 0; k < Math.min(8, 2 + p.mound / 30); k++)
                    this._chunk(p.x + p.dir * 40 * p.scale, s.top - 4, p.dir * (20 + Math.random() * 50), -30 - Math.random() * 50, 2 + Math.random() * 2);
            }
            this._endPlow();
        }
    }

    // ---------- panel decoration ----------

    _measureGaps() {
        const p = Main.panel;
        const L = p._leftBox, C = p._centerBox, R = p._rightBox;
        const xOf = a => a.get_transformed_position()[0] - this._mon.x;
        let leftEnd = xOf(L);
        for (const c of L.get_children())
            if (c.visible && c.width > 0) leftEnd = Math.max(leftEnd, xOf(c) + c.width);
        let rightStart = xOf(R) + R.width;
        for (const c of R.get_children())
            if (c.visible && c.width > 0) rightStart = Math.min(rightStart, xOf(c));
        const cx = xOf(C);
        this._gaps = [[leftEnd, cx], [cx + C.width, rightStart]];

        // Trees stay put while panel items (live CPU/net text, music titles)
        // change width; a tree only moves if an item would touch it, and only
        // hides if its gap stays too narrow for over a second.
        const half = this._panelH * 0.62 * 0.38 + 6;
        this._gaps.forEach(([a, b], k) => {
            const tr = this._trees[k];
            const fits = b - a >= 2 * half;
            if (fits) {
                tr.small = 0;
                if (tr.x === null || tr.x - half < a || tr.x + half > b || !tr.on)
                    tr.x = (a + b) / 2;
                tr.on = true;
            } else if (tr.on && (tr.small += 0.25) > 1.0) {
                tr.on = false;
            }
        });
    }

    _drawDeco(cr) {
        if (!this._settings.get_boolean('panel-trees')) return;
        const ph = this._panelH;
        this._trees.forEach((tr, k) => {
            if (!tr.on) return;
            cr.pushGroup();
            drawPine(cr, tr.x, ph - 3, Math.round(ph * 0.62), this._t, 7 + k * 3, { star: true });
            cr.popGroupToSource();
            cr.paintWithAlpha(0.8);
        });
        drawLightString(cr, 0, this._W, ph, this._t, 90);
    }

    // ---------- main loop ----------

    _frame() {
        const now = GLib.get_monotonic_time();
        const dt = Math.min(0.05, (now - this._last) / 1e6);
        this._last = now;
        this._t += dt;

        // decoration repaints a few times a second for the twinkle
        this._decoIn -= dt;
        if (this._decoIn <= 0 && this._deco.visible) {
            this._decoIn = 0.25;
            this._measureGaps();
            this._deco.queue_repaint();
        }
        if (this._deco.visible) this._stepFlight(dt);
        if (this._hidden) return;

        this._refreshIn -= dt;
        if (this._refreshIn <= 0) {
            this._refreshIn = 0.3;
            this._refreshWindows();
        }

        // gusty wind
        this._nextGust -= dt;
        if (this._nextGust <= 0) {
            this._windTarget = (Math.random() - 0.35) * this._cfg.wind * 2;
            this._nextGust = 3 + Math.random() * 6;
        }
        this._wind += (this._windTarget - this._wind) * Math.min(1, dt * 0.6);

        const mass = this._cfg.mass * this._fast;
        for (const f of this._flakes) {
            const prevY = f.y;
            f.y += f.vy * this._speed * dt;
            f.x += (this._wind * (0.5 + f.depth * 0.35) + Math.sin(this._t * f.freq + f.phase) * f.sway) * Math.sqrt(this._speed) * dt;
            if (f.depth > 0) {
                for (const s of this._surfaces) {
                    if (f.x < s.x0 || f.x >= s.x0 + s.width) continue;
                    const h = s.heightAt(f.x);
                    if (h < 0) continue;
                    const sy = s.top - h;
                    if (prevY <= sy && f.y >= sy) {
                        s.deposit(f.x, mass * (f.depth === 2 ? 1.4 : 0.8));
                        this._respawn(f);
                    }
                    break;
                }
            }
            if (f.y > this._H + 20 || f.x < -150 || f.x > this._W + 150)
                this._respawn(f);
            f.area.set_position(f.x - f.size / 2, f.y - f.size / 2);
        }

        // chunks: simple ballistic clumps that land on the ground pile
        for (let i = this._chunks.length - 1; i >= 0; i--) {
            const c = this._chunks[i];
            c.vy += 700 * dt;
            c.x += c.vx * dt;
            c.y += c.vy * dt;
            const g = this._ground.heightAt(c.x);
            if (c.y >= this._H - Math.max(0, g) || c.x < -50 || c.x > this._W + 50) {
                if (g >= 0) this._ground.deposit(c.x, c.size * 0.5);
                c.a.destroy();
                this._chunks.splice(i, 1);
                continue;
            }
            c.a.set_position(c.x - c.size / 2, c.y - c.size / 2);
        }

        // the plow comes out when the snow gets deep
        this._sinceGroundPlow += dt * this._fast;
        this._sinceWinPlow += dt * this._fast;
        if (!this._plow) {
            if (this._sinceGroundPlow > 90 && this._ground.mean > 6)
                this.sendPlow(this._ground);
            else if (this._sinceWinPlow > 45) {
                // the deepest exposed stretch of any window
                let best = null;
                for (const s of this._surfaces) {
                    if (s === this._ground) continue;
                    for (const g of s.segments()) {
                        if ((g[1] - g[0]) * BIN < 110) continue;
                        const m = s.segMean(g);
                        if (m > 2.5 && (!best || m > best.m)) best = { s, g, m };
                    }
                }
                if (best) this.sendPlow(best.s, best.g);
                else this._sinceWinPlow = 35;
            }
        }
        this._stepPlow(dt);

        // repaint piles: often while the plow works, else a few times a second
        for (const s of this._surfaces) {
            s.t = this._t;
            const every = s.plow ? 0 : 0.4;
            if (s.dirty && this._t - s.lastPaint >= every) {
                s.settle();
                s.dirty = false;
                s.lastPaint = this._t;
                s.area.queue_repaint();
            }
        }
    }

    // the plow visits the deepest window (falls back to the ground)
    sendPlowToWindow() {
        let best = null;
        for (const s of this._surfaces) {
            if (s === this._ground) continue;
            for (const g of s.segments()) {
                if ((g[1] - g[0]) * BIN < 110) continue;
                const m = s.segMean(g);
                if (!best || m > best.m) best = { s, g, m };
            }
        }
        if (best) this.sendPlow(best.s, best.g);
        else this.sendPlow(this._ground);
    }

    // test hook: a quick look at state
    stats() {
        return {
            flakes: this._flakes.length,
            windows: this._windows.size,
            groundMean: this._ground.mean.toFixed(1),
            winMeans: [...this._windows.values()].map(r => r.surface.mean.toFixed(1)),
            plow: this._plow ? Math.round(this._plow.x) : null,
            gaps: this._gaps.map(g => g.map(Math.round)),
            trees: this._trees.map(t => (t.on ? Math.round(t.x) : null)),
            sleigh: this._flight ? Math.round(this._flight.x) : null,
        };
    }

    destroy() {
        if (this._rebuildId) GLib.source_remove(this._rebuildId);
        this._rebuildId = 0;
        this._timeline?.stop();
        this._timeline = null;
        for (const [obj, id] of this._sigs) obj.disconnect(id);
        this._sigs = [];
        for (const rec of this._windows.values()) rec.surface.destroy();
        this._windows.clear();
        this._ground.destroy();
        this._deco.destroy();
        this._sleigh.destroy();
        this._layer.destroy();
        this._chunks = [];
        this._flakes = [];
    }
}
