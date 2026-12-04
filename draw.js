// Cairo drawing for the snow scene: flakes, snow piles, pine trees, the plow.
// Everything here is pure drawing; snow.js owns the simulation.

import Cairo from 'cairo';

const TAU = Math.PI * 2;

// Bulb colours for tree and panel lights.
export const BULBS = [
    [1.0, 0.25, 0.3], [1.0, 0.8, 0.2], [0.3, 0.85, 1.0],
    [0.45, 1.0, 0.45], [1.0, 0.45, 0.9], [1.0, 0.55, 0.15],
];

// Deterministic pseudo-random, so trees look the same every repaint.
export function rand(seed) {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
}

// One snowflake, drawn once into its own DrawingArea. Small ones are soft
// specks; bigger (near) ones are loose fluffy flakes: a few overlapping soft
// puffs, so no two look alike and none is a hard dot.
export function drawFlake(cr, size, seed = Math.random() * 1000, w = Math.ceil(size) + 1) {
    const c = w / 2;
    const puff = (x, y, r, a) => {
        const g = new Cairo.RadialGradient(x, y, 0, x, y, r);
        g.addColorStopRGBA(0, 1, 1, 1, a);
        g.addColorStopRGBA(0.45, 0.98, 0.99, 1, a * 0.7);
        g.addColorStopRGBA(1, 0.9, 0.94, 1, 0);
        cr.setSource(g);
        cr.arc(x, y, r, 0, TAU);
        cr.fill();
    };
    if (size < 2.6) {
        puff(c, c, size / 2 + 0.4, 1);
        return;
    }
    // fluffy: a bright middle and 3-5 fainter puffs around it
    const n = 3 + Math.floor(rand(seed) * 3);
    const R = size / 2;
    for (let k = 0; k < n; k++) {
        const ang = rand(seed + k * 7.1) * TAU;
        const d = R * (0.3 + rand(seed + k * 3.3) * 0.25);
        puff(c + Math.cos(ang) * d, c + Math.sin(ang) * d, R * (0.42 + rand(seed + k * 5.7) * 0.18), 0.55);
    }
    puff(c, c, R * 0.6, 0.95);
}

// a smoothed copy of a height run (two soft passes), for drawing only:
// the surface reads as one settled layer, not a row of bumps
function smoothRun(heights) {
    const n = heights.length;
    let a = Float32Array.from(heights), b = new Float32Array(n);
    for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < n; i++) {
            const l = a[Math.max(0, i - 1)], r = a[Math.min(n - 1, i + 1)];
            b[i] = (l + 2 * a[i] + r) / 4;
        }
        [a, b] = [b, a];
    }
    return a;
}

// A snow layer: heights[] (px) sampled every binW px, resting on y = baseY.
// Soft and white with a cool shaded underside, a rounded shoulder at each end,
// a bright crust line and a few faint glints.
export function drawPile(cr, heights, binW, baseY, x0 = 0) {
    const n = heights.length;
    if (!n) return;
    let peak = 0;
    for (const h of heights) peak = Math.max(peak, h);
    if (peak < 0.4) return;
    const hs = smoothRun(heights);

    const pt = i => [x0 + i * binW + binW / 2, baseY - hs[i]];
    const top = () => {
        // left shoulder: rounds up from the base into the surface
        const h0 = hs[0], r0 = Math.min(binW * 1.5, h0 * 0.8);
        cr.moveTo(x0, baseY);
        cr.curveTo(x0, baseY - h0 * 0.55, x0 + r0 * 0.25, baseY - h0, x0 + r0, baseY - h0);
        let [px, py] = pt(0);
        if (px > x0 + r0) cr.lineTo(px, py);
        for (let i = 1; i < n; i++) {
            const [x, y] = pt(i);
            cr.curveTo(px + binW / 2, py, x - binW / 2, y, x, y);
            px = x; py = y;
        }
        const x1 = x0 + n * binW, h1 = hs[n - 1], r1 = Math.min(binW * 1.5, h1 * 0.8);
        if (px < x1 - r1) cr.lineTo(x1 - r1, baseY - h1);
        cr.curveTo(x1 - r1 * 0.25, baseY - h1, x1, baseY - h1 * 0.55, x1, baseY);
    };
    const path = () => { top(); cr.closePath(); };

    // soft shadow just under the surface
    cr.save();
    cr.translate(0, 1.5);
    path();
    cr.setSourceRGBA(0.1, 0.18, 0.3, 0.1);
    cr.fill();
    cr.restore();

    // body: white, cooler and a little see-through low down
    path();
    const g = new Cairo.LinearGradient(0, baseY - peak, 0, baseY);
    g.addColorStopRGBA(0, 1, 1, 1, 0.93);
    g.addColorStopRGBA(0.45, 0.96, 0.98, 1, 0.86);
    g.addColorStopRGBA(1, 0.82, 0.88, 0.97, 0.62);
    cr.setSource(g);
    cr.fill();
    // a faint blue shade along the base (depth under the crust)
    if (peak > 3) {
        path();
        const sh = new Cairo.LinearGradient(0, baseY - Math.min(peak, 10), 0, baseY);
        sh.addColorStopRGBA(0, 0.6, 0.7, 0.88, 0);
        sh.addColorStopRGBA(1, 0.6, 0.7, 0.88, 0.16);
        cr.setSource(sh);
        cr.fill();
    }
    // bright crust line along the top
    top();
    cr.setSourceRGBA(1, 1, 1, 0.75);
    cr.setLineWidth(1);
    cr.stroke();
    // a few faint glints on the surface (fixed per place, so they do not flicker)
    for (let i = 1; i < n - 1; i++) {
        const sd = rand(i * 3.17 + x0 * 0.13);
        if (sd > 0.06 || hs[i] < 2) continue;
        const [x, y] = pt(i);
        cr.setSourceRGBA(1, 1, 1, 0.55 + sd * 6);
        cr.arc(x + (rand(i + 1.7) - 0.5) * binW, y + 1.2, 0.7, 0, TAU);
        cr.fill();
    }
}

// The heap a blade shoves: the same soft, see-through snow as the ground piles
// (drawPile), just a little fuller, with a smooth rounded outline, a faint cool
// shade low on the front and the same soft top line. ground/heap/rough are
// heights per bin.
export function drawHeap(cr, ground, heap, rough, binW, baseY, x0, dir) {
    const n = heap.length;
    let i = 0;
    while (i < n) {
        if (heap[i] < 0.3) { i++; continue; }
        let e = i;
        while (e < n && heap[e] >= 0.3) e++;
        const X = k => x0 + k * binW + binW / 2;
        const top = k => baseY - ground[k] - heap[k] - rough[k] * 0.6;
        let peak = 0;
        for (let k = i; k < e; k++) peak = Math.max(peak, heap[k] + ground[k]);
        const outline = () => {
            cr.moveTo(X(i) - binW / 2, baseY - ground[i]);
            let px = X(i), py = top(i);
            cr.lineTo(px, py);
            for (let k = i + 1; k < e; k++) {
                const x = X(k), y = top(k);
                cr.curveTo(px + binW / 2, py, x - binW / 2, y, x, y);
                px = x; py = y;
            }
            cr.lineTo(X(e - 1) + binW / 2, baseY - ground[e - 1]);
        };
        const body = () => {
            outline();
            for (let k = e - 1; k >= i; k--) cr.lineTo(X(k), baseY - ground[k]);
            cr.closePath();
        };
        // soft contact shadow
        cr.save();
        cr.translate(dir * 1, 1.2);
        body();
        cr.setSourceRGBA(0.1, 0.18, 0.3, 0.07);
        cr.fill();
        cr.restore();
        // faint body so it reads over the layer, then the piles' own gradient
        body();
        cr.setSourceRGBA(0.86, 0.9, 0.96, 0.25);
        cr.fillPreserve();
        const g = new Cairo.LinearGradient(0, baseY - peak, 0, baseY);
        g.addColorStopRGBA(0, 1, 1, 1, 0.93);
        g.addColorStopRGBA(0.45, 0.96, 0.98, 1, 0.86);
        g.addColorStopRGBA(1, 0.82, 0.88, 0.97, 0.62);
        cr.setSource(g);
        cr.fill();
        // gentle cool shade low on the rolling front
        const fx = dir > 0 ? X(e - 1) : X(i);
        const sh = new Cairo.RadialGradient(fx, baseY, 0, fx, baseY, Math.max(6, peak * 1.1));
        sh.addColorStopRGBA(0, 0.55, 0.64, 0.8, 0.14);
        sh.addColorStopRGBA(1, 0.55, 0.64, 0.8, 0);
        body();
        cr.setSource(sh);
        cr.fill();
        // soft top line, as on the ground piles
        outline();
        cr.setSourceRGBA(1, 1, 1, 0.55);
        cr.setLineWidth(0.8);
        cr.stroke();
        i = e;
    }
}

