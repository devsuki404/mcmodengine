/**
 * Minimal Interactive 3D Model Viewport
 * Renders Bedrock / Java geometry in 3D with orbit, pan, zoom, wireframe, and animation preview.
 */

class Viewport3D {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        if (!this.canvas) return;
        this.ctx = this.canvas.getContext('2d');

        this.model = null;
        this.textureImg = null;
        this.rotX = 0.35;
        this.rotY = -0.65;
        this.panX = 0;
        this.panY = 0;
        this.zoom = 12;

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
            this.zoom = Math.max(2, Math.min(60, this.zoom * factor));
        }, { passive: false });

        this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    }

    resize() {
        const rect = this.canvas.parentElement ? this.canvas.parentElement.getBoundingClientRect() : { width: 500, height: 400 };
        this.canvas.width = Math.max(300, rect.width || 500);
        this.canvas.height = Math.max(250, rect.height || 400);
    }

    setModel(geo, textureUrl = null) {
        this.model = geo;
        this.panX = 0;
        this.panY = 0;
        this.zoom = 14;

        if (textureUrl) {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => { this.textureImg = img; };
            img.src = textureUrl;
        } else {
            this.textureImg = null;
        }
    }

    project(x, y, z, cx, cy) {
        // Center around ground level (y = 0)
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

        // Collect all faces across all bones
        const facesToDraw = [];
        const palette = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#6366f1'];

        for (let bIdx = 0; bIdx < this.model.bones.length; bIdx++) {
            const bone = this.model.bones[bIdx];
            if (!bone.cubes || !bone.cubes.length) continue;

            const boneColor = palette[bIdx % palette.length];

            // Base bone rotation from geometry (degrees to radians)
            const baseRotX = bone.rotation && bone.rotation[0] ? bone.rotation[0] * Math.PI / 180 : 0;
            const baseRotY = bone.rotation && bone.rotation[1] ? bone.rotation[1] * Math.PI / 180 : 0;
            const baseRotZ = bone.rotation && bone.rotation[2] ? bone.rotation[2] * Math.PI / 180 : 0;

            // Real-time animation calculation if enabled
            let animRotX = 0;
            let animRotY = 0;
            if (this.animate) {
                const bName = bone.name.toLowerCase();
                if (/leg|paw|foot/i.test(bName)) {
                    const isLeft = /left|^l_/i.test(bName) || bIdx % 2 === 0;
                    const sign = isLeft ? 1 : -1;
                    animRotX = Math.cos(this.animTime * 3) * 0.45 * sign;
                } else if (/head/i.test(bName)) {
                    animRotY = Math.sin(this.animTime * 1.5) * 0.2;
                } else if (/tail/i.test(bName)) {
                    animRotY = Math.cos(this.animTime * 3) * 0.3;
                }
            }

            const totRotX = baseRotX + animRotX;
            const totRotY = baseRotY + animRotY;
            const totRotZ = baseRotZ;

            for (const c of bone.cubes) {
                const [ox, oy, oz] = c.origin;
                const [dx, dy, dz] = c.size;

                // Vertices relative to bone pivot
                const px = bone.pivot ? bone.pivot[0] : 0;
                const py = bone.pivot ? bone.pivot[1] : 0;
                const pz = bone.pivot ? bone.pivot[2] : 0;

                const rawCoords = [
                    [ox, oy, oz],
                    [ox + dx, oy, oz],
                    [ox + dx, oy + dy, oz],
                    [ox, oy + dy, oz],
                    [ox, oy, oz + dz],
                    [ox + dx, oy, oz + dz],
                    [ox + dx, oy + dy, oz + dz],
                    [ox, oy + dy, oz + dz]
                ];

                const v = rawCoords.map(([vx, vy, vz]) => {
                    // Apply bone animation & base rotation around pivot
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

                const cubeFaces = [
                    { verts: [0, 1, 2, 3], normal: 'front' },
                    { verts: [5, 4, 7, 6], normal: 'back' },
                    { verts: [4, 0, 3, 7], normal: 'left' },
                    { verts: [1, 5, 6, 2], normal: 'right' },
                    { verts: [3, 2, 6, 7], normal: 'top' },
                    { verts: [4, 5, 1, 0], normal: 'bottom' }
                ];

                for (const f of cubeFaces) {
                    const depth = (v[f.verts[0]].z + v[f.verts[1]].z + v[f.verts[2]].z + v[f.verts[3]].z) / 4;
                    facesToDraw.push({
                        v,
                        indices: f.verts,
                        depth,
                        color: boneColor
                    });
                }
            }
        }

        // Sort faces painter's algorithm (back to front)
        facesToDraw.sort((a, b) => a.depth - b.depth);

        for (const face of facesToDraw) {
            const v = face.v;
            const idx = face.indices;

            ctx.beginPath();
            ctx.moveTo(v[idx[0]].x, v[idx[0]].y);
            ctx.lineTo(v[idx[1]].x, v[idx[1]].y);
            ctx.lineTo(v[idx[2]].x, v[idx[2]].y);
            ctx.lineTo(v[idx[3]].x, v[idx[3]].y);
            ctx.closePath();

            if (!this.wireframeOnly) {
                // Subtle clean pastel fill
                ctx.fillStyle = face.color + '44';
                ctx.fill();
            }

            ctx.strokeStyle = face.color;
            ctx.lineWidth = 1.5;
            ctx.stroke();
        }
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = Viewport3D;
}
