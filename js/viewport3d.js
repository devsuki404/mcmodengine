/**
 * Minimal Interactive 3D Model Viewport
 * Renders Bedrock / Java geometry in 3D with orbit, pan, zoom, texture mapping, wireframe, and animation preview.
 */

class Viewport3D {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        if (!this.canvas) return;
        this.ctx = this.canvas.getContext('2d');

        this.model = null;
        this.textureImg = null;
        this.useTexture = true;
        this.rotX = 0.35;
        this.rotY = -0.65;
        this.panX = 0;
        this.panY = 0;
        this.zoom = 14;

        this.isDragging = false;
        this.dragButton = 0;
        this.lastMouseX = 0;
        this.lastMouseY = 0;

        this.wireframeOnly = false;
        this.animate = true;
        this.animTime = 0;
        this.animationId = null;

        this.bindEvents();
        this.startLoop();
    }

    bindEvents() {
        window.addEventListener('resize', () => this.resize());
        this.resize();

        this.canvas.addEventListener('mousedown', e => {
            this.isDragging = true;
            this.dragButton = e.button;
            this.lastMouseX = e.clientX;
            this.lastMouseY = e.clientY;
            e.preventDefault();
        });

        window.addEventListener('mousemove', e => {
            if (!this.isDragging) return;
            const dx = e.clientX - this.lastMouseX;
            const dy = e.clientY - this.lastMouseY;
            this.lastMouseX = e.clientX;
            this.lastMouseY = e.clientY;

            if (this.dragButton === 0 && !e.shiftKey) {
                // Orbit
                this.rotY += dx * 0.01;
                this.rotX += dy * 0.01;
                this.rotX = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, this.rotX));
            } else {
                // Pan
                this.panX += dx;
                this.panY += dy;
            }
        });

        window.addEventListener('mouseup', () => {
            this.isDragging = false;
        });

        this.canvas.addEventListener('wheel', e => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.1 : 0.9;
            this.zoom = Math.max(2, Math.min(80, this.zoom * factor));
        }, { passive: false });

        this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    }

    resize() {
        const rect = this.canvas.parentElement ? this.canvas.parentElement.getBoundingClientRect() : { width: 500, height: 400 };
        this.canvas.width = Math.max(300, rect.width || 500);
        this.canvas.height = Math.max(250, rect.height || 400);
    }

    setModel(geo, textureUrlOrImg = null, animation = null) {
        this.model = geo;
        this.animation = animation;
        this.panX = 0;
        this.panY = 0;
        this.zoom = 14;

        if (textureUrlOrImg) {
            if (typeof textureUrlOrImg === 'string') {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => { this.textureImg = img; };
                img.src = textureUrlOrImg;
            } else if (textureUrlOrImg instanceof Image || textureUrlOrImg instanceof HTMLCanvasElement) {
                this.textureImg = textureUrlOrImg;
            }
        } else {
            this.textureImg = null;
        }
    }

    toggleTexture() {
        this.useTexture = !this.useTexture;
        return this.useTexture;
    }

    project(x, y, z, cx, cy) {
        const cosY = Math.cos(this.rotY), sinY = Math.sin(this.rotY);
        const x1 = x * cosY - z * sinY;
        const z1 = x * sinY + z * cosY;

        const cosX = Math.cos(this.rotX), sinX = Math.sin(this.rotX);
        const y2 = y * cosX - z1 * sinX;
        const z2 = y * sinX + z1 * cosX;

        return {
            x: cx + this.panX + x1 * this.zoom,
            y: cy + this.panY - y2 * this.zoom,
            z: z2
        };
    }

    startLoop() {
        const tick = () => {
            if (this.animate) this.animTime += 0.05;
            this.render();
            this.animationId = requestAnimationFrame(tick);
        };
        this.animationId = requestAnimationFrame(tick);
    }

    /**
     * Renders a textured triangle onto canvas using affine transformation.
     */
    static drawTexturedTriangle(ctx, img, p0, p1, p2, t0, t1, t2) {
        const x0 = p0.x, y0 = p0.y;
        const x1 = p1.x, y1 = p1.y;
        const x2 = p2.x, y2 = p2.y;
        const u0 = t0.u, v0 = t0.v;
        const u1 = t1.u, v1 = t1.v;
        const u2 = t2.u, v2 = t2.v;

        const denom = u0 * (v1 - v2) - v0 * (u1 - u2) + (u1 * v2 - u2 * v1);
        if (Math.abs(denom) < 1e-6) return;

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.closePath();
        ctx.clip();

        const m11 = (x0 * (v1 - v2) - v0 * (x1 - x2) + (x1 * v2 - x2 * v1)) / denom;
        const m12 = (y0 * (v1 - v2) - v0 * (y1 - y2) + (y1 * v2 - y2 * v1)) / denom;
        const m21 = (u0 * (x1 - x2) - x0 * (u1 - u2) + (u1 * x2 - u2 * x1)) / denom;
        const m22 = (u0 * (y1 - y2) - y0 * (u1 - u2) + (u1 * y2 - u2 * y1)) / denom;
        const dx  = (u0 * (v1 * x2 - v2 * x1) - v0 * (u1 * x2 - u2 * x1) + x0 * (u1 * v2 - u2 * v1)) / denom;
        const dy  = (u0 * (v1 * y2 - v2 * y1) - v0 * (u1 * y2 - u2 * y1) + y0 * (u1 * v2 - u2 * v1)) / denom;

        ctx.transform(m11, m12, m21, m22, dx, dy);
        ctx.drawImage(img, 0, 0);
        ctx.restore();
    }

    /**
     * Helper to render a quad with texture or color + directional shading.
     */
    static drawQuad(ctx, img, useTexture, quad, wireframeOnly = false) {
        const { pts, uvs, color, brightness, normal } = quad;

        if (!wireframeOnly && useTexture && img && img.complete && img.naturalWidth > 0 && uvs) {
            // Textured quad: draw as 2 affine triangles
            ctx.imageSmoothingEnabled = false;
            this.drawTexturedTriangle(ctx, img, pts[0], pts[1], pts[2], uvs[0], uvs[1], uvs[2]);
            this.drawTexturedTriangle(ctx, img, pts[0], pts[2], pts[3], uvs[0], uvs[2], uvs[3]);

            // Directional shading overlay
            if (brightness < 0.98) {
                ctx.beginPath();
                ctx.moveTo(pts[0].x, pts[0].y);
                ctx.lineTo(pts[1].x, pts[1].y);
                ctx.lineTo(pts[2].x, pts[2].y);
                ctx.lineTo(pts[3].x, pts[3].y);
                ctx.closePath();
                const shadow = Math.min(0.65, (1.0 - brightness) * 0.7);
                ctx.fillStyle = `rgba(0, 0, 0, ${shadow.toFixed(2)})`;
                ctx.fill();
            }
        } else if (!wireframeOnly) {
            // Shaded flat face
            ctx.beginPath();
            ctx.moveTo(pts[0].x, pts[0].y);
            ctx.lineTo(pts[1].x, pts[1].y);
            ctx.lineTo(pts[2].x, pts[2].y);
            ctx.lineTo(pts[3].x, pts[3].y);
            ctx.closePath();

            // Apply directional brightness to color
            ctx.fillStyle = color;
            ctx.fill();

            if (brightness < 0.98) {
                const shadow = Math.min(0.6, (1.0 - brightness) * 0.7);
                ctx.fillStyle = `rgba(0, 0, 0, ${shadow.toFixed(2)})`;
                ctx.fill();
            }
        }

        // Crisp polygon outline
        ctx.strokeStyle = (useTexture && img && !wireframeOnly) ? 'rgba(0, 0, 0, 0.15)' : color;
        ctx.lineWidth = wireframeOnly ? 1.5 : 0.75;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(pts[1].x, pts[1].y);
        ctx.lineTo(pts[2].x, pts[2].y);
        ctx.lineTo(pts[3].x, pts[3].y);
        ctx.closePath();
        ctx.stroke();
    }

    render() {
        const w = this.canvas.width;
        const h = this.canvas.height;
        const ctx = this.ctx;
        ctx.clearRect(0, 0, w, h);

        const cx = w / 2;
        const cy = h / 2 + 40;

        // Draw Ground Grid (Clean Slate Subtle Style)
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1;
        for (let i = -16; i <= 16; i += 4) {
            const p1 = this.project(i, 0, -16, cx, cy);
            const p2 = this.project(i, 0, 16, cx, cy);
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.stroke();

            const p3 = this.project(-16, 0, i, cx, cy);
            const p4 = this.project(16, 0, i, cx, cy);
            ctx.beginPath();
            ctx.moveTo(p3.x, p3.y);
            ctx.lineTo(p4.x, p4.y);
            ctx.stroke();
        }

        // Draw Origin Axes
        const o = this.project(0, 0, 0, cx, cy);
        const axX = this.project(6, 0, 0, cx, cy);
        const axY = this.project(0, 6, 0, cx, cy);
        const axZ = this.project(0, 0, 6, cx, cy);

        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ef4444'; // X = Red
        ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(axX.x, axX.y); ctx.stroke();
        ctx.strokeStyle = '#10b981'; // Y = Green
        ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(axY.x, axY.y); ctx.stroke();
        ctx.strokeStyle = '#3b82f6'; // Z = Blue
        ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(axZ.x, axZ.y); ctx.stroke();

        if (!this.model || !this.model.bones) return;

        // 1. Identify Root Limbs for clean natural walk cycle
        const boneMap = {};
        for (const b of this.model.bones) boneMap[b.name] = b;

        const isLimb = (name) => {
            const n = name.toLowerCase();
            return /leg|foot|paw|limb|hoof|claw|thigh|foreleg|hindleg|frontleg|backleg|upper_leg|upperleg/i.test(n) ||
                   /(?:^|[_\W])(?:fl|fr|bl|br|hl|hr)(?:[_\W]|$)/i.test(n) ||
                   /^(fl|fr|bl|br|hl|hr)[_-]?leg/i.test(n) ||
                   /^leg[_-]?(fl|fr|bl|br|hl|hr)/i.test(n) ||
                   /^(front|back|hind|fore)[_-]?(left|right)/i.test(n) ||
                   /^(left|right)[_-]?(front|back|hind|fore)/i.test(n) ||
                   /^leg[_-]?\d+/i.test(n) ||
                   /arm/i.test(n);
        };

        const isSubLimbPart = (name) => /shin|knee|ankle|foot|hoof|paw|claw|hock|pastern|toe|dewclaw|nail|lower|bottom|calf|wrist|elbow/i.test(name);

        const rootLimbs = [];
        for (const b of this.model.bones) {
            if (!isLimb(b.name)) continue;
            let curr = b;
            let isChild = false;
            while (curr && curr.parent) {
                const p = boneMap[curr.parent];
                if (p && (isLimb(p.name) || (!/body|torso|root|main/i.test(p.name) && isSubLimbPart(b.name)))) {
                    isChild = true;
                    break;
                }
                curr = p;
            }
            if (!isChild) rootLimbs.push(b);
        }

        const avgX = rootLimbs.length ? (rootLimbs.reduce((sum, b) => sum + (b.pivot ? b.pivot[0] : 0), 0) / rootLimbs.length) : 0;
        const avgZ = rootLimbs.length ? (rootLimbs.reduce((sum, b) => sum + (b.pivot ? b.pivot[2] : 0), 0) / rootLimbs.length) : 0;

        const allHeadBones = this.model.bones.filter(b => /head/i.test(b.name) && !/wool|overlay|armor|helmet|horn|ear|eye|jaw|snout/i.test(b.name));
        const rootHeadName = allHeadBones.length > 0 ? allHeadBones[0].name : (this.model.bones.find(b => /neck/i.test(b.name)) || {}).name;

        // Texture scaling
        const texW = this.model.texture_width || 64;
        const texH = this.model.texture_height || 64;
        const imgScaleX = (this.textureImg && this.textureImg.naturalWidth) ? (this.textureImg.naturalWidth / texW) : 1;
        const imgScaleY = (this.textureImg && this.textureImg.naturalHeight) ? (this.textureImg.naturalHeight / texH) : 1;

        const facesToDraw = [];
        const palette = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#6366f1'];

        for (let bIdx = 0; bIdx < this.model.bones.length; bIdx++) {
            const bone = this.model.bones[bIdx];
            if (!bone.cubes || !bone.cubes.length) continue;

            const boneColor = palette[bIdx % palette.length];

            // Base bone rotation (degrees to radians)
            const baseRotX = bone.rotation && bone.rotation[0] ? bone.rotation[0] * Math.PI / 180 : 0;
            const baseRotY = bone.rotation && bone.rotation[1] ? bone.rotation[1] * Math.PI / 180 : 0;
            const baseRotZ = bone.rotation && bone.rotation[2] ? bone.rotation[2] * Math.PI / 180 : 0;

            let animRotX = 0;
            let animRotY = 0;
            let animRotZ = 0;

            if (this.animate) {
                const bName = bone.name.toLowerCase();
                let customRot = null;

                // Check if custom converted animation has data for this bone
                if (this.animation && this.animation.animations) {
                    const animList = Object.values(this.animation.animations);
                    const walkAnim = animList.find(a => a && a.bones && Object.keys(a.bones).length > 0);
                    if (walkAnim && walkAnim.bones) {
                        const boneAnim = walkAnim.bones[bone.name] || walkAnim.bones[bName] || walkAnim.bones[bName.replace(/([A-Z])/g, '_$1').toLowerCase()];
                        if (boneAnim && boneAnim.rotation) {
                            const r = boneAnim.rotation;
                            if (Array.isArray(r) && typeof r[0] === 'number') {
                                customRot = [r[0] * Math.PI / 180, r[1] * Math.PI / 180, r[2] * Math.PI / 180];
                            } else if (typeof r === 'object') {
                                const len = walkAnim.animation_length || 1.0;
                                const t = this.animTime % len;
                                const timeKeys = Object.keys(r).map(parseFloat).sort((a, b) => a - b);
                                if (timeKeys.length > 0) {
                                    let bestKey = timeKeys[0];
                                    for (const tk of timeKeys) {
                                        if (tk <= t) bestKey = tk;
                                        else break;
                                    }
                                    const val = r[bestKey.toString()] || r[bestKey];
                                    const vec = Array.isArray(val) ? val : (val && val.post ? val.post : [0, 0, 0]);
                                    customRot = [vec[0] * Math.PI / 180, vec[1] * Math.PI / 180, vec[2] * Math.PI / 180];
                                }
                            }
                        }
                    }
                }

                if (customRot) {
                    animRotX = customRot[0];
                    animRotY = customRot[1];
                    animRotZ = customRot[2];
                } else {
                    const isRootLimb = rootLimbs.some(rl => rl.name === bone.name);

                    if (isRootLimb) {
                        const px = bone.pivot ? bone.pivot[0] : 0;
                        const pz = bone.pivot ? bone.pivot[2] : 0;

                        let isLeft = null;
                        if (/(?:^|[_\W])(?:left|l|fl|bl|hl)(?:[_\W\d]|$)|left/i.test(bName)) isLeft = true;
                        else if (/(?:^|[_\W])(?:right|r|fr|br|hr)(?:[_\W\d]|$)|right/i.test(bName)) isLeft = false;

                        let isFront = null;
                        if (/(?:^|[_\W])(?:front|fore|fl|fr)(?:[_\W\d]|$)|front|fore/i.test(bName)) isFront = true;
                        else if (/(?:^|[_\W])(?:back|rear|hind|bl|br|hl|hr)(?:[_\W\d]|$)|back|rear|hind/i.test(bName)) isFront = false;

                        if (isFront === null && isLeft === null) {
                            if (/leg[_-]?0\b/i.test(bName)) { isFront = false; isLeft = false; }
                            else if (/leg[_-]?1\b/i.test(bName)) { isFront = false; isLeft = true; }
                            else if (/leg[_-]?2\b/i.test(bName)) { isFront = true; isLeft = false; }
                            else if (/leg[_-]?3\b/i.test(bName)) { isFront = true; isLeft = true; }
                        }

                        if (isLeft === null) isLeft = (px !== avgX) ? (px > avgX) : (bIdx % 2 === 0);
                        if (isFront === null) isFront = (pz !== avgZ) ? (pz < avgZ) : (bIdx < 2);

                        // Quadruped diagonal trot or biped swing
                        const isPositive = (rootLimbs.length >= 4) ? ((isFront && isLeft) || (!isFront && !isLeft)) : isLeft;
                        const sign = isPositive ? 1 : -1;
                        animRotX = Math.cos(this.animTime * 3) * 0.45 * sign;
                    } else if (bone.name === rootHeadName) {
                        animRotY = Math.sin(this.animTime * 1.5) * 0.2;
                        animRotX = Math.cos(this.animTime * 1.0) * 0.08;
                    } else if (/tail/i.test(bName) && (!bone.parent || !/tail/i.test(bone.parent))) {
                        animRotY = Math.cos(this.animTime * 3) * 0.3;
                    }
                }
            }

            const totRotX = baseRotX + animRotX;
            const totRotY = baseRotY + animRotY;
            const totRotZ = baseRotZ + animRotZ;

            for (const c of bone.cubes) {
                const [ox, oy, oz] = c.origin;
                const [dx, dy, dz] = c.size;

                const px = bone.pivot ? bone.pivot[0] : 0;
                const py = bone.pivot ? bone.pivot[1] : 0;
                const pz = bone.pivot ? bone.pivot[2] : 0;

                const rawCoords = [
                    [ox, oy, oz],             // 0
                    [ox + dx, oy, oz],        // 1
                    [ox + dx, oy + dy, oz],   // 2
                    [ox, oy + dy, oz],        // 3
                    [ox, oy, oz + dz],        // 4
                    [ox + dx, oy, oz + dz],   // 5
                    [ox + dx, oy + dy, oz + dz], // 6
                    [ox, oy + dy, oz + dz]    // 7
                ];

                const v = rawCoords.map(([vx, vy, vz]) => {
                    let rx = vx - px;
                    let ry = vy - py;
                    let rz = vz - pz;

                    if (totRotZ !== 0) {
                        const cosZ = Math.cos(totRotZ), sinZ = Math.sin(totRotZ);
                        const nrx = rx * cosZ - ry * sinZ;
                        const nry = rx * sinZ + ry * cosZ;
                        rx = nrx; ry = nry;
                    }
                    if (totRotY !== 0) {
                        const cosY = Math.cos(totRotY), sinY = Math.sin(totRotY);
                        const nrx = rx * cosY + rz * sinY;
                        const nrz = -rx * sinY + rz * cosY;
                        rx = nrx; rz = nrz;
                    }
                    if (totRotX !== 0) {
                        const cosX = Math.cos(totRotX), sinX = Math.sin(totRotX);
                        const nry = ry * cosX - rz * sinX;
                        const nrz = ry * sinX + rz * cosX;
                        ry = nry; rz = nrz;
                    }

                    return this.project(px + rx, py + ry, pz + rz, cx, cy);
                });

                // UV calculations (supports both Minecraft standard box unwrapping and per-face UV maps)
                const isPerFaceUv = (c.uv && typeof c.uv === 'object' && !Array.isArray(c.uv));
                const u0 = Array.isArray(c.uv) ? c.uv[0] : 0;
                const v0 = Array.isArray(c.uv) ? c.uv[1] : 0;
                const sx = imgScaleX, sy = imgScaleY;

                const getFaceUvs = (faceName, defaultUvs) => {
                    if (!isPerFaceUv) return defaultUvs;
                    const fData = c.uv[faceName];
                    if (!fData) return defaultUvs;
                    const fu = Array.isArray(fData.uv) ? fData.uv[0] : 0;
                    const fv = Array.isArray(fData.uv) ? fData.uv[1] : 0;
                    const fdu = (Array.isArray(fData.uv_size) ? fData.uv_size[0] : (faceName === 'up' || faceName === 'down' ? dx : (faceName === 'north' || faceName === 'south' ? dx : dz)));
                    const fdv = (Array.isArray(fData.uv_size) ? fData.uv_size[1] : (faceName === 'up' || faceName === 'down' ? dz : dy));

                    // Return 4 quad UV vertices matching the vertex ordering of cubeFaces
                    switch (faceName) {
                        case 'north':
                            return [
                                { u: (fu + fdu) * sx, v: (fv + fdv) * sy },
                                { u: fu * sx, v: (fv + fdv) * sy },
                                { u: fu * sx, v: fv * sy },
                                { u: (fu + fdu) * sx, v: fv * sy }
                            ];
                        case 'south':
                            return [
                                { u: fu * sx, v: (fv + fdv) * sy },
                                { u: (fu + fdu) * sx, v: (fv + fdv) * sy },
                                { u: (fu + fdu) * sx, v: fv * sy },
                                { u: fu * sx, v: fv * sy }
                            ];
                        case 'west':
                        case 'east':
                            return [
                                { u: (fu + fdu) * sx, v: (fv + fdv) * sy },
                                { u: fu * sx, v: (fv + fdv) * sy },
                                { u: fu * sx, v: fv * sy },
                                { u: (fu + fdu) * sx, v: fv * sy }
                            ];
                        case 'up':
                            return [
                                { u: fu * sx, v: (fv + fdv) * sy },
                                { u: (fu + fdu) * sx, v: (fv + fdv) * sy },
                                { u: (fu + fdu) * sx, v: fv * sy },
                                { u: fu * sx, v: fv * sy }
                            ];
                        case 'down':
                            return [
                                { u: fu * sx, v: (fv + fdv) * sy },
                                { u: (fu + fdu) * sx, v: (fv + fdv) * sy },
                                { u: (fu + fdu) * sx, v: fv * sy },
                                { u: fu * sx, v: fv * sy }
                            ];
                        default:
                            return defaultUvs;
                    }
                };

                // Faces with normal vector for lighting
                // North (Z-), South (Z+), West (X-), East (X+), Up (Y+), Down (Y-)
                const cubeFaces = [
                    {
                        verts: [1, 0, 3, 2],
                        normal: 'north',
                        brightness: 0.85,
                        uvs: getFaceUvs('north', [
                            { u: (u0 + dz) * sx, v: (v0 + dz + dy) * sy },
                            { u: (u0 + dz + dx) * sx, v: (v0 + dz + dy) * sy },
                            { u: (u0 + dz + dx) * sx, v: (v0 + dz) * sy },
                            { u: (u0 + dz) * sx, v: (v0 + dz) * sy }
                        ])
                    },
                    {
                        verts: [4, 5, 6, 7],
                        normal: 'south',
                        brightness: 0.85,
                        uvs: getFaceUvs('south', [
                            { u: (u0 + 2 * dz + dx) * sx, v: (v0 + dz + dy) * sy },
                            { u: (u0 + 2 * dz + 2 * dx) * sx, v: (v0 + dz + dy) * sy },
                            { u: (u0 + 2 * dz + 2 * dx) * sx, v: (v0 + dz) * sy },
                            { u: (u0 + 2 * dz + dx) * sx, v: (v0 + dz) * sy }
                        ])
                    },
                    {
                        verts: [0, 4, 7, 3],
                        normal: 'west',
                        brightness: 0.75,
                        uvs: getFaceUvs('west', [
                            { u: u0 * sx, v: (v0 + dz + dy) * sy },
                            { u: (u0 + dz) * sx, v: (v0 + dz + dy) * sy },
                            { u: (u0 + dz) * sx, v: (v0 + dz) * sy },
                            { u: u0 * sx, v: (v0 + dz) * sy }
                        ])
                    },
                    {
                        verts: [5, 1, 2, 6],
                        normal: 'east',
                        brightness: 0.75,
                        uvs: getFaceUvs('east', [
                            { u: (u0 + dz + dx) * sx, v: (v0 + dz + dy) * sy },
                            { u: (u0 + 2 * dz + dx) * sx, v: (v0 + dz + dy) * sy },
                            { u: (u0 + 2 * dz + dx) * sx, v: (v0 + dz) * sy },
                            { u: (u0 + dz + dx) * sx, v: (v0 + dz) * sy }
                        ])
                    },
                    {
                        verts: [3, 2, 6, 7],
                        normal: 'up',
                        brightness: 1.0,
                        uvs: getFaceUvs('up', [
                            { u: (u0 + dz) * sx, v: v0 * sy },
                            { u: (u0 + dz + dx) * sx, v: v0 * sy },
                            { u: (u0 + dz + dx) * sx, v: (v0 + dz) * sy },
                            { u: (u0 + dz) * sx, v: (v0 + dz) * sy }
                        ])
                    },
                    {
                        verts: [4, 5, 1, 0],
                        normal: 'down',
                        brightness: 0.60,
                        uvs: getFaceUvs('down', [
                            { u: (u0 + dz + dx) * sx, v: v0 * sy },
                            { u: (u0 + dz + 2 * dx) * sx, v: v0 * sy },
                            { u: (u0 + dz + 2 * dx) * sx, v: (v0 + dz) * sy },
                            { u: (u0 + dz + dx) * sx, v: (v0 + dz) * sy }
                        ])
                    }
                ];

                for (const f of cubeFaces) {
                    const depth = (v[f.verts[0]].z + v[f.verts[1]].z + v[f.verts[2]].z + v[f.verts[3]].z) / 4;
                    facesToDraw.push({
                        pts: [v[f.verts[0]], v[f.verts[1]], v[f.verts[2]], v[f.verts[3]]],
                        uvs: f.uvs,
                        depth,
                        color: boneColor,
                        brightness: f.brightness,
                        normal: f.normal
                    });
                }
            }
        }

        // Painter's algorithm sort (back to front)
        facesToDraw.sort((a, b) => a.depth - b.depth);

        for (const face of facesToDraw) {
            Viewport3D.drawQuad(ctx, this.textureImg, this.useTexture, face, this.wireframeOnly);
        }
    }

    /**
     * Static helper to render an offscreen 3D isometric thumbnail of an entity.
     */
    static renderThumbnail(geo, textureImgOrUrl, width = 72, height = 72) {
        if (!geo || !geo.bones || !Array.isArray(geo.bones)) return null;

        try {
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = false;

            // Calculate model bounding box to auto-center and auto-scale
            let minX = Infinity, maxX = -Infinity;
            let minY = Infinity, maxY = -Infinity;
            let minZ = Infinity, maxZ = -Infinity;

            for (const b of geo.bones) {
                if (!b || !Array.isArray(b.cubes)) continue;
                for (const c of b.cubes) {
                    if (!c || !Array.isArray(c.origin) || !Array.isArray(c.size) || c.origin.length < 3 || c.size.length < 3) continue;
                    const [ox, oy, oz] = c.origin;
                    const [dx, dy, dz] = c.size;
                    minX = Math.min(minX, ox); maxX = Math.max(maxX, ox + dx);
                    minY = Math.min(minY, oy); maxY = Math.max(maxY, oy + dy);
                    minZ = Math.min(minZ, oz); maxZ = Math.max(maxZ, oz + dz);
                }
            }

        if (!isFinite(minX)) {
            minX = -8; maxX = 8; minY = 0; maxY = 16; minZ = -8; maxZ = 8;
        }

        const midX = (minX + maxX) / 2;
        const midY = (minY + maxY) / 2;
        const midZ = (minZ + maxZ) / 2;
        const maxSpan = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 10);

        const zoom = (width * 0.7) / maxSpan;
        const rotX = 0.35;
        const rotY = -0.65;

        const project = (x, y, z) => {
            const rx = x - midX;
            const ry = y - midY;
            const rz = z - midZ;

            const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
            const x1 = rx * cosY - rz * sinY;
            const z1 = rx * sinY + rz * cosY;

            const cosX = Math.cos(rotX), sinX = Math.sin(rotX);
            const y2 = ry * cosX - z1 * sinX;
            const z2 = ry * sinX + z1 * cosX;

            return {
                x: (width / 2) + x1 * zoom,
                y: (height / 2) - y2 * zoom,
                z: z2
            };
        };

        const texW = geo.texture_width || 64;
        const texH = geo.texture_height || 64;

        let img = null;
        if (textureImgOrUrl) {
            if (textureImgOrUrl instanceof Image || textureImgOrUrl instanceof HTMLCanvasElement) {
                img = textureImgOrUrl;
            } else if (typeof textureImgOrUrl === 'string') {
                Viewport3D._thumbImgCache = Viewport3D._thumbImgCache || {};
                const cached = Viewport3D._thumbImgCache[textureImgOrUrl];
                if (cached && cached.complete && cached.naturalWidth > 0) {
                    img = cached;
                } else if (!cached) {
                    const newImg = new Image();
                    newImg.crossOrigin = 'anonymous';
                    newImg.src = textureImgOrUrl;
                    Viewport3D._thumbImgCache[textureImgOrUrl] = newImg;
                }
            }
        }

        const sx = (img && img.naturalWidth) ? (img.naturalWidth / texW) : 1;
        const sy = (img && img.naturalHeight) ? (img.naturalHeight / texH) : 1;

        const faces = [];
        const palette = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4'];

        geo.bones.forEach((bone, bIdx) => {
            if (!bone.cubes) return;
            const color = palette[bIdx % palette.length];

            for (const c of bone.cubes) {
                if (!c || !Array.isArray(c.origin) || !Array.isArray(c.size) || c.origin.length < 3 || c.size.length < 3) continue;
                const [ox, oy, oz] = c.origin;
                const [dx, dy, dz] = c.size;

                const v = [
                    [ox, oy, oz],
                    [ox + dx, oy, oz],
                    [ox + dx, oy + dy, oz],
                    [ox, oy + dy, oz],
                    [ox, oy, oz + dz],
                    [ox + dx, oy, oz + dz],
                    [ox + dx, oy + dy, oz + dz],
                    [ox, oy + dy, oz + dz]
                ].map(([x, y, z]) => project(x, y, z));

                const isPerFaceUv = (c.uv && typeof c.uv === 'object' && !Array.isArray(c.uv));
                const u0 = Array.isArray(c.uv) ? c.uv[0] : 0;
                const v0 = Array.isArray(c.uv) ? c.uv[1] : 0;

                const getFaceUvs = (faceName, defaultUvs) => {
                    if (!isPerFaceUv) return defaultUvs;
                    const fData = c.uv[faceName];
                    if (!fData) return defaultUvs;
                    const fu = Array.isArray(fData.uv) ? fData.uv[0] : 0;
                    const fv = Array.isArray(fData.uv) ? fData.uv[1] : 0;
                    const fdu = (Array.isArray(fData.uv_size) ? fData.uv_size[0] : (faceName === 'up' || faceName === 'down' ? dx : (faceName === 'north' || faceName === 'south' ? dx : dz)));
                    const fdv = (Array.isArray(fData.uv_size) ? fData.uv_size[1] : (faceName === 'up' || faceName === 'down' ? dz : dy));

                    switch (faceName) {
                        case 'north':
                        case 'west':
                        case 'east':
                            return [
                                { u: (fu + fdu) * sx, v: (fv + fdv) * sy },
                                { u: fu * sx, v: (fv + fdv) * sy },
                                { u: fu * sx, v: fv * sy },
                                { u: (fu + fdu) * sx, v: fv * sy }
                            ];
                        case 'south':
                        case 'up':
                        case 'down':
                            return [
                                { u: fu * sx, v: (fv + fdv) * sy },
                                { u: (fu + fdu) * sx, v: (fv + fdv) * sy },
                                { u: (fu + fdu) * sx, v: fv * sy },
                                { u: fu * sx, v: fv * sy }
                            ];
                        default:
                            return defaultUvs;
                    }
                };

                const cubeFaces = [
                    { verts: [1, 0, 3, 2], brightness: 0.85, uvs: getFaceUvs('north', [{ u: (u0 + dz) * sx, v: (v0 + dz + dy) * sy }, { u: (u0 + dz + dx) * sx, v: (v0 + dz + dy) * sy }, { u: (u0 + dz + dx) * sx, v: (v0 + dz) * sy }, { u: (u0 + dz) * sx, v: (v0 + dz) * sy }]) },
                    { verts: [4, 5, 6, 7], brightness: 0.85, uvs: getFaceUvs('south', [{ u: (u0 + 2 * dz + dx) * sx, v: (v0 + dz + dy) * sy }, { u: (u0 + 2 * dz + 2 * dx) * sx, v: (v0 + dz + dy) * sy }, { u: (u0 + 2 * dz + 2 * dx) * sx, v: (v0 + dz) * sy }, { u: (u0 + 2 * dz + dx) * sx, v: (v0 + dz) * sy }]) },
                    { verts: [0, 4, 7, 3], brightness: 0.75, uvs: getFaceUvs('west', [{ u: u0 * sx, v: (v0 + dz + dy) * sy }, { u: (u0 + dz) * sx, v: (v0 + dz + dy) * sy }, { u: (u0 + dz) * sx, v: (v0 + dz) * sy }, { u: u0 * sx, v: (v0 + dz) * sy }]) },
                    { verts: [5, 1, 2, 6], brightness: 0.75, uvs: getFaceUvs('east', [{ u: (u0 + dz + dx) * sx, v: (v0 + dz + dy) * sy }, { u: (u0 + 2 * dz + dx) * sx, v: (v0 + dz + dy) * sy }, { u: (u0 + 2 * dz + dx) * sx, v: (v0 + dz) * sy }, { u: (u0 + dz + dx) * sx, v: (v0 + dz) * sy }]) },
                    { verts: [3, 2, 6, 7], brightness: 1.0,  uvs: getFaceUvs('up', [{ u: (u0 + dz) * sx, v: v0 * sy }, { u: (u0 + dz + dx) * sx, v: v0 * sy }, { u: (u0 + dz + dx) * sx, v: (v0 + dz) * sy }, { u: (u0 + dz) * sx, v: (v0 + dz) * sy }]) },
                    { verts: [4, 5, 1, 0], brightness: 0.60, uvs: getFaceUvs('down', [{ u: (u0 + dz + dx) * sx, v: v0 * sy }, { u: (u0 + dz + 2 * dx) * sx, v: v0 * sy }, { u: (u0 + dz + 2 * dx) * sx, v: (v0 + dz) * sy }, { u: (u0 + dz + dx) * sx, v: (v0 + dz) * sy }]) }
                ];

                for (const f of cubeFaces) {
                    const depth = (v[f.verts[0]].z + v[f.verts[1]].z + v[f.verts[2]].z + v[f.verts[3]].z) / 4;
                    faces.push({
                        pts: [v[f.verts[0]], v[f.verts[1]], v[f.verts[2]], v[f.verts[3]]],
                        uvs: f.uvs,
                        depth,
                        color,
                        brightness: f.brightness
                    });
                }
            }
        });

        faces.sort((a, b) => a.depth - b.depth);

        for (const face of faces) {
            this.drawQuad(ctx, img, !!img, face, false);
        }

        return canvas.toDataURL('image/png');
        } catch (e) {
            console.warn('Viewport3D.renderThumbnail error:', e);
            return null;
        }
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = Viewport3D;
}