// The heap turning over: soft lumps riding over it and faint folds on its
// front. lumps = [{x, y, r, a, seed}], arcs = [{pts, a}].
export function drawHeapRoll(cr, lumps, arcs) {
    cr.save();
    cr.setLineCap(Cairo.LineCap.ROUND);
    for (const f of arcs) {
        if (f.a < 0.01) continue;
        cr.setSourceRGBA(0.45, 0.55, 0.72, f.a);
        cr.setLineWidth(0.8);
        cr.moveTo(f.pts[0][0], f.pts[0][1]);
        for (let k = 1; k < f.pts.length; k++) cr.lineTo(f.pts[k][0], f.pts[k][1]);
        cr.stroke();
    }
    for (const l of lumps) {
        // a faint shadow under it, then the soft lump
        cr.setSourceRGBA(0.2, 0.28, 0.42, 0.14 * l.a);
        cr.arc(l.x + 0.4, l.y + l.r * 0.5, l.r * 0.9, 0, TAU);
        cr.fill();
        cr.setSourceRGBA(1, 1, 1, 0.72 * l.a);
        cr.arc(l.x, l.y, l.r, 0, TAU);
        cr.fill();
        if (l.r > 1.2) {
            cr.setSourceRGBA(1, 1, 1, 0.45 * l.a);
            cr.arc(l.x + l.r * 0.6 * (rand(l.seed) - 0.5), l.y - l.r * 0.35, l.r * 0.6, 0, TAU);
            cr.fill();
        }
    }
    cr.restore();
}

// Pine tree with snowy tiers and twinkling lights. (x, baseY) is the trunk
// bottom; t is time in seconds for the twinkle.
export function drawPine(cr, x, baseY, h, t, seed, { star = true, lights = true } = {}) {
    const trunkH = h * 0.12, trunkW = Math.max(2, h * 0.09);
    cr.setSourceRGBA(0.36, 0.22, 0.12, 1);
    cr.rectangle(x - trunkW / 2, baseY - trunkH, trunkW, trunkH);
    cr.fill();

    const tiers = h > 40 ? 4 : 3;
    const top = baseY - h;
    const bottom = baseY - trunkH;
    const span = bottom - top;
    const lightPts = [];
    for (let i = 0; i < tiers; i++) {
        // tiers overlap: each goes from its apex down to its own base
        const apex = top + span * (i / tiers) * 0.78;
        const base = top + span * ((i + 1) / tiers);
        const halfW = h * (0.14 + 0.24 * (i + 1) / tiers);
        const g = new Cairo.LinearGradient(x - halfW, 0, x + halfW, 0);
        g.addColorStopRGBA(0, 0.1, 0.42, 0.2, 1);
        g.addColorStopRGBA(0.5, 0.17, 0.6, 0.3, 1);
        g.addColorStopRGBA(1, 0.06, 0.32, 0.16, 1);
        cr.setSource(g);
        cr.moveTo(x, apex);
        cr.lineTo(x + halfW, base);
        // wavy bottom edge
        const waves = 4;
        for (let k = waves; k > 0; k--) {
            const xa = x - halfW + (2 * halfW) * (k - 1) / waves;
            const xm = x - halfW + (2 * halfW) * (k - 0.5) / waves;
            cr.curveTo(xm + halfW / waves * 0.3, base + h * 0.035, xm - halfW / waves * 0.3, base + h * 0.035, xa, base);
        }
        cr.closePath();
        cr.fill();

        // a light dusting of snow on the upper part of each tier's slopes
        cr.setSourceRGBA(1, 1, 1, 0.92);
        const sw = Math.max(1, h * 0.022), reach = 0.6;
        const ex = halfW * reach, ey = apex + (base - apex) * reach;
        cr.moveTo(x, apex);
        cr.lineTo(x + ex, ey);
        cr.lineTo(x + ex * 0.85, ey + sw);
        cr.lineTo(x, apex + sw * 2.2);
        cr.lineTo(x - ex * 0.85, ey + sw);
        cr.lineTo(x - ex, ey);
        cr.closePath();
        cr.fill();

        for (let k = 0; k < 3 + i; k++) {
            const f = (k + 0.5) / (3 + i);
            lightPts.push([x - halfW * 0.8 + f * halfW * 1.6, base - (base - apex) * 0.18 + Math.sin(f * 7) * 2]);
        }
    }

    if (lights) {
        lightPts.forEach(([lx, ly], k) => {
            const c = BULBS[(k + Math.floor(seed)) % BULBS.length];
            const tw = 0.55 + 0.45 * Math.sin(t * (2 + rand(seed + k) * 3) + k * 1.7);
            const r = Math.max(1.1, h * 0.022);
            const glow = new Cairo.RadialGradient(lx, ly, 0, lx, ly, r * 3.2);
            glow.addColorStopRGBA(0, c[0], c[1], c[2], 0.55 * tw);
            glow.addColorStopRGBA(1, c[0], c[1], c[2], 0);
            cr.setSource(glow);
            cr.arc(lx, ly, r * 3.2, 0, TAU);
            cr.fill();
            cr.setSourceRGBA(c[0] * 0.6 + 0.4 * tw, c[1] * 0.6 + 0.4 * tw, c[2] * 0.6 + 0.4 * tw, 1);
            cr.arc(lx, ly, r, 0, TAU);
            cr.fill();
        });
    }

    if (star) {
        const r = Math.max(2.5, h * 0.07);
        const glowA = 0.5 + 0.3 * Math.sin(t * 2.2 + seed);
        const glow = new Cairo.RadialGradient(x, top, 0, x, top, r * 3);
        glow.addColorStopRGBA(0, 1, 0.9, 0.4, glowA);
        glow.addColorStopRGBA(1, 1, 0.9, 0.4, 0);
        cr.setSource(glow);
        cr.arc(x, top, r * 3, 0, TAU);
        cr.fill();
        cr.setSourceRGBA(1, 0.85, 0.2, 1);
        for (let i = 0; i < 10; i++) {
            const a = -Math.PI / 2 + i * TAU / 10;
            const rr = i % 2 ? r * 0.45 : r;
            const px = x + Math.cos(a) * rr, py = top + Math.sin(a) * rr;
            if (i === 0) cr.moveTo(px, py); else cr.lineTo(px, py);
        }
        cr.closePath();
        cr.fill();
    }
}

// A string of bulbs drooping between hooks along y.
export function drawLightString(cr, x0, x1, y, t, spacing = 26) {
    const n = Math.max(1, Math.floor((x1 - x0) / spacing));
    const step = (x1 - x0) / n;
    cr.setSourceRGBA(0.08, 0.2, 0.1, 0.45);
    cr.setLineWidth(0.8);
    cr.moveTo(x0, y);
    for (let i = 0; i < n; i++) {
        const a = x0 + i * step, b = a + step;
        cr.curveTo(a + step * 0.3, y + 6, b - step * 0.3, y + 6, b, y);
    }
    cr.stroke();
    for (let i = 0; i < n; i++) {
        const bx = x0 + (i + 0.5) * step, by = y + 5.5;
        const c = BULBS[i % BULBS.length];
        // lights chase along the string
        // slow, gentle breathing instead of a chase
        const on = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(t * 0.8 - i * 1.7));
        const glow = new Cairo.RadialGradient(bx, by + 2, 0, bx, by + 2, 9);
        glow.addColorStopRGBA(0, c[0], c[1], c[2], 0.22 * on);
        glow.addColorStopRGBA(1, c[0], c[1], c[2], 0);
        cr.setSource(glow);
        cr.arc(bx, by + 2, 9, 0, TAU);
        cr.fill();
        cr.setSourceRGBA(0.15, 0.15, 0.15, 0.4);
        cr.rectangle(bx - 1, by - 0.5, 2, 2);
        cr.fill();
        cr.setSourceRGBA(c[0], c[1], c[2], 0.35 + 0.45 * on);
        cr.save();
        cr.translate(bx, by + 3);
        cr.scale(1, 1.4);
        cr.arc(0, 0, 1.8, 0, TAU);
        cr.restore();
        cr.fill();
    }
}

// How tall the rolling curl of snow in front of the blade is, from how fast
// snow is coming off the ground (px of height per second). 0 = no curl.
export function curlHeight(flow, small = false) {
    if (flow < 3) return 0;
    const h = 4 + Math.sqrt(flow) * 1.5;
    return Math.min(small ? 13 : 24, h);
}

// point on a cubic bezier
const bez = (a, b, c, d, u) => {
    const v = 1 - u;
    return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d;
};

// The same soft, see-through snow as the piles on the ground (drawPile),
// with a faint body underneath so it still reads as snow over the truck's paint.
function snowFill(cr, y0, y1, body = true) {
    if (body) {
        cr.setSourceRGBA(0.84, 0.88, 0.95, 0.4);
        cr.fillPreserve();
    }
    const g = new Cairo.LinearGradient(0, y0, 0, y1);
    g.addColorStopRGBA(0, 1, 1, 1, 0.93);
    g.addColorStopRGBA(0.45, 0.96, 0.98, 1, 0.86);
    g.addColorStopRGBA(1, 0.82, 0.88, 0.97, 0.62);
    cr.setSource(g);
    cr.fill();
}

// soft top line, as on the ground piles
function snowEdge(cr) {
    cr.setSourceRGBA(1, 1, 1, 0.5);
    cr.setLineWidth(0.8);
    cr.stroke();
}

