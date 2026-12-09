// Structural validator for a generated Bedrock add-on (unpacked folder with *_RP and *_BP).
// Usage: node tests/validate.js <unpacked-addon-dir>
const fs = require('fs'), path = require('path');
function validateAddon(root) {
const dirs = fs.readdirSync(root);
const RP = path.join(root, dirs.find(d => /_RP$/.test(d)) || 'RP');
const BP = path.join(root, dirs.find(d => /_BP$/.test(d)) || 'BP');
const issues = {}; const add = (k, m) => { (issues[k] = issues[k] || []).push(m); };
const walk = d => fs.existsSync(d) ? fs.readdirSync(d, {withFileTypes:true}).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) : [];
const rd = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { add('json-parse', path.relative(root, f) + ': ' + e.message); return null; } };
const rel = f => path.relative(root, f).replace(/\\/g, '/');
const texExists = (base, p) => ['.png', '.tga', '.jpg'].some(ext => fs.existsSync(path.join(base, p + ext))) || fs.existsSync(path.join(base, p));
const ENTITY_COMPONENTS = new Set(`addrider admire_item ageable ambient_sound_interval anger_level angry annotation.break_door annotation.open_door area_attack attack attack_cooldown attack_damage balloonable barter block_climber block_sensor boostable boss break_blocks breathable breedable bribeable buoyant burns_in_daylight can_climb can_fly can_join_raid can_power_jump cannot_be_attacked celebrate_hunt collision_box color color2 combat_regeneration conditional_bandwidth_optimization custom_hit_test damage_over_time damage_sensor dash default_look_angle despawn dimension_bound drying_out_timer dweller economy_trade_table entity_armor_equipment_slot_mapping entity_sensor environment_sensor equip_item equipment equippable exhaustion_values experience_reward explode fall_damage fire_immune floats_in_liquid flocking flying_speed follow_range friction_modifier game_event_movement_tracking genetics giveable ground_offset group_size grows_crop healable health heartbeat hide home horse.jump_strength hurt_on_condition input_ground_controlled insomnia instant_despawn interact inventory is_baby is_charged is_chested is_dyeable is_hidden_when_invisible is_ignited is_illager_captain is_pregnant is_saddled is_shaking is_sheared is_stackable is_stunned is_tamed item_controllable item_hopper jump.dynamic jump.static knockback_resistance lava_movement leashable lookat loot luck managed_wandering_trader mark_variant mob_effect mob_effect_immunity movement movement.amphibious movement.basic movement.fly movement.generic movement.glide movement.hover movement.jump movement.skip movement.sway nameable navigation.climb navigation.float navigation.fly navigation.generic navigation.hover navigation.swim navigation.walk npc out_of_control peek persistent physics player.exhaustion player.experience player.level player.saturation preferred_path projectile push_through pushable pushable_by_block raid_trigger rail_movement rail_sensor ravager_blocked rideable scaffolding_climber scale scale_by_age scheduler shareables shooter sittable skin_id sound_volume spawn_entity spell_effects strength suffocate_on_block suspect_tracking tameable tamemount target_nearby_sensor teleport tick_world timer trade_resupply trade_table trail transformation trust trusting type_family underwater_movement variable_max_auto_step variant vibration_damper vibration_listener walk_animation_speed wants_jockey water_movement`.split(/\s+/));
const BEHAVIORS = new Set(`admire_item avoid_block avoid_mob_type barter beg break_door breed celebrate celebrate_survive charge_attack charge_held_item circle_around_anchor controlled_by_player croak defend_trusted_target defend_village_target delayed_attack dig door_interact dragonchargeplayer dragondeath dragonflaming dragonholdingpattern dragonlanding dragonscanning dragonstrafeplayer dragontakeoff drink_milk drink_potion drop_item_for eat_block eat_carried_item eat_mob emerge enderman_leave_block enderman_take_block equip_item explore_outskirts fertilize_farm_block find_cover find_mount find_underwater_treasure fire_at_target flee_sun float float_tempt float_wander follow_caravan follow_mob follow_owner follow_parent follow_target_captain go_and_give_items_to_noteblock go_and_give_items_to_owner go_home guardian_attack harvest_farm_block hide hold_ground hurt_by_target inspect_bookshelf investigate_suspicious_location jump_around_target jump_to_block knockback_roar lay_down lay_egg leap_at_target look_at_entity look_at_player look_at_target look_at_trading_player make_love melee_attack melee_box_attack mingle mount_pathing move_around_target move_indoors move_through_village move_to_block move_to_land move_to_lava move_to_liquid move_to_poi move_to_random_block move_to_village move_to_water move_towards_dwelling_restriction move_towards_home_restriction move_towards_restriction move_towards_target nap nearest_attackable_target nearest_prioritized_attackable_target ocelot_sit_on_block ocelotattack offer_flower open_door owner_hurt_by_target owner_hurt_target panic pet_sleep_with_owner pickup_items play play_dead player_ride_tamed raid_garden ram_attack random_breach random_fly random_hover random_look_around random_look_around_and_sit random_search_and_dig random_sitting random_stroll random_swim ranged_attack receive_love restrict_open_door restrict_sun rise_to_liquid_level roar roll run_around_like_crazy scared send_event share_items silverfish_merge_with_stone silverfish_wake_up_friends skeleton_horse_trap sleep slime_attack slime_float slime_keep_on_jumping slime_random_direction snacking sneeze sniff sonic_boom squid_dive squid_flee squid_idle squid_move_away_from_ground squid_out_of_water stalk_and_pounce_on_target stay_near_noteblock stay_while_sitting stomp_attack stomp_turtle_egg stroll_towards_village summon_entity swim_idle swim_up_for_breath swim_wander swim_with_entity swoop_attack take_flower teleport_to_owner tempt timer_flag_1 timer_flag_2 timer_flag_3 trade_interest trade_with_player vex_copy_owner_target vex_random_move wither_random_attack_pos_goal wither_target_highest_damage work work_composter`.split(/\s+/));
const ITEM_COMPONENTS = new Set(`allow_off_hand block_placer bundle_interaction can_destroy_in_creative compostable cooldown custom_components damage damage_absorption digger display_name durability durability_sensor dyeable enchantable entity_placer food fuel glint hand_equipped hover_text_color icon interact_button item_storage liquid_clipped max_stack_size projectile rarity record repairable shooter should_despawn stacked_by_data storage_item storage_weight_limit storage_weight_modifier tags throwable use_animation use_modifiers wearable`.split(/\s+/));
const BLOCK_COMPONENTS = new Set(`collision_box crafting_table custom_components destructible_by_explosion destructible_by_mining destruction_particles display_name entity_fall_on flammable friction geometry item_visual light_dampening light_emission liquid_detection loot map_color material_instances placement_filter random_offset redstone_conductivity replaceable selection_box tick transformation unit_cube`.split(/\s+/));
const VANILLA_RC = new Set(['controller.render.default']);
// ---------- manifests ----------
const uuids = new Set(); const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
for (const base of [RP, BP]) {
  const m = rd(path.join(base, 'manifest.json')); if (!m) { add('manifest', 'missing ' + base); continue; }
  for (const u of [m.header.uuid, ...(m.modules || []).map(x => x.uuid)]) { if (!uuidRe.test(u)) add('manifest', 'bad uuid ' + u); if (uuids.has(u)) add('manifest', 'dup uuid ' + u); uuids.add(u); }
  if (!fs.existsSync(path.join(base, 'pack_icon.png'))) add('manifest', 'no pack_icon ' + base);
}
// ---------- RP: geometry ----------
const geos = {}; // id -> geometry
for (const f of walk(path.join(RP, 'models'))) {
  const j = rd(f); if (!j) continue;
  const list = j['minecraft:geometry'] || [];
  if (!list.length) add('geo', rel(f) + ': no minecraft:geometry');
  for (const g of list) {
    const id = g.description && g.description.identifier; if (!id) { add('geo', rel(f) + ': no identifier'); continue; }
    if (geos[id]) add('geo-dup', id + ' in ' + rel(f));
    geos[id] = g; const names = new Set();
    for (const b of g.bones || []) {
      if (!b.name) add('geo', id + ': bone without name');
      if (names.has(b.name)) add('geo-dup-bone', id + ': ' + b.name); names.add(b.name);
      for (const c of b.cubes || []) {
        if (!Array.isArray(c.origin) || !Array.isArray(c.size) || c.origin.concat(c.size).some(v => typeof v !== 'number' || !isFinite(v))) add('geo-cube', id + '/' + b.name + ': bad origin/size');
        if (c.uv === undefined) add('geo-cube', id + '/' + b.name + ': no uv');
      }
      for (const k of ['pivot', 'rotation']) if (b[k] && b[k].some(v => typeof v !== 'number' || !isFinite(v))) add('geo-bone', id + '/' + b.name + ': bad ' + k);
    }
    for (const b of g.bones || []) if (b.parent && !names.has(b.parent)) add('geo-parent', id + '/' + b.name + ' -> ' + b.parent);
    if (!(g.bones || []).some(b => (b.cubes || []).length)) add('geo-empty', id);
  }
}
// ---------- RP: animations & controllers ----------
const anims = {}; for (const f of walk(path.join(RP, 'animations'))) { const j = rd(f); if (j) for (const [k, v] of Object.entries(j.animations || {})) { if (anims[k]) add('anim-dup', k); anims[k] = v; } }
const ctrls = {}; for (const f of walk(path.join(RP, 'animation_controllers'))) { const j = rd(f); if (j) for (const [k, v] of Object.entries(j.animation_controllers || {})) { if (ctrls[k]) add('ctrl-dup', k); ctrls[k] = v; } }
const rcs = {}; for (const f of walk(path.join(RP, 'render_controllers'))) { const j = rd(f); if (j) Object.assign(rcs, j.render_controllers || {}); }
for (const k of Object.keys(rcs)) if (VANILLA_RC.has(k) || k === 'controller.render.item_default') add('rc-overrides-vanilla', k);
// ---------- RP: client entities ----------
const clientIds = new Set();
for (const f of walk(path.join(RP, 'entity'))) {
  const j = rd(f); if (!j) continue; const d = j['minecraft:client_entity'] && j['minecraft:client_entity'].description; if (!d) { add('client', rel(f) + ': no description'); continue; }
  if (clientIds.has(d.identifier)) add('client-dup', d.identifier); clientIds.add(d.identifier);
  for (const [k, g] of Object.entries(d.geometry || {})) if (!geos[g]) add('client-geo-missing', d.identifier + ' -> ' + g);
  for (const [k, t] of Object.entries(d.textures || {})) if (!texExists(RP, t)) add('client-tex-missing', d.identifier + ' -> ' + t);
  const aliases = d.animations || {};
  for (const [a, ref] of Object.entries(aliases)) if (!anims[ref] && !ctrls[ref]) add('client-anim-missing', d.identifier + ' ' + a + ' -> ' + ref);
  for (const s of (d.scripts && d.scripts.animate) || []) { const a = typeof s === 'string' ? s : Object.keys(s)[0]; if (!aliases[a]) add('client-animate-alias', d.identifier + ' ' + a); }
  for (const rc of d.render_controllers || []) { const n = typeof rc === 'string' ? rc : Object.keys(rc)[0]; if (!rcs[n] && !VANILLA_RC.has(n)) add('client-rc-missing', d.identifier + ' ' + n); }
  // controller states referencing aliases
  for (const ref of Object.values(aliases)) { const c = ctrls[ref]; if (!c) continue;
    if (!c.states || !c.states[c.initial_state || 'default']) add('ctrl-initial', ref);
    for (const [sn, st] of Object.entries(c.states || {})) { for (const a of st.animations || []) { const n = typeof a === 'string' ? a : Object.keys(a)[0]; if (!aliases[n]) add('ctrl-anim-alias', d.identifier + ' ' + ref + '/' + sn + ' -> ' + n); }
      for (const t of st.transitions || []) { const tn = Object.keys(t)[0]; if (!c.states[tn]) add('ctrl-transition', ref + ' ' + sn + '->' + tn); } } }
  // animation bones exist in geometry
  const g = geos[(d.geometry || {}).default]; if (g) { const bn = new Set((g.bones || []).map(b => b.name)); let miss = 0;
    for (const ref of Object.values(aliases)) { const an = anims[ref]; if (an) for (const b of Object.keys(an.bones || {})) if (!bn.has(b)) miss++; }
    if (miss) add('anim-bone-missing', d.identifier + ': ' + miss + ' bone refs'); }
}
// ---------- RP: atlases ----------
const rdOpt = f => fs.existsSync(f) ? rd(f) : null; // atlases only exist when there are items / blocks
const itemAtlas = (rdOpt(path.join(RP, 'textures/item_texture.json')) || {}).texture_data || {};
const terrainAtlas = (rdOpt(path.join(RP, 'textures/terrain_texture.json')) || {}).texture_data || {};
for (const [k, v] of Object.entries(itemAtlas)) { const t = typeof v.textures === 'string' ? v.textures : (v.textures || [])[0]; if (!texExists(RP, typeof t === 'string' ? t : (t && t.path) || '')) add('item-atlas-tex-missing', k + ' -> ' + JSON.stringify(t)); }
for (const [k, v] of Object.entries(terrainAtlas)) { const t = typeof v.textures === 'string' ? v.textures : (v.textures || [])[0]; if (!texExists(RP, typeof t === 'string' ? t : (t && t.path) || '')) add('terrain-atlas-tex-missing', k + ' -> ' + JSON.stringify(t)); }
for (const f of walk(path.join(RP, 'attachables'))) { const j = rd(f); const d = j && j['minecraft:attachable'] && j['minecraft:attachable'].description; if (!d) continue; for (const g of Object.values(d.geometry || {})) if (!geos[g]) add('attach-geo-missing', d.identifier + ' ' + g); for (const t of Object.values(d.textures || {})) if (!t.startsWith('textures/misc/') && !texExists(RP, t)) add('attach-tex-missing', d.identifier + ' ' + t); for (const rc of d.render_controllers || []) if (!rcs[rc]) add('attach-rc-missing', d.identifier + ' ' + rc); }
if (fs.existsSync(path.join(RP, 'items'))) add('rp-items-folder', 'RP items/ (legacy 1.10 defs) present: ' + walk(path.join(RP, 'items')).length + ' files');
// ---------- BP ----------
const ns = new Set(); const bpItems = new Set(); const bpBlocks = new Set(); const bpEntities = new Set();
for (const f of walk(path.join(BP, 'entities'))) { const j = rd(f); const e = j && j['minecraft:entity']; if (!e) continue; const id = e.description.identifier; if (bpEntities.has(id)) add('bp-entity-dup', id); bpEntities.add(id); ns.add(id.split(':')[0]);
  if (!clientIds.has(id)) add('bp-entity-no-client', id);
  const checkComps = (comps, where) => { for (const k of Object.keys(comps || {})) { const n = k.replace(/^minecraft:/, ''); if (!k.startsWith('minecraft:')) { add('bp-comp-namespace', id + ' ' + k); continue; } if (n.startsWith('behavior.')) { if (!BEHAVIORS.has(n.slice(9))) add('bp-unknown-behavior', id + ' ' + k + ' (' + where + ')'); } else if (!ENTITY_COMPONENTS.has(n)) add('bp-unknown-component', id + ' ' + k + ' (' + where + ')'); } };
  checkComps(e.components, 'components'); for (const [gn, g] of Object.entries(e.component_groups || {})) checkComps(g, gn);
  const lt = e.components && e.components['minecraft:loot']; if (lt && !fs.existsSync(path.join(BP, lt.table))) add('bp-loot-missing', id + ' ' + lt.table);
  const evs = e.events || {}; const groups = e.component_groups || {};
  const walkEv = (o) => { if (!o || typeof o !== 'object') return; for (const k of ['add', 'remove']) if (o[k] && o[k].component_groups) for (const g of o[k].component_groups) if (!groups[g]) add('bp-event-group', id + ' ' + g); for (const v of Object.values(o)) if (typeof v === 'object') walkEv(v); };
  walkEv(evs);
  const json = JSON.stringify(e); for (const m of json.matchAll(/"event":"([^"]+)"/g)) if (!evs[m[1]] && !/^minecraft:(entity_born|entity_spawned|entity_transformed|on_prime|become_angry|on_calm)$/.test(m[1])) add('bp-event-missing', id + ' ' + m[1]);
}
for (const f of walk(path.join(BP, 'items'))) { const j = rd(f); const it = j && j['minecraft:item']; if (!it) continue; const id = it.description.identifier; if (bpItems.has(id)) add('bp-item-dup', id); bpItems.add(id);
  for (const k of Object.keys(it.components || {})) { const n = k.replace(/^minecraft:/, ''); if (!ITEM_COMPONENTS.has(n)) add('bp-item-unknown-component', id + ' ' + k); }
  const ic = it.components && it.components['minecraft:icon']; const key = ic && (typeof ic === 'string' ? ic : ic.texture || (ic.textures && ic.textures.default)); if (!key || !itemAtlas[key]) add('bp-item-icon-missing', id + ' -> ' + key);
  const ep = it.components && it.components['minecraft:entity_placer']; if (ep && !bpEntities.has(ep.entity) && !ep.entity.startsWith('minecraft:')) add('bp-item-placer-entity', id + ' -> ' + ep.entity);
  const food = it.components && it.components['minecraft:food']; if (food && food.effects) add('bp-item-food-effects', id + ' uses unsupported food.effects');
}
for (const f of walk(path.join(BP, 'blocks'))) { const j = rd(f); const b = j && j['minecraft:block']; if (!b) continue; const id = b.description.identifier; if (bpBlocks.has(id)) add('bp-block-dup', id); bpBlocks.add(id);
  const comps = b.components || {}; for (const k of Object.keys(comps)) { const n = k.replace(/^minecraft:/, ''); if (!BLOCK_COMPONENTS.has(n)) add('bp-block-unknown-component', id + ' ' + k); }
  const g = comps['minecraft:geometry']; const gid = typeof g === 'string' ? g : g && g.identifier; if (gid && !gid.startsWith('minecraft:geometry.') && !geos[gid]) add('bp-block-geo-missing', id + ' -> ' + gid);
  for (const [face, mi] of Object.entries(comps['minecraft:material_instances'] || {})) if (mi.texture && !terrainAtlas[mi.texture]) add('bp-block-tex-missing', id + ' ' + face + ' -> ' + mi.texture);
}
for (const id of bpItems) if (bpBlocks.has(id)) add('item-block-id-clash', id);
const known = id => !id || id.startsWith('minecraft:') || bpItems.has(id) || bpBlocks.has(id);
for (const f of walk(path.join(BP, 'recipes'))) { const j = rd(f); if (!j) continue; const body = Object.entries(j).find(([k]) => k.startsWith('minecraft:recipe')); if (!body) { add('recipe', rel(f) + ': no recipe body'); continue; }
  const r = body[1]; const res = r.result || r.output; const resItems = (Array.isArray(res) ? res : [res]).map(x => typeof x === 'string' ? x : x && x.item);
  for (const it of resItems) if (!known(it)) add('recipe-result-unknown', rel(f) + ' -> ' + it);
  const ings = JSON.stringify(r.key || r.ingredients || r.input || r.base || {}); for (const m of ings.matchAll(/"item":"([^"]+)"/g)) if (!known(m[1])) add('recipe-ingredient-unknown', rel(f) + ' -> ' + m[1]);
  if (ings.includes('"tag"')) {} }
