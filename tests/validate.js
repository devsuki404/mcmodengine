// Structural validator for a generated Bedrock add-on (unpacked folder with *_RP and *_BP).
// Usage: node tests/validate.js <unpacked-addon-dir> [examples per kind]
// BEDROCK_VANILLA_RP=<folder with textures/...> also checks references to the game's own pictures.
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const { Molang } = require('../js/molang.js');

const words = t => new Set(t.trim().split(/\s+/));
const ENTITY_COMPONENTS = words(`addrider admire_item ageable ambient_sound_interval anger_level angry annotation.break_door annotation.open_door area_attack attack attack_cooldown attack_damage balloonable barter block_climber block_sensor body_rotation_blocked boostable boss break_blocks breathable breedable bribeable buoyant burns_in_daylight can_climb can_fly can_join_raid can_power_jump cannot_be_attacked celebrate_hunt collision_box color color2 combat_regeneration conditional_bandwidth_optimization custom_hit_test damage_over_time damage_sensor dash default_look_angle despawn dimension_bound drying_out_timer dweller economy_trade_table entity_armor_equipment_slot_mapping entity_sensor environment_sensor equip_item equipment equippable exhaustion_values experience_reward explode fire_immune floats_in_liquid flocking flying_speed follow_range friction_modifier game_event_movement_tracking genetics giveable ground_offset group_size grows_crop healable health heartbeat hide home horse.jump_strength hurt_on_condition input_ground_controlled insomnia instant_despawn interact inventory is_baby is_charged is_chested is_dyeable is_hidden_when_invisible is_ignited is_illager_captain is_pregnant is_saddled is_shaking is_sheared is_stackable is_stunned is_tamed item_controllable item_hopper jump.dynamic jump.static knockback_resistance lava_movement leashable lookat loot luck managed_wandering_trader mark_variant mob_effect mob_effect_immunity movement movement.amphibious movement.basic movement.fly movement.generic movement.glide movement.hover movement.jump movement.skip movement.sway movement_sound_distance_offset nameable navigation.climb navigation.float navigation.fly navigation.generic navigation.hover navigation.walk npc out_of_control peek persistent physics preferred_path projectile push_through pushable raid_trigger rail_movement rail_sensor ravager_blocked rideable scaffolding_climber scale scale_by_age scheduler shareables shooter sittable skin_id sound_volume spawn_entity spell_effects strength suffocate_on_block suspect_tracking tameable tamemount target_nearby_sensor teleport tick_world timer trade_resupply trade_table trail transformation trust trusting type_family underwater_movement variable_max_auto_step variant vibration_damper vibration_listener walk_animation_speed wants_jockey water_movement`);
const BEHAVIORS = words(`admire_item avoid_block avoid_mob_type barter beg breed celebrate celebrate_survive charge_attack charge_held_item circle_around_anchor controlled_by_player croak defend_trusted_target defend_village_target delayed_attack dig door_interact drink_milk drink_potion drop_item_for eat_block eat_carried_item eat_mob emerge equip_item explore_outskirts fertilize_farm_block find_cover find_mount find_underwater_treasure fire_at_target flee_sun float float_tempt float_wander follow_caravan follow_mob follow_owner follow_parent follow_target_captain go_and_give_items_to_noteblock go_and_give_items_to_owner go_home guardian_attack harvest_farm_block hide hold_ground hurt_by_target inspect_bookshelf investigate_suspicious_location jump_around_target jump_to_block knockback_roar lay_down lay_egg leap_at_target look_at_entity look_at_player look_at_target look_at_trading_player make_love melee_attack melee_box_attack mingle mount_pathing move_around_target move_indoors move_through_village move_to_block move_to_land move_to_lava move_to_liquid move_to_poi move_to_random_block move_to_village move_to_water move_towards_dwelling_restriction move_towards_home_restriction move_towards_restriction move_towards_target nap nearest_attackable_target nearest_prioritized_attackable_target ocelot_sit_on_block ocelotattack offer_flower open_door owner_hurt_by_target owner_hurt_target panic pet_sleep_with_owner pickup_items play play_dead player_ride_tamed raid_garden ram_attack random_breach random_fly random_hover random_look_around random_look_around_and_sit random_search_and_dig random_sitting random_stroll random_swim ranged_attack receive_love restrict_open_door restrict_sun rise_to_liquid_level roar roll run_around_like_crazy scared send_event share_items silverfish_merge_with_stone silverfish_wake_up_friends skeleton_horse_trap sleep slime_attack slime_float slime_keep_on_jumping slime_random_direction snacking sneeze sniff sonic_boom squid_dive squid_flee squid_idle squid_move_away_from_ground squid_out_of_water stalk_and_pounce_on_target stay_near_noteblock stay_while_sitting stomp_attack stomp_turtle_egg stroll_towards_village summon_entity swell swim_idle swim_up_for_breath swim_wander swim_with_entity swoop_attack take_flower teleport_to_owner tempt timer_flag_1 timer_flag_2 timer_flag_3 trade_interest trade_with_player vex_copy_owner_target vex_random_move wither_random_attack_pos_goal wither_target_highest_damage work work_composter`);
const ITEM_COMPONENTS = words(`allow_off_hand block_placer bundle_interaction can_destroy_in_creative compostable cooldown custom_components damage damage_absorption digger display_name durability durability_sensor dyeable enchantable entity_placer fire_resistant food fuel glint hand_equipped hover_text_color icon interact_button item_storage kinetic_weapon liquid_clipped max_stack_size piercing_weapon projectile rarity record repairable seed shooter should_despawn stacked_by_data storage_item storage_weight_limit storage_weight_modifier swing_duration swing_sounds tags throwable use_animation use_modifiers wearable`);
const BLOCK_COMPONENTS = words(`collision_box connection_rule crafting_table custom_components destructible_by_explosion destructible_by_mining destruction_particles display_name entity_fall_on flammable flower_pottable friction geometry item_visual light_dampening light_emission liquid_detection loot map_color material_instances movable placement_filter random_offset redstone_conductivity redstone_producer replaceable selection_box support tags tick transformation`);
const RENDER_METHODS = words('opaque double_sided blend alpha_test alpha_test_single_sided alpha_test_to_opaque alpha_test_single_sided_to_opaque blend_to_opaque');
/** Variables the game itself sets on entities. */
const ENGINE_VARIABLES = words('attack_time gliding_speed_value is_holding_left is_holding_right charge_amount is_enchanted');
const VANILLA_RC = /^controller\.render\.(default|armor|item_default)$/, VANILLA_GEO = /^geometry\.humanoid\.armor\.(helmet|chestplate|leggings|boots)$/;