// a little clump of snow: two or three overlapping soft blobs
function clump(cr, x, y, r, seed) {
    cr.setSourceRGBA(1, 1, 1, 0.75);
    cr.arc(x, y, r, 0, TAU);
    cr.fill();
    cr.setSourceRGBA(0.95, 0.97, 1, 0.55);
    cr.arc(x + r * (0.4 + rand(seed) * 0.5), y + r * 0.35, r * 0.7, 0, TAU);
    cr.fill();
    cr.setSourceRGBA(0.1, 0.18, 0.3, 0.1);
    cr.arc(x + r * 0.2, y + r * 0.55, r * 0.6, 0, Math.PI);
    cr.fill();
}

// A tyre with tread blocks that turn with the distance driven.
function wheel(cr, cx, cy, r, roll) {
    const a0 = roll / r;
    // chunky tread lugs standing proud of the tyre
    cr.setSourceRGBA(0.1, 0.1, 0.12, 1);
    const n = r > 8.5 ? 14 : 12;
    for (let k = 0; k < n; k++) {
        cr.save();
        cr.translate(cx, cy);
        cr.rotate(a0 + k * TAU / n);
        cr.rectangle(r - 1.8, -1.15, 2.3, 2.3);
        cr.restore();
        cr.fill();
    }
    // fat tyre body with a soft sidewall ring
    cr.setSourceRGBA(0.13, 0.13, 0.15, 1);
    cr.arc(cx, cy, r - 0.5, 0, TAU);
    cr.fill();
    cr.setSourceRGBA(0.24, 0.24, 0.27, 1);
    cr.setLineWidth(0.6);
    cr.arc(cx, cy, r * 0.74, 0, TAU);
    cr.stroke();
    // small steel rim, hub and nuts
    const g = new Cairo.RadialGradient(cx - r * 0.15, cy - r * 0.15, 0, cx, cy, r * 0.46);
    g.addColorStopRGBA(0, 0.86, 0.87, 0.9, 1);
    g.addColorStopRGBA(1, 0.5, 0.51, 0.56, 1);
    cr.setSource(g);
    cr.arc(cx, cy, r * 0.46, 0, TAU);
    cr.fill();
    cr.setSourceRGBA(0.38, 0.38, 0.42, 1);
    cr.arc(cx, cy, r * 0.17, 0, TAU);
    cr.fill();
    cr.setSourceRGBA(0.3, 0.3, 0.34, 1);
    for (let k = 0; k < 6; k++) {
        const a = a0 + k * TAU / 6;
        cr.arc(cx + Math.cos(a) * r * 0.3, cy + Math.sin(a) * r * 0.3, 0.5, 0, TAU);
        cr.fill();
    }
}

function beacon(cr, x, y, t) {
    cr.setSourceRGBA(0.18, 0.18, 0.2, 1);
    roundRect(cr, x - 7, y, 14, 2.6, 1);
    cr.fill();
    // two amber lamps that glow in turn, slowly
    const w = 0.5 + 0.5 * Math.sin(t * 3);
    for (const [lx, k] of [[x - 3.5, w], [x + 3.5, 1 - w]]) {
        cr.setSourceRGBA(1, 0.45 + 0.27 * k, 0.1, 1);
        cr.arc(lx, y, 2.6, Math.PI, 0);
        cr.fill();
        const g = new Cairo.RadialGradient(lx, y - 1, 0, lx, y - 1, 10);
        g.addColorStopRGBA(0, 1, 0.72, 0.1, 0.22 * k);
        g.addColorStopRGBA(1, 1, 0.72, 0.1, 0);
        cr.setSource(g);
        cr.arc(lx, y - 1, 10, 0, TAU);
        cr.fill();
    }
}

function exhaust(cr, x, top, t, strain = 0) {
    // working hard: faster, bigger, darker puffs
    const n = 3 + Math.round(strain * 3);
    for (let k = 0; k < n; k++) {
        const ph = (t * (1.3 + strain * 2.2) + k / n) % 1;
        const g = 0.75 - 0.35 * strain;
        cr.setSourceRGBA(g, g, g + 0.05, (0.2 + 0.18 * strain) * (1 - ph));
        cr.arc(x - ph * (12 + 8 * strain), top - 2 - ph * (9 + 10 * strain), (1.8 + ph * 4.5) * (1 + 0.6 * strain), 0, TAU);
        cr.fill();
    }
    cr.setSourceRGBA(0.22, 0.22, 0.25, 1);
    cr.rectangle(x - 1.2, top, 2.4, 14);
    cr.fill();
    cr.rectangle(x - 1.8, top, 3.6, 1.5);
    cr.fill();
}

function reverseLamp(cr, x, y, rev) {
    cr.setSourceRGBA(...(rev ? [1, 1, 0.92] : [0.75, 0.12, 0.1]), 1);
    cr.rectangle(x - 1.2, y, 2.4, 3);
    cr.fill();
    if (rev) {
        const g = new Cairo.RadialGradient(x - 2, y + 1.5, 0, x - 2, y + 1.5, 12);
        g.addColorStopRGBA(0, 1, 1, 0.9, 0.25);
        g.addColorStopRGBA(1, 1, 1, 0.9, 0);
        cr.setSource(g);
        cr.arc(x - 2, y + 1.5, 12, 0, TAU);
        cr.fill();
    }
}

// The heap already pushed, a rounded berm on the ground in front of the blade.
function berm(cr, x0, mh, roll) {
    if (mh < 0.8) return;
    const len = 14 + mh * 1.5;
    const top = () => {
        cr.moveTo(x0, 0);
        cr.curveTo(x0, -mh * 1.15, x0 + len * 0.55, -mh * 1.05, x0 + len, 0);
    };
    cr.save();                                     // soft shadow, as under the piles
    cr.translate(0, 1.5);
    top(); cr.closePath();
    cr.setSourceRGBA(0.1, 0.18, 0.3, 0.08);
    cr.fill();
    cr.restore();
    top(); cr.closePath();
    snowFill(cr, -mh, 0, false);
    top();
    snowEdge(cr);
    // clumps rolling over it
    for (let k = 0; k < 4; k++) {
        const u = 0.12 + ((roll * 0.035 + k / 4) % 1) * 0.76;
        const r = 1 + mh * 0.05;
        const lx = bez(x0, x0, x0 + len * 0.55, x0 + len, u);
        const ly = bez(0, -mh * 1.15, -mh * 1.05, 0, u);
        clump(cr, lx, ly + r * 0.6, r, k);
    }
}

// Snow peeling off the ground, riding up the blade's curved face and
// rolling over the top in a curl, tumbling down in front.
// (fx, 0) = foot of the blade face; H = curl height; roll = distance driven.
function curl(cr, fx, H, roll, faceTop) {
    if (H < 1) return;
    const top = Math.min(H, faceTop);
    const up = [[fx, 0], [fx - 5, -top * 0.35], [fx - 5, -top * 0.85], [fx + 1 + top * 0.1, -top]];
    const over = [[fx + 1 + top * 0.1, -top], [fx + 5 + top * 0.35, -top * 1.1],
        [fx + 7 + top * 0.65, -top * 0.82], [fx + 6 + top * 0.62, -top * 0.48]];
    const outer = () => {
        cr.moveTo(fx + 1, 0);
        cr.curveTo(up[1][0], up[1][1], up[2][0], up[2][1], up[3][0], up[3][1]);
        cr.curveTo(over[1][0], over[1][1], over[2][0], over[2][1], over[3][0], over[3][1]);
    };
    outer();
    // underside of the curl, back in towards the hollow, then down to the ground
    cr.curveTo(fx + 5 + top * 0.5, -top * 0.36, fx + 2 + top * 0.4, -top * 0.42, fx + 1 + top * 0.38, -top * 0.55);
    cr.curveTo(fx + top * 0.25, -top * 0.3, fx + 4 + top * 0.35, -top * 0.05, fx + 8 + top * 0.55, 0);
    cr.closePath();
    snowFill(cr, -top, 0);
    outer();
    snowEdge(cr);
    // the hollow under the breaking curl: the piles' own shadow tone
    cr.setSourceRGBA(0.1, 0.18, 0.3, 0.16);
    cr.save();
    cr.translate(fx + 3 + top * 0.45, -top * 0.42);
    cr.scale(top * 0.16 + 0.6, top * 0.13 + 0.5);
    cr.arc(0, 0, 1, 0, TAU);
    cr.restore();
    cr.fill();
    // clumps travelling along the curl: up the face, over, and falling off
    const at = (seg, u) => [bez(seg[0][0], seg[1][0], seg[2][0], seg[3][0], u),
        bez(seg[0][1], seg[1][1], seg[2][1], seg[3][1], u)];
    const n = 6;
    for (let k = 0; k < n; k++) {
        const u = ((roll * 0.045 + k / n) % 1);
        let x, y, r = 0.7 + top * 0.05 * (0.7 + rand(k) * 0.6);
        if (u < 0.45) [x, y] = at(up, u / 0.45);
        else if (u < 0.8) [x, y] = at(over, (u - 0.45) / 0.35);
        else {
            const f = (u - 0.8) / 0.2;
            x = over[3][0] + f * (3 + top * 0.25);
            y = over[3][1] + f * f * top * 0.5;
        }
        clump(cr, x + 0.4, y + r * 0.5, r, k + 7);
    }
    // fine powder dusting off the crest
    for (let k = 0; k < 6; k++) {
        const u = (roll * 0.07 + k / 6) % 1;
        const x = over[1][0] + u * (5 + top * 0.6) + rand(k + 3) * 3;
        const y = -top * (1.05 - u * 0.3) + u * u * top * 0.55 - rand(k) * 2;
        cr.setSourceRGBA(1, 1, 1, 0.7 * (1 - u));
        cr.arc(x, y, 0.45 + rand(k + 9) * 0.4, 0, TAU);
        cr.fill();
    }
}

