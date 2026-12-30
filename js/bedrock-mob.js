/**
 * Writes the behaviour-pack side of one entity: components, groups for babies, taming and skins, events and the spawn rule.
 *
 * Input is the plain record made by js/mod-code.js ("what the Java code does") and the choices made on the page.
 *   BedrockMob.plan(rec, settings)            -> every value that will be used (also what the page shows as defaults)
 *   BedrockMob.build({ ns, id, rec, rig, settings, ctx })  -> { entity, plan, notes }
 *   BedrockMob.spawnRule({ ns, id, rec, plan, settings })  -> { rule, summary } | null
 *
 * settings: { temper, move, attack, health, damage, speed, followRange, knockback, armor, scale, width, height, effect, effectSeconds, projectile,
 *             tame, tameItems, breed, foods, ride, leash, boss, fireImmune, burnsInSun, despawn, xp, spawn: { on, biomes, placement, light, weight, min, max } }
 * ctx: { item(id) -> Bedrock id or null, projectile(id) -> full id or null, loot: bool }
 */

/* global BedrockIds */
const BedrockMob = (() => {
    'use strict';
    const Ids = (typeof module !== 'undefined' && module.exports) ? require('./bedrock-ids.js').BedrockIds : BedrockIds;
    const FORMAT = '1.21.50';

    const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
    const round = (v, n = 3) => { const k = Math.pow(10, n); return Math.round(v * k) / k; };
    const isNum = v => typeof v === 'number' && isFinite(v);
    const pick = (...list) => list.find(v => v !== undefined && v !== null && v !== '' && !(typeof v === 'number' && !isFinite(v)));
    const number = v => (v === undefined || v === null || v === '' ? undefined : isNum(+v) ? +v : undefined);
    const words = v => (Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map(s => String(s).trim()).filter(Boolean);
    const self = (test, value, operator) => Object.assign({ test, subject: 'self' }, operator ? { operator } : {}, { value });
    const family = value => ({ test: 'is_family', subject: 'other', value });
    const anyFamily = list => (list.length === 1 ? family(list[0]) : { any_of: list.map(family) });

    /** Words in a mob's own name that say where it lives, for mods whose data doesn't. */
    const PLACES = [
        [/nether|infernal|hell|magma|lava|blaze|soul|piglin|hoglin|crimson|warped/, ['nether'], 'surface'], [/ender|void|chorus|shulker|cosmic/, ['the_end'], 'surface'],
        [/shark|whale|dolphin|orca|squid|octopus|jelly|sea|ocean|marine|reef|coral|crab|lobster|ray$|manta|seahorse|turtle/, ['ocean'], 'water'], [/fish|trout|bass|catfish|eel|piranha|duck|otter|beaver|heron/, ['river', 'swamp'], 'water'],
        [/polar|snow|ice|frost|frozen|yeti|penguin|arctic|walrus|mammoth|glacier/, ['ice_plains', 'frozen', 'taiga+cold'], 'surface'], [/desert|sand|camel|scorpion|mummy|dune|cactus|meerkat|rattlesnake/, ['desert', 'mesa'], 'surface'],
        [/jungle|monkey|gorilla|parrot|toucan|macaw|tiger|jaguar|chimp|orangutan|sloth|lemur|tapir|anaconda|gecko/, ['jungle'], 'surface'], [/lion|giraffe|zebra|elephant|gazelle|antelope|hyena|rhino|cheetah|ostrich|wildebeest|warthog|savanna/, ['savanna'], 'surface'],
        [/frog|toad|crocodile|alligator|hippo|swamp|bog|marsh|snail|slug|newt|salamander|flamingo|leech/, ['swamp', 'mangrove_swamp', 'river'], 'surface'], [/cave|deep|miner|stone|rock|golem|bat|spider|mole|crystal|dwarf|troll/, ['overworld'], 'underground'],
        [/bear|wolf|fox|deer|moose|elk|boar|owl|raccoon|squirrel|badger|hedgehog|skunk|lynx/, ['forest', 'taiga'], 'surface'], [/goat|eagle|yak|ibex|ram|condor|mountain/, ['extreme_hills', 'mountains'], 'surface'],
        [/ghost|zombie|skeleton|undead|vampire|witch|demon|monster|creeper|wraith|reaper/, ['overworld'], 'surface']
    ];

    // ------------------------------------------------------------------ the plan
    /** A brain for mobs whose code could not be read, from the kind of mob the old name analysis found. */
    function guessBrain(rec) {
        const a = String(rec.archetype || ''), name = String(rec.id || '');
        const move = /aquatic|water/.test(a) ? (/crab|turtle|croc|frog|otter|seal|penguin|duck|hippo/.test(name) ? 'amphibious' : 'swim') : /flying/.test(a) ? (/bat|bee|ghost|wisp|vex|phantom|spirit|fairy|pixie/.test(name) ? 'hover' : 'fly') : 'ground';
        const temper = /hostile|boss/.test(a) ? 'hostile' : /neutral|tameable/.test(a) || (number((rec.attributes || {}).ATTACK_DAMAGE) > 0 && !/passive/.test(a)) ? 'neutral' : 'passive';
        return { move, temper, enemy: temper === 'hostile', goals: [], targets: [], avoid: [], foods: [], tame: null, sits: false, sleeps: false, climbs: /spider|gecko|lizard/.test(name), breathes: move === 'swim' ? 'water' : move === 'amphibious' ? 'both' : 'air', breeds: temper !== 'hostile' && !/golem|robot|ghost|spirit/.test(name), boss: /boss/.test(a), guessed: true };
    }

    function plan(rec, settings = {}, ctx = {}) {
        const s = settings || {}, b = rec.brain || guessBrain(rec), a = rec.attributes || {};
        const itemOf = ctx.item || Ids.item, items = list => [...new Set(words(list).flatMap(x => (x[0] === '#' ? Ids.tag(x, ctx.itemTags).items : [x])).map(itemOf).filter(Boolean))].slice(0, 40);
        const kind = rec.kind || 'mob';
        const grow = number(s.scale) > 0 ? number(s.scale) : 1, width = clamp(number(s.width) || (rec.width || 0.6) * grow, 0.1, 16), height = clamp(number(s.height) || (rec.height || 1.8) * grow, 0.1, 16);
        const move = pick(s.move !== 'auto' ? s.move : undefined, b.move, 'ground');
        const damage = pick(number(s.damage), number(a.ATTACK_DAMAGE), b.damage);
        let temper = pick(s.temper !== 'auto' ? s.temper : undefined, b.temper, 'passive');
        const has = n => b.goals.some(g => g.name === n);
        const ownAttack = b.explodes && !has('melee_box_attack') ? 'explode' : b.ranged ? 'ranged' : temper === 'passive' ? 'none' : 'melee';
        let attack = pick(s.attack !== 'auto' ? s.attack : undefined, s.temper && s.temper !== 'auto' ? (s.temper === 'passive' ? 'none' : ownAttack === 'none' ? 'melee' : ownAttack) : undefined, ownAttack);
        if (temper === 'passive') attack = 'none';
        // an animal that attacks people is still an animal: it can be bred and appears by day
        const enemy = b.enemy || String(rec.category || '').toUpperCase() === 'MONSTER' || (temper === 'hostile' && !rec.category && !(rec.brain && rec.brain.breeds));
        const foods = items(pick(s.foods && s.foods.length ? s.foods : undefined, b.foods, []));
        const tameWanted = s.tame === undefined || s.tame === 'auto' ? !!b.tame : !!s.tame;
        const tameItems = items(pick(s.tameItems && s.tameItems.length ? s.tameItems : undefined, b.tame && b.tame.items.length ? b.tame.items : undefined, foods));
        const breedWanted = s.breed === undefined || s.breed === 'auto' ? !!b.breeds : !!s.breed;
        const tame = { on: tameWanted && tameItems.length > 0, wanted: tameWanted, items: tameItems, probability: b.tame ? b.tame.probability : 0.33 };
        const breed = { on: breedWanted && foods.length > 0 && !(enemy && s.breed !== true), wanted: breedWanted, items: foods };
        // Java multiplies a mob's speed with the pace of each goal; mods that leave the game's default of 0.7 use small paces.
        // Bedrock's own mobs have a speed near 0.25, so the same product is written the other way round.
        const written = pick(number(a.MOVEMENT_SPEED), 0.25), fast = move !== 'swim' && number(s.speed) === undefined && written > 0.5;
        const rooted = !!b.rooted && kind === 'mob' && !(s.move && s.move !== 'auto') && !(number(s.speed) > 0);
        return {
            rooted, pace: fast ? written / 0.25 : 1, airSpeed: written,
            kind, temper, enemy, move, attack, width: round(width), height: round(height), scale: grow,
            health: clamp(Math.round(pick(number(s.health), number(a.MAX_HEALTH), enemy ? 20 : 10)), 1, 100000),
            damage: attack === 'none' ? 0 : clamp(round(damage > 0 ? damage : 3, 1), 0.5, 10000),
            speed: clamp(round(rooted ? 0 : pick(number(s.speed), fast ? 0.25 : written)), 0, 5),
            followRange: clamp(Math.round(pick(number(s.followRange), number(a.FOLLOW_RANGE), 16)), 4, 128),
            knockback: clamp(round(pick(number(s.knockback), number(a.KNOCKBACK_RESISTANCE), 0), 2), 0, 1), armor: Math.max(0, round(pick(number(s.armor), number(a.ARMOR), 0), 1)),
            flyingSpeed: number(b.flightSpeed), tame, breed, hasBaby: breed.on || !!rec.hasBaby,
            sits: tame.on && (b.sits !== false || !!(rec.hint && rec.hint.canSit)), wildSits: !tame.on && !!(b.sits || (rec.hint && rec.hint.canSit)),
            sleeps: b.sleeps || !!(rec.hint && rec.hint.canSleep), ride: s.ride === undefined || s.ride === 'auto' ? !!b.rideable : !!s.ride,
            leash: s.leash === undefined ? temper !== 'hostile' && !enemy && move !== 'swim' && height <= 4 : !!s.leash, boss: s.boss === undefined ? !!b.boss : !!s.boss,
            climbs: b.climbs, fireImmune: s.fireImmune === undefined ? !!rec.fireImmune : !!s.fireImmune, burnsInSun: s.burnsInSun === undefined ? !!b.burnsInSun : !!s.burnsInSun,
            despawn: s.despawn === undefined ? !b.boss : !!s.despawn, breathes: b.breathes || 'air', schools: !!b.schools, nocturnal: !!b.nocturnal,
            effect: s.effect === 'none' ? null : pick(s.effect !== 'auto' ? s.effect : undefined, b.bite && b.bite.effect, null), effectSeconds: clamp(Math.round(pick(number(s.effectSeconds), b.bite && b.bite.seconds, 5)), 1, 600),
            projectile: pick(s.projectile !== 'auto' ? s.projectile : undefined, b.ranged && b.ranged.projectile && b.ranged.projectile.id, 'minecraft:arrow'), ranged: b.ranged || { min: 1.5, max: 3, radius: 15 },
            xp: pick(number(s.xp), number(rec.xp), enemy ? 5 : undefined), brain: b
        };
    }

    // ------------------------------------------------------------------ mobs
    const MONSTERS = ['monster'];
    const schooling = { in_water: true, match_variants: false, use_center_of_mass: true, low_flock_limit: 4, high_flock_limit: 8, goal_weight: 2, loner_chance: 0.1, influence_radius: 3, breach_influence: 7, separation_weight: 1.75, separation_threshold: 0.95, cohesion_weight: 2, cohesion_threshold: 1.95, innner_cohesion_threshold: 1.25, min_height: 1.5, max_height: 6, block_distance: 2, block_weight: 0.85 };

    class Mob {
        constructor({ ns, id, rec, rig, settings, ctx }) {
            Object.assign(this, { ns, id, rec, rig, settings: settings || {}, ctx: ctx || {} });
            this.full = ns + ':' + id;
            this.plan = plan(rec, this.settings, this.ctx);
            this.c = {};                       // components that never change
            this.groups = {};
            this.events = {};
            this.notes = [];
        }

        group(name) { const k = this.ns + ':' + name; return (this.groups[k] = this.groups[k] || {}); }
        set(name, value, group) { (group ? this.group(group) : this.c)['minecraft:' + name] = value; }
        goal(name, value, group) { this.set('behavior.' + name, value, group); }
        has(name) { return !!this.c['minecraft:behavior.' + name] || Object.values(this.groups).some(g => g['minecraft:behavior.' + name]); }

        build() {
            const p = this.plan;
            if (p.kind === 'projectile') this.projectile();
            else if (p.kind === 'vehicle') this.vehicle();
            else if (p.kind === 'other') this.thing();
            else this.mob();
            this.variants();
            for (const k of Object.keys(this.groups)) if (!Object.keys(this.groups[k]).length) this.dropGroup(k);
            const description = { identifier: this.full, is_spawnable: p.kind === 'mob', is_summonable: true };
            return {
                entity: { format_version: FORMAT, 'minecraft:entity': { description, component_groups: this.groups, components: this.c, events: this.events } },
                plan: p, notes: this.notes
            };
        }

        /** Empty groups are left out of the file and out of every event. */
        dropGroup(name) {
            delete this.groups[name];
            const clean = node => {
                if (Array.isArray(node)) { node.forEach(clean); return; }
                if (!node || typeof node !== 'object') return;
                for (const k of ['add', 'remove']) if (node[k] && node[k].component_groups) { node[k].component_groups = node[k].component_groups.filter(g => g !== name); if (!node[k].component_groups.length) delete node[k]; }
                Object.values(node).forEach(clean);
            };
            clean(this.events);
        }

        mob() {
            const { plan: p, rec } = this;
            const kin = p.move === 'swim' || p.move === 'amphibious' ? ['aquatic'] : [];
            this.set('type_family', { family: [...new Set([this.id, this.ns, 'mob', p.enemy ? 'monster' : 'animal', ...kin, ...(p.schools ? ['fish'] : [])])] });
            this.set('collision_box', { width: Math.min(p.width, 8), height: Math.min(p.height, 8) });
            this.set('health', { value: p.health, max: p.health });
            this.set('movement', { value: p.move === 'swim' ? Math.min(p.speed, 0.3) : p.speed });
            if (p.damage) this.set('attack', Object.assign({ damage: p.damage }, p.effect ? { effect_name: p.effect, effect_duration: p.effectSeconds } : {}));
            this.set('follow_range', { value: p.followRange, max: p.followRange });
            if (p.knockback) this.set('knockback_resistance', { value: p.knockback });
            this.set('physics', {});
            this.set('pushable', { is_pushable: true, is_pushable_by_piston: true });
            this.set('nameable', {});
            this.set('is_hidden_when_invisible', {});
            this.set('conditional_bandwidth_optimization', {});
            if (this.ctx.loot) this.set('loot', { table: `loot_tables/entities/${this.ns}/${this.id}.json` });
            if (p.xp !== 0) this.set('experience_reward', Object.assign(p.breed.on ? { on_bred: 'Math.Random(1,7)' } : {}, { on_death: p.xp === undefined ? 'query.last_hit_by_player ? Math.Random(1,3) : 0' : `query.last_hit_by_player ? ${p.xp} : 0` }));
            if (p.fireImmune) this.set('fire_immune', {});
            else this.set('hurt_on_condition', { damage_conditions: [{ filters: self('in_lava', true, '=='), cause: 'lava', damage_per_tick: 4 }] });
            if (p.burnsInSun && !p.fireImmune) this.set('burns_in_daylight', {});
            if (p.leash) this.set('leashable', {});
            if (p.boss) this.set('boss', { should_darken_sky: false, hud_range: 55 });
            if (p.despawn) this.set('despawn', { despawn_from_distance: {} }); else this.set('persistent', {});

            this.sensors = [];
            this.locomotion();
            this.pace();
            if (p.rooted) this.still(); else this.goals();
            this.fighting();
            if (p.armor) this.sensors.push({ cause: 'entity_attack', deals_damage: 'yes', damage_multiplier: round(1 - Math.min(0.8, p.armor * 0.04), 2) });
            if (this.sensors.length) this.set('damage_sensor', { triggers: this.sensors });
            this.taming();
            this.growing();
            this.spawning();
            void rec;
        }

        // -------------------------------------------------------------- moving
        locomotion() {
            const { plan: p } = this, v = p.pace !== 1 && /fly|hover/.test(p.move) ? p.airSpeed : p.speed;
            const air = { total_supply: 15, suffocate_time: 0 };
            const both = { total_supply: 15, suffocate_time: 0, breathes_air: true, breathes_water: true, generates_bubbles: false };
            if (p.move === 'swim') {
                this.set('underwater_movement', { value: round(clamp(v * 0.6, 0.08, 0.25)) });
                this.set('movement.sway', { sway_amplitude: 0 });
                this.set('navigation.generic', { is_amphibious: false, can_path_over_water: false, can_swim: true, can_walk: false, can_breach: false, can_sink: false });
                this.set('breathable', p.breathes === 'water' ? { total_supply: 15, suffocate_time: 0, breathes_air: false, breathes_water: true, generates_bubbles: false } : Object.assign({}, both, { total_supply: 300 }));
                if (p.schools) this.set('flocking', schooling);
                return;
            }
            if (p.move === 'amphibious') {
                this.set('underwater_movement', { value: round(clamp(v * 0.6, 0.08, 0.22)) });
                this.set('movement.amphibious', { max_turn: 15 });
                this.set('navigation.generic', { is_amphibious: true, can_path_over_water: false, can_swim: true, can_walk: true, can_sink: false, avoid_damage_blocks: true });
                this.set('breathable', both);
                this.set('jump.static', {});
                return;
            }
            if (p.move === 'fly' || p.move === 'hover') {
                const hover = p.move === 'hover', f = p.flyingSpeed;
                this.set('can_fly', {});
                this.set('breathable', air);
                this.sensors.push({ cause: 'fall', deals_damage: 'no' });
                if (hover) {
                    this.set('flying_speed', { value: round(clamp(f && f < 2 ? f * 0.6 : v * 1.2, 0.05, 0.6)) });
                    this.set('movement.hover', {});
                    this.set('navigation.hover', { can_path_over_water: true, can_sink: false, can_pass_doors: false, can_path_from_air: true, avoid_water: true, avoid_damage_blocks: true, avoid_sun: false });
                } else {
                    this.set('flying_speed', { value: round(clamp(f && f < 2 ? f : v * 1.6, 0.2, 0.7)) });
                    this.set('movement.fly', {});
                    this.set('navigation.fly', { can_path_over_water: true, can_path_from_air: true, avoid_damage_blocks: true, avoid_water: true });
                    this.set('jump.static', {});
                }
                return;
            }
            this.set('movement.basic', {});
            this.set('jump.static', {});
            this.set('can_climb', {});
            this.set('breathable', air);
            const nav = { can_path_over_water: true, avoid_water: true, avoid_damage_blocks: true };
            if (p.brain.breaksDoors) { nav.can_break_doors = true; nav.can_pass_doors = true; this.set('annotation.break_door', { break_time: 12, min_difficulty: 'hard' }); }
            if (p.brain.goals.some(g => g.name === 'open_door')) { nav.can_open_doors = true; nav.can_pass_doors = true; this.set('annotation.open_door', {}); }
            this.set(p.climbs ? 'navigation.climb' : 'navigation.walk', nav);
        }

        // -------------------------------------------------------------- what it does all day
        items(value) { const of = this.ctx.item || Ids.item; return [...new Set((value || []).flatMap(x => (String(x)[0] === '#' ? Ids.tag(x, this.ctx.itemTags).items : [x])).map(of).filter(Boolean))].slice(0, 40); }

        /** Paces from the code, for the speed that was written (see plan). */
        pace() {
            const { plan: p } = this, b = p.brain;
            if (p.pace === 1) return;
            const fit = (v, calm) => round(clamp(v * p.pace, 0.3, calm ? 1.2 : 1.8), 2);
            p.brain = Object.assign({}, b, {
                goals: b.goals.map(g => (g.paced && g.value ? Object.assign({}, g, { value: Object.fromEntries(Object.entries(g.value).map(([k, v]) => [k, /speed_multiplier$/.test(k) && isNum(v) ? fit(v, !/attack|target|panic|leap|flee/.test(g.name)) : v])) }) : g)),
                avoid: b.avoid.map(q => Object.assign({}, q, { walk: fit(q.walk), sprint: fit(q.sprint) }))
            });
        }

        /** Plants, eggs and shells stay where they are: they only look around if the mod says so. */
        still() {
            for (const g of this.plan.brain.goals) if (/^(look_at_player|look_at_entity|random_look_around)$/.test(g.name)) this.goal(g.name, JSON.parse(JSON.stringify(g.value)));
            if (this.plan.attack !== 'none') this.goal('look_at_player', { priority: 9, look_distance: 8, probability: 0.02 });
            this.notes.push('stays where it is, as in the mod');
        }

        goals() {
            const { plan: p } = this, b = p.brain, swim = p.move === 'swim', air = p.move === 'fly' || p.move === 'hover';
            const fights = p.attack !== 'none';
            const FIGHT = /^(melee_box_attack|ranged_attack|leap_at_target|swoop_attack|swell|move_towards_target|hurt_by_target|owner_hurt|defend_village)/, LAND = /^(random_stroll|flee_sun|find_cover|open_door|restrict_open_door|eat_block|move_through_village)$/, WET = /^(random_swim|random_breach|swim_up_for_breath)$/, FLY = /^(random_fly|random_hover|circle_around_anchor)$/;
            for (const g of b.goals) {
                let { name, value } = g;
                if (FIGHT.test(name) || name === 'stay_while_sitting' || name === 'follow_owner' || name === 'breed' || name === 'follow_parent') continue; // written with their own groups below
                if ((LAND.test(name) && (swim || p.move === 'hover')) || (WET.test(name) && !swim && p.move !== 'amphibious') || (FLY.test(name) && !air)) continue;
                if (name === 'panic' && fights) continue;                        // it fights back instead
                if (name === 'random_fly' && p.move === 'hover') continue;
                if (name === 'nap') continue;
                value = JSON.parse(JSON.stringify(value));
                if (name === 'tempt') { value.items = this.items(value.items); if (!value.items.length) continue; if (!air) value.can_tempt_vertically = false; }
                this.goal(name, value);
            }
            const first = (name, value) => { if (!this.has(name)) this.goal(name, value); };
            if (!swim && p.move !== 'amphibious') first('float', { priority: 0 });
            if (swim) {
                first('random_swim', { priority: 6, speed_multiplier: 1, xz_dist: 16, y_dist: 4, interval: 0 });
                first('swim_idle', { priority: 7, idle_time: 5, success_rate: 0.1 });
                first('swim_wander', { priority: 8, interval: 0.0166, look_ahead: 5, speed_multiplier: 0.014, wander_time: 5 });
            } else if (p.move === 'amphibious') {
                first('random_stroll', { priority: 7, speed_multiplier: 0.8, interval: 100 });
                first('random_swim', { priority: 7, speed_multiplier: 1, xz_dist: 14, y_dist: 8, interval: 60 });
                first('swim_idle', { priority: 8, idle_time: 5, success_rate: 0.1 });
                this.phases();
            } else if (p.move === 'hover') first('random_hover', { priority: 6, xz_dist: 10, y_dist: 6, y_offset: -1, interval: 1, hover_height: [1, 5] });
            else {
                if (p.move === 'fly') first('random_fly', { priority: 6, xz_dist: 16, y_dist: 6, y_offset: 0, speed_multiplier: 1, can_land_on_trees: true, avoid_damage_blocks: true });
                first('random_stroll', { priority: 7, speed_multiplier: p.move === 'fly' ? 0.8 : 1 });
            }
            first('look_at_player', { priority: 9, look_distance: 8, probability: 0.02 });
            first('random_look_around', { priority: 10 });
            if (!fights) first('panic', { priority: 1, speed_multiplier: 1.4 });
            if (p.breed.items.length && !this.has('tempt') && p.temper !== 'hostile' && b.guessed) this.goal('tempt', { priority: 4, speed_multiplier: 1.1, within_radius: 10, items: p.breed.items });
            if (p.sleeps) {
                this.goal('nap', { priority: 8, cooldown_min: 4, cooldown_max: 14, mob_detect_dist: 6, mob_detect_height: 6, can_nap_filters: { all_of: [self('in_water', false, '=='), self('on_ground', true, '=='), self('is_daytime', !!p.nocturnal, '==')] }, wake_mob_exceptions: { any_of: [family(this.id), { test: 'is_sneaking', subject: 'other', value: true }] } });
            }
            if (p.wildSits && !fights && p.move !== 'swim') { this.set('sittable', {}); this.goal('random_sitting', { priority: 7, start_chance: 0.02, stop_chance: 0.2, cooldown_time: 20, min_sit_time: 10 }); }
            if (b.avoid.length) {
                const list = b.avoid.map(q => ({ filters: anyFamily(q.families.filter(f => f !== this.id)), max_dist: q.distance, walk_speed_multiplier: q.walk, sprint_speed_multiplier: q.sprint })).filter(q => q.filters.value || (q.filters.any_of && q.filters.any_of.length));
                if (list.length) this.goal('avoid_mob_type', { priority: Math.min(...b.avoid.map(q => q.priority)), entity_types: list }, p.tame.on ? 'wild' : null);
            }
        }

        /** Without a push from outside, amphibious mobs stay where they are for good: they alternate between water and land. */
        phases() {
            const { ns } = this, timer = to => ({ looping: false, randomInterval: true, time: [45, 110], time_down_event: { event: `${ns}:go_${to}`, target: 'self' } });
            for (const k of ['move_to_water', 'move_to_land']) delete this.c['minecraft:behavior.' + k];
            this.goal('move_to_water', { priority: 5, search_range: 24, search_height: 8, search_count: 1, goal_radius: 0.5 }, 'in_water'); this.set('timer', timer('land'), 'in_water');
            this.goal('move_to_land', { priority: 5, search_range: 24, search_height: 8, search_count: 1, goal_radius: 0.5 }, 'on_land'); this.set('timer', timer('water'), 'on_land');
            const swap = (from, to) => ({ sequence: [{ remove: { component_groups: [`${ns}:${from}`] } }, { add: { component_groups: [`${ns}:${to}`] } }] });
            this.events[`${ns}:go_land`] = swap('in_water', 'on_land');
            this.events[`${ns}:go_water`] = swap('on_land', 'in_water');
            this.phased = true;
        }

        // -------------------------------------------------------------- fighting
        fighting() {
            const { plan: p } = this, b = p.brain;
            if (p.attack === 'none') return;
            // young animals run instead of fighting, so a mob with babies keeps its attacks in the adult group
            const grown = p.hasBaby && p.breed.on ? 'adult' : null;
            const own = name => b.goals.find(g => g.name === name), at = (name, d) => { const g = own(name); return g ? g.value : d; };
            const air = p.move === 'fly' || p.move === 'hover';
            if (p.attack === 'ranged') {
                const id = this.ctx.projectile ? this.ctx.projectile(p.projectile) : p.projectile;
                this.set('shooter', { def: id || 'minecraft:arrow' });
                this.goal('ranged_attack', { priority: at('ranged_attack', { priority: 3 }).priority, speed_multiplier: at('ranged_attack', { speed_multiplier: 1 }).speed_multiplier || 1, attack_interval: { min: p.ranged.min, max: Math.max(p.ranged.max, p.ranged.min) }, attack_range: { min: 0, max: p.ranged.radius } }, grown);
                if (own('melee_box_attack')) this.goal('melee_box_attack', { priority: Math.max(own('melee_box_attack').value.priority, at('ranged_attack', { priority: 3 }).priority + 1), speed_multiplier: own('melee_box_attack').value.speed_multiplier, track_target: true }, grown);
            } else if (p.attack === 'explode') {
                const { ns } = this, on = { event: `${ns}:start_exploding`, target: 'self' }, off = { event: `${ns}:stop_exploding`, target: 'self' };
                this.goal('swell', { priority: at('swell', { priority: 2 }).priority, start_distance: 2.5, stop_distance: 6 });
                this.goal('melee_box_attack', { priority: 4, speed_multiplier: 1.25, track_target: false });
                this.set('target_nearby_sensor', { inside_range: 2.5, outside_range: 6, must_see: true, on_inside_range: on, on_outside_range: off, on_vision_lost_inside_range: off });
                this.set('explode', { fuse_length: 1.5, fuse_lit: true, power: 3, causes_fire: false, destroy_affected_by_griefing: true }, 'exploding');
                this.events[on.event] = { add: { component_groups: [`${ns}:exploding`] } };
                this.events[off.event] = { remove: { component_groups: [`${ns}:exploding`] } };
            } else {
                const m = at('melee_box_attack', { priority: 3, speed_multiplier: 1.25, track_target: true });
                this.goal('melee_box_attack', Object.assign({}, m, p.move === 'swim' ? { speed_multiplier: Math.max(m.speed_multiplier, 1.5) } : {}), grown);
                for (const n of ['leap_at_target', 'move_towards_target']) if (own(n) && !air && p.move !== 'swim') this.goal(n, own(n).value, grown);
                if (own('swoop_attack') && air) this.goal('swoop_attack', own('swoop_attack').value, grown);
            }
            this.goal('hurt_by_target', { priority: at('hurt_by_target', { priority: 1 }).priority }, grown);
            if (own('defend_village_target')) this.goal('defend_village_target', own('defend_village_target').value);

            // every "attack the nearest ..." of the Java mob, in one goal
            const wanted = b.targets.filter(t => !(this.settings.temper && this.settings.temper !== 'auto' && t.families.includes('player')));
            if (p.temper === 'hostile' && !wanted.some(t => t.families.includes('player')) && (this.settings.temper === 'hostile' || !wanted.length)) wanted.unshift({ families: ['player'], priority: 2, see: true });
            const types = [];
            let vague = false;
            for (const t of wanted) {
                // "any living thing" with a condition that could not be read would make it attack everything around it
                let list = t.families.filter(f => f !== this.id);
                if (list.includes('mob')) { vague = true; list = list.filter(f => f !== 'mob' && (f !== 'player' || p.temper === 'hostile')); }
                if (p.temper === 'neutral') list = list.filter(f => f !== 'player' || this.settings.temper === 'hostile' || t.only === 'wild');
                if (list.length) types.push({ filters: anyFamily([...new Set(list)]), max_dist: Math.min(p.followRange, list.includes('player') ? 48 : 24) });
            }
            if (vague) this.notes.push('hunts something its code only describes in general terms, so those targets were left out');
            for (let i = types.length - 1; i > 0; i--) if (types.findIndex(t => JSON.stringify(t) === JSON.stringify(types[i])) < i) types.splice(i, 1);
            if (types.length) this.goal('nearest_attackable_target', { priority: Math.max(1, Math.min(...wanted.map(t => t.priority))), must_see: true, must_see_forget_duration: 5, reselect_targets: true, within_radius: p.followRange, entity_types: types }, p.tame.on ? 'wild' : grown);
        }

        // -------------------------------------------------------------- taming, riding, growing up
        taming() {
            const { plan: p, ns } = this, b = p.brain;
            const seat = { seat_count: 1, family_types: ['player'], interact_text: 'action.interact.mount', seats: [{ position: [0, round(p.height * 0.7, 2), 0] }] };
            if (p.tame.wanted && !p.tame.on) this.notes.push('can be tamed in the mod, but no item for it was found: pick one under Taming');
            if (p.breed.wanted && !p.breed.on && !p.enemy) this.notes.push('breeds in the mod, but no food for it was found: pick one under Breeding');
            if (p.ride) {
                const g = p.tame.on ? 'tame' : null;
                this.set('rideable', seat, g);
                this.set('input_ground_controlled', {}, g);
                this.goal('player_ride_tamed', {}, g);
                if (p.move === 'fly' || p.move === 'hover') this.notes.push('can be ridden, but walks while someone sits on it');
            }
            if (!p.tame.on) return;
            this.set('tameable', { probability: p.tame.probability, tame_items: p.tame.items, tame_event: { event: 'minecraft:on_tame', target: 'self' } }, 'wild');
            this.set('is_tamed', {}, 'tame');
            this.set('persistent', {}, 'tame');
            if (p.sits) { this.set('sittable', {}, 'tame'); const g = b.goals.find(q => q.name === 'stay_while_sitting'); this.goal('stay_while_sitting', { priority: g ? g.value.priority : 1 }, 'tame'); }
            const follow = b.goals.find(q => q.name === 'follow_owner');
            this.goal('follow_owner', follow ? follow.value : { priority: 5, speed_multiplier: 1.1, start_distance: 10, stop_distance: 3 }, 'tame');
            if (p.attack !== 'none') { this.goal('owner_hurt_by_target', { priority: 1 }, 'tame'); this.goal('owner_hurt_target', { priority: 2 }, 'tame'); }
            const heals = [...new Set([...p.breed.items, ...p.tame.items])];
            if (heals.length) this.set('healable', { items: heals.map(item => ({ item, heal_amount: 4 })) }, 'tame');
            this.events['minecraft:on_tame'] = { sequence: [{ remove: { component_groups: [`${ns}:wild`] } }, { add: { component_groups: [`${ns}:tame`] } }] };
        }

        growing() {
            const { plan: p, full } = this, b = p.brain;
            if (!p.hasBaby) return;
            const feed = p.breed.items;
            this.set('is_baby', {}, 'baby');
            this.set('scale', { value: 0.5 }, 'baby');
            this.set('ageable', Object.assign({ duration: 1200 }, feed.length ? { feed_items: feed } : {}, { grow_up: { event: 'minecraft:ageable_grow_up', target: 'self' } }), 'baby');
            const follow = b.goals.find(g => g.name === 'follow_parent');
            if (p.move !== 'swim' || follow) this.goal('follow_parent', follow ? follow.value : { priority: 5, speed_multiplier: 1.1 }, 'baby');
            if (p.attack !== 'none' && p.breed.on) this.goal('panic', { priority: 1, speed_multiplier: 1.4 }, 'baby');
            if (!p.breed.on) return;
            this.set('breedable', { require_tame: false, breed_items: feed, breeds_with: { mate_type: full, baby_type: full, breed_event: { event: 'minecraft:entity_born', target: 'baby' } } }, 'adult');
            const mate = b.goals.find(g => g.name === 'breed');
            this.goal('breed', mate ? mate.value : { priority: 3, speed_multiplier: 1 }, 'adult');
        }

        spawning() {
            const { plan: p, ns } = this, start = [...(p.tame.on ? [`${ns}:wild`] : [])];
            const phase = this.phased ? [{ randomize: ['in_water', 'on_land'].map(g => ({ weight: 1, add: { component_groups: [`${ns}:${g}`] } })) }] : [];
            const age = p.hasBaby ? [{ randomize: [{ weight: 95, add: { component_groups: [`${ns}:adult`] } }, { weight: 5, add: { component_groups: [`${ns}:baby`] } }] }] : [];
            const begin = start.length ? [{ add: { component_groups: start } }] : [];
            this.events['minecraft:entity_spawned'] = { sequence: [...begin, ...phase, ...age] };
            if (p.hasBaby) {
                this.events['minecraft:entity_born'] = { sequence: [{ add: { component_groups: [...start, `${ns}:baby`] } }, ...phase] };
                this.events['minecraft:ageable_grow_up'] = { sequence: [{ remove: { component_groups: [`${ns}:baby`] } }, { add: { component_groups: [`${ns}:adult`] } }] };
            }
        }

        /** One group per skin; a newly spawned one picks a skin, a baby gets its parent's from the game. */
        variants() {
            const n = this.rig ? (this.rig.variants || []).length : 0;
            if (n < 2) return;
            const { ns } = this, off = new Set(this.settings.hiddenVariants || []), names = [];
            for (let i = 0; i < n; i++) { this.set('variant', { value: i }, 'variant_' + i); if (!off.has(i)) names.push(`${ns}:variant_${i}`); }
            const list = (names.length ? names : [`${ns}:variant_0`]).map(g => ({ weight: 1, add: { component_groups: [g] } }));
            const e = this.events['minecraft:entity_spawned'] = this.events['minecraft:entity_spawned'] || { sequence: [] };
            e.sequence.push(list.length > 1 ? { randomize: list } : { add: list[0].add });
        }

        // -------------------------------------------------------------- everything that isn't a mob
        projectile() {
            const { plan: p, rec } = this, q = rec.projectile || {}, base = String(rec.base || '');
            const arrow = /Arrow|Trident/.test(base), straight = /Fireball|Hurting|WitherSkull|ShulkerBullet/.test(base);
            const damage = clamp(round(pick(number(this.settings.damage), q.damage, arrow ? 4 : 2), 1), 0, 1000);
            const hit = { impact_damage: { damage, knockback: true, destroy_on_hit: true } };
            if (q.effect) hit.mob_effect = { effect: q.effect, durationeasy: q.seconds * 20, durationnormal: q.seconds * 20, durationhard: q.seconds * 20, amplifier: 0 };
            if (q.fire) hit.impact_damage.catch_fire = true;
            if (q.explodes) hit.definition_event = { affect_projectile: true, event_trigger: { event: `${this.ns}:explode`, target: 'self' } };
            else if (arrow) hit.stick_in_ground = { shake_time: 0.35 };
            else hit.remove_on_hit = {};
            this.set('type_family', { family: [this.id, this.ns, 'inanimate'] });
            this.set('collision_box', { width: clamp(p.width, 0.1, 2), height: clamp(p.height, 0.1, 2) });
            this.set('projectile', { anchor: 'eye_height', offset: [0, -0.1, 0], power: arrow ? 1.6 : 1.3, gravity: straight ? 0 : arrow ? 0.05 : 0.03, inertia: straight ? 1 : 0.99, liquid_inertia: straight ? 1 : 0.6, uncertainty_base: arrow ? 4 : 1, angle_offset: 0, on_hit: hit });
            this.set('physics', straight ? { has_gravity: false } : {});
            this.set('pushable', { is_pushable: false, is_pushable_by_piston: true });
            this.set('conditional_bandwidth_optimization', { default_values: { max_optimized_distance: 80, max_dropped_ticks: 7, use_motion_prediction_hints: true } });
            if (q.explodes) {
                this.set('explode', { fuse_length: 0, fuse_lit: true, power: clamp(q.explodes, 0.5, 6), causes_fire: !!q.fire, destroy_affected_by_griefing: true }, 'exploding');
                this.events[`${this.ns}:explode`] = { add: { component_groups: [`${this.ns}:exploding`] } };
            }
        }

        vehicle() {
            const { plan: p, rec } = this, boat = !/Minecart/.test(String(rec.base || ''));
            this.set('type_family', { family: [this.id, this.ns, 'inanimate', boat ? 'boat' : 'minecart'] });
            this.set('collision_box', { width: Math.min(p.width, 6), height: Math.min(p.height, 6) });
            this.set('health', { value: 6, max: 6 });
            this.set('physics', {});
            this.set('pushable', { is_pushable: true, is_pushable_by_piston: true });
            this.set('is_stackable', {});
            this.set('persistent', {});
            this.set('rideable', { seat_count: 1, family_types: ['player'], interact_text: 'action.interact.ride.boat', seats: [{ position: [0, round(p.height * 0.3, 2), 0] }] });
            this.set('movement', { value: 0.35 });
            this.set('underwater_movement', { value: 0.3 });
            this.set('movement.basic', {});
            this.set('jump.static', {});
            this.set('navigation.walk', { can_path_over_water: true });
            this.set('input_ground_controlled', {});
            if (boat) this.set('buoyant', { base_buoyancy: 1, apply_gravity: true, liquid_blocks: ['minecraft:water', 'minecraft:flowing_water'] });
            this.set('damage_sensor', { triggers: [{ cause: 'fall', deals_damage: 'no' }, { cause: 'drowning', deals_damage: 'no' }] });
            this.notes.push('drives like a simple ' + (boat ? 'boat' : 'cart') + ': the mod\'s own steering code has no Bedrock counterpart');
        }

        /** Body parts, effects and other helpers of the mod's code: they show, but do nothing by themselves. */
        thing() {
            const { plan: p } = this;
            this.set('type_family', { family: [this.id, this.ns, 'inanimate'] });
            this.set('collision_box', { width: Math.min(p.width, 8), height: Math.min(p.height, 8) });
            this.set('health', { value: Math.max(p.health, 1), max: Math.max(p.health, 1) });
            this.set('physics', { has_gravity: false });
            this.set('pushable', { is_pushable: false, is_pushable_by_piston: false });
            this.set('knockback_resistance', { value: 1 });
            this.set('conditional_bandwidth_optimization', {});
            this.set('damage_sensor', { triggers: [{ cause: 'fall', deals_damage: 'no' }] });
        }
    }

    // ------------------------------------------------------------------ natural spawning
    const POOLS = { CREATURE: 'animal', MONSTER: 'monster', WATER_CREATURE: 'water_animal', WATER_AMBIENT: 'water_animal', UNDERGROUND_WATER_CREATURE: 'water_animal', AXOLOTLS: 'water_animal', AMBIENT: 'ambient' };
    const GROUND = 'grass_block podzol dirt coarse_dirt sand red_sand snow snow_layer mud moss_block gravel stone clay mycelium hardened_clay grass_path dirt_with_roots mangrove_roots'.split(' ').map(b => 'minecraft:' + b);
    const NETHER_GROUND = 'netherrack soul_sand soul_soil crimson_nylium warped_nylium basalt blackstone'.split(' ').map(b => 'minecraft:' + b);

    /** Where, when and how often it appears: the mod's own data, else a guess from the mob's name. */
    function spawnPlan(rec, p, settings = {}) {
        const s = settings.spawn || {}, own = (rec.spawns || []).filter(q => q.weight > 0);
        const category = String(rec.category || '').toUpperCase();
        const found = own.length > 0, natural = found || POOLS[category] !== undefined || !rec.brain;
        let keys = [...new Set(own.flatMap(q => q.biomes || []))], guessed = false, place = null;
        const watery = p.move === 'swim' || (p.move === 'amphibious' && /WATER|AXOLOTL/.test(category));
        if (!keys.length) {
            guessed = true;
            const hit = PLACES.find(([re]) => re.test(rec.id));
            if (hit) { keys = hit[1]; if (hit[2] !== 'water') place = hit[2]; }
            if (watery && !keys.some(k => /ocean|river|swamp/.test(k))) keys = ['ocean', 'river'];
            if (!keys.length) keys = p.enemy ? ['overworld'] : ['plains', 'forest'];
        }
        const dim = Ids.dimension(keys);
        const biggest = own.slice().sort((x, y) => y.weight - x.weight)[0] || {};
        const hostile = p.enemy;
        const placement = pick(s.placement !== 'auto' ? s.placement : undefined, watery || (dim === 'water' && !/fly|hover/.test(p.move)) ? 'water' : undefined, dim === 'cave' ? 'underground' : undefined, /IN_WATER/.test(String(rec.placement || '')) ? 'water' : undefined, place, 'surface');
        return {
            structure: own.map(q => q.place).find(Boolean) || null,
            on: s.on === undefined ? natural && p.kind === 'mob' && !p.boss && !rec.part : !!s.on, guessed: guessed && !(s.biomes && s.biomes.length), natural,
            biomes: s.biomes && s.biomes.length ? words(s.biomes) : keys, placement, light: pick(s.light !== 'auto' ? s.light : undefined, dim !== 'overworld' && dim !== 'cave' ? 'any' : placement === 'water' ? 'any' : hostile ? 'dark' : p.nocturnal || placement === 'underground' ? 'any' : 'day'),
            weight: clamp(Math.round(pick(number(s.weight), biggest.weight && biggest.weight / (biggest.place ? 3 : 1), hostile ? 40 : 8)), 1, 200), min: clamp(Math.round(pick(number(s.min), biggest.min, 1)), 1, 20), max: clamp(Math.round(pick(number(s.max), biggest.max, hostile ? 2 : 3)), 1, 20),
            pool: placement === 'water' && !hostile ? 'water_animal' : hostile ? 'monster' : POOLS[category] === 'ambient' ? 'ambient' : 'animal'
        };
    }

    function condition(g, s, p) {
        const dim = Ids.dimension(g.keys), hostile = s.pool === 'monster', max = Math.max(g.min, g.max), c = {};
        if (s.placement === 'water') { c['minecraft:spawns_underwater'] = {}; c['minecraft:distance_filter'] = { min: 12, max: 48 }; }
        else if (s.placement === 'underground') { c['minecraft:spawns_underground'] = {}; if (dim === 'overworld' || dim === 'cave') c['minecraft:height_filter'] = { min: -60, max: 48 }; }
        else { c['minecraft:spawns_on_surface'] = {}; if (dim === 'nether') c['minecraft:spawns_underground'] = {}; }
        if (s.placement === 'surface' && !hostile && dim !== 'water') c['minecraft:spawns_on_block_filter'] = dim === 'nether' ? NETHER_GROUND : dim === 'end' ? ['minecraft:end_stone'] : GROUND;
        if (s.light === 'dark') c['minecraft:brightness_filter'] = { min: 0, max: 7, adjust_for_weather: true };
        if (s.light === 'day') c['minecraft:brightness_filter'] = { min: 7, max: 15, adjust_for_weather: false };
        if (hostile) c['minecraft:difficulty_filter'] = { min: 'easy', max: 'hard' };
        // a Java animal weight of 8-12 is common; Bedrock animals use the same scale, monsters go up to 100
        c['minecraft:weight'] = { default: g.weight };
        c['minecraft:herd'] = Object.assign({ min_size: Math.min(g.min, max), max_size: max }, p.breed.on && max >= 3 ? { event: 'minecraft:entity_born', event_skip_count: max - 1 } : {});
        c['minecraft:density_limit'] = s.placement === 'underground' ? { underground: Math.max(4, max * 2) } : { surface: Math.max(4, max * 2) };
        c['minecraft:biome_filter'] = Ids.biomeFilter(g.keys);
        return c;
    }

    function spawnRule({ ns, id, rec, plan: p, settings }) {
        const s = spawnPlan(rec, p, settings || {}), own = (settings && settings.spawn) || {};
        if (!s.on || p.kind !== 'mob') return null;
        const keys = Ids.biomes(s.biomes);
        if (!keys.length) return null;
        // a mob may have one weight in one biome and another weight elsewhere
        const many = !(own.biomes && own.biomes.length) && !number(own.weight) && !number(own.min) && !number(own.max) ? (rec.spawns || []).filter(q => q.weight > 0 && q.biomes && q.biomes.length) : [];
        const groups = many.length > 1 && many.length <= 12 ? many.map(q => ({ keys: Ids.biomes(q.biomes), weight: clamp(Math.round(q.weight), 1, 200), min: clamp(q.min || 1, 1, 20), max: clamp(q.max || 1, 1, 20) })) : [{ keys, weight: s.weight, min: s.min, max: s.max }];
        const conditions = groups.map(g => condition(g, s, p));
        return {
            rule: { format_version: '1.8.0', 'minecraft:spawn_rules': { description: { identifier: `${ns}:${id}`, population_control: s.pool }, conditions } },
            summary: s
        };
    }

    return {
        FORMAT, MONSTERS, plan, spawnPlan, spawnRule, guessBrain,
        build: options => new Mob(options).build()
    };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { BedrockMob };
else if (typeof self !== 'undefined') self.BedrockMob = BedrockMob;
