/**
 * Puts a mod together for the page and the pack writer: its code (js/mod-code.js), its data files and, where the code
 * can't be read, the name-based catalogue of js/mod-parser.js.
 *
 *   ModData.view(zip)                                -> { files, source }   the same archive with tidy paths (source zips, nested jars)
 *   await ModData.finish({ zip, modInfo, onProgress })                       fills in modInfo (see "what the page gets" below)
 *   ModData.attach(modInfo, open)                                            adds modInfo.read(path) -> Promise<bytes | null>
 *
 * What the page gets:
 *   entities [{ id, ns, name, kind, rec, extra, hasModel, hasAnimation, texturePath }]   rec = record for BedrockMob / BedrockEntity
 *   items    [{ id, ns, displayName, rec }]      blocks [{ id, ns, displayName, rec, state }]
 *   eggs     [{ id, entity, primary, secondary }]
 *   data     { states, models, refs, itemTags, blockTags, loot, recipes, lang, sounds }
 *   code     { ok, notes, skipped, classes, ms }
 */

/* global ModCode, BedrockData */
const ModData = (() => {
    'use strict';
    const node = typeof module !== 'undefined' && module.exports;
    const D = { get ModCode() { return node ? require('./mod-code.js').ModCode : ModCode; }, get Data() { return node ? require('./bedrock-data.js').BedrockData : BedrockData; } };
    const title = id => String(id || '').split('/').pop().replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());

    // ------------------------------------------------------------------ the archive
    /** Source archives keep their files in src/main/resources: the same files under the names they have in a finished mod. */
    function view(zip) {
        const names = Object.keys(zip.files);
        if (names.some(n => /^assets\/[^/]+\//.test(n))) return { files: zip.files, source: false };
        const files = {}, top = /^[^/]+\/(?=assets\/|data\/|META-INF\/)/;
        for (const n of names) {
            const m = /^(?:.*\/)?src\/[^/]+\/(?:resources|generated)\/(?:resources\/)?(.+)$/.exec(n), name = m ? m[1] : top.test(n) ? n.replace(top, '') : n;
            if (!files[name] || !zip.files[n].dir) files[name] = zip.files[n];
        }
        return { files, source: true };
    }

    /** Some mods are only a wrapper around the real jar. Returns the inner archive's name or null. */
    function nested(zip) {
        const names = Object.keys(zip.files);
        if (names.some(n => /^(?:.*\/)?assets\/[^/]+\/(?:textures|models|geo|blockstates|lang)\//.test(n))) return null;
        const size = n => { const d = zip.files[n]._data; return (d && d.uncompressedSize) || 0; };
        return names.filter(n => /^META-INF\/(?:jarjar|jars)\/[^/]+\.jar$/i.test(n)).sort((a, b) => size(b) - size(a))[0] || null;
    }

    async function gather(files, paths, use) {
        for (let i = 0; i < paths.length; i += 64) await Promise.all(paths.slice(i, i + 64).map(async p => { try { use(p, await files[p].async('text')); } catch (e) { /* damaged file */ } }));
    }

    // ------------------------------------------------------------------ data files
    const FILE = {
        states: /^assets\/([^/]+)\/blockstates\/(.+)\.json$/, models: /^assets\/([^/]+)\/models\/(?!entity\/)(.+)\.json$/, refs: /^assets\/([^/]+)\/items\/(.+)\.json$/, equipment: /^assets\/([^/]+)\/(?:models\/)?equipment\/(.+)\.json$/,
        tags: /^data\/([^/]+)\/tags\/(items?|blocks?)\/(.+)\.json$/, loot: /^data\/([^/]+)\/loot_tables?\/(.+)\.json$/, recipes: /^data\/([^/]+)\/recipes?\/(.+)\.json$/, lang: /^assets\/([^/]+)\/lang\/([^/]+)\.(json|lang)$/
    };
    const NAME = /^(?:entity|item|block|tile)\./;

    async function collect(files) {
        const out = { states: {}, models: {}, refs: {}, equipment: {}, itemTags: {}, blockTags: {}, loot: {}, recipes: [], lang: {}, bad: [] };
        const paths = Object.keys(files).filter(n => !files[n].dir && Object.values(FILE).some(re => re.test(n)));
        await gather(files, paths, (p, text) => {
            const lang = FILE.lang.exec(p);
            if (lang) {
                const code = lang[2].toLowerCase(), to = (out.lang[code] = out.lang[code] || {});
                if (lang[3] === 'lang') for (const l of text.split(/\r?\n/)) { const i = l.indexOf('='); if (i > 0 && l[0] !== '#' && NAME.test(l)) to[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
                else { let j = null; try { j = D.Data.json(text); } catch (e) { out.bad.push(p); } for (const [k, v] of Object.entries(j || {})) if (typeof v === 'string' && NAME.test(k)) to[k] = v; }
                return;
            }
            let j;
            try { j = D.Data.json(text); } catch (e) { out.bad.push(p); return; }
            if (!j || typeof j !== 'object') return;
            let m;
            if ((m = FILE.states.exec(p))) out.states[m[1] + ':' + m[2]] = j;
            else if ((m = FILE.equipment.exec(p))) out.equipment[m[1] + ':' + m[2]] = j;
            else if ((m = FILE.models.exec(p))) out.models[p] = j;
            else if ((m = FILE.refs.exec(p))) { const ref = modelRef(j.model); if (ref) out.refs[m[1] + ':' + m[2]] = ref; } else if ((m = FILE.tags.exec(p))) {
                const to = m[2][0] === 'i' ? out.itemTags : out.blockTags, id = m[1] + ':' + m[3];
                to[id] = [...(to[id] || []), ...(j.values || []).map(v => (typeof v === 'string' ? v : v && v.id)).filter(Boolean)];
            } else if ((m = FILE.loot.exec(p))) out.loot[m[1] + ':' + m[2]] = j;
            else if ((m = FILE.recipes.exec(p))) out.recipes.push({ name: m[1] + ':' + m[2], path: p, json: j });
        });
        out.recipes.sort((a, b) => (a.name < b.name ? -1 : 1));
        return out;
    }

    /** Item definitions of 1.21.4+: the first ordinary model in them. */
    function modelRef(m, depth = 0) {
        if (!m || typeof m !== 'object' || depth > 6) return null;
        if (typeof m.model === 'string') return m.model;
        for (const next of [m.fallback, m.on_false, m.model, m.on_true, ...(m.models || []), ...((m.cases || []).map(c => c.model)), ...((m.entries || []).map(c => c.model))]) { const r = modelRef(next, depth + 1); if (r) return r; }
        return typeof m.base === 'string' ? m.base : null;
    }

    /** Entry points of Fabric and Quilt mods. */
    async function entrypoints(files) {
        const list = [], add = v => { for (const e of [].concat(v || [])) { const s = typeof e === 'string' ? e : e && e.value; if (s) list.push(s); } };
        for (const n of ['fabric.mod.json', 'quilt.mod.json']) {
            if (!files[n]) continue;
            let j;
            try { j = D.Data.json(await files[n].async('text')); } catch (e) { continue; }
            const e = j.entrypoints || (j.quilt_loader && j.quilt_loader.entrypoints) || {};
            for (const k of ['main', 'init', 'client', 'client_init']) add(e[k]);
            if (list.length) break;
        }
        return [...new Set(list)];
    }

    // ------------------------------------------------------------------ records for mods without readable code
    const SLOTS = { 'slot.armor.head': 'helmet', 'slot.armor.chest': 'chestplate', 'slot.armor.legs': 'leggings', 'slot.armor.feet': 'boots' };
    function itemRecord(o, ns) {
        const rec = { ns, id: o.id, type: 'item', stack: o.maxStackSize || 64, guessed: true };
        if (o.foil) rec.foil = true;
        if (o.armor && SLOTS[o.armor.slot]) { rec.type = 'armor'; rec.armor = { slot: SLOTS[o.armor.slot], material: o.id.replace(/_(helmet|chestplate|leggings|boots|hat|cap|tunic|pants)$/, ''), protection: o.armor.protection }; rec.durability = o.armor.durability; rec.stack = 1; } else if (o.isFood && o.food) { rec.type = 'food'; rec.food = { nutrition: o.food.nutrition, saturation: o.food.saturation_modifier, always: !!o.food.canAlwaysEat, meat: !!o.food.isMeat, fast: !!o.food.fast, effects: [] }; } else if (o.tool) { rec.type = 'tool'; rec.tool = { kind: { weapon: 'sword' }[o.itemType] || o.itemType, damage: o.tool.damage, speed: 6, level: 2 }; rec.durability = o.tool.durability; rec.stack = 1; }
        return rec;
    }
    const blockRecord = (o, ns) => ({ ns, id: o.id, base: '', chain: [], hardness: o.hardness, resistance: o.resistance, light: o.lightEmission || 0, sound: String(o.soundType || '').toUpperCase() || undefined, noCollision: !!o.noCollision, guessed: true });

    // ------------------------------------------------------------------ putting it together
    async function finish({ zip, modInfo, onProgress = () => {} }) {
        const { files } = view(zip), modid = modInfo.modId || 'mod', has = p => !!files[p] && !files[p].dir;
        onProgress({ phase: 'data', message: 'Reading recipes, loot tables and languages...' });
        const data = await collect(files);
        modInfo.data = data;
        modInfo.entrypoints = await entrypoints(files);

        let code = null;
        try { code = await D.ModCode.read({ zip: { files }, modInfo, onProgress }); } catch (e) { modInfo.codeError = e && e.message; }
        const own = code || { entities: [], items: [], blocks: [], sounds: {}, notes: [], skipped: [], stats: { classes: 0, ms: 0 } };
        data.sounds = own.sounds;
        modInfo.code = { ok: own.entities.length + own.items.length + own.blocks.length > 0, notes: own.notes, skipped: own.skipped, classes: own.stats.classes, ms: own.stats.ms, error: modInfo.codeError || null };

        const english = Object.assign({}, data.lang.en_us), text = (...keys) => { for (const k of keys) if (english[k]) return english[k]; return null; };
        const named = (kind, ns, id) => { const dots = id.replace(/\//g, '.'); return text(`${kind}.${ns}.${dots}`, `${kind}.${ns}.${id}`, `${kind}.${ns}.${dots}.name`, `${kind}.${dots}.name`, `${kind === 'block' ? 'tile' : kind}.${ns}.${dots}.name`, `${kind === 'block' ? 'tile' : kind}.${dots}.name`); };

        // ---- mobs
        const old = new Map((modInfo.entities || []).map(e => [e.id, e])), entities = [];
        for (const rec of own.entities) {
            const o = old.get(rec.id), rig = rec.rig;
            const e = { id: rec.id, ns: rec.ns, name: named('entity', rec.ns, rec.id) || (o && o.name) || title(rec.id), kind: rec.kind, rec, source: 'code' };
            e.extra = rec.kind === 'other' || !!rec.part;
            if (!rig && o && o.geometry && o.texturePath) { try { rec.rig = D.ModCode.fromCatalog(o, modInfo).rig; } catch (err) { /* stays without a model */ } }
            entities.push(describe(e, has));
        }
        if (!own.entities.length) for (const o of modInfo.entities || []) {
            let rec;
            try { rec = D.ModCode.fromCatalog(o, modInfo); } catch (err) { rec = Object.assign(D.ModCode.fromCatalog(Object.assign({}, o, { geometry: null }), modInfo), { notes: ['its model could not be read: ' + err.message] }); }
            const e = Object.assign({}, o, { ns: rec.ns, kind: rec.kind, rec, source: 'files', extra: false });
            const model = o.hasModel;
            describe(e, has);
            if (!model) e.hasModel = false;
            entities.push(e);
        }
        modInfo.entities = entities;

        // ---- blocks: only what the mod registers, or (without code) what has a block state
        const oldBlocks = new Map((modInfo.blocks || []).map(b => [b.id, b])), blocks = [];
        const skipBlock = r => /Liquid|Fluid/.test([r.base, ...(r.chain || [])].join(' ')) || /(^|_)air$/.test(r.id);
        for (const rec of own.blocks) {
            if (skipBlock(rec)) continue;
            const state = data.states[rec.ns + ':' + rec.id] || null;
            blocks.push({ id: rec.id, ns: rec.ns, displayName: named('block', rec.ns, rec.id) || title(rec.id), rec, state });
        }
        if (!own.blocks.length) for (const o of oldBlocks.values()) {
            const ns = o.modid || modid, state = data.states[ns + ':' + o.id];
            if (state) blocks.push(Object.assign({}, o, { ns, rec: blockRecord(o, ns), state }));
        }
        modInfo.blocks = blocks;

        // ---- items; spawn eggs and plain block items are made from their mob or block
        const blockIds = new Set(blocks.map(b => b.ns + ':' + b.id)), items = [], eggs = [], blockItems = [];
        for (const rec of own.items) {
            const full = rec.ns + ':' + rec.id;
            if (rec.type === 'spawn_egg') { if (rec.egg && rec.egg.entity) eggs.push({ id: full, entity: rec.egg.entity, primary: rec.egg.primary, secondary: rec.egg.secondary }); continue; }
            if (blockIds.has(full)) { blockItems.push(full); continue; }
            items.push({ id: rec.id, ns: rec.ns, displayName: named('item', rec.ns, rec.id) || (rec.block && named('block', ...rec.block.split(':'))) || title(rec.id), rec });
        }
        if (!own.items.length) for (const o of modInfo.items || []) {
            const ns = o.modid || modid;
            if (blockIds.has(ns + ':' + o.id)) continue;
            items.push(Object.assign({}, o, { ns, rec: itemRecord(o, ns) }));
        }
        modInfo.items = items;
        modInfo.eggs = eggs;
        // without code every block counts as one the player can hold
        modInfo.blockItems = own.items.length ? blockItems : [...blockIds];

        // ---- what only the reading itself needed
        for (const k of ['classModels', 'entityBehaviorSources', 'entityBehaviorClasses', 'itemClasses', 'blockClasses', 'blocksAndItems', 'rawFiles', 'blockModels', 'itemModels', 'blockStates', 'geoModels', 'javaModels', 'javaAnimations', 'animationFiles', 'entityTags', 'entityLootTables', 'blockLootTables', 'biomeModifiers', 'titles', 'standaloneTextures', 'blockTextures', 'itemTextures', 'translations', 'recipes']) delete modInfo[k];
        modInfo.textureCount = (modInfo.entityTextures || []).length;
        delete modInfo.entityTextures;
        modInfo.recipes = data.recipes;
        return modInfo;
    }

    /** Facts the page shows about a mob. */
    function describe(e, has) {
        const rig = e.rec.rig, path = rig && (rig.textures.default || Object.values(rig.textures)[0]);
        e.hasModel = !!rig;
        e.hasAnimation = !!rig && (rig.clips || []).length + Object.values(rig.animations || {}).filter(a => a.role && a.role !== 'setup').length > 0;
        if (path) e.texturePath = path;
        e.hasTexture = !!path && has(path);
        return e;
    }

    // ------------------------------------------------------------------ files on demand
    /** open() -> Promise<JSZip>. The archive is opened once, when something first asks for a file. */
    function attach(modInfo, open) {
        let ready = null;
        const cache = new Map();
        const read = path => {
            if (!cache.has(path)) cache.set(path, (async () => {
                ready = ready || (async () => {
                    let zip = await open();
                    if (modInfo.nested && zip.files[modInfo.nested]) zip = await zip.constructor.loadAsync(await zip.files[modInfo.nested].async('uint8array'));
                    return view(zip).files;
                })();
                const files = await ready, f = files[path];
                return f && !f.dir ? f.async('uint8array') : null;
            })());
            return cache.get(path);
        };
        Object.defineProperty(modInfo, 'read', { value: read, enumerable: false, configurable: true, writable: true });
        return modInfo;
    }

    return { view, nested, collect, finish, attach, title };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { ModData };
else if (typeof self !== 'undefined') self.ModData = ModData;