// dark outline round whatever path is current (kept for the next fill)
function ink(cr, w = 0.6) {
    cr.setSourceRGBA(0.12, 0.07, 0.03, 0.8);
    cr.setLineWidth(w);
    cr.stroke();
}

function bolt(cr, x, y, r = 0.55) {
    cr.setSourceRGBA(0.25, 0.25, 0.28, 0.9);
    cr.arc(x, y, r, 0, TAU);
    cr.fill();
}

// The snow trucks. (x, baseY) = middle of the truck on the ground,
// dir = +1 faces right, -1 left, s = scale, t = time.
// st = { kind: 'plow' (ground plough truck) | 'loader' (little wheel loader
// for windows), mound, lift, tip, load, flow, rev (backing up), roll (px driven) }
export function drawPlow(cr, x, baseY, dir, s, t, st) {
    cr.save();
    cr.translate(x, baseY);
    cr.scale(dir * s, s);
    // now drawing facing right, ground at y = 0
    if (st.kind === 'loader') drawLoader(cr, t, st);
    else drawPlowTruck(cr, t, st);
    cr.restore();
}

// ---- the ground plough: a municipal plough truck with a sander body ----
function drawPlowTruck(cr, t, st) {
    const roll = st.roll ?? 0;
    const up = (st.lift ?? 0) * 14;
    const H = curlHeight(st.flow ?? 0);
    const paint = (y0, y1) => {
        const g = new Cairo.LinearGradient(0, y0, 0, y1);
        g.addColorStopRGBA(0, 1.0, 0.62, 0.18, 1);
        g.addColorStopRGBA(0.5, 0.96, 0.47, 0.08, 1);
        g.addColorStopRGBA(1, 0.74, 0.28, 0.03, 1);
        return g;
    };
    const dark = [0.13, 0.13, 0.15];
    const face = 52;                               // foot of the blade face

    berm(cr, face + 4 + H * 0.5, Math.min(26, 3 + Math.sqrt(st.mound ?? 0) * 1.3), roll);

    // exhaust stack behind the cab with a perforated heat shield
    exhaust(cr, -15.5, -55, t, st.strain ?? 0);
    cr.setSourceRGBA(0.72, 0.73, 0.77, 1);
    cr.rectangle(-17.2, -46, 3.4, 9);
    cr.fill();
    cr.setSourceRGBA(0.35, 0.35, 0.4, 1);
    for (let k = 0; k < 4; k++) cr.rectangle(-16.6 + (k % 2) * 1.4, -45 + k * 2, 0.7, 0.7);
    cr.fill();

    // ---- chassis ----
    cr.setSourceRGBA(...dark, 1);
    cr.rectangle(-60, -14.5, 98, 4.5);
    cr.fill();
    cr.setSourceRGBA(0.3, 0.3, 0.33, 1);
    for (let rx = -56; rx < 36; rx += 6) cr.rectangle(rx, -13, 0.8, 0.8);
    cr.fill();

    // ---- sander body: steel hopper with stiffeners, rails, ladder, chute ----
    const bedG = new Cairo.LinearGradient(0, -36, 0, -15);
    bedG.addColorStopRGBA(0, 0.74, 0.76, 0.8, 1);
    bedG.addColorStopRGBA(0.5, 0.6, 0.62, 0.67, 1);
    bedG.addColorStopRGBA(1, 0.4, 0.42, 0.47, 1);
    cr.setSource(bedG);
    cr.moveTo(-60, -36); cr.lineTo(-19, -36); cr.lineTo(-20.5, -15); cr.lineTo(-57, -15);
    cr.closePath();
    cr.fillPreserve();
    ink(cr);
    // vertical stiffeners: lit edge + shadow edge
    for (const rx of [-52, -44, -36, -28]) {
        cr.setSourceRGBA(0.85, 0.87, 0.9, 1);
        cr.rectangle(rx, -34.5, 0.9, 19);
        cr.fill();
        cr.setSourceRGBA(0.3, 0.31, 0.35, 1);
        cr.rectangle(rx + 0.9, -34.5, 1.1, 19);
        cr.fill();
    }
    // top rail and bottom rub rail with rivets
    cr.setSourceRGBA(0.34, 0.35, 0.39, 1);
    cr.rectangle(-61, -37.5, 43, 2.2);
    cr.rectangle(-58, -18, 38, 1.8);
    cr.fill();
    for (let rx = -58; rx < -20; rx += 3.5) { bolt(cr, rx, -36.4, 0.4); bolt(cr, rx + 1, -17.1, 0.4); }
    // ladder up the front of the body
    cr.setSourceRGBA(0.2, 0.2, 0.23, 1);
    cr.setLineWidth(0.7);
    cr.moveTo(-23, -37); cr.lineTo(-23.5, -15);
    cr.moveTo(-20.6, -37); cr.lineTo(-21, -15);
    for (let ly = -34; ly > -37 + 0 && ly < -15; ly += 3.2) { cr.moveTo(-23.2, ly); cr.lineTo(-20.7, ly); }
    cr.stroke();
    // snow heaped on top
    cr.moveTo(-61, -37.5);
    cr.curveTo(-52, -42.5, -28, -43, -18, -37.5);
    cr.closePath();
    snowFill(cr, -42, -37);
    cr.moveTo(-61, -37.5);
    cr.curveTo(-52, -42.5, -28, -43, -18, -37.5);
    snowEdge(cr);
    // rear: red/white chevron panel, tail + reverse lamps
    cr.save();
    cr.rectangle(-62, -33, 2.5, 16);
    cr.clip();
    cr.setSourceRGBA(1, 1, 1, 1);
    cr.paint();
    cr.setSourceRGBA(0.85, 0.1, 0.1, 1);
    for (let k = -4; k < 6; k++) {
        cr.moveTo(-62, -33 + k * 4); cr.lineTo(-59.5, -35.5 + k * 4);
        cr.lineTo(-59.5, -33.5 + k * 4); cr.lineTo(-62, -31 + k * 4);
    }
    cr.fill();
    cr.restore();
    reverseLamp(cr, -60.5, -20, st.rev);
    // spinner chute under the back + mud flap
    cr.setSourceRGBA(0.3, 0.3, 0.34, 1);
    cr.moveTo(-60, -15); cr.lineTo(-56, -15); cr.lineTo(-57, -10); cr.lineTo(-60, -10);
    cr.closePath();
    cr.fill();
    cr.save();
    cr.translate(-58.5, -9.3);
    cr.scale(3.4, 0.9);
    cr.arc(0, 0, 1, 0, TAU);
    cr.restore();
    cr.setSourceRGBA(0.2, 0.2, 0.23, 1);
    cr.fill();
    cr.setSourceRGBA(...dark, 1);
    cr.rectangle(-55.5, -14, 2.4, 10);
    cr.fill();

    // rear fenders over the tandem axle + leaf spring
    cr.setSourceRGBA(0.22, 0.22, 0.25, 1);
    cr.moveTo(-54.5, -10.5);
    cr.curveTo(-54, -18.5, -23, -18.5, -22.5, -10.5);
    cr.lineTo(-24, -10.5);
    cr.curveTo(-25, -16.5, -52.5, -16.5, -53, -10.5);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(0.18, 0.18, 0.2, 1);
    cr.setLineWidth(1);
    cr.moveTo(-44, -12); cr.curveTo(-40, -10.5, -36, -10.5, -32, -12);
    cr.stroke();

    // ---- wheels: dual rear tandem, single front ----
    for (const wx of [-46, -31]) {
        cr.setSourceRGBA(0.05, 0.05, 0.06, 1);    // inner dual peeking out
        cr.arc(wx + 1.2, -8.3, 8.3, 0, TAU);
        cr.fill();
        wheel(cr, wx, -8.3, 8.3, roll);
    }
    wheel(cr, 23, -8.3, 8.3, roll);

    // fuel tank (polished, with straps) + air tank between the axles
    const tank = new Cairo.LinearGradient(0, -16.5, 0, -9);
    tank.addColorStopRGBA(0, 0.95, 0.96, 0.98, 1);
    tank.addColorStopRGBA(0.4, 0.7, 0.72, 0.76, 1);
    tank.addColorStopRGBA(1, 0.42, 0.43, 0.47, 1);
    cr.setSource(tank);
    roundRect(cr, -21, -16.5, 11, 7.5, 3);
    cr.fillPreserve();
    ink(cr, 0.4);
    cr.setSourceRGBA(0.25, 0.25, 0.28, 1);
    cr.rectangle(-18.5, -16.6, 1, 7.7);
    cr.rectangle(-13, -16.6, 1, 7.7);
    cr.fill();
    cr.setSourceRGBA(0.15, 0.15, 0.17, 1);
    cr.arc(-11, -15.6, 0.9, 0, TAU);
    cr.fill();

    // ---- cab ----
    cr.setSource(paint(-50, -10));
    cr.moveTo(-14, -10);
    cr.lineTo(-14, -45);
    cr.curveTo(-14, -48.5, -12, -50, -8.5, -50);
    cr.lineTo(8, -50);
    cr.lineTo(15.5, -32);
    cr.lineTo(15.5, -10);
    cr.closePath();
    cr.fillPreserve();
    ink(cr);
    // roof drip rail + cab marker lights
    cr.setSourceRGBA(0.6, 0.24, 0.03, 0.9);
    cr.setLineWidth(0.7);
    cr.moveTo(-13, -48.3); cr.lineTo(8.5, -48.3);
    cr.stroke();
    cr.setSourceRGBA(1, 0.7, 0.15, 1);
    for (const mx of [-6, -2, 2]) cr.rectangle(mx, -51, 1.6, 1);
    cr.fill();
    // windows: rubber frame, glass, pillar
    cr.setSourceRGBA(0.1, 0.1, 0.12, 1);
    cr.moveTo(-10.5, -46.8); cr.lineTo(7.2, -46.8); cr.lineTo(13, -32.3); cr.lineTo(-10.5, -32.3);
    cr.closePath();
    cr.fill();
    const glass = new Cairo.LinearGradient(0, -46, 0, -33);
    glass.addColorStopRGBA(0, 0.8, 0.93, 1, 1);
    glass.addColorStopRGBA(1, 0.42, 0.63, 0.84, 1);
    cr.setSource(glass);
    cr.moveTo(-9.7, -46); cr.lineTo(1, -46); cr.lineTo(1, -33.1); cr.lineTo(-9.7, -33.1);
    cr.closePath();
    cr.moveTo(3, -46); cr.lineTo(6.6, -46); cr.lineTo(11.8, -33.1); cr.lineTo(3, -33.1);
    cr.closePath();
    cr.fill();
    // a driver: head and shoulders in the side window
    cr.setSourceRGBA(0.14, 0.2, 0.32, 0.85);
    cr.arc(-3.2, -40.2, 2.6, 0, TAU);
    cr.fill();
    cr.moveTo(-8, -33.1); cr.curveTo(-7.5, -37.5, 1, -37.5, 1, -33.1);
    cr.fill();
    cr.setSourceRGBA(0.85, 0.15, 0.12, 0.9);             // woolly hat
    cr.arc(-3.2, -41.2, 2.7, Math.PI, 0);
    cr.fill();
    // glints
    cr.setSourceRGBA(1, 1, 1, 0.45);
    cr.moveTo(-8.8, -45.3); cr.lineTo(-5, -45.3); cr.lineTo(-8.8, -39.5); cr.closePath();
    cr.moveTo(3.6, -45.3); cr.lineTo(5.6, -45.3); cr.lineTo(6.4, -43.4); cr.lineTo(3.6, -40); cr.closePath();
    cr.fill();
    // sun visor over the screen + wiper
    cr.setSourceRGBA(0.12, 0.12, 0.14, 1);
    cr.moveTo(6, -50); cr.lineTo(10.5, -50); cr.lineTo(10, -48.6); cr.lineTo(6.6, -48.6);
    cr.closePath();
    cr.fill();
    cr.setLineWidth(0.6);
    cr.moveTo(12.8, -33.2); cr.lineTo(9.6, -40.5);
    cr.stroke();
    // door: seams, handle, hinge, grab bar, steps
    cr.setSourceRGBA(0.45, 0.16, 0.02, 0.9);
    cr.setLineWidth(0.6);
    cr.moveTo(-12, -31); cr.lineTo(-12, -11.5); cr.lineTo(11.5, -11.5); cr.lineTo(11.5, -31);
    cr.stroke();
    cr.setSourceRGBA(0.85, 0.86, 0.9, 1);
    cr.rectangle(6.5, -28.5, 3.5, 1.1);
    cr.rectangle(-11.6, -29, 0.9, 2.2);
    cr.rectangle(-11.6, -15.5, 0.9, 2.2);
    cr.fill();
    cr.setLineWidth(0.8);
    cr.moveTo(-15.2, -38); cr.lineTo(-15.2, -22);
    cr.stroke();
    cr.setSourceRGBA(0.2, 0.2, 0.23, 1);
    cr.rectangle(-9, -10, 13, 1.3);
    cr.rectangle(-8, -6.5, 11, 1.3);
    cr.rectangle(-8.5, -10, 0.8, 4.8);
    cr.rectangle(2.8, -10, 0.8, 4.8);
    cr.fill();
    // big west-coast mirror on its arm
    cr.setSourceRGBA(0.18, 0.18, 0.2, 1);
    cr.setLineWidth(0.9);
    cr.moveTo(13.5, -36); cr.lineTo(17.5, -37.5);
    cr.moveTo(12, -42); cr.lineTo(17.5, -43);
    cr.stroke();
    roundRect(cr, 16.6, -45, 2.8, 10, 0.8);
    cr.fill();
    cr.setSourceRGBA(0.6, 0.78, 0.95, 1);
    cr.rectangle(17.2, -44.2, 1.4, 8.4);
    cr.fill();
    // stripe along the side (reflective)
    cr.setSourceRGBA(1, 1, 1, 0.9);
    cr.rectangle(-14, -21.5, 50.5, 1.4);
    cr.fill();
    cr.setSourceRGBA(1, 0.82, 0.1, 0.9);
    cr.rectangle(-14, -20.1, 50.5, 0.8);
    cr.fill();

    // ---- hood ----
    cr.setSource(paint(-33, -10));
    cr.moveTo(15.5, -33);
    cr.lineTo(31.5, -30);
    cr.curveTo(35.5, -29.3, 37.5, -27.8, 37.5, -24.5);
    cr.lineTo(37.5, -10);
    cr.lineTo(15.5, -10);
    cr.closePath();
    cr.fillPreserve();
    ink(cr);
    cr.setSourceRGBA(1, 0.85, 0.55, 0.55);             // highlight along the top
    cr.setLineWidth(0.9);
    cr.moveTo(17, -32.2); cr.lineTo(31, -29.5);
    cr.stroke();
    cr.setSourceRGBA(0.5, 0.18, 0.02, 0.9);            // side louvres
    cr.setLineWidth(0.7);
    for (let k = 0; k < 4; k++) { cr.moveTo(20 + k * 2.2, -25); cr.lineTo(21.2 + k * 2.2, -22); }
    cr.stroke();
    cr.moveTo(17, -31); cr.lineTo(17, -12);              // hood seam
    cr.stroke();
    // grille: chrome surround, dark bars
    cr.setSourceRGBA(0.86, 0.87, 0.9, 1);
    cr.rectangle(34, -24.5, 3.8, 13);
    cr.fill();
    cr.setSourceRGBA(0.15, 0.15, 0.17, 1);
    for (let gy = -23.5; gy < -12; gy += 2) cr.rectangle(34.8, gy, 3, 1.1);
    cr.fill();
    // headlight + amber turn signal
    cr.setSourceRGBA(1, 0.97, 0.78, 1);
    roundRect(cr, 33, -28.3, 4.4, 3, 0.8);
    cr.fill();
    cr.setSourceRGBA(1, 0.6, 0.1, 1);
    cr.rectangle(35.5, -25.3, 2, 1.4);
    cr.fill();
    const hl = new Cairo.RadialGradient(38.5, -26.8, 0, 38.5, -26.8, 11);
    hl.addColorStopRGBA(0, 1, 0.96, 0.75, 0.18);
    hl.addColorStopRGBA(1, 1, 0.96, 0.75, 0);
    cr.setSource(hl);
    cr.arc(38.5, -26.8, 11, 0, TAU);
    cr.fill();
    // plough lights up on stalks above the hood (they see over the blade)
    cr.setSourceRGBA(0.15, 0.15, 0.17, 1);
    cr.setLineWidth(0.9);
    cr.moveTo(29, -30.5); cr.lineTo(29.5, -36.5);
    cr.stroke();
    roundRect(cr, 27.6, -39.6, 4.6, 3.4, 1);
    cr.fill();
    cr.setSourceRGBA(1, 0.97, 0.8, 1);
    cr.rectangle(31.2, -39, 1.2, 2.2);
    cr.fill();
    const pl = new Cairo.RadialGradient(33, -37.9, 0, 33, -37.9, 8);
    pl.addColorStopRGBA(0, 1, 0.96, 0.75, 0.15);
    pl.addColorStopRGBA(1, 1, 0.96, 0.75, 0);
    cr.setSource(pl);
    cr.arc(33, -37.9, 8, 0, TAU);
    cr.fill();

    // front fender + mud flap
    cr.setSource(paint(-19, -10));
    cr.moveTo(13, -10);
    cr.curveTo(13, -20, 33, -20, 33, -10);
    cr.lineTo(31.3, -10);
    cr.curveTo(31, -16.5, 15, -16.5, 14.7, -10);
    cr.closePath();
    cr.fillPreserve();
    ink(cr, 0.5);
    cr.setSourceRGBA(...dark, 1);
    cr.rectangle(13.2, -10, 1.6, 6);
    cr.fill();

    // bumper with hazard stripes + red tow hook
    cr.setSourceRGBA(0.12, 0.12, 0.14, 1);
    cr.rectangle(35, -13.5, 6.5, 5.5);
    cr.fill();
    cr.setSourceRGBA(1, 0.82, 0.1, 1);
    for (let k = 0; k < 2; k++) {
        cr.moveTo(35.5 + k * 3, -8); cr.lineTo(37 + k * 3, -13.5); cr.lineTo(38.2 + k * 3, -13.5); cr.lineTo(36.7 + k * 3, -8);
    }
    cr.fill();
    cr.setSourceRGBA(0.85, 0.12, 0.1, 1);
    cr.setLineWidth(1);
    cr.arc(38, -6.8, 1.2, 0, Math.PI);
    cr.stroke();

    // ---- plough hitch: A-frame, lift ram with its hose, chrome piston ----
    cr.setSourceRGBA(...dark, 1);
    cr.setLineWidth(3.2);
    cr.moveTo(38.5, -10); cr.lineTo(44.5, -8.5 - up);
    cr.stroke();
    cr.setLineWidth(1.6);
    cr.moveTo(38.5, -13.5); cr.lineTo(44.5, -12 - up);
    cr.stroke();
    cr.setLineWidth(2.4);
    cr.moveTo(36.5, -20); cr.lineTo(40, -18.5 - up * 0.5);
    cr.stroke();
    cr.setSourceRGBA(0.85, 0.87, 0.9, 1);
    cr.setLineWidth(1.2);
    cr.moveTo(40, -18.5 - up * 0.5); cr.lineTo(44.5, -16.5 - up);
    cr.stroke();
    cr.setSourceRGBA(0.08, 0.08, 0.1, 1);
    cr.setLineWidth(0.6);
    cr.moveTo(35, -16); cr.curveTo(37, -21, 38, -21.5, 38.5, -19.5 - up * 0.4);
    cr.stroke();

    // ---- the blade: curved moldboard, curled lip, rubber deflector ----
    cr.save();
    cr.translate(0, -up);
    const bl = new Cairo.LinearGradient(42, 0, 53, 0);
    bl.addColorStopRGBA(0, 0.8, 0.55, 0.02, 1);
    bl.addColorStopRGBA(0.5, 1, 0.8, 0.12, 1);
    bl.addColorStopRGBA(1, 1, 0.88, 0.3, 1);
    cr.setSource(bl);
    cr.moveTo(44, 1);
    cr.curveTo(40, -7, 39.5, -19, 44, -28);
    cr.lineTo(51.5, -30);
    cr.lineTo(52, -27.5);
    cr.curveTo(45, -24, 43.5, -12, 46.5, -5);
    cr.curveTo(47.5, -2.5, 49.5, -1.2, 53, -1);
    cr.lineTo(53.5, 1.2);
    cr.closePath();
    cr.fillPreserve();
    ink(cr, 0.6);
    cr.setSourceRGBA(0.55, 0.36, 0.02, 0.35);           // inside of the curve
    cr.moveTo(52, -27.5);
    cr.curveTo(45, -24, 43.5, -12, 46.5, -5);
    cr.curveTo(45.5, -12, 46.5, -22, 52, -27.5);
    cr.fill();
    // ribs on the back
    cr.setSourceRGBA(0.5, 0.33, 0.02, 1);
    for (const ry of [-7, -14, -21]) {
        cr.rectangle(40.3 + Math.abs(ry + 14) * 0.13, ry - 0.8, 3.8, 1.6);
    }
    cr.fill();
    // rubber snow deflector along the top lip
    cr.setSourceRGBA(0.1, 0.1, 0.12, 1);
    cr.moveTo(44, -28); cr.lineTo(51.5, -30); cr.lineTo(53, -33.5); cr.lineTo(45.5, -31.2);
    cr.closePath();
    cr.fill();
    // steel cutting edge, bolted on
    cr.setSourceRGBA(0.34, 0.35, 0.39, 1);
    cr.rectangle(45.8, -1.8, 7.8, 3.2);
    cr.fill();
    for (const bx of [47.3, 50, 52.5]) bolt(cr, bx, -0.2, 0.45);
    // blade guide markers at both ends (the far one fainter)
    for (const [mx, a] of [[46.5, 0.55], [44.5, 1]]) {
        cr.setSourceRGBA(0.15, 0.15, 0.17, a);
        cr.setLineWidth(0.8);
        cr.moveTo(mx, -29); cr.lineTo(mx - 1.6, -46);
        cr.stroke();
        cr.setSourceRGBA(1, 0.4, 0.1, a);
        cr.rectangle(mx - 2.3, -47, 1.6, 4.5);
        cr.fill();
    }
    curl(cr, face - 3, H, roll, 28);
    cr.restore();

    // light bar on the roof
    beacon(cr, -3, -52.5, t);
}

