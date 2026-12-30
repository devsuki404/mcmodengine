/**
 * Builds the resource-pack side of a mob (geometry, animations, animation controllers, render controllers and the
 * client entity) from a rig and the user's choices. The pack writer saves exactly these objects and the 3D preview
 * plays exactly these objects, so what you see is what you get.
 *
 * A rig comes from js/java-convert.js (read from the mod's code) or js/file-rig.js (GeckoLib, Tabula and other files).
 */

/* global AnimationPresets, Molang */
const BedrockEntity = (() => {
    const Presets = typeof AnimationPresets !== 'undefined' ? AnimationPresets : require('./animation-presets.js').AnimationPresets;

    const value = (text, context) => (typeof Molang !== 'undefined' ? Molang : require('./molang.js').Molang).evaluate(text, context);

    const num = (n, d = 4) => { const k = 10 ** d, r = Math.round(n * k) / k; return Object.is(r, -0) ? 0 : r; };
    const clone = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
    const paren = s => (/[?<>=]|&&|\|\||[+\-*/] /.test(String(s)) ? '(' + s + ')' : String(s));
    const both = (a, b) => (!a ? b || null : !b ? a : [a, b].map(s => (/\?|\|\|/.test(s) ? '(' + s + ')' : s)).join(' && '));

    /** Variables that are kept up to date when something uses them. */
    const HELPERS = {
        ticks: { pre: 'math.min(query.delta_time * 20, 5)' },
        blend: { pre: 'math.min(query.delta_time * 7, 1)' },
        age: { pre: 'query.life_time * 20' },
        limb_amount: { pre: 'math.min(query.modified_move_speed, 1)' },
        limb_swing: { init: '0', pre: 'variable.limb_swing + variable.limb_amount * variable.ticks' },
        is_moving: { pre: 'query.modified_move_speed > 0.05' },
        is_running: { pre: 'query.modified_move_speed > {run}' },
        is_flying: { pre: '!query.is_on_ground && !query.is_in_water' },
        is_airborne: { pre: '!query.is_on_ground && !query.is_in_water && math.abs(query.vertical_speed) > 0.5' },
        act_attack: { pre: 'variable.attack_time > 0' }
    };
    /** Set by the game itself. */
    const ENGINE = new Set(['attack_time', 'gliding_speed_value', 'is_holding_left', 'is_holding_right', 'charge_amount']);

    /** Everything a mob can be given an animation for, in the order the page lists them. */
    const ROLES = [
        { id: 'idle', name: 'Idle' }, { id: 'walk', name: 'Walk' }, { id: 'run', name: 'Run' }, { id: 'fly', name: 'Fly' }, { id: 'swim', name: 'Swim' },
        { id: 'attack', name: 'Attack' }, { id: 'hurt', name: 'Hurt' }, { id: 'death', name: 'Death' }, { id: 'look', name: 'Head follows target' },
        { id: 'action', name: 'Little idle moments' }, { id: 'sit', name: 'Sit' }, { id: 'sleep', name: 'Sleep' }, { id: 'jump', name: 'Jump' }, { id: 'spawn', name: 'Spawn' }, { id: 'dance', name: 'Dance' }
    ];
    /** Conditions for situations, most important first. */
    const WHEN = { sleep: 'query.is_sleeping', sit: 'query.is_sitting', dance: 'query.is_dancing', swim: 'query.is_in_water', fly: 'variable.is_flying', jump: 'variable.is_airborne', run: 'variable.is_running', walk: 'variable.is_moving' };
    const MODES = ['sleep', 'sit', 'dance', 'swim', 'fly', 'run'];
    const IDLE_POOL = new Set(['stand', 'eat', 'rest', 'groom', 'call', 'dig', 'curl', 'fidget']);
    const CALM = 'query.is_alive && !variable.is_moving && !query.has_target && !query.is_sleeping && !query.is_sitting';

    class Builder {
        constructor({ ns, id, rig, settings = {}, hint = {} }) {
            Object.assign(this, { ns, id, rig, hint });
            this.settings = Object.assign({ smooth: true, fill: 'all', animationSpeed: 1, scale: 1, animations: {} }, settings);
            this.full = ns + '.' + id;
            this.animations = {};      // full id -> animation
            this.controllers = {};
            this.names = {};           // short name -> full id
            this.animate = [];
            this.defs = new Map();     // variables added here: name -> { init, pre }
            this.smoothed = new Map();
            this.seated = new Set();   // models that sit by themselves
            this.report = {};          // role -> what is used: { style, name, source }
            this.warnings = [];
            this.stays = Presets.falls((this.settings.animations.death || {}).style) === false;
        }

        build() {
            this.geometry();
            this.models = this.rig.models && this.rig.models.length ? this.rig.models : [{ key: 'default', when: null }];
            this.main = this.models.filter(m => !m.layer && this.rig.geometries[m.key]);
            this.profiles = new Map(this.main.map(m => [m.key, Presets.profile(this.rig.geometries[m.key], this.hint)]));
            this.seated = new Set(this.main.filter(m => this.sitsAlready(m)));
            this.choose();
            this.formulas();
            this.looking();
            this.movementPresets();
            this.clips();
            this.moments();
            this.renderControllers();
            return this.result();
        }

        /** Is this model only on screen while the mob sits? Then it is modelled sitting, and a sitting animation would bend its legs a second time. */
        sitsAlready(m) {
            if (!m.when) return false;
            const own = new Map((this.rig.variables || []).map(v => [v.name, v]));
            const names = new Set(), need = text => { for (const [, n] of String(text).matchAll(/variable\.(\w+)/g)) if (!names.has(n)) { const v = own.get(n) || HELPERS[n]; names.add(n); if (v && v.pre) need(v.pre); } };
            need(m.when);
            const kinds = [...new Set([0, ...[...String(m.when).matchAll(/query\.variant\s*[=!]=\s*(\d+)/g)].map(q => +q[1])])];
            const seen = (sitting, baby, variant) => {
                const c = { query: { is_sitting: sitting, is_baby: baby, variant, is_on_ground: 1, is_alive: 1, is_tamed: 1, health: 20, max_health: 20, delta_time: 0.05, life_time: 0, anim_time: 0 }, variable: {}, temp: {} };
                for (const n of names) c.variable[n] = value(((own.get(n) || HELPERS[n] || {}).init) || 0, c);
                // two seconds are enough for a value that glides from standing to sitting
                for (let i = 0; i < 40; i++) { c.query.life_time += 0.05; for (const n of [...names].reverse()) { const v = own.get(n) || HELPERS[n]; if (v && v.pre) c.variable[n] = value(String(v.pre).replace('{run}', '0.6'), c); } }
                return !!value(m.when, c);
            };
            const some = sitting => kinds.some(k => seen(sitting, 0, k) || seen(sitting, 1, k));
            if (some(0)) return false;
            return some(1) || /sit(s|ting)?$|seated$/i.test(m.key);
        }

        // ------------------------------------------------------------------ geometry
        geometry() {
            const { rig, full } = this, list = [];
            this.geometryNames = {};
            for (const [key, g] of Object.entries(rig.geometries)) {
                const identifier = 'geometry.' + full + (key === 'default' ? '' : '.' + key);
                this.geometryNames[key] = identifier;
                const description = { identifier, texture_width: g.texture_width || 64, texture_height: g.texture_height || 64 };
                for (const k of ['visible_bounds_width', 'visible_bounds_height', 'visible_bounds_offset']) if (g[k] !== undefined) description[k] = g[k];
                const bones = clone(g.bones || []);
                if (this.stays) {
                    // a bone around everything that takes back the turn the game gives every dead mob
                    for (const b of bones) if (!b.parent) b.parent = 'stays_upright';
                    bones.unshift({ name: 'stays_upright', pivot: [0, 0, 0] });
                }
                this.addLocators(bones, key);
                list.push({ description, bones });
            }
            this.geometryFile = { format_version: '1.12.0', 'minecraft:geometry': list };
        }

        /** Where a lead is tied and where held items go. */
        addLocators(bones, key) {
            if (this.hint.kind !== 'mob' && this.hint.kind !== undefined) return;
            const p = Presets.profile({ bones }, this.hint), head = p.heads[0] || p.necks[0] || p.torso;
            if (head && !bones.some(b => b.locators && b.locators.lead)) {
                const box = p.ownBox.get(head.name) || p.subBox.get(head.name);
                if (box) { const b = bones.find(q => q.name === head.name); b.locators = Object.assign({}, b.locators, { lead: [0, num((box.min[1] + box.max[1]) / 2, 2), num((box.min[2] + box.max[2]) / 2, 2)] }); }
            }
            if (!(this.rig.held || this.hint.holdsItems) || p.arms.length < 2) return;
            for (const side of [-1, 1]) {
                const name = side < 0 ? 'rightItem' : 'leftItem', arm = p.arms.find(a => a.side === side);
                if (!arm || bones.some(b => b.name.toLowerCase() === name.toLowerCase())) continue;
                const last = arm.chain[arm.chain.length - 1], own = bones.find(b => b.name === last.name), cubes = own.cubes || [];
                if (!cubes.length) continue;
                const bottom = Math.min(...cubes.map(c => c.origin[1])), pivot = own.pivot || [0, 0, 0];
                bones.push({ name, parent: last.name, pivot: [num(pivot[0] + side, 2), num(bottom + 3, 2), num((pivot[2] || 0) + 1, 2)] });
            }
            void key;
        }

        // ------------------------------------------------------------------ which animation for which role
        /** What the mod itself has for a role. */
        original(role) {
            const { rig } = this, own = Object.values(rig.animations || {}), clips = (rig.clips || []).filter(c => c.role === role);
            const found = own.filter(a => a.role === role).length;
            if (role === 'action') return clips.length + (rig.actions || []).length;
            return found + clips.length + ((rig.controllers || []).some(c => c.states.some(s => s.role === role)) ? 1 : 0);
        }

        /** Should "auto" add a preset although the mod has none? */
        wanted(role) {
            const { hint, rig } = this, fill = this.settings.fill;
            if (hint.kind && hint.kind !== 'mob') return false;
            if (fill === 'none' && rig.source === 'code') return false;
            const p = this.profiles.get(this.main[0] && this.main[0].key);
            if (!p || p.kind === 'object') return false;
            const still = !Object.keys(rig.animations || {}).some(k => rig.animations[k].role !== 'setup' && rig.animations[k].role !== 'pose') && !(rig.clips || []).length;
            const untouched = list => list.length > 0 && !list.some(l => this.moves((l.bone || l).name));
            const can = hint.archetype || '';
            switch (role) {
                case 'look': return still || rig.source === 'files';
                case 'idle': return still || fill === 'all';
                case 'walk': return still || (can !== 'flying' && !['run', 'fly', 'swim'].some(r => this.original(r)) && untouched(p.legs));
                case 'run': return still && p.legs.length > 0;
                case 'fly': return (can === 'flying' || (still && p.wings.length > 0)) && (still || untouched(p.wings));
                case 'swim': return can === 'aquatic' && (still || untouched(p.tails.length ? p.tails : p.fins));
                case 'sit': return !!hint.canSit && fill !== 'none';
                case 'sleep': return !!hint.canSleep && fill !== 'none';
                case 'attack': return fill === 'all' && hint.attacks !== false;
                case 'hurt': case 'death': case 'action': return fill === 'all';
                default: return false;
            }
        }

        moves(bone) {
            const { rig } = this;
            if (!this.moved) {
                this.moved = new Set();
                for (const a of Object.values(rig.animations || {})) if (a.role !== 'setup' && a.role !== 'look') for (const n in a.bones) this.moved.add(n);
                for (const c of rig.clips || []) if (/^(walk|idle|swim|fly|run)$/.test(c.role)) for (const n in c.def) this.moved.add(n);
            }
            return this.moved.has(bone);
        }

        choose() {
            this.style = {};
            const p = this.profiles.get(this.main[0] && this.main[0].key);
            for (const { id: role } of ROLES) {
                const set = this.settings.animations[role] || {}, own = this.original(role);
                let style = set.style || 'auto';
                if (style === 'auto') style = own ? 'original' : this.wanted(role) ? (role === 'look' ? 'head' : role === 'action' ? 'auto' : p && Presets.auto(role, p)) || 'off' : 'off';
                else if (style === 'original' && !own) style = 'off';
                // running looks like fast walking unless both come from presets
                this.style[role] = { style, speed: set.speed || 1, strength: set.strength || 1 };
                this.report[role] = { style, own };
            }
            if (this.style.run.style !== 'off' && this.style.run.style !== 'original' && !(this.settings.animations.run || {}).style && this.style.walk.style === 'original') this.style.run.style = this.report.run.style = 'off';
        }

        isPreset(role) { const s = this.style[role] && this.style[role].style; return !!s && s !== 'off' && s !== 'original'; }

        // ------------------------------------------------------------------ variables
        use(name, def) { if (!this.defs.has(name)) this.defs.set(name, def || HELPERS[name]); return 'variable.' + name; }

        /** A weight that glides between 0 and 1 instead of jumping. */
        weight(cond) {
            if (!cond) return null;
            // only states that come and go are worth easing; "is a baby" is not
            const comes = /is_(sleeping|sitting|in_water|on_ground|flying|running|moving|airborne|riding|dancing|interested|wall_climbing|in_lava|alive|sneaking|levitating|gliding|in_contact_with_water|in_water_or_rain|laying_down|charging|casting)|has_target|has_rider|variable\.(act_|limb_amount)|ground_speed|vertical_speed/.test(cond);
            const jumpy = !comes || /variable\.(age|attack_time|act_attack)|hurt_time|query\.life_time/.test(cond) || /^\(?variable\.s_\w+ (>|<=|!=|==) 0\)?$/.test(cond);
            if (!this.settings.smooth || jumpy) return paren(cond);
            if (!this.smoothed.has(cond)) {
                const name = 'w' + this.smoothed.size;
                this.smoothed.set(cond, name);
                this.use(name, { init: '0', pre: 'math.lerp(variable.' + name + ', ' + paren(cond) + ' ? 1 : 0, variable.blend)', late: true });
            }
            return 'variable.' + this.smoothed.get(cond);
        }

        // ------------------------------------------------------------------ animations read from the mod's formulas
        formulas() {
            const { rig } = this;
            this.ground = [];           // situations played by presets: everything else steps back while they play
            for (const role of MODES) if (this.isPreset(role)) this.ground.push(this.mode(role));
            for (const [id, a] of Object.entries(rig.animations || {})) {
                const role = this.style[a.role] ? a.role : null;
                if (role && this.style[role].style !== 'original') continue;
                if (IDLE_POOL.has(a.role) && this.style.action.style !== 'original' && this.style.action.style !== 'auto') continue;
                const bones = role ? this.stronger(a.bones, this.style[role].strength) : a.bones;
                this.add(id, { loop: true, bones });
                const parts = [this.weight(a.state)];
                const on = (a.models || []).map(k => this.main.find(m => m.key === k));
                if (this.ground.length && !/^(look|setup|death|attack)$/.test(a.role)) parts.push(...this.aside(on));
                this.play(id, a.when, parts);
            }
        }

        /** Weights that make an animation step back while a preset plays. Nothing sits down on a model that sits already. */
        aside(models = []) {
            const seated = models.length > 0 && models.every(m => this.seated.has(m));
            return this.ground.filter(m => !(seated && m === 'variable.m_sit')).map(m => '(1 - ' + m + ')');
        }

        /** The weight of a situation that a preset animates, kept apart from more important ones. */
        mode(role) {
            const name = 'm_' + role;
            if (!this.defs.has(name)) {
                const above = MODES.slice(0, MODES.indexOf(role)).filter(r => this.isPreset(r)).map(r => '!' + WHEN[r]);
                const cond = [WHEN[role], ...above].join(' && ');
                this.use(name, { init: '0', pre: this.settings.smooth ? 'math.lerp(variable.' + name + ', ' + paren(cond) + ' ? 1 : 0, variable.blend)' : cond, late: true });
            }
            return 'variable.' + name;
        }

        stronger(bones, k) {
            if (k === 1) return bones;
            const out = clone(bones), f = v => (typeof v === 'number' ? num(v * k) : '(' + v + ') * ' + num(k));
            for (const b of Object.values(out)) for (const ch of ['rotation', 'position']) if (b[ch]) b[ch] = Array.isArray(b[ch]) ? b[ch].map(f) : b[ch];
            return out;
        }

        add(id, animation) {
            const full = 'animation.' + this.full + '.' + id;
            const out = { };
            if (animation.loop) out.loop = animation.loop;
            if (animation.length) out.animation_length = animation.length;
            if (animation.time) out.anim_time_update = animation.time;
            if (animation.bones && Object.keys(animation.bones).length) out.bones = animation.bones;
            this.animations[full] = out;
            this.names[id] = full;
            return id;
        }

        /** Adds an animation to "animate", weighted. */
        play(id, when, parts = []) {
            const list = parts.filter(Boolean), w = list.length ? list.join(' * ') : null;
            const text = when && w ? paren(when) + ' ? ' + w + ' : 0' : when || w;
            this.animate.push(text ? { [id]: text } : id);
        }

        looking() {
            if (this.style.look.style !== 'head') return;
            const seen = new Map();
            for (const m of this.main) {
                const p = this.profiles.get(m.key), h = p.heads[0] || p.necks[0];
                if (!h) continue;
                const text = JSON.stringify(h.name);
                if (seen.has(text)) seen.get(text).push(m); else seen.set(text, [m]);
            }
            let i = 0;
            for (const [name, list] of seen) {
                const id = this.fresh('look' + (i++ ? '_' + list[0].key : ''));
                this.add(id, { loop: true, bones: { [JSON.parse(name)]: { rotation: ['query.target_x_rotation', 'query.target_y_rotation', 0] } } });
                this.play(id, list.length === this.main.length ? null : this.shown(list), [this.weight('query.is_alive')]);
            }
        }

        /** Condition under which one of these models is the one on screen. */
        shown(list) { return list.some(m => !m.when) ? null : list.map(m => paren(m.when)).join(' || '); }

        fresh(id) { let out = id; for (let i = 2; this.names[out]; i++) out = id + '_' + i; return out; }

        // ------------------------------------------------------------------ presets
        /** Builds a preset for every body the mob can have. Calls f(id, when, animation) for each distinct result. */
        preset(role, style, f) {
            const s = this.style[role], results = [];
            for (const m of this.main) {
                if (role === 'sit' && this.seated.has(m)) continue;
                const a = Presets.build(role, style, this.profiles.get(m.key), { speed: s.speed, strength: s.strength });
                if (!a) continue;
                const text = JSON.stringify(a.bones), same = results.find(r => r.text === text && (role !== 'idle' || this.seated.has(r.models[0]) === this.seated.has(m)));
                if (same) same.models.push(m); else results.push({ text, a, models: [m] });
            }
            for (const r of results) {
                const id = this.fresh(role + '_' + style + (r.models.includes(this.main[0]) ? '' : '_' + r.models[0].key));
                f(id, r.models.length === this.main.length ? null : this.shown(r.models), r.a, r.models);
            }
            return results.length;
        }

        movementPresets() {
            for (const role of ['idle', 'walk', ...MODES]) {
                if (!this.isPreset(role)) continue;
                this.preset(role, this.style[role].style, (id, when, a, models) => {
                    this.add(id, { loop: true, bones: a.bones });
                    const parts = MODES.includes(role) ? [this.mode(role)] : this.aside(role === 'idle' ? models : []);
                    if (role === 'idle') parts.unshift('(1 - ' + this.use('limb_amount') + ')');
                    if (role === 'idle' || role === 'walk') parts.push('query.is_alive');
                    this.play(id, when, parts);
                });
            }
        }

        // ------------------------------------------------------------------ keyframe clips
        clips() {
            const pools = { attack: [], hurt: [], death: [], spawn: [], jump: [], action: [] }, moving = {};
            this.pools = pools;
            for (const c of this.rig.clips || []) {
                const role = this.style[c.role] ? c.role : null;
                const s = role ? this.style[role] : null;
                if (s && s.style !== 'original') continue;
                const speed = (c.speed || 1) * (s ? s.speed : 1);
                const id = this.names[c.id] ? this.fresh(c.id + '_clip') : c.id;
                const time = c.time || (speed !== 1 ? 'query.anim_time + query.delta_time * ' + num(speed) : null);
                const loop = c.role === 'death' && !c.loop ? 'hold_on_last_frame' : c.loop;
                this.add(id, { loop: loop || undefined, length: c.length || undefined, time, bones: s ? this.strongerClip(c.def, s.strength) : c.def });
                if (c.controlled) continue;          // played by a controller of the mod's own
                if (c.always) { this.play(id, c.when, [c.weight ? paren(c.weight) : null, ...(this.ground.length && role && role !== 'look' ? this.ground.map(m => '(1 - ' + m + ')') : [])]); continue; }
                if (pools[c.role] && !(c.start && c.loop)) { pools[c.role].push({ id, when: c.when, loop: !!c.loop }); continue; }
                if (c.start) { this.stateController(id, c); continue; }
                // standing up or hiding now and then: the mob has a real idle, so this must not hold it in that pose for ever
                if (c.role === 'idle' && c.name !== 'idle' && (this.rig.clips || []).some(o => o !== c && o.role === 'idle' && o.model === c.model && (o.start || o.name === 'idle'))) {
                    if (/hid(e|ing)|under|burrow|transition/.test(c.name)) this.unused = (this.unused || []).concat(id); else pools.action.push({ id, when: c.when, loop: !!c.loop });
                    continue;
                }
                if (c.role === 'idle' && !this.mainClips('walk') && !this.mainClips('swim') && !this.mainClips('fly')) { this.play(id, c.when, ['query.is_alive', ...this.ground.map(m => '(1 - ' + m + ')')]); continue; }
                if (WHEN[c.role] || c.role === 'idle') { (moving[c.role] = moving[c.role] || []).push({ id, when: c.when, loop: !!c.loop }); continue; }
                this.unused = (this.unused || []).concat(id);
            }
            this.moveController(moving);
            for (const role of ['attack', 'hurt', 'death', 'spawn', 'jump']) if (this.isPreset(role)) this.preset(role, this.style[role].style, (id, when, a) => { this.add(id, { loop: a.hold ? 'hold_on_last_frame' : undefined, length: a.length, bones: a.bones }); pools[role].push({ id, when }); });
            if (this.stays && this.isPreset('death') && pools.death.length) {
                this.add('stays_upright', { loop: true, bones: { stays_upright: { rotation: [0, 0, 'math.min(math.sqrt(math.max(0, query.anim_time * 20 - 0.5) / 20 * 1.6), 1) * -90'] } } });
            }
            this.oneShot('attack', pools.attack, 'variable.attack_time > 0 && query.is_alive', 0.12);
            this.oneShot('hurt', pools.hurt, 'query.hurt_time > 0 && query.is_alive', 0.06);
            this.oneShot('jump', pools.jump, 'variable.is_airborne && query.vertical_speed > 0', 0.12);
            if (pools.death.length) {
                this.pick('death', pools.death, '!query.is_alive', () => ({ default: 'query.is_alive' }), 0.1);
                if (this.names.stays_upright) for (const [k, s] of Object.entries(this.controllers['controller.animation.' + this.full + '.death'].states)) { if (k !== 'default') s.animations.push('stays_upright'); delete s.blend_transition; }
            }
            if (pools.spawn.length) this.controller('spawn', {
                default: { transitions: [{ play: 'query.life_time < 0.5' }, { done: 'query.life_time >= 0.5' }] },
                play: { animations: pools.spawn.map(c => this.item(c)), transitions: [{ done: 'query.all_animations_finished' }], blend_transition: 0.2 },
                done: {}
            });
            for (const c of this.rig.controllers || []) this.ownController(c);
        }

        mainClips(role) { return (this.rig.clips || []).some(c => c.role === role && !c.always && !c.start && this.style[role].style === 'original'); }

        strongerClip(def, k) {
            if (k === 1) return def;
            const out = clone(def), f = v => (typeof v === 'number' ? num(v * k) : v);
            for (const b of Object.values(out)) for (const ch of ['rotation', 'position']) if (b[ch] && typeof b[ch] === 'object') {
                if (Array.isArray(b[ch])) b[ch] = b[ch].map(f);
                else for (const t in b[ch]) { const v = b[ch][t]; if (Array.isArray(v)) b[ch][t] = v.map(f); else for (const e of ['pre', 'post']) if (Array.isArray(v[e])) v[e] = v[e].map(f); }
            }
            return out;
        }

        item(c) { return c.when ? { [c.id]: c.when } : c.id; }

        controller(name, states, initial = 'default') {
            const full = 'controller.animation.' + this.full + '.' + name;
            for (const s of Object.values(states)) for (const k of Object.keys(s)) if (s[k] === undefined || (Array.isArray(s[k]) && !s[k].length)) delete s[k];
            this.controllers[full] = { initial_state: initial, states };
            this.names['ctl_' + name] = full;
            this.animate.push('ctl_' + name);
        }

        /** Clips for different bodies belong together; clips for the same body are alternatives. */
        alternatives(pool) {
            const groups = [];
            for (const c of pool) {
                const g = groups.find(q => q.every(o => o.when && c.when && o.when !== c.when));
                if (g) g.push(c); else groups.push([c]);
            }
            return groups;
        }

        pick(name, pool, start, back, blend) {
            const groups = this.alternatives(pool), n = groups.length, v = 'variable.' + name + '_pick';
            if (n > 1) this.use(name + '_pick', { init: '0' });
            const states = { default: { on_entry: n > 1 ? [v + ' = math.random_integer(0, ' + (n - 1) + ');'] : undefined, transitions: groups.map((g, i) => ({ ['play' + (i || '')]: start + (n > 1 ? ' && ' + v + ' == ' + i : '') })), blend_transition: blend } };
            groups.forEach((g, i) => {
                const out = back(g);
                states['play' + (i || '')] = { animations: g.map(c => this.item(c)), transitions: Object.entries(out).map(([k, q]) => ({ [k]: q })), blend_transition: blend };
            });
            this.controller(name, states);
        }

        /** Plays one of the clips whenever something happens. */
        oneShot(name, pool, start, blend) { if (pool.length) this.pick(name, pool, start, g => ({ default: g.some(c => c.loop) ? '!(' + start + ')' : 'query.all_animations_finished || !query.is_alive' }), blend); }

        /** A looping or one-off clip the mod starts under a condition of its own. */
        stateController(id, c) {
            this.controller(id, {
                default: { transitions: [{ play: c.start }], blend_transition: 0.2 },
                play: { animations: [this.item({ id, when: c.when })], transitions: [{ default: (c.loop ? '' : 'query.all_animations_finished && ') + '!' + paren(c.start) }], blend_transition: 0.2 }
            });
        }

        /** Stand, walk, run, swim, fly, sit, sleep: one at a time. */
        moveController(moving) {
            const order = ['sleep', 'sit', 'dance', 'swim', 'fly', 'jump', 'run', 'walk', 'idle'].filter(r => moving[r]);
            if (!order.length) return;
            const cond = r => {
                if (r === 'idle') return null;
                if ((r === 'swim' || r === 'fly') && moving.idle && !(this.hint.archetype === 'flying' && r === 'fly')) return WHEN[r] + ' && variable.is_moving';
                return WHEN[r];
            };
            const list = order.map((r, i) => ({ r, when: [cond(r), ...order.slice(0, i).map(q => '!' + paren(cond(q)))].filter(Boolean).join(' && ') || '1' }));
            const rest = list.map(o => '!' + paren(o.when)).join(' && ');
            const go = own => list.filter(o => o.r !== own).map(o => ({ [o.r]: o.when }));
            const states = {};
            if (!moving.idle) states.default = { transitions: go('default'), blend_transition: 0.25 };
            for (const o of list) {
                const groups = this.alternatives(moving[o.r]);
                states[o.r] = { animations: groups[0].map(c => this.item(c)), transitions: [...go(o.r), ...(moving.idle ? [] : [{ default: rest }])], blend_transition: 0.25 };
            }
            this.controller('move', states, moving.idle ? 'idle' : 'default');
            const w = this.ground.map(m => '(1 - ' + m + ')');
            if (w.length) { this.animate.pop(); this.animate.push({ ctl_move: w.join(' * ') }); }
        }

        /** A controller read from the mod's code (GeckoLib): one clip at a time, each with its own condition. */
        ownController(c) {
            const usable = c.states.map(s => Object.assign({}, s, { steps: s.steps.filter(q => this.names[q.clip]) })).filter(s => s.steps.length && !(s.role && this.style[s.role] && this.style[s.role].style !== 'original'));
            if (!usable.length) return;
            const blend = num(Math.min(Math.max(c.transition || 0.15, 0), 1), 3), states = { default: { transitions: [], blend_transition: blend } };
            const free = [];
            usable.forEach((s, i) => { const above = usable.slice(0, i).map(o => (o.when ? '!' + paren(o.when) : '0')); free.push([s.when, ...above].filter(Boolean).join(' && ') || '1'); });
            const go = own => usable.map((s, i) => ({ ['s' + i]: free[i] })).filter((_, i) => i !== own);
            states.default.transitions = go(-1);
            usable.forEach((s, i) => {
                // a clip that plays once is seen to its end, even when its trigger lasts only a moment
                const once = s.steps[s.steps.length - 1].loop === false, wait = q => (once ? 'query.all_animations_finished && ' + paren(q) : q);
                s.steps.forEach((step, j) => {
                    const more = s.steps[j + 1], t = go(i).map(q => { const [k] = Object.keys(q); return { [k]: wait(q[k]) }; });
                    if (more) t.unshift({ ['s' + i + '_' + (j + 1)]: 'query.all_animations_finished' });
                    if (s.when) t.push({ default: wait(usable.map((_, k) => '!' + paren(free[k])).join(' && ')) });
                    states['s' + i + (j ? '_' + j : '')] = { animations: [step.clip], transitions: t, blend_transition: blend };
                });
            });
            this.controller(c.name, states);
        }

        // ------------------------------------------------------------------ little things done now and then
        moments() {
            const style = this.style.action.style, list = [];
            if (style === 'off') return;
            const p = this.profiles.get(this.main[0].key);
            if (style === 'original') {
                for (const a of this.rig.actions || []) list.push({ variable: a.variable });
                for (const c of this.pools.action) list.push({ clips: [c] });
            } else {
                const fits = Presets.list('action', p).map(q => q.id);
                const wish = style === 'auto' ? ({ bird: ['glance', 'wing_stretch'], insect: ['shake_off'], fish: [], snake: ['glance'], squid: [], blob: ['shake_off'], winged: ['wing_stretch', 'glance'] }[p.kind] || ['glance', 'sniff', 'shake_off', 'tail_wag']) : style.split('+');
                for (const w of wish.filter(q => fits.includes(q)).slice(0, 6)) { const clips = []; this.preset('action', w, (id, when, a) => { this.add(id, { length: a.length, bones: a.bones }); clips.push({ id, when }); }); if (clips.length) list.push({ clips }); }
            }
            const alt = [];
            for (const l of list) { if (l.variable) { alt.push(l); continue; } const g = alt.find(q => q.clips && q.clips.every(o => o.when && l.clips.every(c => c.when && c.when !== o.when))); if (g && style === 'original') g.clips.push(...l.clips); else alt.push({ clips: l.clips.slice() }); }
            if (!alt.length) return;
            const n = alt.length;
            this.use('idle_wait', { init: '6' }); this.use('idle_pick', { init: '0' });
            const states = {
                default: { on_entry: ['variable.idle_wait = math.random(5, 14);', 'variable.idle_pick = math.random_integer(0, ' + (n - 1) + ');'], transitions: alt.map((_, i) => ({ ['do' + i]: 'query.state_time > variable.idle_wait && ' + (n > 1 ? 'variable.idle_pick == ' + i + ' && ' : '') + CALM })), blend_transition: 0.3 }
            };
            alt.forEach((a, i) => {
                states['do' + i] = a.variable
                    ? { on_entry: [a.variable + ' = 1;', 'variable.idle_wait = math.random(4, 8);'], on_exit: [a.variable + ' = 0;'], transitions: [{ default: 'query.state_time > variable.idle_wait || !(' + CALM + ')' }], blend_transition: 0.3 }
                    : { animations: a.clips.map(c => this.item(c)), transitions: [{ default: (a.clips.some(c => c.loop) ? 'query.state_time > 5' : 'query.all_animations_finished') + ' || !(' + CALM + ')' }], blend_transition: 0.3 };
            });
            this.controller('idle_moments', states);
        }

        // ------------------------------------------------------------------ render controllers
        renderControllers() {
            const { rig, full } = this, out = {}, list = [];
            this.materials = {};
            const passes = rig.passes && rig.passes.length ? rig.passes : [{ id: 'base', kind: 'base', geometry: 'Geometry.default', texture: 'Texture.default', arrays: { textures: {}, geometries: {} }, when: null, visibility: [] }];
            const hidden = new Set(this.settings.hiddenLayers || []), glass = this.settings.glass || {}, layers = [];
            this.blended = new Map();      // texture -> bones drawn with its half see-through pixels, null for all of them
            for (const p of passes) {
                if (hidden.has(p.id)) continue;
                // a body that is only see-through in places: the solid bones first, the see-through ones over them
                const bones = Array.isArray(glass[p.id]) ? new Set(glass[p.id]) : null;
                layers.push(Object.assign({}, p, { glass: glass[p.id] === true, without: bones }));
                if (bones) layers.push(Object.assign({}, p, { id: p.id === 'base' ? 'glass' : p.id + '_glass', glass: true, only: bones }));
            }
            for (const p of layers) {
                const id = 'controller.render.' + full + (p.id === 'base' ? '' : '.' + p.id);
                const mat = p.kind === 'glow' ? (p.glass && !this.settings.glow ? ['glow_soft', 'entity_alphablend'] : ['glow', this.settings.glow || 'entity_alphatest']) : p.kind === 'translucent' || (p.kind === 'base' && (p.glass || rig.translucent || this.settings.translucent)) ? ['translucent', 'entity_alphablend'] : p.kind === 'overlay' ? ['overlay', 'entity_alphatest'] : ['default', 'entity_alphatest'];
                this.materials[mat[0]] = mat[1];
                const rc = {};
                const arrays = {};
                if (p.arrays && Object.keys(p.arrays.textures || {}).length) arrays.textures = p.arrays.textures;
                if (p.arrays && Object.keys(p.arrays.geometries || {}).length) arrays.geometries = p.arrays.geometries;
                if (Object.keys(arrays).length) rc.arrays = clone(arrays);
                rc.geometry = p.geometry;
                rc.materials = [{ '*': 'Material.' + mat[0] }];
                rc.textures = [p.texture];
                if (!/alphatest/.test(mat[1])) for (const [, key] of JSON.stringify([p.texture, arrays.textures || {}]).matchAll(/Texture\.(\w+)/g)) this.blended.set(key, p.only && this.blended.get(key) !== null ? [...(this.blended.get(key) || []), ...p.only] : null);
                // later entries win, so a bone listed twice gets one combined condition
                const parts = new Map();
                for (const v of p.visibility || []) if (!p.only || p.only.has(v.bone)) parts.set(v.bone, parts.has(v.bone) ? parts.get(v.bone) + ' || ' + paren(v.when) : paren(v.when));
                if (p.only) for (const b of p.only) if (!parts.has(b)) parts.set(b, true);
                if (p.without) for (const b of p.without) parts.set(b, false);
                if (parts.size) rc.part_visibility = [{ '*': !p.only }, ...[...parts].map(([bone, w]) => ({ [bone]: w }))];
                if (p.kind === 'glow') rc.ignore_lighting = true;
                out[id] = rc;
                list.push(p.when ? { [id]: p.when } : id);
            }
            this.renderList = list;
            this.renderFile = { format_version: '1.10.0', render_controllers: out };
        }

        // ------------------------------------------------------------------ the client entity
        /** Every variable the pack reads, in an order in which it is set before it is read. */
        variables() {
            const own = new Map((this.rig.variables || []).map(v => [v.name, v]));
            const speed = this.settings.animationSpeed || 1;
            const lookup = name => {
                if (own.has(name)) return own.get(name);
                if (this.defs.has(name)) return this.defs.get(name);
                return HELPERS[name] || null;
            };
            const need = new Map(), late = [];
            const scan = text => { for (const m of String(text).matchAll(/variable\.(\w+)/g)) add(m[1]); };
            const add = name => {
                if (need.has(name) || ENGINE.has(name)) return;
                const d = lookup(name);
                need.set(name, null);
                if (!d) { need.delete(name); this.missing = (this.missing || new Set()).add(name); need.set(name, { init: '0', pre: null }); return; }
                let pre = d.pre === undefined || d.pre === null ? null : String(d.pre).replace('{run}', this.rig.runSpeed || 0.6);
                if (speed !== 1 && name === 'age') pre = '(' + pre + ') * ' + num(speed);
                if (speed !== 1 && name === 'limb_swing') pre = pre.replace('* variable.ticks', '* variable.ticks * ' + num(speed));
                need.delete(name);
                const self = new RegExp('variable\\.' + name + '\\b');
                need.set(name, null);
                if (pre) scan(pre.replace(new RegExp(self.source, 'g'), ''));
                need.delete(name);
                need.set(name, { init: d.init === undefined || d.init === null ? (pre && self.test(pre) ? '0' : null) : d.init, pre });
            };
            scan(JSON.stringify([this.animations, this.controllers, this.animate, this.renderFile, this.renderList, this.scaleText]));
            void late;
            return [...need].map(([name, v]) => Object.assign({ name }, v));
        }

        scaleScript() {
            const s = this.rig.scale || { adult: 1, baby: 1 }, k = this.settings.scale || 1;
            const times = (v, q) => (typeof v === 'number' ? num(v * q) : q === 1 ? String(v) : paren(v) + ' * ' + num(q));
            const adult = times(s.adult === undefined ? 1 : s.adult, k);
            // the behavior pack halves a baby (that also halves its hitbox), so its look is doubled back
            const baby = this.hint.hasBaby ? times(s.baby === undefined ? s.adult : s.baby, k * 2) : adult;
            if (String(adult) === String(baby)) return adult === 1 ? null : String(adult);
            return 'query.is_baby ? ' + paren(baby) + ' : ' + paren(adult);
        }

        result() {
            const { ns, id, rig } = this;
            this.scaleText = this.scaleScript();
            const vars = this.variables();
            const scripts = {};
            const init = vars.filter(v => v.init !== null && v.init !== undefined).map(v => 'variable.' + v.name + ' = ' + v.init + ';');
            const pre = vars.filter(v => v.pre).map(v => 'variable.' + v.name + ' = ' + v.pre + ';');
            if (init.length) scripts.initialize = init;
            if (pre.length) scripts.pre_animation = pre;
            if (this.scaleText) scripts.scale = this.scaleText;
            if (this.animate.length) scripts.animate = this.animate;
            const textures = [], map = {};
            const keys = Object.keys(rig.textures || {});
            for (const key of keys.length ? keys : ['default']) {
                const file = 'textures/entity/' + ns + '/' + id + (key === 'default' ? '' : '_' + key);
                map[key] = file;
                textures.push({ key, file, source: (rig.textures || {})[key] || null });
            }
            if (!map.default) map.default = map[keys[0]];
            const description = { identifier: ns + ':' + id, materials: this.materials, textures: map, geometry: this.geometryNames };
            if (!description.geometry.default) description.geometry = Object.assign({ default: Object.values(this.geometryNames)[0] }, this.geometryNames);
            if (Object.keys(this.names).length) description.animations = this.names;
            if (Object.keys(scripts).length) description.scripts = scripts;
            description.render_controllers = this.renderList;
            if (rig.held || rig.armor || this.hint.holdsItems) description.enable_attachables = true;
            const files = {
                geometry: this.geometryFile,
                animations: Object.keys(this.animations).length ? { format_version: '1.8.0', animations: this.animations } : null,
                controllers: Object.keys(this.controllers).length ? { format_version: '1.10.0', animation_controllers: this.controllers } : null,
                renderControllers: this.renderFile,
                client: { format_version: '1.10.0', 'minecraft:client_entity': { description } }
            };
            return { ns, id, files, textures, blended: this.blended, report: this.report, unused: this.unused || [], missing: [...(this.missing || [])], variants: (rig.variants || []).length, warnings: this.warnings };
        }
    }

    return {
        ROLES,
        build(options) { return new Builder(options).build(); },
        /** For the page: what each role can be set to. */
        options({ ns, id, rig, settings, hint }) {
            const b = new Builder({ ns: ns || 'x', id: id || 'x', rig, settings, hint });
            b.models = rig.models && rig.models.length ? rig.models : [{ key: 'default', when: null }];
            b.main = b.models.filter(m => !m.layer && rig.geometries[m.key]);
            if (!b.main.length) return [];
            b.profiles = new Map(b.main.map(m => [m.key, Presets.profile(rig.geometries[m.key], hint || {})]));
            b.choose();
            const p = b.profiles.get(b.main[0].key);
            return ROLES.map(r => ({ role: r.id, name: r.name, own: b.original(r.id), used: b.style[r.id].style, presets: r.id === 'look' ? [{ id: 'head', name: 'Head follows target' }] : Presets.list(r.id, p), body: p.kind }));
        }
    };
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { BedrockEntity };
} else if (typeof self !== 'undefined') {
    self.BedrockEntity = BedrockEntity;
}
