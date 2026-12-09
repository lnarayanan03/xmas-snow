// The snow scene: falling flakes, piles on windows and the screen bottom,
// pine trees, panel lights and the snowplow.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { drawFlake, drawPile, drawHeap, drawHeapRoll, drawPine, drawPlow, drawLightString, drawSleigh, drawGiftBox } from './draw.js';

const BIN = 4;                 // pile resolution, px
const WIN_AREA_H = 54;         // drawing room above a window's top edge (plow)
const GROUND_AREA_H = 84;      // drawing room at the bottom of the screen (plow)
const WIN_MAX = 14;            // deepest snow on a window, px
const GROUND_MAX = 32;         // deepest snow on the ground, px: a real layer that builds up
const MAX_CHUNKS = 60;
const MAX_SMOKE = 70;          // exhaust smoke puffs from the working trucks
const MAX_GRAINS = 90;         // tiny bits: landing puffs, wind-blown surface snow

// a standard normal sample (for the flutter noise)
// how one landing spreads over its bin and four either side (a soft bell)
const DEPOSIT_W = [0.08, 0.25, 0.55, 0.85, 1, 0.85, 0.55, 0.25, 0.08];

function gauss() {
    return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(6.2832 * Math.random());
}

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
    { size: [2.5, 3.6], opacity: 165, vy: 40, sway: 9 },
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
        for (let d = -4; d <= 4; d++) {
            const i = b + d;
            if (i < seg[0] || i >= seg[1]) continue;
            const w = DEPOSIT_W[d + 4];
            // at an open edge the layer rounds off over a short shoulder
            // (where another window covers it, the pile just runs underneath)
            const l = seg[0] === 0 ? i + 1 : 99, r = seg[1] === n ? n - i : 99;
            const e = Math.min(1, Math.min(l, r) * BIN / 26);
            const cap = this.maxH * (0.55 + 0.45 * e * e * (3 - 2 * e));
            this.h[i] = Math.min(cap, this.h[i] + mass * w * 0.32);
            if (this.packed) this.packed[i] = 0;
        }
        this.dirty = true;
    }

    // Snow slumps: steep steps slide down to neighbours (a settled layer
    // is smooth, with only gentle drifts).
    settle() {
        const h = this.h;
        for (let i = 1; i < h.length; i++) {
            if (!this.vis[i] || !this.vis[i - 1]) continue;
            const d = h[i] - h[i - 1];
            if (Math.abs(d) > 0.4) {
                const m = (Math.abs(d) - 0.4) * 0.3 * Math.sign(d);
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

    // the heap a blade is shoving, as heights over each bin (0 where there is none)
    heapOverlay() {
        const H = this.heap;
        const n = this.h.length;
        if (!H || !H.n) return null;
        const out = new Float32Array(n);
        const rough = new Float32Array(n);
        const seed = new Int32Array(n).fill(-1);
        let any = false;
        for (let i = 0; i < n; i++) {
            const xc = this.x0 + i * BIN + BIN / 2;
            const u = (xc - H.x) * H.dir / BIN - 0.5;
            if (u < -1.2 || u >= H.n) continue;
            const k = Math.max(0, Math.floor(u)), f = Math.max(0, u - k);
            const a = H.cols[k], b = k + 1 < H.n ? H.cols[k + 1] : 0;
            const v = a + (b - a) * f;
            if (v > 0.05) {
                out[i] = v; seed[i] = k + H.id * 131; any = true;
                rough[i] = (H.rough?.[Math.min(H.n - 1, Math.round(u))] ?? 0) * Math.min(1, v / 6);
            }
        }
        return any ? [out, seed, rough] : null;
    }

    _draw(cr) {
        const baseY = this.areaH;
        const ov = this.heapOverlay();
        // each exposed stretch is its own little pile
        for (const [a, e] of this.segments()) {
            drawPile(cr, this.h.subarray(a, e), BIN, baseY, a * BIN);
            if (!ov) continue;
            // the shoved heap: the same soft snow as the layer, a little fuller
            const g = this.h.subarray(a, e), hp = ov[0].subarray(a, e), rg = ov[2].subarray(a, e);
            drawHeap(cr, g, hp, rg, BIN, baseY, a * BIN, this.heap.dir);
        }
        if (ov) this._drawRoll(cr, baseY);
    }

    // the heap turning over as it is pushed: lumps ride up the blade, over the
    // crest and down the round front; faint folds turn on the front face
    _drawRoll(cr, baseY) {
        const H = this.heap;
        if (!H || !(H.h > 2.5)) return;
        const h = H.h, flat = H.flat ?? 0, R = H.R ?? h, dir = H.dir, roll = H.roll ?? 0;
        const rbar = (R + h) / 2, P = flat + rbar * Math.PI / 2;
        const gAt = x => {
            const b = Math.floor((x - this.x0) / BIN);
            return b >= 0 && b < this.h.length && this.vis[b] ? this.h[b] : null;
        };
        const at = (sp, inset) => {
            let x, y, nx, ny;
            if (sp < flat) { x = sp; y = h * (0.84 + 0.16 * Math.sin(sp / Math.max(1, flat) * Math.PI / 2)); nx = 0; ny = 1; }
            else {
                const th = Math.min(Math.PI / 2, (sp - flat) / rbar);
                x = flat + R * Math.sin(th); y = h * Math.cos(th);
                nx = Math.sin(th); ny = Math.cos(th);
            }
            const sx = H.x + dir * (x - nx * inset);
            const g = gAt(sx);
            if (g === null) return null;
            return [sx - this.x0, baseY - g - (y - ny * inset)];
        };
        const lumps = [], arcs = [];
        const gap = Math.max(5, Math.min(9, h * 0.32));
        const n = Math.ceil(P / gap) + 1;
        const off = roll % gap;
        for (let j = 0; j < n; j++) {
            const sp = j * gap + off;
            if (sp > P) break;
            const idx = Math.floor((roll - off) / gap) - j;          // stays with the same lump as it travels
            const sd = (idx * 7919 + H.id) % 100000;
            const rr = (1.2 + Math.min(1.8, h * 0.06)) * (0.7 + ((sd * 13) % 10) / 16);
            const q = at(sp, rr * 0.55);
            if (!q) continue;
            // fade in at the blade, out where it meets the ground ahead
            const fa = Math.min(1, sp / (gap * 1.5)) * Math.min(1, (P - sp) / (gap * 1.2));
            if (fa <= 0.05) continue;
            lumps.push({ x: q[0], y: q[1], r: rr, a: fa, seed: sd });
        }
        // folds: short arcs on the front face, turning with the roll
        if (h > 6) {
            for (let m = 0; m < 3; m++) {
                const th0 = ((roll / rbar) * 0.9 + m * 0.55) % (Math.PI / 2);
                const k = 0.55 + 0.17 * m;
                const pts = [];
                for (let t = 0; t <= 4; t++) {
                    const th = Math.min(Math.PI / 2, th0 + t * 0.09);
                    const x = flat * k + R * k * Math.sin(th), y = h * (1 - k) * 0.5 + h * k * Math.cos(th);
                    const sx = H.x + dir * x, g = gAt(sx);
                    if (g === null) break;
                    pts.push([sx - this.x0, baseY - g - y]);
                }
                const fade = Math.sin(Math.min(Math.PI, th0 * 2));
                if (pts.length > 2) arcs.push({ pts, a: 0.13 * fade });
            }
        }
        drawHeapRoll(cr, lumps, arcs);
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
        // each visit is timed at random, and the truck and the sleigh never turn up
        // together: after either one leaves, nothing new starts for a quiet spell
        this._groundWait = 200 + Math.random() * 160;
        this._winWait = 150 + Math.random() * 120;
        this._quiet = 0;
        this._windows = new Map();   // window id -> { surface, rect }
        this._chunks = [];
        this._grains = [];
        this._grainPool = [];
        this._smoke = [];
        this._smokePool = [];
        this._breakIn = 8 + Math.random() * 14;   // next lump breaking off a window edge
        this._driftIn = 0;
        this._gifts = [];
        this._falling = [];     // snow layers whose window just vanished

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
        // the bar's normal height: the music pill can make the top bar taller for
        // a while, and the trees and reindeer must not grow with it
        this._barH = Math.min(this._panelH, 34);
        this._deco = new St.DrawingArea({ reactive: false, x: mon.x, y: mon.y, width: mon.width, height: this._panelH + 16 });
        paintOnce(this._deco, cr => this._drawDeco(cr));
        ui.insert_child_above(this._deco, Main.layoutManager.panelBox);
        this._gaps = [];
        this._trees = [{ x: null, on: false, small: 0 }, { x: null, on: false, small: 0 }];

        // reindeer + sleigh: their own small actor that flies across the top bar
        // small and quiet: about half the bar's height
        this._sleighS = this._barH * 0.6 / 26;
        this._sleighW = Math.ceil(150 * this._sleighS) + 8;
        this._sleigh = new St.DrawingArea({ reactive: false, visible: false,
            width: this._sleighW, height: this._barH, opacity: 215 });
        paintOnce(this._sleigh, cr => {
            const f = this._flight;
            if (!f) return;
            if (f.dir < 0) { cr.translate(this._sleighW, 0); cr.scale(-1, 1); }
            drawSleigh(cr, 4, this._barH * 0.8, this._sleighS, this._t);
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
        this._flight = { dir, x: dir > 0 ? -w : W, end: dir > 0 ? W : -w, speed: 130, paintIn: 0,
            // now and then a present slips out of the sack somewhere along the way
            dropAt: Math.random() < 0.5 ? W * (0.15 + Math.random() * 0.7) : null };
        this._sleigh.visible = true;
    }

    _endFlight() {
        this._flight = null;
        this._sleigh.visible = false;
        this._nextFlight = 70 + Math.random() * 280;      // anywhere from ~1 to ~6 min
        this._quiet = Math.max(this._quiet, 15 + Math.random() * 30);
    }

    _stepFlight(dt) {
        if (!this._flight) {
            this._nextFlight -= dt;
            if (this._nextFlight <= 0) {
                if (this._plow || this._quiet > 0) this._nextFlight = 10 + Math.random() * 30;
                else if (this._settings.get_boolean('reindeer')) this.sendReindeer();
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
        if (f.dropAt !== null && Math.abs(f.x + this._sleighW / 2 - f.dropAt) < 8) {
            f.dropAt = null;
            this.dropGift(f.x + (f.dir > 0 ? 8 : this._sleighW - 16) * this._sleighS, y + this._barH * 0.7);
        }
        if (f.dir > 0 ? f.x >= f.end : f.x <= f.end) this._endFlight();
    }

    // ---------- a window's snow dropping when the window vanishes ----------

    _stepFalling(dt) {
        for (let i = this._falling.length - 1; i >= 0; i--) {
            const fl = this._falling[i], s = fl.s;
            fl.vy = Math.min(1400, fl.vy + 1100 * dt);
            s.top += fl.vy * dt;
            s.area.set_position(s.x0, Math.round(s.top - s.areaH));
            // a few crumbs tear loose on the way down
            fl.crumbIn -= dt;
            if (fl.crumbIn <= 0) {
                fl.crumbIn = 0.05;
                const b = Math.floor(Math.random() * s.h.length);
                if (s.vis[b] && s.h[b] > 0.8)
                    this._chunk(s.x0 + b * BIN, s.top - s.h[b], (Math.random() - 0.5) * 30, fl.vy * 0.7, 2, s);
            }
            const mid = s.x0 + s.width / 2;
            const floor = this._H - Math.max(0, this._ground.heightAt(mid));
            if (s.top < floor) continue;
            // thump: the snow joins the pile at the bottom with a puff
            for (let b = 0; b < s.h.length; b++) {
                if (!s.vis[b] || s.h[b] < 0.2) continue;
                const x = s.x0 + b * BIN + BIN / 2;
                if (x >= 0 && x < this._W) this._ground.deposit(x, s.h[b] * 0.8);
                if (s.h[b] > 1 && Math.random() < 0.12)
                    this._chunk(x, floor - 2, (Math.random() - 0.5) * 90, -60 - Math.random() * 110, 2 + Math.random() * 1.5);
            }
            s.destroy();
            this._falling.splice(i, 1);
        }
    }

    // ---------- presents ----------

    // A present tumbles down and rests in the snow for a while. Purely decorative:
    // not reactive, so clicks go straight through to whatever is underneath.
    dropGift(x = this._W * (0.2 + Math.random() * 0.6), y = this._panelH) {
        if (this._gifts.length >= 3) return;
        const w = Math.round(8 + Math.random() * 3);
        const colour = Math.floor(Math.random() * 4);
        const area = new St.DrawingArea({ reactive: false, width: w + 4, height: w + 4,
            pivot_point: new Graphene.Point({ x: 0.5, y: 0.5 }) });
        paintOnce(area, cr => drawGiftBox(cr, 2, 2, w, colour));
        this._surfaceLayer.add_child(area);
        this._gifts.push({ area, w, x, y, vy: 25, spin: (Math.random() - 0.5) * 160,
            angle: 0, phase: Math.random() * 6, landed: false, life: 45 });
    }

    _stepGifts(dt) {
        for (let i = this._gifts.length - 1; i >= 0; i--) {
            const g = this._gifts[i];
            if (!g.landed) {
                g.vy = Math.min(70, g.vy + 40 * dt);       // drifts down, not a plummet
                g.y += g.vy * dt;
                g.x += Math.sin(this._t * 1.4 + g.phase) * 14 * dt;
                g.angle += g.spin * dt;
                const floor = this._H - Math.max(0, this._ground.heightAt(g.x)) - g.w * 0.45;
                if (g.y >= floor) {
                    g.y = floor;
                    g.landed = true;
                    g.angle = (Math.random() - 0.5) * 16;   // settles a little askew
                    for (let k = 0; k < 4; k++)
                        this._chunk(g.x, floor + g.w * 0.3, (Math.random() - 0.5) * 60, -40 - Math.random() * 40, 2);
                }
            } else {
                // sits in the snow, gets dusted over, then quietly fades away
                g.y = this._H - Math.max(0, this._ground.heightAt(g.x)) - g.w * 0.45;
                g.life -= dt;
                g.area.opacity = Math.round(255 * Math.min(1, Math.max(0, g.life / 4)));
                if (g.life <= 0) {
                    g.area.destroy();
                    this._gifts.splice(i, 1);
                    continue;
                }
            }
            g.area.rotation_angle_z = g.angle;
            g.area.set_position(Math.round(g.x - g.w / 2 - 2), Math.round(g.y - g.w / 2 - 2));
        }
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
        for (const f of this._flakes ?? []) f.area.destroy();
        this._flakes = [];
        const k = Math.min(2.2, Math.max(0.6, this._settings.get_double('flake-size')));
        this._cfg = INTENSITY[this._settings.get_int('intensity')] ?? INTENSITY[1];
        for (let i = 0; i < this._cfg.count; i++) {
            const r = Math.random();
            // depth 0 = far (faintest, never lands), 2 = near
            const depth = r < 0.45 ? 0 : r < 0.82 ? 1 : 2;
            const d = DEPTH[depth];
            const size = k * (d.size[0] + Math.random() * (d.size[1] - d.size[0]));
            const box = Math.ceil(size * 1.25) + 2;     // fluffy flakes spread past their size a little
            const seed = Math.random() * 1000;
            const area = new St.DrawingArea({
                reactive: false, width: box, height: box,
                opacity: Math.round(d.opacity * (0.7 + Math.random() * 0.4)),
            });
            paintOnce(area, (cr, w) => drawFlake(cr, size, seed, w));
            this._flakeLayer.add_child(area);
            const vy = d.vy * (0.75 + Math.random() * 0.5);
            const f = {
                area, size, depth, op: area.opacity, half: box / 2,
                x: Math.random() * this._W,
                y: Math.random() * this._H,
                vy,                                  // its own terminal speed
                vx: 0, cy: vy,                       // current velocity
                nx: 0, ny: 0,                        // wandering flutter (noise)
                phase: Math.random() * 6.28,
                phase2: Math.random() * 6.28,
                freq: 0.3 + Math.random() * 0.6,
                freq2: 1.1 + Math.random() * 1.4,
                sway: d.sway * (0.5 + Math.random()),
                // light specks catch the air quickly and get pushed around more
                tau: 0.25 + Math.random() * 0.5 + depth * 0.15,
                drag: 0.75 + Math.random() * 0.5,
                rest: 0, restMax: 0, on: null,
            };
            this._flakes.push(f);
        }
    }

    _respawn(f) {
        f.y = this._panelH - f.size - Math.random() * 40;
        f.x = Math.random() * (this._W + 200) - 100 - this._wind * 2;
        f.vx = this._wind * 0.5;
        f.cy = f.vy * this._speed;
        f.rest = 0;
        f.on = null;
        f.area.opacity = f.op;
    }

    // The air is not one rigid sheet: gusts roll across the screen as waves,
    // so neighbouring specks get pushed by different amounts at different times.
    _windAt(x, y) {
        const t = this._t, w = this._wind;
        return w * (0.55 + 0.45 * Math.sin(x * 0.0032 - t * 0.85 + y * 0.0021))
            + this._cfg.wind * 0.35 * Math.sin(y * 0.0055 + x * 0.0011 + t * 0.37);
    }

    // a lazy vertical eddy: when it is windy some specks hang, a few even lift
    _liftAt(x, y) {
        const gust = Math.min(1.2, Math.abs(this._wind) / this._cfg.wind);
        return Math.sin(x * 0.0061 + y * 0.0034 - this._t * 0.6) * (0.12 + 0.3 * gust);
    }

    _stepFlake(f, dt, mass) {
        if (f.rest > 0) {
            // a speck that landed sits on the snow for a moment, then melts into it
            f.rest -= dt;
            const s = f.on;
            const h = s ? s.heightAt(f.x) : -1;
            if (f.rest <= 0 || h < 0 || !this._surfaces.includes(s)) {
                this._respawn(f);
            } else {
                f.y = s.top - h - f.size * 0.3;
                f.area.opacity = Math.round(f.op * Math.min(1, f.rest / f.restMax * 1.6));
                f.area.set_position(f.x - f.half, f.y - f.half);
                return;
            }
        }

        const sp = this._speed, rt = Math.sqrt(dt);
        // flutter: a slowly wandering random push, sideways and up/down
        f.nx += -f.nx * 1.3 * dt + gauss() * 1.6 * f.sway * rt;
        f.ny += -f.ny * 0.9 * dt + gauss() * 0.3 * f.vy * rt;
        // swing like a falling leaf: two pendulums out of step
        const swing = (Math.sin(this._t * f.freq + f.phase) +
            0.45 * Math.sin(this._t * f.freq2 + f.phase2)) * f.sway;
        const tx = (this._windAt(f.x, f.y) * (0.5 + f.depth * 0.35) * f.drag + swing + f.nx) * Math.sqrt(sp);
        // a speck sliding sideways falls slower; eddies hold some up
        const ty = Math.max(-0.25 * f.vy,
            f.vy * sp * (1 - this._liftAt(f.x, f.y) * f.drag) + f.ny - Math.abs(swing) * 0.35);
        const k = 1 - Math.exp(-dt / f.tau);
        f.vx += (tx - f.vx) * k;
        f.cy += (ty - f.cy) * k;

        const prevY = f.y;
        f.x += f.vx * dt;
        f.y += f.cy * dt;
        if (f.depth > 0) {
            for (const s of this._surfaces) {
                if (f.x < s.x0 || f.x >= s.x0 + s.width) continue;
                const h = s.heightAt(f.x);
                if (h < 0) continue;
                const sy = s.top - h;
                if (prevY <= sy && f.y >= sy) {
                    s.deposit(f.x, mass * (f.depth === 2 ? 1.4 : 0.8));
                    // the near, bigger specks break up a little when they hit
                    if (f.depth === 2 && Math.random() < 0.4) this._puff(f.x, sy, 1 + (Math.random() < 0.4), f.vx);
                    f.rest = f.restMax = 0.5 + Math.random() * 1.1;
                    f.on = s;
                    f.y = sy - f.size * 0.3;
                    f.area.set_position(f.x - f.half, f.y - f.half);
                    return;
                }
                break;
            }
        }
        if (f.y > this._H + 20 || f.y < -40 || f.x < -150 || f.x > this._W + 150)
            this._respawn(f);
        f.area.set_position(f.x - f.half, f.y - f.half);
    }

    // ---------- grains: the tiniest bits of snow ----------

    // skim = a surface the grain skitters along (wind-blown snow) instead of flying
    _grain(x, y, vx, vy, life, size = 1, skim = null, op = 150) {
        if (this._grains.length >= MAX_GRAINS) return;
        let a = this._grainPool.pop();
        if (!a) {
            a = new St.Widget({ reactive: false,
                style: 'background-color: rgba(255,255,255,0.95); border-radius: 2px;' });
            this._flakeLayer.add_child(a);
        }
        a.set_size(size, size);
        a.opacity = op;
        a.show();
        this._grains.push({ a, x, y, vx, vy, life, max: life, size, skim, op });
    }

    // a landing speck or lump bursts into a few bits that hop and settle
    _puff(x, y, n, vx = 0) {
        for (let i = 0; i < n; i++)
            this._grain(x, y - 1, vx * 0.3 + (Math.random() - 0.5) * 50, -15 - Math.random() * 35,
                0.35 + Math.random() * 0.4, Math.random() < 0.5 ? 1 : 1.5, null, 120);
    }

    // A puff of exhaust smoke (or a soft cloud of snow dust when white):
    // it rises, swells, drifts with the wind and thins out.
    _smokePuff(x, y, vx, vy, life, r0, r1, grey, op) {
        if (this._smoke.length >= MAX_SMOKE) return;
        let a = this._smokePool.pop();
        if (!a) {
            a = new St.Widget({ reactive: false, width: 32, height: 32 });
            a.set_pivot_point(0.5, 0.5);
            this._layer.add_child(a);
        }
        const g = Math.round(grey * 255);
        a.style = `border-radius: 16px; background-gradient-direction: radial; ` +
            `background-gradient-start: rgba(${g},${g},${Math.min(255, g + 8)},0.85); ` +
            `background-gradient-end: rgba(${g},${g},${Math.min(255, g + 8)},0);`;
        // under the truck, so it comes out from behind the stack
        if (this._plow?.actor && this._plow.actor.get_parent() === this._layer)
            this._layer.set_child_below_sibling(a, this._plow.actor);
        a.opacity = 0;
        a.show();
        this._smoke.push({ a, x, y, vx, vy, life, max: life, r0, r1, op });
    }

    _stepSmoke(dt) {
        for (let i = this._smoke.length - 1; i >= 0; i--) {
            const m = this._smoke[i];
            m.life -= dt;
            if (m.life <= 0) {
                m.a.hide();
                this._smokePool.push(m.a);
                this._smoke.splice(i, 1);
                continue;
            }
            const k = 1 - m.life / m.max;              // 0 -> 1 over its life
            m.vx += (this._windAt(m.x, m.y) * 0.5 - m.vx) * Math.min(1, dt * 1.2);
            m.vy += (-14 - m.vy) * Math.min(1, dt * 1.5);   // warm: it rises, slows
            m.x += m.vx * dt;
            m.y += m.vy * dt;
            const r = m.r0 + (m.r1 - m.r0) * Math.sqrt(k);
            m.a.set_scale(r / 16, r / 16);
            // quick to appear, slow to thin out
            const o = k < 0.12 ? k / 0.12 : Math.pow(1 - (k - 0.12) / 0.88, 1.6);
            m.a.opacity = Math.round(m.op * o);
            m.a.set_position(Math.round(m.x - 16), Math.round(m.y - 16));
        }
    }

    // where the exhaust stack's top is now, in screen pixels
    _stackTop(p) {
        const [sx, sy] = p.ground ? [-15.5, -57] : [-26, -42];
        const a = (p.ang + (p.sp ?? 0)) * Math.PI / 180;
        const lx = sx * p.dir * p.scale, ly = sy * p.scale;
        return [p.x + lx * Math.cos(a) - ly * Math.sin(a), p.y + (p.bz ?? 0) + lx * Math.sin(a) + ly * Math.cos(a)];
    }

    // exhaust: a lazy wisp when cruising, thick dark bursts when it works hard
    _exhaustStep(p, dt) {
        const big = p.ground ? 1 : 0.65;
        let rate = 1.2 + 4 * (p.strain ?? 0), grey = 0.62 - 0.22 * (p.strain ?? 0), size = 1;
        if (p.phase === 'bog') { rate = 16; grey = 0.3; size = 1.25; }
        else if (p.phase === 'gather') {
            // revving: the smoke comes in throttle blips
            const blip = Math.sin(p.pt * Math.PI * 2 * 3.2) > 0.55;
            rate = blip ? 26 : 3; grey = blip ? 0.24 : 0.45; size = blip ? 1.35 : 1;
        } else if (p.phase === 'ram') { rate = 18; grey = 0.28; size = 1.3; }
        else if (p.phase === 'backoff') { rate = 7; grey = 0.45; }
        p.smokeAcc = (p.smokeAcc ?? 0) + rate * dt;
        while (p.smokeAcc >= 1) {
            p.smokeAcc -= 1;
            const [x, y] = this._stackTop(p);
            this._smokePuff(x + (Math.random() - 0.5) * 2, y,
                -p.dir * (p.v ?? 0) * 0.25 + (Math.random() - 0.5) * 12, -30 - Math.random() * 25 * size,
                (1.1 + Math.random() * 0.9) * (0.8 + 0.4 * size),
                2.2 * big * size, (9 + Math.random() * 6) * big * size, grey + (Math.random() - 0.5) * 0.06,
                Math.round((70 + 90 * (1 - grey)) * (p.ground ? 1 : 0.8)));
        }
    }

    // the body on its springs: pitch (deg) and bounce (px), kicked by events
    _chassisStep(p, dt) {
        const k = 90, c = 7;
        p.sp = p.sp ?? 0; p.spv = p.spv ?? 0; p.bz = p.bz ?? 0; p.bzv = p.bzv ?? 0;
        // revving rocks it on its springs; spinning tyres make it hop
        if (p.phase === 'gather' && Math.sin(p.pt * Math.PI * 2 * 3.2) > 0.9) p.spv += -p.dir * 10 * dt * 60 * 0.05;
        if (p.phase === 'bog' && Math.random() < dt * 9) { p.bzv -= 6 + Math.random() * 10; p.spv += (Math.random() - 0.5) * 8; }
        p.spv += (-k * p.sp - c * p.spv) * dt;
        p.sp += p.spv * dt;
        p.bzv += (-k * 1.6 * p.bz - c * 1.2 * p.bzv) * dt;
        p.bz += p.bzv * dt;
        p.sp = Math.max(-6, Math.min(6, p.sp));
        p.bz = Math.max(-4, Math.min(3, p.bz));
    }

    _stepGrains(dt) {
        for (let i = this._grains.length - 1; i >= 0; i--) {
            const g = this._grains[i];
            g.life -= dt;
            if (g.skim) {
                // blown along the top of the snow, hopping a little
                g.vx += (this._windAt(g.x, g.y) * 2.2 - g.vx) * Math.min(1, dt * 3);
                g.x += g.vx * dt;
                const h = this._surfaces.includes(g.skim) ? g.skim.heightAt(g.x) : -1;
                if (h < 0) {
                    // ran off the edge: it falls
                    g.skim = null;
                    g.vy = 0;
                    g.life = Math.max(g.life, 1.5);
                } else {
                    g.y = g.skim.top - h - g.size - Math.abs(Math.sin(g.life * 9)) * 1.5;
                }
            } else {
                g.vy += 260 * dt;
                g.vx += (this._windAt(g.x, g.y) * 0.6 - g.vx) * Math.min(1, dt * 1.5);
                g.x += g.vx * dt;
                g.y += g.vy * dt;
                if (g.y > this._H - Math.max(0, this._ground.heightAt(g.x))) g.life = 0;
            }
            if (g.life <= 0 || g.x < -20 || g.x > this._W + 20) {
                g.a.hide();
                this._grainPool.push(g.a);
                this._grains.splice(i, 1);
                continue;
            }
            g.a.opacity = Math.round(g.op * Math.min(1, g.life / g.max * 2.5));
            g.a.set_position(Math.round(g.x), Math.round(g.y));
        }
    }

    // ---------- the snow moves once it is down ----------

    // Wind drifts surface snow downwind: it creeps, banks up against walls and
    // blows off open edges. A few grains visibly skitter along the top.
    _drift(dt) {
        const strength = Math.abs(this._wind) / this._cfg.wind;
        if (strength < 0.35) return;
        const dir = Math.sign(this._wind);
        const k = Math.min(0.08, (strength - 0.35) * 0.05) * dt * 2;
        for (const s of this._surfaces) {
            const n = s.h.length;
            for (const [a, e] of s.segments()) {
                const open = dir > 0 ? e === n : a === 0;
                // walk upwind -> downwind... backwards, so each bit moves one bin a step
                for (let j = 0; j < e - a; j++) {
                    const i = dir > 0 ? e - 1 - j : a + j;
                    const m = Math.max(0, s.h[i] - 0.3) * k;
                    if (m <= 0) continue;
                    const to = i + dir;
                    s.h[i] -= m;
                    if (to >= a && to < e) s.h[to] = Math.min(s.maxH, s.h[to] + m);
                    else if (!open) s.h[i] += m;        // banks up against the covering window
                    // else: blown off the edge
                }
                // a grain or two skitters along a deep enough stretch
                if (s.segMean([a, e]) > 1 && Math.random() < strength * 0.25 * ((e - a) / 100)) {
                    const b = a + Math.floor(Math.random() * (e - a));
                    this._grain(s.x0 + b * BIN, s.top - s.h[b], this._wind, 0,
                        0.8 + Math.random() * 1.2, 1, s, 130);
                }
                if (open && s !== this._ground && s.h[dir > 0 ? e - 1 : a] > 0.8 && Math.random() < strength * 0.3) {
                    const x = dir > 0 ? s.x0 + e * BIN - 1 : s.x0 + a * BIN + 1;
                    this._grain(x, s.top - 2, this._wind * 0.8, -5, 1.5 + Math.random(), 1, null, 120);
                }
            }
            s.dirty = true;
        }
    }

    // Now and then a lump at a window's open edge gives way and drops; it breaks
    // up where it lands and the snow behind it slumps into the gap.
    _crumble() {
        const cands = [];
        for (const s of this._surfaces) {
            if (s === this._ground || s.plow) continue;
            const n = s.h.length;
            for (const [a, e] of s.segments()) {
                if (e - a < 8) continue;
                if (a === 0 && s.h[1] > 1.2) cands.push({ s, b: 0, dir: -1 });
                if (e === n && s.h[n - 2] > 1.2) cands.push({ s, b: n - 1, dir: 1 });
                // or a bit somewhere along the face breaks off
                if (s.segMean([a, e]) > 2) cands.push({ s, b: a + 3 + Math.floor(Math.random() * (e - a - 6)), dir: 0 });
            }
        }
        if (!cands.length) return;
        const { s, b, dir } = cands[Math.floor(Math.random() * cands.length)];
        const w = 2 + Math.floor(Math.random() * 4);
        let lost = 0;
        for (let j = 0; j < w; j++) {
            const i = dir >= 0 ? b - j : b + j;
            if (i < 0 || i >= s.h.length || !s.vis[i]) continue;
            const m = s.h[i] * (dir ? 0.85 - j * 0.12 : 0.5);
            s.h[i] -= m;
            lost += m;
        }
        s.dirty = true;
        const x = s.x0 + b * BIN + BIN / 2;
        const pieces = Math.min(5, 1 + Math.round(lost / 2.5));
        for (let k = 0; k < pieces; k++) {
            const vx = dir ? dir * (6 + Math.random() * 18) : (Math.random() - 0.5) * 20;
            // a middle lump just tumbles off the front face
            this._chunk(x + (Math.random() - 0.5) * w * BIN, s.top - Math.random() * 3,
                vx, dir ? -5 - Math.random() * 15 : 10 + Math.random() * 20,
                1.5 + Math.random() * 1.5, s);
        }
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

        // windows that still exist (on any workspace, not minimized)
        const alive = new Set();
        for (const actor of global.get_window_actors()) {
            const w = actor.meta_window;
            if (w && !w.minimized) alive.add(w.get_id());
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
                // window moved: the snow lags behind and spills off the trailing side
                if (rec.surface.plow) this._dropPlow();
                const dx = x - rec.x, dy = y - rec.y;
                const el = Math.max(0.03, this._t - (rec.seen ?? this._t - 0.3));
                rec.x = x; rec.y = y; rec.w = rect.width;
                rec.surface.place(x, y, rect.width);
                this._jolt(rec.surface, dx, dy, el);
                this._moving = 0.6;
            }
            rec.seen = this._t;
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
                // the plow's stretch changed shape under it: it falls off
                if (s.plow) this._dropPlow();
            }
            s.stack = idx;
        });

        for (const [id, rec] of this._windows) {
            if (seen.has(id)) continue;
            if (rec.surface.plow) this._dropPlow();
            this._windows.delete(id);
            if (!alive.has(id) && !this._hidden) {
                // closed or minimized: the house is gone, its snowy roof drops
                this._falling.push({ s: rec.surface, vy: 0, crumbIn: 0 });
            } else {
                this._shakeOff(rec.surface);
                rec.surface.destroy();
            }
        }
        // surfaces of higher windows win the landing test
        this._surfaces = [...this._windows.values()].map(r => r.surface)
            .sort((a, b) => b.stack - a.stack);
        this._surfaces.push(this._ground);
    }

    // ---------- chunks (snow falling off things, plow spray) ----------

    _chunk(x, y, vx, vy, size, from = null, mass = null) {
        if (this._chunks.length >= MAX_CHUNKS) return false;
        const a = new St.Widget({
            reactive: false, width: size, height: size,
            opacity: mass !== null ? 235 : 170,
            style: `background-color: rgba(255,255,255,0.9); border-radius: ${size}px;`,
        });
        this._flakeLayer.add_child(a);
        this._chunks.push({ a, x, y, vx, vy, size, from, mass });
        return true;
    }

    _shakeOff(s) {
        const n = s.h.length;
        let total = 0;
        for (let i = 0; i < n; i += 3) {
            const m = s.h[i];
            total += m;
            if (m > 1.5 && Math.random() < 0.35)
                this._chunk(s.x0 + i * BIN, s.top - m / 2, (Math.random() - 0.5) * 40, -10 - Math.random() * 40, 2 + Math.min(2, m / 3), s);
        }
        s.clear();
    }

    // A window was moved by (dx, dy) over el seconds. The snow has inertia:
    // it slides back against the motion and spills off the trailing edge, more
    // the faster the move; a sharp drop lifts it and it lands back down.
    _jolt(s, dx, dy, el) {
        const vx = dx / el, vy = dy / el;
        const n = s.h.length;
        const slip = Math.min(1, Math.max(0, (Math.abs(vx) - 60) / 900));
        const k = Math.min(n, Math.round(Math.abs(dx) * slip / BIN));
        if (k > 0) {
            const back = -Math.sign(dx);        // snow moves this way relative to the window
            const h = Array.from(s.h);
            for (let i = 0; i < n; i++) {
                const j = i - back * k;           // where bin i's snow came from
                s.h[i] = j >= 0 && j < n ? h[j] : 0;
            }
            // what slid past the trailing edge falls, still moving a bit with the window
            for (let j = 0; j < k; j++) {
                const src = back < 0 ? j : n - 1 - j;
                if (h[src] < 0.4 || !s.vis[src]) continue;
                const x = back < 0 ? s.x0 - (k - j) * BIN * 0.5 : s.x0 + s.width + (k - j) * BIN * 0.5;
                const big = h[src] > 2.5 && Math.random() < 0.5;
                if (big) this._chunk(x, s.top - h[src] / 2, vx * (1 - slip) * 0.4 + back * Math.random() * 30,
                    -10 - Math.random() * 30, 1.5 + Math.min(2, h[src] / 3), s);
                else this._grain(x, s.top - h[src] / 2, vx * (1 - slip) * 0.4 + back * Math.random() * 40,
                    -Math.random() * 30, 1.5 + Math.random(), 1.5, null, 150);
            }
            for (let i = 0; i < n; i++) if (!s.vis[i]) s.h[i] = 0;
        }
        // yanked down faster than things fall: the top layer lifts off and drops back
        if (vy > 250) {
            const lift = Math.min(0.7, (vy - 250) / 1200);
            for (let i = 0; i < n; i += 2) {
                if (!s.vis[i] || s.h[i] < 0.8 || Math.random() > lift) continue;
                const m = s.h[i] * lift * 0.5;
                s.h[i] -= m;
                this._chunk(s.x0 + i * BIN, s.top - s.h[i] - 3 - Math.random() * vy * 0.02,
                    (Math.random() - 0.5) * 30, -Math.random() * 20, 1.5 + Math.min(1.5, m), null);
            }
        }
        // any brisk move shakes loose a few bits from the surface too
        const speed = Math.hypot(vx, vy);
        if (speed > 300) {
            const p = Math.min(0.25, (speed - 300) / 4000);
            for (let i = 0; i < n; i += 3)
                if (s.vis[i] && s.h[i] > 1 && Math.random() < p)
                    this._grain(s.x0 + i * BIN, s.top - s.h[i], vx * 0.2 + (Math.random() - 0.5) * 40,
                        -20 - Math.random() * 40, 0.8 + Math.random() * 0.6, 1, null, 130);
        }
        s.dirty = true;
    }

    // ---------- plow ----------

    // seg = [startBin, endBin) of an exposed stretch; default: the deepest one
    sendPlow(surface = this._ground, seg = null) {
        if (this._plow) return;
        const ground = surface === this._ground;
        if (ground) { this._sendGroundPlow(); return; }
        const n = surface.h.length;
        if (!seg) {
            const segs = surface.segments().filter(g => ground || (g[1] - g[0]) * BIN >= 110);
            segs.sort((a, b) => surface.segMean(b) - surface.segMean(a));
            seg = segs[0];
        }
        if (!seg) return;
        const scale = ground ? 1.05 : 0.55;
        const A = surface.x0 + seg[0] * BIN, B = surface.x0 + seg[1] * BIN;
        // which ends are open (the window's real edge) vs. tucked under another window
        const openL = seg[0] === 0, openR = seg[1] === n;
        let dir;
        if (openL !== openR) dir = openR ? 1 : -1;      // push out the open side
        else {
            // both ends free (the ground, or an uncovered window): take turns,
            // one trip from the left, the next from the right
            this._plowSide = -(this._plowSide ?? (Math.random() < 0.5 ? 1 : -1));
            dir = this._plowSide;
        }
        const hide = 64 * scale;                            // fully behind a covered edge
        const pos = (edge, open) => {
            if (ground) return edge === 'L' ? A - 90 : B + 90;
            if (!open) return edge === 'L' ? A - hide : B + hide;
            return edge === 'L' ? A + 22 * scale : B - 22 * scale;
        };
        const startOpen = dir > 0 ? openL : openR;
        const start = dir > 0 ? pos('L', openL) : pos('R', openR);
        const farOpen = dir > 0 ? openR : openL;
        // push until the scoop's lip reaches the far edge
        const edge = dir > 0 ? B : A;
        const stop = edge - dir * 44 * scale;
        this._plow = {
            surface, dir, scale, seg, ground, edge, farOpen,
            x: start, start, stop,
            // a fully open window: the truck is dropped in from above and lands
            y: ground || !startOpen ? surface.top : this._panelH - 20,
            vy: 0, ang: 0, on: surface,
            phase: ground || !startOpen ? 'push' : 'drop',
            pt: 0, speed: ground ? 90 : 70, mound: 0, load: 0, lift: 0, tip: 0,
            // hide only the part tucked under a covering window, never the open edge
            clip: ground || (openL && openR) ? null : [openL ? -1e5 : A, openR ? 1e5 : B],
        };
        const p = this._plow;
        if (!ground && farOpen) {
            // a loader's job: scoop the stretch in a few bucket loads, each one
            // carried to the open edge and poured over it, then drive off
            let total = 0;
            for (let i = seg[0]; i < seg[1]; i++) total += Math.max(0, surface.h[i] - 0.5);
            const len = Math.abs(stop - start);
            const k = total < 30 || len < 60 ? 1 : 3;           // three loads, each carried out and poured
            p.marks = [];
            for (let i = 1; i <= k; i++) p.marks.push(start + (stop - start) * i / k);
            p.loadNo = 0;
            p.loader = true;
            p.fill = 0;                 // how full the bucket LOOKS (0-1): fills as it digs, empties as it pours
            p.segFrom = start;
        }
        this._makeTruck(this._plow);
        surface.plow = this._plow;
        this._heapInit(this._plow);
        if (ground) {
            this._sinceGroundPlow = 0;
            this._groundWait = 200 + Math.random() * 160;
        } else {
            this._sinceWinPlow = 0;
            this._winWait = 150 + Math.random() * 120;
        }
    }

    // The ground is cleared in one pass: the truck comes in from one side
    // with the blade down, gathers everything and drives off the other side.
    // It takes turns which side it starts from.
    _sendGroundPlow() {
        const surface = this._ground;
        this._plowSide = -(this._plowSide ?? (Math.random() < 0.5 ? 1 : -1));
        const dir = this._plowSide;
        this._plow = {
            surface, ground: true, scale: 1.05, seg: [0, surface.h.length],
            dir, x: dir > 0 ? -90 : this._W + 90, y: surface.top,
            vy: 0, ang: 0, on: surface, phase: 'push', pt: 0, speed: 90,
            mound: 0, load: 0, lift: 0, tip: 0, flow: 0, clip: null,
        };
        this._makeTruck(this._plow);
        surface.plow = this._plow;
        this._heapInit(this._plow);
        this._sinceGroundPlow = 0;
        this._groundWait = 200 + Math.random() * 160;
    }

    _makeTruck(p) {
        const sc = p.scale;
        p.ax = Math.ceil(110 * sc) + 4;
        p.ay = Math.ceil(66 * sc) + 4;
        const h = p.ay + Math.ceil(10 * sc) + 4;
        p.actor = new St.DrawingArea({ reactive: false, width: 2 * p.ax, height: h });
        p.actor.set_pivot_point(0.5, p.ay / h);
        p.lastX ??= p.x;
        p.roll ??= 0;
        paintOnce(p.actor, cr => drawPlow(cr, p.ax, p.ay, p.dir, sc, this._t, {
            kind: p.ground ? 'plow' : 'loader',
            mound: 0, lift: p.lift, tip: p.tip,
            flow: 0, rev: !!p.rev, roll: p.roll, strain: p.strain ?? 0,
            // a window only holds a dusting: the bucket shows how far this load has got
            load: p.ground ? p.load : (p.fill ?? 0) * 11,
        }));
        this._layer.insert_child_above(p.actor, this._surfaceLayer);
        this._placeTruck(p);
    }

    _placeTruck(p) {
        const a = p.actor;
        p.roll = (p.roll ?? 0) + (p.x - (p.lastX ?? p.x)) * p.dir / p.scale + (p.spinD ?? 0) / p.scale;
        p.spinD = 0;
        p.lastX = p.x;
        a.set_position(Math.round(p.x - p.ax), Math.round(p.y - p.ay));
        // straining against the heap: the whole truck shudders
        // engine vibration: a fast buzz (two frequencies, a touch of noise),
        // not random jumps; plus the body moving on its springs
        const sh = p.shake ?? 0, t = this._t;
        const big = p.ground ? 1 : 0.7;
        a.translation_x = sh > 0.01 ? (Math.sin(t * 79) * 0.6 + Math.sin(t * 47) * 0.4 + (Math.random() - 0.5) * 0.4) * 1.4 * sh * big : 0;
        a.translation_y = (sh > 0.01 ? (Math.sin(t * 103) * 0.6 + Math.sin(t * 61 + 1) * 0.4) * 1.1 * sh * big : 0) + (p.bz ?? 0);
        a.rotation_angle_z = p.ang + (p.sp ?? 0) + (sh > 0.01 ? Math.sin(t * 37) * 0.35 * sh : 0);
        // driving in from / out under a covering window: hide the covered part
        if (p.clip && p.on === p.surface) {
            const l = Math.max(-400, p.clip[0] - (p.x - p.ax));
            const r = Math.min(a.width + 400, p.clip[1] - (p.x - p.ax));
            a.set_clip(l, -200, r - l, a.height + 400);
        } else if (a.has_clip) {
            a.remove_clip();
        }
        a.queue_repaint();
    }

    // the truck is gone off-screen (or tucked under a window): put it away
    _endPlow() {
        const p = this._plow;
        if (!p) return;
        if (p.surface.plow === p) { p.surface.plow = null; p.surface.dirty = true; }
        if (p.heap && this._surfaces.includes(p.surface)) this._heapRelease(p);
        else if (p.surface.heap === p.heap) p.surface.heap = null;
        p.actor?.destroy();
        this._plow = null;
        this._quiet = Math.max(this._quiet, 15 + Math.random() * 30);
    }

    // its window moved or went away under it: the truck does not vanish, it drops
    _dropPlow() {
        const p = this._plow;
        if (!p || p.ground || p.phase === 'fall' || p.phase === 'drive') return;
        if (p.surface.plow === p) p.surface.plow = null;
        if (p.heap) this._heapRelease(p);
        // whatever is in the scoop tumbles out
        p.mound += p.load; p.load = 0; p.lift = 0; p.tip = 0;
        this._spillMound(p, 0.3);
        p.clip = null;
        p.phase = 'fall';
        p.vy = 0;
        p.from = p.surface;
        p.on = null;
    }

    // the load leaves the scoop's lip in an arc out past the open edge
    _throw(p) {
        const lipX = p.x + p.dir * 44 * p.scale;
        const lipY = p.y - (24 + 16 * p.lift) * p.scale;
        const n = Math.min(18, 3 + Math.round(p.load / 4));
        for (let k = 0; k < n; k++)
            this._chunk(lipX + p.dir * Math.random() * 6, lipY - Math.random() * 5,
                p.dir * (110 + Math.random() * 130), -110 - Math.random() * 120,
                1.8 + Math.random() * 2, p.surface);
        for (let k = 0; k < 4; k++)
            this._grain(lipX, lipY, p.dir * (60 + Math.random() * 140), -60 - Math.random() * 120,
                0.6 + Math.random() * 0.6, 1, null, 140);
        p.load = 0;
    }

    // where the bucket's top lip is right now (it pours over this)
    _lip(p) {
        const up = p.lift * 16, th = p.tip * 0.9;
        const dx = 11, dy = -17;
        const xr = dx * Math.cos(th) - dy * Math.sin(th);
        const yr = dx * Math.sin(th) + dy * Math.cos(th);
        return [p.x + p.dir * p.scale * (33 + xr), p.y + p.scale * (-10 - up + yr)];
    }

    // pour some of the load out over the lip: it drops, it is not flung
    _pour(p, mass) {
        p.load = Math.max(0, p.load - mass);
        p.pourAcc = (p.pourAcc ?? 0) + mass;
        const [lx, ly] = this._lip(p);
        while (p.pourAcc > 0.6) {
            const m = Math.min(p.pourAcc, 1 + Math.random() * 1.8);
            const ok = this._chunk(lx + p.dir * Math.random() * 3, ly + Math.random() * 3,
                p.dir * (8 + Math.random() * 16), 10 + Math.random() * 20,
                2.4 + Math.min(2.6, m * 0.7), p.surface, m);
            if (!ok) break;               // too many in the air: keep it for the next frame
            p.pourAcc -= m;
        }
        if (Math.random() < 0.5)
            this._grain(lx, ly, p.dir * (10 + Math.random() * 30), Math.random() * 20,
                0.6 + Math.random() * 0.5, 1, null, 130);
    }

    _spillMound(p, kick) {
        const blade = p.x + p.dir * 40 * p.scale;
        const n = Math.min(16, 2 + Math.round(p.mound / 5));
        for (let k = 0; k < n; k++)
            this._chunk(blade + p.dir * Math.random() * 10, p.y - 3 - Math.random() * 10 * p.scale,
                p.dir * (25 + Math.random() * 60) * kick * 2, -20 - Math.random() * 90 * kick,
                2 + Math.random() * 1.8, p.ground ? null : p.surface);
        p.mound = 0;
    }

    // surface right under x, at or below y (higher windows first), or the ground
    _landingUnder(x, prevY, y, skip) {
        for (const s of this._surfaces) {
            if (s === skip && s !== this._ground) continue;
            const h = s.heightAt(x);
            if (h < 0) continue;
            const sy = s.top - h;
            if (prevY <= sy && y >= sy) return [s, sy];
        }
        const gy = this._H - Math.max(0, this._ground.heightAt(x));
        return y >= gy ? [this._ground, gy] : null;
    }

    // clear what the blade sweeps between two x positions into the heap
    _sweep(p, x0, x1) {
        const s = p.surface;
        const a = Math.min(x0, x1), b = Math.max(x0, x1);
        for (let x = a; x <= b + BIN; x += BIN) {
            const i = Math.floor((x - s.x0) / BIN);
            if (i < p.seg[0] || i >= p.seg[1]) continue;
            if (s.h[i] > 0.5) {
                p.mound += s.h[i] - 0.5;
                s.h[i] = 0.5;
            }
        }
    }

    // ---------- the heap in front of the blade ----------
    // Real snow does not flow off a blade like water: it piles up against it
    // into a crumbly wedge at the angle snow can stand at, the wedge grows
    // with every metre, lumps break off its front face and roll ahead, and
    // once it is as tall as the blade it boils over the ends. The heap lives
    // on the surface (drawn with the ground's own snow) and stays where it is
    // if the truck backs off.

    _heapInit(p) {
        const g = p.ground;
        p.face = (g ? 52 : 46) * p.scale;                 // blade foot / bucket mouth, ahead of the middle
        p.bladeH = g ? 36 * p.scale : 20 * p.scale;       // how tall the heap can stand against it
        p.repose = g ? 3.0 : 2.3;                         // slope it slumps back to per 4-px column
        p.crit = p.repose * (g ? 2.0 : 1.7);              // packed snow holds steeper than that until a slab breaks
        p.pack = g ? 0.8 : 0.8;                           // pushed snow packs denser
        p.heapCap = p.bladeH * p.bladeH / (2 * p.repose) + p.bladeH * 4;
        const n = g ? 110 : 56;
        p.heap = { x: p.x + p.dir * p.face, dir: p.dir, cols: new Float32Array(n), rough: new Float32Array(n), n,
            id: Math.floor(Math.random() * 1e5), t: 0 };
        p.v = 0; p.strain = 0; p.shake = 0; p.spinD = 0; p.stuckN = 0; p.sinceStuck = 0;
        // ground: most passes bog down once or twice; the loader only now and then
        p.stuckPlan = g ? (Math.random() < 0.8 ? (Math.random() < 0.4 ? 2 : 1) : 0) : (Math.random() < 0.35 ? 1 : 0);
        p.surface.heap = p.heap;
    }

    _heapMass(p) {
        let m = 0;
        for (const v of p.heap.cols) m += v;
        return m;
    }

    // snow the blade just scraped up goes in at the foot of the heap
    _heapAdd(p, m) {
        const c = p.heap.cols, r = p.heap.rough;
        m *= p.pack;
        c[0] += m * 0.6;
        c[1] += m * 0.4;
        // fresh snow broken up by the blade: a lumpy surface
        if (m > 0.05) r[0] = Math.random() < 0.3 ? 0.4 + Math.random() * 2.6 : r[0] * 0.5 + Math.random() * 1.2;
    }

    // move the heap k columns away from the blade (lumps travel with it)
    _heapShift(H, k) {
        const c = H.cols, r = H.rough;
        for (let i = H.n - 1; i >= 0; i--) {
            c[i] = i - k >= 0 ? c[i - k] : 0;
            r[i] = i - k >= 0 ? r[i - k] : Math.random() * 1.5;
        }
    }

    _heapStep(p, dt, moving) {
        const H = p.heap, c = H.cols, s = p.surface;
        H.t += dt;
        // The heap is one rounded mass, like a snowball being rolled: as tall
        // as it can stand against the blade, with a round front that rolls over
        // the snow ahead. It grows taller, then longer, as it gathers snow.
        let tip = this._heapShape(p, dt);
        // more than the blade can hold rolls off the ends as loose powder
        const over = this._heapMass(p) - p.heapCap * 1.6;
        if (over > 0) {
            const lose = Math.min(over, dt * 40);
            for (let i = 0; i < H.n; i++) c[i] *= 1 - lose / Math.max(1e-3, this._heapMass(p));
            p.spillAcc = (p.spillAcc ?? 0) + lose;
            const topY = s.top - (H.h ?? p.bladeH) - Math.max(0, s.heightAt(H.x));
            while (p.spillAcc > 0.8) {
                p.spillAcc -= 0.8;
                this._grain(H.x + p.dir * Math.random() * 8, topY - Math.random() * 3,
                    p.dir * (10 + Math.random() * 35) * (Math.random() < 0.5 ? 1 : -0.4), -30 - Math.random() * 50,
                    0.5 + Math.random() * 0.4, 1.5, null, 150);
            }
        }
        // now and then a small lump tumbles off the rolling front, runs ahead
        // and is gathered up again
        if (moving && tip > 2 && (p.v ?? 0) > 8 && Math.random() < dt * (p.ground ? 1.4 : 0.6) * Math.min(1, (H.h ?? 0) / 10)) {
            const k = Math.max(1, tip - 1);
            const m = Math.min(c[k] * 0.3, p.ground ? 1.2 : 0.5);
            if (m > 0.15) {
                const x = H.x + p.dir * (k + 0.5) * BIN;
                const y = s.top - Math.max(0, s.heightAt(x)) - Math.max(2, c[k] * 0.5);
                if (this._chunk(x, y, p.dir * ((p.v ?? 0) * 1.1 + 8 + Math.random() * 18), -6 - Math.random() * 14,
                    (p.ground ? 2 : 1.4) + Math.random(), null, m)) c[k] -= m;
            }
        }
        // powder blown off the crest while it is shoved along
        if (moving && c[0] > 4 && Math.random() < dt * Math.min(6, (p.v ?? 0) / 20) * (p.ground ? 1 : 0.4)) {
            const k = Math.floor(Math.random() * Math.max(1, tip));
            const x = H.x + p.dir * (k + 0.5) * BIN;
            this._grain(x, s.top - Math.max(0, s.heightAt(x)) - c[k] - 1, p.dir * (20 + Math.random() * 40), -20 - Math.random() * 40,
                0.4 + Math.random() * 0.4, 1, null, 150);
        }
        // the part pushed past the end: off screen, under a covering window, or over an open edge
        const seg = p.seg;
        const lo = s.x0 + seg[0] * BIN, hi = s.x0 + seg[1] * BIN;
        for (let i = 0; i < H.n; i++) {
            if (c[i] <= 0) continue;
            const x = H.x + p.dir * (i + 0.5) * BIN;
            if (x >= lo && x < hi && x > -40 && x < this._W + 40) continue;
            const m = c[i];
            c[i] = 0;
            if (!p.ground && p.farOpen && m > 0.3) {
                p.edgeAcc = (p.edgeAcc ?? 0) + m;
                const ex = p.dir > 0 ? hi : lo;
                while (p.edgeAcc > 0.8) {
                    const mm = Math.min(p.edgeAcc, 1.4);
                    if (!this._chunk(ex + p.dir * 2, s.top - 2 - Math.random() * 4, p.dir * (10 + Math.random() * 25), Math.random() * 15,
                        2 + Math.min(2, mm), s, mm)) break;
                    p.edgeAcc -= mm;
                }
            }
        }
        s.dirty = true;
    }

    // Ease the heap toward a rounded mound of its own mass: flat-topped against
    // the blade, a round rolling front. Returns the last column with snow.
    _heapShape(p, dt) {
        const H = p.heap, c = H.cols;
        let M = 0;
        for (let i = 0; i < H.n; i++) M += c[i];
        if (M < 0.3) { H.h = 0; return 0; }
        // M = h * (flat + R*pi/4) in column units, with flat = 0.35h, R = 1.15h
        let h = Math.sqrt(M * BIN / 1.253);
        let R = 1.15 * h / BIN, flat = 0.35 * h / BIN;
        if (h > p.bladeH) {
            h = p.bladeH;
            R = 1.15 * h / BIN;
            flat = Math.max(0.35 * h / BIN, M / h - R * Math.PI / 4);
        }
        flat = Math.min(flat, H.n - 2 - R);
        const tgt = H.tgt ??= new Float32Array(H.n);
        let T = 0;
        for (let i = 0; i < H.n; i++) {
            const x = i + 0.5;
            let v = 0;
            // the crest leans forward (it is rolling over), the front is round
            if (x < flat) { const q = x / Math.max(1, flat); v = h * (0.84 + 0.16 * Math.sin(q * Math.PI / 2)); }
            else {
                const u = (x - flat) / R;
                if (u < 1) v = h * Math.pow(1 - u * u, 0.55);
            }
            tgt[i] = v; T += v;
        }
        const k = T > 0 ? M / T : 0, e = Math.min(1, dt * 9);
        let S = 0;
        for (let i = 0; i < H.n; i++) { c[i] += (tgt[i] * k - c[i]) * e; if (c[i] < 0.02) c[i] = 0; S += c[i]; }
        if (S > 0) for (let i = 0; i < H.n; i++) c[i] *= M / S;      // no snow made or lost by the easing
        H.h = h; H.flat = flat * BIN; H.R = R * BIN;
        // fresh lumps are small: the rolling look comes from the lumps drawn on it
        for (let i = 0; i < H.n; i++) H.rough[i] = Math.min(H.rough[i], 1.1) * (c[i] > 0.5 ? 1 : 0);
        let tip = 0;
        for (let i = 0; i < H.n; i++) if (c[i] > 0.6) tip = i;
        return tip;
    }

    // drop the heap where it is: it becomes ordinary snow on the surface
    _heapRelease(p) {
        const H = p.heap, s = p.surface;
        if (!H) return;
        for (let i = 0; i < H.n; i++) {
            if (H.cols[i] <= 0) continue;
            const b = Math.floor((H.x + p.dir * (i + 0.5) * BIN - s.x0) / BIN);
            if (b >= 0 && b < s.h.length && s.vis[b]) s.h[b] += H.cols[i];
        }
        H.cols.fill(0);
        if (s.heap === H) s.heap = null;
        s.dirty = true;
    }

    // Shoving it along: slower the bigger it gets; now and then it is too much
    // and the truck bogs down (see the 'bog' phase).
    _pushStep(p, dt) {
        const s = p.surface;
        const load = Math.min(1, this._heapMass(p) / p.heapCap);
        const want = p.speed * (1 - (p.ground ? 0.45 : 0.35) * load);
        p.v += (want - p.v) * Math.min(1, dt * (p.v < want ? 1.6 : 3));
        const prevFace = p.x + p.dir * p.face;
        p.x += p.dir * p.v * dt;
        let atStop = false;
        if (!p.ground && p.stop !== undefined && (p.dir > 0 ? p.x >= p.stop : p.x <= p.stop)) { p.x = p.stop; atStop = true; }
        const face = p.x + p.dir * p.face;
        // the heap has to move with the blade: everything it would overlap is shoved forward
        const H = p.heap;
        const shift = (face - H.x) * p.dir / BIN;
        if (shift > 0) {
            const k = Math.floor(shift);
            if (k > 0) {
                this._heapShift(H, k);
                // what was pushed out of the first columns is crammed in at the blade
                H.x += p.dir * k * BIN;
            }
        }
        const before = p.mound;
        p.mound = 0;
        this._sweep(p, prevFace, atStop && p.edge !== undefined ? p.edge : face);
        this._heapAdd(p, p.mound);
        p.mound = before;
        H.roll = (H.roll ?? 0) + p.v * dt;          // the mass turns over as it is shoved
        this._heapStep(p, dt, true);
        p.strain += (load * 0.7 - p.strain) * Math.min(1, dt * 2);
        p.ang += (0 - p.ang) * Math.min(1, dt * 4);
        p.sinceStuck += dt;
        // too much in front: it bogs down (once or twice a pass, not at the very ends)
        const inView = p.ground ? (p.x > this._W * 0.12 && p.x < this._W * 0.88) : !atStop;
        if (p.stuckN < p.stuckPlan && load > 0.85 && p.sinceStuck > 5 && inView && Math.random() < dt * 0.9) {
            p.phase = 'bog'; p.pt = 0; p.stuckN++;
        }
        return atStop;
    }

    // Bogged down: wheels spin, snow sprays out behind, it shudders. Then it
    // backs off, gathers itself and hits the heap again, harder.
    _stuckStep(p, dt) {
        const s = p.surface, ease = v => v * v * (3 - 2 * v);
        const wx = this._wheelXs(p);
        const rear = wx[0];
        if (p.phase === 'bog') {
            p.v *= Math.max(0, 1 - dt * 7);
            p.x += p.dir * p.v * dt;
            p.spinD += dt * (p.ground ? 260 : 160);        // tyres turning, going nowhere
            p.shake = 1;
            p.strain = 1;
            p.dig = Math.min(p.ground ? 2.5 : 1, (p.dig ?? 0) + dt * 2);
            if (Math.random() < dt * (p.ground ? 30 : 14))
                this._grain(rear - p.dir * 4 * p.scale, s.top - 2, -p.dir * (60 + Math.random() * 110), -30 - Math.random() * 70,
                    0.4 + Math.random() * 0.4, Math.random() < 0.5 ? 1 : 1.5, null, 160);
            // the heap barely gives
            this._heapStep(p, dt, false);
            if (p.pt > (p.ground ? 1.3 : 0.9)) {
                p.phase = 'backoff'; p.pt = 0; p.backFrom = p.x;
                p.spv += p.dir * 14;            // the clutch bites in reverse: it nods
            }
        } else if (p.phase === 'backoff') {
            // reverse out, blade up a touch; the heap stays where it is
            p.shake = Math.max(0, p.shake - dt * 4);
            p.dig = Math.max(0, (p.dig ?? 0) - dt * 3);
            const dist = (p.ground ? 46 : 26) * p.scale;
            const f = Math.min(1, Math.abs(p.x - p.backFrom) / dist);
            p.v = -(p.ground ? 70 : 45) * Math.sin(Math.PI * Math.max(0.12, Math.min(0.95, f)));
            p.x += p.dir * p.v * dt;
            p.lift = 0.25 * Math.sin(Math.PI * f);
            p.ang += (0 - p.ang) * Math.min(1, dt * 5);
            p.strain = 0.4;
            this._heapStep(p, dt, false);
            if (f >= 0.97 || p.pt > 2.5) { p.phase = 'gather'; p.pt = 0; p.v = 0; }
        } else if (p.phase === 'gather') {
            // a breath, revving
            p.strain = 1;
            p.lift *= Math.max(0, 1 - dt * 6);
            // revving: the buzz swells with each throttle blip
            p.shake = Math.sin(p.pt * Math.PI * 2 * 3.2) > 0.55 ? 0.9 : 0.4;
            this._heapStep(p, dt, false);
            if (p.pt > (p.ground ? 0.9 : 0.7)) {
                p.phase = 'ram'; p.pt = 0; p.lift = 0;
                // full throttle: it squats on its rear wheels and belches smoke
                p.spv += -p.dir * 26;
                p.bzv += 8;
                const [x, y] = this._stackTop(p);
                const big = p.ground ? 1 : 0.65;
                for (let j = 0; j < (p.ground ? 7 : 4); j++)
                    this._smokePuff(x + (Math.random() - 0.5) * 4, y - j * 2, -p.dir * 10 + (Math.random() - 0.5) * 20, -40 - Math.random() * 40,
                        1.6 + Math.random() * 0.8, 3 * big, (13 + Math.random() * 8) * big, 0.2 + Math.random() * 0.08, 190);
            }
        } else if (p.phase === 'ram') {
            // full power at it
            p.shake = 0.55;
            p.strain = 1;
            p.v = Math.min(p.speed * 2.1, p.v + (p.ground ? 420 : 300) * dt);
            p.x += p.dir * p.v * dt;
            const face = p.x + p.dir * p.face;
            this._heapStep(p, dt, false);
            if ((face - p.heap.x) * p.dir >= 0) this._impact(p);
        }
    }

    // the blade hits the heap at speed: it lurches forward and bursts
    _impact(p) {
        const H = p.heap, c = H.cols, s = p.surface;
        const k = (p.ground ? 4 : 3) + Math.floor(Math.random() * 3);
        this._heapShift(H, k);
        H.x = p.x + p.dir * p.face;
        H.roll = (H.roll ?? 0) + k * BIN * 1.5;
        // a good part bursts out to the sides and over the top
        let crest = 0;
        for (let i = 0; i < H.n; i++) crest = Math.max(crest, c[i]);
        const lost = 0.15;
        for (let i = 0; i < H.n; i++) c[i] *= 1 - lost;
        const n = p.ground ? 14 : 6;
        for (let j = 0; j < n; j++) {
            const i = k + Math.floor(Math.random() * 6);
            const x = H.x + p.dir * (i + 0.5) * BIN;
            const y = s.top - Math.max(0, s.heightAt(x)) - crest * (0.6 + Math.random() * 0.4);
            const m = Math.min(c[i] * 0.25, p.ground ? 1.6 : 0.6);
            if (this._chunk(x, y, p.dir * (40 + Math.random() * 120) * (Math.random() < 0.8 ? 1 : -0.3), -60 - Math.random() * 120,
                (p.ground ? 2.4 : 1.6) + Math.random() * 2, null, m > 0.2 ? m : null) && m > 0.2) c[i] -= m;
        }
        const topY = s.top - crest;
        for (let j = 0; j < (p.ground ? 22 : 9); j++)
            this._grain(H.x + p.dir * Math.random() * 30, topY - Math.random() * 6, (Math.random() - 0.3) * p.dir * 160,
                -50 - Math.random() * 120, 0.5 + Math.random() * 0.6, Math.random() < 0.5 ? 1 : 2, null, 180);
        // the truck lurches: nose up, then it carries on, slowed
        p.ang = -p.dir * (p.ground ? 3.2 : 2.2);
        // the jolt goes through the body: nose kicks up, it bounces and settles
        p.spv += -p.dir * (p.ground ? 45 : 30);
        p.bzv -= p.ground ? 30 : 18;
        // a soft cloud of snow dust where it hit
        for (let j = 0; j < (p.ground ? 7 : 4); j++)
            this._smokePuff(H.x + p.dir * Math.random() * 24, topY - Math.random() * 8,
                p.dir * (20 + Math.random() * 50), -20 - Math.random() * 30, 1.2 + Math.random() * 0.8,
                3, (p.ground ? 16 : 10) + Math.random() * 8, 0.97, 120);
        p.v = p.speed * 0.45;
        p.shake = 1;
        p.dig = 0;
        p.phase = 'push';
        p.pt = 0;
        p.sinceStuck = 0;
        s.dirty = true;
    }

    _stepPlow(dt) {
        const p = this._plow;
        if (!p) return;
        const s = p.surface;
        p.pt += dt;
        this._chassisStep(p, dt);
        if (p.phase !== 'drop' && p.actor) this._exhaustStep(p, dt);
        const surfY = sf => {
            let h = 0;
            for (const wx of this._wheelXs(p)) h += Math.max(0, sf.heightAt(wx));
            h /= this._wheelXs(p).length;
            // the big truck sinks well into the snow; the little loader is light:
            // it rides up on top of the snow, its tyres only pressing in a touch
            if (p.ground) return sf.top - Math.min(7, h);
            return sf.top - Math.max(0, h - Math.min(1.5, h * 0.1));
        };
        // the loader tilts as it climbs over the snow (front tyre higher = nose up)
        const slope = sf => {
            const [r, f] = this._wheelXs(p);
            const hr = Math.max(0, sf.heightAt(r)), hf = Math.max(0, sf.heightAt(f));
            return -p.dir * Math.atan2(hf - hr, 37 * p.scale) * 180 / Math.PI;
        };

        p.flow = 0;
        p.rev = p.phase === 'reverse' || p.phase === 'back' || p.phase === 'backoff';
        if (p.phase !== 'bog' && p.phase !== 'gather') p.shake = Math.max(0, (p.shake ?? 0) - dt * 3);
        if (!['push', 'bog', 'backoff', 'gather', 'ram'].includes(p.phase)) p.strain = Math.max(0, (p.strain ?? 0) - dt);

        if (p.phase === 'drop') {
            // lowered in from above: falls onto the window, bounces once, settles
            const prev = p.y;
            p.vy += 900 * dt;
            p.y += p.vy * dt;
            // it lands ON the snow (light: the snow holds it up)
            const land = surfY(s);
            if (prev <= land && p.y >= land) {
                p.y = land;
                if (p.vy > 160) {
                    p.vy = -p.vy * 0.22;
                    this._puff(p.x - 20 * p.scale, land, 1);
                    this._puff(p.x + 20 * p.scale, land, 1);
                } else {
                    p.vy = 0;
                    p.phase = 'push';
                }
            }
        } else if (p.phase === 'push') {
            const atStop = this._pushStep(p, dt);
            p.y = surfY(s) + (p.dig ?? 0);
            if (p.loader) {
                const mark = p.marks[p.loadNo];
                // bucket flat on the surface, nose dipped a touch into the snow
                p.tip += (0.07 - p.tip) * Math.min(1, dt * 6);
                p.lift += (0 - p.lift) * Math.min(1, dt * 6);
                // a little of what it gathers is already riding in the bucket
                // (it fills as it bites in: the heap in front feeds the bucket, never
                // drains it while still digging)
                p.fill = Math.max(p.fill, p.fill + (Math.min(0.6, 0.08 + this._heapMass(p) / p.heapCap * 0.6) - p.fill) * Math.min(1, dt * 2));
                if (p.phase === 'push' && (atStop || (p.dir > 0 ? p.x >= mark : p.x <= mark))) {
                    p.phase = 'curl';
                    p.pt = 0;
                    p.curlM = this._heapMass(p);
                    p.load = p.curlM;
                }
                this._placeTruck(p);
                return;
            }
            if (p.ground && (p.dir > 0 ? p.x > this._W + 90 : p.x < -90)) { this._endPlow(); return; }
            if (atStop && p.phase === 'push') {
                p.phase = p.farOpen ? 'kick' : 'under';
                p.pt = 0;
                // what is in front goes with it
                p.mound += this._heapMass(p);
                p.heap.cols.fill(0);
            }
        } else if (p.phase === 'bog' || p.phase === 'backoff' || p.phase === 'gather' || p.phase === 'ram') {
            this._stuckStep(p, dt);
            p.y = surfY(s) + (p.dig ?? 0);
        } else if (p.phase === 'curl') {
            // bucket full: curl it back so nothing spills, raise it a little
            const f = Math.min(1, p.pt / 0.6), e = f * f * (3 - 2 * f);
            if (p.tip0 === undefined) p.tip0 = p.tip;
            p.tip = p.tip0 + (-0.55 - p.tip0) * e;
            p.lift = 0.35 * e;
            // the heap in front is scooped in: it shrinks as the bucket fills
            if (p.heap) {
                const keep = 1 - e;
                for (let i = 0; i < p.heap.n; i++) p.heap.cols[i] = Math.min(p.heap.cols[i], (p.heap.cols0 ??= Float32Array.from(p.heap.cols))[i] * keep);
                s.dirty = true;
                const want = Math.max(p.fill, Math.min(1.1, 0.45 + (p.curlM ?? 0) / p.heapCap * 0.75));
                p.fill = Math.max(p.fill, p.fill + (want - p.fill) * e * Math.min(1, dt * 8));
                if (f >= 1) { p.heap.cols.fill(0); p.heap.cols0 = undefined; }
            }
            // the weight comes up: the loader sits back on its rear wheels for a moment
            p.ang = -p.dir * 2.2 * Math.sin(Math.PI * f);
            if (f >= 1) p.tip0 = undefined;
            if (f >= 1) {
                const atStop = p.dir > 0 ? p.x >= p.stop - 0.5 : p.x <= p.stop + 0.5;
                p.phase = atStop ? 'pour' : 'carry';
                p.pt = 0;
            }
        } else if (p.phase === 'carry') {
            // drive the load over to the open edge, a little slower with it held up
            p.x += p.dir * p.speed * 0.8 * dt;
            p.ang = p.dir * 0.5 * Math.sin(p.pt * 9) * Math.min(1, p.pt * 2);    // gentle bob of the full bucket
            if (p.dir > 0 ? p.x >= p.stop : p.x <= p.stop) { p.x = p.stop; p.phase = 'pour'; p.pt = 0; }
            p.y = surfY(s);
        } else if (p.phase === 'pour') {
            // creep up to the edge, raise the bucket over it and slowly tip it:
            // the snow pours out of the lip and falls down past the window
            const t = p.pt, ease = v => v * v * (3 - 2 * v);
            if (p.load0 === undefined) { p.load0 = p.load; p.fill0 = p.fill ?? 0; }
            if (t < 0.6) {
                const f = ease(t / 0.6);
                p.lift = 0.35 + 0.65 * f;
                p.x = p.stop + p.dir * 8 * p.scale * f;
                p.ang *= Math.max(0, 1 - dt * 8);
            } else if (t < 2.4) {
                // tip slowly; it speeds up a little once the snow starts sliding
                const f = (t - 0.6) / 1.8, g = f < 0.5 ? f * 0.8 : 0.4 + (f - 0.5) * 1.2;
                p.tip = -0.55 + 1.65 * g;
                // the weight goes forward as it tips: the nose dips, then lifts as it empties
                p.ang = p.dir * 1.6 * Math.sin(Math.PI * Math.min(1, f * 1.2));
                // what you see in the bucket runs out with the load
                const runOut = Math.max(0, Math.min(1, (p.tip + 0.15) / 1.0));
                if (p.loader) p.fill = p.fill0 * (1 - runOut);
                // the load runs out over the lip as the bucket passes level
                const left = p.load0 * Math.max(0, Math.min(1, 1 - (p.tip + 0.15) / 1.0));
                if (p.load > left) this._pour(p, p.load - left);
                // the visible stream of snow running over the lip: as thick as the bucket looked full,
                // strongest in the middle of the tip, a dribble at the start and the end
                if ((p.fill0 ?? 0) > 0.05 && p.tip > -0.3 && p.tip < 1.0) {
                    const [lx, ly] = this._lip(p);
                    const k = Math.sin(Math.PI * Math.max(0, Math.min(1, (p.tip + 0.3) / 1.3)));
                    const rate = (4 + 34 * p.fill0) * k;
                    // a short curtain: lumps leave the lip one after another, not all at once
                    p.streamAcc = (p.streamAcc ?? 0) + rate * dt;
                    while (p.streamAcc >= 1) {
                        p.streamAcc -= 1;
                        const big = Math.random() < 0.3;
                        this._chunk(lx + p.dir * (Math.random() * 4 - 1), ly + Math.random() * 3,
                            p.dir * (5 + Math.random() * 16), 8 + Math.random() * 22,
                            (big ? 3.2 : 2) + Math.random() * 1.4, p.surface);
                    }
                    for (let j = 0; j < 3; j++)
                        if (Math.random() < dt * 26 * k) this._grain(lx, ly, p.dir * (4 + Math.random() * 26), 4 + Math.random() * 26, 0.6 + Math.random() * 0.5, 1, null, 150);
                }
            } else if (t < 3.1) {
                if (p.load > 0) this._pour(p, p.load);
                if (p.loader) p.fill = 0;
                p.ang *= Math.max(0, 1 - dt * 6);
                // a last shake of the empty bucket
                const sh = (t - 2.4) < 0.18 ? Math.sin((t - 2.4) * 70) * 0.06 : 0;
                const f = ease((t - 2.4) / 0.7);
                p.tip = 1.1 * (1 - f) + sh;
                p.lift = 1 - f;
                p.x = p.stop + p.dir * 8 * p.scale * (1 - f);
            } else {
                p.tip = 0; p.lift = 0; p.x = p.stop; p.load = 0; p.load0 = undefined; p.ang = 0;
                p.fill = 0; p.fill0 = undefined; p.streamAcc = 0;
                if (p.pourAcc > 0) {           // the last dribble lands below the edge
                    const [lx] = this._lip(p);
                    if (lx >= 0 && lx < this._W) this._ground.deposit(lx, p.pourAcc);
                    p.pourAcc = 0;
                }
                p.loadNo++;
                if (p.loadNo < p.marks.length) {
                    p.phase = 'reverse';
                    p.backTo = p.marks[p.loadNo - 1] - p.dir * 14 * p.scale;
                } else {
                    p.phase = 'drive'; p.on = s; p.clip = null;
                }
                p.pt = 0;
            }
        } else if (p.phase === 'reverse') {
            // back up to where the next load starts, bucket down again
            p.x -= p.dir * p.speed * 1.3 * dt;
            p.ang *= Math.max(0, 1 - dt * 6);
            if (p.dir > 0 ? p.x <= p.backTo : p.x >= p.backTo) {
                p.x = p.backTo; p.phase = 'push'; p.pt = 0; p.segFrom = p.x; p.v = 0;
                p.heap.x = p.x + p.dir * p.face;
            }
            p.y = surfY(s);
        } else if (p.phase === 'kick') {
            // one swing of the C-scoop: scoop the heap up, swing it high and
            // fling it out over the open edge, then lower the scoop again
            const t = p.pt, ease = v => v * v * (3 - 2 * v);
            if (t < 0.3) {                                   // scoop: curl back under the heap
                const take = Math.min(p.mound, (p.mound + p.load) * dt / 0.3 + 0.5);
                p.mound -= take; p.load += take;
                p.tip = -0.55 * ease(t / 0.3);
                p.lift = 0.25 * ease(t / 0.3);
            } else if (t < 0.65) {                           // raise, holding the load
                p.mound = 0;
                p.tip = -0.55;
                p.lift = 0.25 + 0.75 * ease((t - 0.3) / 0.35);
            } else if (t < 0.8) {                            // flick it forward hard
                const f = ease((t - 0.65) / 0.15);
                p.lift = 1;
                p.tip = -0.55 + 1.5 * f;
                p.x = p.stop + p.dir * 5 * p.scale * f;      // the truck rocks into the throw
                if (p.load > 0 && p.tip > 0.1) this._throw(p);
            } else if (t < 1.3) {                            // settle back down
                const f = ease((t - 0.8) / 0.5);
                p.tip = 0.95 * (1 - f);
                p.lift = 1 - f;
                p.x = p.stop + p.dir * 5 * p.scale * (1 - f);
            } else {
                p.tip = 0; p.lift = 0;
                p.phase = 'drive'; p.on = s; p.clip = null;
            }
        } else if (p.phase === 'under') {
            // the far edge is under another window: the heap is shoved in underneath,
            // then the truck backs out the way it came
            p.mound = Math.max(0, p.mound - 60 * dt);
            if (p.pt > 0.6) p.phase = 'back';
        } else if (p.phase === 'back') {
            p.x -= p.dir * p.speed * 1.2 * dt;
            p.y = surfY(s);
            if (p.dir > 0 ? p.x <= p.start : p.x >= p.start) { this._endPlow(); return; }
        } else if (p.phase === 'drive') {
            // rolling along whatever it is on; past the end it tips off and falls
            const on = p.on;
            p.x += p.dir * p.speed * dt;
            p.ang += ((p.ground ? 0 : slope(on)) - p.ang) * Math.min(1, dt * 8);
            const front = p.x - p.dir * 10 * p.scale;   // tips once its middle is over the edge
            if (on !== this._ground && (front < on.x0 || front >= on.x0 + on.width ||
                !this._surfaces.includes(on))) {
                p.phase = 'fall';
                p.from = on;
                p.on = null;
                p.vy = 0;
            } else {
                p.y = surfY(on);
            }
        } else if (p.phase === 'fall') {
            const prev = p.y;
            p.vy += 900 * dt;
            p.x += p.dir * p.speed * 0.6 * dt;
            p.y += p.vy * dt;
            p.ang += (p.dir * 28 - p.ang) * Math.min(1, dt * 5);   // nose down
            const hit = this._landingUnder(p.x, prev, p.y, p.from);
            if (hit) {
                const [ls, ly] = hit;
                p.y = ly;
                p.on = ls;
                p.phase = 'drive';
                p.speed = 110;
                p.vy = 0;
                // the little loader is light: a soft puff, not a splash
                this._puff(p.x, ly, p.ground ? 4 : 2, p.dir * 30);
                this._puff(p.x - p.dir * 25 * p.scale, ly, p.ground ? 3 : 1);
            } else if (p.y > this._H + 120) { this._endPlow(); return; }
        }
        // gone off the side of the screen: done
        if (p.x < -140 || p.x > this._W + 140) { this._endPlow(); return; }
        if (p.on && p.phase !== 'fall' && p.phase !== 'drop') this._press(p.on, p);
        this._placeTruck(p);
    }

    // screen x of each tyre
    _wheelXs(p) {
        const xs = p.ground ? [-46, -31, 23] : [-24, 13];
        return xs.map(wx => p.x + p.dir * wx * p.scale);
    }

    // the truck's weight packs the snow under its tyres down into tracks
    _press(s, p) {
        if (!s.packed || s.packed.length !== s.h.length) s.packed = new Uint8Array(s.h.length);
        // the heavy plough truck packs deep tracks; the little loader only leaves a light print
        const half = (p.ground ? 6 : 4) * p.scale;
        // (the loader rides on top: just a faint print, the snow stays tall)
        const keep = p.ground ? 0.3 : 0.94, minH = p.ground ? 1 : 2.5;
        for (const cx of this._wheelXs(p)) {
            for (let x = cx - half; x <= cx + half; x += BIN) {
                const i = Math.floor((x - s.x0) / BIN);
                if (i < 0 || i >= s.h.length || !s.vis[i] || s.packed[i]) continue;
                s.packed[i] = 1;
                if (s.h[i] > minH) {
                    s.h[i] = 0.6 + (s.h[i] - 0.6) * keep;
                    s.dirty = true;
                }
            }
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
        const half = this._barH * 0.62 * 0.38 + 6;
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
        const ph = this._barH;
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
        this._stepGifts(dt);
        this._stepFalling(dt);
        if (this._hidden) return;

        this._refreshIn -= dt;
        if (this._refreshIn <= 0) {
            // look often while a window is being dragged, so the snow reacts in time
            this._moving = Math.max(0, (this._moving ?? 0) - 0.3);
            this._refreshIn = this._moving > 0 ? 0.06 : 0.3;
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
        for (const f of this._flakes) this._stepFlake(f, dt, mass);

        // chunks: clumps that fall, land on whatever is below and break apart there
        for (let i = this._chunks.length - 1; i >= 0; i--) {
            const c = this._chunks[i];
            const prevY = c.y;
            c.vy += 700 * dt;
            c.x += c.vx * dt;
            c.y += c.vy * dt;
            let hit = null, hy = 0;
            if (c.vy > 0) {
                for (const s of this._surfaces) {
                    if (s === this._ground || s === c.from) continue;
                    if (c.x < s.x0 || c.x >= s.x0 + s.width) continue;
                    const h = s.heightAt(c.x);
                    if (h < 0) continue;
                    const sy = s.top - h;
                    if (prevY <= sy && c.y >= sy) { hit = s; hy = sy; }
                    break;
                }
            }
            const g = this._ground.heightAt(c.x);
            if (!hit && c.y >= this._H - Math.max(0, g)) { hit = g >= 0 ? this._ground : null; hy = this._H - Math.max(0, g); }
            if (hit || c.y >= this._H || c.x < -50 || c.x > this._W + 50) {
                if (hit) {
                    hit.deposit(c.x, c.mass ?? c.size * 0.5);
                    this._puff(c.x, hy, 2 + Math.floor(Math.random() * 2), c.vx);
                }
                c.a.destroy();
                this._chunks.splice(i, 1);
                continue;
            }
            c.a.set_position(c.x - c.size / 2, c.y - c.size / 2);
        }
        this._stepGrains(dt);
        this._stepSmoke(dt);

        // wind reworks the snow that is down; edges give way now and then
        this._driftIn -= dt;
        if (this._driftIn <= 0) {
            this._driftIn = 0.5;
            this._drift(0.5);
        }
        this._breakIn -= dt * this._fast;
        if (this._breakIn <= 0) {
            this._breakIn = 6 + Math.random() * 16;
            this._crumble();
        }

        // the plow comes out when the snow gets deep
        this._sinceGroundPlow += dt * this._fast;
        this._sinceWinPlow += dt * this._fast;
        this._quiet = Math.max(0, this._quiet - dt);
        if (!this._plow && !this._flight && this._quiet <= 0) {
            const gm = this._ground.mean;
            if (this._sinceGroundPlow > this._groundWait && (gm > 18 || (gm > 10 && this._sinceGroundPlow > this._groundWait * 2)))
                this.sendPlow(this._ground);
            else if (this._sinceWinPlow > this._winWait) {
                // the deepest exposed stretch of any window
                let best = null;
                for (const s of this._surfaces) {
                    if (s === this._ground) continue;
                    for (const g of s.segments()) {
                        if ((g[1] - g[0]) * BIN < 110) continue;
                        const m = s.segMean(g);
                        if (m > 7 && (!best || m > best.m)) best = { s, g, m };
                    }
                }
                if (best) this.sendPlow(best.s, best.g);
                else this._sinceWinPlow = this._winWait - 10;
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
            plow: this._plow ? `${Math.round(this._plow.x)} ${this._plow.phase} L${(this._plow.load ?? 0).toFixed(0)} #${this._plow.loadNo ?? "-"}` : null,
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
        for (const fl of this._falling) fl.s.destroy();
        this._falling = [];
        this._windows.clear();
        this._ground.destroy();
        this._deco.destroy();
        this._sleigh.destroy();
        this._layer.destroy();
        this._chunks = [];
        this._grains = [];
        this._grainPool = [];
        this._smoke = [];
        this._smokePool = [];
        this._flakes = [];
    }
}