// ---- the little wheel loader for windows: big tyres, cab, bucket on arms ----
function drawLoader(cr, t, st) {
    const roll = st.roll ?? 0;
    const up = (st.lift ?? 0) * 16, tip = st.tip ?? 0, load = st.load ?? 0;
    const H = (st.lift ?? 0) < 0.05 ? curlHeight(st.flow ?? 0, true) : 0;
    const yellow = new Cairo.LinearGradient(0, -40, 0, -6);
    yellow.addColorStopRGBA(0, 1.0, 0.8, 0.2, 1);
    yellow.addColorStopRGBA(1, 0.86, 0.6, 0.05, 1);
    const dark = [0.13, 0.13, 0.15];

    if ((st.mound ?? 0) > 0.5) berm(cr, 46, Math.min(20, 3 + Math.sqrt(st.mound) * 1.3), roll);
    exhaust(cr, -26, -40, t, st.strain ?? 0);

    // rear engine body with grille and counterweight
    cr.setSource(yellow);
    cr.moveTo(-38, -10); cr.lineTo(-38, -26);
    cr.curveTo(-38, -29, -36, -30, -33, -30);
    cr.lineTo(-10, -30); cr.lineTo(-10, -10);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(0.25, 0.25, 0.28, 1);
    for (let gx = -33; gx < -16; gx += 3) cr.rectangle(gx, -27, 1.4, 9);
    cr.fill();
    cr.setSourceRGBA(...dark, 1);
    cr.rectangle(-41, -16, 5, 7);
    cr.fill();
    reverseLamp(cr, -39, -24, st.rev);

    // cab: frame posts and big windows
    cr.setSourceRGBA(...dark, 1);
    roundRect(cr, -14, -45, 20, 2.8, 1);
    cr.fill();
    cr.rectangle(-14, -44, 2, 16);
    cr.rectangle(4, -44, 2, 16);
    cr.fill();
    const glass = new Cairo.LinearGradient(0, -43, 0, -28);
    glass.addColorStopRGBA(0, 0.78, 0.92, 1, 0.95);
    glass.addColorStopRGBA(1, 0.45, 0.66, 0.86, 0.95);
    cr.setSource(glass);
    cr.rectangle(-12, -42.5, 16, 14);
    cr.fill();
    cr.setSourceRGBA(1, 1, 1, 0.4);
    cr.moveTo(-10, -42); cr.lineTo(-6, -42); cr.lineTo(-10, -35); cr.closePath();
    cr.fill();
    beacon(cr, -4, -46, t);

    // front frame + articulation joint
    cr.setSource(yellow);
    cr.moveTo(-10, -10); cr.lineTo(-10, -28); cr.lineTo(10, -28); cr.lineTo(22, -18); cr.lineTo(22, -10);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(...dark, 1);
    cr.rectangle(-12, -13, 26, 3.5);
    cr.fill();
    cr.arc(-4, -12, 2.4, 0, TAU);
    cr.fill();

    // big tyres
    for (const wx of [-24, 13]) wheel(cr, wx, -10.5, 10.5, roll);

    // lift arm from the front frame up to the bucket pin, with its ram
    cr.setSourceRGBA(...dark, 1);
    cr.setLineWidth(3.2);
    cr.moveTo(6, -26); cr.lineTo(31, -10 - up);
    cr.stroke();
    cr.setLineWidth(2);
    cr.moveTo(12, -14); cr.lineTo(28, -20 - up * 0.8);
    cr.stroke();
    cr.setSourceRGBA(0.82, 0.84, 0.88, 1);
    cr.setLineWidth(1.1);
    cr.moveTo(17, -15.8 - up * 0.3); cr.lineTo(27.5, -19.6 - up * 0.8);
    cr.stroke();

    // the bucket: rises and tips forward to dump
    cr.save();
    cr.translate(33, -10 - up);
    cr.rotate(tip * 0.9);
    cr.translate(-33, 10);
    // snow rolling up off the ground into the bucket's mouth while digging
    if (H > 0) curl(cr, 45, H, roll, 22);
    // The bucket is seen from the side, but its near side plate is cut low
    // (a diagonal from the top of the back down to the lip), so you look INTO
    // it: the dark inside, and the snow level rising as it fills. The snow
    // stays level with the world while the bucket curls and tips.
    const ang = tip * 0.9;
    const fill = Math.max(0, Math.min(1.25, load / 11));
    const inside = () => {          // the bucket's whole inner volume (side view)
        cr.moveTo(31, -27.5);
        cr.lineTo(44.5, -27.8);
        cr.lineTo(46.5, -0.5);
        cr.lineTo(32, 0.5);
        cr.curveTo(27, 0.5, 25.5, -6, 26.4, -13);
        cr.curveTo(27.2, -21, 28.4, -26.5, 31, -27.5);
        cr.closePath();
    };
    // the far side plate's inner face and the back wall, in shade
    const ig = new Cairo.LinearGradient(28, -27, 44, -2);
    ig.addColorStopRGBA(0, 0.42, 0.3, 0.06, 1);
    ig.addColorStopRGBA(0.55, 0.55, 0.4, 0.08, 1);
    ig.addColorStopRGBA(1, 0.68, 0.5, 0.1, 1);
    cr.setSource(ig);
    inside();
    cr.fillPreserve();
    ink(cr, 0.6);
    // inner back wall: a darker curved band, so it reads as a hollow
    cr.setSourceRGBA(0.2, 0.15, 0.05, 0.45);
    cr.moveTo(31.5, -26.5);
    cr.curveTo(29, -22, 28.2, -12, 29.5, -5);
    cr.lineTo(33, -3);
    cr.curveTo(31.5, -10, 32, -20, 34, -26.4);
    cr.closePath();
    cr.fill();
    if (fill > 0.02) {
        cr.save();
        inside();
        cr.clip();
        // world-level axes round the bucket's middle
        cr.translate(36.5, -13.5);
        cr.rotate(-ang);
        const pts = [[31, -27.5], [44.5, -27.8], [46.5, -0.5], [32, 0.5], [26.4, -13]];
        let lo = -1e9, hi = 1e9;
        for (const [px, py] of pts) {
            const dx = px - 36.5, dy = py + 13.5;
            const wy = Math.sin(ang) * dx + Math.cos(ang) * dy;
            lo = Math.max(lo, wy); hi = Math.min(hi, wy);
        }
        const level = lo - Math.min(1, fill) * (lo - hi) * 0.96;
        // the surface: a gentle mound with a lump or two, not a ruler line
        const surf = () => {
            cr.moveTo(-30, level + 1.2);
            cr.curveTo(-12, level - 1.6, -2, level - 0.4, 4, level - 1.3);
            cr.curveTo(10, level - 2.0, 18, level + 0.2, 30, level + 0.8);
        };
        surf();
        cr.lineTo(30, 40); cr.lineTo(-30, 40); cr.closePath();
        cr.setSourceRGBA(0.9, 0.93, 0.98, 0.92);
        cr.fillPreserve();
        const sg = new Cairo.LinearGradient(0, level - 2, 0, lo);
        sg.addColorStopRGBA(0, 1, 1, 1, 0.9);
        sg.addColorStopRGBA(0.5, 0.94, 0.96, 1, 0.55);
        sg.addColorStopRGBA(1, 0.78, 0.84, 0.94, 0.4);
        cr.setSource(sg);
        cr.fill();
        surf();
        cr.setSourceRGBA(1, 1, 1, 0.85);
        cr.setLineWidth(0.9);
        cr.stroke();
        // packed-snow texture: a few soft lumps on the surface
        for (let k = 0; k < 3; k++) clump(cr, -7 + k * 6.5, level - 0.3 - (k % 2) * 0.6, 0.9 + (k % 2) * 0.35, k + 3);
        cr.restore();
    }
    if (fill > 0.85) {
        // heaped above the rim when brim-full
        const r = Math.min(9, (fill - 0.85) * 22 + 1.5);
        const slide = Math.max(0, tip) * 5;
        const peak = 37.5 + slide;
        const heap = () => {
            cr.moveTo(30.5 + slide * 0.6, -26.5);
            cr.curveTo(31.5 + slide * 0.6, -27 - r * 0.9, peak - 4, -27 - r * 1.25, peak, -27 - r * 1.05);
            cr.curveTo(peak + 4, -27 - r * 0.8, 45.5, -27 - r * 0.45, 45.5 + slide * 0.3, -27);
        };
        heap(); cr.closePath();
        snowFill(cr, -27 - r * 1.25, -26);
        heap();
        snowEdge(cr);
        for (let k = 0; k < 3; k++) clump(cr, 33 + slide * 0.6 + k * 3.4, -27 - r * (0.55 + 0.25 * (k % 2)), 1.1 + (k % 2) * 0.4, k);
    }
    // near side plate: full at the back, cut down diagonally to the lip
    const plate = () => {
        cr.moveTo(31, -27.5);
        cr.lineTo(32.5, -27.5);
        cr.curveTo(32.5, -17, 36, -7.5, 46.5, -0.5);
        cr.lineTo(32, 0.5);
        cr.curveTo(27, 0.5, 25.5, -6, 26.4, -13);
        cr.curveTo(27.2, -21, 28.4, -26.5, 31, -27.5);
        cr.closePath();
    };
    const pg = new Cairo.LinearGradient(26, -27, 46, 0);
    pg.addColorStopRGBA(0, 1, 0.84, 0.25, 1);
    pg.addColorStopRGBA(0.6, 0.96, 0.72, 0.1, 1);
    pg.addColorStopRGBA(1, 0.82, 0.56, 0.04, 1);
    cr.setSource(pg);
    plate();
    cr.fillPreserve();
    ink(cr, 0.6);
    // rolled edge along the cut, catching the light
    cr.setSourceRGBA(1, 0.92, 0.55, 0.9);
    cr.setLineWidth(0.9);
    cr.moveTo(32.4, -27.2);
    cr.curveTo(32.4, -17, 35.8, -7.8, 46, -0.9);
    cr.stroke();
    // spill guard along the top (the back plate's lip)
    cr.setSourceRGBA(0.3, 0.31, 0.35, 1);
    cr.moveTo(30.5, -27.6); cr.lineTo(45, -27.9); cr.lineTo(45.2, -29.4); cr.lineTo(31.5, -29.1);
    cr.closePath();
    cr.fill();
    // wear grips across the back of the bucket
    cr.setSourceRGBA(0.32, 0.33, 0.37, 1);
    for (const [gx, gy] of [[26.2, -19], [25.8, -13], [26.4, -7]]) {
        roundRect(cr, gx - 0.6, gy - 0.9, 3.4, 1.8, 0.6);
        cr.fill();
    }
    // pin bosses where the arm and the tilt link hold it
    for (const [bx, by] of [[31.5, -21], [32.5, -9.5]]) {
        cr.setSourceRGBA(0.2, 0.2, 0.23, 1);
        cr.arc(bx, by, 1.9, 0, TAU);
        cr.fill();
        cr.setSourceRGBA(0.82, 0.84, 0.88, 1);
        cr.arc(bx, by, 0.8, 0, TAU);
        cr.fill();
    }
    // cutting edge, bolted
    cr.setSourceRGBA(0.34, 0.35, 0.39, 1);
    cr.moveTo(32, -1.2); cr.lineTo(46.6, -2); cr.lineTo(46.8, 0.7); cr.lineTo(32, 1.2);
    cr.closePath();
    cr.fill();
    for (const bx of [35, 39, 43]) bolt(cr, bx, -0.4, 0.4);
    // teeth: adapters with tapered tips, a row of them seen slightly from the side
    for (let k = 3; k >= 0; k--) {
        const tx = 44 + k * 0.8, ty = -1.7 + k * 0.6, sh = 0.55 + k * 0.12;
        cr.setSourceRGBA(0.42 * sh, 0.43 * sh, 0.48 * sh, 1);
        cr.moveTo(tx, ty - 1.7);
        cr.lineTo(tx + 3, ty - 1.7);
        cr.lineTo(tx + 6.8, ty - 0.2);
        cr.lineTo(tx + 6.8, ty + 0.6);
        cr.lineTo(tx + 3, ty + 1.5);
        cr.lineTo(tx, ty + 1.5);
        cr.closePath();
        cr.fill();
        cr.setSourceRGBA(0.8, 0.82, 0.86, 0.6);       // worn bright tip
        cr.rectangle(tx + 5.6, ty - 0.3, 1.2, 0.7);
        cr.fill();
    }
    cr.restore();
}

