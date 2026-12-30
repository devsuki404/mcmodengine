/**
 * One Java block -> everything a Bedrock add-on needs for it.
 *
 *   await BedrockBlocks.build({ ns, id, java, state, lib, rec, tags, item, art, settings, target, scripting, loot, potted })
 *     java      'mod:block' the block's own id in the mod
 *     state     blockstate JSON, lib = BlockModels.library(...), rec = record of js/java-items.js (or null)
 *     tags      Map('minecraft:mineable/pickaxe' -> Set(ids))
 *     item      { exists, icon: key in the item atlas | null }
 *     art       { terrain(texture) -> Promise<{ key, clear, soft, color, standard, missing }> }
 *     loot      (state, name) -> path of a loot table or null; state is the Java state it is made for, e.g. { half: 'lower' }
 *     potted    true when the mod has this plant in a flower pot
 *   -> { block, geometry, sound, scripts, model (for the preview), notes, kind, itemFile }
 *
 *   BedrockBlocks.script(ns, needs)   the script that opens doors, grows crops and doubles slabs
 */

/* global BlockModels */
const BedrockBlocks = (() => {
    'use strict';
    const Models = typeof BlockModels !== 'undefined' ? BlockModels : require('./block-models.js').BlockModels;
    const round = (n, d = 3) => { const k = 10 ** d, r = Math.round(n * k) / k; return Object.is(r, -0) ? 0 : r; };
    const pairs = text => new Map(text.trim().split(/\s+/).map(p => p.split('=')));

    /** Java SoundType -> sound group of a Bedrock block. */
    const SOUNDS = pairs(`WOOD=wood GRAVEL=gravel GRASS=grass LILY_PAD=grass BIG_DRIPLEAF=big_dripleaf STONE=stone METAL=metal GLASS=glass WOOL=cloth SAND=sand SNOW=snow POWDER_SNOW=powder_snow LADDER=ladder ANVIL=anvil SLIME_BLOCK=slime HONEY_BLOCK=honey_block
        WET_GRASS=grass CORAL_BLOCK=coral CORAL=coral BAMBOO=bamboo BAMBOO_SAPLING=bamboo_sapling SCAFFOLDING=scaffolding SWEET_BERRY_BUSH=sweet_berry_bush CROP=grass HARD_CROP=wood VINE=vines NETHER_WART=nether_wart LANTERN=lantern STEM=stem NYLIUM=nylium FUNGUS=fungus ROOTS=roots
        SHROOMLIGHT=shroomlight WEEPING_VINES=weeping_vines TWISTING_VINES=weeping_vines SOUL_SAND=soul_sand SOUL_SOIL=soul_soil BASALT=basalt WART_BLOCK=nether_wart NETHERRACK=netherrack NETHER_BRICKS=nether_brick NETHER_SPROUTS=nether_sprouts NETHER_ORE=nether_gold_ore BONE_BLOCK=bone_block
        NETHERITE_BLOCK=netherite ANCIENT_DEBRIS=ancient_debris LODESTONE=lodestone CHAIN=chain NETHER_GOLD_ORE=nether_gold_ore GILDED_BLACKSTONE=stone CANDLE=candle AMETHYST=amethyst_block AMETHYST_CLUSTER=amethyst_cluster SMALL_AMETHYST_BUD=small_amethyst_bud MEDIUM_AMETHYST_BUD=medium_amethyst_bud
        LARGE_AMETHYST_BUD=large_amethyst_bud TUFF=tuff TUFF_BRICKS=tuff_bricks POLISHED_TUFF=polished_tuff CALCITE=calcite DRIPSTONE_BLOCK=dripstone_block POINTED_DRIPSTONE=pointed_dripstone COPPER=copper COPPER_BULB=copper_bulb COPPER_GRATE=copper_grate CAVE_VINES=cave_vines SPORE_BLOSSOM=spore_blossom AZALEA=azalea
        FLOWERING_AZALEA=azalea MOSS_CARPET=moss_carpet MOSS=moss_block PINK_PETALS=pink_petals SMALL_DRIPLEAF=big_dripleaf ROOTED_DIRT=dirt_with_roots HANGING_ROOTS=hanging_roots AZALEA_LEAVES=azalea_leaves SCULK_SENSOR=sculk_sensor SCULK_CATALYST=sculk_catalyst SCULK=sculk SCULK_VEIN=sculk_vein SCULK_SHRIEKER=sculk_shrieker
        GLOW_LICHEN=glow_lichen DEEPSLATE=deepslate DEEPSLATE_BRICKS=deepslate_bricks DEEPSLATE_TILES=deepslate_bricks POLISHED_DEEPSLATE=deepslate FROGLIGHT=froglight FROGSPAWN=frog_spawn MANGROVE_ROOTS=mangrove_roots MUDDY_MANGROVE_ROOTS=muddy_mangrove_roots MUD=mud MUD_BRICKS=mud_bricks PACKED_MUD=packed_mud
        HANGING_SIGN=hanging_sign NETHER_WOOD_HANGING_SIGN=nether_wood_hanging_sign BAMBOO_WOOD_HANGING_SIGN=bamboo_wood_hanging_sign BAMBOO_WOOD=bamboo_wood NETHER_WOOD=nether_wood CHERRY_WOOD=cherry_wood CHERRY_SAPLING=cherry_leaves CHERRY_LEAVES=cherry_leaves CHERRY_WOOD_HANGING_SIGN=cherry_wood_hanging_sign
        CHISELED_BOOKSHELF=chiseled_bookshelf SUSPICIOUS_SAND=suspicious_sand SUSPICIOUS_GRAVEL=suspicious_gravel DECORATED_POT=decorated_pot TRIAL_SPAWNER=trial_spawner SPONGE=sponge WET_SPONGE=wet_sponge VAULT=vault HEAVY_CORE=heavy_core COBWEB=web RESIN=resin RESIN_BRICKS=resin_brick LEAF_LITTER=leaf_litter
        PLANT=grass GROUND=gravel CLOTH=cloth SNOW_BLOCK=snow SLIME=slime ROOT=roots NETHERITE=netherite BONE=bone_block SPAWNER=mob_spawner CREAKING_HEART=creaking_heart DRIED_GHAST=dried_ghast IRON=iron CACTUS_FLOWER=cactus_flower`);
    /** Nothing in the code: guess from the name. */
    const GUESS = [[/leaves|grass|bush|flower|plant|fern|moss|vine|crop|sapling|hay|thatch/, 'grass'], [/plank|log|wood|door|fence|crate|barrel|chest|table|chair|stairs_oak|sign|bark|shelf/, 'wood'], [/glass|lamp|ice|crystal/, 'glass'], [/wool|carpet|plush|fur|cushion|fabric|silk/, 'cloth'], [/sand/, 'sand'], [/dirt|soil|mud|gravel|clay/, 'gravel'], [/metal|iron|steel|copper|cage|bars|chain|machine/, 'metal'], [/snow/, 'snow'], [/bone|skull/, 'bone_block']];
    const soundOf = (rec, id) => (rec && rec.sound && SOUNDS.get(String(rec.sound).toUpperCase())) || (GUESS.find(([re]) => re.test(id)) || [0, 'stone'])[1];
    const WOODEN = /^(wood|cherry_wood|bamboo_wood|nether_wood|bamboo|stem|ladder|scaffolding)$/, STONY = /^(stone|metal|deepslate|deepslate_bricks|tuff|tuff_bricks|polished_tuff|calcite|basalt|nether_brick|netherrack|netherite|ancient_debris|copper|copper_bulb|copper_grate|amethyst_block|dripstone_block|bone_block|iron|anvil|lantern|chain|lodestone|nether_gold_ore|mud_bricks)$/,
        LOOSE = /^(sand|gravel|snow|soul_sand|soul_soil|mud|suspicious_sand|suspicious_gravel|dirt_with_roots)$/, LEAFY = /^(grass|vines|azalea|azalea_leaves|cherry_leaves|moss_block|moss_carpet|nether_wart|roots|sponge)$/;
    /** Creative inventory group of each kind of block. */
    const GROUP = { stairs: 'stairs', slab: 'slab', fence: 'fence', gate: 'fenceGate', wall: 'walls', door: 'door', trapdoor: 'trapdoor', plant: 'flower', crop: 'crop' };

    const group = (r, id, sound, chain) => {
        if (GROUP[r.kind]) return ['plant', 'crop'].includes(r.kind) ? ['nature', GROUP[r.kind]] : ['construction', GROUP[r.kind]];
        if (r.kind === 'tall') return ['nature', 'flower'];
        if (r.kind === 'pane') return ['construction', sound === 'glass' ? 'glassPane' : ''];
        if (/_ore$/.test(id)) return ['nature', 'ore'];
        if (/Leaves/.test(chain) || /_leaves$/.test(id)) return ['nature', 'leaves'];
        if (/_planks$/.test(id)) return ['construction', 'planks'];
        if (/_(log|stem)$/.test(id)) return ['nature', 'log'];
        if (/_wood$/.test(id)) return ['nature', 'wood'];
        if (/sapling/.test(id)) return ['nature', 'sapling'];
        if (sound === 'cloth') return ['construction', /carpet/.test(id) ? 'woolCarpet' : ''];
        if (sound === 'glass') return ['construction', 'glass'];
        if (/_egg$|_eggs$|nest|grass$|fern|moss|dirt|sand$|mushroom/.test(id)) return ['nature', ''];
        return [/BaseEntity|EntityBlock/.test(chain) ? 'items' : 'construction', ''];
    };

    const face = f => f.replace(/^.*\./, '');

    async function build(o) {
        const { ns, id, java, state, lib, rec, tags, item, art, settings = {}, target = 'latest', scripting = true } = o, drops = o.loot || (() => null);
        const wide = target !== 'latest', chain = rec ? [rec.base, ...(rec.chain || [])].join(' ') : '';
        const r = Models.block({ ns, id, state: state || { variants: {} }, lib, code: rec || {}, wide, scripting, fallback: o.fallback });
        const sound = settings.sound || soundOf(rec, id), notes = r.notes.slice();
        const fullId = ns + ':' + id, comps = {};
        // the rules of a block file depend on the format version it declares
        const format = o.potted && !wide ? Models.later(r.format, '1.21.120') : r.format, since = version => Models.later(format, version) === format;

        // ------------------------------------------------ pictures
        const looks = new Map();
        for (const [name, t] of r.textures) looks.set(name, Object.assign({ tint: t.tint, texture: t.texture }, await art.terrain(t.texture)));
        const list = [...looks.values()], soft = list.some(l => l.soft), clear = list.some(l => l.clear);
        const method = settings.look && settings.look !== 'auto' ? settings.look : soft ? 'blend' : clear ? 'alpha_test_single_sided' : 'opaque';
        const plantLike = ['plant', 'crop', 'tall'].includes(r.kind);
        const instance = l => {
            const m = { texture: l.key, render_method: method };
            // only grey standard pictures need the biome's colour; a mod's own pictures are painted already
            if (l.tint && (l.standard || l.grey)) m.tint_method = l.tint;
            if (r.main.model.flat || plantLike) { m.ambient_occlusion = since('1.26.20') ? 0 : false; if (plantLike) m.face_dimming = false; }
            return m;
        };
        const instances = {};
        let geometry = null;
        const particle = r.particle && [...looks.values()].find(l => l.texture === r.particle) || list[0];
        if (r.full) {
            const uv = r.main.bones[0].cubes[0].uv, at = Object.fromEntries(Object.entries(uv).map(([f, q]) => [f, looks.get(q.material_instance)]));
            const base = at.north || list[0];
            instances['*'] = instance(base);
            for (const f of ['up', 'down', 'north', 'south', 'east', 'west']) if (at[f] && at[f] !== base) instances[f] = instance(at[f]);
            comps['minecraft:geometry'] = 'minecraft:geometry.full_block';
        } else {
            if (particle) instances['*'] = instance(particle);
            for (const [name, l] of looks) instances[name] = instance(l);
            geometry = r.geometry;
            comps['minecraft:geometry'] = r.shape(r.main);
        }
        if (!Object.keys(instances).length) instances['*'] = { texture: (await art.terrain(null)).key, render_method: 'opaque' };
        comps['minecraft:material_instances'] = instances;
        for (const l of list) if (l.missing) notes.push('picture not found: ' + face(l.texture || ''));

        // ------------------------------------------------ what it feels like
        const hardness = typeof settings.hardness === 'number' ? settings.hardness : rec && typeof rec.hardness === 'number' ? rec.hardness : plantLike ? 0 : 1.5;
        const seconds = hardness * 1.5;
        comps['minecraft:destructible_by_mining'] = hardness < 0 ? false : since('1.26.70') ? { base_time_to_destroy: Math.round(seconds * 20) } : { seconds_to_destroy: round(seconds) };
        const resistance = rec && typeof rec.resistance === 'number' ? rec.resistance : hardness;
        comps['minecraft:destructible_by_explosion'] = hardness < 0 || resistance > 3e6 ? false : { explosion_resistance: round(Math.max(0, resistance)) };
        const light = Math.max(0, Math.min(15, Math.round(typeof settings.light === 'number' ? settings.light : (rec && rec.light) || 0)));
        if (light) comps['minecraft:light_emission'] = light;
        comps['minecraft:light_dampening'] = r.solid && !clear && !soft && !(rec && rec.noOcclusion) ? 15 : /Leaves/.test(chain) ? 1 : 0;
        if (rec && typeof rec.friction === 'number' && rec.friction !== 0.6) comps['minecraft:friction'] = round(Math.max(0.01, Math.min(0.9, 1 - rec.friction)), 2);
        const colour = (particle && particle.color) || (list[0] && list[0].color);
        if (colour) comps['minecraft:map_color'] = colour;
        const loot = drops({ half: 'lower', type: 'bottom', part: 'foot', age: '0' }, id);
        if (loot) comps['minecraft:loot'] = loot;
        Object.assign(comps, r.box);
        if (rec && /SimpleWaterlogged|WaterLogg/i.test((rec.traits || []).join(' ')) || r.water || /Seagrass|SeaGrass|Kelp|CoralPlant|CoralFan|TallSeagrass/.test(chain)) comps['minecraft:liquid_detection'] = { detection_rules: [{ liquid_type: 'water', can_contain_liquid: true, on_liquid_touches: 'no_reaction' }] };
        if (plantLike && !(r.traits['minecraft:multi_block']) && !/Hanging|Vine|Kelp|WaterLily|LilyPad/.test(chain)) comps['minecraft:placement_filter'] = { conditions: [{ allowed_faces: ['up'] }] };
        if (r.kind === 'fence' && !wide) { comps['minecraft:connection_rule'] = { accepts_connections_from: 'only_fences', enabled_directions: ['north', 'south', 'east', 'west'] }; comps['minecraft:support'] = { shape: 'fence' }; }
        if ((r.kind === 'wall' || r.kind === 'pane') && !wide) comps['minecraft:connection_rule'] = { accepts_connections_from: 'all', enabled_directions: ['north', 'south', 'east', 'west'] };
        if (r.traits['minecraft:multi_block']) comps['minecraft:movable'] = { movement_type: 'immovable' };

        // ------------------------------------------------ tools
        const has = tag => { const s = tags && tags.get(tag); return !!s && (s.has(java) || s.has(java.split(':').pop())); }, marks = [];
        const tool = ['pickaxe', 'axe', 'shovel', 'hoe'].filter(t => has('minecraft:mineable/' + t));
        if (!tool.length && !plantLike) { if (WOODEN.test(sound)) tool.push('axe'); else if (STONY.test(sound)) tool.push('pickaxe'); else if (LOOSE.test(sound) || (sound === 'grass' && /dirt|soil|grass_block/.test(id))) tool.push('shovel'); else if (LEAFY.test(sound)) tool.push('hoe'); }
        for (const t of tool) marks.push('minecraft:is_' + t + '_item_destructible');
        for (const t of ['stone', 'iron', 'diamond']) if (has('minecraft:needs_' + t + '_tool')) marks.push('minecraft:' + t + '_tier_destructible');
        if (WOODEN.test(sound)) marks.push('wood'); else if (STONY.test(sound)) marks.push(sound === 'metal' ? 'metal' : 'stone'); else if (plantLike) marks.push('plant');
        if (r.kind === 'fence') marks.push('minecraft:has_fence_connections');
        if (since('1.26.20')) {
            // one list, and only names with a namespace: 'wood', 'stone', 'metal' and 'plant' are refused there
            const named = [...new Set(marks)].filter(m => m.includes(':'));
            if (named.length) comps['minecraft:tags'] = named;
        } else for (const m of new Set(marks)) comps['tag:' + m] = {};

        // ------------------------------------------------ behaviour that needs a script
        const scripts = [];
        if (r.scripts.open) { const s = r.kind === 'door' ? 'door' : r.kind === 'gate' ? 'gate' : 'trapdoor'; scripts.push(s); comps[ns + ':' + s] = {}; }
        if (r.scripts.slab) { scripts.push('slab'); comps[ns + ':slab'] = {}; }
        if (r.scripts.crop) { scripts.push('crop'); comps[ns + ':crop'] = {}; }

        // ------------------------------------------------ block file
        const [category, grp] = item && item.exists === false ? ['none', ''] : group(r, id, sound, chain);
        const description = { identifier: fullId, menu_category: grp ? { category, group: 'minecraft:itemGroup.name.' + grp } : { category } };
        if (Object.keys(r.states).length) description.states = r.states;
        if (Object.keys(r.traits).length) description.traits = r.traits;
        const permutations = [];
        for (const p of r.perms) {
            const c = {};
            for (const [k, v] of Object.entries(p.comps)) c[k] = k === 'minecraft:geometry' ? r.shape(v) : v;
            if (!Object.keys(c).length) continue;
            const condition = p.when.map(w => (/\|\|/.test(w) && p.when.length > 1 ? '(' + w + ')' : w)).join(' && ');
            const last = permutations.find(q => JSON.stringify(q.components) === JSON.stringify(c));
            if (last && last.condition.length + condition.length < 900) last.condition += ' || ' + (p.when.length > 1 ? '(' + condition + ')' : condition); else permutations.push({ condition: p.when.length > 1 && last === undefined && /\|\|/.test(condition) ? condition : condition, components: c, many: p.when.length > 1 });
        }
        for (const p of permutations) { if (/ \|\| /.test(p.condition) && p.many && !/^\(/.test(p.condition)) { const at = p.condition.indexOf(' || '); p.condition = '(' + p.condition.slice(0, at) + ')' + p.condition.slice(at); } delete p.many; }
        if (r.scripts.slab) { const two = drops({ type: 'double' }, id + '_double'); if (two) permutations.push({ condition: `q.block_state('${ns}:double')`, components: { 'minecraft:loot': two } }); }
        if (r.scripts.crop) { const ripe = drops({ age: String(r.scripts.crop) }, id + '_ripe'); if (ripe) permutations.push({ condition: `q.block_state('${ns}:age') == ${r.scripts.crop}`, components: { 'minecraft:loot': ripe } }); }
        if (o.potted && !wide) comps['minecraft:flower_pottable'] = {};
        const block = { format_version: format, 'minecraft:block': Object.assign({ description, components: comps }, permutations.length ? { permutations } : {}) };

        // ------------------------------------------------ flat icon instead of the small 3D block
        let itemFile = null;
        if (item && item.exists !== false && item.icon) {
            itemFile = { format_version: '1.21.90', 'minecraft:item': { description: { identifier: fullId, menu_category: description.menu_category }, components: { 'minecraft:icon': { textures: { default: item.icon } }, 'minecraft:display_name': { value: 'tile.' + fullId + '.name' }, 'minecraft:block_placer': { block: fullId, replace_block_item: true } } } };
        }
        return { block, geometry, sound, scripts, itemFile, notes: [...new Set(notes)], kind: r.kind, failed: r.failed, format, model: { shapes: [...new Set([r.main, ...r.perms.map(p => p.comps['minecraft:geometry']).filter(Boolean)])].map(s => ({ name: s.name, bones: s.bones, visible: s.visible || {} })), perms: r.perms.map(p => ({ when: p.when.join(' && '), shape: p.comps['minecraft:geometry'] ? p.comps['minecraft:geometry'].name : null, turn: p.comps['minecraft:transformation'] ? p.comps['minecraft:transformation'].rotation : null })), textures: Object.fromEntries([...looks].map(([k, l]) => [k, l.texture])), axes: r.axes, soft } };
    }

    // ------------------------------------------------------------------ script
    const SCRIPT = {
        door: "openable('door', 'open.wooden_door', 'close.wooden_door');",
        trapdoor: "openable('trapdoor', 'open.wooden_trapdoor', 'close.wooden_trapdoor');",
        gate: "openable('gate', 'open.fence_gate', 'close.fence_gate');",
        slab: `components.push(['slab', {
    onPlayerInteract({ block, face, player, dimension }) {
        const hand = player?.getComponent('minecraft:equippable'), stack = hand?.getEquipment('Mainhand');
        if (!stack || stack.typeId !== block.typeId || block.permutation.getState(NS + ':double')) return;
        const top = block.permutation.getState('minecraft:vertical_half') === 'top';
        if (String(face) !== (top ? 'Down' : 'Up')) return;
        block.setPermutation(block.permutation.withState(NS + ':double', true));
        dimension.playSound('use.stone', block.location);
        if (String(player.getGameMode()).toLowerCase() === 'creative') return;
        if (stack.amount > 1) { stack.amount--; hand.setEquipment('Mainhand', stack); } else hand.setEquipment('Mainhand', undefined);
    }
}]);`,
        crop: `const grow = (block, steps) => {
    const age = block.permutation.getState(NS + ':age');
    if (age === undefined) return false;
    for (let next = age + steps; next > age; next--) {
        try { block.setPermutation(block.permutation.withState(NS + ':age', next)); return true; } catch { /* past the last stage */ }
    }
    return false;
};
components.push(['crop', {
    onRandomTick({ block }) { if (Math.random() < 0.2) grow(block, 1); },
    onPlayerInteract({ block, player, dimension }) {
        const hand = player?.getComponent('minecraft:equippable'), stack = hand?.getEquipment('Mainhand');
        if (stack?.typeId !== 'minecraft:bone_meal' || !grow(block, 2 + Math.floor(Math.random() * 3))) return;
        dimension.spawnParticle('minecraft:crop_growth_emitter', block.center());
        dimension.playSound('item.bone_meal.use', block.location);
        if (String(player.getGameMode()).toLowerCase() === 'creative') return;
        if (stack.amount > 1) { stack.amount--; hand.setEquipment('Mainhand', stack); } else hand.setEquipment('Mainhand', undefined);
    }
}]);`
    };
    function script(ns, needs) {
        const list = [...new Set(needs)].filter(n => SCRIPT[n]);
        if (!list.length) return null;
        const opens = list.some(n => /^openable/.test(SCRIPT[n]));
        return `// Written by Mod Converter: the parts of the mod's blocks that Bedrock only does with a script.
import { system } from '@minecraft/server';

const NS = '${ns}';
const components = [];
${opens ? `
/** Doors, trapdoors and gates: a click opens or closes them; both halves of a door follow. */
function openable(name, open, close) {
    components.push([name, {
        onPlayerInteract({ block, dimension }) {
            const state = !block.permutation.getState(NS + ':open'), part = block.permutation.getState('minecraft:multi_block_part');
            const halves = [block];
            if (part !== undefined) halves.push(part === 0 ? block.above() : block.below());
            for (const half of halves) if (half && half.typeId === block.typeId) half.setPermutation(half.permutation.withState(NS + ':open', state));
            dimension.playSound(state ? open : close, block.location);
        }
    }]);
}
` : ''}
${list.map(n => SCRIPT[n]).join('\n')}

system.beforeEvents.startup.subscribe(({ blockComponentRegistry }) => {
    for (const [name, handlers] of components) blockComponentRegistry.registerCustomComponent(NS + ':' + name, handlers);
});
`;
    }

    return { build, script, soundOf, SOUNDS };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { BedrockBlocks };
else if (typeof self !== 'undefined') self.BedrockBlocks = BedrockBlocks;
