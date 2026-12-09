/**
 * Small canvas-2D renderer for Bedrock geometry (the converter's output format).
 *
 * - Full bone hierarchy: a child bone inherits every parent rotation, like Bedrock and Java do.
 * - Bedrock rotation convention: angles in degrees, applied X then Y then Z around the bone pivot,
 *   with X and Z turning the opposite way of a right-handed rotation (that is why Java angles copy 1:1).
 * - Box UV and per-face UV, cube inflate, cube rotation and mirror.
 * - Back-face culling + depth sort, so overlapping cubes draw correctly in most models.
 *
 * Used by the 3D preview window (new Viewport3D(canvasId)) and for card thumbnails (Viewport3D.thumbnail()).
 */
class Viewport3D {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        if (!this.canvas) return;
        this.ctx = this.canvas.getContext('2d');

        this.model = null;
        this.animation = null;
        this.textureImg = null;
        this.useTexture = true;
        this.rotX = 0.42;
        this.rotY = Math.PI - 0.62;
        this.panX = 0;
        this.panY = 0;
        this.zoom = 14;
        this.center = [0, 12, 0];
        this.animate = true;
        this.animTime = 0;

        this.dragging = false;
        this.lastX = 0;
        this.lastY = 0;
        this.panMode = false;

        this.bindEvents();
        this.startLoop();
    }

    // ------------------------------------------------------------------ interaction
    bindEvents() {
        window.addEventListener('resize', () => this.resize());
        this.resize();
        const c = this.canvas;
        const down = (x, y, pan) => { this.dragging = true; this.lastX = x; this.lastY = y; this.panMode = pan; };
        const move = (x, y) => {
            if (!this.dragging) return;
            const dx = x - this.lastX, dy = y - this.lastY;
            this.lastX = x; this.lastY = y;
            if (this.panMode) { this.panX += dx; this.panY += dy; }
            else {
                this.rotY += dx * 0.01;
                this.rotX = Math.max(-1.5, Math.min(1.5, this.rotX + dy * 0.01));
            }
        };
        c.addEventListener('mousedown', e => { down(e.clientX, e.clientY, e.button !== 0 || e.shiftKey); e.preventDefault(); });
        window.addEventListener('mousemove', e => move(e.clientX, e.clientY));
        window.addEventListener('mouseup', () => { this.dragging = false; });
        c.addEventListener('touchstart', e => { const t = e.touches[0]; if (t) down(t.clientX, t.clientY, e.touches.length > 1); }, { passive: true });
        c.addEventListener('touchmove', e => { const t = e.touches[0]; if (t) { move(t.clientX, t.clientY); e.preventDefault(); } }, { passive: false });
        c.addEventListener('touchend', () => { this.dragging = false; });
        c.addEventListener('wheel', e => {
            e.preventDefault();
            this.zoom = Math.max(1, Math.min(120, this.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
        }, { passive: false });
        c.addEventListener('contextmenu', e => e.preventDefault());
    }

    resize() {
        const rect = this.canvas.parentElement ? this.canvas.parentElement.getBoundingClientRect() : { width: 500, height: 400 };
        this.canvas.width = Math.max(300, Math.round(rect.width || 500));
        this.canvas.height = Math.max(250, Math.round(rect.height || 400));
    }

    setModel(geo, textureUrlOrImg = null, animation = null) {
        this.model = geo;
        this.animation = animation;
        this.panX = 0;
        this.panY = 0;
        this.animTime = 0;
        this.textureImg = null;
        const b = geo ? Viewport3D.bounds(geo) : null;
        this.center = b ? b.center : [0, 12, 0];
        this.zoom = b ? Viewport3D.fitScale(b, this.canvas.width, this.canvas.height, 0.8) : 14;
        if (textureUrlOrImg) {
            Viewport3D.loadImage(textureUrlOrImg).then(img => { if (this.model === geo) this.textureImg = img; }).catch(() => {});
        }
    }

    toggleTexture() {
        this.useTexture = !this.useTexture;
        return this.useTexture;
    }

    startLoop() {
        const tick = () => {
            if (this.animate) this.animTime += 1 / 60;
            if (this.canvas.offsetParent !== null) this.render();
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }

    render() {
        const { canvas, ctx } = this;
        const w = canvas.width, h = canvas.height;
        ctx.clearRect(0, 0, w, h);
        const view = Viewport3D.makeView(this.rotX, this.rotY, this.zoom, w / 2 + this.panX, h / 2 + this.panY, this.center);

        // floor grid at y = 0
        ctx.strokeStyle = 'rgba(100,116,139,.18)';
        ctx.lineWidth = 1;
        const g = 24;
        for (let i = -g; i <= g; i += 4) {
            const a = view(i, 0, -g), b = view(i, 0, g), c = view(-g, 0, i), d = view(g, 0, i);
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.stroke();
        }
        if (!this.model) return;

        const pose = this.animate ? Viewport3D.makePose(this.model, this.animation, this.animTime) : null;
        const img = this.useTexture ? this.textureImg : null;
        Viewport3D.drawModel(ctx, this.model, img, view, pose);
    }

    // ------------------------------------------------------------------ math
    /** 3x4 affine matrices stored as [m00,m01,m02,tx, m10,m11,m12,ty, m20,m21,m22,tz] */
    static mul(a, b) {
        return [
            a[0] * b[0] + a[1] * b[4] + a[2] * b[8], a[0] * b[1] + a[1] * b[5] + a[2] * b[9], a[0] * b[2] + a[1] * b[6] + a[2] * b[10], a[0] * b[3] + a[1] * b[7] + a[2] * b[11] + a[3],
            a[4] * b[0] + a[5] * b[4] + a[6] * b[8], a[4] * b[1] + a[5] * b[5] + a[6] * b[9], a[4] * b[2] + a[5] * b[6] + a[6] * b[10], a[4] * b[3] + a[5] * b[7] + a[6] * b[11] + a[7],
            a[8] * b[0] + a[9] * b[4] + a[10] * b[8], a[8] * b[1] + a[9] * b[5] + a[10] * b[9], a[8] * b[2] + a[9] * b[6] + a[10] * b[10], a[8] * b[3] + a[9] * b[7] + a[10] * b[11] + a[11]
        ];
    }

    static apply(m, x, y, z) {
        return [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];
    }

    static applyDir(m, x, y, z) {
        return [m[0] * x + m[1] * y + m[2] * z, m[4] * x + m[5] * y + m[6] * z, m[8] * x + m[9] * y + m[10] * z];
    }

    /** Rotation about a pivot, Bedrock convention, degrees. */
    static rotAbout(pivot, rot) {
        const [px, py, pz] = pivot || [0, 0, 0];
        const d = Math.PI / 180;
        // X and Z are mirrored relative to right-handed rotation, Y is not
        const ax = -(rot[0] || 0) * d, ay = (rot[1] || 0) * d, az = -(rot[2] || 0) * d;
        const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
        // R = Rz * Ry * Rx
        const r00 = cz * cy, r01 = cz * sy * sx - sz * cx, r02 = cz * sy * cx + sz * sx;
        const r10 = sz * cy, r11 = sz * sy * sx + cz * cx, r12 = sz * sy * cx - cz * sx;
        const r20 = -sy, r21 = cy * sx, r22 = cy * cx;
        // T(p) * R * T(-p)
        return [
            r00, r01, r02, px - (r00 * px + r01 * py + r02 * pz),
            r10, r11, r12, py - (r10 * px + r11 * py + r12 * pz),
            r20, r21, r22, pz - (r20 * px + r21 * py + r22 * pz)
        ];
    }

    static get IDENTITY() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]; }

    /** World matrix per bone (parents first). pose(bone) may return extra rotation in degrees. */
    static boneMatrices(geo, pose) {
        const bones = geo.bones || [];
        const byName = new Map(bones.map(b => [b.name, b]));
        const out = new Map();
        const visit = (b, depth) => {
            if (out.has(b.name)) return out.get(b.name);
            let parent = Viewport3D.IDENTITY;
            const pb = b.parent && b.parent !== b.name ? byName.get(b.parent) : null;
            if (pb && depth < 64) parent = visit(pb, depth + 1);
            let rot = b.rotation || [0, 0, 0];
            const extra = pose ? pose(b) : null;
            if (extra) rot = [(rot[0] || 0) + extra[0], (rot[1] || 0) + extra[1], (rot[2] || 0) + extra[2]];
            const m = (rot[0] || rot[1] || rot[2]) ? Viewport3D.mul(parent, Viewport3D.rotAbout(b.pivot, rot)) : parent;
            out.set(b.name, m);
            return m;
        };
        for (const b of bones) visit(b, 0);
        return out;
    }

    /** Bounding box of the model at rest (with bone rotations). */
    static bounds(geo) {
        const mats = Viewport3D.boneMatrices(geo, null);
        let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (const b of geo.bones || []) {
            const m = mats.get(b.name);
            for (const c of b.cubes || []) {
                if (!Array.isArray(c.origin) || !Array.isArray(c.size)) continue;
                const [ox, oy, oz] = c.origin, [sx, sy, sz] = c.size;
                for (const x of [ox, ox + sx]) for (const y of [oy, oy + sy]) for (const z of [oz, oz + sz]) {
                    const p = Viewport3D.apply(m, x, y, z);
                    for (let i = 0; i < 3; i++) { if (p[i] < min[i]) min[i] = p[i]; if (p[i] > max[i]) max[i] = p[i]; }
                }
            }
        }
        if (!isFinite(min[0])) return null;
        return { min, max, center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
    }

    /** Pixels per model unit so the box fits w x h with some margin. */
    static fitScale(b, w, h, fill = 0.8) {
        // diagonal is the widest any view direction can get
        const diag = Math.hypot(b.size[0], b.size[1], b.size[2]) || 16;
        return Math.max(0.5, Math.min(120, (Math.min(w, h) * fill) / diag * 1.35));
    }

    /** Returns project(x,y,z) -> {x,y,z}; larger z = nearer the camera. Display mirrors X like the game. */
    static makeView(rotX, rotY, scale, cx, cy, center) {
        const cY = Math.cos(rotY), sY = Math.sin(rotY), cX = Math.cos(rotX), sX = Math.sin(rotX);
        const [mx, my, mz] = center || [0, 0, 0];
        const fn = (x, y, z) => {
            const rx = -(x - mx), ry = y - my, rz = z - mz;
            const x1 = rx * cY + rz * sY;
            const z1 = -rx * sY + rz * cY;
            const y2 = ry * cX - z1 * sX;
            const z2 = ry * sX + z1 * cX;
            return { x: cx + x1 * scale, y: cy - y2 * scale, z: z2 };
        };
        fn.dir = (x, y, z) => {
            const rx = -x;
            const z1 = -rx * sY + z * cY;
            return y * sX + z1 * cX;
        };
        return fn;
    }

    // ------------------------------------------------------------------ faces
    /**
     * Box-UV rectangles [u0, v0, u1, v1] per face (Java/Bedrock layout). Corners map
     * (u0,v0) -> corner a, (u1,v0) -> b, (u1,v1) -> c, (u0,v1) -> d of the face's corner list below.
     */
    static boxUv(u, v, sx, sy, sz, mirror) {
        const r = {
            up: [u + sz, v, u + sz + sx, v + sz],
            down: [u + sz + sx, v + sz, u + sz + 2 * sx, v],
            north: [u + sz, v + sz, u + sz + sx, v + sz + sy],
            south: [u + 2 * sz + sx, v + sz, u + 2 * sz + 2 * sx, v + sz + sy],
            east: [u, v + sz, u + sz, v + sz + sy],
            west: [u + sz + sx, v + sz, u + 2 * sz + sx, v + sz + sy]
        };
        if (mirror) {
            const t = r.east; r.east = r.west; r.west = t;
            for (const k in r) { const q = r[k]; r[k] = [q[2], q[1], q[0], q[3]]; }
        }
        return r;
    }

    /**
     * Face corners in cube-local corner indices, ordered top-left, top-right, bottom-right, bottom-left of the
     * texture rectangle. Bedrock file space: -Z is the front (north), -X is the mob's right side ("east",
     * the first box-UV column, like a player skin).
     */
    static get FACES() {
        // corner i: x = i&1, y = (i>>1)&1, z = (i>>2)&1  (0 = min, 1 = max)
        return {
            north: { c: [2, 3, 1, 0], n: [0, 0, -1], light: 0.86 },
            south: { c: [7, 6, 4, 5], n: [0, 0, 1], light: 0.86 },
            east: { c: [6, 2, 0, 4], n: [-1, 0, 0], light: 0.74 },
            west: { c: [3, 7, 5, 1], n: [1, 0, 0], light: 0.74 },
            up: { c: [6, 7, 3, 2], n: [0, 1, 0], light: 1 },
            down: { c: [0, 1, 5, 4], n: [0, -1, 0], light: 0.58 }
        };
    }

    static collectFaces(geo, view, pose, texScaleX, texScaleY) {
        const faces = [];
        const mats = Viewport3D.boneMatrices(geo, pose);
        const FACES = Viewport3D.FACES;
        const palette = ['#60a5fa', '#34d399', '#fbbf24', '#a78bfa', '#f472b6', '#22d3ee', '#818cf8'];
        (geo.bones || []).forEach((bone, bi) => {
            let m = mats.get(bone.name) || Viewport3D.IDENTITY;
            const color = palette[bi % palette.length];
            for (const c of bone.cubes || []) {
                if (!Array.isArray(c.origin) || !Array.isArray(c.size)) continue;
                let cm = m;
                if (Array.isArray(c.rotation) && (c.rotation[0] || c.rotation[1] || c.rotation[2])) {
                    cm = Viewport3D.mul(m, Viewport3D.rotAbout(c.pivot || bone.pivot, c.rotation));
                }
                const inf = c.inflate || 0;
                const [ox, oy, oz] = c.origin, [sx, sy, sz] = c.size;
                const lo = [ox - inf, oy - inf, oz - inf], hi = [ox + sx + inf, oy + sy + inf, oz + sz + inf];
                const corners = [];
                for (let i = 0; i < 8; i++) {
                    const p = Viewport3D.apply(cm, i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]);
                    corners.push(view(p[0], p[1], p[2]));
                }
                const perFace = c.uv && !Array.isArray(c.uv) && typeof c.uv === 'object';
                const box = perFace ? null : Viewport3D.boxUv(Array.isArray(c.uv) ? c.uv[0] || 0 : 0, Array.isArray(c.uv) ? c.uv[1] || 0 : 0, Math.floor(sx), Math.floor(sy), Math.floor(sz), !!c.mirror);
                for (const name in FACES) {
                    const f = FACES[name];
                    const nd = Viewport3D.applyDir(cm, f.n[0], f.n[1], f.n[2]);
                    // flat cubes (size 0 on an axis) are seen from both sides
                    const flat = (name === 'north' || name === 'south') ? sz === 0 : (name === 'east' || name === 'west') ? sx === 0 : sy === 0;
                    if (!flat && view.dir(nd[0], nd[1], nd[2]) <= 0) continue;
                    let rect = null;
                    if (perFace) {
                        const fd = c.uv[name];
                        if (!fd || !Array.isArray(fd.uv)) continue;
                        const size = Array.isArray(fd.uv_size) ? fd.uv_size : [0, 0];
                        rect = [fd.uv[0], fd.uv[1], fd.uv[0] + size[0], fd.uv[1] + size[1]];
                    } else rect = box[name];
                    const pts = f.c.map(i => corners[i]);
                    const [u0, v0, u1, v1] = rect;
                    faces.push({
                        pts,
                        uvs: [{ u: u0 * texScaleX, v: v0 * texScaleY }, { u: u1 * texScaleX, v: v0 * texScaleY }, { u: u1 * texScaleX, v: v1 * texScaleY }, { u: u0 * texScaleX, v: v1 * texScaleY }],
                        depth: (pts[0].z + pts[1].z + pts[2].z + pts[3].z) / 4,
                        color,
                        brightness: f.light
                    });
                }
            }
        });
        faces.sort((a, b) => a.depth - b.depth);
        return faces;
    }

    /**
     * Draws the model with a per-pixel depth buffer (software rasterizer), so overlapping cubes such as a
     * mane around a face always hide each other correctly. Nearest-texel sampling like the game, alpha-tested
     * transparency. ss > 1 renders larger and scales down for smooth edges.
     */
    static drawModel(ctx, geo, img, view, pose, ss = 1) {
        const tw = geo.texture_width || (geo.description && geo.description.texture_width) || 64;
        const th = geo.texture_height || (geo.description && geo.description.texture_height) || 64;
        const tex = img ? Viewport3D.textureData(img) : null;
        const faces = Viewport3D.collectFaces(geo, view, pose, tex ? tex.w / tw : 1, tex ? tex.h / th : 1);
        const W = Math.max(1, Math.round(ctx.canvas.width * ss)), H = Math.max(1, Math.round(ctx.canvas.height * ss));
        const buf = Viewport3D._buffers(W, H);
        const px = buf.px, zb = buf.zb;
        px.fill(0);
        zb.fill(-Infinity);
        for (const f of faces) {
            const p = f.pts.map(q => ({ x: q.x * ss, y: q.y * ss, z: q.z }));
            const t = f.uvs;
            let color = 0;
            if (!tex) {
                const c = parseInt(f.color.slice(1), 16);
                color = [(c >> 16) & 255, (c >> 8) & 255, c & 255];
            }
            // texel bounds of this face, so sampling never bleeds into a neighbour on the sheet
            const us = t.map(q => q.u), vs = t.map(q => q.v);
            const rect = [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)];
            Viewport3D._raster(px, zb, W, H, p[0], p[1], p[2], t[0], t[1], t[2], tex, rect, f.brightness, color);
            Viewport3D._raster(px, zb, W, H, p[0], p[2], p[3], t[0], t[2], t[3], tex, rect, f.brightness, color);
        }
        buf.ctx.putImageData(buf.image, 0, 0);
        ctx.save();
        ctx.imageSmoothingEnabled = ss > 1;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(buf.canvas, 0, 0, W, H, 0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.restore();
    }

    static _buffers(W, H) {
        let b = Viewport3D._buf;
        if (!b || b.W !== W || b.H !== H) {
            const canvas = document.createElement('canvas');
            canvas.width = W; canvas.height = H;
            const c = canvas.getContext('2d');
            const image = c.createImageData(W, H);
            b = Viewport3D._buf = { W, H, canvas, ctx: c, image, px: new Uint32Array(image.data.buffer), zb: new Float32Array(W * H) };
        }
        return b;
    }

    /** RGBA pixels of a texture (cached per image). */
    static textureData(img) {
        const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        if (!w || !h) return null;
        Viewport3D._tex = Viewport3D._tex || new WeakMap();
        let t = Viewport3D._tex.get(img);
        if (!t || t.w !== w || t.h !== h) {
            const c = document.createElement('canvas');
            c.width = w; c.height = h;
            const cx = c.getContext('2d');
            cx.drawImage(img, 0, 0);
            t = { w, h, data: new Uint32Array(cx.getImageData(0, 0, w, h).data.buffer) };
            Viewport3D._tex.set(img, t);
        }
        return t;
    }

    static _raster(px, zb, W, H, a, b, c, ta, tb, tc, tex, rect, light, color) {
        const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        if (Math.abs(area) < 1e-6) return;
        const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))), maxX = Math.min(W - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
        const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))), maxY = Math.min(H - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
        if (minX > maxX || minY > maxY) return;
        const inv = 1 / area, eps = -1e-4;
        const L = Math.round((1 - (1 - light) * 0.75) * 256);
        const u0 = rect[0], v0 = rect[1], u1 = rect[2] - 1e-3, v1 = rect[3] - 1e-3;
        let solid = 0;
        if (!tex) solid = (255 << 24) | (((color[2] * L) >> 8) << 16) | (((color[1] * L) >> 8) << 8) | ((color[0] * L) >> 8);
        for (let y = minY; y <= maxY; y++) {
            const py = y + 0.5;
            for (let x = minX; x <= maxX; x++) {
                const pxx = x + 0.5;
                const w0 = ((b.x - pxx) * (c.y - py) - (b.y - py) * (c.x - pxx)) * inv;
                const w1 = ((c.x - pxx) * (a.y - py) - (c.y - py) * (a.x - pxx)) * inv;
                const w2 = 1 - w0 - w1;
                if (w0 < eps || w1 < eps || w2 < eps) continue;
                const z = w0 * a.z + w1 * b.z + w2 * c.z;
                const i = y * W + x;
                if (z <= zb[i]) continue;
                let out = solid;
                if (tex) {
                    let u = w0 * ta.u + w1 * tb.u + w2 * tc.u, v = w0 * ta.v + w1 * tb.v + w2 * tc.v;
                    u = u < u0 ? u0 : u > u1 ? u1 : u;
                    v = v < v0 ? v0 : v > v1 ? v1 : v;
                    const tx = Math.floor(u), ty = Math.floor(v);
                    if (tx < 0 || ty < 0 || tx >= tex.w || ty >= tex.h) continue;
                    const s = tex.data[ty * tex.w + tx];
                    if ((s >>> 24) < 128) continue; // transparent texel: see through
                    out = (255 << 24) | ((((s >> 16) & 255) * L >> 8) << 16) | ((((s >> 8) & 255) * L >> 8) << 8) | (((s & 255) * L) >> 8);
                }
                zb[i] = z;
                px[i] = out;
            }
        }
    }

    /** Textured quad as two affine triangles, with a small overlap to hide seams. */
    static drawTexturedTriangle(ctx, img, p0, p1, p2, t0, t1, t2) {
        const denom = t0.u * (t1.v - t2.v) - t0.v * (t1.u - t2.u) + (t1.u * t2.v - t2.u * t1.v);
        if (Math.abs(denom) < 1e-9) return;
        // grow the clip triangle by ~0.5px around its centroid
        const gx = (p0.x + p1.x + p2.x) / 3, gy = (p0.y + p1.y + p2.y) / 3;
        const grow = p => {
            const dx = p.x - gx, dy = p.y - gy, l = Math.hypot(dx, dy) || 1;
            return { x: p.x + dx / l * 0.6, y: p.y + dy / l * 0.6 };
        };
        const q0 = grow(p0), q1 = grow(p1), q2 = grow(p2);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(q0.x, q0.y); ctx.lineTo(q1.x, q1.y); ctx.lineTo(q2.x, q2.y);
        ctx.closePath();
        ctx.clip();
        const { x: x0, y: y0 } = p0, { x: x1, y: y1 } = p1, { x: x2, y: y2 } = p2;
        const { u: u0, v: v0 } = t0, { u: u1, v: v1 } = t1, { u: u2, v: v2 } = t2;
        const a = (x0 * (v1 - v2) - v0 * (x1 - x2) + (x1 * v2 - x2 * v1)) / denom;
        const b = (y0 * (v1 - v2) - v0 * (y1 - y2) + (y1 * v2 - y2 * v1)) / denom;
        const c = (u0 * (x1 - x2) - x0 * (u1 - u2) + (u1 * x2 - u2 * x1)) / denom;
        const d = (u0 * (y1 - y2) - y0 * (u1 - u2) + (u1 * y2 - u2 * y1)) / denom;
        const e = (u0 * (v1 * x2 - v2 * x1) - v0 * (u1 * x2 - u2 * x1) + x0 * (u1 * v2 - u2 * v1)) / denom;
        const f = (u0 * (v1 * y2 - v2 * y1) - v0 * (u1 * y2 - u2 * y1) + y0 * (u1 * v2 - u2 * v1)) / denom;
        ctx.transform(a, b, c, d, e, f);
        ctx.drawImage(img, 0, 0);
        ctx.restore();
    }

    static drawQuad(ctx, img, q) {
        const { pts, uvs, color, brightness } = q;
        const path = () => {
            ctx.beginPath();
            ctx.moveTo(pts[0].x, pts[0].y);
            for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
            ctx.closePath();
        };
        if (img) {
            this.drawTexturedTriangle(ctx, img, pts[0], pts[1], pts[2], uvs[0], uvs[1], uvs[2]);
            this.drawTexturedTriangle(ctx, img, pts[0], pts[2], pts[3], uvs[0], uvs[2], uvs[3]);
            if (brightness < 0.99) { path(); ctx.fillStyle = `rgba(0,0,0,${((1 - brightness) * 0.75).toFixed(3)})`; ctx.fill(); }
        } else {
            path();
            ctx.fillStyle = color;
            ctx.fill();
            if (brightness < 0.99) { ctx.fillStyle = `rgba(0,0,0,${((1 - brightness) * 0.7).toFixed(3)})`; ctx.fill(); }
            ctx.strokeStyle = 'rgba(15,23,42,.25)';
            ctx.lineWidth = 0.75;
            ctx.stroke();
        }
    }

    // ------------------------------------------------------------------ animation
    /**
     * Pose function for the preview: plays the first converted animation (walk/idle) when there is one,
     * otherwise a gentle procedural walk (legs swing, head looks around, tail sways).
     */
    static makePose(geo, animation, t) {
        const anims = animation && animation.animations ? Object.entries(animation.animations) : [];
        const pick = anims.find(([k]) => /walk|move/.test(k)) || anims.find(([k]) => /idle/.test(k)) || anims[0];
        if (pick && pick[1] && pick[1].bones) {
            const a = pick[1];
            const len = a.animation_length || 1;
            const time = a.loop === false ? Math.min(t, len) : t % len;
            return bone => {
                const ch = a.bones[bone.name] || a.bones[bone.name.toLowerCase()];
                if (!ch || !ch.rotation) return null;
                return Viewport3D.sampleChannel(ch.rotation, time, t);
            };
        }
        const bones = geo.bones || [];
        const byName = new Map(bones.map(b => [b.name, b]));
        const isLeg = n => /leg|thigh|foot|paw|hoof|shin|calf|(^|_)(fl|fr|bl|br|hl|hr)(_|$)/i.test(n);
        const isArm = n => /arm(?!or)|hand|shoulder/i.test(n);
        // only the top bone of each limb chain swings
        const limbs = bones.filter(b => (isLeg(b.name) || isArm(b.name)) && !(b.parent && byName.has(b.parent) && (isLeg(b.parent) || isArm(b.parent))));
        const head = bones.find(b => /^head$/i.test(b.name)) || bones.find(b => /head/i.test(b.name) && !/band|dress|piece/i.test(b.name));
        const tail = bones.find(b => /tail/i.test(b.name) && !(b.parent && /tail/i.test(b.parent)));
        if (!limbs.length && !head && !tail) return null;
        const cx = limbs.reduce((s, b) => s + (b.pivot ? b.pivot[0] : 0), 0) / (limbs.length || 1);
        const cz = limbs.reduce((s, b) => s + (b.pivot ? b.pivot[2] : 0), 0) / (limbs.length || 1);
        const phase = new Map(limbs.map(b => {
            const left = (b.pivot ? b.pivot[0] : 0) > cx || /left|(^|_)l(_|$)/i.test(b.name);
            const front = (b.pivot ? b.pivot[2] : 0) < cz || /front|fore/i.test(b.name);
            return [b.name, (left === front) ? 1 : -1];
        }));
        const s = Math.sin(t * 6);
        return bone => {
            if (phase.has(bone.name)) return [s * 28 * phase.get(bone.name), 0, 0];
            if (head && bone.name === head.name) return [Math.sin(t * 1.3) * 5, Math.sin(t * 0.8) * 14, 0];
            if (tail && bone.name === tail.name) return [0, Math.sin(t * 4) * 16, 0];
            return null;
        };
    }

    static sampleChannel(ch, time) {
        const num = v => {
            if (typeof v === 'number') return v;
            const n = parseFloat(v);
            return isFinite(n) ? n : 0;
        };
        const vec = v => {
            if (Array.isArray(v)) return [num(v[0]), num(v[1]), num(v[2])];
            if (v && typeof v === 'object') return vec(v.post || v.pre || v.vector || [0, 0, 0]);
            return [num(v), num(v), num(v)];
        };
        if (Array.isArray(ch) || typeof ch !== 'object') return vec(ch);
        const keys = Object.keys(ch).map(parseFloat).filter(isFinite).sort((a, b) => a - b);
        if (!keys.length) return vec(ch);
        const at = k => vec(ch[String(k)] !== undefined ? ch[String(k)] : ch[k.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')]);
        if (time <= keys[0]) return at(keys[0]);
        for (let i = 1; i < keys.length; i++) {
            if (time <= keys[i]) {
                const a = at(keys[i - 1]), b = at(keys[i]);
                const f = (time - keys[i - 1]) / ((keys[i] - keys[i - 1]) || 1);
                return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
            }
        }
        return at(keys[keys.length - 1]);
    }

    // ------------------------------------------------------------------ thumbnails
    static loadImage(src) {
        if (!src) return Promise.reject(new Error('no image'));
        if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) {
            return src.complete ? Promise.resolve(src) : new Promise((res, rej) => { src.onload = () => res(src); src.onerror = rej; });
        }
        if (typeof HTMLCanvasElement !== 'undefined' && src instanceof HTMLCanvasElement) return Promise.resolve(src);
        Viewport3D._imgCache = Viewport3D._imgCache || new Map();
        if (!Viewport3D._imgCache.has(src)) {
            Viewport3D._imgCache.set(src, new Promise((res, rej) => {
                const img = new Image();
                img.onload = () => res(img);
                img.onerror = rej;
                img.src = src;
            }));
        }
        return Viewport3D._imgCache.get(src);
    }

    /** Draws the model to a new canvas and returns a PNG data URL (sync; the image must be loaded). */
    static renderThumbnail(geo, img, width = 160, height = 160) {
        if (!geo || !Array.isArray(geo.bones)) return null;
        try {
            const scale = (typeof devicePixelRatio === 'number' ? Math.min(2, devicePixelRatio) : 1);
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(width * scale);
            canvas.height = Math.round(height * scale);
            const ctx = canvas.getContext('2d');
            const b = Viewport3D.bounds(geo);
            if (!b) return null;
            const rotX = 0.38, rotY = Math.PI - 0.62;
            const s = Viewport3D.fitScale(b, canvas.width, canvas.height, 0.78);
            const view = Viewport3D.makeView(rotX, rotY, s, canvas.width / 2, canvas.height / 2, b.center);
            Viewport3D.drawModel(ctx, geo, img && (img.naturalWidth || img.width) ? img : null, view, null, 2);
            return canvas.toDataURL('image/png');
        } catch (e) {
            console.warn('thumbnail failed', e);
            return null;
        }
    }

    /** Loads the texture, then renders a thumbnail. Resolves to a data URL or null. */
    static async thumbnail(geo, textureSrc, width = 160, height = 160) {
        let img = null;
        if (textureSrc) { try { img = await Viewport3D.loadImage(textureSrc); } catch (e) { img = null; } }
        return Viewport3D.renderThumbnail(geo, img, width, height);
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = Viewport3D;
}