function validateAddon(root, { vanilla = process.env.BEDROCK_VANILLA_RP || null } = {}) {
    const dirs = fs.readdirSync(root), RP = path.join(root, dirs.find(d => /_RP$/.test(d)) || 'RP'), BP = path.join(root, dirs.find(d => /_BP$/.test(d)) || 'BP');
    const issues = {}, add = (k, m) => { (issues[k] = issues[k] || []).push(m); };
    const walk = d => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
    const rel = f => path.relative(root, f).replace(/\\/g, '/');
    const rd = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { add('json-parse', rel(f) + ': ' + e.message); return null; } };
    const rdOpt = f => (fs.existsSync(f) ? rd(f) : null);
    const isFile = (base, p) => ['', '.png', '.tga', '.jpg'].some(ext => { const f = path.join(base, p + ext); return fs.existsSync(f) && fs.statSync(f).isFile(); });
    const own = new Set();                       // namespaces of this add-on
    /** A picture of the pack, or one of the game's own (checked when the game's pack is at hand). */
    const hasTexture = p => isFile(RP, p) || (!/^textures\/(blocks|items|entity|models\/armor)\/([a-z0-9_]+)\//.test(p) || ![...own].some(n => p.split('/').includes(n))) && (!vanilla || isFile(vanilla, p));
    const bad = v => typeof v === 'number' && !isFinite(v);

    // ------------------------------------------------ manifests
    const uuids = new Set(), uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, manifests = [RP, BP].map(b => rd(path.join(b, 'manifest.json')));
    manifests.forEach((m, i) => {
        const base = [RP, BP][i];
        if (!m) return;
        for (const u of [m.header.uuid, ...(m.modules || []).map(x => x.uuid)]) { if (!uuidRe.test(u)) add('manifest', 'bad uuid ' + u); if (uuids.has(u)) add('manifest', 'uuid used twice ' + u); uuids.add(u); }
        if (!(m.header.min_engine_version || []).length) add('manifest', 'no min_engine_version');
        if (!isFile(base, 'pack_icon.png')) add('manifest', 'no pack_icon in ' + path.basename(base));
        for (const x of m.modules || []) if (x.type === 'script' && !isFile(base, x.entry)) add('manifest', 'script entry missing: ' + x.entry);
    });
    if (manifests[0] && manifests[1]) {
        if (!(manifests[1].dependencies || []).some(d => d.uuid === manifests[0].header.uuid)) add('manifest', 'behavior pack does not name the resource pack');
        for (const m of manifests) for (const d of m.dependencies || []) if (d.uuid && !uuids.has(d.uuid)) add('manifest', 'depends on an unknown pack ' + d.uuid);
    }
    for (const base of [RP, BP]) for (const f of walk(base)) { const p = path.relative(base, f).replace(/\\/g, '/'); if (p.length > 120) add('path-too-long', p); if (/[^a-zA-Z0-9_./-]/.test(p)) add('path-characters', p); if (/\.json$/.test(p) && !fs.statSync(f).size) add('empty-file', p); }
    const engine = manifests[1] ? manifests[1].header.min_engine_version : [1, 21, 0], late = v => { const a = String(v).split('.').map(Number); for (let i = 0; i < 3; i++) if (a[i] !== engine[i]) return a[i] > engine[i]; return false; };

    // ------------------------------------------------ Molang
    const checked = new Map();
    const molang = (value, where) => {
        const text = String(value);
        if (!checked.has(text)) { let e = null; try { e = Molang.check(text); } catch (err) { e = err.message; } checked.set(text, e && (Array.isArray(e) ? e[0] : e) || null); }
        if (checked.get(text)) add('molang', `${where}: ${text.slice(0, 120)} (${checked.get(text)})`);
        return text;
    };
    /** Every expression in a tree of animation data. */
    const expressions = (node, where, out = []) => { if (typeof node === 'string') { molang(node, where); out.push(node); } else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) if (!['lerp_mode', 'loop', 'relative_to', 'blend_transition'].includes(k)) expressions(v, where, out); return out; };
    const reads = text => [...String(text).matchAll(/\b(?:variable|v)\.(\w+)\b(?!\s*=[^=])/g)].map(m => m[1]), writes = text => [...String(text).matchAll(/\b(?:variable|v)\.(\w+)\s*=(?!=)/g)].map(m => m[1]);

    // ------------------------------------------------ geometry
    const geos = {};
    for (const f of walk(path.join(RP, 'models'))) {
        const j = rd(f), list = (j && j['minecraft:geometry']) || [];
        if (!j) continue;
        if (!list.length) add('geo', rel(f) + ': no minecraft:geometry');
        for (const g of list) {
            const id = g.description && g.description.identifier;
            if (!id) { add('geo', rel(f) + ': no identifier'); continue; }
            if (geos[id]) add('geo-twice', id);
            geos[id] = g;
            const names = new Set();
            for (const b of g.bones || []) {
                if (!b.name) add('geo', id + ': bone without a name');
                if (names.has(b.name)) add('geo-bone-twice', id + ': ' + b.name);
                names.add(b.name);
                for (const c of b.cubes || []) {
                    if (![c.origin, c.size].every(v => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === 'number' && isFinite(n)))) add('geo-cube', id + '/' + b.name + ': bad origin or size');
                    if (c.uv === undefined) add('geo-cube', id + '/' + b.name + ': no uv');
                    if ([].concat(c.pivot || [], c.rotation || [], c.inflate || 0).some(n => typeof n !== 'number' || bad(n))) add('geo-cube', id + '/' + b.name + ': bad pivot, rotation or inflate');
                }
                for (const k of ['pivot', 'rotation']) if (b[k] && b[k].some(v => typeof v !== 'number' || !isFinite(v))) add('geo-bone', id + '/' + b.name + ': bad ' + k);
                if (b.binding) molang(b.binding, id);
            }
            for (const b of g.bones || []) { if (b.parent && !names.has(b.parent)) add('geo-parent', id + '/' + b.name + ' -> ' + b.parent); for (let p = b, i = 0; p && p.parent; i++) { if (i > 200) { add('geo-parent', id + ': circle at ' + b.name); break; } p = g.bones.find(q => q.name === p.parent); } }
            if (!(g.bones || []).some(b => (b.cubes || []).length)) add('geo-empty', id);
        }
    }

    // ------------------------------------------------ animations, controllers, render controllers
    const collect = (dir, key, into, kind) => { for (const f of walk(path.join(RP, dir))) { const j = rd(f); for (const [k, v] of Object.entries((j && j[key]) || {})) { if (into[k]) add(kind + '-twice', k); into[k] = v; } } };
    const anims = {}, ctrls = {}, rcs = {};
    collect('animations', 'animations', anims, 'animation'); collect('animation_controllers', 'animation_controllers', ctrls, 'controller'); collect('render_controllers', 'render_controllers', rcs, 'render-controller');
    const animText = {};
    for (const [k, a] of Object.entries(anims)) {
        animText[k] = expressions([a.bones, a.anim_time_update, a.blend_weight, a.start_delay], k);
        if (a.bones && !Object.keys(a.bones).length) add('animation-empty-bones', k);
        for (const [b, ch] of Object.entries(a.bones || {})) for (const [c, v] of Object.entries(ch)) if (v && typeof v === 'object' && !Array.isArray(v)) for (const t of Object.keys(v)) if (!isFinite(Number(t))) add('animation-key', `${k} ${b}.${c} at "${t}"`);
    }
    for (const [k, c] of Object.entries(ctrls)) {
        if (!c.states || !c.states[c.initial_state || 'default']) add('controller-start', k);
        for (const [s, st] of Object.entries(c.states || {})) {
            if (st.animations && !st.animations.length) add('controller-empty-list', k + '/' + s);
            for (const t of st.transitions || []) { const [to, when] = Object.entries(t)[0]; if (!c.states[to]) add('controller-transition', `${k} ${s} -> ${to}`); molang(when, k); }
            for (const line of [].concat(st.on_entry || [], st.on_exit || [])) if (!/^[/@]/.test(line)) molang(line, k);
        }
    }
    for (const k of Object.keys(rcs)) if (VANILLA_RC.test(k)) add('render-controller-replaces-vanilla', k);

    // ------------------------------------------------ client entities and attachables
    const itemAtlas = (rdOpt(path.join(RP, 'textures/item_texture.json')) || {}).texture_data || {}, terrainAtlas = (rdOpt(path.join(RP, 'textures/terrain_texture.json')) || {}).texture_data || {};
    const clients = new Set(), manifestIds = walk(path.join(BP, 'entities')).concat(walk(path.join(BP, 'items')), walk(path.join(BP, 'blocks')));
    for (const f of manifestIds) { const m = /"identifier"\s*:\s*"([a-z0-9_]+):/.exec(fs.readFileSync(f, 'utf8')); if (m) own.add(m[1]); }
    const clientLike = (d, kind) => {
        const id = d.identifier, scripts = d.scripts || {}, aliases = d.animations || {}, given = new Set(ENGINE_VARIABLES), asked = [];
        for (const g of Object.values(d.geometry || {})) if (!geos[g] && !VANILLA_GEO.test(g)) add(kind + '-geometry', id + ' -> ' + g);
        for (const t of Object.values(d.textures || {})) if (!hasTexture(t)) add(kind + '-texture', id + ' -> ' + t);
        for (const [a, ref] of Object.entries(aliases)) if (!anims[ref] && !ctrls[ref]) add(kind + '-animation', `${id} ${a} -> ${ref}`);
        for (const line of [].concat(scripts.initialize || [], scripts.pre_animation || [], scripts.parent_setup || [])) { molang(line, id); for (const w of writes(line)) given.add(w); }
        for (const line of [].concat(scripts.initialize || [])) for (const r of reads(line)) asked.push(r);
        for (const line of [].concat(scripts.pre_animation || [])) asked.push(...reads(line));
        // a variable has to be set before it is read
        const set = new Set(ENGINE_VARIABLES);
        for (const line of [].concat(scripts.initialize || [], scripts.pre_animation || [])) { for (const r of reads(line)) if (!set.has(r) && !writes(line).includes(r)) add('variable-order', `${id}: ${r} is read before it is set`); for (const w of writes(line)) set.add(w); }
        for (const s of ['scale', 'scaleX', 'scaleY', 'scaleZ']) if (scripts[s] !== undefined) asked.push(...reads(molang(scripts[s], id)));
        for (const s of scripts.animate || []) { const [a, w] = typeof s === 'string' ? [s] : Object.entries(s)[0]; if (!aliases[a]) add(kind + '-animate', id + ' ' + a); if (w) asked.push(...reads(molang(w, id))); }
        const bones = new Set(Object.values(d.geometry || {}).flatMap(g => (geos[g] ? geos[g].bones.map(b => b.name.toLowerCase()) : [])));
        for (const ref of Object.values(aliases)) {
            const c = ctrls[ref], a = anims[ref];
            if (a) { asked.push(...animText[ref].flatMap(reads)); for (const b of Object.keys(a.bones || {})) if (bones.size && !bones.has(b.toLowerCase())) add('animation-bone', `${id} ${ref} -> ${b}`); }
            if (c) for (const [s, st] of Object.entries(c.states || {})) {
                for (const x of st.animations || []) { const [n, w] = typeof x === 'string' ? [x] : Object.entries(x)[0]; if (!aliases[n]) add('controller-animation', `${id} ${ref}/${s} -> ${n}`); if (w) asked.push(...reads(molang(w, id))); }
                for (const t of st.transitions || []) asked.push(...reads(Object.values(t)[0]));
                for (const line of [].concat(st.on_entry || [], st.on_exit || [])) for (const w of writes(line)) given.add(w);
            }
        }
        for (const r of d.render_controllers || []) {
            const [n, w] = typeof r === 'string' ? [r] : Object.entries(r)[0], rc = rcs[n];
            if (w) asked.push(...reads(molang(w, id)));
            if (!rc) { if (!VANILLA_RC.test(n)) add(kind + '-render-controller', id + ' ' + n); continue; }
            const text = JSON.stringify(rc), arrays = Object.assign({}, ...Object.values(rc.arrays || {}));
            for (const m of text.matchAll(/\b(Texture|Geometry|Material|Array)\.(\w+)/g)) { const ok = m[1] === 'Array' ? arrays['Array.' + m[2]] : (d[{ Texture: 'textures', Geometry: 'geometry', Material: 'materials' }[m[1]]] || {})[m[2]]; if (!ok) add('render-controller-name', `${id} ${n}: ${m[0]}`); }
            asked.push(...reads(text));
            for (const p of rc.part_visibility || []) { const [b, when] = Object.entries(p)[0]; if (typeof when === 'string') molang(when, n); if (b !== '*' && bones.size && !b.includes('*') && !bones.has(b.toLowerCase())) add('render-controller-bone', `${id} ${n}: ${b}`); }
        }
        for (const r of new Set(asked)) if (!given.has(r)) add('variable-unset', `${id}: variable.${r}`);
        if (d.spawn_egg && d.spawn_egg.texture && !itemAtlas[d.spawn_egg.texture]) add('spawn-egg-texture', id + ' -> ' + d.spawn_egg.texture);
    };
    for (const f of walk(path.join(RP, 'entity'))) { const j = rd(f), d = j && j['minecraft:client_entity'] && j['minecraft:client_entity'].description; if (!d) { add('client', rel(f) + ': no description'); continue; } if (clients.has(d.identifier)) add('client-twice', d.identifier); clients.add(d.identifier); clientLike(d, 'client'); }
    const attached = [];
    for (const f of walk(path.join(RP, 'attachables'))) { const j = rd(f), d = j && j['minecraft:attachable'] && j['minecraft:attachable'].description; if (!d) { add('attachable', rel(f) + ': no description'); continue; } attached.push(d.identifier); clientLike(d, 'attachable'); }

    // ------------------------------------------------ atlases
    for (const [name, atlas] of [['item', itemAtlas], ['terrain', terrainAtlas]]) for (const [k, v] of Object.entries(atlas)) for (const t of [].concat(v.textures)) if (!hasTexture(typeof t === 'string' ? t : (t && t.path) || '')) add(name + '-atlas', k + ' -> ' + JSON.stringify(t));
    for (const b of rdOpt(path.join(RP, 'textures/flipbook_textures.json')) || []) { if (!terrainAtlas[b.atlas_tile]) add('flipbook', b.atlas_tile + ' is not in the atlas'); if (!hasTexture(b.flipbook_texture)) add('flipbook', b.flipbook_texture + ' missing'); }
    if (fs.existsSync(path.join(RP, 'items'))) add('rp-items-folder', 'old items folder in the resource pack');

    // ------------------------------------------------ scripts
    const scriptText = walk(path.join(BP, 'scripts')).map(f => {
        const text = fs.readFileSync(f, 'utf8'), tmp = path.join(os.tmpdir(), `validate-${process.pid}-${path.basename(f, '.js')}.mjs`);
        fs.writeFileSync(tmp, text);
        try { execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' }); } catch (e) { add('script-syntax', rel(f) + ': ' + String(e.stderr || e.message).split('\n').slice(0, 5).join(' ')); }
        fs.rmSync(tmp, { force: true });
        for (const m of text.matchAll(/^import '\.\/([^']+)'/gm)) if (!isFile(path.dirname(f), m[1])) add('script-import', rel(f) + ' -> ' + m[1]);
        return text;
    }).join('\n');
    const registered = name => new RegExp(`(?:push\\(\\['|openable\\(')${name}'`).test(scriptText);

    // ------------------------------------------------ behavior pack: entities
    const entities = new Set(), items = new Map(), blocks = new Map();
    for (const f of walk(path.join(BP, 'entities'))) {
        const j = rd(f), e = j && j['minecraft:entity'];
        if (!e) continue;
        const id = e.description.identifier, events = e.events || {}, groups = e.component_groups || {};
        if (entities.has(id)) add('entity-twice', id);
        entities.add(id);
        if (!clients.has(id)) add('entity-without-look', id);
        const check = (comps, where) => { for (const k of Object.keys(comps || {})) { const n = k.replace(/^minecraft:/, ''); if (n === k) add('entity-component', `${id} ${k} has no minecraft:`); else if (n.startsWith('behavior.') ? !BEHAVIORS.has(n.slice(9)) : !ENTITY_COMPONENTS.has(n)) add('entity-component', `${id} ${k} (${where})`); } };
        check(e.components, 'components');
        for (const [g, c] of Object.entries(groups)) check(c, g);
        const loot = e.components && e.components['minecraft:loot'];
        if (loot && !isFile(BP, loot.table)) add('entity-loot', id + ' ' + loot.table);
        (function step(o) { if (!o || typeof o !== 'object') return; for (const k of ['add', 'remove']) if (o[k] && o[k].component_groups) for (const g of o[k].component_groups) if (!groups[g]) add('entity-event-group', id + ' ' + g); Object.values(o).forEach(step); })(events);
        for (const m of JSON.stringify(e).matchAll(/"event":"([^"]+)"/g)) if (!events[m[1]] && !/^minecraft:(entity_born|entity_spawned|entity_transformed|on_prime|become_angry|on_calm)$/.test(m[1])) add('entity-event', id + ' ' + m[1]);
        const shot = e.components['minecraft:shooter'] && e.components['minecraft:shooter'].def;
        if (shot && !shot.startsWith('minecraft:') && !walk(path.join(BP, 'entities')).some(q => fs.readFileSync(q, 'utf8').includes(`"identifier": "${shot}"`))) add('entity-projectile', id + ' -> ' + shot);
    }
    for (const id of clients) if (!entities.has(id)) add('look-without-entity', id);

    // ------------------------------------------------ items
    for (const f of walk(path.join(BP, 'items'))) {
        const j = rd(f), it = j && j['minecraft:item'];
        if (!it) continue;
        const id = it.description.identifier, c = it.components || {}, icon = c['minecraft:icon'], key = icon && (icon.texture || (icon.textures && icon.textures.default));
        if (items.has(id)) add('item-twice', id);
        items.set(id, c);
        if (late(j.format_version)) add('format-too-new', rel(f) + ' ' + j.format_version);
        for (const k of Object.keys(c)) { if (k.startsWith('minecraft:') ? !ITEM_COMPONENTS.has(k.slice(10)) : !registered(k.split(':')[1])) add('item-component', id + ' ' + k); }
        if (!key || !itemAtlas[key]) add('item-icon', id + ' -> ' + key);
    }
    for (const id of attached) if (!items.has(id)) add('attachable-without-item', id);

    // ------------------------------------------------ blocks
    for (const f of walk(path.join(BP, 'blocks'))) {
        const j = rd(f), b = j && j['minecraft:block'];
        if (!b) continue;
        const id = b.description.identifier, base = b.components || {}, perms = b.permutations || [], states = new Set([...Object.keys(b.description.states || {}), ...Object.entries(b.description.traits || {}).flatMap(([t, v]) => (v.enabled_states || []).flatMap(s => (s === 'minecraft:cardinal_connections' ? ['north', 'south', 'east', 'west'].map(d => 'minecraft:connection_' + d) : s === 'minecraft:corner_and_cardinal_direction' ? ['minecraft:cardinal_direction', 'minecraft:corner'] : [s])))]);
        if (blocks.has(id)) add('block-twice', id);
        blocks.set(id, base);
        if (late(j.format_version)) add('format-too-new', rel(f) + ' ' + j.format_version);
        const instances = Object.assign({}, base['minecraft:material_instances']);
        const check = (c, where) => {
            for (const k of Object.keys(c)) if (k.startsWith('minecraft:') ? !BLOCK_COMPONENTS.has(k.slice(10)) : !k.startsWith('tag:') && !registered(k.split(':')[1])) add('block-component', `${id} ${k} (${where})`);
            const g = c['minecraft:geometry'], gid = typeof g === 'string' ? g : g && g.identifier;
            if (gid && !/^minecraft:geometry\.(full_block|cross)$/.test(gid)) {
                if (!geos[gid]) add('block-geometry', id + ' -> ' + gid);
                else {
                    const names = new Set(geos[gid].bones.map(q => q.name));
                    for (const [n, when] of Object.entries((g && g.bone_visibility) || {})) { if (!names.has(n)) add('block-bone', id + ' -> ' + n); if (typeof when === 'string') molang(when, id); }
                    for (const q of geos[gid].bones) for (const cube of q.cubes || []) for (const face of Object.values(typeof cube.uv === 'object' && !Array.isArray(cube.uv) ? cube.uv : {})) if (face.material_instance && !instances[face.material_instance]) add('block-material', `${id} -> ${face.material_instance}`);
                }
            }
            const mi = Object.values(c['minecraft:material_instances'] || {});
            for (const m of mi) { if (m.texture && !terrainAtlas[m.texture]) add('block-texture', id + ' -> ' + m.texture); if (m.render_method && !RENDER_METHODS.has(m.render_method)) add('block-render-method', id + ' ' + m.render_method); }
            if (new Set(mi.map(m => m.render_method || 'opaque')).size > 1) add('block-render-method', id + ' mixes render methods');
            const loot = c['minecraft:loot'];
            if (loot && !isFile(BP, loot)) add('block-loot', id + ' ' + loot);
            for (const box of ['minecraft:collision_box', 'minecraft:selection_box']) for (const q of [].concat(c[box] && typeof c[box] === 'object' ? c[box] : [])) if (Object.values(q).flat().some(n => typeof n !== 'number' || !isFinite(n))) add('block-box', `${id} ${box}`);
        };
        check(base, 'components');
        if (perms.length > 700) add('block-permutations', id + ' ' + perms.length);
        for (const p of perms) {
            molang(p.condition, id);
            for (const m of String(p.condition).matchAll(/block_state\('([^']+)'\)/g)) if (!states.has(m[1])) add('block-state', `${id}: ${m[1]}`);
            if (/query\.(?!block_state)|\bq\.(?!block_state)/.test(p.condition)) add('block-condition', `${id}: ${p.condition.slice(0, 80)}`);
            check(p.components || {}, 'permutation');
        }
    }
    for (const [id, c] of items) if (blocks.has(id) && !(c['minecraft:block_placer'] && c['minecraft:block_placer'].replace_block_item)) add('item-block-same-id', id);
    for (const [id, c] of items) {
        const placer = c['minecraft:entity_placer'], block = c['minecraft:block_placer'], shot = c['minecraft:projectile'];
        if (placer && !entities.has(placer.entity) && !placer.entity.startsWith('minecraft:')) add('item-places-unknown', id + ' -> ' + placer.entity);
        if (block && !blocks.has(block.block) && !String(block.block).startsWith('minecraft:')) add('item-places-unknown', id + ' -> ' + block.block);
        if (shot && !entities.has(shot.projectile_entity) && !shot.projectile_entity.startsWith('minecraft:')) add('item-throws-unknown', id + ' -> ' + shot.projectile_entity);
    }

    // ------------------------------------------------ recipes, loot, spawning
    const eggs = new Set([...entities].map(e => e + '_spawn_egg')), known = id => !id || id.startsWith('minecraft:') || items.has(id) || blocks.has(id) || eggs.has(id), recipeIds = new Set();
    for (const f of walk(path.join(BP, 'recipes'))) {
        const j = rd(f), body = j && Object.entries(j).find(([k]) => k.startsWith('minecraft:recipe'));
        if (!body) { add('recipe', rel(f) + ': no recipe'); continue; }
        const r = body[1], id = r.description && r.description.identifier;
        if (recipeIds.has(id)) add('recipe-twice', id);
        recipeIds.add(id);
        for (const m of JSON.stringify([r.key, r.ingredients, r.result]).matchAll(/"item":"([^"]+)"/g)) if (!known(m[1])) add('recipe-item', rel(f) + ' -> ' + m[1]);
        for (const v of [r.input, r.output, r.base, r.addition, r.result, r.template]) if (typeof v === 'string' && !known(v)) add('recipe-item', rel(f) + ' -> ' + v);
        if (/^minecraft:recipe_shape/.test(body[0]) && !(r.unlock || []).length) add('recipe-unlock', rel(f));
        if (r.pattern && (r.pattern.some(l => l.length !== r.pattern[0].length) || [...r.pattern.join('')].some(ch => ch !== ' ' && !r.key[ch]))) add('recipe-pattern', rel(f));
    }
    for (const f of walk(path.join(BP, 'loot_tables'))) {
        const j = rd(f);
        if (!j) continue;
        (function step(o) { if (!o || typeof o !== 'object') return; if (o.type === 'item' && !known(o.name)) add('loot-item', rel(f) + ' -> ' + o.name); if (o.type === 'loot_table' && !isFile(BP, o.name) && !/^loot_tables\/(chests|entities|gameplay)\/[a-z_]+(\/[a-z_]+)?\.json$/.test(o.name)) add('loot-table', rel(f) + ' -> ' + o.name); Object.values(o).forEach(step); })(j);
    }
    for (const f of walk(path.join(BP, 'spawn_rules'))) { const j = rd(f), s = j && j['minecraft:spawn_rules']; if (!s) continue; if (!entities.has(s.description.identifier)) add('spawn-entity', s.description.identifier); if (!(s.conditions || []).length || s.conditions.some(c => !c['minecraft:weight'] || !c['minecraft:biome_filter'])) add('spawn-condition', s.description.identifier); }

    // ------------------------------------------------ sounds
    const defs = (rdOpt(path.join(RP, 'sounds/sound_definitions.json')) || {}).sound_definitions || {}, mobSounds = (((rdOpt(path.join(RP, 'sounds.json')) || {}).entity_sounds || {}).entities) || {};
    for (const [k, d] of Object.entries(defs)) for (const s of d.sounds || []) { const n = typeof s === 'string' ? s : s.name; if (!['.ogg', '.wav', '.fsb'].some(x => isFile(RP, n + x))) add('sound-file', k + ' -> ' + n); }
    for (const [k, e] of Object.entries(mobSounds)) { if (!entities.has(k)) add('sound-entity', k); if (!Object.keys(e.events || {}).length) add('sound-events', k); for (const v of Object.values(e.events || {})) { const n = typeof v === 'string' ? v : v.sound; if (!defs[n] && (!n || own.has(n.split('.')[0]))) add('sound-name', k + ' -> ' + n); } }
    for (const k of Object.keys(rdOpt(path.join(RP, 'blocks.json')) || {})) if (k !== 'format_version' && !blocks.has(k)) add('blocks-json', k);

    // ------------------------------------------------ languages
    const lang = path.join(RP, 'texts/en_US.lang'), names = new Map();
    if (!fs.existsSync(lang)) add('lang', 'no texts/en_US.lang');
    else for (const line of fs.readFileSync(lang, 'utf8').split(/\r?\n/)) { if (!line.trim()) continue; const i = line.indexOf('='); if (names.has(line.slice(0, i))) add('lang-twice', line.slice(0, i)); names.set(line.slice(0, i), line.slice(i + 1)); }
    for (const l of rdOpt(path.join(RP, 'texts/languages.json')) || []) if (!isFile(RP, `texts/${l}.lang`)) add('lang', 'no file for ' + l);
    for (const id of entities) if (!names.get(`entity.${id}.name`)) add('name-missing', 'entity ' + id);
    for (const id of blocks.keys()) if (!names.get(`tile.${id}.name`)) add('name-missing', 'block ' + id);
    for (const [id, c] of items) { const v = c['minecraft:display_name'] && c['minecraft:display_name'].value; if (v && /^(item|tile)\./.test(v) && !names.get(v)) add('name-missing', 'item ' + id + ' ' + v); }

    const total = Object.values(issues).reduce((n, l) => n + l.length, 0);
    return { issues, total, summary: { entities: entities.size, clients: clients.size, geometries: Object.keys(geos).length, animations: Object.keys(anims).length, controllers: Object.keys(ctrls).length, items: items.size, blocks: blocks.size, recipes: recipeIds.size, expressions: checked.size } };
}

function printReport(res, perKind = 4) {
    console.log(Object.entries(res.summary).map(([k, v]) => `${k}=${v}`).join(' '));
    for (const k of Object.keys(res.issues).sort()) { console.log(`\n[${k}] x${res.issues[k].length}`); for (const m of res.issues[k].slice(0, perKind)) console.log('   ' + m); }
    console.log('\nTOTAL ISSUES', res.total);
}

module.exports = { validateAddon, printReport };

if (require.main === module) {
    const res = validateAddon(process.argv[2] || 'out');
    printReport(res, +process.argv[3] || 4);
    process.exit(res.total ? 1 : 0);
}