for (const f of walk(path.join(BP, 'loot_tables'))) { const j = rd(f); if (!j) continue; for (const m of JSON.stringify(j).matchAll(/"name":"([^"]+)"/g)) if (m[1].includes(':') && !known(m[1])) add('loot-item-unknown', rel(f) + ' -> ' + m[1]); }
for (const f of walk(path.join(BP, 'spawn_rules'))) { const j = rd(f); const s = j && j['minecraft:spawn_rules']; if (!s) continue; if (!bpEntities.has(s.description.identifier)) add('spawn-entity-missing', s.description.identifier); }
// lang
for (const base of [RP, BP]) { const lf = path.join(base, 'texts/en_US.lang'); if (!fs.existsSync(lf)) { add('lang', 'missing ' + base); continue; } const seen = new Set(); for (const line of fs.readFileSync(lf, 'utf8').split(/\r?\n/)) { if (!line.trim()) continue; const k = line.split('=')[0]; if (seen.has(k)) add('lang-dup', path.basename(base) + ' ' + k); seen.add(k); } if (!fs.existsSync(path.join(base, 'texts/languages.json'))) add('lang', 'no languages.json in ' + path.basename(base)); }
// summary
const total = Object.values(issues).reduce((n, l) => n + l.length, 0);
return { issues, total, summary: { entities: bpEntities.size, clients: clientIds.size, geometries: Object.keys(geos).length, items: bpItems.size, blocks: bpBlocks.size } };
}

function printReport(res, perKind = 4) {
  const s = res.summary;
  console.log(`entities=${s.entities} clients=${s.clients} geos=${s.geometries} items=${s.items} blocks=${s.blocks}`);
  for (const k of Object.keys(res.issues).sort()) {
    console.log(`\n[${k}] x${res.issues[k].length}`);
    for (const m of res.issues[k].slice(0, perKind)) console.log('   ' + m);
  }
  console.log('\nTOTAL ISSUES', res.total);
}

module.exports = { validateAddon, printReport };

if (require.main === module) {
  const res = validateAddon(process.argv[2] || 'out');
  printReport(res, +process.argv[3] || 4);
  process.exit(res.total ? 1 : 0);
}