function roundRect(cr, x, y, w, h, r) {
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
}

// A sleigh pulled by a small team of flying reindeer, facing right.
// (x, y) = sleigh runner bottom-left; s = scale (1 ~ 26 px tall, ~150 px long);
// t = time for the legs. Kept quiet: soft muted colours, slim shapes, an easy
// canter, and only a faint warm glow on the lead reindeer's nose.
export function drawSleigh(cr, x, y, s, t, team = 4) {
    cr.save();
    cr.translate(x, y);
    cr.scale(s, s);
    cr.setLineCap(Cairo.LineCap.ROUND);
    const coat = [0.6, 0.46, 0.34], shade = [0.44, 0.33, 0.25], belly = [0.82, 0.72, 0.6];
    const deerX = k => 42 + k * 25;
    const bob = k => Math.sin(t * 3.2 + k * 0.8) * 0.8;

    // reins: one fine, soft gold thread
    cr.setSourceRGBA(0.86, 0.74, 0.46, 0.55);
    cr.setLineWidth(0.5);
    cr.moveTo(27, -13.5);
    for (let k = 0; k < team; k++) cr.lineTo(deerX(k) + 9, -12.5 + bob(k));
    cr.stroke();

    // sleigh: slim curled runner, a soft wine-red body with a thin gold line
    cr.setSourceRGBA(0.82, 0.7, 0.45, 0.9);
    cr.setLineWidth(1);
    cr.moveTo(1, -1);
    cr.lineTo(27, -1);
    cr.curveTo(32, -1, 33, -5, 29.5, -6);
    cr.stroke();
    cr.moveTo(7, -1); cr.lineTo(7, -4);
    cr.moveTo(21, -1); cr.lineTo(21, -4);
    cr.stroke();
    // sack, muted green
    cr.setSourceRGBA(0.3, 0.45, 0.34, 0.95);
    cr.moveTo(3, -13);
    cr.curveTo(2, -20, 6, -22.5, 9, -21);
    cr.curveTo(12, -22.5, 14.5, -18, 13, -13);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(0.62, 0.22, 0.22, 1);
    cr.moveTo(1.5, -14);
    cr.curveTo(1.5, -5, 4, -4, 9, -4);
    cr.lineTo(23, -4);
    cr.curveTo(26.5, -4, 28, -8.5, 28, -12);
    cr.lineTo(18, -11);
    cr.lineTo(14.5, -14);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(0.88, 0.76, 0.48, 0.8);
    cr.setLineWidth(0.6);
    cr.moveTo(3, -8.5);
    cr.lineTo(26, -8.5);
    cr.stroke();

    // Santa: a small soft figure, hat folded back
    cr.setSourceRGBA(0.66, 0.2, 0.2, 1);
    cr.arc(20.5, -13.5, 3.8, Math.PI, 0);
    cr.fill();
    cr.setSourceRGBA(0.93, 0.83, 0.74, 1);
    cr.arc(21, -18.8, 2.1, 0, TAU);
    cr.fill();
    cr.setSourceRGBA(0.96, 0.95, 0.92, 1);
    cr.moveTo(18.9, -18.3);
    cr.curveTo(19.1, -14.4, 23, -14.4, 23.2, -18.3);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(0.66, 0.2, 0.2, 1);
    cr.moveTo(18.7, -19.9);
    cr.curveTo(19.4, -23.6, 16, -23.4, 15.2, -21.6);
    cr.lineTo(23.3, -19.9);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(0.96, 0.95, 0.92, 1);
    cr.arc(15.2, -21.5, 1, 0, TAU);
    cr.fill();
    cr.setSourceRGBA(0.66, 0.2, 0.2, 1);
    cr.setLineWidth(1.3);
    cr.moveTo(22.5, -14);
    cr.lineTo(26.5, -13.4);
    cr.stroke();

    // reindeer: slim bodies, a calm canter (front and back pairs swing gently)
    for (let k = 0; k < team; k++) {
        const dx = deerX(k), dy = -10 + bob(k);
        const ph = t * 5 + k * 1.1;
        cr.setSourceRGBA(...shade, 1);
        cr.setLineWidth(1.05);
        for (const [lx, sgn, far] of [[3, 1, 1], [4.5, -1, 0], [13, -1, 1], [14.5, 1, 0]]) {
            const a = Math.sin(ph) * 0.42 * sgn + (sgn > 0 ? 0.15 : -0.15);
            cr.setSourceRGBA(...shade, far ? 0.7 : 1);
            cr.moveTo(dx + lx, dy + 1.5);
            const kx = dx + lx + Math.sin(a) * 2.6, ky = dy + 1.5 + Math.cos(a) * 2.6;
            cr.lineTo(kx, ky);
            cr.lineTo(kx + Math.sin(a * 1.6) * 2.4, ky + Math.cos(a * 1.6) * 2.4);
            cr.stroke();
        }
        // body: one soft teardrop with a lighter belly
        cr.setSourceRGBA(...coat, 1);
        cr.moveTo(dx + 1, dy - 0.5);
        cr.curveTo(dx + 1, dy - 4, dx + 13, dy - 4.2, dx + 15.5, dy - 2);
        cr.curveTo(dx + 17, dy, dx + 15, dy + 2.6, dx + 10, dy + 2.4);
        cr.lineTo(dx + 5, dy + 2.4);
        cr.curveTo(dx + 2, dy + 2.4, dx + 1, dy + 1.2, dx + 1, dy - 0.5);
        cr.closePath();
        cr.fill();
        cr.setSourceRGBA(...belly, 0.55);
        cr.save();
        cr.translate(dx + 8.5, dy + 1.5);
        cr.scale(5, 0.9);
        cr.arc(0, 0, 1, 0, TAU);
        cr.restore();
        cr.fill();
        // tail
        cr.setSourceRGBA(...belly, 0.9);
        cr.arc(dx + 1, dy - 1.6, 0.9, 0, TAU);
        cr.fill();
        // neck and head: a short arched neck, head carried forward
        cr.setSourceRGBA(...coat, 1);
        cr.moveTo(dx + 12, dy - 2.9);
        cr.curveTo(dx + 14, dy - 4.4, dx + 15.4, dy - 5.6, dx + 16.4, dy - 6.6);
        cr.lineTo(dx + 18.6, dy - 5.4);
        cr.curveTo(dx + 17.8, dy - 3.6, dx + 17, dy - 1.6, dx + 15.6, dy - 0.4);
        cr.closePath();
        cr.fill();
        cr.save();
        cr.translate(-0.6, 1.6);
        cr.moveTo(dx + 16.8, dy - 8.5);
        cr.curveTo(dx + 18.5, dy - 9.8, dx + 21.6, dy - 8.6, dx + 22.2, dy - 7.3);
        cr.curveTo(dx + 21.2, dy - 6.2, dx + 18.4, dy - 6.1, dx + 17.2, dy - 6.8);
        cr.closePath();
        cr.fill();
        // ear
        cr.moveTo(dx + 17.6, dy - 8.8);
        cr.lineTo(dx + 15.8, dy - 9.6);
        cr.lineTo(dx + 17.2, dy - 8);
        cr.closePath();
        cr.fill();
        // small antlers
        cr.setSourceRGBA(0.78, 0.66, 0.5, 0.9);
        cr.setLineWidth(0.6);
        cr.moveTo(dx + 18.2, dy - 9);
        cr.curveTo(dx + 17.6, dy - 11, dx + 16.4, dy - 12, dx + 15.6, dy - 12.6);
        cr.moveTo(dx + 17.3, dy - 10.8);
        cr.lineTo(dx + 18.8, dy - 12.2);
        cr.stroke();
        // eye; the lead one's nose has a faint warm glow
        cr.setSourceRGBA(0.15, 0.1, 0.08, 0.9);
        cr.arc(dx + 19.3, dy - 8.1, 0.35, 0, TAU);
        cr.fill();
        if (k === team - 1) {
            const glow = 0.75 + 0.25 * Math.sin(t * 1.6);
            const g = new Cairo.RadialGradient(dx + 22, dy - 7.4, 0, dx + 22, dy - 7.4, 3.5);
            g.addColorStopRGBA(0, 1, 0.35, 0.25, 0.35 * glow);
            g.addColorStopRGBA(1, 1, 0.35, 0.25, 0);
            cr.setSource(g);
            cr.arc(dx + 22, dy - 7.4, 3.5, 0, TAU);
            cr.fill();
            cr.setSourceRGBA(0.9, 0.32, 0.26, 1);
            cr.arc(dx + 22, dy - 7.4, 0.75, 0, TAU);
            cr.fill();
        }
        cr.restore();
    }
    cr.restore();
}

