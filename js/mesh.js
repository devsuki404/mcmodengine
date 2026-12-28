/**
 * Bedrock geometry -> textured quads, and a small software renderer for icons and thumbnails.
 * The 3D preview (js/viewer.js) draws the same quads with WebGL.
 *
 *   Mesh.quads(bones, { box: [texture width, texture height] })  -> [{ bone, corners: 4 x [x, y, z], uv: 4 x [u, v] in 0..1, normal, material, thin, light }]
 *   Mesh.fit(quads, matrices)                                  -> { center, radius }
 *   Mesh.draw(layers, { width, height, turn: [x, y], zoom, center, radius })  -> { width, height, data: RGBA }
 *        layer = { quads, matrices (BoneMath.matrices), image | images: { material: image }, tint, glow, hide: Set(bone) }
 *
 * File space: -z is the front (north), +x is west. The picture is mirrored back, so it looks like the game.
 */

/* global BoneMath */
const Mesh = (() => {
    'use strict';
    const Bones = typeof BoneMath !== 'undefined' ? BoneMath : require('./bone-math.js').BoneMath;

    // corner i: x = i & 1, y = (i >> 1) & 1, z = (i >> 2) & 1; order: top left, top right, bottom right, bottom left of the picture
    const FACES = {
        north: { c: [2, 3, 1, 0], n: [0, 0, -1], light: 0.86 }, south: { c: [7, 6, 4, 5], n: [0, 0, 1], light: 0.86 },
        east: { c: [6, 2, 0, 4], n: [-1, 0, 0], light: 0.72 }, west: { c: [3, 7, 5, 1], n: [1, 0, 0], light: 0.72 },
        up: { c: [6, 7, 3, 2], n: [0, 1, 0], light: 1 }, down: { c: [0, 1, 5, 4], n: [0, -1, 0], light: 0.56 }
    };

    function boxUv(u, v, sx, sy, sz, mirror) {
        const r = {
            up: [u + sz, v, u + sz + sx, v + sz], down: [u + sz + sx, v + sz, u + sz + 2 * sx, v],
            north: [u + sz, v + sz, u + sz + sx, v + sz + sy], south: [u + 2 * sz + sx, v + sz, u + 2 * sz + 2 * sx, v + sz + sy],
            east: [u, v + sz, u + sz, v + sz + sy], west: [u + sz + sx, v + sz, u + 2 * sz + sx, v + sz + sy]
        };
        if (mirror) {
            [r.east, r.west] = [r.west, r.east];
            for (const k in r) { const q = r[k]; r[k] = [q[2], q[1], q[0], q[3]]; }
        }
        return r;
    }

    const direction = (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z, m[4] * x + m[5] * y + m[6] * z, m[8] * x + m[9] * y + m[10] * z];

    function quads(bones, { box = [64, 64] } = {}) {
        const out = [], [tw, th] = box;
        for (const b of bones || []) {
            const name = String(b.name).toLowerCase();
            for (const c of b.cubes || []) {
                if (!Array.isArray(c.origin) || !Array.isArray(c.size)) continue;
                const g = c.inflate !== undefined ? c.inflate : b.inflate || 0, [ox, oy, oz] = c.origin, [sx, sy, sz] = c.size;
                const lo = [ox - g, oy - g, oz - g], hi = [ox + sx + g, oy + sy + g, oz + sz + g];
                const turned = Array.isArray(c.rotation) && c.rotation.some(Boolean), m = turned ? Bones.bone(null, c.pivot || [ox + sx / 2, oy + sy / 2, oz + sz / 2], c.rotation) : null;
                const at = [];
                for (let i = 0; i < 8; i++) { const p = [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]; at.push(m ? Bones.apply(m, p[0], p[1], p[2]) : p); }
                const perFace = c.uv && !Array.isArray(c.uv), mirror = c.mirror !== undefined ? c.mirror : b.mirror;
                const strip = perFace ? null : boxUv((c.uv || [0, 0])[0] || 0, (c.uv || [0, 0])[1] || 0, Math.floor(sx), Math.floor(sy), Math.floor(sz), !!mirror);
                for (const [face, f] of Object.entries(FACES)) {
                    let rect, turn = 0, material = null;
                    if (perFace) {
                        const q = c.uv[face];
                        if (!q || !Array.isArray(q.uv)) continue;
                        const s = q.uv_size || [face === 'east' || face === 'west' ? sz : sx, face === 'up' || face === 'down' ? sz : sy];
                        rect = [q.uv[0], q.uv[1], q.uv[0] + s[0], q.uv[1] + s[1]];
                        turn = ((q.uv_rotation || 0) / 90) & 3;
                        material = q.material_instance || null;
                    } else rect = strip[face];
                    const flat = (f.n[0] && !sx) || (f.n[1] && !sy) || (f.n[2] && !sz), size = f.n[0] ? sy * sz : f.n[1] ? sx * sz : sx * sy;
                    if (!size && g <= 0) continue;
                    // a box side without any texture area is not drawn by the game either
                    if (!perFace && (rect[0] === rect[2] || rect[1] === rect[3])) continue;
                    const uv = [[rect[0], rect[1]], [rect[2], rect[1]], [rect[2], rect[3]], [rect[0], rect[3]]].map(([u, v]) => [u / tw, v / th]);
                    out.push({ bone: name, corners: f.c.map(i => at[i]), uv: turn ? uv.map((_, i) => uv[(i + 4 - turn) % 4]) : uv, normal: m ? direction(m, ...f.n) : f.n, material, thin: !!flat, light: f.light, face });
                }
            }
        }
        return out;
    }

    function fit(list, matrices) {
        const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
        for (const q of list) {
            const m = matrices && matrices.get(q.bone);
            for (const p of q.corners) { const r = m ? Bones.apply(m, p[0], p[1], p[2]) : p; for (let i = 0; i < 3; i++) { if (r[i] < lo[i]) lo[i] = r[i]; if (r[i] > hi[i]) hi[i] = r[i]; } }
        }
        if (lo[0] > hi[0]) return { center: [0, 8, 0], radius: 12, lo: [-8, 0, -8], hi: [8, 16, 8] };
        return { center: [0, 1, 2].map(i => (lo[i] + hi[i]) / 2), radius: Math.max(1, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2), lo, hi };
    }

    /** view(point) -> [screen x, screen y, depth]; larger depth = nearer. */
    function camera(turn, scale, cx, cy, center) {
        const cX = Math.cos(turn[0]), sX = Math.sin(turn[0]), cY = Math.cos(turn[1]), sY = Math.sin(turn[1]);
        const view = p => { const x = -(p[0] - center[0]), y = p[1] - center[1], z = p[2] - center[2], x1 = x * cY + z * sY, z1 = z * cY - x * sY; return [cx + x1 * scale, cy - (y * cX - z1 * sX) * scale, y * sX + z1 * cX]; };
        view.facing = n => { const x = -n[0], z1 = n[2] * cY - x * sY; return n[1] * sX + z1 * cX; };
        return view;
    }

    function draw(layers, { width = 64, height = 64, turn = [Math.PI / 6, 1.25 * Math.PI], zoom = 1, center = null, radius = 0, smooth = 2, shade = true } = {}) {
        const W = width * smooth, H = height * smooth, color = new Float32Array(W * H * 4), depth = new Float32Array(W * H).fill(-Infinity);
        if (!center || !radius) {
            // the picture is centred on what is really seen from this side
            let lo = [1e9, 1e9], hi = [-1e9, -1e9];
            const probe = camera(turn, 1, 0, 0, [0, 0, 0]);
            for (const l of layers) for (const q of l.quads) { if (l.hide && l.hide.has(q.bone)) continue; const m = l.matrices && l.matrices.get(q.bone); for (const p of q.corners) { const s = probe(m ? Bones.apply(m, p[0], p[1], p[2]) : p); for (let i = 0; i < 2; i++) { if (s[i] < lo[i]) lo[i] = s[i]; if (s[i] > hi[i]) hi[i] = s[i]; } } }
            if (lo[0] > hi[0]) return { width, height, data: new Uint8ClampedArray(width * height * 4) };
            const scale = Math.min(W / Math.max(0.5, hi[0] - lo[0]), H / Math.max(0.5, hi[1] - lo[1])) * 0.94 * zoom;
            const view = camera(turn, scale, W / 2 - ((lo[0] + hi[0]) / 2) * scale, H / 2 - ((lo[1] + hi[1]) / 2) * scale, [0, 0, 0]);
            return paint(view);
        }
        return paint(camera(turn, (Math.min(W, H) / 2 / radius) * zoom, W / 2, H / 2, center));

        function paint(view) {
            const soft = [];
            for (const [n, layer] of layers.entries()) {
                // a glow or clothing layer lies on the very same faces as the skin below it
                const lift = n ? 0.02 : 0;
                for (const q of layer.quads) {
                    if (layer.hide && layer.hide.has(q.bone)) continue;
                    const img = layer.images ? layer.images[q.material] || layer.images['*'] : layer.image;
                    if (!img) continue;
                    const m = layer.matrices && layer.matrices.get(q.bone), face = m ? direction(m, ...q.normal) : q.normal, len = Math.hypot(face[0], face[1], face[2]) || 1;
                    if (view.facing(face) <= 0 && !q.thin && layer.cull !== false) continue;
                    const p = q.corners.map(c => view(m ? Bones.apply(m, c[0], c[1], c[2]) : c));
                    const up = face[1] / len, light = !shade || layer.glow ? 1 : up > 0 ? 0.8 + 0.2 * up : 0.8 + 0.22 * up + 0.06 * Math.abs(face[2] / len);
                    if (!triangle(p, q.uv, [0, 1, 2], img, light, layer, false, lift)) continue;
                    triangle(p, q.uv, [0, 2, 3], img, light, layer, false, lift);
                    if (layer.soft !== false && (layer.soft || img.soft)) soft.push([Math.min(...p.map(v => v[2])), p, q.uv, img, light, layer]);
                }
            }
            soft.sort((a, b) => a[0] - b[0]);
            for (const [, p, uv, img, light, layer] of soft) { triangle(p, uv, [0, 1, 2], img, light, layer, true); triangle(p, uv, [0, 2, 3], img, light, layer, true); }
            return reduce();
        }

        /** false when the triangle is so flat that nothing of the quad can be seen */
        function triangle(p, uv, order, img, light, layer, seeThrough, lift = 0) {
            const [a, b, c] = order.map(i => p[i]), [ta, tb, tc] = order.map(i => uv[i]);
            const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
            if (Math.abs(area) < 1e-6) return false;
            const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0]))), y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
            const inv = 1 / area, iw = img.width, ih = img.height, data = img.data, tint = layer.tint;
            const u0 = Math.min(...uv.map(q => q[0])) * iw, u1 = Math.max(...uv.map(q => q[0])) * iw - 1e-3, v0 = Math.min(...uv.map(q => q[1])) * ih, v1 = Math.max(...uv.map(q => q[1])) * ih - 1e-3;
            for (let y = y0; y <= y1; y++) {
                const py = y + 0.5;
                for (let x = x0; x <= x1; x++) {
                    const px = x + 0.5, w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) * inv, w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) * inv, w2 = 1 - w0 - w1;
                    if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
                    const z = w0 * a[2] + w1 * b[2] + w2 * c[2], i = y * W + x;
                    if (z + lift <= depth[i] + (seeThrough ? 1e-4 : 0)) continue;
                    let u = (w0 * ta[0] + w1 * tb[0] + w2 * tc[0]) * iw, v = (w0 * ta[1] + w1 * tb[1] + w2 * tc[1]) * ih;
                    u = Math.floor(u < u0 ? u0 : u > u1 ? u1 : u); v = Math.floor(v < v0 ? v0 : v > v1 ? v1 : v);
                    u = ((u % iw) + iw) % iw; v = ((v % ih) + ih) % ih;
                    const s = (v * iw + u) * 4, al = data[s + 3];
                    if (seeThrough ? al < 8 || al >= 250 : al < (layer.soft || img.soft ? 250 : 100)) continue;
                    const o = i * 4, r = data[s] * light * (tint ? tint[0] : 1), g = data[s + 1] * light * (tint ? tint[1] : 1), bl = data[s + 2] * light * (tint ? tint[2] : 1);
                    if (seeThrough) { const k = al / 255, back = 1 - k; color[o] = r * k + color[o] * back; color[o + 1] = g * k + color[o + 1] * back; color[o + 2] = bl * k + color[o + 2] * back; color[o + 3] = k + color[o + 3] * back; } else { color[o] = r; color[o + 1] = g; color[o + 2] = bl; color[o + 3] = 1; depth[i] = z; }
                }
            }
            return true;
        }

        function reduce() {
            const data = new Uint8ClampedArray(width * height * 4), n = smooth * smooth;
            for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
                let r = 0, g = 0, b = 0, a = 0;
                for (let j = 0; j < smooth; j++) for (let i = 0; i < smooth; i++) { const o = ((y * smooth + j) * W + x * smooth + i) * 4; r += color[o]; g += color[o + 1]; b += color[o + 2]; a += color[o + 3]; }
                const o = (y * width + x) * 4;
                if (a > 0) { data[o] = r / a; data[o + 1] = g / a; data[o + 2] = b / a; data[o + 3] = (a / n) * 255; }
            }
            return { width, height, data };
        }
    }

    return { quads, fit, draw, camera, boxUv, FACES };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { Mesh };
else if (typeof self !== 'undefined') self.Mesh = Mesh;
