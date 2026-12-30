/**
 * Turns what a mob's Java code does (AI goals, targets, taming, food, bites, navigation) into a plain "brain" object that
 * js/bedrock-mob.js writes as Bedrock components.
 *
 *   { move: 'ground|fly|hover|swim|amphibious', temper: 'passive|neutral|hostile',
 *     goals:   [{ name, value, from, only }]                    name without "minecraft:behavior."; only = baby | tame | wild
 *     targets: [{ families, not, priority, see, reach, from, only }],  avoid: [{ families, distance, walk, sprint, priority }],
 *     foods, tame: { items, probability } | null, sits, sleeps, climbs, swimsUp, breathes: 'air|water|both', rideable,
 *     ranged: { projectile, min, max, radius } | null, bite: { effect, seconds } | null, unknown: [class names] }
 */

/* global JavaVM, JObj, Sel, JavaClass */
(function (global) {
    'use strict';
    const D = (typeof module !== 'undefined' && module.exports)
        ? Object.assign({}, require('./java-vm.js'), { JavaClass: require('./java-class.js').JavaClass })
        : { JavaVM, JObj, Sel, JavaClass };

    // ------------------------------------------------------------------ who is who
    /** Vanilla entity id -> the family the game gives it, where the two differ. */
    const FAMILY = {
        iron_golem: 'irongolem', snow_golem: 'snowgolem', polar_bear: 'polarbear', mooshroom: 'mushroomcow', magma_cube: 'magmacube', cave_spider: 'cavespider',
        elder_guardian: 'guardian_elder', evoker: 'evocation_illager', illusioner: 'illager', skeleton_horse: 'skeletonhorse', zombie_horse: 'zombiehorse',
        tropical_fish: 'tropicalfish', zombified_piglin: 'zombie_pigman', zombie_pigman: 'zombie_pigman', wither_skeleton: 'wither', ender_dragon: 'dragon', zombie_villager: 'zombie'
    };
    /** Java classes that stand for many mobs. */
    const GROUPS = {
        Player: ['player'], ServerPlayer: ['player'], LivingEntity: ['mob', 'player'], Entity: ['mob', 'player'], Mob: ['mob'], PathfinderMob: ['mob'], Creature: ['mob'], Monster: ['monster'], Enemy: ['monster'], IMob: ['monster'],
        Animal: ['cow', 'sheep', 'pig', 'chicken', 'rabbit', 'horse', 'goat'], AgeableMob: ['cow', 'sheep', 'pig', 'chicken', 'rabbit', 'villager'], TamableAnimal: ['wolf', 'cat', 'parrot'], Tameable: ['wolf', 'cat', 'parrot'],
        WaterAnimal: ['aquatic', 'fish'], WaterMob: ['aquatic', 'fish'], AbstractFish: ['fish'], AbstractSchoolingFish: ['fish'], AbstractGroupFish: ['fish'], AbstractVillager: ['villager', 'wandering_trader'],
        AbstractIllager: ['illager'], Raider: ['illager', 'ravager', 'witch'], AbstractRaider: ['illager', 'ravager', 'witch'], AbstractSkeleton: ['skeleton'], AbstractPiglin: ['piglin'], AbstractHorse: ['horse', 'donkey', 'mule'], AbstractGolem: ['irongolem', 'snowgolem'], Golem: ['irongolem', 'snowgolem'],
        FlyingMob: ['ghast', 'phantom'], AmbientCreature: ['bat']
    };
    const PREY = ['chicken', 'rabbit', 'sheep', 'pig'];

    const snake = s => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase();

    // ------------------------------------------------------------------ goals
    const r2 = v => Math.round(v * 100) / 100;
    /** name -> f(g): g = { p priority, num(i, default), speed(i, default), who(i), items(i), flag(i, default) } */
    const MAKE = {
        float: g => ({ priority: g.p }),
        panic: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1.25) }),
        random_stroll: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1), interval: g.count(2, 120) }),
        random_swim: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1), xz_dist: 16, y_dist: 6, interval: Math.min(g.count(2, 40), 60) }),
        random_fly: g => ({ priority: g.p, xz_dist: 15, y_dist: 4, y_offset: 0, speed_multiplier: g.speed(1, 1), can_land_on_trees: true, avoid_damage_blocks: true }),
        random_hover: g => ({ priority: g.p, xz_dist: 8, y_dist: 8, y_offset: -1, interval: 1, hover_height: [1, 4] }),
        random_look_around: g => ({ priority: g.p }),
        look_at_player: g => ({ priority: g.p, look_distance: g.num(2, 8), probability: g.num(3, 0.02) }),
        look_at_entity: g => ({ priority: g.p, look_distance: g.num(2, 8), probability: g.num(3, 0.02), filters: g.filter(g.who(1)) }),
        melee_box_attack: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1.2), track_target: true }),
        ranged_attack: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1) }),
        leap_at_target: g => ({ priority: g.p, yd: g.num(1, 0.4), must_be_on_ground: true }),
        breed: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1) }),
        follow_parent: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1.1) }),
        tempt: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1.1), within_radius: 10, can_tempt_vertically: true, can_get_scared: g.flag(3, false), items: g.items(2) }),
        follow_owner: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1), start_distance: Math.max(g.num(2, 10), 3), stop_distance: Math.max(Math.min(g.num(3, 2), g.num(2, 10) - 1), 1) }),
        stay_while_sitting: g => ({ priority: g.p }),
        hurt_by_target: g => ({ priority: g.p }),
        owner_hurt_by_target: g => ({ priority: g.p }),
        owner_hurt_target: g => ({ priority: g.p }),
        defend_village_target: g => ({ priority: g.p, must_reach: true, attack_chance: 0.05, entity_types: { filters: { test: 'is_family', subject: 'other', value: 'player' } } }),
        move_to_water: g => ({ priority: g.p, search_range: 15, search_height: 5, search_count: 1, goal_radius: 0.1 }),
        move_to_land: g => ({ priority: g.p, search_range: 16, search_height: 5, goal_radius: 0.5 }),
        swim_up_for_breath: g => ({ priority: g.p }),
        open_door: g => ({ priority: g.p, close_door_after: g.flag(1, true) }),
        restrict_open_door: g => ({ priority: g.p }),
        flee_sun: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1) }),
        find_cover: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1), cooldown_time: 0 }),
        follow_mob: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1), search_range: 20, stop_distance: 3 }),
        pickup_items: g => ({ priority: g.p, max_dist: 10, goal_radius: 2, speed_multiplier: 1, pickup_based_on_chance: false, can_pickup_any_item: false, pickup_same_items_as_in_hand: false }),
        eat_block: g => ({ priority: g.p, success_chance: 'query.is_baby ? 0.02 : 0.002', time_until_eat: 1.8, eat_and_replace_block_pairs: [{ eat_block: 'grass', replace_block: 'dirt' }, { eat_block: 'tallgrass', replace_block: 'air' }] }),
        swell: g => ({ priority: g.p, start_distance: 2.5, stop_distance: 6 }),
        move_towards_target: g => ({ priority: g.p, within_radius: g.num(2, 32) }),
        move_through_village: g => ({ priority: g.p, speed_multiplier: g.speed(1, 0.6), only_at_night: true }),
        move_towards_home_restriction: g => ({ priority: g.p, speed_multiplier: g.speed(1, 1) }),
        nap: g => ({ priority: g.p, cooldown_min: 4, cooldown_max: 14, mob_detect_dist: 6, mob_detect_height: 6, can_nap_filters: { all_of: [{ test: 'in_water', subject: 'self', operator: '==', value: false }, { test: 'on_ground', subject: 'self', operator: '==', value: true }] }, wake_mob_exceptions: { any_of: [] } }),
        random_breach: g => ({ priority: g.p, interval: 50, xz_dist: 6, cooldown_time: 2 }),
        circle_around_anchor: g => ({ priority: g.p, radius_change: 1, radius_adjustment_chance: 0.004, height_adjustment_chance: 0.00286, goal_radius: 1, angle_change: 15, radius_range: [5, 15], height_offset_range: [-4, 5], height_above_target_range: [12, 20] }),
        swoop_attack: g => ({ priority: g.p, damage_reach: 0.2, speed_multiplier: 1, delay_range: [10, 20] })
    };

    /** Official goal class (both naming sets) -> what to make. "" = nothing to do on Bedrock. */
    const BASE = {
        FloatGoal: 'float', SwimGoal: 'float', PanicGoal: 'panic', EscapeDangerGoal: 'panic',
        RandomStrollGoal: 'wander', WaterAvoidingRandomStrollGoal: 'wander', WaterAvoidingRandomWalkingGoal: 'wander', RandomWalkingGoal: 'wander', MoveBackToVillageGoal: 'wander',
        WaterAvoidingRandomFlyingGoal: 'random_fly', RandomSwimmingGoal: 'random_swim', DolphinJumpGoal: 'random_breach', JumpGoal: '',
        LookAtPlayerGoal: 'look', LookAtGoal: 'look', InteractGoal: 'look', LookAtWithoutMovingGoal: 'look', RandomLookAroundGoal: 'random_look_around', LookRandomlyGoal: 'random_look_around',
        MeleeAttackGoal: 'melee_box_attack', ZombieAttackGoal: 'melee_box_attack', OcelotAttackGoal: 'melee_box_attack', RangedAttackGoal: 'ranged', RangedBowAttackGoal: 'ranged', RangedCrossbowAttackGoal: 'ranged', LeapAtTargetGoal: 'leap_at_target', MoveTowardsTargetGoal: 'move_towards_target', SwellGoal: 'swell', CreeperSwellGoal: 'swell',
        BreedGoal: 'breed', FollowParentGoal: 'follow_parent', TemptGoal: 'tempt', FollowOwnerGoal: 'follow_owner', SitWhenOrderedToGoal: 'stay_while_sitting', SitGoal: 'stay_while_sitting', FollowMobGoal: 'follow_mob', FollowFlockLeaderGoal: 'random_swim', FollowSchoolLeaderGoal: 'random_swim', FollowBoatGoal: '',
        AvoidEntityGoal: 'avoid', HurtByTargetGoal: 'hurt_by_target', NearestAttackableTargetGoal: 'target', NonTameRandomTargetGoal: 'target', NonTamedTargetGoal: 'target', NearestAttackableWitchTargetGoal: 'target', NearestHealableRaiderTargetGoal: '', ToggleableNearestAttackableTargetGoal: 'target',
        OwnerHurtByTargetGoal: 'owner_hurt_by_target', OwnerHurtTargetGoal: 'owner_hurt_target', DefendVillageTargetGoal: 'defend_village_target', ResetUniversalAngerTargetGoal: '', ResetAngerGoal: '',
        BreathAirGoal: 'swim_up_for_breath', BreatheAirGoal: 'swim_up_for_breath', TryFindWaterGoal: 'move_to_water', FindWaterGoal: 'move_to_water',
        OpenDoorGoal: 'open_door', DoorInteractGoal: 'open_door', BreakDoorGoal: 'break_door', RestrictSunGoal: '', FleeSunGoal: 'flee_sun', MoveThroughVillageGoal: 'move_through_village', MoveTowardsRestrictionGoal: 'move_towards_home_restriction', StrollThroughVillageGoal: '',
        EatBlockGoal: 'eat_block', EatGrassGoal: 'eat_block', UseItemGoal: '', OfferFlowerGoal: '', TradeWithPlayerGoal: '', RunAroundLikeCrazyGoal: '', LlamaFollowCaravanGoal: '', LandOnOwnersShoulderGoal: '', CatLieOnBedGoal: '', CatSitOnBlockGoal: '', RemoveBlockGoal: '', ClimbOnTopOfPowderSnowGoal: ''
    };

    /** The mod's own goal classes, by name. First match wins. */
    const NAMES = [
        [/hurtby|revenge|retaliat|protect|defend/i, 'hurt_by_target', true], [/targetitem|finditem|movetoitem|pickup|collectitem|gatheritem/i, 'pickup_items'],
        [/(nearest|attack|hunt|prey|find|select|weak|angry|threat|dontthread).*target|target.*(nearest|prey|entity|player)|hunt(mob|er|ing|goal)/i, 'hunt', true],
        [/avoid|runaway|flee(?!sun|adult)|scared/i, 'flee'], [/panic|escape|startle/i, 'panic'],
        [/swimwithplayer|followboat|caravan|steal|raid|ride(parent|mount)|birth|egg|nest|hive|beg|jostle|warn|threat|stare|chargelooker|shake|dance/i, ''],
        [/breach|leapfromwater|orcaaijump|jumpoutof/i, 'random_breach'], [/breath|surface/i, 'swim_up_for_breath'],
        [/leavewater|(goto|find|seek|move|return)to?(the)?(land|shore)/i, 'move_to_land'], [/(find|goto|seek|return(to)?|moveto|enter)(the)?water/i, 'move_to_water'],
        [/swoop|dive(bomb|attack)/i, 'swoop_attack'], [/circl(e|ing)/i, 'circle'],
        [/followowner/i, 'follow_owner'], [/followparent|followmother|followadult/i, 'follow_parent'], [/follow(group|herd|pack|leader|flock|school|mob|friend)|herd(?!panic)|flock/i, 'follow_mob'],
        [/breed|mate/i, 'breed'], [/tempt|lure/i, 'tempt'], [/sit(goal|$|when|ting)/i, 'stay_while_sitting'],
        [/shoot|ranged|spit|throw|bow|projectile/i, 'ranged'], [/leap|pounce/i, 'leap_at_target'], [/melee|attack|bite|charge|stomp|swipe|slam|chase/i, 'melee_box_attack'],
        [/sleep|nap|rest(goal|$)|roost/i, 'nap'], [/graze|eat(grass|block|leaves|plant)|forage|browse/i, 'eat_block'],
        [/swim(?!.*land)|schoolgoal|bottomfeeder/i, 'random_swim'], [/smartswim/i, 'float'], [/fly|hover|glide|soar|float(ing)?around/i, 'fly'],
        [/wander|stroll|walk|roam|explore|patrol|amphibioustransition/i, 'wander'], [/look(at|random)/i, 'look'], [/swell|explode|ignite|detonate/i, 'swell']
    ];

    class JavaGoals {
        /** @param {JavaMod} mod  @param {object} data  { itemTags: Map, entityTags: Map (id -> values) } */
        constructor(mod, data = {}) {
            this.mod = mod;
            this.vm = mod.vm;
            this.S = mod.S;
            this.itemTags = data.itemTags || new Map();
            this.entityTags = data.entityTags || new Map();
            this.classes = null;
            this.install();
        }

        /** Hooks for the calls that say "this tames it", "this poisons", "you can ride it". */
        install() {
            const { mc, vm } = this, N = vm.natives, K = N.kind, C = N.cls, INIT = N.init, note = (name, args, x) => { if (mc.said) mc.said.push({ name, args, path: x.path }); };
            const PASS = D.JavaVM.PASS;
            for (const n of ['tame', 'setTamedBy', 'tameEntity']) K.entity[n] = (v, s, a, x) => note('tame', a, x);
            K.entity.heal = (v, s, a, x) => note('heal', a, x);
            for (const n of ['setOrderedToSit', 'setInSittingPose', 'setSitting', 'func_233687_w_', 'func_233686_v_']) if (!K.entity[n]) K.entity[n] = (v, s, a, x) => note('sit', a, x);
            for (const n of ['hurt', 'hurtServer', 'setSecondsOnFire', 'igniteForSeconds', 'setRemainingFireTicks']) {
                const f = (v, o, a, x) => { note(/^hurt/.test(n) ? 'hurt' : 'fire', a, x); return 1; };
                K.entity[n] = f;
                for (const c of ['Entity', 'LivingEntity', 'Player', 'PlayerEntity']) (C[c] = C[c] || {})[n] = f;
            }
            for (const c of ['Level', 'ServerLevel', 'World', 'LevelAccessor']) (C[c] = C[c] || {}).explode = (v, o, a, x) => { note('explode', a, x); return PASS; };
            for (const n of ['Player', 'ServerPlayer', 'PlayerEntity', 'LivingEntity']) {
                const g = C[n] = C[n] || {};
                g.startRiding = (v, s, a, x) => { note('ride', a, x); return 1; };
                g.getItemInHand = () => (mc.held || PASS);
                g.addEffect = (v, s, a, x) => { note('effect', a, x); return 1; };
            }
            const effect = (v, self, a) => { self.kind = 'effect'; self.effect = a[0]; self.ticks = a[1]; self.level = a[2]; };
            INIT.MobEffectInstance = effect;
            INIT.EffectInstance = effect;
        }

        get mc() { return this.mod.mc; }

        // -------------------------------------------------------------- ids and families
        idOf(o) {
            for (const x of this.mc.options(o)) {
                const r = this.mc.resolve(x);
                if (!(r instanceof D.JObj)) continue;
                if (r.kind === 'tag') return '#' + r.tag;
                if (r.kind === 'itemstack') return this.idOf(r.item);
                if (r.kind === 'ext' && /^(Items|Blocks)$/.test(this.vm.names.cls(r.owner || ''))) { const n = this.vm.names.field(r.name); return /^[A-Z0-9_]+$/.test(n) ? 'minecraft:' + n.toLowerCase() : null; }
                const reg = this.mc.registered.find(q => (q.value === r || (q.holder && this.mc.resolve(q.holder) === r)) && /^(item|block)$/.test(q.registry));
                if (reg) return (reg.ns || this.mod.info.modid) + ':' + reg.path;
                const t = this.mc.idText(r);
                if (t && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(t)) return t;
            }
            return null;
        }

        /** Item ids behind an ingredient, tag or list; tags are opened with the mod's own data files. */
        itemsOf(list) {
            const out = new Set(), open = (id, depth) => {
                if (!id) return;
                if (id[0] !== '#') { out.add(id); return; }
                const values = this.itemTags.get(id.slice(1));
                if (values && depth < 6) for (const v of values) open(typeof v === 'string' ? v : v && v.id, depth + 1); else out.add(id);
            };
            for (const x of list) open(typeof x === 'string' ? x : this.idOf(x), 0);
            return [...out];
        }

        /** Mod entity class -> registered ids (also for base classes shared by several mobs). */
        modIds(cls) {
            if (!this.classes) {
                this.classes = new Map();
                for (const e of this.mod.entries('entity_type')) {
                    const c = e.object && this.mod.entityClass(e.object);
                    if (c) for (const k of this.mod.program.chain(c)) { const l = this.classes.get(k.name) || []; l.push(e.path); this.classes.set(k.name, l); }
                }
            }
            return this.classes.get(cls) || [];
        }

        familiesOfId(id) {
            const p = String(id).split(':').pop();
            return FAMILY[p] || p;
        }

        familiesOfTag(tag, depth = 0) {
            const out = [];
            for (const v of this.entityTags.get(tag) || []) {
                const id = typeof v === 'string' ? v : v && v.id;
                if (!id) continue;
                if (id[0] === '#') { if (depth < 5) out.push(...this.familiesOfTag(id.slice(1), depth + 1)); } else out.push(this.familiesOfId(id));
            }
            return out;
        }

        /** Families for a class argument, narrowed by an entity tag inside the predicate when there is one. */
        familiesOf(arg, predicate) {
            const tag = this.tagIn(predicate, 0);
            if (tag) { const l = this.familiesOfTag(tag); if (l.length) return [...new Set(l)]; }
            const out = [];
            for (const o of this.mc.options(arg)) {
                const name = o instanceof D.JObj && (o.kind === 'class' ? o.name : o.cls);
                if (!name) continue;
                const mine = this.modIds(name);
                if (mine.length) { out.push(...mine); continue; }
                const simple = this.vm.names.cls(this.mod.program.externalSuper(name)).split('$').pop().replace(/Entity$/, '');
                if (GROUPS[simple] || GROUPS[simple + 'Entity']) out.push(...(GROUPS[simple] || GROUPS[simple + 'Entity']));
                else if (/^[A-Z]\w+$/.test(simple)) out.push(this.familiesOfId(snake(simple)));
            }
            return [...new Set(out)];
        }

        tagIn(o, depth) {
            if (!(o instanceof D.JObj) || depth > 3) return null;
            if (o.kind === 'tag') return o.tag;
            for (const x of [...(o.captured || []), ...(depth < 2 ? Object.values(o.f || {}) : [])]) { const t = this.tagIn(x, depth + 1); if (t) return t; }
            return null;
        }

        // -------------------------------------------------------------- one goal
        reader(g, own) {
            const { vm, S } = this, args = g.args || [], fields = g.goal && g.goal.f ? g.goal.f : {};
            const number = v => (typeof v === 'number' ? v : vm.isNum(v) ? S.evaluate(v, () => 0) : undefined);
            const field = (re, lo, hi) => { for (const [k, v] of Object.entries(fields)) { const n = number(v); if (re.test(k) && n !== undefined && n >= lo && n <= hi) return n; } return undefined; };
            const at = i => number(args[i]);
            const self = {
                p: Math.max(0, g.priority | 0),
                num: (i, d) => { const n = at(i); return n !== undefined && isFinite(n) && n > 0 ? r2(n) : d; },
                count: (i, d) => { const n = at(i); return n !== undefined && Number.isInteger(n) && n > 1 ? n : d; },
                speed: (i, d) => { const n = at(i); if (n !== undefined && n > 0.05 && n <= 6) { self.paced = true; return r2(n); } const f = field(/speed/i, 0.05, 6); if (f !== undefined) self.paced = true; return f !== undefined ? r2(f) : d; },
                flag: (i, d) => { const n = at(i); return n === undefined ? d : !!n; },
                who: i => this.familiesOf(args[i], args.slice(i + 1).find(a => a instanceof D.JObj && a.kind === 'fn')),
                items: i => { const a = args[i]; const l = a instanceof D.JObj ? (a.items || [a]) : Object.values(fields).filter(v => v instanceof D.JObj && v.kind === 'ingredient').flatMap(v => v.items); return this.itemsOf(l); },
                filter: families => JavaGoals.filter(families),
                own
            };
            return self;
        }

        static filter(families, extra = []) {
            const any = families.map(value => ({ test: 'is_family', subject: 'other', value }));
            const f = any.length === 1 && !extra.length ? any[0] : { any_of: any };
            return extra.length ? { all_of: [any.length === 1 ? any[0] : f, ...extra] } : f;
        }

        // -------------------------------------------------------------- the whole mob
        read(info) {
            const { mod, vm, S } = this, names = vm.names;
            const chain = (info.chain || []).map(n => n.split('/').pop());
            const brain = { move: 'ground', temper: 'passive', goals: [], targets: [], avoid: [], foods: this.itemsOf((info.foods || []).map(o => this.idOf(o)).filter(Boolean)), tame: null, sits: false, sleeps: false, climbs: false, swimsUp: false, breathes: 'air', rideable: false, ranged: null, bite: null, unknown: [] };
            let reading = null;
            const has = n => brain.goals.some(q => q.name === n);
            const put = (name, value, from, only) => {
                const old = brain.goals.find(q => q.name === name && q.only === only);
                if (old) { if (value.priority < old.value.priority) Object.assign(old, { value, from, paced: !!(reading && reading.paced) }); return; } // a component can be used once
                brain.goals.push(Object.assign({ name, value, from, paced: !!(reading && reading.paced) }, only ? { only } : {}));
            };

            Object.assign(brain, this.locomotion(info, chain));
            const tameable = /^(TamableAnimal|Tameable|TameableEntity|ShoulderRidingEntity|AbstractHorse|Wolf|Cat|Parrot)$/.test(info.base);

            for (const g of info.goals || []) {
                const own = mod.program.has(g.cls) ? g.cls.split(/[/$]/).pop() : '';
                const named = own && NAMES.find(([re, , target]) => re.test(own) && (!target || g.target));
                let what = BASE[g.base];
                // a mod class with a telling name says more than the plain class it extends
                const roams = /^(RandomStrollGoal|RandomSwimmingGoal|WaterAvoidingRandomWalkingGoal|WaterAvoidingRandomStrollGoal|MoveToBlockGoal)$/.test(g.base);
                if (named && (what === undefined || g.base === 'JumpGoal' || (roams && /^(random_swim|random_breach|move_to_land|move_to_water|swim_up_for_breath|fly|circle|follow_mob|eat_block|)$/.test(named[1])))) what = named[1];
                if (what === undefined || (own && what === undefined)) { if (own) brain.unknown.push(own); continue; }
                if (!what) { if (own && named && !named[1]) brain.unknown.push(own); continue; }
                const r = reading = this.reader(g, own), from = own || g.base;
                const water = brain.move === 'swim', air = brain.move === 'fly' || brain.move === 'hover';
                if (what === 'wander') { const n = water ? 'random_swim' : 'random_stroll'; put(n, MAKE[n](r), from); continue; }
                if (what === 'fly') { const n = brain.move === 'hover' ? 'random_hover' : 'random_fly'; put(n, MAKE[n](r), from); continue; }
                if (what === 'circle') { if (air) put('random_fly', MAKE.random_fly(r), from); else brain.unknown.push(own); continue; }
                if (what === 'look') {
                    const who = r.who(1);
                    if (!who.length || who.includes('player')) put('look_at_player', MAKE.look_at_player(r), from); else put('look_at_entity', MAKE.look_at_entity(r), from);
                    continue;
                }
                if (what === 'target' || what === 'hunt') {
                    const wild = /NonTame/.test(g.base), numbers = (g.args || []).filter(a => typeof a === 'number');
                    const families = what === 'target' ? r.who(1) : this.familiesOf(null, (g.args || []).find(a => a instanceof D.JObj && a.kind === 'fn') || (g.goal && Object.values(g.goal.f || {}).find(v => this.tagIn(v, 0))));
                    brain.targets.push({ families: families.length ? families : PREY, priority: r.p, see: what === 'hunt' || numbers.length < 2 ? true : !!numbers[numbers.length > 2 ? 1 : 0], from, only: wild ? 'wild' : undefined });
                    continue;
                }
                if (what === 'avoid' || what === 'flee') {
                    const families = what === 'avoid' ? r.who(1) : [];
                    if (what === 'flee' && !families.length) { put('panic', MAKE.panic(r), from); continue; }
                    // running from every living thing means running from players and hunters here
                    const from2 = families.includes('mob') ? ['player', 'monster', 'wolf', 'fox'] : families;
                    if (from2.length) brain.avoid.push({ families: from2, distance: Math.min(r.num(2, 8), 24), walk: r.num(3, 1), sprint: r.num(4, 1.2), priority: r.p, from });
                    continue;
                }
                if (what === 'break_door') { brain.breaksDoors = true; continue; }
                if (what === 'ranged') {
                    const n = (g.args || []).slice(2).filter(a => typeof a === 'number');
                    brain.ranged = brain.ranged || { min: n.length > 1 ? r2(Math.max(n[0] / 20, 0.5)) : 1.5, max: n.length > 1 ? r2(Math.max(n[n.length > 2 ? 1 : 0] / 20, 0.5)) : 2.5, radius: n.length ? Math.min(Math.max(n[n.length - 1], 4), 32) : 15 };
                    put('ranged_attack', MAKE.ranged_attack(r), from);
                    continue;
                }
                if (what === 'breed') brain.breeds = true;
                if (what === 'nap') brain.sleeps = true;
                if (what === 'swim_up_for_breath') brain.swimsUp = true;
                if (what === 'swell') brain.explodes = true;
                if (what === 'tempt') { const v = MAKE.tempt(r); if (!v.items.length) v.items = brain.foods.slice(); if (v.items.length) put('tempt', v, from); continue; }
                put(what, MAKE[what](r), from, what === 'follow_parent' ? 'baby' : /^(follow_owner|owner_hurt)/.test(what) ? 'tame' : undefined);
            }

            reading = null;
            Object.assign(brain, this.interaction(info, brain, tameable));
            if (has('stay_while_sitting') || brain.sits) brain.sits = true;
            brain.bite = this.bite(info);
            if (brain.ranged) brain.ranged.projectile = this.projectileOf(info);
            Object.assign(brain, this.habits(info));

            brain.rooted = this.rooted(info, brain);
            // ---- temper
            const attacks = has('melee_box_attack') || has('ranged_attack') || has('swoop_attack') || has('leap_at_target') || has('swell');
            const hunts = brain.targets.some(t => t.only !== 'wild' && t.families.includes('player'));
            const enemy = info.category === 'MONSTER' || info.category === 'monster' || /^(Monster|MonsterEntity|Zombie|AbstractSkeleton|Creeper|Spider|Slime|FlyingMob|Phantom|Ghast|Blaze|Raider|AbstractIllager|Guardian)$/.test(info.base) || this.implementsAny(info, /^(Enemy|IMob)$/);
            brain.enemy = enemy;
            brain.temper = enemy || (attacks && hunts) ? 'hostile' : attacks ? 'neutral' : 'passive';
            return brain;
        }

        implementsAny(info, re) {
            return (info.chain || []).some(n => this.mod.program.interfacesOf(n).some(i => re.test(this.vm.names.cls(i))));
        }

        /** Walks, swims, flies...: from the base class, interfaces, navigation, move controls and attributes. */
        locomotion(info, chain) {
            const { mod, vm } = this, made = new Set(), text = chain.join(' ');
            for (const n of info.chain || []) {
                const c = mod.program.get(n);
                if (!c) continue;
                for (const r of c.methodRefs()) {
                    if (r.name !== '<init>') continue;
                    const outer = vm.names.cls(mod.program.externalSuper(r.owner)), own = r.owner.split(/[/$]/).pop();
                    if (/Navigat(ion|or)$|MoveControl(ler)?$|MovementController$/.test(outer) || /Navigat|Navigator|MoveControl|MoveHelper/.test(own)) made.add(outer).add(own);
                }
            }
            const l = [...made].join(' '), base = info.base, attrs = info.attributes || {};
            // the mod's own families of mobs say it in their names: SmallFlyingMob, AquaticStationaryEntity, TerrestrialEntity
            const kin = (info.chain || []).slice(1).map(n => n.split(/[/$]/).pop()).join(' '), wet = /Aquatic|Fish(?!ing)|Marine/.test(kin) && !/Semi|Terrestrial/.test(kin), winged = /Flying/.test(kin);
            const water = wet || /^(WaterAnimal|WaterMob|WaterMobEntity|AbstractFish|AbstractSchoolingFish|AbstractFishEntity|AbstractGroupFish|AbstractGroupFishEntity|Dolphin|Squid|GlowSquid|Guardian|Cod|Salmon|Pufferfish|TropicalFish|AgeableWaterCreature|WaterAnimalEntity)$/.test(base) || this.implementsAny(info, /^(Bucketable)$/) && /WaterBound|Swimmer/.test(l);
            const goal = re => (info.goals || []).some(g => re.test(g.cls) || re.test(g.base));
            const lands = goal(/LeaveWater|GoToLand|FindLand/i), semi = /amphibi|semi_?aquatic/i.test(text + ' ' + l) || (info.chain || []).some(n => mod.program.interfacesOf(n).some(i => /semi_?aquatic|amphibi/i.test(i)));
            const walks = goal(/RandomStroll|RandomWalking|WanderRanged/) || /GroundPath|WallClimb/i.test(l);
            // birds of many mods switch to a home-made flight controller: their own code talks about flying
            const wings = (info.chain || []).some(n => { const c = mod.program.get(n); return c && c.methods.some(m => /^(is|set|get)(Flying|Hovering|Gliding|FlyProgress|FlightMode)$/.test(m.name)); }) || [...(info.states ? info.states.keys() : [])].some(k => /fly|flight|glid|hover/i.test(k));
            const flies = /^(FlyingMob|FlyingEntity|AmbientCreature|AmbientEntity|Bat|Parrot|Bee|Phantom|Ghast|Vex|Allay|Blaze|EnderDragon|HappyGhast)$/.test(base) || this.implementsAny(info, /^(FlyingAnimal|IFlyingAnimal)$/) || (/Flying|FlightMove|Hover/i.test(l) && !(walks && !wings && /GroundPath|WallClimb/i.test(l) && !goal(/Fly|Hover/))) || winged || goal(/RandomFlying|FlyingGoal/) || (attrs.FLYING_SPEED !== undefined && !walks) || (wings && !water);
            const swims = /WaterBound|Swimmer|SwimMove|SwimmingMove|AquaticMove/i.test(l) || goal(/AnimalAIRandomSwimming|RandomSwimmingGoal|SwimBottom/);
            const out = { climbs: /WallClimb|Climber|Climbing/i.test(l), flightSpeed: attrs.FLYING_SPEED };
            if (wet && /crab|lobster|crayfish|turtle|frog|newt|salamander/i.test(info.id)) out.move = 'amphibious';
            else if (water) out.move = lands || goal(/BottomFeeder/) || (semi && walks && !swims) ? 'amphibious' : 'swim';
            else if (semi && (lands || swims || goal(/FindWater/i))) out.move = 'amphibious';
            else if (flies) out.move = /^(FlyingMob|FlyingEntity|Ghast|Vex|Allay|Bee|Blaze|HappyGhast)$/.test(base) || (!walks && !/^(Animal|TamableAnimal|ShoulderRidingEntity|AmbientCreature|AmbientEntity)$/.test(base)) ? 'hover' : 'fly';
            else if (swims) out.move = walks || lands ? 'amphibious' : 'swim';
            else if (!(info.goals || []).length && /^(Mob|PathfinderMob|MobEntity|PathAwareEntity|CreatureEntity)$/.test(base) && (info.chain || []).some(n => this.steers(n))) out.move = 'hover';
            else out.move = 'ground';
            out.breathes = out.move === 'swim' ? (/BreathAir|BreatheAir/.test((info.goals || []).map(g => g.base).join()) ? 'both' : 'water') : out.move === 'amphibious' ? 'both' : 'air';
            return out;
        }

        /** Plants, eggs, clams...: nothing in the mob's own code or goals ever moves it. */
        rooted(info, brain) {
            const { mod, vm } = this, goals = info.goals || [], speed = (info.attributes || {}).MOVEMENT_SPEED;
            const kin = (info.chain || []).map(n => n.split(/[/$]/).pop()).join(' ');
            if (/Stationary|Sessile|Rooted|Immobile/.test(kin)) return true;
            // classes of the game that bring their own goals or swimming along
            if (!/^(LivingEntity|Mob|MobEntity|PathfinderMob|PathAwareEntity|CreatureEntity|WaterAnimal|WaterMobEntity|Animal|AnimalEntity|Monster|MonsterEntity|AbstractGolem|AgeableMob)$/.test(info.base)) return false;
            if (brain.goals.some(g => !/^(melee_box_attack|ranged_attack|look_at_player|look_at_entity|random_look_around|hurt_by_target|float|stay_while_sitting|breed|nap|swell)$/.test(g.name))) return false;
            if (speed === 0) return true;
            // goals it only gets later on, and water animals that drift in their own code
            if ((info.chain || []).some(n => { const c = mod.program.get(n); return c && c.methodRefs().some(r => r.name === '<init>' && /(Stroll|Wander|RandomWalk|RandomSwim|RandomFly|Follow(Owner|Parent|Group|Herd)|Tempt)\w*Goal$/.test(vm.names.cls(r.owner))); })) return false;
            if (/^Water/.test(info.base) && (info.chain || []).some(n => { const c = mod.program.get(n); return c && c.methods.some(m => vm.names.method(m.name) === 'travel'); })) return false;
            // an animal without any goal has a brain or a library that could not be read
            if (!goals.length && !/^(LivingEntity|Mob|MobEntity|PathfinderMob|PathAwareEntity|CreatureEntity|WaterAnimal|WaterMobEntity)$/.test(info.base)) return false;
            // a plain goal of the game that walks up to its target
            if (goals.some(g => !mod.program.has(g.cls) && /Attack|Breed|Move|Follow/.test(g.base) && !/Target/.test(g.base))) return false;
            const classes = new Set(info.chain || []);
            let own = false, anchored = false;
            for (const g of goals) if (mod.program.has(g.cls)) for (const c of mod.program.chain(g.cls)) classes.add(c.name);
            for (const n of classes) {
                const c = mod.program.get(n);
                if (!c) continue;
                if (c.methods.some(m => /^(brainProvider|makeBrain)$/.test(vm.names.method(m.name)))) return false;
                const refs = c.methodRefs();
                if (refs.some(r => /^(moveTo|setWantedPosition|createPath|strafe)$/.test(vm.names.method(r.name)) && /Navigat|Move(ment)?Control|MoveHelper/.test(vm.names.cls(mod.program.externalSuper(r.owner)) + r.owner))) return false;
                if (this.steers(n)) own = true;
                if (c.methods.some(m => vm.names.method(m.name) === 'push' && m.desc === '(DDD)V')) anchored = true;
            }
            return !own || anchored;
        }

        /** Moves itself in its own code, tick by tick, like a bat. */
        steers(name) {
            const c = this.mod.program.get(name), name2 = q => this.vm.names.method(q.name);
            return !!c && c.methods.some(m => name2(m) === 'customServerAiStep') && c.methodRefs().some(r => /^(setDeltaMovement|addDeltaMovement|moveRelative)$/.test(name2(r)));
        }

        /** Things that are not goals: boss bar, burning in the sun, swimming in schools, experience. */
        habits(info) {
            const { mod, vm } = this, out = { boss: false, burnsInSun: /^(Zombie|ZombieVillager|Drowned|AbstractSkeleton|Skeleton|Stray|Phantom|ZombieEntity|AbstractSkeletonEntity|SkeletonEntity)$/.test(info.base) };
            for (const n of info.chain || []) {
                const c = mod.program.get(n);
                if (!c) continue;
                for (const r of c.methodRefs()) {
                    if (r.name === '<init>' && /^(ServerBossEvent|ServerBossInfo|ServerBossBar)$/.test(vm.names.cls(r.owner))) out.boss = true;
                    if (/^(isSunBurnTick|isInDaylight)$/.test(vm.names.method(r.name))) out.burnsInSun = true;
                }
            }
            if (out.burnsInSun && this.answer(info, 'isSunBurnTick') === 0) out.burnsInSun = false;
            out.schools = /^(AbstractSchoolingFish|AbstractGroupFish|AbstractGroupFishEntity)$/.test(info.base) || (info.goals || []).some(g => /flock|school/i.test(g.cls.split('/').pop() + g.base));
            const xp = this.start(info, 'xpReward');
            if (xp !== undefined) out.xp = Math.round(xp);
            return out;
        }

        /** The value a constructor gives an official field. */
        start(info, name) {
            const f = (info.entity && info.entity.initial) || {};
            for (const k of Object.keys(f)) if (this.vm.names.field(k) === name && typeof f[k] === 'number') return f[k];
            return undefined;
        }

        /** What a method without arguments always returns, if it does. */
        answer(info, name) {
            const { mod, vm } = this, m = info.cls && mod.find(info.cls, name, q => /^\(\)/.test(q.desc));
            if (!m || !info.entity) return undefined;
            const v = mod.quiet(() => vm.sandbox(() => mod.invoke(m, info.entity, [])), 200000);
            return typeof v === 'number' ? v : undefined;
        }

        /** What a projectile does to whatever it hits: damage, effect, fire, explosion. */
        readProjectile(info) {
            const { mod, vm, S, mc } = this, out = {}, e = info.entity;
            if (!e) return out;
            const number = v => (typeof v === 'number' ? v : vm.isNum(v) ? S.evaluate(v, () => 0) : undefined);
            const said = [];
            for (const type of ['EntityHitResult|EntityRayTraceResult|class_3966', 'HitResult|RayTraceResult|class_239']) {
                const m = mod.find(info.cls, null, q => new RegExp('^\\(L[\\w/$]*\\b(' + type + ');\\)V$').test(q.desc));
                if (!m) continue;
                mc.said = { push: x => said.push(x) };
                mod.quiet(() => vm.sandbox(() => mod.invoke(m, e, mod.unknownArgs(m.desc))), 400000);
                mc.said = null;
            }
            for (const x of said) {
                if (x.name === 'hurt') { const n = x.args.map(number).filter(q => q !== undefined && q > 0); if (n.length) out.damage = Math.max(out.damage || 0, r2(n[n.length - 1])); }
                if (x.name === 'fire') out.fire = true;
                if (x.name === 'explode') { const n = x.args.map(number).filter(q => q !== undefined && q > 0 && q <= 20); if (n.length) out.explodes = r2(n[n.length > 1 && n[n.length - 1] <= 1 ? n.length - 2 : n.length - 1]); }
                if (x.name === 'effect' && !out.effect) Object.assign(out, this.effectIn(x.args[0]) || {});
            }
            if (out.damage === undefined) { const base = this.start(info, 'baseDamage'); if (base) out.damage = r2(base * 2); }
            return out;
        }

        effectIn(o) {
            for (const x of this.mc.options(o)) {
                if (!(x instanceof D.JObj) || x.kind !== 'effect') continue;
                const f = this.mc.resolve(x.effect), n = f instanceof D.JObj && f.name ? this.vm.names.field(f.name) : '';
                const effect = JavaGoals.EFFECTS[n];
                if (effect) return { effect, seconds: typeof x.ticks === 'number' ? Math.min(Math.max(Math.round(x.ticks / 20), 1), 60) : 5 };
            }
            return null;
        }

        /** Runs mobInteract with an unknown item in hand: which items lead to tame(), can players ride it? */
        interaction(info, brain, tameable) {
            const { mod, vm, S, mc } = this, out = {};
            const e = info.entity, m = info.cls && mod.find(info.cls, 'mobInteract');
            if (m && e) {
                mc.said = [];
                mc.held = vm.make('stackitem', { label: 'stack' });
                mod.quiet(() => vm.sandbox(() => mod.invoke(m, e, mod.unknownArgs(m.desc))), 700000);
                const said = mc.said;
                mc.said = null; mc.held = null;
                for (const s of said) {
                    if (s.name === 'tame') { const ids = this.itemsOf(this.itemsNeeded(s.path).map(o => this.idOf(o)).filter(Boolean)); out.tame = { items: [...new Set([...(out.tame ? out.tame.items : []), ...ids])], probability: 0.33 }; }
                    if (s.name === 'ride') out.rideable = true;
                    if (s.name === 'sit') out.sits = true;
                }
            }
            if (!out.tame && tameable && brain.goals.some(g => /^(follow_owner|owner_hurt|stay_while_sitting)/.test(g.name))) out.tame = { items: brain.foods.slice(), probability: 0.33 };
            if (out.tame && !out.tame.items.length) out.tame.items = brain.foods.slice();
            return out;
        }

        /** Items without which a condition can't hold: tested one at a time with every other item test false. */
        itemsNeeded(path) {
            const { S } = this, atoms = new Map(), seen = new Set();
            const itemOf = v => { const a = S.atoms[v]; return a && a.meta && a.meta.item ? a.meta.item : null; };
            (function walk(c) { if (!c || c === S.T || c === S.F || seen.has(c)) return; seen.add(c); const i = itemOf(c.v); if (i) atoms.set(c.v, i); walk(c.hi); walk(c.lo); })(path);
            if (!atoms.size) return [];
            const possible = on => {
                const memo = new Map();
                const go = c => { if (c === S.T) return true; if (c === S.F) return false; if (memo.has(c)) return memo.get(c); const r = atoms.has(c.v) ? go(c.v === on ? c.hi : c.lo) : go(c.hi) || go(c.lo); memo.set(c, r); return r; };
                return go(path);
            };
            if (possible(-1)) return [];
            return [...atoms].filter(([v]) => possible(v)).map(([, i]) => i);
        }

        bite(info) {
            const { mod, vm, mc } = this, m = info.cls && mod.find(info.cls, 'doHurtTarget');
            if (!m || !info.entity) return null;
            mc.said = [];
            const made = [];
            mc.said.push = function (x) { made.push(x); return 0; };
            mod.quiet(() => vm.sandbox(() => mod.invoke(m, info.entity, mod.unknownArgs(m.desc))), 300000);
            mc.said = null;
            for (const s of made) if (s.name === 'effect') { const hit = this.effectIn(s.args[0]); if (hit) return hit; }
            return null;
        }

        /** The projectile a ranged mob creates: a registered projectile of the mod whose class it mentions, or an arrow. */
        projectileOf(info) {
            for (const n of [...(info.chain || []), ...(info.goals || []).map(g => g.cls)]) {
                const c = this.mod.program.get(n);
                if (!c) continue;
                for (const r of c.methodRefs()) {
                    if (r.name !== '<init>' || r.owner === info.cls || !this.mod.program.has(r.owner)) continue;
                    const ids = this.modIds(r.owner);
                    if (ids.length && /projectile|other/.test(this.mod.constructor.entityKind(this.vm.names.cls(this.mod.program.externalSuper(r.owner))))) return { mod: true, id: ids[0] };
                }
            }
            return { mod: false, id: 'minecraft:arrow' };
        }
    }

    JavaGoals.EFFECTS = {
        MOVEMENT_SPEED: 'speed', MOVEMENT_SLOWDOWN: 'slowness', DIG_SPEED: 'haste', DIG_SLOWDOWN: 'mining_fatigue', DAMAGE_BOOST: 'strength', JUMP: 'jump_boost', CONFUSION: 'nausea', REGENERATION: 'regeneration', DAMAGE_RESISTANCE: 'resistance',
        FIRE_RESISTANCE: 'fire_resistance', WATER_BREATHING: 'water_breathing', INVISIBILITY: 'invisibility', BLINDNESS: 'blindness', NIGHT_VISION: 'night_vision', HUNGER: 'hunger', WEAKNESS: 'weakness', POISON: 'poison', WITHER: 'wither', LEVITATION: 'levitation', SLOW_FALLING: 'slow_falling', DARKNESS: 'darkness',
        SLOWNESS: 'slowness', NAUSEA: 'nausea', SPEED: 'speed', STRENGTH: 'strength', HASTE: 'haste', MINING_FATIGUE: 'mining_fatigue'
    };
    JavaGoals.FAMILY = FAMILY;
    JavaGoals.PREY = PREY;

    if (typeof module !== 'undefined' && module.exports) module.exports = { JavaGoals };
    else global.JavaGoals = JavaGoals;
})(typeof self !== 'undefined' ? self : globalThis);
