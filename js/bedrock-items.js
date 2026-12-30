/**
 * One Java item -> everything a Bedrock add-on needs for it.
 *
 *   await BedrockItems.build({ ns, id, rec, look, lib, art, settings, scripting, item, entity, block, sound, armorTexture, fallbackIcon })
 *     rec            record of js/java-items.js
 *     look           BlockModels.item(lib, 'mod:item/x')  (flat pictures or a small model)
 *     lib            BlockModels.library(...)
 *     item(id)       Java id -> id in the add-on or in Bedrock (null when neither has it)
 *     entity(id)     Java entity id -> id in the add-on (null when it isn't part of it)
 *     block(id)      Java block id -> id in the add-on (null when it isn't part of it)
 *     sound(id)      Java sound -> name in sound_definitions (null when it isn't part of it)
 *     armorTexture() -> Promise<path of the worn picture in the resource pack | null>
 *     fallbackIcon() -> Promise<key in the item atlas | null>
 *   -> { item, attachable, geometry, animations, icon, armor, scripts: [{ name, data }], notes, preview, is3D }
 *
 *   BedrockItems.script(ns, table)   the script for food effects, buckets with mobs and music discs, or null
 *   BedrockItems.hold(display)       how a 3D item sits in the hand
 */

/* global BlockModels, BoneMath, Mesh, Png */
const BedrockItems = (() => {
    'use strict';
    const node = typeof module !== 'undefined' && module.exports;
    const Models = node ? require('./block-models.js').BlockModels : BlockModels, Bones = node ? require('./bone-math.js').BoneMath : BoneMath, Shapes = node ? require('./mesh.js').Mesh : Mesh;
    const round = (n, d = 3) => { const k = 10 ** d, r = Math.round(n * k) / k; return Object.is(r, -0) ? 0 : r; };
    const RAD = Math.PI / 180;

    // ------------------------------------------------------------------ holding a 3D item
    const mul = Bones.multiply;
    const T = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1], S = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
    const R = { x: d => { const c = Math.cos(d * RAD), s = Math.sin(d * RAD); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1]; }, y: d => { const c = Math.cos(d * RAD), s = Math.sin(d * RAD); return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1]; }, z: d => { const c = Math.cos(d * RAD), s = Math.sin(d * RAD); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; } };
    const chain = (...m) => m.reduce((a, b) => mul(a, b));
    /** Inverse of a turn with a step (no scale). */
    const back = m => { const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1], p = [m[3], m[7], m[11]]; for (let i = 0; i < 3; i++) r[i * 4 + 3] = -(r[i * 4] * p[0] + r[i * 4 + 1] * p[1] + r[i * 4 + 2] * p[2]); return r; };
    /** Java's display settings of a model as a matrix; units are pixels. */
    const shown = d => { const t = (d && d.translation) || [0, 0, 0], r = (d && d.rotation) || [0, 0, 0], s = (d && d.scale) || [1, 1, 1], cap = v => Math.max(-80, Math.min(80, Number(v) || 0)); return chain(T(...t.map(cap)), R.x(+r[0] || 0), R.y(+r[1] || 0), R.z(+r[2] || 0), S(...s.map(v => Math.max(-4, Math.min(4, Number(v) || 0)) || 0.001)), T(-8, -8, -8)); };
    /** Geometry file space <-> Java's model space. */
    const TO_JAVA = [-1, 0, 0, 8, 0, 1, 0, 0, 0, 0, 1, 8, 0, 0, 0, 1], TO_FILE = [-1, 0, 0, 8, 0, 1, 0, 0, 0, 0, 1, -8, 0, 0, 0, 1];
    /** Java's hand -> Bedrock's arm; the arm of the first person view; the camera. Checked with the trident of both editions. */
    const THIRD = chain(T(0, 24, 0), T(1, 7, -1), S(1, -1, 1), R.x(-90), R.y(180), T(1, 2, -10));
    const FIRST = chain(T(0, 24, 0), back(mul(Bones.bone(null, [-5, 22, 0], [95, -45, 115], [13.5, -10, 12]), T(-6, 15, 0))), T(0, 25.92, 0), S(1, 1, -1), T(8.96, -8.32, -11.52));

    /** Matrix -> position, rotation and scale of a bone whose pivot is 0, 0, 0. */
    function split(m) {
        const s = [0, 1, 2].map(i => Math.hypot(m[i], m[4 + i], m[8 + i]) || 1e-6), n = [m[0] / s[0], m[4] / s[0], m[8] / s[0], m[9] / s[1], m[10] / s[2], m[1] / s[1], m[2] / s[2]];
        const y = Math.asin(Math.max(-1, Math.min(1, -n[2]))), level = Math.abs(n[2]) > 0.9999;
        const x = level ? Math.atan2(m[6] / s[2], m[5] / s[1]) : Math.atan2(-n[3], n[4]), z = level ? 0 : Math.atan2(-n[1], n[0]);
        return { position: [m[3], m[7], m[11]].map(v => round(v)), rotation: [x, y, z].map(v => round(v / RAD, 2)), scale: s.map(v => round(v)) };
    }
    const HELD = { rotation: [0, 0, 0], translation: [0, 3, 1], scale: [0.55, 0.55, 0.55] }, HELD_FIRST = { rotation: [0, -90, 25], translation: [1.13, 3.2, 1.13], scale: [0.68, 0.68, 0.68] };
    const hold = display => ({ first: split(chain(FIRST, shown(display.firstperson_righthand || (display.thirdperson_righthand ? null : HELD_FIRST)), TO_JAVA)), third: split(chain(THIRD, shown(display.thirdperson_righthand || HELD), TO_JAVA)) });
    /** How the model lies in an inventory slot, as a matrix for the icon. */
    const slot = display => chain(TO_FILE, T(8, 8, 8), shown(display.gui || { rotation: [30, 225, 0], scale: [0.625, 0.625, 0.625] }), TO_JAVA);

    // ------------------------------------------------------------------ data
    const SLOT = { helmet: ['slot.armor.head', 'armor_head', 'helmet'], chestplate: ['slot.armor.chest', 'armor_torso', 'chestplate'], leggings: ['slot.armor.legs', 'armor_legs', 'leggings'], boots: ['slot.armor.feet', 'armor_feet', 'boots'] };
    const LAYER = { helmet: 'helmet', chestplate: 'chest', leggings: 'leg', boots: 'boot' };
    const DIG = {
        pickaxe: "q.any_tag('stone', 'metal', 'diamond_pick_diggable', 'iron_pick_diggable', 'stone_pick_diggable', 'minecraft:is_pickaxe_item_destructible')",
        axe: "q.any_tag('wood', 'pumpkin', 'log', 'minecraft:is_axe_item_destructible')", shovel: "q.any_tag('dirt', 'sand', 'gravel', 'grass', 'snow', 'minecraft:is_shovel_item_destructible')",
        hoe: "q.any_tag('minecraft:is_hoe_item_destructible')", sword: "q.any_tag('minecraft:is_sword_item_destructible')", shears: "q.any_tag('minecraft:is_shears_item_destructible')"
    };
    const TIER = ['wooden', 'stone', 'iron', 'diamond', 'netherite'];
    const GROUP = { sword: 'sword', dagger: 'sword', spear: 'sword', mace: 'sword', trident: 'sword', pickaxe: 'pickaxe', axe: 'axe', shovel: 'shovel', hoe: 'hoe', helmet: 'helmet', chestplate: 'chestplate', leggings: 'leggings', boots: 'boots', arrow: 'arrow', record: 'record', seed: 'seed' };
    const RARITY = new Set(['common', 'uncommon', 'rare', 'epic']);
    /** Java effect names that are called differently in Bedrock. */
    const EFFECTS = { hero_of_the_village: 'village_hero', instant_damage: 'instant_damage', instant_health: 'instant_health', bad_omen: 'bad_omen', darkness: 'darkness', nausea: 'nausea', slow_falling: 'slow_falling', levitation: 'levitation', glowing: null, luck: null, unluck: null, dolphins_grace: null };
    const effect = id => { const n = String(id || '').replace(/^minecraft:/, ''); if (n.includes(':')) return null; return n in EFFECTS ? EFFECTS[n] : n; };

    async function build(o) {
        const { ns, id, rec, look, lib, art, settings = {}, scripting = true } = o, find = o.item || (() => null);
        const identifier = ns + ':' + id, notes = [], scripts = [], tags = [], comps = {}, type = rec.type, tool = rec.tool && rec.tool.kind;
        const out = { attachable: null, geometry: null, animations: null, preview: null };

        // ------------------------------------------------ looks
        let icon = null, held = null;
        const display = (look && look.display) || {};
        if (look && look.elements) {
            const uses = new Map(), use = t => { if (!t) return null; if (!uses.has(t)) uses.set(t, 't' + uses.size); return uses.get(t); };
            const cubes = Models.cubes(look.elements, lib, look.model, use);
            if (cubes.length) {
                const sheet = await pack(cubes, uses, art);
                const bones = [{ name: 'item', pivot: [0, 0, 0], cubes }], quads = Shapes.quads(bones, { box: [sheet.width, sheet.height] });
                icon = settings.icon ? null : await art.modelIcon(id, quads, { '*': sheet.image }, new Map([['item', slot(display)]]));
                held = { bones, sheet };
            }
        }
        if (!icon && look && look.flat) icon = await art.icon(id, look.flat);
        if (!icon && o.fallbackIcon) icon = await o.fallbackIcon();
        if (!icon) { icon = await art.blank(id); notes.push(look && look.special ? 'drawn by the mod\'s code: shown with a plain icon' : 'no picture found'); }

        comps['minecraft:icon'] = { textures: { default: icon } };
        comps['minecraft:display_name'] = { value: `item.${identifier}` };
        const single = !!(rec.durability || rec.armor || tool || type === 'record' || type === 'bucket' || type === 'elytra');
        comps['minecraft:max_stack_size'] = Math.max(1, Math.min(64, settings.stack || rec.stack || (single ? 1 : 64)));
        if (rec.rarity && RARITY.has(rec.rarity) && rec.rarity !== 'common') comps['minecraft:rarity'] = rec.rarity;
        if (rec.fireproof) comps['minecraft:fire_resistant'] = { value: true };
        if (rec.foil || settings.glint) comps['minecraft:glint'] = true;
        if (tool && !['shield', 'bow', 'crossbow'].includes(tool) || (look && look.handheld)) comps['minecraft:hand_equipped'] = true;

        // ------------------------------------------------ what it does
        let category = 'items', group = '';
        if (rec.food) {
            const f = rec.food;
            comps['minecraft:food'] = { nutrition: Math.max(0, Math.round(f.nutrition || 0)), saturation_modifier: round(typeof f.saturation === 'number' ? f.saturation : 0.6, 2), can_always_eat: !!f.always };
            const rest = rec.remainder ? find(rec.remainder) : /stew|soup|bowl/.test(id) ? 'minecraft:bowl' : /bottle|flask|juice|smoothie/.test(id) ? 'minecraft:glass_bottle' : null;
            if (rest) comps['minecraft:food'].using_converts_to = rest;
            comps['minecraft:use_animation'] = rec.drink ? 'drink' : 'eat';
            comps['minecraft:use_modifiers'] = { use_duration: f.fast ? 0.8 : 1.6, movement_modifier: 0.35 };
            if (f.meat) tags.push('minecraft:is_meat');
            tags.push('minecraft:is_food');
            category = 'nature'; group = /cooked|baked|roast/.test(id) ? 'cookedFood' : 'miscFood';
            const list = (f.effects || []).map(e => ({ id: effect(e.id || e.effect), ticks: Math.max(1, Math.round(e.ticks || e.duration || 100)), level: Math.max(0, Math.round(e.level || e.amplifier || 0)), chance: typeof e.chance === 'number' ? e.chance : 1 })).filter(e => e.id);
            if (list.length && scripting) { scripts.push({ name: 'food', data: list }); comps[ns + ':food'] = {}; } else if (list.length) notes.push('its effects need the script part');
        }
        const damage = typeof settings.damage === 'number' ? settings.damage : rec.tool && rec.tool.damage;
        if (typeof damage === 'number' && damage > 0) comps['minecraft:damage'] = Math.max(1, Math.round(damage));
        const durability = typeof settings.durability === 'number' ? settings.durability : rec.durability;
        if (durability) comps['minecraft:durability'] = { max_durability: Math.max(1, Math.min(32767, Math.round(durability))) };
        if (tool) {
            category = 'equipment'; group = GROUP[tool] || '';
            const speed = Math.max(1, Math.round((rec.tool.speed || 4)));
            if (DIG[tool]) comps['minecraft:digger'] = { use_efficiency: true, destroy_speeds: tool === 'sword' ? [{ block: 'minecraft:web', speed: 15 }, { block: 'minecraft:bamboo', speed: 10 }] : [{ block: { tags: DIG[tool] }, speed }] };
            const slot = { sword: 'sword', dagger: 'sword', spear: 'sword', mace: 'sword', pickaxe: 'pickaxe', axe: 'axe', shovel: 'shovel', hoe: 'hoe', bow: 'bow', crossbow: 'crossbow', shears: 'shears', fishing_rod: 'fishing_rod' }[tool];
            if (slot && durability) comps['minecraft:enchantable'] = { slot, value: Math.max(1, Math.round(rec.tool.enchant || 14)) };
            if (['sword', 'pickaxe', 'axe', 'shovel', 'hoe'].includes(tool)) { tags.push('minecraft:is_' + tool, 'minecraft:is_tool'); const t = TIER[Math.min(4, rec.tool.level || 0)]; if (t && rec.tool.level) tags.push('minecraft:' + t + '_tier'); }
            if (tool === 'bow' || tool === 'crossbow') {
                comps['minecraft:use_animation'] = tool;
                comps['minecraft:use_modifiers'] = { use_duration: tool === 'bow' ? 3600 : 1.25, movement_modifier: 0.35 };
                comps['minecraft:shooter'] = { charge_on_draw: tool === 'crossbow', max_draw_duration: tool === 'bow' ? 1 : 1.25, scale_power_by_draw_duration: tool === 'bow', ammunition: [{ item: 'minecraft:arrow', use_offhand: true, search_inventory: true, use_in_creative: true }] };
                notes.push('shoots normal arrows');
            } else if (tool === 'shield') { comps['minecraft:allow_off_hand'] = true; comps['minecraft:wearable'] = { slot: 'slot.weapon.offhand' }; notes.push('a held shield only blocks in Bedrock when it is the standard one'); }
            if (tool === 'trident' || tool === 'spear') comps['minecraft:hand_equipped'] = true;
        }
        const repair = rec.repair || (rec.tool && rec.tool.repair) || (rec.armor && rec.armor.repair), fix = repair ? find(repair) : null;
        if (fix && durability) comps['minecraft:repairable'] = { repair_items: [{ items: [fix], repair_amount: 'q.max_durability * 0.25' }] };
        if (rec.armor && SLOT[rec.armor.slot]) {
            const [where, enchant, grp] = SLOT[rec.armor.slot];
            category = 'equipment'; group = GROUP[grp];
            comps['minecraft:wearable'] = { slot: where, protection: Math.max(0, Math.round(typeof settings.protection === 'number' ? settings.protection : rec.armor.protection || 0)) };
            comps['minecraft:enchantable'] = { slot: enchant, value: 12 };
            tags.push('minecraft:is_armor');
            const picture = o.armorTexture ? await o.armorTexture() : null;
            if (picture) {
                out.armor = picture;
                out.attachable = { format_version: '1.10.0', 'minecraft:attachable': { description: { identifier, materials: { default: 'armor', enchanted: 'armor_enchanted' }, textures: { default: picture, enchanted: 'textures/misc/enchanted_actor_glint' }, geometry: { default: 'geometry.humanoid.armor.' + rec.armor.slot }, scripts: { parent_setup: `v.${LAYER[rec.armor.slot]}_layer_visible = 0.0;` }, render_controllers: ['controller.render.armor'] } } };
            } else notes.push('no picture for the worn armour');
        } else if (type === 'elytra') { comps['minecraft:wearable'] = { slot: 'slot.armor.chest', protection: 0 }; category = 'equipment'; notes.push('can be worn, but Bedrock only lets its own elytra glide'); }
        if (type === 'throwable' || (rec.projectile && type !== 'arrow')) {
            comps['minecraft:throwable'] = { do_swing_animation: true, launch_power_scale: 1, max_launch_power: 1.5, min_draw_duration: 0, max_draw_duration: 0 };
            comps['minecraft:projectile'] = { projectile_entity: (rec.projectile && o.entity && o.entity(rec.projectile)) || 'minecraft:snowball', minimum_critical_power: 1.25 };
            comps['minecraft:max_stack_size'] = Math.min(16, comps['minecraft:max_stack_size']);
        } else if (type === 'arrow') group = 'arrow';
        else if (type === 'bucket' && rec.entity) {
            const mob = o.entity ? o.entity(rec.entity) : null;
            if (mob) { if (scripting) { scripts.push({ name: 'bucket', data: mob }); comps[ns + ':bucket'] = {}; } else comps['minecraft:entity_placer'] = { entity: mob }; } else notes.push('its mob is not part of the add-on');
        } else if (rec.block && o.block && o.block(rec.block)) {
            // seeds and other items that place a block with another name
            comps['minecraft:block_placer'] = { block: o.block(rec.block) };
            category = 'nature';
        } else if (type === 'record') {
            const song = o.sound ? o.sound(rec.sound) : null;
            group = 'record';
            if (song && scripting) { scripts.push({ name: 'record', data: { sound: song, ticks: rec.ticks || 0 } }); comps[ns + ':record'] = {}; } else notes.push(song ? 'music needs the script part' : 'its music is not part of the mod file');
        }
        if (rec.fuel) comps['minecraft:fuel'] = { duration: round(Math.max(0.05, Math.min(107374180, rec.fuel / 20)), 2) };
        if (/seeds?$/.test(id) && !group) { category = 'nature'; group = 'seed'; }
        if (tags.length) comps['minecraft:tags'] = { tags: [...new Set(tags)] };

        // ------------------------------------------------ 3D in the hand
        if (held && !out.attachable) {
            const geo = `geometry.${ns}.item.${id}`, name = `animation.${ns}.item.${id}`, h = hold(display), pose = p => ({ loop: true, bones: { item: p } });
            const texture = `textures/items/${ns}/${id}_model`;
            art.files.set(texture + '.png', held.sheet.bytes);
            out.geometry = { format_version: '1.16.0', 'minecraft:geometry': [{ description: { identifier: geo, texture_width: held.sheet.width, texture_height: held.sheet.height, visible_bounds_width: 3, visible_bounds_height: 3, visible_bounds_offset: [0, 1, 0] }, bones: [{ name: 'item', pivot: [0, 0, 0], binding: 'q.item_slot_to_bone_name(c.item_slot)', cubes: held.bones[0].cubes }] }] };
            out.animations = { format_version: '1.10.0', animations: { [name + '.first']: pose(h.first), [name + '.third']: pose(h.third) } };
            out.attachable = { format_version: '1.10.0', 'minecraft:attachable': { description: { identifier, materials: { default: held.sheet.soft ? 'entity_alphablend' : 'entity_alphatest', enchanted: 'entity_alphatest_glint' }, textures: { default: texture, enchanted: 'textures/misc/enchanted_item_glint' }, geometry: { default: geo }, animations: { first: name + '.first', third: name + '.third' }, scripts: { animate: [{ first: 'c.is_first_person' }, { third: '!c.is_first_person' }] }, render_controllers: ['controller.render.item_default'] } } };
            out.preview = { bones: held.bones, box: [held.sheet.width, held.sheet.height], texture };
        }
        const menu = { category }; if (group) menu.group = 'minecraft:itemGroup.name.' + group;
        out.item = { format_version: '1.21.90', 'minecraft:item': { description: { identifier, menu_category: menu }, components: comps } };
        return Object.assign(out, { icon, scripts, notes, is3D: !!held });
    }

    /** Puts all pictures of a model into one sheet, because an attachable has a single texture; the faces are moved along. */
    async function pack(cubes, uses, art) {
        const P = node ? require('./png.js').Png : Png, list = [];
        for (const [ref, name] of uses) list.push({ name, image: await art.image(ref) });
        const scale = Math.max(...list.map(l => l.image.width / 16)), cell = Math.max(16, Math.min(256, Math.round(16 * scale)));
        const cols = Math.ceil(Math.sqrt(list.length)), rows = Math.ceil(list.length / cols), W = cols * cell, H = rows * cell, data = new Uint8ClampedArray(W * H * 4);
        const at = {};
        list.forEach((l, i) => {
            const x0 = (i % cols) * cell, y0 = Math.floor(i / cols) * cell;
            at[l.name] = [x0, y0];
            for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) { const s = (Math.floor((y * l.image.height) / cell) * l.image.width + Math.floor((x * l.image.width) / cell)) * 4, d = ((y0 + y) * W + x0 + x) * 4; for (let k = 0; k < 4; k++) data[d + k] = l.image.data[s + k]; }
        });
        const k = cell / 16;
        for (const c of cubes) for (const f of Object.values(c.uv || {})) { const [x, y] = at[f.material_instance] || [0, 0]; f.uv = [round(f.uv[0] * k + x), round(f.uv[1] * k + y)]; if (f.uv_size) f.uv_size = f.uv_size.map(v => round(v * k)); delete f.material_instance; }
        const whole = { width: W, height: H, data }, soft = P.look(whole).soft > 0.03, image = soft ? whole : P.cut(whole);
        return { width: W, height: H, image, bytes: await P.encode(image), soft };
    }

    // ------------------------------------------------------------------ script
    /** table: { food: { 'ns:id': [...] }, bucket: { 'ns:id': 'ns:mob' }, record: { 'ns:id': { sound, ticks } } } */
    function script(ns, table) {
        const parts = [], use = Object.keys(table).filter(k => Object.keys(table[k]).length);
        if (!use.length) return null;
        if (table.food && Object.keys(table.food).length) parts.push(`const FOOD = ${JSON.stringify(table.food)};
items.push(['food', {
    onConsume({ source, itemStack }) {
        for (const e of FOOD[itemStack.typeId] ?? []) if (Math.random() < e.chance) attempt(() => source.addEffect(e.id, e.ticks, { amplifier: e.level }));
    }
}]);`);
        if (table.bucket && Object.keys(table.bucket).length) parts.push(`const BUCKETS = ${JSON.stringify(table.bucket)};
/** A bucket with a mob: empties the water and the mob in front of the clicked face. */
items.push(['bucket', {
    onUseOn({ source, itemStack, block, blockFace }) {
        const step = { Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], West: [-1, 0, 0], East: [1, 0, 0] }[String(blockFace)] ?? [0, 1, 0];
        const at = { x: block.location.x + step[0], y: block.location.y + step[1], z: block.location.z + step[2] };
        const target = block.dimension.getBlock(at);
        if (!target || !(target.isAir || target.isLiquid)) return;
        system.run(() => attempt(() => {
            if (block.dimension.id !== 'minecraft:nether') target.setType('minecraft:water');
            const mob = block.dimension.spawnEntity(BUCKETS[itemStack.typeId], { x: at.x + 0.5, y: at.y + 0.1, z: at.z + 0.5 });
            if (itemStack.nameTag) mob.nameTag = itemStack.nameTag;
            block.dimension.playSound('bucket.empty_fish', at);
            if (!creative(source)) source.getComponent('minecraft:equippable')?.setEquipment('Mainhand', new ItemStack('minecraft:bucket', 1));
        }));
    }
}]);`);
        if (table.record && Object.keys(table.record).length) parts.push(`const DISCS = ${JSON.stringify(table.record)};
const playing = new Map();
/** Music discs: click a jukebox to start the song, click it again to stop. */
items.push(['record', {
    onUseOn({ source, itemStack, block }) {
        if (block.typeId !== 'minecraft:jukebox') return;
        const disc = DISCS[itemStack.typeId], key = [block.dimension.id, block.location.x, block.location.y, block.location.z].join(), at = block.center();
        system.run(() => attempt(() => {
            const old = playing.get(key);
            if (old) { playing.delete(key); block.dimension.runCommand('stopsound @a[x=' + at.x + ',y=' + at.y + ',z=' + at.z + ',r=80] ' + old.sound); if (old.until > system.currentTick && old.sound === disc.sound) return; }
            block.dimension.playSound(disc.sound, at, { volume: 4 });
            playing.set(key, { sound: disc.sound, until: system.currentTick + (disc.ticks || 6000) });
        }));
    }
}]);`);
        const text = parts.join('\n'), needs = ['system', ...(text.includes('new ItemStack') ? ['ItemStack'] : [])];
        return `// Written by Mod Converter: the parts of the mod's items that Bedrock only does with a script.
import { ${needs.join(', ')} } from '@minecraft/server';

const NS = '${ns}';
const items = [];
const attempt = f => { try { return f(); } catch (e) { console.warn('[' + NS + '] ' + e); return undefined; } };
${text.includes('creative(') ? "const creative = player => String(attempt(() => player.getGameMode())).toLowerCase() === 'creative';\n" : ''}
${text}

system.beforeEvents.startup.subscribe(({ itemComponentRegistry }) => {
    for (const [name, handlers] of items) itemComponentRegistry.registerCustomComponent(NS + ':' + name, handlers);
});
`;
    }

    return { build, script, hold, slot, pack, effect };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { BedrockItems };
else if (typeof self !== 'undefined') self.BedrockItems = BedrockItems;
