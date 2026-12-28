/**
 * The 3D preview: shows an Actor (js/actor.js) with WebGL and lets people turn, move and zoom it.
 *
 *   const v = new Viewer(canvas)
 *   v.show(actor, { keep: true })      keep = leave the camera where it is
 *   v.ground / v.hitbox / v.skeleton / v.spin / v.follow / v.paused / v.background = 'light' | 'dark' | 'sky'
 *   await v.photo(1024)                PNG blob with a clear background
 *   await v.film(4)                    a short video of one full turn, or null when the browser can't record
 *
 * Without WebGL the same scene is drawn by js/mesh.js, only slower.
 */

/* global BoneMath, Mesh */
const Viewer = (() => {
    'use strict';
    const VERTEX = `attribute vec3 p; attribute vec2 t; attribute float l; uniform vec4 cam; uniform vec4 lens; uniform vec3 mid; varying vec2 uv; varying float light;
void main() {
  vec3 a = vec3(-(p.x - mid.x), p.y - mid.y, p.z - mid.z);
  float x = a.x * cam.y + a.z * cam.w, z = a.z * cam.y - a.x * cam.w;
  float y = a.y * cam.x - z * cam.z, d = a.y * cam.z + z * cam.x, w = lens.z - d;
  gl_Position = vec4(x * lens.x, y * lens.y, w - 2.0 * lens.w, w);
  uv = t; light = l;
}`;
    const FRAGMENT = `precision mediump float; uniform sampler2D img; uniform vec4 tint; uniform vec2 cut; uniform float plain; varying vec2 uv; varying float light;
void main() {
  if (plain > 0.5) { gl_FragColor = vec4(tint.rgb * tint.a, tint.a); return; }
  vec4 c = texture2D(img, uv);
  if (c.a < cut.x || c.a > cut.y) discard;
  float a = cut.x > 0.3 ? 1.0 : c.a;
  gl_FragColor = vec4(c.rgb * light * tint.rgb * a, a);
}`;
    const COLORS = { light: [0.957, 0.949, 0.925], dark: [0.09, 0.1, 0.12], sky: [0.56, 0.75, 0.96] };

    class Viewer {
        constructor(canvas) {
            this.canvas = canvas;
            Object.assign(this, { actor: null, turn: [0.3, Math.PI + 0.62], pan: [0, 0], zoom: 1, center: [0, 8, 0], radius: 16, ground: true, hitbox: false, skeleton: false, spin: false, follow: true, paused: false, background: 'light', running: false, pointer: [0, 0] });
            this.gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
            if (this.gl) this.setup(); else this.flat = canvas.getContext('2d');
            canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
            canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.setup(); });
            this.controls();
            this.watch = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.resize()) : null;
            if (this.watch) this.watch.observe(canvas.parentElement || canvas);
        }

        setup() {
            const { gl } = this, make = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return s; };
            const p = gl.createProgram();
            gl.attachShader(p, make(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(p); gl.useProgram(p);
            this.at = {};
            for (const n of ['p', 't', 'l']) { this.at[n] = gl.getAttribLocation(p, n); gl.enableVertexAttribArray(this.at[n]); }
            this.u = {};
            for (const n of ['cam', 'lens', 'mid', 'img', 'tint', 'cut', 'plain']) this.u[n] = gl.getUniformLocation(p, n);
            gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
            gl.vertexAttribPointer(this.at.p, 3, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(this.at.t, 2, gl.FLOAT, false, 24, 12); gl.vertexAttribPointer(this.at.l, 1, gl.FLOAT, false, 24, 20);
            gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            this.pictures = new Map(); this.twins = new WeakMap();
        }

        // ------------------------------------------------ camera
        controls() {
            const c = this.canvas, fingers = new Map();
            let gap = 0;
            c.addEventListener('contextmenu', e => e.preventDefault());
            c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); this.spin = false; gap = 0; this.touched = true; });
            const end = e => { fingers.delete(e.pointerId); gap = 0; };
            c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
            c.addEventListener('pointermove', e => {
                const r = c.getBoundingClientRect();
                this.pointer = [((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1];
                const old = fingers.get(e.pointerId);
                if (!old) return;
                const dx = e.clientX - old[0], dy = e.clientY - old[1];
                fingers.set(e.pointerId, [e.clientX, e.clientY]);
                if (fingers.size > 1) {
                    const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
                    if (gap) this.zoom = Math.min(8, Math.max(0.25, this.zoom * d / gap));
                    gap = d; this.pan[0] += dx / 2; this.pan[1] += dy / 2;
                } else if (e.shiftKey || e.buttons & 6) { this.pan[0] += dx; this.pan[1] += dy; } else { this.turn[1] += dx * 0.01; this.turn[0] = Math.min(1.55, Math.max(-1.55, this.turn[0] + dy * 0.01)); }
            });
            c.addEventListener('wheel', e => { e.preventDefault(); this.zoom = Math.min(8, Math.max(0.25, this.zoom * Math.exp(-e.deltaY * 0.0012))); }, { passive: false });
            c.addEventListener('dblclick', () => this.home());
            c.addEventListener('keydown', e => {
                const k = { ArrowLeft: [0, -0.15], ArrowRight: [0, 0.15], ArrowUp: [-0.12, 0], ArrowDown: [0.12, 0] }[e.key];
                if (k) { this.turn[0] = Math.min(1.55, Math.max(-1.55, this.turn[0] + k[0])); this.turn[1] += k[1]; e.preventDefault(); } else if (e.key === '+' || e.key === '=') this.zoom = Math.min(8, this.zoom * 1.15); else if (e.key === '-') this.zoom = Math.max(0.25, this.zoom / 1.15);
            });
        }
        home() { const a = this.actor; this.turn = a && a.flat ? [0.12, Math.PI + 0.35] : [0.3, Math.PI + 0.62]; this.pan = [0, 0]; this.zoom = 1; }
        resize() {
            const box = (this.canvas.parentElement || this.canvas).getBoundingClientRect(), k = Math.min(2, window.devicePixelRatio || 1), w = Math.max(1, Math.round(box.width * k)), h = Math.max(1, Math.round(box.height * k));
            if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; if (this.actor) this.draw(); }
        }

        show(actor, { keep = false } = {}) {
            this.actor = actor;
            if (!actor) { this.stop(); return; }
            if (this.gl && !this.lost) { for (const t of this.pictures.values()) this.gl.deleteTexture(t); this.pictures.clear(); }
            actor.update(0.05);
            // the size is measured over all layers in the resting pose
            const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
            for (const l of actor.frame().layers) { const f = Mesh.fit(l.quads.filter(q => !l.hide || !l.hide.has(q.bone)), l.matrices); for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], f.lo[i]); hi[i] = Math.max(hi[i], f.hi[i]); } }
            if (lo[0] <= hi[0]) { this.center = lo.map((v, i) => (v + hi[i]) / 2); this.radius = Math.max(4, Math.hypot(...hi.map((v, i) => v - lo[i])) / 2); }
            if (!keep) this.home();
            this.resize();
            this.start();
        }
        start() { if (this.running) return; this.running = true; this.last = 0; requestAnimationFrame(t => this.tick(t)); }
        stop() { this.running = false; }
        tick(now) {
            if (!this.running) return;
            requestAnimationFrame(t => this.tick(t));
            const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0.016;
            this.last = now;
            const a = this.actor;
            if (!a || this.lost) return;
            if (this.spin) this.turn[1] += dt * 0.7;
            if (this.follow && a.kind === 'entity') {
                // the head follows the pointer, as far as a neck goes
                const wantY = Math.max(-45, Math.min(45, this.pointer[0] * 60 * (Math.cos(this.turn[1]) < 0 ? 1 : -1))), wantX = Math.max(-30, Math.min(30, this.pointer[1] * 32));
                a.look = [a.look[0] + (wantX - a.look[0]) * Math.min(1, dt * 7), a.look[1] + (wantY - a.look[1]) * Math.min(1, dt * 7)];
            } else a.look = [0, 0];
            a.camera = [this.turn[0] * 57.2958, 180 - this.turn[1] * 57.2958];
            if (!this.paused) a.update(dt);
            this.draw();
        }

        // ------------------------------------------------ drawing
        texture(image) {
            const { gl } = this;
            let t = this.pictures.get(image);
            if (!t) {
                t = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, t);
                gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength));
                for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
                this.pictures.set(image, t);
            }
            return t;
        }
        /** Faces of flat cubes that lie back to back: only the one turned to the camera is drawn. */
        paired(quads) {
            if (!this.twins.has(quads)) {
                const seen = new Map(), out = new Set(), key = q => q.bone + '|' + [0, 1, 2].map(i => Math.round((q.corners[0][i] + q.corners[1][i] + q.corners[2][i] + q.corners[3][i]) * 25)).join();
                for (const q of quads) if (q.thin) { const k = key(q), o = seen.get(k); if (o) { out.add(q); out.add(o); } else seen.set(k, q); }
                this.twins.set(quads, out);
            }
            return this.twins.get(quads);
        }

        draw(clear) {
            if (!this.gl) { this.simple(); return; }
            const { gl, u, turn, canvas } = this, W = canvas.width, H = canvas.height, cX = Math.cos(turn[0]), sX = Math.sin(turn[0]), cY = Math.cos(turn[1]), sY = Math.sin(turn[1]);
            const back = COLORS[this.background] || COLORS.light, far = this.radius * 5.2, k = (this.zoom * far * Math.min(W, H)) / this.radius * 0.82;
            gl.viewport(0, 0, W, H);
            if (clear) gl.clearColor(0, 0, 0, 0); else gl.clearColor(back[0], back[1], back[2], 1);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            const px = (window.devicePixelRatio || 1) > 1 ? 2 : 1;
            gl.uniform4f(u.cam, cX, cY, sX, sY);
            gl.uniform4f(u.lens, k / W, k / H, far, far * 0.08);
            gl.uniform3f(u.mid, this.center[0], this.center[1], this.center[2]);
            gl.viewport(Math.round(this.pan[0] * px), Math.round(-this.pan[1] * px), W, H);
            gl.uniform1i(u.img, 0);

            const { layers, bones, box } = this.actor.frame(), eye = this.eye(far, cX, sX, cY, sY), lines = [];
            if (this.ground && !clear) this.lines(this.grid(), this.background === 'dark' ? [1, 1, 1, 0.16] : [0, 0, 0, 0.13], true);
            const soft = [];
            gl.disable(gl.BLEND); gl.depthMask(true);
            layers.forEach((layer, n) => {
                const twins = this.paired(layer.quads), groups = new Map();
                for (const q of layer.quads) {
                    if (layer.hide && layer.hide.has(q.bone)) continue;
                    const image = layer.images ? layer.images[q.material] || layer.images['*'] : layer.image;
                    if (!image) continue;
                    const m = layer.matrices && layer.matrices.get(q.bone), p = m ? q.corners.map(c => BoneMath.apply(m, c[0], c[1], c[2])) : q.corners;
                    let nx = q.normal[0], ny = q.normal[1], nz = q.normal[2];
                    if (m) { const [a, b, c] = [nx, ny, nz]; nx = m[0] * a + m[1] * b + m[2] * c; ny = m[4] * a + m[5] * b + m[6] * c; nz = m[8] * a + m[9] * b + m[10] * c; }
                    const len = Math.hypot(nx, ny, nz) || 1, front = nx * (eye[0] - p[0][0]) + ny * (eye[1] - p[0][1]) + nz * (eye[2] - p[0][2]);
                    if (front <= 0 && (twins.has(q) || this.actor.kind !== 'entity')) continue;
                    const light = layer.glow ? 1 : ny > 0 ? 0.8 + 0.2 * ny / len : 0.8 + 0.22 * ny / len + 0.06 * Math.abs(nz / len);
                    if (!groups.has(image)) groups.set(image, []);
                    const g = groups.get(image);
                    for (const i of [0, 1, 2, 0, 2, 3]) g.push(p[i][0], p[i][1], p[i][2], q.uv[i][0], q.uv[i][1], light);
                    if (layer.soft) soft.push({ image, layer, d: Math.hypot(eye[0] - (p[0][0] + p[2][0]) / 2, eye[1] - (p[0][1] + p[2][1]) / 2, eye[2] - (p[0][2] + p[2][2]) / 2), v: g.slice(-36) });
                }
                if (n) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-n, -n); }
                for (const [image, v] of groups) this.triangles(image, v, layer, layer.soft ? [0.98, 2] : [0.4, 2]);
                gl.disable(gl.POLYGON_OFFSET_FILL);
            });
            if (soft.length) {
                gl.enable(gl.BLEND); gl.depthMask(false);
                for (const s of soft.sort((a, b) => b.d - a.d)) this.triangles(s.image, s.v, s.layer, [0.02, 0.98]);
                gl.disable(gl.BLEND); gl.depthMask(true);
            }
            if (this.hitbox && box && !clear) { const [w, h] = box, r = w / 2, c = [[-r, 0, -r], [r, 0, -r], [r, 0, r], [-r, 0, r]], t = c.map(p => [p[0], h, p[2]]); for (let i = 0; i < 4; i++) lines.push(c[i], c[(i + 1) % 4], t[i], t[(i + 1) % 4], c[i], t[i]); this.lines(lines, [0.9, 0.2, 0.2, 1]); }
            if (this.skeleton && bones && !clear) this.lines(this.sticks(bones), [0.08, 0.5, 0.95, 1], false, true);
        }
        /** Where the camera stands, in the model's own space. */
        eye(far, cX, sX, cY, sY) { const y = sX * far, z = cX * far, x = -z * sY, d = z * cY; return [this.center[0] - x, this.center[1] + y, this.center[2] + d]; }

        triangles(image, vertices, layer, cut) {
            const { gl, u } = this, t = layer.tint || [1, 1, 1];
            gl.bindTexture(gl.TEXTURE_2D, this.texture(image));
            gl.uniform1f(u.plain, 0); gl.uniform2f(u.cut, cut[0], cut[1]); gl.uniform4f(u.tint, t[0], t[1], t[2], 1);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STREAM_DRAW);
            gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 6);
        }
        lines(points, color, blend = false, front = false) {
            const { gl, u } = this, v = new Float32Array(points.length * 6);
            points.forEach((p, i) => { v[i * 6] = p[0]; v[i * 6 + 1] = p[1]; v[i * 6 + 2] = p[2]; });
            gl.uniform1f(u.plain, 1); gl.uniform4f(u.tint, color[0], color[1], color[2], color[3]);
            if (blend) { gl.enable(gl.BLEND); gl.depthMask(false); }
            if (front) gl.disable(gl.DEPTH_TEST);
            gl.bufferData(gl.ARRAY_BUFFER, v, gl.STREAM_DRAW);
            gl.drawArrays(gl.LINES, 0, points.length);
            gl.enable(gl.DEPTH_TEST);
            if (blend) { gl.disable(gl.BLEND); gl.depthMask(true); }
        }
        /** One square is one block. */
        grid() {
            const n = Math.max(2, Math.ceil(this.radius / 12)), out = [];
            for (let i = -n; i <= n; i++) { const p = i * 16 - 8, e = n * 16 + 8; out.push([p, -0.02, -e], [p, -0.02, e], [-e, -0.02, p], [e, -0.02, p]); }
            const e = n * 16 + 8;
            out.push([e, -0.02, -e], [e, -0.02, e], [-e, -0.02, e], [e, -0.02, e]);
            return out;
        }
        sticks({ list, matrices }) {
            const at = new Map(list.map(b => { const k = String(b.name).toLowerCase(), m = matrices.get(k), p = b.pivot || [0, 0, 0]; return [k, m ? BoneMath.apply(m, p[0], p[1], p[2]) : p]; })), out = [], r = this.radius * 0.02;
            for (const b of list) {
                const p = at.get(String(b.name).toLowerCase()), q = b.parent && at.get(String(b.parent).toLowerCase());
                if (q) out.push(q, p);
                for (let i = 0; i < 3; i++) { const a = p.slice(), z = p.slice(); a[i] -= r; z[i] += r; out.push(a, z); }
            }
            return out;
        }

        /** For browsers without WebGL. */
        simple() {
            const c = this.canvas, k = Math.min(1, 320 / Math.max(c.width, c.height)), w = Math.max(1, Math.round(c.width * k)), h = Math.max(1, Math.round(c.height * k));
            const img = Mesh.draw(this.actor.frame().layers, { width: w, height: h, smooth: 1, turn: this.turn, center: this.center, radius: this.radius * 1.15, zoom: this.zoom }), t = document.createElement('canvas'), b = COLORS[this.background].map(v => Math.round(v * 255));
            t.width = w; t.height = h; t.getContext('2d').putImageData(new ImageData(img.data, w, h), 0, 0);
            this.flat.imageSmoothingEnabled = false;
            this.flat.fillStyle = `rgb(${b})`; this.flat.fillRect(0, 0, c.width, c.height);
            this.flat.drawImage(t, this.pan[0], this.pan[1], c.width, c.height);
        }

        // ------------------------------------------------ pictures to keep
        async photo(size = 1024) {
            const c = this.canvas, old = [c.width, c.height], pan = this.pan;
            this.pan = [0, 0]; c.width = c.height = size;
            this.draw(true);
            const copy = document.createElement('canvas');
            copy.width = copy.height = size;
            copy.getContext('2d').drawImage(c, 0, 0);
            [c.width, c.height] = old; this.pan = pan;
            this.draw();
            return new Promise(r => copy.toBlob(r, 'image/png'));
        }
        async film(seconds = 4) {
            const c = this.canvas, type = typeof MediaRecorder === 'undefined' || !c.captureStream ? null : ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
            if (!type) return null;
            const rec = new MediaRecorder(c.captureStream(30), { mimeType: type, videoBitsPerSecond: 8e6 }), parts = [], from = this.turn[1], spin = this.spin, started = performance.now();
            rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
            const done = new Promise(r => { rec.onstop = r; });
            this.spin = false; rec.start();
            await new Promise(r => { const step = () => { const t = (performance.now() - started) / 1000 / seconds; this.turn[1] = from + Math.min(1, t) * Math.PI * 2; if (t < 1) requestAnimationFrame(step); else r(); }; step(); });
            rec.stop(); await done;
            this.turn[1] = from; this.spin = spin;
            return new Blob(parts, { type: type.split(';')[0] });
        }
    }
    return Viewer;
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { Viewer };
else if (typeof self !== 'undefined') self.Viewer = Viewer;