const GIFT_COLOURS = [
    [[0.85, 0.15, 0.18], [0.98, 0.82, 0.3]],   // red, gold ribbon
    [[0.15, 0.5, 0.75], [0.95, 0.95, 0.98]],   // blue, white ribbon
    [[0.18, 0.55, 0.28], [0.9, 0.2, 0.2]],     // green, red ribbon
    [[0.95, 0.75, 0.2], [0.75, 0.15, 0.35]],   // gold, plum ribbon
];

// A little wrapped present, top-left at (x, y), side `w` px.
export function drawGiftBox(cr, x, y, w, colour = 0) {
    const [box, rib] = GIFT_COLOURS[colour % GIFT_COLOURS.length];
    const r = Math.max(0.6, w * 0.12);
    cr.setSourceRGBA(...box, 1);
    roundRect(cr, x, y + w * 0.18, w, w * 0.82, r);
    cr.fill();
    cr.setSourceRGBA(box[0] * 0.8, box[1] * 0.8, box[2] * 0.8, 1);   // lid
    cr.rectangle(x - w * 0.06, y + w * 0.12, w * 1.12, w * 0.24);
    cr.fill();
    cr.setSourceRGBA(...rib, 1);
    cr.rectangle(x + w * 0.42, y + w * 0.12, w * 0.16, w * 0.88);
    cr.fill();
    cr.rectangle(x, y + w * 0.5, w, w * 0.14);
    cr.fill();
    // bow
    cr.arc(x + w * 0.36, y + w * 0.08, w * 0.13, 0, TAU);
    cr.arc(x + w * 0.64, y + w * 0.08, w * 0.13, 0, TAU);
    cr.fill();
}
