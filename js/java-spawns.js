/**
 * Where a mod's mobs live.
 *
 *   JavaSpawns.prepare(mod, tags)     before mod.boot(): teaches the interpreter about biomes (tags = the mod's own biome tags)
 *   JavaSpawns.read(mod)              runs the mod's own spawn code once for every vanilla biome (and for the structures it asks
 *                                     about) and notes what it adds: exact weights, group sizes and biomes, without guessing
 *   JavaSpawns.files(files, tags)     spawns that are written down as data: Forge and NeoForge biome modifiers, spawn tables
 *   JavaSpawns.stats(json, tags)      what a mob's own data file tells about it (favourite food, diet, biomes, temper, ...)
 *
 * Every spawn is { type: 'ns:id', weight, min, max, biomes: [keys of BedrockIds] , place? }.
 */

/* global BedrockIds, JObj, JavaVM, JavaClass */
const JavaSpawns = (() => {
    'use strict';
    const node = typeof module !== 'undefined' && module.exports;
    const Ids = node ? require('./bedrock-ids.js').BedrockIds : BedrockIds;
    const Obj = () => (node ? require('./java-vm.js').JObj : JObj);
    const VM = () => (node ? require('./java-vm.js').JavaVM : JavaVM);
    const Cls = () => (node ? require('./java-class.js').JavaClass : JavaClass);

    // ------------------------------------------------------------------ what each vanilla biome is
    const names = text => text.trim().split(/\s+/);
    const NETHER = names('nether_wastes basalt_deltas soul_sand_valley crimson_forest warped_forest the_nether nether');
    const END = names('the_end end_highlands end_midlands small_end_islands end_barrens');
    const SNOWY = 'snowy_plains snowy_tundra ice_spikes snowy_mountains snowy_taiga snowy_taiga_hills snowy_beach frozen_river frozen_ocean deep_frozen_ocean snowy_slopes grove jagged_peaks frozen_peaks';
    const HOT = 'desert desert_hills desert_lakes badlands eroded_badlands wooded_badlands badlands_plateau savanna savanna_plateau windswept_savanna shattered_savanna jungle jungle_hills bamboo_jungle sparse_jungle jungle_edge mangrove_swamp stony_peaks warm_ocean';
    const MESA = 'badlands eroded_badlands wooded_badlands badlands_plateau', SAVANNA = 'savanna savanna_plateau windswept_savanna shattered_savanna', JUNGLE = 'jungle jungle_hills bamboo_jungle sparse_jungle jungle_edge';
    const HILLS = 'windswept_hills windswept_forest windswept_gravelly_hills mountains wooded_mountains gravelly_mountains', DEEP = 'deep_ocean deep_frozen_ocean deep_lukewarm_ocean deep_cold_ocean';
    const OCEAN = 'ocean frozen_ocean warm_ocean lukewarm_ocean cold_ocean ' + DEEP, RIVER = 'river frozen_river', CAVES = 'lush_caves dripstone_caves deep_dark';
    const TAIGA = 'taiga taiga_hills snowy_taiga snowy_taiga_hills old_growth_pine_taiga old_growth_spruce_taiga giant_tree_taiga giant_spruce_taiga', PEAKS = 'jagged_peaks frozen_peaks stony_peaks', SLOPES = 'snowy_slopes grove meadow cherry_grove';
    const FOREST = 'forest flower_forest wooded_hills birch_forest birch_forest_hills tall_birch_forest old_growth_birch_forest dark_forest dark_forest_hills pale_garden';
    /** Words used by tags (is_forest), by Forge's old biome types (FOREST) and by the old biome categories. */
    const WORDS = {
        ocean: OCEAN, deep_ocean: DEEP, shallow_ocean: 'ocean frozen_ocean warm_ocean lukewarm_ocean cold_ocean', river: RIVER, water: OCEAN + ' ' + RIVER, aquatic: OCEAN + ' ' + RIVER, beach: 'beach snowy_beach', mountain: PEAKS + ' ' + SLOPES + ' ' + HILLS + ' snowy_mountains', hill: HILLS, hills: HILLS, extreme_hills: HILLS,
        forest: FOREST + ' grove', taiga: TAIGA, jungle: JUNGLE, savanna: SAVANNA, badlands: MESA, mesa: MESA, hot: HOT, warm: HOT, cold: SNOWY + ' taiga taiga_hills old_growth_spruce_taiga old_growth_pine_taiga giant_tree_taiga giant_spruce_taiga cold_ocean deep_cold_ocean',
        sparse: SAVANNA + ' wooded_badlands sparse_jungle jungle_edge windswept_forest wooded_mountains', dense: 'dark_forest dark_forest_hills jungle bamboo_jungle mangrove_swamp old_growth_birch_forest old_growth_spruce_taiga', dense_vegetation: 'dark_forest jungle bamboo_jungle old_growth_birch_forest old_growth_spruce_taiga', wet: 'jungle jungle_hills bamboo_jungle sparse_jungle jungle_edge swamp swamp_hills mangrove_swamp beach lush_caves dripstone_caves', dry: 'desert desert_hills desert_lakes ' + MESA + ' ' + SAVANNA,
        coniferous: TAIGA + ' grove', coniferous_tree: TAIGA + ' grove', deciduous_tree: FOREST, savanna_tree: SAVANNA, jungle_tree: JUNGLE, spooky: 'dark_forest dark_forest_hills deep_dark pale_garden', dead: 'desert ' + MESA, lush: 'jungle bamboo_jungle flower_forest lush_caves', mushroom: 'mushroom_fields mushroom_field_shore', magical: 'ice_spikes flower_forest', rare: 'jungle_edge sparse_jungle mushroom_fields sunflower_plains ice_spikes flower_forest eroded_badlands bamboo_jungle old_growth_birch_forest savanna_plateau',
        plateau: 'wooded_badlands badlands_plateau savanna_plateau meadow', modified: '', desert: 'desert desert_hills desert_lakes', plains: 'plains sunflower_plains ' + SAVANNA, swamp: 'swamp swamp_hills mangrove_swamp', sandy: 'desert desert_hills desert_lakes ' + MESA + ' beach', snowy: SNOWY, icy: SNOWY, snowy_plains: 'snowy_plains snowy_tundra ice_spikes', wasteland: 'snowy_plains snowy_tundra', cave: CAVES, underground: CAVES,
        peak: PEAKS, mountain_peak: PEAKS, slope: SLOPES, mountain_slope: SLOPES, windswept: 'windswept_hills windswept_forest windswept_gravelly_hills windswept_savanna', floral: 'flower_forest meadow cherry_grove sunflower_plains', birch_forest: 'birch_forest birch_forest_hills tall_birch_forest old_growth_birch_forest', dark_forest: 'dark_forest dark_forest_hills', old_growth: 'old_growth_birch_forest old_growth_pine_taiga old_growth_spruce_taiga', stony_shores: 'stony_shore stone_shore', temperate: 'plains sunflower_plains ' + FOREST,
        nether: NETHER.join(' '), end: END.join(' '), theend: END.join(' '), outer_end_island: 'end_highlands end_midlands end_barrens', nether_forest: 'crimson_forest warped_forest', void: ''
    };
    const SETS = new Map(Object.entries(WORDS).map(([k, v]) => [k, new Set(v ? names(v) : [])]));
    const NAMES = [...new Set([].concat(...[...SETS.values()].map(s => [...s])))].filter(n => n !== 'nether' && n !== 'the_nether');
    const OVERWORLD = new Set(NAMES.filter(n => !NETHER.includes(n) && !END.includes(n)));
    SETS.set('overworld', OVERWORLD);
    /** The old category of a biome: there is exactly one per biome. */
    const CATEGORY = [['THEEND', 'end'], ['NETHER', 'nether'], ['UNDERGROUND', 'cave'], ['MUSHROOM', 'mushroom'], ['OCEAN', 'ocean'], ['RIVER', 'river'], ['BEACH', 'beach'], ['SWAMP', 'swamp'], ['TAIGA', 'taiga'], ['MESA', 'mesa'], ['JUNGLE', 'jungle'], ['SAVANNA', 'savanna'], ['DESERT', 'desert'], ['ICY', 'snowy_plains'], ['EXTREME_HILLS', 'extreme_hills'], ['MOUNTAIN', 'peak'], ['FOREST', 'forest'], ['PLAINS', 'plains']];
    const categoryOf = b => { const c = CATEGORY.find(([, w]) => SETS.get(w).has(b)); return c ? c[0] : 'NONE'; };

    // ------------------------------------------------------------------ structures some mobs only appear in
    const STRUCTURE_ORDER = names('pillager_outpost mineshaft mineshaft_mesa mansion jungle_pyramid desert_pyramid igloo shipwreck shipwreck_beached swamp_hut stronghold monument ocean_ruin_cold ocean_ruin_warm fortress nether_fossil end_city buried_treasure bastion_remnant village_plains village_desert village_savanna village_snowy village_taiga');
    const STRUCTURES = { pillager_outpost: 'plains', mineshaft: 'caves', mineshaft_mesa: 'mesa', mansion: 'roofed', woodland_mansion: 'roofed', jungle_pyramid: 'jungle', jungle_temple: 'jungle', desert_pyramid: 'desert', igloo: 'ice_plains', shipwreck: 'ocean', shipwreck_beached: 'beach', swamp_hut: 'swamp', stronghold: 'caves', monument: 'ocean+deep', ocean_monument: 'ocean+deep', ocean_ruin_cold: 'ocean+cold', ocean_ruin_warm: 'ocean+warm', fortress: 'nether_wastes', nether_fossil: 'soulsand_valley', end_city: 'the_end', buried_treasure: 'beach', bastion_remnant: 'nether_wastes', village_plains: 'plains', village_desert: 'desert', village_savanna: 'savanna', village_snowy: 'ice_plains', village_taiga: 'taiga', ancient_city: 'deep_dark', trail_ruins: 'taiga' };
    const structureOf = o => {
        const n = String(o.name || o.label || '').split('.').pop();
        const srg = /^f_2098(\d\d)_$/.exec(n);
        if (srg && STRUCTURE_ORDER[+srg[1] - 45]) return STRUCTURE_ORDER[+srg[1] - 45];
        return n.toLowerCase();
    };

    const tidy = id => { const t = String(id || '').toLowerCase().replace(/^#/, ''); return t.includes(':') ? t : 'minecraft:' + t; };

    /** Is a place (biome or structure name) in a tag? The mod's own tag files count as well. */
    const inTag = (place, tag, own, depth = 0) => {
        const id = tidy(tag);
        for (const raw of (own && own.get(id)) || []) {
            const v = typeof raw === 'string' ? raw : raw && raw.id;
            if (!v) continue;
            if (v[0] === '#' ? depth < 6 && inTag(place, v, own, depth + 1) : tidy(v) === 'minecraft:' + place) return true;
        }
        const [word, dim] = id.split(':').pop().replace(/^is_|^in_/, '').split('/');
        if (place === word) return true;
        const set = SETS.get(word) || SETS.get(word.replace(/s$/, ''));
        return !!set && set.has(place) && (!dim || !SETS.has(dim) || SETS.get(dim).has(place));
    };

    // ------------------------------------------------------------------ teaching the interpreter about biomes
    const install = (mod, own) => {
        const vm = mod.vm, N = vm.natives, K = N.kind, C = N.cls, INIT = N.init, S = vm.S, PASS = VM().PASS, J = Obj();
        const kind = o => (o instanceof J ? o.kind : '');
        const makeId = name => { const o = vm.alloc('net/minecraft/resources/ResourceLocation'); vm.call('special', { owner: 'net/minecraft/resources/ResourceLocation', name: '<init>', desc: '(Ljava/lang/String;)V' }, [o, name], S.T); return o; };
        const text = o => (typeof o === 'string' ? o : o instanceof J ? (o.kind === 'rkey' ? text(o.path) : mod.mc.idText(o) || '') : '');
        const state = { now: null, found: null, born: new Set() };
        const place = name => 'minecraft:' + name;
        const key = name => vm.internObject('biomekey.' + name, () => vm.make('rkey', { registry: null, path: makeId(place(name)) }));
        const biome = name => vm.internObject('biome.' + name, () => vm.make('biome', { biome: name }, 'net/minecraft/world/level/biome/Biome'));
        /** Does the current place match a tag, key, id or predicate? */
        const matches = (name, q, x) => {
            switch (kind(q)) {
                case 'tag': return inTag(name, q.tag, own) ? 1 : 0;
                case 'rkey': return tidy(text(q)) === place(name) ? 1 : 0;
                case 'id': return tidy(text(q)) === place(name) ? 1 : 0;
                case 'fn': return vm.callFn(q, [key(name)], x.path);
                case 'ext': case 'opaque': return structureOf(q) === name || String(q.name || '').toLowerCase() === name || (/^field_|^f_|^class_/.test(String(q.name || '')) ? 0 : 0) ? 1 : 0;
                default: return typeof q === 'string' ? (tidy(q) === place(name) ? 1 : 0) : 0;
            }
        };
        const holderLike = {
            is: (v, s, a, x) => matches(s.biome, a[0], x), unwrapKey: (v, s) => vm.make('optional', { value: key(s.biome) }), unwrap: (v, s) => vm.make('either', { left: key(s.biome) }), getKey: (v, s) => key(s.biome),
            value: (v, s) => biome(s.biome), get: (v, s) => biome(s.biome), isBound: () => 1, getRegisteredName: (v, s) => place(s.biome), hasTag: (v, s, a, x) => matches(s.biome, a[0], x), containsTag: (v, s, a, x) => matches(s.biome, a[0], x),
            tags: (v, s) => vm.list(tagList(s.biome)), getTagKeys: (v, s) => vm.list(tagList(s.biome))
        };
        /** Tags of the current place, for code that walks through them. */
        const tagList = name => {
            const out = [];
            for (const [w, set] of SETS) if (set.has(name)) for (const n of ['minecraft:is_', 'forge:is_', 'c:is_', 'c:']) out.push(n + w);
            for (const t of own ? own.keys() : []) if (inTag(name, t, own)) out.push(t);
            return out.map(t => vm.make('tag', { registry: 'biome', tag: t, label: '#' + t }));
        };
        K.biomeholder = holderLike;
        K.biome = Object.assign({}, holderLike, { getRegistryName: (v, s) => makeId(place(s.biome)), getBiomeCategory: (v, s, a, x) => constant(x, s.biome), getCategory: (v, s, a, x) => constant(x, s.biome), coldEnoughToSnow: (v, s) => (SETS.get('snowy').has(s.biome) ? 1 : 0) });
        K.either = { map: (v, s, a, x) => vm.callFn(a[0], [s.left], x.path), left: (v, s) => vm.make('optional', { value: s.left }), right: () => vm.make('optional', { value: null }), ifLeft: (v, s, a, x) => { vm.callFn(a[0], [s.left], x.path); return s; }, ifRight: (v, s) => s, orThrow: (v, s) => s.left };
        const constant = (x, name) => { const t = Cls().descriptor(x.ref.desc).ret || ''; const cls = t.replace(/^L|;$/g, ''); return cls && t[0] === 'L' ? vm.constantObject(vm.names.cls(cls), categoryOf(name), cls) : PASS; };
        // Fabric's selection context
        K.biomectx = { getBiomeKey: (v, s) => key(s.biome), getBiome: (v, s) => biome(s.biome), getBiomeRegistryEntry: (v, s) => holder(s.biome), hasTag: holderLike.is, canGenerateIn: (v, s, a) => { const d = text(a[0]).toLowerCase() + String(a[0] && a[0].name || '').toLowerCase(); return SETS.get(/nether/.test(d) ? 'nether' : /end/.test(d) ? 'end' : 'overworld').has(s.biome) ? 1 : 0; }, '*': PASS };
        const holder = name => vm.make('biomeholder', { biome: name }, 'net/minecraft/core/Holder');
        // Forge's loading event (up to 1.18)
        K.biomeevent = { getName: (v, s) => makeId(place(s.biome)), getCategory: (v, s, a, x) => constant(x, s.biome), getSpawns: () => vm.make('spawnbuilder', {}), getGeneration: (v, s, a, x) => vm.unknown(Cls().descriptor(x.ref.desc).ret, 'generation'), '*': () => PASS };
        const typed = t => vm.constantObject('BiomeDictionary$Type', t.toUpperCase());
        const nameOf = o => tidy(o instanceof J && o.biome ? o.biome : text(o)).split(':').pop();
        C.BiomeDictionary = { getTypes: (v, _, a) => vm.list([...SETS].filter(([, s]) => s.has(nameOf(a[0]))).map(([w]) => typed(w))), hasType: (v, _, a) => { const w = String(a[1] && a[1].name || '').toLowerCase(), s = SETS.get(w); return s && s.has(nameOf(a[0])) ? 1 : 0; } };
        C.BiomeDictionary.getBiomes = (v, _, a) => vm.list([...(SETS.get(String(a[0] && a[0].name || '').toLowerCase()) || [])].map(key));
        // the registry of all biomes
        const registry = vm.make('biomeregistry', { label: 'BIOMES' });
        K.biomeregistry = {
            getValues: () => vm.list(NAMES.map(biome)), getKeys: () => vm.list(NAMES.map(n => makeId(place(n)))), getEntries: () => vm.list(NAMES.map(n => vm.make('entry', { pair: [key(n), biome(n)] }))), stream: () => vm.list(NAMES.map(biome)), iterator: () => vm.make('iter', { items: NAMES.map(biome), i: 0 }),
            getKey: (v, s, a) => (a[0] instanceof J && a[0].biome ? makeId(place(a[0].biome)) : PASS), getResourceKey: (v, s, a) => vm.make('optional', { value: a[0] instanceof J && a[0].biome ? key(a[0].biome) : null }), getValue: (v, s, a) => { const n = nameOf(a[0]); return NAMES.includes(n) ? biome(n) : null; }, get: (v, s, a) => { const n = nameOf(a[0]); return NAMES.includes(n) ? biome(n) : null; }, containsKey: (v, s, a) => (NAMES.includes(nameOf(a[0])) ? 1 : 0)
        };
        for (const c of ['ForgeRegistries', 'NeoForgeRegistries', 'BuiltInRegistries', 'BuiltinRegistries']) { const before = N.statics[c]; N.statics[c] = (v, name, ref) => (/^BIOMES?$/.test(name) ? registry : typeof before === 'function' ? before(v, name, ref) : before && before[name]); }
        const note = o => { if (state.found && kind(o) === 'spawnerdata' && o.spawn) state.found.push(o.spawn); };
        K.spawnlist = Object.assign({}, K.list, { add: (v, s, a) => { const o = a[a.length - 1]; if (!state.born.has(o)) note(o); return 1; }, addAll: (v, s, a) => { for (const o of (a[0] && a[0].items) || []) if (!state.born.has(o)) note(o); return 1; } });
        K.spawnbuilder = { getSpawner: () => vm.make('spawnlist', { items: [] }), addSpawn: (v, s, a) => { const o = a.find(q => kind(q) === 'spawnerdata'); if (o && !state.born.has(o)) note(o); return s; }, getMobSpawnSettings: (v, s) => s, getOrAddSpawnOverrides: (v, s) => s, getStructureSettings: (v, s) => s, '*': (v, s, a, x) => (/Builder;$/.test(x.ref.desc) ? s : PASS) };
        // data of one spawn: noted where it is made while a biome is being asked about
        for (const n of ['MobSpawnSettings$SpawnerData', 'MobSpawnInfo$Spawners', 'Biome$SpawnListEntry']) {
            const before = INIT[n];
            INIT[n] = (v, self, a, x) => {
                before(v, self, a, x);
                self.kind = 'spawnerdata';
                self.spawn = mod.mc.spawns[mod.mc.spawns.length - 1];
                if (state.found) { mod.mc.spawns.pop(); state.born.add(self); if (x.path !== S.F) state.found.push(self.spawn); }
            };
        }
        // Citadel's biome lists, used by Alex's Mobs, Ice and Fire and others: lists of conditions, one list has to hold
        INIT.SpawnBiomeData = (v, self) => { self.kind = 'biomedata'; self.pools = []; };
        K.biomedata = {
            addBiomeEntry: (v, s, a) => { const [type, negate, value, pool] = a; (s.pools[pool] = s.pools[pool] || []).push({ type: String(type && type.name || ''), negate: !!negate, value }); return s; },
            matches: (v, s, a) => { const b = a.find(q => q instanceof J && q.biome), name = b ? b.biome : nameOf(a[a.length - 1]); return s.pools.some(p => p && p.every(e => (/DICT|CATEGORY/.test(e.type) ? SETS.has(String(e.value).toLowerCase()) && SETS.get(String(e.value).toLowerCase()).has(name) : /TAG/.test(e.type) ? inTag(name, e.value, own) : tidy(e.value) === place(name)) !== e.negate)) ? 1 : 0; }
        };
        C.SpawnBiomeConfig = { create: (v, _, a) => a[1] };
        // reflection over the mod's own fields, which config code uses to walk through its settings
        K.class.getDeclaredFields = K.class.getFields = (v, s) => { const c = vm.program.get(s.name); return vm.array(c ? c.fields.map(f => vm.make('reflect', { owner: s.name, field: f })) : []); };
        K.reflect = { get: (v, s) => vm.getStatic({ owner: s.owner, name: s.field.name, desc: s.field.desc }), getName: (v, s) => s.field.name, setAccessible: () => undefined, getModifiers: (v, s) => s.field.access };
        for (const k of ['getKey', 'getValue']) if (!K.pairobj[k]) K.pairobj[k] = k === 'getKey' ? (v, s) => s.pair[0] : (v, s) => s.pair[1];
        // Fabric's selectors
        const selects = (sel, name, x) => {
            if (kind(sel) === 'fn') return !!vm.callFn(sel, [vm.make('biomectx', { biome: name })], x ? x.path : S.T);
            if (kind(sel) !== 'selector') return false;
            const any = () => sel.items.some(q => matches(name, q, { path: S.T }));
            switch (sel.how) {
                case 'or': return selects(sel.items[0], name) || selects(sel.items[1], name);
                case 'and': return selects(sel.items[0], name) && selects(sel.items[1], name);
                case 'negate': return !selects(sel.items[0], name);
                case 'all': case 'builtIn': case 'vanilla': return true;
                case 'foundInOverworld': return OVERWORLD.has(name);
                case 'foundInTheNether': return SETS.get('nether').has(name);
                case 'foundInTheEnd': return SETS.get('end').has(name);
                case 'excludeByKey': return !any();
                case 'categories': return sel.items.some(q => String(q && q.name || '').toUpperCase() === categoryOf(name));
                default: return any();
            }
        };
        K.selector = { or: (v, s, a) => vm.make('selector', { how: 'or', items: [s, a[0]] }), and: (v, s, a) => vm.make('selector', { how: 'and', items: [s, a[0]] }), negate: (v, s) => vm.make('selector', { how: 'negate', items: [s] }), test: (v, s, a) => (selects(s, a[0].biome) ? 1 : 0) };
        return { state, holder, event: (name, cls) => vm.make('biomeevent', { biome: name }, cls), biome, key, selects, makeId };
    };

    const PLACE = /^(Holder|Biome|BiomeLoadingEvent|ResourceKey|BiomeSelectionContext)$/;
    const MAKES = /^(MobSpawnSettings\$SpawnerData|MobSpawnInfo\$Spawners|Biome\$SpawnListEntry)$/;

    /** Methods that make spawns and are told the biome; helpers without a biome lead to the methods that call them. */
    const entryPoints = mod => {
        const p = mod.program, N = mod.names, start = [], callers = new Map();
        for (const n of p.names()) {
            const c = p.get(n);
            if (!c) continue;
            for (const m of c.methods) {
                const code = m.codeAt && c.code(m);
                if (!code) continue;
                for (const i of code.ins) {
                    if (i.op < 0xb6 || i.op > 0xb9 || !i.a) continue;
                    const cls = N.cls(i.a.owner);
                    if (MAKES.test(cls) && i.a.name === '<init>' || cls === 'MobSpawnSettings$Builder' && N.method(i.a.name) === 'addSpawn' || /^(MobSpawnInfoBuilder|MobSpawnSettingsBuilder)$/.test(cls) && /addSpawn|getSpawner/.test(N.method(i.a.name))) { if (!start.includes(m)) start.push(m); }
                    if (p.has(i.a.owner)) { const k = i.a.name + i.a.desc; if (!callers.has(k)) callers.set(k, new Set()); callers.get(k).add(m); }
                }
            }
        }
        const placed = m => Cls().descriptor(m.desc).args.some(t => t[0] === 'L' && PLACE.test(N.cls(t.slice(1, -1))));
        const out = new Set(), seen = new Set(), queue = [...start];
        for (let i = 0; i < queue.length && i < 200; i++) {
            const m = queue[i];
            if (seen.has(m)) continue;
            seen.add(m);
            const up = [...(callers.get(m.name + m.desc) || [])].filter(c => c !== m);
            if (placed(m) && !up.some(placed)) out.add(m);
            else queue.push(...up);
        }
        return [...out];
    };

    /** Has to be called before the mod boots: its settings code may already walk through biome lists. */
    const prepare = (mod, own) => { mod.places = install(mod, own); };

    const read = mod => {
        if (!mod.places) prepare(mod, null);
        const tools = mod.places, vm = mod.vm, out = new Map();
        const typeOf = t => (t && (t.regId || (t.label && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(t.label) ? t.label : ''))) || '';
        const add = (s, key, place) => {
            const type = typeOf(s.type);
            if (!type || !key) return;
            const k = [type, s.weight, s.min, s.max, place || ''].join('|');
            if (!out.has(k)) out.set(k, Object.assign({ type, weight: s.weight || 0, min: s.min || 1, max: Math.max(s.min || 1, s.max || 1), biomes: [] }, place ? { place } : null));
            const e = out.get(k);
            if (!e.biomes.includes(key)) e.biomes.push(key);
        };
        // spawns added through Fabric's API carry their selector
        for (const s of mod.mc.spawns) if (s.biomes) for (const b of NAMES) if (mod.quiet(() => tools.selects(s.biomes, b), 60000)) add(s, Ids.biomes(['minecraft:' + b])[0]);
        const jobs = entryPoints(mod), started = Date.now();
        for (const m of jobs) {
            const args = Cls().descriptor(m.desc).args.map((t, i) => ({ t, i, simple: t[0] === 'L' ? mod.names.cls(t.slice(1, -1)) : '' }));
            const first = args.findIndex(a => PLACE.test(a.simple));
            const structural = /tructure/.test(m.desc + m.name);
            const self = m.isStatic ? null : mod.instance(m.cls.name);
            if (!m.isStatic && !self) continue;
            const run = name => {
                const values = args.map(a => {
                    if ('ZBCSIJFD'.includes(a.t[0])) return 0;
                    if (a.i !== first) return /Builder$/.test(a.simple) ? vm.make('spawnbuilder', {}, a.t.slice(1, -1)) : a.simple === 'ResourceLocation' ? tools.makeId('minecraft:' + name) : vm.unknown(a.t, 'arg' + a.i + '.' + a.simple);
                    if (a.simple === 'BiomeLoadingEvent') return tools.event(name, a.t.slice(1, -1));
                    return a.simple === 'Biome' ? tools.biome(name) : a.simple === 'ResourceKey' ? tools.key(name) : a.simple === 'BiomeSelectionContext' ? vm.make('biomectx', { biome: name }) : tools.holder(name);
                });
                tools.state.found = [];
                tools.state.born = new Set();
                mod.quiet(() => vm.sandbox(() => mod.invoke(m, self, values)), 400000);
                const list = tools.state.found;
                tools.state.found = null;
                return list;
            };
            if (structural) {
                for (const name of Object.keys(STRUCTURES)) { if (Date.now() - started > 9000) break; for (const s of run(name)) add(s, STRUCTURES[name], name); }
            } else {
                for (const name of NAMES) {
                    if (Date.now() - started > 9000) break;
                    const keys = Ids.biomes(['minecraft:' + name]);
                    if (keys.length) for (const s of run(name)) add(s, keys[0]);
                }
            }
        }
        // code that adds spawns without saying where still tells how many and how often
        const known = new Set([...out.values()].map(s => s.type));
        for (const s of mod.mc.spawns) { const type = typeOf(s.type); if (type && !s.biomes && !known.has(type) && s.weight) out.set(type, { type, weight: s.weight, min: s.min || 1, max: Math.max(s.min || 1, s.max || 1), biomes: [] }); }
        for (const s of out.values()) s.biomes = simplify(s.biomes);
        return [...out.values()];
    };

    /** A list that names nearly every biome of a dimension means the dimension. */
    const simplify = keys => {
        const all = new Set([...OVERWORLD].map(n => Ids.biomes(['minecraft:' + n])[0]).filter(Boolean));
        const have = keys.filter(k => all.has(k));
        let out = have.length > all.size * 0.85 ? ['overworld', ...keys.filter(k => !all.has(k))] : keys;
        const nether = ['nether_wastes', 'crimson_forest', 'warped_forest', 'soulsand_valley', 'basalt_deltas'];
        if (nether.every(k => out.includes(k))) out = ['nether', ...out.filter(k => !nether.includes(k) && k !== 'nether')];
        // "savanna" already covers "savanna+plateau"
        return [...new Set(out)].filter(k => !k.includes('+') || !out.includes(k.split('+')[0]));
    };

    // ------------------------------------------------------------------ spawns written down as data
    const number = (...v) => { for (const x of v) if (typeof x === 'number' && isFinite(x)) return x; return undefined; };
    /** files: Map path -> parsed JSON. */
    const files = (list, own) => {
        const out = [];
        const add = (e, biomes) => {
            const type = String(e && (e.type || e.entity) || '');
            if (!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(type)) return;
            const g = e.minMaxCount || {}, min = number(e.minCount, e.min_count, e.size_min, e.min, g.min) || 1;
            out.push({ type, weight: number(e.weight) || 10, min, max: Math.max(min, number(e.maxCount, e.max_count, e.size_max, e.max, g.max) || min), biomes });
        };
        for (const [path, json] of list) {
            if (!json || typeof json !== 'object') continue;
            if (/(^|\/)(neo)?forge\/biome_modifier\//.test(path)) {
                const spawners = json.spawners;
                if (spawners && !/remove/.test(String(json.type))) for (const e of [].concat(spawners)) add(e, Ids.biomes(json.biomes, own));
            } else if (/spawn/.test(path) && Array.isArray(json.entries || json.spawns || json.spawners)) {
                for (const e of json.entries || json.spawns || json.spawners) add(e, Ids.biomes(e.biomes || json.biomes || [], own));
            }
        }
        return out;
    };

    /** Reads a mob's own data file: names differ from mod to mod, the words hardly do. */
    const stats = (json, itemList) => {
        const out = { foods: [], biomes: [] };
        const walk = (o, depth) => {
            if (!o || typeof o !== 'object' || depth > 5) return;
            if (Array.isArray(o)) { for (const v of o) walk(v, depth + 1); return; }
            for (const [k, v] of Object.entries(o)) {
                if (/^(breeding_?items?|favou?rite_?foods?|foods?|tempt_?items?)$/i.test(k)) for (const i of [].concat(v)) { if (typeof i === 'string' && i.includes(':')) out.foods.push(i); }
                else if (/^diet$/i.test(k) && typeof v === 'string' && itemList) out.foods.push(...(itemList(v) || []));
                else if (/^tam(ing|e)_?items?$/i.test(k)) out.tame = [].concat(v).filter(i => typeof i === 'string' && i.includes(':'));
                else if (/^temper(ament)?$/i.test(k) && typeof v === 'string') out.temper = /aggress|hostile/i.test(v) ? 'hostile' : /neutral|defens/i.test(v) ? 'neutral' : 'passive';
                else if (/biomes?$/i.test(k)) out.biomes.push(...conditions(v));
                else if (/^(max_?)?health$/i.test(k) && typeof v === 'number') out.health = Math.max(out.health || 0, v);
                else if (/^(attack(_?damage)?)$/i.test(k) && typeof v === 'number') out.damage = Math.max(out.damage || 0, v);
                else if (/^group_?count$/i.test(k) && typeof v === 'number') out.group = v;
                else walk(v, depth + 1);
            }
        };
        walk(json, 0);
        out.foods = [...new Set(out.foods)];
        out.biomes = [...new Set(out.biomes)];
        return out;
    };
    /** ["category|savanna"], [["resource|minecraft:river", "!category|icy"]], "#forge:is_hot", ... */
    const conditions = v => {
        const lists = Array.isArray(v) ? (v.some(Array.isArray) ? v.map(x => [].concat(x)) : v.map(x => [x])) : [[v]];
        const out = new Set();
        for (const l of lists) {
            const words = l.filter(x => typeof x === 'string');
            if (!words.length) continue;
            for (const n of NAMES) {
                const ok = words.every(w => { const not = w[0] === '!', body = w.replace(/^!/, ''), [how, what] = body.includes('|') ? body.split('|') : ['', body]; const hit = /category|dictionary/.test(how) ? (/category/.test(how) ? categoryOf(n).toLowerCase() === what.replace(/^the_end$/, 'theend') : (SETS.get(what) || new Set()).has(n)) : what[0] === '#' ? inTag(n, what) : tidy(what) === 'minecraft:' + n || (!what.includes(':') && (SETS.get(what) || new Set()).has(n)); return hit !== not; });
                if (ok) out.add(Ids.biomes(['minecraft:' + n])[0]);
            }
        }
        return simplify([...out].filter(Boolean));
    };

    return { prepare, read, files, stats, simplify, inTag, NAMES };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { JavaSpawns };
else if (typeof self !== 'undefined') self.JavaSpawns = JavaSpawns;
