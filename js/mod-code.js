/**
 * Runs the code readers over a whole mod and returns plain data (it is posted from the worker to the page).
 *
 *   ModCode.read({ zip, modInfo, onProgress })
 *     -> { entities: [record], items: [record], blocks: [record], sounds: { event: {...} }, skipped: [{ id, why }], notes: [text], stats }
 *   ModCode.fromCatalog(entity, modInfo)   a record for a mob whose code could not be read (assets only, sources, very old mods)
 *
 * One entity record:
 *   { ns, id, kind, base, category, width, height, fireImmune, attributes, placement, brain, projectile, xp, sounds, spawns,
 *     rig, look, hint: { canSit, canSleep }, part, notes }
 * "rig" is the format described in js/java-convert.js, "brain" the one in js/java-goals.js.
 */

/* global JavaProgram, JavaMod, JavaConverter, JavaGoals, JavaSpawns, JavaItems, FileRig, BedrockIds */
const ModCode = (() => {
    'use strict';
    const node = typeof module !== 'undefined' && module.exports;
    /** Looked up when needed: the page only uses flat(), without the code readers. */
    const D = node
        ? Object.assign({}, require('./java-class.js'), require('./java-mod.js'), require('./java-convert.js'), require('./java-goals.js'), require('./java-spawns.js'), require('./java-items.js'), require('./file-rig.js'), require('./bedrock-ids.js'))
        : { get JavaProgram() { return JavaProgram; }, get JavaMod() { return JavaMod; }, get JavaConverter() { return JavaConverter; }, get JavaGoals() { return JavaGoals; }, get JavaSpawns() { return JavaSpawns; }, get JavaItems() { return JavaItems; }, get FileRig() { return FileRig; } };

    /** Everything together may take this long; what is not read by then falls back to the simpler analysis. */
    const LIMIT = 75000;
    const GEO = /^assets\/[^/]+\/(?:geo|geckolib\/models|models\/entity|bedrock)\/.+\.json$/, ANIMATION = /^assets\/[^/]+\/(?:animations?|geckolib\/animations|bedrock)\/.+\.json$/;
    const LIBRARY = /^(?:kotlin|kotlinx|scala|org\/(?:apache|slf4j|jetbrains|intellij|spongepowered|joml|lwjgl|objectweb|json|yaml)|com\/(?:google|electronwill|typesafe|fasterxml|sun|ibm)|javax?|net\/(?:fabricmc|minecraftforge|neoforged)|META-INF|it\/unimi|io\/netty|dev\/architectury\/(?:injectables|transformer))\//;
    // model tools a mod carries along (LLibrary, Citadel): the converter plays them itself, so clips stay clips
    const MODEL_TOOLS = /(?:^|\/)(?:llibrary|citadel)\/client\/model\/|\/\w*ModelAnimator(?:\$\w+)?\.class$/;

    const parse = text => { try { return JSON.parse(text); } catch (e) { try { return JSON.parse(String(text).replace(/^\uFEFF/, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1')); } catch (e2) { return null; } } };
    const breathe = () => new Promise(r => setTimeout(r, 0));

    /** Reads many zip entries, a few at a time. */
    async function gather(zip, paths, type, use, tick) {
        for (let i = 0; i < paths.length; i += 48) {
            await Promise.all(paths.slice(i, i + 48).map(async p => { try { use(p, await zip.files[p].async(type)); } catch (e) { /* damaged entry */ } }));
            if (tick) tick(Math.min(i + 48, paths.length) / paths.length);
        }
    }

    // ------------------------------------------------------------------ things drawn as a flat picture
    const SPRITE = { bones: [{ name: 'body', pivot: [0, 2, 0], cubes: [{ origin: [-4, -2, 0], size: [8, 8, 0], uv: { south: { uv: [0, 0], uv_size: [16, 16] }, north: { uv: [16, 0], uv_size: [-16, 16] } } }] }], texture_width: 16, texture_height: 16, visible_bounds_width: 2, visible_bounds_height: 2, visible_bounds_offset: [0, 0.25, 0] };
    const shaft = angle => ({ origin: [0, -2.5, -3], rotation: [0, 0, angle], size: [0, 5, 16], uv: { east: { uv: [0, 0], uv_size: [16, 5] }, west: { uv: [0, 0], uv_size: [16, 5] } } });
    const ARROW = { bones: [{ name: 'body', pivot: [0, 1, 0], cubes: [shaft(45), shaft(-45), { origin: [-2.5, -2.5, 12], rotation: [0, 0, 45], size: [5, 5, 0], uv: { south: { uv: [0, 5], uv_size: [5, 5] } } }] }], texture_width: 32, texture_height: 32, visible_bounds_width: 2, visible_bounds_height: 2, visible_bounds_offset: [0, 0, 0] };
    const MOVES = {
        sprite: { body: { rotation: ['query.camera_rotation(0)', 'query.camera_rotation(1)', 0] } },
        arrow: { body: { rotation: ['-query.target_x_rotation', '-query.target_y_rotation', 0], scale: [0.7, 0.7, 0.9] } }
    };
    function flat(shape, texture, kind) {
        const rig = D.FileRig.build({
            source: 'code', kind: kind || 'projectile', geometries: [{ key: 'default', geometry: JSON.parse(JSON.stringify(shape === 'arrow' ? ARROW : SPRITE)), when: null }], animations: {}, textures: { default: texture },
            formulas: { fly: { role: 'setup', models: ['default'], bones: MOVES[shape], loop: true, when: null, state: null } }
        });
        rig.living = false;
        rig.flat = shape;
        return rig;
    }

    // ------------------------------------------------------------------ sounds.json
    function readSounds(json, ns, files, out) {
        for (const [name, def] of Object.entries(json || {})) {
            if (!def || typeof def !== 'object') continue;
            const list = [];
            for (const s of def.sounds || []) {
                const o = typeof s === 'string' ? { name: s } : s;
                if (!o || typeof o.name !== 'string') continue;
                const [sns, path] = o.name.includes(':') ? o.name.split(':') : [ns, o.name];
                if (o.type === 'event') { list.push({ event: sns + ':' + path }); continue; }
                const file = 'assets/' + sns + '/sounds/' + path + '.ogg';
                if (files.has(file)) list.push({ file, volume: typeof o.volume === 'number' ? o.volume : undefined, pitch: typeof o.pitch === 'number' ? o.pitch : undefined, weight: o.weight > 1 ? o.weight : undefined, stream: o.stream || undefined });
            }
            out[ns + ':' + name] = { category: def.category || '', subtitle: def.subtitle || '', sounds: list };
        }
        // events that only point to other events
        for (const e of Object.values(out)) e.sounds = e.sounds.flatMap(s => (s.event ? (out[s.event] ? out[s.event].sounds.filter(q => q.file) : []) : [s]));
    }

    async function read({ zip, modInfo, onProgress = () => {} }) {
        const started = Date.now(), left = () => LIMIT - (Date.now() - started);
        const result = { entities: [], items: [], blocks: [], sounds: {}, skipped: [], notes: [], stats: { classes: 0, ms: 0 } };
        const names = Object.keys(zip.files).filter(n => !zip.files[n].dir), files = new Set(names);
        const modid = modInfo.modId || 'mod';

        // ---- sounds
        const soundFiles = names.filter(n => /^assets\/[^/]+\/sounds\.json$/.test(n));
        await gather(zip, soundFiles, 'text', (p, t) => readSounds(parse(t), p.split('/')[1], files, result.sounds));

        // ---- classes
        const classes = names.filter(n => n.endsWith('.class') && !LIBRARY.test(n) && !MODEL_TOOLS.test(n) && !/^META-INF\//.test(n) && !/(^|\/)(package-info|module-info)\.class$/.test(n));
        if (!classes.length) { result.notes.push('no compiled classes'); return result; }
        const program = new D.JavaProgram();
        onProgress({ phase: 'code', message: 'Reading the mod\'s code...', part: 0 });
        await gather(zip, classes, 'uint8array', (p, b) => program.add(p, b), f => onProgress({ phase: 'code', message: 'Reading the mod\'s code...', part: f * 0.25 }));
        result.stats.classes = classes.length;

        // ---- data files the readers look things up in
        const itemTags = new Map(), entityTags = new Map(), worldTags = new Map(), json = new Map(), texts = new Map(), mobData = [];
        const TAG = /^data\/([^/]+)\/tags\/(items?|entity_types?|worldgen\/biome|worldgen\/structure)\/(.+)\.json$/;
        const SKIP = /^data\/[^/]+\/(?:loot_tables?|recipes?|advancements?|tags|structures?|patchouli_books|worldgen|dimension|dimension_type|damage_type|trim_material|trim_pattern|chat_type|functions?|predicates?|item_modifiers?|modules|schematics)\//;
        const wanted = names.filter(n => n.endsWith('.json') && (TAG.test(n) || /^data\//.test(n) && !SKIP.test(n) && n.split('/').length <= 6 || GEO.test(n) || ANIMATION.test(n)));
        await gather(zip, wanted.slice(0, 6000), 'text', (p, t) => {
            if (p.startsWith('assets/')) { texts.set(p, t); return; }
            const j = parse(t), m = TAG.exec(p);
            if (!j) return;
            if (m) {
                const map = m[2][0] === 'i' ? itemTags : m[2][0] === 'e' ? entityTags : worldTags, id = m[1] + ':' + m[3];
                map.set(id, [...(map.get(id) || []), ...(j.values || [])]);
            } else if (/biome_modifier|spawn/.test(p)) json.set(p, j);
            else mobData.push([p, j]);
        });

        // ---- start the mod
        const entrypoints = modInfo.entrypoints || [];
        let mod;
        try {
            mod = new D.JavaMod(program, { modid, entrypoints });
            D.JavaSpawns.prepare(mod, worldTags);
            D.JavaItems.prepare(mod);
            onProgress({ phase: 'code', message: 'Starting the mod in a sandbox...', part: 0.3 });
            await breathe();
            mod.boot();
        } catch (e) {
            result.notes.push('the start-up code could not be run: ' + (e && e.message));
            return result;
        }

        // ---- items and blocks
        const blocks = mod.entries('block'), items = mod.entries('item');
        const blockIds = new Set(blocks.map(b => b.ns + ':' + b.path));
        for (const e of blocks) { if (left() < 20000) break; try { result.blocks.push(D.JavaItems.block(mod, e)); } catch (err) { /* keep the simple reading */ } }
        for (const e of items) {
            if (left() < 20000) break;
            try {
                const i = D.JavaItems.item(mod, e), full = i.ns + ':' + i.id;
                if (i.type === 'item' && /BlockItem|BlockNamedItem|LilyPad|WaterLily/.test(i.base) && blockIds.has(full)) { i.type = 'block'; i.block = full; }
                result.items.push(i);
            } catch (err) { /* keep the simple reading */ }
        }
        const eggs = new Map(result.items.filter(i => i.egg && i.egg.entity).map(i => [i.egg.entity, i.egg]));

        // ---- where mobs live
        let spawns = [];
        try { spawns = D.JavaSpawns.read(mod); } catch (e) { result.notes.push('spawn code: ' + (e && e.message)); }
        spawns.push(...D.JavaSpawns.files(json, worldTags));

        // ---- entities
        const assets = { files, textures: names.filter(n => /^assets\/[^/]+\/textures\/.*\.png$/.test(n)), texts, guess: () => [] };
        const converter = new D.JavaConverter(mod, assets), goals = new D.JavaGoals(mod, { itemTags, entityTags });
        const entries = mod.entries('entity_type'), ids = new Set(entries.map(e => e.path));
        assets.ids = ids;
        assets.looks = looksIn(mobData, assets.textures);
        const itemsOf = name => { const [ns, path] = name.includes(':') ? name.split(':') : [modid, name]; const f = mobData.find(([p]) => p.startsWith('data/' + ns + '/') && p.endsWith('/' + path + '.json') && !ids.has(path)); return f ? Object.keys(f[1]).concat([].concat(f[1].items || f[1].values || [])).filter(k => typeof k === 'string' && /^#?[a-z0-9_.-]+:[a-z0-9_/.-]+$/.test(k)) : []; };
        let n = 0;
        for (const entry of entries) {
            onProgress({ phase: 'code', message: 'Reading ' + entry.path.replace(/_/g, ' ') + '...', part: 0.35 + 0.65 * (n++ / Math.max(1, entries.length)) });
            if (n % 4 === 0) await breathe();
            if (left() < 0) { result.notes.push('reading stopped after ' + Math.round(LIMIT / 1000) + ' s'); break; }
            let info;
            try { info = mod.readEntity(entry); } catch (e) { result.skipped.push({ id: entry.path, why: 'its class could not be read' }); continue; }
            const rec = { ns: entry.ns || modid, id: entry.path, kind: info.kind, base: info.base, category: info.category, width: round(info.width), height: round(info.height), fireImmune: !!info.fireImmune, attributes: info.attributes ? Object.assign({}, info.attributes) : null, placement: info.placement ? [...info.placement] : null, brain: null, projectile: null, sounds: Object.assign({}, info.sounds), spawns: [], rig: null, hint: {}, notes: [], egg: eggs.get((entry.ns || modid) + ':' + entry.path) || null, cls: info.cls ? info.cls.split('/').pop() : '' };
            const full = rec.ns + ':' + rec.id;
            if (!info.cls) { rec.unread = true; result.entities.push(rec); continue; }
            try { rec.rig = converter.rig(info); } catch (e) { rec.notes.push('model: ' + (e && e.message)); }
            if (rec.rig && !Object.keys(rec.rig.geometries).length) rec.rig = null;
            if (!rec.rig) rec.rig = sprite(mod, info, files, rec);
            try {
                if (info.kind === 'mob') { rec.brain = goals.read(info); if (rec.brain && rec.brain.xp !== undefined) rec.xp = rec.brain.xp; } else if (info.kind === 'projectile') rec.projectile = goals.readProjectile(info);
            } catch (e) { rec.notes.push('behaviour: ' + (e && e.message)); }
            rec.spawns = spawns.filter(s => s.type === full).map(s => { const o = Object.assign({}, s); delete o.type; return o; });
            // the mob's own data file, for mods that keep their numbers there
            const data = mobData.find(([p]) => p.endsWith('/' + rec.id + '.json') && p.startsWith('data/' + rec.ns + '/'));
            if (data && info.kind === 'mob') useData(rec, D.JavaSpawns.stats(data[1], itemsOf));
            if (rec.rig) {
                const text = JSON.stringify([rec.rig.variables, rec.rig.animations, rec.rig.clips, rec.rig.passes, rec.rig.models, rec.rig.controllers]);
                if (/query\.is_sitting/.test(text)) rec.hint.canSit = true;
                if (/query\.is_sleeping/.test(text)) rec.hint.canSleep = true;
                rec.hint.hasBaby = /query\.is_baby/.test(text) || !!rec.rig.scale.depends;
            }
            if (rec.kind === 'other' && !rec.rig) { result.skipped.push({ id: rec.id, why: 'a helper object without a model' }); continue; }
            // body parts of longer creatures are spawned by their head, never on their own
            const stem = rec.id.replace(/_(part|body|tail|segment|head|leg|arm|tentacle|hand)(_\w+)?$/, '');
            if (rec.kind === 'mob' && !rec.egg && stem !== rec.id && [...ids].some(i => i !== rec.id && i.startsWith(stem))) rec.part = true;
            result.entities.push(plain(rec));
        }
        result.stats.ms = Date.now() - started;
        result.modid = modid;
        return result;
    }

    const round = v => Math.round(v * 1000) / 1000;
    /** Only data may leave the worker. */
    const plain = o => JSON.parse(JSON.stringify(o));

    function useData(rec, s) {
        const b = rec.brain;
        if (!b) return;
        if (!b.foods.length && s.foods.length) { b.foods = s.foods; if (b.temper !== 'hostile') b.breeds = true; }
        if (b.tame && !b.tame.items.length && (s.tame || s.foods).length) b.tame.items = s.tame || s.foods;
        rec.attributes = rec.attributes || {};
        if (s.health && !(rec.attributes.MAX_HEALTH > 1)) rec.attributes.MAX_HEALTH = s.health;
        if (s.damage && !(rec.attributes.ATTACK_DAMAGE > 1)) rec.attributes.ATTACK_DAMAGE = s.damage;
        if (s.temper === 'hostile' && b.temper === 'neutral' && b.targets.some(t => t.families.includes('player'))) b.temper = 'hostile';
        if (s.biomes.length) {
            if (!rec.spawns.length) rec.spawns = [{ weight: 8, min: 1, max: s.group || 2, biomes: s.biomes, fromData: true }];
            else for (const q of rec.spawns) if (!q.biomes.length) q.biomes = s.biomes;
        }
    }

    /** Looks written as data files: data/x/whale_variant/blue.json with "texture" and maybe "baby_texture". */
    function looksIn(mobData, textures) {
        const out = new Map(), all = new Set(textures);
        const find = (v, id) => {
            if (typeof v !== 'string' || !/^[\w.:/-]+$/.test(v)) return null;
            const [ns, raw] = v.includes(':') ? v.split(':') : ['minecraft', v], path = raw.replace(/^textures\//, '').replace(/\.png$/, '');
            const exact = 'assets/' + ns + '/textures/' + path + '.png';
            return all.has(exact) ? exact : textures.find(t => t.startsWith('assets/' + ns + '/') && t.includes('/' + id + '/') && t.endsWith('/' + path + '.png')) || null;
        };
        for (const [p, j] of mobData) {
            const m = /\/([a-z0-9_]+)_variants?\/([^/]+)\.json$/.exec(p);
            if (!m || !j || typeof j !== 'object') continue;
            const texture = find(j.texture || j.asset_id || j.texture_location, m[1]), baby = find(j.baby_texture || j.baby_asset_id, m[1]);
            if (!texture) continue;
            if (!out.has(m[1])) out.set(m[1], []);
            out.get(m[1]).push({ name: m[2], texture, baby });
        }
        // the look called like the mob itself is the usual one
        for (const [id, list] of out) list.sort((a, b) => (b.name === id) - (a.name === id) || (a.name < b.name ? -1 : 1));
        return out;
    }

    /** Thrown items and arrows have no model of their own: Bedrock needs a small one. */
    function sprite(mod, info, files, rec) {
        const look = info.look || {};
        const texturePath = v => { for (const o of mod.mc.options(v)) if (o && o.kind === 'id') { const id = mod.mc.idText(o); if (!id) continue; const [ns, path] = id.split(':'), p = 'assets/' + ns + '/' + path; if (files.has(p)) return p; } return null; };
        const itemTexture = id => { if (!id) return null; const [ns, path] = id.split(':'); return ['item', 'items'].map(d => 'assets/' + ns + '/textures/' + d + '/' + path + '.png').find(p => files.has(p)) || null; };
        const base = String(look.base || '');
        let texture = look.texture ? texturePath(look.texture) : null;
        if (/Arrow/.test(base) || /Arrow/.test(info.base)) {
            texture = texture || ['entity/projectiles/' + info.id, 'entity/' + info.id, 'entity/arrow/' + info.id].map(p => 'assets/' + rec.ns + '/textures/' + p + '.png').find(p => files.has(p));
            if (texture) return flat('arrow', texture, 'projectile');
        }
        // the item a thrown item shows
        const m = mod.find(info.cls, 'getDefaultItem') || mod.find(info.cls, 'getItem');
        let item = null;
        if (m && info.entity) { const v = mod.quiet(() => mod.vm.sandbox(() => mod.invoke(m, info.entity, mod.unknownArgs(m.desc))), 80000); for (const o of mod.mc.options(v)) { const r = mod.mc.resolve(o && o.kind === 'itemstack' ? o.item : o); if (r && r.regId) { item = r.regId; break; } } }
        const named = p => { const re = new RegExp('/textures/(?:entity|entities)/(?:.*/)?' + info.id.replace(/[^a-z0-9_]/g, '') + '(?:_0)?\\.png$'); return [...p].find(f => re.test(f)) || null; };
        texture = itemTexture(item) || texture || named(files) || itemTexture(rec.ns + ':' + rec.id) || itemTexture(rec.ns + ':' + rec.id.replace(/_(entity|projectile|thrown)$/, ''));
        return texture ? flat('sprite', texture, info.kind === 'mob' ? 'other' : info.kind) : null;
    }

    // ------------------------------------------------------------------ mods without readable code
    /** Builds a record from what the older, name-based analysis found (old = one entry of modInfo.entities). */
    function fromCatalog(old, modInfo) {
        const texturePath = old.texturePath || '', a = old.attributes || {}, size = old.dimensions || {}, shape = old.geometry || {};
        const rec = {
            ns: old.modid || modInfo.modId || 'mod', id: old.id, kind: old.isProjectile ? 'projectile' : 'mob', base: '', category: '',
            width: number(size.width) || number(old.collision_width) || number(shape.collision_width) || 0.6, height: number(size.height) || number(old.collision_height) || number(shape.collision_height) || 1.8, fireImmune: false,
            attributes: { MAX_HEALTH: number(a.health), MOVEMENT_SPEED: number(a.speed), ATTACK_DAMAGE: number(a.attack), FOLLOW_RANGE: number(a.followRange), KNOCKBACK_RESISTANCE: number(a.knockback) },
            placement: null, brain: null, projectile: null, sounds: {}, spawns: [], rig: null, hint: {}, notes: [], egg: null, archetype: old.archetype || '', cls: '', guessed: true
        };
        for (const k of Object.keys(rec.attributes)) if (rec.attributes[k] === undefined) delete rec.attributes[k];
        const geometry = old.geometry && (old.geometry.bones ? old.geometry : (old.geometry['minecraft:geometry'] || [])[0]);
        if (!geometry || !geometry.bones) return rec;
        const animations = {}, notes = new Set(), read = j => { try { Object.assign(animations, D.FileRig.animations(typeof j === 'string' ? j : JSON.stringify(j), notes)); } catch (e) { notes.add('an animation file could not be read'); } };
        if (old.animations && old.hasAnimation) read(old.animations);
        else for (const f of (modInfo.animationFiles || []).filter(f => sameName(f.name || f.path, old.id))) read(f.content);
        const textures = { default: texturePath }, variants = [];
        for (const [i, v] of (old.variants || []).filter(v => v.path).entries()) { const key = 'skin_' + i; textures[key] = v.path; variants.push({ name: v.name, texture: v.path, key }); }
        rec.rig = D.FileRig.build({
            source: 'files', kind: rec.kind, geometries: [{ key: 'default', geometry: toPlain(geometry), when: null }], animations, textures, variants: variants.length > 1 ? variants : [], notes: [...notes],
            roleOf: id => roleOf(id), scale: { adult: 1, baby: 0.5, depends: false }
        });
        if (old.hasModel === false) rec.notes.push('no model in the mod: a simple stand-in is used');
        return rec;
    }
    const number = v => (typeof v === 'number' && isFinite(v) ? v : undefined);
    const sameName = (file, id) => { const f = String(file).split('/').pop().toLowerCase().replace(/\.(animation|animations|geo)?\.?json$/, '').replace(/[^a-z0-9]/g, ''), n = id.replace(/[^a-z0-9]/g, ''); return f === n || f === n + 'animation' || f === n + 'animations' || f === n + 'entity'; };
    /** The older parser marks some bones and cubes with fields of its own. */
    const toPlain = g => ({
        identifier: g.identifier, texture_width: g.texture_width || (g.description && g.description.texture_width) || 64, texture_height: g.texture_height || (g.description && g.description.texture_height) || 64,
        visible_bounds_width: g.visible_bounds_width, visible_bounds_height: g.visible_bounds_height, visible_bounds_offset: g.visible_bounds_offset,
        bones: g.bones.map(b => { const o = { name: b.name, pivot: b.pivot || [0, 0, 0] }; if (b.parent) o.parent = b.parent; if (b.rotation) o.rotation = b.rotation; if (b.mirror) o.mirror = true; if (b.cubes) o.cubes = b.cubes.map(c => { const q = { origin: c.origin, size: c.size, uv: c.uv }; if (c.pivot) q.pivot = c.pivot; if (c.rotation) q.rotation = c.rotation; if (c.inflate) q.inflate = c.inflate; if (c.mirror) q.mirror = true; return q; }); return o; })
    });
    function roleOf(id) {
        const n = id.toLowerCase();
        for (const [role, re] of [['death', /death|die|dying/], ['attack', /attack|bite|swing|slash|slam|punch|melee|shoot|cast/], ['hurt', /hurt|damage/], ['sleep', /sleep/], ['sit', /sit|rest/], ['swim', /swim/], ['fly', /fly|flight|glide|hover|air/], ['run', /run|sprint|charge|gallop/], ['walk', /walk|move|crawl/], ['spawn', /spawn|emerge|appear/], ['jump', /jump|leap/], ['idle', /idle|stand|breath/]]) if (re.test(n)) return role;
        return 'other';
    }

    return { read, fromCatalog, flat, LIMIT };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { ModCode };
else if (typeof self !== 'undefined') self.ModCode = ModCode;
