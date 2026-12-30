/**
 * PNG reading and writing without a canvas, so it also works in a worker and in Node.
 *
 *   await Png.decode(bytes)                 -> { width, height, data: RGBA } (null when it is not a PNG)
 *   await Png.encode({ width, height, data })  -> Uint8Array
 *   Png.look(image)                         -> { clear, soft, color: '#rrggbb' }   see-through pixels, half see-through pixels, average colour
 *   Png.softness(image, areas) / Png.cut(image, spare)   share of half see-through pixels / none of them left, for cut-out materials
 *   Png.frame(image, n) / Png.crop(image, x, y, w, h) / Png.size(bytes)
 */
const Png = (() => {
    'use strict';
    const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
    const crc = (bytes, from, to) => { let c = 0xffffffff; for (let i = from; i < to; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const isPng = b => !!b && b.length > 24 && SIGNATURE.every((v, i) => b[i] === v);
    const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

    async function pipe(bytes, stream) {
        const w = stream.writable.getWriter();
        w.write(bytes).catch(() => {});
        w.close().catch(() => {});
        const parts = [], r = stream.readable.getReader();
        let size = 0;
        for (;;) {
            let step;
            try { step = await r.read(); } catch (e) { if (parts.length) break; throw e; }
            if (step.done) break;
            parts.push(step.value);
            size += step.value.length;
        }
        const out = new Uint8Array(size);
        let at = 0;
        for (const p of parts) { out.set(p, at); at += p.length; }
        return out;
    }

    function size(bytes) { return isPng(bytes) ? { width: u32(bytes, 16), height: u32(bytes, 20) } : null; }

    async function decode(input) {
        const b = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
        if (!isPng(b)) return null;
        const width = u32(b, 16), height = u32(b, 20), depth = b[24], type = b[25], interlaced = b[28];
        if (!width || !height || width * height > 4096 * 4096) return null;
        let palette = null, trns = null;
        const idat = [];
        for (let o = 8; o + 8 <= b.length;) {
            const len = u32(b, o), name = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]), start = o + 8, end = Math.min(start + len, b.length);
            if (name === 'PLTE') palette = b.subarray(start, end);
            else if (name === 'tRNS') trns = b.subarray(start, end);
            else if (name === 'IDAT') idat.push(b.subarray(start, end));
            else if (name === 'IEND') break;
            o = start + len + 4;
        }
        const packed = new Uint8Array(idat.reduce((s, p) => s + p.length, 0));
        let at = 0;
        for (const p of idat) { packed.set(p, at); at += p.length; }
        const raw = await pipe(packed, new DecompressionStream('deflate'));
        const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
        if (!channels) return null;
        const data = new Uint8ClampedArray(width * height * 4), bpp = Math.max(1, (channels * depth) >> 3), max = (1 << Math.min(depth, 8)) - 1;
        let pos = 0;
        const pass = (w, h, put) => {
            if (!w || !h) return;
            const line = Math.ceil((w * channels * depth) / 8);
            let prev = new Uint8Array(line);
            for (let y = 0; y < h; y++) {
                const filter = raw[pos++], cur = new Uint8Array(line);
                for (let i = 0; i < line; i++) {
                    const x = raw[pos + i] || 0, a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
                    let v = x;
                    if (filter === 1) v = x + a;
                    else if (filter === 2) v = x + up;
                    else if (filter === 3) v = x + ((a + up) >> 1);
                    else if (filter === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? up : c); }
                    cur[i] = v;
                }
                pos += line;
                for (let x = 0; x < w; x++) {
                    const s = [];
                    for (let k = 0; k < channels; k++) {
                        const n = x * channels + k;
                        if (depth === 8) s.push(cur[n]);
                        else if (depth === 16) s.push(cur[n * 2]);
                        else { const bit = n * depth, v = (cur[bit >> 3] >> (8 - depth - (bit & 7))) & max; s.push(type === 3 ? v : Math.round((v * 255) / max)); }
                    }
                    let r, g, bl, al = 255;
                    if (type === 3) { const q = s[0] * 3; r = palette ? palette[q] : 0; g = palette ? palette[q + 1] : 0; bl = palette ? palette[q + 2] : 0; if (trns && s[0] < trns.length) al = trns[s[0]]; } else if (type === 0) { r = g = bl = s[0]; if (trns && trns.length >= 2 && (depth === 16 ? trns[0] === s[0] : Math.round((trns[1] * 255) / max) === s[0])) al = 0; } else if (type === 4) { r = g = bl = s[0]; al = s[1]; } else { [r, g, bl] = s; if (type === 6) al = s[3]; else if (trns && trns.length >= 6 && (depth === 16 ? trns[0] === r && trns[2] === g && trns[4] === bl : trns[1] === r && trns[3] === g && trns[5] === bl)) al = 0; }
                    const o = put(x, y) * 4;
                    data[o] = r; data[o + 1] = g; data[o + 2] = bl; data[o + 3] = al;
                }
                prev = cur;
            }
        };
        if (interlaced) {
            for (const [x0, y0, dx, dy] of [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]) pass(Math.ceil((width - x0) / dx), Math.ceil((height - y0) / dy), (x, y) => (y0 + y * dy) * width + x0 + x * dx);
        } else pass(width, height, (x, y) => y * width + x);
        return { width, height, data };
    }

    async function encode({ width, height, data }) {
        const raw = new Uint8Array((width * 4 + 1) * height);
        for (let y = 0; y < height; y++) raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
        const body = await pipe(raw, new CompressionStream('deflate'));
        const out = new Uint8Array(8 + 25 + 12 + body.length + 12), view = new DataView(out.buffer);
        out.set(SIGNATURE, 0);
        const chunk = (at, name, bytes) => { view.setUint32(at, bytes.length); for (let i = 0; i < 4; i++) out[at + 4 + i] = name.charCodeAt(i); out.set(bytes, at + 8); view.setUint32(at + 8 + bytes.length, crc(out, at + 4, at + 8 + bytes.length)); return at + 12 + bytes.length; };
        const head = new Uint8Array(13), h = new DataView(head.buffer);
        h.setUint32(0, width); h.setUint32(4, height); head[8] = 8; head[9] = 6;
        chunk(chunk(chunk(8, 'IHDR', head), 'IDAT', body), 'IEND', new Uint8Array(0));
        return out;
    }

    const crop = (img, x, y, w, h) => { const data = new Uint8ClampedArray(w * h * 4); for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) { const X = x + c, Y = y + r; if (X < 0 || Y < 0 || X >= img.width || Y >= img.height) continue; const a = (Y * img.width + X) * 4, b = (r * w + c) * 4; for (let k = 0; k < 4; k++) data[b + k] = img.data[a + k]; } return { width: w, height: h, data }; };
    /** One picture of a vertical film strip. */
    const frame = (img, n = 0, height = img.width) => (img.height > height ? crop(img, 0, Math.min(n, Math.floor(img.height / height) - 1) * height, img.width, height) : img);

    function look(img) {
        let clear = 0, soft = 0, n = 0, r = 0, g = 0, b = 0;
        for (let i = 0; i < img.data.length; i += 4) { const a = img.data[i + 3]; if (a < 8) { clear++; continue; } if (a < 248) soft++; r += img.data[i] * a; g += img.data[i + 1] * a; b += img.data[i + 2] * a; n += a; }
        const hex = v => Math.round(n ? v / n : 128).toString(16).padStart(2, '0'), all = img.width * img.height;
        return { clear: clear / all, soft: soft / all, color: '#' + hex(r) + hex(g) + hex(b) };
    }

    /** Java's cut-out drops pixels below 10 % opacity, Bedrock's entity_alphatest already those below about 50 %. */
    const CUT = 26, SOLID = 242;
    /** Share of half see-through pixels among the visible ones, in the whole picture or in some areas [x, y, w, h]. */
    function softness(img, areas = [[0, 0, img.width, img.height]]) {
        let soft = 0, seen = 0;
        for (const [x, y, w, h] of areas) for (let Y = Math.max(0, Math.floor(y)); Y < Math.min(img.height, Math.ceil(y + h)); Y++) for (let X = Math.max(0, Math.floor(x)); X < Math.min(img.width, Math.ceil(x + w)); X++) {
            const a = img.data[(Y * img.width + X) * 4 + 3];
            if (a < CUT) continue;
            seen++;
            if (a < SOLID) soft++;
        }
        return seen ? soft / seen : 0;
    }
    /** The same picture for a cut-out material: every pixel clear or solid, with Java's limit. Areas in "spare" keep their half see-through pixels. */
    function cut(img, spare = []) {
        let data = null;
        for (let i = 3; i < img.data.length; i += 4) {
            const a = img.data[i];
            if (a === 0 || a === 255) continue;
            const x = ((i - 3) / 4) % img.width, y = Math.floor((i - 3) / 4 / img.width);
            if (a >= CUT && spare.some(q => x >= Math.floor(q[0]) && y >= Math.floor(q[1]) && x < Math.ceil(q[0] + q[2]) && y < Math.ceil(q[1] + q[3]))) continue;
            if (!data) data = new Uint8ClampedArray(img.data);
            data[i] = a < CUT ? 0 : 255;
        }
        return data ? { width: img.width, height: img.height, data } : img;
    }

    /** The two most telling colours of a skin: used for spawn eggs that have none of their own. */
    function pair(img) {
        const bins = new Map();
        for (let i = 0; i < img.data.length; i += 4) {
            if (img.data[i + 3] < 128) continue;
            const key = (img.data[i] >> 5) * 64 + (img.data[i + 1] >> 5) * 8 + (img.data[i + 2] >> 5), q = bins.get(key) || [0, 0, 0, 0];
            q[0]++; q[1] += img.data[i]; q[2] += img.data[i + 1]; q[3] += img.data[i + 2];
            bins.set(key, q);
        }
        const list = [...bins.values()].sort((a, b) => b[0] - a[0]).map(q => ({ n: q[0], c: [q[1] / q[0], q[2] / q[0], q[3] / q[0]] }));
        if (!list.length) return ['#8a8a8a', '#4a4a4a'];
        const first = list[0], far = c => Math.hypot(c[0] - first.c[0], c[1] - first.c[1], c[2] - first.c[2]);
        const second = list.slice(1).filter(q => q.n > first.n * 0.04 && far(q.c) > 60).sort((a, b) => b.n * Math.min(200, far(b.c)) - a.n * Math.min(200, far(a.c)))[0];
        const hex = c => '#' + c.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
        return [hex(first.c), second ? hex(second.c) : hex(first.c.map(v => (v > 110 ? v * 0.55 : v * 1.7 + 25)))];
    }

    return { decode, encode, size, isPng, crop, frame, look, softness, cut, pair };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { Png };
else if (typeof self !== 'undefined') self.Png = Png;
