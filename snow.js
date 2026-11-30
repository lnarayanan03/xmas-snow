// The snow scene: falling flakes, piles on windows and the screen bottom,
// pine trees, panel lights and the snowplow.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { drawFlake, drawPile, drawPine, drawPlow, drawLightString } from './draw.js';

const BIN = 4;                 // pile resolution, px
const WIN_AREA_H = 44;         // drawing room above a window's top edge (plow)
const GROUND_AREA_H = 64;      // drawing room at the bottom of the screen (plow)
const WIN_MAX = 5;             // deepest snow on a window, px: a fine dusting
const GROUND_MAX = 12;         // deepest snow on the ground, px
const MAX_CHUNKS = 40;

// Snow is fine dust: barely-there specks you notice only when you look.
// [speck count, landing mass, wind strength] per intensity
const INTENSITY = [
    { count: 120, mass: 0.35, wind: 6 },
    { count: 220, mass: 0.5, wind: 10 },
    { count: 360, mass: 0.7, wind: 16 },   // Buffalo lake-effect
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
        for (let d = -2; d <= 2; d++) {
            const i = b + d;
            if (i < 0 || i >= n) continue;
            const w = [0.15, 0.5, 1, 0.5, 0.15][d + 2];
            // snow does not pile as high right at an edge
            const edge = Math.min(i + 1, n - i) * BIN;
            const cap = this.maxH * Math.min(1, 0.25 + edge / 60);
            this.h[i] = Math.min(cap, this.h[i] + mass * w * 0.55);
        }
        this.dirty = true;
    }

    // Snow slumps: steep steps slide down to neighbours.
    settle() {
        const h = this.h;
        for (let i = 1; i < h.length; i++) {
            const d = h[i] - h[i - 1];
            if (Math.abs(d) > 0.6) {
                const m = (Math.abs(d) - 0.6) * 0.35 * Math.sign(d);
                h[i] -= m;
                h[i - 1] += m;
            }
        }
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
        const hv = this.vis.every(v => v) ? this.h : this.h.map((v, i) => (this.vis[i] ? v : 0));
        drawPile(cr, hv, BIN, baseY, 0);
        const p = this.plow;
        if (p) {
            cr.pushGroup();
            drawPlow(cr, p.x - this.x0, baseY - Math.min(4, this.heightAt(p.x) > 0 ? 2 : 0),
                p.dir, p.scale, this.t, p.mound);
            cr.popGroupToSource();
            cr.paintWithAlpha(p.alpha);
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

        this._buildFlakes();

        this._sigs = [
            [this._settings, this._settings.connect('changed::intensity', () => this._buildFlakes())],
            [this._settings, this._settings.connect('changed::panel-trees', () => this._deco.queue_repaint())],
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
    }

    // ---------- flakes ----------

    _buildFlakes() {
        this._flakeLayer.destroy_all_children();
        this._flakes = [];
        this._cfg = INTENSITY[this._settings.get_int('intensity')] ?? INTENSITY[1];
        for (let i = 0; i < this._cfg.count; i++) {
            const r = Math.random();
            // depth 0 = far (faintest, never lands), 2 = near
            const depth = r < 0.45 ? 0 : r < 0.82 ? 1 : 2;
            const d = DEPTH[depth];
            const size = d.size[0] + Math.random() * (d.size[1] - d.size[0]);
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
            if (changed) s.dirty = true;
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

    sendPlow(surface = this._ground) {
        if (this._plow) return;
        const ground = surface === this._ground;
        const dir = Math.random() < 0.5 ? 1 : -1;
        const scale = ground ? 0.8 : 0.55;
        const margin = ground ? -70 : 26;
        const start = dir > 0 ? surface.x0 + margin : surface.x0 + surface.width - margin;
        this._plow = {
            surface, dir, scale,
            x: start, start,
            end: dir > 0 ? surface.x0 + surface.width - margin : surface.x0 + margin,
            speed: ground ? 90 : 70,
            mound: 0,
            alpha: ground ? 1 : 0,
            fade: !ground,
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
            if (i < 0 || i >= s.h.length) continue;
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
        if (p.fade) {
            // fade in where it starts and out where it stops, on the window
            const dist = Math.min(Math.abs(p.x - p.start), Math.abs(p.end - p.x));
            p.alpha = Math.max(0, Math.min(1, dist / 40));
        }
        s.dirty = true;
        if (done) {
            if (s !== this._ground) {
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
        let leftEnd = L.x;
        for (const c of L.get_children()) if (c.visible) leftEnd = Math.max(leftEnd, L.x + c.x + c.width);
        let rightStart = R.x + R.width;
        for (const c of R.get_children()) if (c.visible && c.width > 0) rightStart = Math.min(rightStart, R.x + c.x);
        const gaps = [[leftEnd, C.x], [C.x + C.width, rightStart]];
        const key = JSON.stringify(gaps.map(g => g.map(Math.round)));
        if (key !== this._gapKey) {
            this._gapKey = key;
            this._gaps = gaps;
        }
    }

    _drawDeco(cr) {
        if (!this._settings.get_boolean('panel-trees')) return;
        const ph = this._panelH;
        for (const [a, b] of this._gaps) {
            // one small, quiet tree in the middle of each gap
            if (b - a < 60) continue;
            cr.pushGroup();
            drawPine(cr, (a + b) / 2, ph - 3, Math.round(ph * 0.62), this._t, a, { star: true });
            cr.popGroupToSource();
            cr.paintWithAlpha(0.8);
        }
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
            f.y += f.vy * dt;
            f.x += (this._wind * (0.5 + f.depth * 0.35) + Math.sin(this._t * f.freq + f.phase) * f.sway) * dt;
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
            if (this._sinceGroundPlow > 180 && this._ground.mean > 7)
                this.sendPlow(this._ground);
            else if (this._sinceWinPlow > 120) {
                const deep = this._surfaces.filter(s => s !== this._ground && s.mean > 3 && s.width > 260);
                if (deep.length) this.sendPlow(deep[0]);
                else this._sinceWinPlow = 100;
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
        const wins = this._surfaces.filter(s => s !== this._ground && s.width > 260);
        wins.sort((a, b) => b.mean - a.mean);
        this.sendPlow(wins[0] ?? this._ground);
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
        };
    }

    destroy() {
        this._timeline?.stop();
        this._timeline = null;
        for (const [obj, id] of this._sigs) obj.disconnect(id);
        this._sigs = [];
        for (const rec of this._windows.values()) rec.surface.destroy();
        this._windows.clear();
        this._ground.destroy();
        this._deco.destroy();
        this._layer.destroy();
        this._chunks = [];
        this._flakes = [];
    }
}
