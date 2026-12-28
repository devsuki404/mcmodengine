/**
 * The data files of an add-on: recipes, loot tables, sounds and languages.
 *
 *   BedrockData.json(text)                                  lenient JSON reader (comments, trailing commas, rubbish after the end)
 *   BedrockData.recipe({ name, json }, { ns, item, tags })  -> { files: [{ name, json }] } | { skipped: reason }
 *   BedrockData.loot(json, { item, tags, table, state })    -> { pools } | null
 *   BedrockData.sound('minecraft:cow_hurt')                 -> 'mob.cow.hurt' | null
 *   BedrockData.sounds(events, ns)                          -> { definitions, files: [{ from, to }], name(id) }
 *   BedrockData.locale('de_de')                             -> 'de_DE' | null
 */

/* global BedrockIds */
const BedrockData = (() => {
    'use strict';
    const Ids = typeof BedrockIds !== 'undefined' ? BedrockIds : require('./bedrock-ids.js').BedrockIds;
    const bare = s => String(s || '').replace(/^minecraft:/, '');
    const clean = s => String(s).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'unnamed';

    // ------------------------------------------------------------------ JSON
    function json(text) {
        const t = String(text || '').replace(/^\uFEFF/, '');
        try { return JSON.parse(t); } catch { /* read it again, less strictly */ }
        let out = '', depth = 0, started = false;
        for (let i = 0; i < t.length; i++) {
            const c = t[i];
            if (c === '"') {
                let j = i + 1;
                while (j < t.length && t[j] !== '"') { if (t[j] === '\\') j++; j++; }
                out += t.slice(i, j + 1).replace(/[\n\r\t]/g, ' ');
                i = j;
                continue;
            }
            if (c === '/' && t[i + 1] === '/') { while (i < t.length && t[i] !== '\n') i++; continue; }
            if (c === '/' && t[i + 1] === '*') { const e = t.indexOf('*/', i + 2); if (e < 0) break; i = e + 1; continue; }
            if (c === '{' || c === '[') { depth++; started = true; }
            if (c === '}' || c === ']') { out = out.replace(/,\s*$/, ''); depth--; }
            out += c;
            if (started && depth === 0) break;
        }
        return JSON.parse(out);
    }

    // ------------------------------------------------------------------ recipes
    const FORMAT = '1.20.10', MOST = 9;

    /**
     * One Java recipe. Ingredients that may be several things become one recipe for each of them (at most nine),
     * because Bedrock has no lists of alternatives.
     */
    function recipe({ name, json: source }, { ns, item, tags = new Map() }) {
        let j = source;
        if (!j || typeof j !== 'object') return { skipped: 'not a recipe' };
        // NeoForge and Forge wrap recipes that depend on another mod
        if (Array.isArray(j.recipes)) { const inner = j.recipes.find(r => r && (r.recipe || r.type)); if (inner) j = inner.recipe || inner; }
        const type = bare(j.type), id = clean(String(name).split(':').pop());
        let failed = null;
        const fail = why => { if (!failed) failed = why; return null; };
        const words = v => (typeof v === 'string' ? v : v && (v.item || v.id || (v.tag ? '#' + v.tag : ''))) || 'nothing';

        /** Everything an ingredient may be: [{ item }] or [{ tag }] */
        const options = (ing, depth = 0) => {
            if (!ing || depth > 4) return [];
            if (Array.isArray(ing)) return ing.flatMap(i => options(i, depth + 1));
            const text = typeof ing === 'string' ? ing : ing.tag ? '#' + String(ing.tag).replace(/^#/, '') : ing.item || ing.id || '';
            if (!text) {
                const inner = ing.items || ing.ingredients || ing.children || ing.base || ing.ingredient || ing.value;
                return inner ? options(inner, depth + 1) : [];
            }
            if (text[0] === '#') {
                const t = Ids.tag(text.slice(1), tags);
                if (!t) return [];
                if (t.tag) return [{ tag: t.tag }];
                return t.items.map(i => item(i)).filter(Boolean).map(i => ({ item: i }));
            }
            const mapped = item(text);
            return mapped ? [{ item: mapped }] : [];
        };
        const need = (ing, what) => { const seen = new Set(), l = options(ing).filter(o => { const k = o.item || o.tag; return !seen.has(k) && seen.add(k); }); return l.length ? l : fail(`${what} (${words(Array.isArray(ing) ? ing[0] : ing)}) is not part of the add-on`); };
        const result = res => { const raw = typeof res === 'string' ? res : res && (res.id || res.item || (res.item && res.item.id)), id = item(raw); if (!id) return fail(`its result (${raw || 'unknown'}) is not part of the add-on`); const n = res && typeof res.count === 'number' ? res.count : typeof j.count === 'number' ? j.count : 1; return n > 1 ? { item: id, count: Math.min(64, n) } : { item: id }; };
        const unlock = list => { const seen = new Set(), items = list.filter(i => i.item); return (items.length ? items : list).filter(i => { const k = i.item || i.tag; return !seen.has(k) && seen.add(k); }).map(i => (i.item ? { item: i.item } : { tag: i.tag })); };
        /** All combinations of a list of alternatives, at most MOST. */
        const combine = lists => {
            let out = [[]];
            // the same alternatives in several places always change together
            const kinds = new Map();
            lists.forEach((l, i) => { const k = JSON.stringify(l); if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push(i); });
            for (const [k, at] of kinds) { const l = JSON.parse(k), next = []; for (const o of out) for (const v of l) { if (next.length >= MOST) break; const c = o.slice(); for (const i of at) c[i] = v; next.push(c); } out = next; }
            return out;
        };
        const files = [];
        const write = (kind, body) => { const n = id + (files.length ? '_' + (files.length + 1) : ''); files.push({ name: n, json: { format_version: FORMAT, [kind]: Object.assign({ description: { identifier: `${ns}:${n}` } }, body) } }); };

        if (type === 'crafting_shaped' || (!type && j.pattern)) {
            if (!Array.isArray(j.pattern) || !j.key) return { skipped: 'incomplete recipe' };
            const used = Object.keys(j.key).filter(k => j.pattern.some(r => String(r).includes(k))), res = result(j.result);
            const lists = used.map(k => need(j.key[k], 'an ingredient'));
            if (failed) return { skipped: failed };
            const width = Math.max(...j.pattern.map(r => String(r).length)), pattern = j.pattern.map(r => String(r).padEnd(width));
            if (width > 3 || pattern.length > 3) return { skipped: 'larger than a Bedrock crafting table' };
            for (const c of combine(lists)) write('minecraft:recipe_shaped', { tags: ['crafting_table'], pattern, key: Object.fromEntries(used.map((k, i) => [k, c[i]])), unlock: unlock(c), result: res });
        } else if (type === 'crafting_shapeless' || (!type && j.ingredients)) {
            const res = result(j.result), lists = (j.ingredients || []).map(i => need(i, 'an ingredient'));
            if (failed) return { skipped: failed };
            if (!lists.length || lists.length > 9) return { skipped: 'incomplete recipe' };
            for (const c of combine(lists)) write('minecraft:recipe_shapeless', { tags: ['crafting_table'], ingredients: c, unlock: unlock(c), result: res });
        } else if (['smelting', 'blasting', 'smoking', 'campfire_cooking'].includes(type)) {
            const input = need(j.ingredient, 'its ingredient'), res = result(j.result);
            if (failed) return { skipped: failed };
            const items = input.flatMap(i => (i.item ? [i.item] : TAG_ITEMS[i.tag] || [])).slice(0, 12);
            if (!items.length) return { skipped: 'furnaces take no item groups in Bedrock' };
            const where = { blasting: ['blast_furnace'], smoking: ['smoker'], campfire_cooking: ['campfire', 'soul_campfire'], smelting: ['furnace'] }[type];
            for (const i of items) write('minecraft:recipe_furnace', { tags: where, input: i, output: res.count ? { item: res.item, count: res.count } : res.item });
        } else if (type === 'stonecutting') {
            const input = need(j.ingredient, 'its ingredient'), res = result(j.result);
            if (failed) return { skipped: failed };
            for (const c of combine([input])) write('minecraft:recipe_shapeless', { tags: ['stonecutter'], ingredients: c, unlock: unlock(c), result: res });
        } else if (type === 'smithing' || type === 'smithing_transform') {
            const base = need(j.base, 'its base'), addition = need(j.addition, 'its material'), template = j.template ? need(j.template, 'its template') : [{ item: 'minecraft:netherite_upgrade_smithing_template' }], res = result(j.result);
            if (failed) return { skipped: failed };
            const one = o => (o.item ? o.item : { tag: o.tag });
            for (const [t, b, a] of combine([template, base, addition])) write('minecraft:recipe_smithing_transform', { tags: ['smithing_table'], template: one(t), base: one(b), addition: one(a), result: res.item });
        } else if (type === 'smithing_trim' || /^crafting_special|^crafting_decorated_pot|^crafting_transmute/.test(type)) return { skipped: 'done by the game itself in Bedrock' };
        else return { skipped: `made with "${j.type || 'an unknown machine'}", which Bedrock doesn't have` };
        return { files };
    }
    const TAG_ITEMS = { 'minecraft:logs': ['minecraft:oak_log', 'minecraft:spruce_log', 'minecraft:birch_log', 'minecraft:jungle_log', 'minecraft:acacia_log', 'minecraft:dark_oak_log', 'minecraft:mangrove_log', 'minecraft:cherry_log'], 'minecraft:logs_that_burn': ['minecraft:oak_log', 'minecraft:spruce_log', 'minecraft:birch_log', 'minecraft:jungle_log', 'minecraft:acacia_log', 'minecraft:dark_oak_log', 'minecraft:mangrove_log', 'minecraft:cherry_log'], 'minecraft:planks': ['minecraft:oak_planks', 'minecraft:spruce_planks', 'minecraft:birch_planks', 'minecraft:jungle_planks', 'minecraft:acacia_planks', 'minecraft:dark_oak_planks'], 'minecraft:coals': ['minecraft:coal', 'minecraft:charcoal'], 'minecraft:wool': ['minecraft:white_wool'] };

    // ------------------------------------------------------------------ loot
    /**
     * state: the block state the table is made for, e.g. { age: '7', half: 'lower', type: 'bottom' }.
     * Branches that ask for shears or silk touch are left out: Bedrock tables can't say "otherwise".
     */
    function loot(source, { item, tags = new Map(), table = null, state = {} } = {}, depth = 0) {
        if (!source || typeof source !== 'object' || !Array.isArray(source.pools)) return null;
        const number = (v, fallback) => (typeof v === 'number' ? v : fallback);
        const range = (v, fallback = 1) => {
            if (typeof v === 'number') return v;
            if (!v || typeof v !== 'object') return fallback;
            if (/binomial/.test(v.type || '')) return { min: 0, max: Math.max(1, number(v.n, 1)) };
            if (v.min !== undefined || v.max !== undefined) { const a = range(v.min, 0), b = range(v.max, 1), lo = typeof a === 'number' ? a : a.min, hi = typeof b === 'number' ? b : b.max; return lo === hi ? lo : { min: Math.min(lo, hi), max: Math.max(lo, hi) }; }
            return typeof v.value === 'number' ? v.value : v.value ? range(v.value, fallback) : fallback;
        };
        /** true | false | a Bedrock condition */
        const test = c => {
            const kind = bare(c && c.condition || c && c.type), chance = v => (typeof v === 'number' ? v : v && typeof v === 'object' ? number(v.value, number(v.base, 0.5)) : 0.5);
            if (kind === 'survives_explosion' || kind === 'reference') return true;
            if (kind === 'killed_by_player') return { condition: 'killed_by_player' };
            if (kind === 'random_chance') return { condition: 'random_chance', chance: chance(c.chance) };
            if (kind === 'random_chance_with_looting') return { condition: 'random_chance_with_looting', chance: chance(c.chance), looting_multiplier: number(c.looting_multiplier, 0.01) };
            if (kind === 'random_chance_with_enchanted_bonus') { const e = c.enchanted_chance || c.chance; return { condition: 'random_chance_with_looting', chance: number(c.unenchanted_chance, chance(c.chance)), looting_multiplier: e && typeof e === 'object' ? number(e.per_level_above_first, 0.01) : 0.01 }; }
            if (kind === 'table_bonus') return { condition: 'random_chance', chance: number((c.chances || [])[0], 0.05) };
            if (kind === 'match_tool') return false;
            if (kind === 'block_state_property') return Object.entries(c.properties || {}).every(([k, v]) => state[k] === undefined || String(state[k]) === String(v && typeof v === 'object' ? v.min !== undefined ? v.min : v.max : v));
            if (kind === 'inverted') { const t = test(c.term); return t === true ? false : t === false ? true : true; }
            if (kind === 'alternative' || kind === 'any_of') { const l = (c.terms || []).map(test); return l.includes(true) || (l.find(t => t && t !== true) || !l.length); }
            if (kind === 'all_of') { const l = (c.terms || []).map(test); return l.includes(false) ? false : l.find(t => t !== true) || true; }
            if (kind === 'entity_properties' && /is_on_fire/.test(JSON.stringify(c.predicate || c.properties || ''))) return { condition: 'entity_properties', entity: 'this', properties: { on_fire: true } };
            if (kind === 'damage_source_properties' || kind === 'entity_properties' || kind === 'entity_scores') return null;   // can't be asked
            return true;
        };
        /** Splits conditions into ones already decided and ones Bedrock checks itself. */
        const split = list => { const l = [].concat(list || []).map(test); return { no: l.includes(false), unknown: l.includes(null), ask: l.filter(t => t && t !== true) }; };

        const functions = list => {
            const out = [];
            let count = null;
            for (const f of [].concat(list || [])) {
                const name = bare(f && (f.function || f.type)), when = split(f && f.conditions);
                if (when.no) continue;
                if (name === 'set_count') { const c = range(f.count); if (f.add && count) { const a = typeof count === 'number' ? { min: count, max: count } : count, b = typeof c === 'number' ? { min: c, max: c } : c; count = { min: a.min + b.min, max: a.max + b.max }; } else if (!when.unknown) count = c; } else if (name === 'apply_bonus') {
                    const p = f.parameters || {}, extra = /binomial/.test(f.formula || '') ? number(p.extra, 0) : 0;
                    if (extra) { const a = count === null ? { min: 1, max: 1 } : typeof count === 'number' ? { min: count, max: count } : count; count = { min: a.min, max: a.max + extra }; }
                } else if (name === 'looting_enchant' || (name === 'enchanted_count_increase' && /looting/.test(f.enchantment || 'looting'))) { const c = range(f.count); out.push({ function: 'looting_enchant', count: typeof c === 'number' ? { min: 0, max: c } : c }); } else if (name === 'furnace_smelt') out.push({ function: 'furnace_smelt', conditions: [{ condition: 'entity_properties', entity: 'this', properties: { on_fire: true } }] });
                else if (name === 'set_damage') { const d = range(f.damage); out.push({ function: 'set_damage', damage: typeof d === 'number' ? { min: d, max: d } : d }); } else if (name === 'enchant_with_levels') out.push({ function: 'enchant_with_levels', levels: range(f.levels, 10), treasure: !!f.treasure });
                else if (name === 'enchant_randomly') out.push({ function: 'enchant_randomly' });
            }
            if (count !== null && count !== 1) out.unshift({ function: 'set_count', count });
            return out;
        };
        /** Entries of a pool; branches are followed as if a plain hand broke the block. */
        const entries = (list, outer = []) => {
            const out = [];
            for (const e of [].concat(list || [])) {
                if (!e) continue;
                const type = bare(e.type), when = split(e.conditions), weight = Math.max(1, Math.round(number(e.weight, 1)));
                if (when.no) continue;
                const fn = [...[].concat(e.functions || []), ...outer];
                if (type === 'empty') { out.push({ entry: { type: 'empty', weight }, ask: when.ask }); continue; }
                if (type === 'alternatives' || type === 'group' || type === 'sequence') {
                    const inner = entries(e.children, fn);
                    // the first branch without a question of its own is the one that counts
                    if (type === 'alternatives') { const sure = inner.findIndex(i => !i.ask.length); out.push(...(sure >= 0 ? inner.slice(sure, sure + 1).map(i => Object.assign(i, { first: inner.slice(0, sure) })) : inner.slice(0, 1))); } else out.push(...inner);
                    for (const i of out) i.ask = [...i.ask, ...when.ask];
                    continue;
                }
                if (type === 'loot_table') {
                    const ref = e.value || e.name;
                    if (ref && typeof ref === 'object' && depth < 3) { const inner = loot(ref, { item, tags, table, state }, depth + 1); if (inner) for (const p of inner.pools) for (const q of p.entries) out.push({ entry: q, ask: when.ask }); } else if (typeof ref === 'string') { const path = /^minecraft:|^[^:]+$/.test(ref) ? `loot_tables/${bare(ref)}.json` : table && table(ref); if (path) out.push({ entry: { type: 'loot_table', name: path, weight }, ask: when.ask }); }
                    continue;
                }
                const names = type === 'item' || (!type && (e.name || e.item)) ? [item(e.name || e.item)] : type === 'tag' ? (t => (t && t.items ? t.items.map(item) : []))(Ids.tag(String(e.name).replace(/^#/, ''), tags)) : [];
                for (const name of names.filter(Boolean).slice(0, 16)) {
                    const entry = { type: 'item', name, weight }, f = functions(fn);
                    if (f.length) entry.functions = f;
                    out.push({ entry, ask: when.ask });
                }
            }
            return out;
        };
        const pools = [];
        for (const pool of source.pools) {
            const when = split(pool.conditions);
            if (when.no || when.unknown) continue;
            const list = entries(pool.entries, [].concat(pool.functions || [], source.functions || []));
            if (!list.some(l => l.entry.type !== 'empty')) continue;
            const rolls = range(pool.rolls);
            if (list.length === 1 || list.every(l => !l.ask.length)) {
                const p = { rolls, entries: list.map(l => l.entry) }, ask = [...when.ask, ...(list.length === 1 ? list[0].ask : [])];
                if (ask.length) p.conditions = ask;
                pools.push(p);
                for (const l of list) for (const extra of l.first || []) if (extra.ask.length) pools.push({ rolls, entries: [extra.entry], conditions: [...when.ask, ...extra.ask] });
            } else for (const l of list) if (l.entry.type !== 'empty') pools.push(Object.assign({ rolls, entries: [l.entry] }, when.ask.length || l.ask.length ? { conditions: [...when.ask, ...l.ask] } : {}));
        }
        return { pools };
    }

    // ------------------------------------------------------------------ sounds
    const EVENTS = ['ambient', 'hurt', 'death', 'step', 'attack', 'shoot'];
    /** The game's own mob sounds: name=ambient,hurt,death,step,attack,shoot; a leading dot means mob.<name>. */
    const MOBS = new Map(`allay=.idle,.hurt,.death armadillo=.ambient,.hurt,.death,.step axolotl=.idle,.hurt,.death,,.attack bat=.idle,.hurt,.death bee=,.hurt,.death,,.sting blaze=.breathe,.hit,.death,,,.shoot bogged=.ambient,.hurt,.death,.step breeze=.idle_ground,.hurt,.death,,,.shoot camel=.ambient,.hurt,.death,.step camel_husk=.ambient,.hurt,.death,.step cat=.straymeow,.hit,.hit cave_spider=mob.spider.say,mob.spider.say,mob.spider.death,mob.spider.step chicken=.say,.hurt,.hurt,.step cod=,mob.fish.hurt,.death,mob.fish.step copper_golem=,.hurt,.death,.step cow=.say,.hurt,.hurt,.step creaking=.ambient,,.death,.step,.attack creeper=,.say,.death dolphin=.idle,.hurt,.death,,.attack donkey=mob.horse.donkey.idle,mob.horse.donkey.hit,mob.horse.donkey.death drowned=.say,.hurt,.death,.step elder_guardian=mob.guardian.land_idle,mob.guardian.land_hit,mob.elderguardian.death ender_dragon=,mob.enderdragon.hit,mob.enderdragon.death enderman=mob.endermen.idle,mob.endermen.hit,mob.endermen.death endermite=.say,.hit,.kill,.step evocation_illager=.ambient,.hurt,.death fox=.ambient,.hurt,.death,,.bite frog=.ambient,.hurt,.death,.step frostbite=.ambient,.hurt,.death,.step,,.shoot ghast=.moan,.scream,.death,,,.fireball glow_squid=.ambient,.hurt,.death goat=.ambient,.hurt,.death,.step guardian=.land_idle,.land_hit,.land_death happy_ghast=.ambient,.hurt,.death hoglin=.ambient,.hurt,.death,.step,.attack horse=.idle,.hit,.death husk=.ambient,.hurt,.death,.step iron_golem=,mob.irongolem.hit,mob.irongolem.death,mob.irongolem.walk llama=.idle,.hurt,.death,.step,,.spit magma_cube=,mob.magmacube.small,mob.magmacube.small,, mooshroom=mob.cow.say,mob.cow.hurt,mob.cow.hurt,mob.cow.step mule=mob.horse.donkey.idle,mob.horse.donkey.hit,mob.horse.donkey.death nautilus=.ambient,.hurt,.death ocelot=.idle,mob.cat.hit,.death panda=.idle,.hurt,.death,.step,.bite parched=.ambient,.hurt,.death,.step parrot=.idle,.hurt,.death,.step phantom=.idle,.hurt,.death,,.bite pig=.say,.say,.death,.step piglin=.ambient,.hurt,.death,.step, piglin_brute=.ambient,.hurt,.death,.step pillager=.idle,.hurt,.death player=,game.player.hurt,game.player.die polar_bear=mob.polarbear.idle,mob.polarbear.hurt,mob.polarbear.death,mob.polarbear.step pufferfish=,mob.fish.hurt,mob.puffer_fish.death,mob.fish.step rabbit=.idle,.hurt,.death ravager=.ambient,.hurt,.death,.step salmon=,mob.fish.hurt,.death,mob.fish.step sheep=.say,.say,.say,.step shulker=.ambient,.hurt,.death,,,.shoot silverfish=.say,.hit,.kill,.step skeleton=.say,.hurt,.death,.step skeleton_horse=mob.horse.skeleton.idle,mob.horse.skeleton.hit,mob.horse.skeleton.death slime=,.small,.small,, sniffer=.idle,.hurt,.death,.step snow_golem=,mob.snowgolem.hurt,mob.snowgolem.death,,,mob.snowgolem.shoot spider=.say,.say,.death,.step squid=.ambient,.hurt,.death stray=.ambient,.hurt,.death,.step strider=.idle,.hurt,.death,.step sulfur_cube=,.hurt,.death tadpole=,.hurt,.death trader_llama=mob.llama.idle,mob.llama.hurt,mob.llama.death,mob.llama.step,,mob.llama.spit tropicalfish=,mob.fish.hurt,mob.tropical_fish.death,mob.fish.step turtle=.ambient,.hurt,.death,.step vex=.ambient,.hurt,.death villager_v2=mob.villager.idle,mob.villager.hit,mob.villager.death vindicator=.idle,.hurt,.death wandering_trader=mob.wanderingtrader.idle,mob.wanderingtrader.hurt,mob.wanderingtrader.death warden=.idle,.hurt,.death,.step,.attack witch=.ambient,.hurt,.death wither=.ambient,.hurt,.death,,,.shoot wither_skeleton=mob.skeleton.say,mob.skeleton.hurt,mob.skeleton.death,mob.skeleton.step wolf=.bark,.hurt,.death,.step zoglin=.idle,.hurt,.death,.step,.attack zombie=.say,.hurt,.death,.step zombie_horse=mob.horse.zombie.idle,mob.horse.zombie.hit,mob.horse.zombie.death zombie_nautilus=.ambient,.hurt,.death zombie_pigman=mob.zombiepig.zpig,mob.zombiepig.zpighurt,mob.zombiepig.zpigdeath zombie_villager_v2=mob.zombie_villager.say,mob.zombie_villager.hurt,mob.zombie_villager.death,mob.zombie.step`.split(' ').map(l => { const [k, v] = l.split('='); return [k, v.split(',').map(s => (s[0] === '.' ? 'mob.' + k + s : s))]; }));
    const SAME = { zombified_piglin: 'zombie_pigman', evoker: 'evocation_illager', tropical_fish: 'tropicalfish', villager: 'villager_v2', zombie_villager: 'zombie_villager_v2', illusioner: 'evocation_illager', skeleton_horse: 'skeleton_horse', puffer_fish: 'pufferfish', fish: 'cod', parrot_imitate: 'parrot', baby: 'cow' };
    const GENERIC = { hurt: 'game.player.hurt', death: 'game.player.die', eat: 'random.eat', drink: 'random.drink', burp: 'random.burp', splash: 'random.splash', swim: 'random.swim', explode: 'random.explode', small_fall: 'damage.fallsmall', big_fall: 'damage.fallbig', extinguish_fire: 'random.fizz', burn: 'random.fizz', wind_burst: 'wind_charge.burst' };
    const OTHER = { arrow_shoot: 'random.bow', arrow_hit: 'random.bowhit', experience_orb_pickup: 'random.orb', item_pickup: 'random.pop', firework_rocket_launch: 'firework.launch', player_levelup: 'random.levelup', player_burp: 'random.burp', wolf_growl: 'mob.wolf.growl', chicken_egg: 'mob.chicken.plop', wither_spawn: 'mob.wither.spawn', ender_dragon_growl: 'mob.enderdragon.growl', ender_dragon_flap: 'mob.enderdragon.flap', enderman_teleport: 'mob.endermen.portal', turtle_shamble: 'mob.turtle.step', turtle_shamble_baby: 'mob.turtle_baby.step', iron_golem_attack: 'mob.irongolem.throw', phantom_flap: 'mob.phantom.flap', phantom_swoop: 'mob.phantom.swoop', snowball_throw: 'random.bow', egg_throw: 'random.bow', slime_attack: 'mob.slime.attack', slime_jump: 'mob.slime.jump', slime_squish: 'mob.slime.small', cat_purr: 'mob.cat.purr', cat_ambient: 'mob.cat.meow', cat_hiss: 'mob.cat.hiss', horse_gallop: 'mob.horse.gallop', bee_loop: 'mob.bee.loop', bee_sting: 'mob.bee.sting' };
    const WORDS = { ambient: 0, idle: 0, say: 0, pant: 0, stare: 0, land_ambient: 0, ambient_land: 0, ambient_water: 0, hurt: 1, hit: 1, hurt_land: 1, death: 2, die: 2, death_land: 2, step: 3, walk: 3, attack: 4, bite: 4, shoot: 5, spit: 5 };
    /** A Java sound of the game itself -> Bedrock's name for it. */
    function sound(id) {
        const n = bare(id).replace(/^entity[._]/, '').replace(/[./]/g, '_').toLowerCase();
        if (OTHER[n]) return OTHER[n];
        const g = /^(?:generic|player|hostile)_(.+)$/.exec(n);
        if (g) return GENERIC[g[1]] || (WORDS[g[1]] === 1 ? GENERIC.hurt : null);
        for (let i = n.length; i > 0; i = n.lastIndexOf('_', i - 1)) {
            const name = SAME[n.slice(0, i)] || n.slice(0, i), what = WORDS[n.slice(i + 1)];
            if (MOBS.has(name) && what !== undefined) return MOBS.get(name)[what] || null;
        }
        return null;
    }
    const CATEGORY = { master: 'neutral', music: 'music', record: 'record', records: 'record', weather: 'weather', block: 'block', blocks: 'block', hostile: 'hostile', neutral: 'neutral', player: 'player', players: 'player', ambient: 'ambient', voice: 'neutral', ui: 'ui' };
    /** Sound events of the mod -> sound_definitions.json and the files to copy. used: Set of ids to keep (all when null). */
    function sounds(events, used = null) {
        const definitions = {}, files = new Map(), name = id => String(id).replace(':', '.').replace(/\//g, '.');
        for (const [id, e] of Object.entries(events || {})) {
            if (used && !used.has(id)) continue;
            const list = [];
            for (const s of e.sounds || []) {
                const m = /^assets\/([^/]+)\/sounds\/(.+)\.ogg$/.exec(s.file || '');
                if (!m) continue;
                const to = `sounds/${m[1]}/${m[2].toLowerCase().replace(/[^a-z0-9_/-]+/g, '_')}`, o = { name: to };
                files.set(s.file, to + '.ogg');
                if (typeof s.volume === 'number' && s.volume !== 1) o.volume = s.volume;
                if (typeof s.pitch === 'number' && s.pitch !== 1) o.pitch = s.pitch;
                if (typeof s.weight === 'number' && s.weight > 1) o.weight = Math.round(s.weight);
                if (s.stream) { o.stream = true; o.load_on_low_memory = true; }
                list.push(o);
            }
            if (!list.length) continue;
            const long = list.some(l => l.stream);
            definitions[name(id)] = Object.assign({ category: CATEGORY[e.category] || (long ? 'record' : 'neutral') }, long ? { max_distance: 64 } : {}, { sounds: list });
        }
        return { definitions, files: [...files].map(([from, to]) => ({ from, to })), name };
    }

    // ------------------------------------------------------------------ languages
    const LOCALES = new Map('en_US en_GB de_DE es_ES es_MX fr_FR fr_CA it_IT ja_JP ko_KR pt_BR pt_PT ru_RU zh_CN zh_TW nl_NL bg_BG cs_CZ da_DK el_GR fi_FI hu_HU id_ID nb_NO pl_PL sk_SK sv_SE tr_TR uk_UA'.split(' ').map(l => [l.toLowerCase(), l]));
    for (const [a, b] of [['no_no', 'nb_NO'], ['es_ar', 'es_MX'], ['zh_hk', 'zh_TW']]) LOCALES.set(a, b);
    const locale = code => LOCALES.get(String(code).toLowerCase().replace('-', '_')) || null;
    /** A name for a .lang file: no line breaks, Java's placeholders and formatting signs kept readable. */
    const line = text => String(text).replace(/[\r\n]+/g, ' ').replace(/#/g, '').trim();

    return { json, recipe, loot, sound, sounds, locale, line, EVENTS, clean };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { BedrockData };
else if (typeof self !== 'undefined') self.BedrockData = BedrockData;
