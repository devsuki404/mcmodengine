/**
 * Plays a converted thing the way the game does: it runs the client entity, animations, animation controllers and
 * render controllers that go into the add-on, not a copy of them. js/viewer.js draws the result with WebGL, and
 * Actor.picture() draws it without a graphics card (thumbnails, tests).
 *
 *   const actor = await Actor.entity(project, mob)      project = BedrockGenerator.project(mod, options)
 *   const actor = await Actor.block(project, block) / Actor.item(project, item)
 *   actor.situation = 'walk'; actor.look = [x, y]; actor.baby = true; actor.variant = 1
 *   actor.update(seconds)
 *   actor.frame()  -> { layers: [{ quads, matrices, image | images, glow, soft, hide, tint }], box: [width, height] | null, bones }
 */

/* global Molang, BoneMath, Mesh, Png, PackArt */
const Actor = (() => {
    'use strict';
    const node = typeof module !== 'undefined' && module.exports;
    const D = {
        get Molang() { return node ? require('./molang.js').Molang : Molang; }, get Bones() { return node ? require('./bone-math.js').BoneMath : BoneMath; }, get Mesh() { return node ? require('./mesh.js').Mesh : Mesh; },
        get Png() { return node ? require('./png.js').Png : Png; }, get Art() { return node ? require('./pack-art.js').PackArt : PackArt; }
    };
    const clamp = (v, a, b) => Math.min(Math.max(v, a), b), low = s => String(s).toLowerCase(), list = v => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

    /** How long a situation runs before it starts over (seconds). */
    const AGAIN = { attack: 1.7, hurt: 1.3, death: 2.6, spawn: 3.5, jump: 1.5 };

    // ------------------------------------------------------------------ keyframes
    /** Any way a file may write a value -> function(context, out[3]) */
    function vector(v) {
        const l = Array.isArray(v) ? v : [v, v, v];
        if (l.every(q => typeof q === 'number')) return Object.assign((c, o) => { o[0] = l[0]; o[1] = l[1]; o[2] = l[2]; }, { fixed: true });
        const f = [0, 1, 2].map(i => { try { return D.Molang.compile(l[i] === undefined ? 0 : l[i]); } catch (e) { return () => 0; } });
        return (c, o) => { for (let i = 0; i < 3; i++) { const r = +f[i](c); o[i] = isFinite(r) ? r : 0; } };
    }
    const spline = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

    function channel(v) {
        if (v === undefined || v === null) return null;
        if (typeof v !== 'object' || Array.isArray(v)) { const f = vector(v); return (c, t, o) => f(c, o); }
        const frames = Object.entries(v).filter(([t]) => isFinite(+t)).map(([t, f]) => {
            const plain = typeof f !== 'object' || Array.isArray(f), post = plain ? f : f.post !== undefined ? f.post : f.pre, pre = plain ? f : f.pre !== undefined ? f.pre : f.post;
            return { t: +t, pre: vector(pre), post: vector(post), curve: !plain && f.lerp_mode === 'catmullrom' };
        }).sort((a, b) => a.t - b.t);
        if (!frames.length) return null;
        const p = [0, 0, 0], q = [0, 0, 0], r = [0, 0, 0], s = [0, 0, 0];
        const run = (c, t, o) => {
            let i = 0;
            while (i < frames.length && frames[i].t <= t) i++;
            if (!i) { frames[0].pre(c, o); return; }
            const a = frames[i - 1], b = frames[i];
            if (!b) { a.post(c, o); return; }
            const k = (t - a.t) / (b.t - a.t || 1);
            a.post(c, q); b.pre(c, r);
            if (a.curve || b.curve) { (frames[i - 2] || a).post(c, p); (frames[i + 1] || b).pre(c, s); for (let n = 0; n < 3; n++) o[n] = spline(p[n], q[n], r[n], s[n], k); } else for (let n = 0; n < 3; n++) o[n] = q[n] + (r[n] - q[n]) * k;
        };
        run.end = frames[frames.length - 1].t;
        return run;
    }

    /** One animation of the file, ready to run. */
    function clip(json) {
        const bones = [];
        let end = 0;
        for (const [name, b] of Object.entries(json.bones || {})) {
            const o = { name: low(name), rotation: channel(b.rotation), position: channel(b.position), scale: channel(b.scale) };
            for (const k of ['rotation', 'position', 'scale']) if (o[k] && o[k].end > end) end = o[k].end;
            bones.push(o);
        }
        return { bones, loop: json.loop === true, hold: json.loop === 'hold_on_last_frame', length: json.animation_length || end || 0, time: json.anim_time_update !== undefined ? D.Molang.compile(json.anim_time_update) : null };
    }

    const compile = s => { try { return D.Molang.compile(s); } catch (e) { return D.Molang.compile(0); } };
    const truth = v => (typeof v === 'string' ? true : !!v);

    // ------------------------------------------------------------------ a mob
    class Entity {
        constructor({ look, plan = {}, images, title }) {
            const files = look.files, d = files.client['minecraft:client_entity'].description, s = d.scripts || {};
            Object.assign(this, { kind: 'entity', plan, images, title, situation: 'idle', look: [0, 0], baby: false, variant: 0, speed: 1, solo: null, variants: look.variants || 0 });
            this.geometries = new Map();
            const byId = new Map(files.geometry['minecraft:geometry'].map(g => [g.description.identifier, g]));
            for (const [key, id] of Object.entries(d.geometry)) {
                const g = byId.get(id);
                if (g) this.geometries.set(low(key), { bones: g.bones, quads: D.Mesh.quads(g.bones, { box: [g.description.texture_width, g.description.texture_height] }) });
            }
            this.clips = new Map();
            const animations = (files.animations && files.animations.animations) || {}, controllers = (files.controllers && files.controllers.animation_controllers) || {};
            this.controllers = new Map();
            for (const [short, full] of Object.entries(d.animations || {})) {
                if (animations[full]) this.clips.set(low(short), clip(animations[full]));
                else if (controllers[full]) this.controllers.set(low(short), this.controller(full, controllers[full]));
            }
            this.init = list(s.initialize).map(compile);
            this.pre = list(s.pre_animation).map(compile);
            this.scale = s.scale === undefined ? null : compile(s.scale);
            this.animate = list(s.animate).map(e => { const [name, when] = typeof e === 'string' ? [e, null] : Object.entries(e)[0]; return { name: low(name), when: when === null ? null : compile(when), run: { t: 0, done: false } }; });
            this.renders = list(d.render_controllers).map(e => { const [id, when] = typeof e === 'string' ? [e, null] : Object.entries(e)[0]; return this.render(files.renderControllers.render_controllers[id], when, d.materials || {}); }).filter(Boolean);
            this.context = { query: {}, variable: {}, temp: {}, context: {}, name: (family, name) => family + '.' + name, array: (name, i) => { const a = this.arrays && this.arrays.get(name); return a && a.length ? a[i % a.length] : ''; } };
            this.restart();
        }

        controller(id, json) {
            const states = {};
            for (const [name, s] of Object.entries(json.states)) {
                states[low(name)] = {
                    animations: list(s.animations).map(a => { const [n, w] = typeof a === 'string' ? [a, null] : Object.entries(a)[0]; return { name: low(n), when: w === null ? null : compile(w) }; }),
                    transitions: list(s.transitions).map(t => { const [to, when] = Object.entries(t)[0]; return { to: low(to), when: compile(when) }; }),
                    entry: list(s.on_entry).map(compile), exit: list(s.on_exit).map(compile), blend: typeof s.blend_transition === 'number' ? s.blend_transition : 0
                };
            }
            return { id, states, initial: low(json.initial_state || 'default') };
        }

        render(json, when, materials) {
            if (!json) return null;
            const arrays = new Map();
            for (const group of Object.values(json.arrays || {})) for (const [name, values] of Object.entries(group)) arrays.set(low(name).replace(/^array\./, ''), values.map(low));
            const key = low(Object.values(list(json.materials)[0] || {})[0] || 'material.default').replace(/^material\./, ''), material = materials[Object.keys(materials).find(k => low(k) === key)] || '';
            return { when: when === null ? null : compile(when), geometry: compile(json.geometry), texture: compile(list(json.textures)[0]), arrays, glow: !!json.ignore_lighting || key === 'glow', soft: /blend/.test(material), parts: list(json.part_visibility).map(p => { const [bone, w] = Object.entries(p)[0]; return { test: new RegExp('^' + low(bone).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'), when: compile(typeof w === 'boolean' ? (w ? 1 : 0) : w) }; }) };
        }

        /** Starts everything over, as if the mob had just appeared. */
        restart() {
            this.life = 0; this.clock = 0; this.moved = 0; this.context.variable = {}; this.context.temp = {};
            this.queries(0);
            for (const f of this.init) f(this.context);
            for (const a of this.animate) a.run = { t: 0, done: false };
            for (const c of this.controllers.values()) { c.state = null; c.last = null; }
        }
        set(situation) { if (situation === this.situation) return; this.situation = situation; this.clock = 0; if (situation === 'spawn') this.restart(); }

        // ------------------------------------------------ what the mob is doing
        queries(dt) {
            const s = this.situation, p = this.plan, run = this.runSpeed || 0.6, q = this.context.query, v = this.context.variable, t = this.clock;
            const swims = p.move === 'swim', floats = p.move === 'hover' || p.kind === 'projectile', still = ['idle', 'look', 'action', 'sit', 'sleep', 'dance', 'spawn', 'death', 'hurt', 'attack'].includes(s);
            const speed = p.kind === 'projectile' ? 1 : s === 'run' ? Math.max(1, run * 1.6) : s === 'walk' ? Math.min(0.5, run * 0.75) : s === 'fly' || s === 'swim' ? 0.6 : 0;
            const attacking = s === 'attack' && t > 0.25 && t < 0.6, hurt = s === 'hurt' && t < 0.5, jump = s === 'jump' && t < 0.8;
            this.moved += speed * dt * 4;
            this.height = jump ? Math.sin((t / 0.8) * Math.PI) * 18 : 0;
            Object.assign(q, {
                life_time: this.life, delta_time: dt, time_stamp: this.life * 20, modified_move_speed: speed, ground_speed: speed * 4.3, modified_distance_moved: this.moved, walk_distance: this.moved, is_moving: still ? 0 : 1,
                vertical_speed: jump ? Math.cos((t / 0.8) * Math.PI) * 7 : 0, is_on_ground: s === 'fly' || jump || floats || swims || s === 'swim' ? 0 : 1, is_in_water: swims || s === 'swim' ? 1 : 0, is_in_water_or_rain: swims || s === 'swim' ? 1 : 0, is_in_contact_with_water: swims || s === 'swim' ? 1 : 0,
                swim_amount: s === 'swim' ? 1 : 0, is_swimming: s === 'swim' ? 1 : 0, is_alive: s === 'death' ? 0 : 1, health: s === 'death' ? 0 : p.health || 20, max_health: p.health || 20, death_ticks: s === 'death' ? t * 20 : 0, hurt_time: hurt ? (0.5 - t) * 20 : 0,
                is_sitting: s === 'sit' ? 1 : 0, is_sleeping: s === 'sleep' ? 1 : 0, is_dancing: s === 'dance' ? 1 : 0, is_sprinting: s === 'run' ? 1 : 0, is_gliding: 0, is_baby: this.baby ? 1 : 0, has_target: s === 'attack' || s === 'run' ? 1 : 0, is_angry: s === 'attack' ? 1 : 0, is_delayed_attacking: attacking ? 1 : 0,
                target_x_rotation: s === 'sleep' || s === 'death' ? 0 : this.look[0], target_y_rotation: s === 'sleep' || s === 'death' ? 0 : this.look[1], head_x_rotation: () => this.look[0], head_y_rotation: () => this.look[1], body_y_rotation: 0, body_x_rotation: 0,
                variant: this.variant, mark_variant: this.variant, skin_id: this.variant, is_tamed: this.tamed || s === 'sit' ? 1 : 0, time_of_day: s === 'sleep' ? 0.75 : 0.25, camera_rotation: i => (this.camera || [20, 180])[i | 0] || 0,
                position: () => 0, position_delta: i => (i === 2 ? -speed * 0.2 : 0), scale: 1, distance_from_camera: 5, model_scale: 1, actor_count: 1, frame_alpha: 1
            });
            v.attack_time = attacking ? (t - 0.25) / 0.35 : 0;
            v.gliding_speed_value = 1;
        }

        test(f) { try { return truth(f(this.context)); } catch (e) { return false; } }
        weigh(f) { if (!f) return 1; try { const v = f(this.context); return typeof v === 'number' ? (isFinite(v) ? v : 0) : v ? 1 : 0; } catch (e) { return 0; } }

        update(seconds) {
            const dt = clamp(seconds * this.speed, 0, 0.1);
            this.life += dt; this.clock += dt;
            const again = AGAIN[this.situation];
            if (again && this.clock > again) { if (this.situation === 'spawn' || this.situation === 'death') { this.restart(); } this.clock = 0; }
            this.dt = dt;
            this.queries(dt);
            const c = this.context;
            for (const f of this.pre) try { f(c); } catch (e) { /* the game skips it, too */ }
            const pose = new Map();
            if (this.solo) { this.play(this.solo, 1, pose, this.soloRun = this.soloRun && this.soloRun.name === this.solo ? this.soloRun : { name: this.solo, t: 0, done: false }); if (this.soloRun.done) this.soloRun.wait = (this.soloRun.wait || 0) + dt; if (this.soloRun.wait > 0.6) this.soloRun = null; } else for (const a of this.animate) {
                const w = this.weigh(a.when);
                if (this.controllers.has(a.name)) this.steer(this.controllers.get(a.name), w, pose);
                else if (w || !a.run.done) this.play(a.name, w, pose, a.run);
            }
            this.pose = pose;
        }

        enter(c, name) {
            const state = c.states[name];
            if (!state) return;
            if (c.state) { for (const f of c.states[c.state.name].exit) this.weigh(f); if (c.states[c.state.name].blend) c.last = Object.assign(c.state, { left: 1, blend: c.states[c.state.name].blend }); }
            c.state = { name, t: 0, runs: state.animations.map(() => ({ t: 0, done: false })) };
            for (const f of state.entry) this.weigh(f);
        }

        steer(c, weight, pose) {
            const q = this.context.query;
            if (!c.state) this.enter(c, c.initial);
            if (!c.state) return;
            c.state.t += this.dt;
            // nobody wants to wait for the little moments when they asked to see them
            if (/\.idle_moments$/.test(c.id) && c.state.name === 'default' && this.situation === 'action') c.state.t += 60;
            q.state_time = c.state.t;
            q.all_animations_finished = c.state.runs.every(r => r.done) ? 1 : 0;
            q.any_animation_finished = c.state.runs.some(r => r.done) ? 1 : 0;
            for (const t of c.states[c.state.name].transitions) if (c.states[t.to] && this.test(t.when)) { this.enter(c, t.to); q.state_time = 0; break; }
            let fade = 1;
            if (c.last) {
                c.last.left -= this.dt / c.last.blend;
                if (c.last.left <= 0) c.last = null; else { fade = 1 - c.last.left; const old = c.states[c.last.name]; old.animations.forEach((a, i) => this.play(a.name, this.weigh(a.when) * weight * (1 - fade), pose, c.last.runs[i])); }
            }
            c.states[c.state.name].animations.forEach((a, i) => this.play(a.name, this.weigh(a.when) * weight * fade, pose, c.state.runs[i]));
        }

        play(name, weight, pose, run) {
            const a = this.clips.get(name), q = this.context.query;
            if (!a) { run.done = true; return; }
            q.anim_time = run.t;
            const next = a.time ? this.weigh(a.time) : run.t + this.dt;
            run.t = isFinite(next) ? next : 0;
            if (a.length && run.t >= a.length) { run.done = true; if (a.loop) run.t %= a.length; else if (a.hold) run.t = a.length; else if (!a.time) return; }
            if (!a.length && !a.loop && !a.hold && !a.time) run.done = true;
            if (!weight) return;
            q.anim_time = run.t;
            const o = [0, 0, 0];
            for (const b of a.bones) {
                let p = pose.get(b.name);
                if (!p) pose.set(b.name, p = { rotation: [0, 0, 0], position: [0, 0, 0], scale: [1, 1, 1] });
                if (b.rotation) { b.rotation(this.context, run.t, o); for (let i = 0; i < 3; i++) p.rotation[i] += o[i] * weight; }
                if (b.position) { b.position(this.context, run.t, o); for (let i = 0; i < 3; i++) p.position[i] += o[i] * weight; }
                if (b.scale) { b.scale(this.context, run.t, o); for (let i = 0; i < 3; i++) p.scale[i] *= 1 + (o[i] - 1) * weight; }
            }
        }

        // ------------------------------------------------ what is seen
        frame() {
            const c = this.context, layers = [], B = D.Bones, done = new Map();
            const size = (this.scale ? this.weigh(this.scale) : 1) * (this.baby ? 0.5 : 1) || 1;
            // the game tips a dead mob over by itself
            const tip = this.situation === 'death' && (!this.plan.kind || this.plan.kind === 'mob') && !this.solo ? Math.min(Math.sqrt(Math.max(0, this.clock * 20 - 0.5) / 20 * 1.6), 1) * 90 : 0;
            const world = B.bone(null, [0, 0, 0], [0, 0, tip], [0, this.height || 0, 0], [size, size, size]);
            const tint = this.situation === 'hurt' && this.clock < 0.5 || this.situation === 'death' && !this.solo ? [1, 0.55, 0.55] : null;
            let shown = null;
            for (const r of this.renders) {
                if (r.when && !this.test(r.when)) continue;
                this.arrays = r.arrays;
                const ref = f => { try { return low(f(c)); } catch (e) { return ''; } };
                const g = this.geometries.get(ref(r.geometry).replace(/^geometry\./, '')), image = this.images.get(ref(r.texture).replace(/^texture\./, ''));
                if (!g || !image) continue;
                if (!done.has(g)) { const m = B.matrices(g.bones, this.pose); for (const [k, v] of m) m.set(k, B.multiply(world, v)); done.set(g, m); }
                let hide = null;
                if (r.parts.length) {
                    hide = new Set();
                    for (const b of g.bones) { let on = true; const n = low(b.name); for (const p of r.parts) if (p.test.test(n)) on = this.test(p.when); if (!on) hide.add(n); }
                }
                layers.push({ quads: g.quads, matrices: done.get(g), image, glow: r.glow, soft: r.soft, hide, tint });
                shown = shown || g;
            }
            const k = this.baby ? 0.5 : 1;
            return { layers, bones: shown ? { list: shown.bones, matrices: done.get(shown) } : null, box: this.plan.width ? [this.plan.width * 16 * k, this.plan.height * 16 * k] : null };
        }
    }

    // ------------------------------------------------------------------ blocks and items: nothing moves
    class Still {
        constructor(o) { Object.assign(this, { situation: 'idle', speed: 1, look: [0, 0], variants: 0 }, o); }
        set() {} restart() {} update() {}
        frame() { return { layers: [{ quads: this.quads, matrices: this.matrices || null, image: this.image, images: this.images, soft: this.soft }], bones: null, box: null }; }
    }
    /** A block and the states it can be in. */
    class Block extends Still {
        constructor(o) {
            super(o);
            this.shapes = new Map(o.model.shapes.map(s => [s.name, { visible: s.visible, bones: s.bones, quads: D.Mesh.quads(s.bones, { box: [16, 16] }) }]));
            this.states = new Map();
            const add = (name, value) => { if (!this.states.has(name)) this.states.set(name, []); const l = this.states.get(name); if (!l.includes(value)) l.push(value); };
            for (const [name, values] of Object.entries(o.states || {})) for (const v of Array.isArray(values) ? values : values && values.values ? Array.from({ length: values.values.max - values.values.min + 1 }, (_, i) => values.values.min + i) : []) add(name, v);
            const texts = [...o.model.perms.map(p => p.when), ...o.model.shapes.flatMap(s => Object.values(s.visible || {}))].filter(t => typeof t === 'string');
            for (const t of texts) for (const m of t.matchAll(/block_state\('([^']+)'\)(?:\s*[!=]=\s*(?:'([^']*)'|(-?\d+|true|false)))?/g)) {
                if (m[2] !== undefined) add(m[1], m[2]); else if (m[3] !== undefined && /^-?\d/.test(m[3])) add(m[1], +m[3]); else { add(m[1], false); add(m[1], true); }
            }
            const first = { 'minecraft:cardinal_direction': 'north', 'minecraft:facing_direction': 'north', 'minecraft:block_face': 'up', 'minecraft:vertical_half': 'bottom' };
            for (const [name, v] of Object.entries(first)) { const l = this.states.get(name); if (l && !l.includes(v)) l.unshift(v); }
            this.state = {};
            for (const [name, l] of this.states) this.state[name] = first[name] !== undefined ? first[name] : l[0];
        }
        frame() {
            const c = { query: { block_state: n => this.state[n] }, variable: {}, temp: {} }, is = t => truth(D.Molang.evaluate(t, c));
            let shape = this.shapes.get('') || [...this.shapes.values()][0], turn = null;
            for (const p of this.model.perms) if (!p.when || is(p.when)) { if (p.shape !== null && this.shapes.has(p.shape)) shape = this.shapes.get(p.shape); if (p.turn) turn = p.turn; }
            if (!shape) return { layers: [], bones: null, box: null };
            const m = D.Bones.matrices(shape.bones), world = turn ? D.Bones.bone(null, [0, 8, 0], turn) : null;
            if (world) for (const [k, v] of m) m.set(k, D.Bones.multiply(world, v));
            const hide = new Set(Object.entries(shape.visible || {}).filter(([, w]) => w === false || (typeof w === 'string' && !is(w))).map(([b]) => low(b)));
            return { layers: [{ quads: shape.quads, matrices: m, images: this.images, soft: this.soft, hide }], bones: null, box: null };
        }
    }

    /** A flat picture as the game holds it: one pixel thick. */
    function extrude(img) {
        const { width: w, height: h, data } = img, out = [], k = 16 / Math.max(w, h), solid = (x, y) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] > 99;
        const X = x => 8 - x * k, Y = y => 16 - y * k, z0 = -0.5, z1 = 0.5;
        const add = (corners, uv, normal, light) => out.push({ bone: 'item', corners, uv, normal, light, material: null, thin: false });
        const full = [[0, 0], [1, 0], [1, 1], [0, 1]];
        add([[X(0), Y(0), z0], [X(w), Y(0), z0], [X(w), Y(h), z0], [X(0), Y(h), z0]], full, [0, 0, -1], 0.86);
        add([[X(0), Y(0), z1], [X(w), Y(0), z1], [X(w), Y(h), z1], [X(0), Y(h), z1]], full, [0, 0, 1], 0.86);
        if (w * h <= 64 * 64) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            if (!solid(x, y)) continue;
            const u = [[(x + 0.25) / w, (y + 0.25) / h], [(x + 0.75) / w, (y + 0.25) / h], [(x + 0.75) / w, (y + 0.75) / h], [(x + 0.25) / w, (y + 0.75) / h]], a = X(x), b = X(x + 1), t = Y(y), d = Y(y + 1);
            if (!solid(x - 1, y)) add([[a, t, z1], [a, t, z0], [a, d, z0], [a, d, z1]], u, [1, 0, 0], 0.72);
            if (!solid(x + 1, y)) add([[b, t, z0], [b, t, z1], [b, d, z1], [b, d, z0]], u, [-1, 0, 0], 0.72);
            if (!solid(x, y - 1)) add([[a, t, z1], [b, t, z1], [b, t, z0], [a, t, z0]], u, [0, 1, 0], 1);
            if (!solid(x, y + 1)) add([[a, d, z0], [b, d, z0], [b, d, z1], [a, d, z1]], u, [0, -1, 0], 0.56);
        }
        return out;
    }

    // ------------------------------------------------------------------ from the pack writer
    const ball = () => { const data = new Uint8ClampedArray(16 * 16 * 4); for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (Math.hypot(x - 7.5, y - 7.5) < 6) data.set([232, 240, 246, 255], (y * 16 + x) * 4); return { width: 16, height: 16, data }; };
    async function entity(project, e) {
        const r = await project.entity(e), images = new Map();
        for (const t of r.look.textures) {
            const m = /^assets\/([^/]+)\/textures\/(.+)\.png$/.exec(t.source || '');
            let img = m && await project.art.picture(m[1] + ':' + m[2]) ? await project.art.image(m[1] + ':' + m[2]) : null;
            if (!img) img = r.stand ? ball() : t.key === 'default' ? D.Art.plain('#9aa0a6', 64) : { width: 1, height: 1, data: new Uint8ClampedArray(4) };
            images.set(low(t.key), img);
        }
        const actor = new Entity({ look: r.look, plan: Object.assign({}, r.plan, { kind: r.rec.kind }), images, title: r.id });
        actor.runSpeed = r.rig.runSpeed || 0.6;
        actor.result = r;
        return actor;
    }
    async function block(project, b) {
        const r = await project.block(b), images = {};
        for (const [name, ref] of Object.entries(r.model.textures)) images[name] = await project.art.image(ref);
        images['*'] = Object.values(images)[0] || D.Art.plain('#9aa0a6');
        const d = r.block['minecraft:block'].description, actor = new Block({ kind: 'block', model: r.model, images, soft: r.model.soft, states: d.states, title: r.id });
        actor.result = r;
        return actor;
    }
    async function iconOf(project, key) {
        const file = key && project.art.items.get(key), bytes = file && project.art.files.get(file.textures + '.png');
        return bytes ? D.Png.decode(bytes).catch(() => null) : null;
    }
    async function item(project, i) {
        const r = await project.build(i), icon = await iconOf(project, r.icon);
        let actor = null;
        if (r.preview) { const bytes = project.art.files.get(r.preview.texture + '.png'), image = bytes && await D.Png.decode(bytes).catch(() => null); if (image) actor = new Still({ kind: 'item', quads: D.Mesh.quads(r.preview.bones, { box: r.preview.box }), matrices: D.Bones.matrices(r.preview.bones), image }); }
        if (!actor) { const image = icon || D.Art.plain('#b9bec7'); actor = new Still({ kind: 'item', quads: extrude(image), image, flat: true }); }
        actor.icon = icon; actor.result = r; actor.title = r.id;
        return actor;
    }

    /** Draws one moment without WebGL -> { width, height, data }. */
    function picture(actor, { width = 160, height = 160, turn, at = 0.6, smooth = 2 } = {}) {
        for (let t = 0; t < at; t += 0.05) actor.update(0.05);
        const { layers } = actor.frame();
        return D.Mesh.draw(layers.map(l => Object.assign({}, l, { cull: false })), { width, height, smooth, turn: turn || (actor.flat ? [0, Math.PI] : actor.kind === 'entity' ? [0.32, Math.PI + 0.62] : [Math.PI / 6, Math.PI + 0.78]) });
    }

    return { entity, block, item, picture, Entity, Block, Still, clip, extrude };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { Actor };
else if (typeof self !== 'undefined') self.Actor = Actor;
