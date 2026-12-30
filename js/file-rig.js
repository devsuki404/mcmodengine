/**
 * Rigs from model and animation files: GeckoLib / AzureLib, Bedrock geometry (old and new format), and models the
 * older readers in js/model-converter.js already turned into Bedrock bones.
 *
 * GeckoLib files are close to Bedrock files, but not the same: easings have to be turned into keyframes, a missing
 * "loop" means "once", vectors may be wrapped in objects, and Molang may use values that only exist on Java.
 */

const FileRig = (() => {
    const num = (n, d = 4) => { const k = 10 ** d, r = Math.round(n * k) / k; return Object.is(r, -0) ? 0 : r; };
    const isNum = v => typeof v === 'number' && Number.isFinite(v);
    const vec3 = (v, d = 0) => (Array.isArray(v) ? [0, 1, 2].map(i => { const n = Number(v[i]); return Number.isFinite(n) ? n : d; }) : isNum(v) ? [v, v, v] : [d, d, d]);

    /** Lenient JSON: comments and trailing commas are common in hand-edited files. */
    function parse(text) {
        if (typeof text !== 'string') return text;
        try { return JSON.parse(text); } catch (e) { /* try again without comments */ }
        const clean = text.replace(/^\uFEFF/, '').replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, m => (m[0] === '"' ? m : '')).replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, m => (m[0] === '"' ? m : ''));
        return JSON.parse(clean);
    }

    // ------------------------------------------------------------------ geometry
    /** Every geometry in a file: [{ identifier, texture_width, texture_height, bones, ... }]. */
    function geometries(source) {
        const json = parse(source);
        if (!json || typeof json !== 'object') return [];
        const out = [];
        if (Array.isArray(json['minecraft:geometry'])) {
            for (const g of json['minecraft:geometry']) { const d = g.description || {}; out.push(clean(Object.assign({}, d, { bones: g.bones }))); }
        } else if (Array.isArray(json.bones)) out.push(clean(json));
        else {
            // 1.8 / 1.10 style: "geometry.name" or "geometry.name:geometry.parent"
            const old = Object.entries(json).filter(([k, v]) => /^geometry\./.test(k) && v && typeof v === 'object');
            const byName = new Map(old.map(([k, v]) => [k.split(':')[0], { v, parent: k.split(':')[1] }]));
            const bonesOf = (name, depth = 0) => {
                const g = byName.get(name);
                if (!g || depth > 8) return [];
                const base = g.parent ? bonesOf(g.parent, depth + 1) : [], own = g.v.bones || [];
                const list = base.map(b => { const o = own.find(q => q.name === b.name); return o ? (o.reset ? o : Object.assign({}, b, o, { cubes: [...(b.cubes || []), ...(o.cubes || [])] })) : b; });
                return [...list, ...own.filter(o => !base.some(b => b.name === o.name))];
            };
            for (const [name, g] of byName) out.push(clean({ identifier: name, texture_width: g.v.texturewidth || g.v.texture_width, texture_height: g.v.textureheight || g.v.texture_height, visible_bounds_width: g.v.visible_bounds_width, visible_bounds_height: g.v.visible_bounds_height, visible_bounds_offset: g.v.visible_bounds_offset, bones: bonesOf(name) }));
        }
        return out.filter(g => g.bones.length);
    }

    const FACES = ['north', 'east', 'south', 'west', 'up', 'down'];

    function clean(g) {
        const out = { identifier: g.identifier || 'geometry.model', texture_width: Number(g.texture_width || g.texturewidth) || 64, texture_height: Number(g.texture_height || g.textureheight) || 64, bones: [] };
        for (const k of ['visible_bounds_width', 'visible_bounds_height']) if (isNum(g[k]) && g[k] > 0) out[k] = g[k];
        if (Array.isArray(g.visible_bounds_offset)) out.visible_bounds_offset = vec3(g.visible_bounds_offset);
        const names = new Map(), rename = new Map();
        for (const b of g.bones || []) {
            if (!b || typeof b !== 'object') continue;
            let name = String(b.name || 'bone').trim() || 'bone';
            for (let i = 2, base = name; names.has(name.toLowerCase()); i++) name = base + '_' + i;
            names.set(name.toLowerCase(), name);
            if (!rename.has(b.name)) rename.set(b.name, name);
            const o = { name };
            if (b.parent) o.parent = b.parent;
            o.pivot = vec3(b.pivot).map(v => num(v));
            const r = b.rotation || b.bind_pose_rotation;
            if (Array.isArray(r) && r.some(v => Number(v))) o.rotation = vec3(r).map(v => num(v));
            if (b.mirror === true) o.mirror = true;
            if (isNum(b.inflate) && b.inflate) o.inflate = b.inflate;
            const cubes = (b.cubes || []).map(c => cube(c)).filter(Boolean);
            if (cubes.length) o.cubes = cubes;
            if (b.locators && typeof b.locators === 'object' && !Array.isArray(b.locators)) {
                const loc = {};
                for (const [k, v] of Object.entries(b.locators)) { if (Array.isArray(v)) loc[k] = vec3(v); else if (v && Array.isArray(v.offset)) loc[k] = Object.assign({ offset: vec3(v.offset) }, Array.isArray(v.rotation) ? { rotation: vec3(v.rotation) } : {}); }
                if (Object.keys(loc).length) o.locators = loc;
            }
            if (b.poly_mesh) o.poly_mesh = b.poly_mesh;
            out.bones.push(o);
        }
        for (const b of out.bones) {
            if (!b.parent) continue;
            const p = rename.get(b.parent) || names.get(String(b.parent).toLowerCase());
            if (p && p !== b.name) b.parent = p; else delete b.parent;
        }
        // a loop of parents would hang the game
        const by = new Map(out.bones.map(b => [b.name, b]));
        for (const b of out.bones) { const seen = new Set([b.name]); for (let p = by.get(b.parent); p; p = by.get(p.parent)) { if (seen.has(p.name)) { delete b.parent; break; } seen.add(p.name); } }
        return out;
    }

    function cube(c) {
        if (!c || !Array.isArray(c.origin) || !Array.isArray(c.size)) return null;
        const o = { origin: vec3(c.origin).map(v => num(v, 5)), size: vec3(c.size).map(v => num(v, 5)) };
        if (Array.isArray(c.rotation) && c.rotation.some(v => Number(v))) { o.pivot = vec3(c.pivot || [0, 0, 0]); o.rotation = vec3(c.rotation); }
        if (isNum(c.inflate) && c.inflate) o.inflate = c.inflate;
        if (typeof c.mirror === 'boolean') o.mirror = c.mirror;
        if (Array.isArray(c.uv)) o.uv = [Number(c.uv[0]) || 0, Number(c.uv[1]) || 0];
        else if (c.uv && typeof c.uv === 'object') {
            const uv = {};
            for (const f of FACES) { const q = c.uv[f]; if (q && Array.isArray(q.uv)) { uv[f] = { uv: q.uv.slice(0, 2).map(Number) }; if (Array.isArray(q.uv_size)) uv[f].uv_size = q.uv_size.slice(0, 2).map(Number); } }
            o.uv = Object.keys(uv).length ? uv : [0, 0];
        } else o.uv = [0, 0];
        return o;
    }

    // ------------------------------------------------------------------ easings
    const PI = Math.PI;
    const IN = {
        sine: t => 1 - Math.cos(t * PI / 2), quad: t => t * t, cubic: t => t ** 3, quart: t => t ** 4, quint: t => t ** 5,
        expo: t => (t === 0 ? 0 : 2 ** (10 * t - 10)), circ: t => 1 - Math.sqrt(1 - t * t),
        back: (t, a) => { const s = isNum(a) ? a * 1.70158 : 1.70158; return t * t * ((s + 1) * t - s); },
        elastic: (t, a) => { const n = isNum(a) ? a : 1; return 1 - Math.cos(t * PI / 2) ** 3 * Math.cos(t * n * PI); },
        bounce: (t, a) => { const n = isNum(a) ? a : 0.5; const f = x => Math.min(7.5625 * x * x, 30.25 * n * (x - 6 / 11) ** 2 + 1 - n, 121 * n * n * (x - 9 / 11) ** 2 + 1 - n * n, 484 * n ** 3 * (x - 10.5 / 11) ** 2 + 1 - n ** 3); return f(t); }
    };
    /** Easing curve by its GeckoLib name, or null for a straight line. */
    function easing(name, args) {
        const n = String(name || 'linear').toLowerCase(), a = Array.isArray(args) ? args[0] : args;
        if (n === 'linear' || n === 'catmullrom') return null;
        if (n === 'step') { const k = Math.max(isNum(a) ? Math.round(a) : 2, 1); return t => (t >= 1 ? 1 : Math.min(Math.floor(t * k), k - 1) / k); }
        const m = /^ease(inout|in|out)([a-z]+)$/.exec(n), f = m && IN[m[2]];
        if (!f) return null;
        if (m[1] === 'in') return t => f(t, a);
        if (m[1] === 'out') return t => 1 - f(1 - t, a);
        return t => (t < 0.5 ? f(t * 2, a) / 2 : 1 - f((1 - t) * 2, a) / 2);
    }
    const steps = n => (/elastic|bounce/i.test(n) ? 24 : /expo|circ|back|quint|quart/i.test(n) ? 12 : 8);

    // ------------------------------------------------------------------ animations
    /** Values Molang knows on Bedrock. Anything else in a file came from the mod's own code. */
    const KNOWN = /^(anim_time|life_time|delta_time|ground_speed|modified_move_speed|modified_distance_moved|vertical_speed|yaw_speed|body_[xy]_rotation|head_[xy]_rotation|target_[xy]_rotation|is_[a-z_]+|has_target|has_rider|health|max_health|hurt_time|time_of_day|time_stamp|moon_phase|distance_from_camera|variant|mark_variant|swell_amount|frame_alpha|key_frame_lerp_time|all_animations_finished|any_animation_finished|state_time|model_scale|actor_count|position|position_delta|walk_distance|get_actor_info_id|limb_swing|limb_swing_amount)$/;
    function molang(text) {
        let s = String(text).trim();
        if (s === '') return 0;
        if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return Number(s);
        s = s.replace(/\bMath\./g, 'math.').replace(/\bQuery\./gi, 'query.').replace(/\bq\./g, 'query.').replace(/\bvariable\.|\bv\./gi, 'variable.').replace(/\bt(emp)?\./g, 'temp.').replace(/\bc(ontext)?\./g, 'context.');
        s = s.replace(/query\.([a-zA-Z_0-9]+)(\s*\([^()]*\))?/g, (m, name, args) => {
            if (name === 'limb_swing') return 'variable.limb_swing';
            if (name === 'limb_swing_amount') return 'variable.limb_amount';
            return KNOWN.test(name) ? 'query.' + name + (args || '') : '0';
        });
        // variables the file sets itself stay, all others were filled in by Java code
        const own = new Set([...s.matchAll(/variable\.(\w+)\s*=(?!=)/g)].map(m => m[1]));
        s = s.replace(/variable\.(\w+)/g, (m, name) => (own.has(name) || /^(limb_swing|limb_amount|age|ticks|attack_time)$/.test(name) ? m : '0')).replace(/context\.\w+/g, '0');
        // stray words in broken files ("NaN", or an easing name typed into a value) would make Bedrock drop the animation
        s = s.replace(/'[^']*'|(?<![\w.])[A-Za-z_]\w*(?!\w|\s*[.(])/g, w => (w[0] === "'" || /^(true|false|this|return|loop|break|continue)$/i.test(w) ? w : '0'));
        return /^0$/.test(s.trim()) ? 0 : s;
    }
    const value = v => (typeof v === 'string' ? molang(v) : isNum(v) ? num(v) : 0);
    const vector = v => {
        if (v && typeof v === 'object' && !Array.isArray(v)) v = v.vector !== undefined ? v.vector : v.post !== undefined ? v.post : v.pre;
        if (v && typeof v === 'object' && !Array.isArray(v)) return vector(v);
        if (Array.isArray(v)) return [0, 1, 2].map(i => value(v[i]));
        const s = value(v === undefined ? 0 : v);
        return [s, s, s];
    };
    const time = t => { const s = String(num(t)); return s.includes('.') ? s : s + '.0'; };

    /** One channel of one bone, with easings written out as keyframes. */
    function channel(c, notes) {
        if (c === null || c === undefined) return null;
        if (typeof c !== 'object' || Array.isArray(c)) return typeof c === 'number' || typeof c === 'string' ? uniform(vector(c)) : vector(c);
        if (c.vector !== undefined) return vector(c.vector);
        const keys = Object.keys(c).filter(k => Number.isFinite(parseFloat(k))).sort((a, b) => parseFloat(a) - parseFloat(b));
        if (!keys.length) return c.post !== undefined || c.pre !== undefined ? vector(c) : null;
        const out = {};
        let last = null;
        for (const k of keys) {
            const f = c[k], t = Math.max(parseFloat(k), 0);
            const plain = f && typeof f === 'object' && !Array.isArray(f) ? f : { vector: f };
            const post = vector(plain.post !== undefined ? plain.post : plain.vector !== undefined ? plain.vector : plain.pre), pre = plain.pre !== undefined ? vector(plain.pre) : post;
            const name = plain.easing || (plain.post && plain.post.easing) || (plain.lerp_mode === 'step' ? 'step' : null);
            if (last && name) {
                const e = easing(name, plain.easingArgs || (plain.post && plain.post.easingArgs));
                const flat = last.value.every(isNum) && pre.every(isNum);
                if (e && !flat) notes.add('easing on a formula');
                if (e && flat && last.value.some((v, i) => v !== pre[i])) {
                    if (/^step$/i.test(name)) {
                        let was = 0;
                        for (let i = 1; i <= 64; i++) { const p = i / 64, q = e(p); if (q !== was && p < 1) { const at = last.t + (t - last.t) * p, mix = x => last.value.map((v, j) => num(v + (pre[j] - v) * x)); out[time(at)] = { pre: mix(was), post: mix(q) }; was = q; } }
                        if (was !== 1) out[time(t)] = { pre: last.value.map((v, j) => num(v + (pre[j] - v) * was)), post };
                    } else {
                        const n = Math.max(2, Math.min(steps(name), Math.ceil((t - last.t) * 40)));
                        for (let i = 1; i < n; i++) { const p = i / n; out[time(last.t + (t - last.t) * p)] = last.value.map((v, j) => num(v + (pre[j] - v) * e(p))); }
                    }
                }
            }
            if (!out[time(t)]) {
                const same = pre.every((v, i) => v === post[i]);
                if (plain.lerp_mode === 'catmullrom' || /^catmullrom$/i.test(name || '')) out[time(t)] = Object.assign(same ? {} : { pre }, { post, lerp_mode: 'catmullrom' });
                else out[time(t)] = same ? post : { pre, post };
            }
            last = { t, value: post };
        }
        return Object.keys(out).length === 1 && Array.isArray(Object.values(out)[0]) && parseFloat(keys[0]) === 0 ? Object.values(out)[0] : out;
    }
    const uniform = v => (v[0] === v[1] && v[1] === v[2] ? [v[0], v[0], v[0]] : v);

    /** { name: { loop, length, bones } } of an animation file. */
    function animations(source, notes = new Set()) {
        const json = parse(source), list = json && json.animations;
        if (!list || typeof list !== 'object') return {};
        const out = {};
        for (const [name, a] of Object.entries(list)) {
            if (!a || typeof a !== 'object') continue;
            const bones = {};
            let end = 0;
            const seen = c => { if (c && typeof c === 'object' && !Array.isArray(c)) for (const t of Object.keys(c)) end = Math.max(end, parseFloat(t) || 0); };
            for (const [bone, b] of Object.entries(a.bones || {})) {
                if (!b || typeof b !== 'object') continue;
                const o = {};
                for (const ch of ['rotation', 'position', 'scale']) { const v = channel(b[ch], notes); if (v) { o[ch] = v; seen(v); } }
                if (b.relative_to && b.relative_to.rotation === 'entity') o.relative_to = { rotation: 'entity' };
                if (Object.keys(o).length) bones[bone] = o;
            }
            const raw = a.loop, loop = raw === true || raw === 'true' || raw === 'loop' ? true : raw === 'hold_on_last_frame' ? 'hold_on_last_frame' : false;
            const length = isNum(Number(a.animation_length)) && Number(a.animation_length) > 0 ? num(Number(a.animation_length)) : end || null;
            out[name] = { loop, length, bones };
            if (a.anim_time_update) out[name].time = molang(a.anim_time_update);
            if (a.sound_effects || a.particle_effects) notes.add('sound or particle keyframes');
        }
        return out;
    }

    // ------------------------------------------------------------------ rig
    const words = name => String(name).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

    /** Short, unique names: "animation.glow_bug.fly" -> "fly". */
    function shortNames(names) {
        const parts = names.map(n => n.split('.').map(words).filter(Boolean)), out = new Map(), taken = new Set();
        parts.forEach((p, i) => {
            let id = p[p.length - 1] || 'clip';
            // "idle.body" and "walk.body": the last word alone says nothing
            if (parts.some((q, j) => j !== i && q[q.length - 1] === id) && p.length > 1) id = p[p.length - 2] + '_' + id;
            if (/^\d/.test(id)) id = 'clip_' + id;
            for (let k = 2, base = id; taken.has(id); k++) id = base + '_' + k;
            taken.add(id);
            out.set(names[i], id);
        });
        return out;
    }

    /**
     * A rig from files.
     * options: { kind, geometries: [{ key, geometry, when }], animations: {name: ...}, textures: { key: path },
     *            texture, variants: [{ name, texture }], glow: key, controllers, formulas, variables, roleOf(name), scale }
     */
    function build(o) {
        const notes = [...(o.notes || [])], rig = {
            source: o.source || 'files', kind: o.kind || 'mob', living: true, models: [], geometries: {}, textures: Object.assign({}, o.textures), passes: [], variants: o.variants || [],
            scale: { adult: 1, baby: 1, depends: false }, variables: (o.variables || []).slice(), animations: Object.assign({}, o.formulas), clips: [], actions: (o.actions || []).slice(), controllers: [], runSpeed: o.runSpeed || 0.6, held: false, armor: false, shadow: 0.5, notes
        };
        if (o.scale) rig.scale = o.scale;
        const allBones = new Set();
        for (const g of o.geometries) {
            const geometry = o.boundsOf ? Object.assign({}, g.geometry, o.boundsOf(g.geometry.bones)) : g.geometry;
            rig.models.push({ key: g.key, name: g.geometry.identifier || g.key, layer: false, when: g.when || null });
            rig.geometries[g.key] = geometry;
            for (const b of geometry.bones) allBones.add(b.name);
        }
        const names = Object.keys(o.animations || {}), short = shortNames(names);
        const real = new Map([...allBones].map(b => [b.toLowerCase(), b]));
        const controlled = new Set((o.controllers || []).flatMap(c => c.states.flatMap(s => s.steps.map(q => q.clip))));
        for (const name of names) {
            const a = o.animations[name], bones = {};
            for (const [b, v] of Object.entries(a.bones)) if (real.has(b.toLowerCase())) bones[real.get(b.toLowerCase())] = v;
            if (!Object.keys(bones).length) continue;
            const id = short.get(name);
            rig.clips.push({ id, name: id, full: name, model: 'default', def: bones, loop: a.loop, length: a.length, when: null, role: o.roleOf ? o.roleOf(id) : 'other', time: a.time || null, controlled: controlled.has(name) || undefined });
        }
        for (const c of o.controllers || []) {
            const states = c.states.map(s => { const steps = s.steps.map(q => ({ clip: short.get(q.clip), loop: q.loop })).filter(q => rig.clips.some(k => k.id === q.clip)); return Object.assign({}, s, { steps, role: steps.length ? (rig.clips.find(k => k.id === steps[0].clip) || {}).role : null }); }).filter(s => s.steps.length);
            if (states.length) rig.controllers.push(Object.assign({}, c, { name: words(c.name) || 'controller', states }));
            // "thenLoop" in the code decides, not the file
            for (const s of states) for (const q of s.steps) if (q.loop !== undefined && q.loop !== null) { const k = rig.clips.find(x => x.id === q.clip); if (k) k.loop = q.loop; }
        }
        const main = 'Texture.' + (o.texture || 'default');
        let texture = main;
        const arrays = { textures: {}, geometries: {} };
        if (rig.variants.length > 1) { arrays.textures['Array.skins'] = rig.variants.map(v => 'Texture.' + v.key); texture = 'Array.skins[query.variant]'; }
        const geometry = rig.models.length > 1 ? rig.models.slice(1).reduceRight((rest, m) => '(' + m.when + ') ? Geometry.' + m.key + ' : ' + (/\?/.test(rest) ? '(' + rest + ')' : rest), 'Geometry.' + rig.models[0].key) : 'Geometry.default';
        rig.passes.push({ id: 'base', kind: o.translucent ? 'translucent' : 'base', geometry, texture: o.textureText || texture, arrays: o.textureArrays ? { textures: o.textureArrays, geometries: {} } : arrays, when: null, visibility: o.visibility || [] });
        if (o.glow) rig.passes.push({ id: 'glow', kind: 'glow', geometry, texture: 'Texture.' + o.glow, arrays: { textures: {}, geometries: {} }, when: null, visibility: [] });
        rig.held = [...allBones].some(b => /^(right|left)_?(item|hand_?item)$/i.test(b));
        // formulas in the files may use what the client entity has to provide
        const text = JSON.stringify(rig.clips.map(c => c.def));
        void text;
        return rig;
    }

    return { parse, geometries, animations, build, clean, easing, molang, shortNames };
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { FileRig };
} else if (typeof self !== 'undefined') {
    self.FileRig = FileRig;
}
