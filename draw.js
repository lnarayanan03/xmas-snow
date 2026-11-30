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

// One speck of dust-fine snow, drawn once into its own DrawingArea:
// a bright core fading softly out, no outline.
export function drawFlake(cr, size) {
    const c = (Math.ceil(size) + 1) / 2;
    const r = size / 2 + 0.4;
    const g = new Cairo.RadialGradient(c, c, 0, c, c, r);
    g.addColorStopRGBA(0, 1, 1, 1, 1);
    g.addColorStopRGBA(0.5, 0.97, 0.98, 1, 0.75);
    g.addColorStopRGBA(1, 0.9, 0.94, 1, 0);
    cr.setSource(g);
    cr.arc(c, c, r, 0, TAU);
    cr.fill();
}

// A snow pile: heights[] (px) sampled every binW px, resting on y = baseY.
export function drawPile(cr, heights, binW, baseY, x0 = 0) {
    const n = heights.length;
    if (!n) return;
    let peak = 0;
    for (const h of heights) peak = Math.max(peak, h);
    if (peak < 0.4) return;

    const pt = i => [x0 + i * binW + binW / 2, baseY - heights[i]];
    const path = () => {
        cr.moveTo(x0, baseY);
        cr.lineTo(x0, baseY - heights[0] * 0.6);
        let [px, py] = pt(0);
        cr.lineTo(px, py);
        for (let i = 1; i < n; i++) {
            const [x, y] = pt(i);
            cr.curveTo(px + binW / 2, py, x - binW / 2, y, x, y);
            px = x; py = y;
        }
        cr.lineTo(x0 + n * binW, baseY - heights[n - 1] * 0.6);
        cr.lineTo(x0 + n * binW, baseY);
        cr.closePath();
    };

    // soft shadow just under the surface
    cr.save();
    cr.translate(0, 1.5);
    path();
    cr.setSourceRGBA(0.1, 0.18, 0.3, 0.08);
    cr.fill();
    cr.restore();

    path();
    const g = new Cairo.LinearGradient(0, baseY - peak, 0, baseY);
    g.addColorStopRGBA(0, 1, 1, 1, 0.8);
    g.addColorStopRGBA(0.6, 0.95, 0.97, 1, 0.6);
    g.addColorStopRGBA(1, 0.88, 0.92, 0.98, 0.35);
    cr.setSource(g);
    cr.fillPreserve();
    // soft top line
    cr.setSourceRGBA(1, 1, 1, 0.5);
    cr.setLineWidth(0.8);
    cr.stroke();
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

// The little snowplow. (x, baseY) = middle of the wheels on the ground,
// dir = +1 drives right, -1 left. mound = snow being pushed (px of height).
export function drawPlow(cr, x, baseY, dir, s, t, mound, lift = 0, tip = 0, load = 0) {
    cr.save();
    cr.translate(x, baseY);
    cr.scale(dir * s, s);
    // now drawing facing right, ground at y = 0, ~70 px long, 40 px tall

    const heap = (x0, mh) => {
        const g = new Cairo.LinearGradient(0, -mh, 0, 0);
        g.addColorStopRGBA(0, 1, 1, 1, 1);
        g.addColorStopRGBA(1, 0.8, 0.87, 0.97, 1);
        cr.setSource(g);
        cr.moveTo(x0, 0);
        cr.curveTo(x0 + 2, -mh * 1.1, x0 + 16 + mh * 0.4, -mh, x0 + 22 + mh * 0.9, 0);
        cr.closePath();
        cr.fill();
    };
    // pushed snow heap in front of the blade, left on the ground while digging
    if (mound > 0.5) heap(lift > 0 ? 38 : 36, Math.min(30, 4 + Math.sqrt(mound) * 1.5));

    // lift arm from the body up to the blade
    const up = lift * 16;
    if (up > 0.5) {
        cr.setSourceRGBA(0.25, 0.25, 0.28, 1);
        cr.setLineWidth(2.5);
        cr.moveTo(14, -12); cr.lineTo(31, -10 - up);
        cr.stroke();
    }

    // blade / bucket: rises and tips forward to dump
    cr.save();
    cr.translate(33, -10 - up);
    cr.rotate(tip * 0.9);
    cr.translate(-33, 10);
    // a curved C-shaped scoop, open towards the snow (like a loader's bucket)
    const cup = new Cairo.LinearGradient(28, 0, 44, 0);
    cup.addColorStopRGBA(0, 0.86, 0.62, 0.05, 1);
    cup.addColorStopRGBA(1, 1.0, 0.84, 0.18, 1);
    // shadowed inside of the cup
    cr.setSourceRGBA(0.55, 0.4, 0.05, 0.55);
    cr.moveTo(43, -24);
    cr.curveTo(34, -23, 31, -12, 33, -5);
    cr.curveTo(34, -2, 37, -1, 43, -1);
    cr.closePath();
    cr.fill();
    if (load > 0.5) {
        // snow carried in the cup's hollow, heaped up over its mouth
        const r = Math.min(12, 4.5 + Math.sqrt(load) * 1.1);
        const g = new Cairo.RadialGradient(38, -12, 1, 39, -10, r + 3);
        g.addColorStopRGBA(0, 1, 1, 1, 1);
        g.addColorStopRGBA(1, 0.82, 0.88, 0.97, 1);
        cr.setSource(g);
        cr.save();
        cr.translate(39, -11);
        cr.scale(0.85, 1.2);
        cr.arc(0, 0, r, 0, 2 * Math.PI);
        cr.restore();
        cr.fill();
    }
    cr.setSource(cup);
    cr.moveTo(44, -27);                       // top lip, curled forward
    cr.curveTo(31, -29, 25, -15, 28.5, -5);   // back of the C
    cr.curveTo(30, -0.5, 35, 1.2, 45, 1);     // bottom cutting edge
    cr.lineTo(45, -1.6);
    cr.curveTo(37, -1.8, 33.6, -3, 32.6, -6);
    cr.curveTo(30.5, -14, 34.5, -23.5, 44, -24);
    cr.closePath();
    cr.fill();
    // steel edges on the lip and the cutting edge
    cr.setSourceRGBA(0.35, 0.36, 0.4, 1);
    cr.rectangle(42, -27.5, 3, 3.2);
    cr.rectangle(42, -1.8, 4.5, 2.8);
    cr.fill();
    cr.restore();
    cr.setSourceRGBA(0.2, 0.2, 0.2, 1);
    cr.setLineWidth(2);
    cr.moveTo(18, -8); cr.lineTo(31, -10 - up);
    cr.stroke();

    // ---- a work truck, facing right: hood + tall cab up front, dump bed behind ----
    const orange = new Cairo.LinearGradient(0, -40, 0, -4);
    orange.addColorStopRGBA(0, 1.0, 0.56, 0.12, 1);
    orange.addColorStopRGBA(1, 0.84, 0.32, 0.05, 1);
    const steel = [0.32, 0.33, 0.36];

    // chassis rail + front bumper
    cr.setSourceRGBA(0.16, 0.16, 0.18, 1);
    cr.rectangle(-46, -10, 72, 4);
    cr.fill();
    cr.setSourceRGBA(...steel, 1);
    cr.rectangle(22, -12, 6, 6);
    cr.fill();

    // dump bed (grey steel, ribbed) with a little snow on top
    const bed = new Cairo.LinearGradient(0, -30, 0, -10);
    bed.addColorStopRGBA(0, 0.62, 0.64, 0.68, 1);
    bed.addColorStopRGBA(1, 0.42, 0.44, 0.48, 1);
    cr.setSource(bed);
    cr.moveTo(-47, -30); cr.lineTo(-9, -30); cr.lineTo(-9, -10); cr.lineTo(-44, -10);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(0.3, 0.31, 0.34, 1);
    cr.setLineWidth(1);
    for (const rx of [-40, -32, -24, -16]) { cr.moveTo(rx, -29); cr.lineTo(rx, -11); }
    cr.stroke();
    cr.setSourceRGBA(0.97, 0.98, 1, 0.95);
    cr.moveTo(-47, -30);
    cr.curveTo(-40, -34, -20, -33, -9, -30);
    cr.closePath();
    cr.fill();

    // cab: tall box with a big side window
    cr.setSource(orange);
    roundRect(cr, -7, -40, 19, 31, 2.5);
    cr.fill();
    // hood sloping down to the grille
    cr.moveTo(11, -26); cr.lineTo(22, -24); cr.lineTo(25, -21);
    cr.lineTo(25, -10); cr.lineTo(11, -10);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(0.62, 0.85, 1, 0.95);
    roundRect(cr, -3, -37, 12, 11, 1.5);
    cr.fill();
    cr.setSourceRGBA(1, 1, 1, 0.35);           // glint
    cr.moveTo(-1, -36); cr.lineTo(3, -36); cr.lineTo(-1, -29); cr.closePath();
    cr.fill();
    // door line, handle, grille, headlight
    cr.setSourceRGBA(0.55, 0.2, 0.03, 0.8);
    cr.setLineWidth(0.8);
    cr.moveTo(10, -24); cr.lineTo(10, -11);
    cr.stroke();
    cr.rectangle(5, -22, 3, 1.2);
    cr.fill();
    cr.setSourceRGBA(0.2, 0.2, 0.22, 1);
    cr.rectangle(23, -20, 2, 8);
    cr.fill();
    cr.setSourceRGBA(1, 0.95, 0.7, 1);
    cr.rectangle(21.5, -21, 3, 2.5);
    cr.fill();
    // black stripe along the cab
    cr.setSourceRGBA(0.15, 0.15, 0.18, 1);
    cr.rectangle(-7, -16, 32, 2);
    cr.fill();

    // beacon on the cab roof
    const on = Math.sin(t * 9) > 0;
    cr.setSourceRGBA(0.3, 0.3, 0.3, 1);
    cr.rectangle(-1, -42, 7, 2);
    cr.fill();
    cr.setSourceRGBA(1, on ? 0.75 : 0.45, 0.1, 1);
    cr.arc(2.5, -43, 3, Math.PI, 0);
    cr.fill();
    if (on) {
        const g = new Cairo.RadialGradient(2.5, -43, 0, 2.5, -43, 16);
        g.addColorStopRGBA(0, 1, 0.75, 0.1, 0.55);
        g.addColorStopRGBA(1, 1, 0.75, 0.1, 0);
        cr.setSource(g);
        cr.arc(2.5, -43, 16, 0, TAU);
        cr.fill();
    }

    // wheels: tandem rear axle under the bed, one up front (spinning spokes)
    for (const wx of [-38, -24, 15]) {
        cr.setSourceRGBA(0.1, 0.1, 0.12, 1);
        cr.arc(wx, -5, 6.5, 0, TAU);
        cr.fill();
        cr.setSourceRGBA(0.6, 0.6, 0.65, 1);
        cr.arc(wx, -5, 2.8, 0, TAU);
        cr.fill();
        cr.setSourceRGBA(0.35, 0.35, 0.4, 1);
        cr.setLineWidth(1);
        const a = t * 10;
        for (let k = 0; k < 3; k++) {
            cr.moveTo(wx, -5);
            cr.lineTo(wx + Math.cos(a + k * 2.1) * 5.5, -5 + Math.sin(a + k * 2.1) * 5.5);
        }
        cr.stroke();
    }

    // exhaust stack behind the cab, with puffs
    for (let k = 0; k < 3; k++) {
        const ph = (t * 1.3 + k / 3) % 1;
        cr.setSourceRGBA(0.75, 0.75, 0.8, 0.35 * (1 - ph));
        cr.arc(-10 - ph * 14, -46 - ph * 12, 2 + ph * 5, 0, TAU);
        cr.fill();
    }
    cr.setSourceRGBA(0.25, 0.25, 0.28, 1);
    cr.rectangle(-11, -46, 2.5, 20);
    cr.fill();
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
// t = time for the galloping legs. Lead reindeer has a glowing red nose.
export function drawSleigh(cr, x, y, s, t, team = 4) {
    cr.save();
    cr.translate(x, y);
    cr.scale(s, s);
    const brown = [0.66, 0.45, 0.27], dark = [0.5, 0.33, 0.2];

    // reins: a thin gold line from the sleigh to the lead reindeer
    const deerX = k => 40 + k * 26;
    const bob = k => Math.sin(t * 6 + k * 0.9) * 1.2;
    cr.setSourceRGBA(0.85, 0.7, 0.3, 0.8);
    cr.setLineWidth(0.7);
    cr.moveTo(30, -14);
    for (let k = 0; k < team; k++) cr.lineTo(deerX(k) + 8, -13 + bob(k));
    cr.stroke();

    // sleigh: curled runner + red body + a sack of presents
    cr.setSourceRGBA(0.85, 0.7, 0.3, 1);
    cr.setLineWidth(1.4);
    cr.moveTo(0, -1);
    cr.lineTo(28, -1);
    cr.curveTo(34, -1, 35, -6, 31, -7);
    cr.stroke();
    cr.setSourceRGBA(0.12, 0.45, 0.2, 1);
    cr.arc(9, -16, 6, 0, TAU);
    cr.fill();
    cr.setSourceRGBA(0.8, 0.12, 0.12, 1);
    cr.moveTo(1, -16);
    cr.curveTo(1, -4, 4, -4, 10, -4);
    cr.lineTo(24, -4);
    cr.curveTo(28, -4, 29, -10, 29, -13);
    cr.lineTo(19, -12);
    cr.lineTo(15, -16);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(0.95, 0.8, 0.35, 1);
    cr.rectangle(2, -9, 25, 1.2);
    cr.fill();

    // presents peeking out of the sack
    drawGiftBox(cr, 2, -25, 5.5, 0);
    drawGiftBox(cr, 8, -23.5, 4.5, 1);

    // Santa: red coat, white beard, floppy hat, holding the reins
    cr.setSourceRGBA(0.82, 0.1, 0.1, 1);
    cr.arc(21, -15, 4.6, Math.PI, 0);
    cr.fill();
    cr.setSourceRGBA(0.95, 0.82, 0.7, 1);          // face
    cr.arc(21.5, -21.2, 2.6, 0, TAU);
    cr.fill();
    cr.setSourceRGBA(1, 1, 1, 1);                  // beard
    cr.moveTo(18.8, -20.5);
    cr.curveTo(19, -15.5, 24, -15.5, 24.2, -20.5);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(0.82, 0.1, 0.1, 1);           // hat flops back
    cr.moveTo(18.6, -22.6);
    cr.curveTo(19.5, -27.5, 15, -27, 14, -24.5);
    cr.lineTo(24.4, -22.6);
    cr.closePath();
    cr.fill();
    cr.setSourceRGBA(1, 1, 1, 1);
    cr.rectangle(18.4, -23.4, 6.2, 1.5);           // hat trim
    cr.fill();
    cr.arc(14, -24.3, 1.3, 0, TAU);                // pompom
    cr.fill();
    cr.setSourceRGBA(0.82, 0.1, 0.1, 1);           // arm to the reins
    cr.setLineWidth(1.8);
    cr.moveTo(23, -15.5);
    cr.lineTo(28, -14);
    cr.stroke();

    for (let k = 0; k < team; k++) {
        const dx = deerX(k), dy = -10 + bob(k);
        const ph = t * 9 + k * 1.3;
        // legs gallop: front pair and back pair swing opposite
        cr.setSourceRGBA(...dark, 1);
        cr.setLineWidth(1.3);
        for (const [lx, sgn] of [[2, 1], [4, -1], [13, -1], [15, 1]]) {
            const a = Math.sin(ph) * 0.7 * sgn;
            cr.moveTo(dx + lx, dy + 1);
            cr.lineTo(dx + lx + Math.sin(a) * 5, dy + 1 + Math.cos(a) * 5);
        }
        cr.stroke();
        // body, neck, head
        cr.setSourceRGBA(...brown, 1);
        cr.save();
        cr.translate(dx + 9, dy - 1);
        cr.scale(9, 4);
        cr.arc(0, 0, 1, 0, TAU);
        cr.restore();
        cr.fill();
        cr.moveTo(dx + 14, dy - 2);
        cr.lineTo(dx + 18, dy - 8);
        cr.lineTo(dx + 20, dy - 7);
        cr.lineTo(dx + 17, dy);
        cr.closePath();
        cr.fill();
        cr.save();
        cr.translate(dx + 20.5, dy - 8);
        cr.scale(3, 2);
        cr.arc(0, 0, 1, 0, TAU);
        cr.restore();
        cr.fill();
        // tail tuft
        cr.setSourceRGBA(0.95, 0.92, 0.85, 1);
        cr.arc(dx + 0.5, dy - 2, 1.4, 0, TAU);
        cr.fill();
        // antlers
        cr.setSourceRGBA(0.75, 0.6, 0.4, 1);
        cr.setLineWidth(0.9);
        cr.moveTo(dx + 19, dy - 9.5);
        cr.lineTo(dx + 17, dy - 15);
        cr.moveTo(dx + 18, dy - 12);
        cr.lineTo(dx + 15.5, dy - 13);
        cr.moveTo(dx + 17.6, dy - 13.8);
        cr.lineTo(dx + 19.5, dy - 16);
        cr.stroke();
        if (k === team - 1) {
            const glow = 0.6 + 0.4 * Math.sin(t * 5);
            const g = new Cairo.RadialGradient(dx + 23.5, dy - 8, 0, dx + 23.5, dy - 8, 6);
            g.addColorStopRGBA(0, 1, 0.15, 0.1, 0.6 * glow);
            g.addColorStopRGBA(1, 1, 0.15, 0.1, 0);
            cr.setSource(g);
            cr.arc(dx + 23.5, dy - 8, 6, 0, TAU);
            cr.fill();
            cr.setSourceRGBA(1, 0.2, 0.15, 1);
        } else {
            cr.setSourceRGBA(0.15, 0.08, 0.05, 1);
        }
        cr.arc(dx + 23.3, dy - 8, 1.2, 0, TAU);
        cr.fill();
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
