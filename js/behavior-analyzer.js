/**
 * BehaviorAnalyzer - Universal Java to Bedrock Entity AI Goal Analyzer
 * 
 * Supports both Forge/NeoForge/Mojmap and Fabric/Quilt/Yarn entity AI goals.
 * Features a modular registry design (GoalRegistry) so new behaviors, parameter mappings,
 * and custom heuristics can be easily extended and improved.
 */

(function (global) {
    'use strict';

    /**
     * Helper to parse numeric values safely.
     */
    function parseNum(val, defaultVal = 1.0) {
        if (typeof val === 'number') return val;
        if (typeof val === 'string') {
            const clean = val.replace(/[fFdDL]/g, '').trim();
            const n = parseFloat(clean);
            return isNaN(n) ? defaultVal : n;
        }
        return defaultVal;
    }

    /**
     * Helper to parse boolean values safely.
     */
    function parseBool(val, defaultVal = false) {
        if (typeof val === 'boolean') return val;
        if (typeof val === 'string') {
            const s = val.trim().toLowerCase();
            if (s === 'true') return true;
            if (s === 'false') return false;
        }
        return defaultVal;
    }

    /**
     * Helper to resolve entity type strings to Bedrock family/type filters.
     */
    function resolveTargetFamily(targetClass) {
        if (!targetClass) return 'player';
        const str = String(targetClass).trim();
        if (/^\d+$/.test(str) || ['this', 'arg', 'local', 'static', 'null', 'undefined'].includes(str.toLowerCase())) {
            return 'player';
        }
        const lower = str.toLowerCase().replace(/(\.class|entity)$/gi, '');
        if (lower.includes('player')) return 'player';
        if (lower.includes('villager')) return 'villager';
        if (lower.includes('irongolem') || lower.includes('iron_golem')) return 'iron_golem';
        if (lower.includes('monster') || lower.includes('hostile')) return 'monster';
        if (lower.includes('animal')) return 'animal';
        if (lower.includes('fish') || lower.includes('salmon') || lower.includes('cod')) return 'fish';
        if (lower.includes('zombie')) return 'zombie';
        if (lower.includes('skeleton')) return 'skeleton';
        if (lower.includes('spider')) return 'spider';
        if (lower.includes('cow')) return 'cow';
        if (lower.includes('sheep')) return 'sheep';
        if (lower.includes('pig')) return 'pig';
        if (lower.includes('chicken')) return 'chicken';
        if (lower.includes('turtle')) return 'turtle';
        return lower.replace(/[^a-z0-9_]/g, '_');
    }

    /**
     * Helper to extract item IDs from Ingredient declarations.
     */
    function extractItemsFromIngredient(str) {
        if (!str) return ['wheat'];
        const items = [];
        const itemRegex = /Items?\.([A-Z0-9_]+)|"([a-z0-9_:]+)"|'([a-z0-9_:]+)'/gi;
        let m;
        while ((m = itemRegex.exec(str)) !== null) {
            const item = (m[1] ? m[1].toLowerCase() : (m[2] || m[3]));
            if (item && !items.includes(item)) {
                items.push(item);
            }
        }
        return items.length > 0 ? items : ['wheat'];
    }

    /**
     * Modular Goal Registry
     * Allows registering and updating behavior mappings without changing core parser logic.
     */
    class GoalRegistry {
        constructor() {
            this.definitions = new Map();
            this.aliases = new Map();
        }

        /**
         * Register a goal definition with parameter mapping logic.
         * @param {string} name - Primary Forge or Fabric class name
         * @param {object} def - Definition schema { component, mapParams, aliases, category }
         */
        register(name, def) {
            this.definitions.set(name, def);
            if (def.aliases && Array.isArray(def.aliases)) {
                for (const alias of def.aliases) {
                    this.aliases.set(alias, name);
                }
            }
        }

        /**
         * Retrieve a goal definition by class name (resolves aliases, outer classes, and semantic suffixes).
         */
        get(name) {
            if (!name) return null;
            // 1. Direct match on full name
            if (this.definitions.has(name)) return this.definitions.get(name);
            if (this.aliases.has(name)) return this.definitions.get(this.aliases.get(name));

            // 2. Direct match on stripped simple name
            const cleanName = name.replace(/^.*[./$]/, '');
            if (this.definitions.has(cleanName)) return this.definitions.get(cleanName);
            if (this.aliases.has(cleanName)) return this.definitions.get(this.aliases.get(cleanName));

            // 3. Case-insensitive lookup fallback on full name & cleanName
            const lowerFull = name.toLowerCase();
            const lowerClean = cleanName.toLowerCase();

            for (const [key, val] of this.definitions.entries()) {
                const kLower = key.toLowerCase();
                if (kLower === lowerFull || kLower === lowerClean) return val;
            }
            for (const [alias, target] of this.aliases.entries()) {
                const aLower = alias.toLowerCase();
                if (aLower === lowerFull || aLower === lowerClean) return this.definitions.get(target);
            }

            // 4. Semantic goal suffix matching for mod-specific custom subclasses
            if (/MeleeAttackGoal$/i.test(cleanName)) return this.definitions.get('MeleeAttackGoal');
            if (/RangedAttackGoal$/i.test(cleanName) || /BowAttackGoal$/i.test(cleanName)) return this.definitions.get('RangedAttackGoal');
            if (/AttackPlayersGoal$/i.test(cleanName) || /AttackPlayerGoal$/i.test(cleanName)) return this.definitions.get('NearestAttackableTargetGoal');
            if (/AttackEntitiesGoal$/i.test(cleanName) || /AttackTargetGoal$/i.test(cleanName) || /TargetGoal$/i.test(cleanName) || /ActiveTargetGoal$/i.test(cleanName)) return this.definitions.get('NearestAttackableTargetGoal');
            if (/WanderGoal$/i.test(cleanName) || /WanderAroundGoal$/i.test(cleanName) || /WanderAroundFarGoal$/i.test(cleanName) || /StrollGoal$/i.test(cleanName)) return this.definitions.get('RandomStrollGoal');
            if (/SwimGoal$/i.test(cleanName) || /SwimmingGoal$/i.test(cleanName)) return this.definitions.get('RandomSwimmingGoal');
            if (/FlyGoal$/i.test(cleanName) || /FlyingGoal$/i.test(cleanName) || /HoverGoal$/i.test(cleanName)) return this.definitions.get('FlyingRandomStrollGoal');
            if (/LookGoal$/i.test(cleanName) || /LookAroundGoal$/i.test(cleanName)) return this.definitions.get('RandomLookAroundGoal');
            if (/PanicGoal$/i.test(cleanName) || /FleeGoal$/i.test(cleanName) || /EscapeDangerGoal$/i.test(cleanName)) return this.definitions.get('PanicGoal');
            if (/BreedGoal$/i.test(cleanName) || /AnimalMateGoal$/i.test(cleanName)) return this.definitions.get('BreedGoal');
            if (/TemptGoal$/i.test(cleanName)) return this.definitions.get('TemptGoal');
            if (/FollowParentGoal$/i.test(cleanName)) return this.definitions.get('FollowParentGoal');
            if (/FollowOwnerGoal$/i.test(cleanName)) return this.definitions.get('FollowOwnerGoal');
            if (/HurtByTargetGoal$/i.test(cleanName) || /RevengeGoal$/i.test(cleanName)) return this.definitions.get('HurtByTargetGoal');
            if (/AvoidEntityGoal$/i.test(cleanName) || /AvoidGoal$/i.test(cleanName) || /FleeEntityGoal$/i.test(cleanName)) return this.definitions.get('AvoidEntityGoal');
            if (/SweepAttackGoal$/i.test(cleanName) || /SwoopAttackGoal$/i.test(cleanName)) return this.definitions.get('SwoopAttackGoal') || this.definitions.get('MeleeAttackGoal');
            if (/CircleAroundAnchorGoal$/i.test(cleanName)) return this.definitions.get('CircleAroundAnchorGoal') || this.definitions.get('FlyingRandomStrollGoal');

            return null;
        }

        /**
         * Check if a class is registered.
         */
        has(name) {
            return this.get(name) !== null;
        }
    }

    const registry = new GoalRegistry();

    // =========================================================================
    // MODULAR BEHAVIOR DEFINITIONS REGISTRATION
    // Covers all goals from Forge & Fabric reference sheets
    // =========================================================================

    // 1. Float / Water Surface
    registry.register('FloatGoal', {
        component: 'minecraft:behavior.float',
        aliases: ['SwimGoal', 'FoxFloatGoal'], // In passive entities
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 0
        })
    });

    // 2. Random Stroll / Wander
    registry.register('RandomStrollGoal', {
        component: 'minecraft:behavior.random_stroll',
        aliases: [
            'WaterAvoidingRandomStrollGoal',
            'WanderAroundGoal',
            'WanderAroundFarGoal',
            'CamelRandomPosGoal',
            'TurtleTravelGoal',
            'BlazeRandomStrollGoal',
            'SnowGolemRandomStrollGoal',
            'BeeWanderGoal',
            'BeeEntity.BeeWanderAroundGoal',
            'StrollThroughVillage',
            'EndermiteLeavePortalGoal',
            'IronGolemRandomStrollInVillageGoal',
            'WanderingTraderStrollToTargetGoal',
            'SlimeRandomDirectionGoal',
            'MagmaCube.MagmaCubeRandomDirectionGoal',
            'SnifferRandomSearchGoal',
            'FoxStrollThroughVillageGoal',
            'TurtleEntity.TravelGoal'
        ],
        mapParams: (rawArgs, priority) => {
            const speed = rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0;
            const interval = rawArgs[2] !== undefined ? parseNum(rawArgs[2], null) : null;
            const res = {
                priority: priority ?? 5,
                speed_multiplier: speed
            };
            if (interval !== null) res.interval = interval;
            return res;
        }
    });

    // 3. Random Hover / Flight
    registry.register('FlyingRandomStrollGoal', {
        component: 'minecraft:behavior.random_hover',
        aliases: [
            'WaterAvoidingRandomFlyingGoal',
            'GhastRandomFloatGoal',
            'PhantomCircleAroundAnchorGoal',
            'VexRandomMoveGoal',
            'GhastEntity.FlyRandomlyGoal',
            'PhantomEntity.MovementGoal',
            'GhastMoveGoal',
            'ParrotWanderGoal',
            'BatAi'
        ],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 5,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0
        })
    });

    // 4. Random Swim
    registry.register('RandomSwimmingGoal', {
        component: 'minecraft:behavior.random_swim',
        aliases: [
            'AxolotlRandomSwimmingGoal',
            'FrogRandomSwimGoal',
            'TadpoleRandomSwimmingGoal',
            'GuardianMoveAroundGoal',
            'GuardianEntity.SwimGoal',
            'DrownedEntity.WanderAroundOnSurfaceGoal',
            'SlimeEntity.SwimmingGoal',
            'SquidEntity.SwimGoal',
            'SurfaceSwimGoal',
            'DolphinSwimWithPlayerGoal',
            'SurfaceSpoutGoal'
        ],
        mapParams: (rawArgs, priority) => {
            const speed = rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0;
            const interval = rawArgs[2] !== undefined ? parseNum(rawArgs[2], 40) : 40;
            return {
                priority: priority ?? 5,
                speed_multiplier: speed,
                interval: interval
            };
        }
    });

    // 4b. Swoop Attack (Aerial)
    registry.register('SwoopAttackGoal', {
        component: 'minecraft:behavior.swoop_attack',
        aliases: [
            'PhantomSweepAttackGoal',
            'AbstractPreyBirdSweepAttackGoal',
            'SweepAttackGoal'
        ],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.2) : 1.2
        })
    });

    // 4c. Circle Around Anchor (Aerial)
    registry.register('CircleAroundAnchorGoal', {
        component: 'minecraft:behavior.circle_around_anchor',
        aliases: [
            'PhantomCircleAroundAnchorGoal',
            'AbstractPreyBirdCircleAroundAnchorGoal'
        ],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            radius_range: [10, 20],
            speed_multiplier: 1.0
        })
    });

    // 5. Look Around
    registry.register('RandomLookAroundGoal', {
        component: 'minecraft:behavior.random_look_around',
        aliases: ['LookAroundGoal', 'AllayRandomLookGoal', 'SlimeEntity.RandomLookGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 6
        })
    });

    // 6. Look At Player / Entity
    registry.register('LookAtPlayerGoal', {
        component: 'minecraft:behavior.look_at_player',
        aliases: [
            'LookAtTradingPlayerGoal',
            'PolarBearLookAtPlayerGoal',
            'GhastLookGoal',
            'LookAtEntityGoal',
            'LookAtCustomerGoal',
            'StopAndLookAtEntityGoal',
            'GhastEntity.LookAtTargetGoal',
            'IronGolemLookGoal',
            'SlimeEntity.FaceTowardTargetGoal',
            'VexEntity.LookAtTargetGoal',
            'SpellcastingIllagerEntity.LookAtTargetGoal',
            'ShulkerEntity.PeekGoal',
            'ShulkerPeekGoal'
        ],
        mapParams: (rawArgs, priority) => {
            const dist = rawArgs[2] !== undefined ? parseNum(rawArgs[2], 8.0) : (rawArgs[1] !== undefined && typeof rawArgs[1] === 'number' ? parseNum(rawArgs[1], 8.0) : 8.0);
            const prob = rawArgs[3] !== undefined ? parseNum(rawArgs[3], null) : null;
            const res = {
                priority: priority ?? 6,
                target_distance: dist
            };
            if (prob !== null) res.probability = prob;
            return res;
        }
    });

    // 7. Melee Attack
    registry.register('MeleeAttackGoal', {
        component: 'minecraft:behavior.melee_attack',
        aliases: [
            'AttackGoal',
            'ZombieAttackGoal',
            'SpiderAttackGoal',
            'SpiderEntity.AttackGoal',
            'HoglinAttackGoal',
            'ZoglinAttackGoal',
            'RavagerMeleeAttackGoal',
            'VindicatorJohnnyAttackGoal',
            'WolfMeleeAttackGoal',
            'PolarBearAttackGoal',
            'IronGolemMeleeAttackGoal',
            'FrogAttackGoal',
            'BeeAttackGoal',
            'BeeEntity.BeeAttackGoal',
            'WardenAttackGoal',
            'WitherSkeletonAttackGoal',
            'PiglinBruteMeleeGoal',
            'FoxEntity.AttackGoal',
            'LlamaAttackWolfGoal',
            'HorseMeleeAttackGoal',
            'DrownedAttackGoal',
            'ZombieGoal'
        ],
        mapParams: (rawArgs, priority) => {
            const speed = rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.2) : 1.2;
            const trackTarget = rawArgs[2] !== undefined ? parseBool(rawArgs[2], false) : false;
            return {
                priority: priority ?? 2,
                speed_multiplier: speed,
                track_target: trackTarget
            };
        }
    });

    // 8. Ranged Attack / Bow / Crossbow
    registry.register('RangedAttackGoal', {
        component: 'minecraft:behavior.ranged_attack',
        aliases: [
            'RangedBowAttackGoal',
            'CrossbowAttackGoal',
            'ProjectileAttackGoal',
            'BowAttackGoal',
            'SkeletonBowGoal',
            'PillagerCrossbowAttackGoal',
            'PiglinCrossbowAttackGoal',
            'WitchRangedAttackGoal',
            'WitchAttackGoal',
            'SnowGolemAttackGoal',
            'ShulkerAttackGoal',
            'ShulkerBulletAttackGoal',
            'BlazeAttackGoal',
            'BlazeFireballGoal',
            'BlazeEntity.ShootFireballGoal',
            'BlazeEntity.FireballAttackGoal',
            'GhastShootFireballGoal',
            'GhastEntity.ShootFireballGoal',
            'ShootAtGoal',
            'FireballAttackGoal',
            'RangedCrossbowAttackGoal'
        ],
        mapParams: (rawArgs, priority) => {
            const speed = rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0;
            const interval = rawArgs[2] !== undefined ? parseNum(rawArgs[2], 20) : 20;
            const radius = rawArgs[3] !== undefined ? parseNum(rawArgs[3], 15.0) : 15.0;
            return {
                priority: priority ?? 2,
                speed_multiplier: speed,
                attack_interval: interval,
                attack_interval_min: interval,
                attack_radius: radius
            };
        }
    });

    // 9. Nearest Attackable Target
    registry.register('NearestAttackableTargetGoal', {
        component: 'minecraft:behavior.nearest_attackable_target',
        aliases: [
            'ActiveTargetGoal',
            'NearestTargetGoal',
            'NearestLivingEntityTargetGoal',
            'NonTameRandomTargetGoal',
            'TrackTargetGoal',
            'SpiderTargetGoal',
            'SpiderEntity.TargetGoal',
            'AxolotlAttackPlayersGoal',
            'AxolotlHuntGoal',
            'PhantomEntity.FindTargetGoal',
            'ZombieEntityTargetGoal',
            'EndermanEntity.ChasePlayerGoal'
        ],
        mapParams: (rawArgs, priority) => {
            let targetClass = 'Player';
            for (let i = 1; i < rawArgs.length; i++) {
                const a = rawArgs[i];
                if (typeof a === 'string' && !['this', 'arg', 'local', 'static'].includes(a.toLowerCase())) {
                    targetClass = a;
                    break;
                }
            }
            let mustSee = true;
            if (typeof rawArgs[2] === 'boolean') {
                mustSee = rawArgs[2];
            } else if (typeof rawArgs[2] === 'number') {
                if (typeof rawArgs[3] === 'boolean') {
                    mustSee = rawArgs[3];
                }
            } else if (rawArgs[2] !== undefined) {
                mustSee = parseBool(rawArgs[2], true);
            }

            const family = resolveTargetFamily(targetClass);
            return {
                priority: priority ?? 1,
                entity_types: [
                    {
                        filters: {
                            test: 'is_family',
                            subject: 'other',
                            value: family
                        }
                    }
                ],
                must_see: mustSee
            };
        }
    });

    // 10. Hurt By Target
    registry.register('HurtByTargetGoal', {
        component: 'minecraft:behavior.hurt_by_target',
        aliases: [
            'RevengeGoal',
            'UniversalAngerGoal',
            'HoglinRetaliateGoal',
            'PiglinRetaliateGoal',
            'ZoglinRetaliateGoal',
            'PolarBearHurtByTargetGoal',
            'LlamaHurtByTargetGoal',
            'BeeEntity.NotAngryGoal'
        ],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    // 11. Owner Hurt By Target
    registry.register('OwnerHurtByTargetGoal', {
        component: 'minecraft:behavior.owner_hurt_by_target',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    // 12. Owner Hurt Target
    registry.register('OwnerHurtTargetGoal', {
        component: 'minecraft:behavior.owner_hurt_target',
        aliases: ['VexCopyOwnerTargetGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    // 13. Reset Universal Anger
    registry.register('ResetUniversalAngerTargetGoal', {
        component: 'minecraft:behavior.reset_target',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    // 14. Follow Parent
    registry.register('FollowParentGoal', {
        component: 'minecraft:behavior.follow_parent',
        aliases: [
            'BabyFollowAdultGoal',
            'FoxFollowParentGoal',
            'HorseFollowParentGoal',
            'TadpoleFollowParentGoal',
            'SnifferBabyFollowAdultGoal'
        ],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 5,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.1) : 1.1
        })
    });

    // 15. Follow Owner
    registry.register('FollowOwnerGoal', {
        component: 'minecraft:behavior.follow_owner',
        aliases: [
            'WolfFollowOwnerGoal',
            'ParrotFollowOwnerGoal',
            'AllayFollowOwnerGoal'
        ],
        mapParams: (rawArgs, priority) => {
            const speed = rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0;
            const startDist = rawArgs[2] !== undefined ? parseNum(rawArgs[2], 10.0) : 10.0;
            const stopDist = rawArgs[3] !== undefined ? parseNum(rawArgs[3], 2.0) : 2.0;
            const canFly = rawArgs[4] !== undefined ? parseBool(rawArgs[4], false) : false;
            const res = {
                priority: priority ?? 5,
                speed_multiplier: speed,
                start_distance: startDist,
                stop_distance: stopDist
            };
            if (canFly) res.can_fly = true;
            return res;
        }
    });

    // 16. Follow Mob
    registry.register('FollowMobGoal', {
        component: 'minecraft:behavior.follow_mob',
        aliases: [
            'FollowGroupLeaderGoal',
            'StayCloseToTargetGoal',
            'DolphinSwimWithPlayerGoal',
            'AllayVexGoal'
        ],
        mapParams: (rawArgs, priority) => {
            const speed = rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0;
            const stopDist = rawArgs[2] !== undefined ? parseNum(rawArgs[2], 2.0) : 2.0;
            const area = rawArgs[3] !== undefined ? parseNum(rawArgs[3], 16.0) : 16.0;
            return {
                priority: priority ?? 5,
                speed_multiplier: speed,
                stop_distance: stopDist,
                search_range: area
            };
        }
    });

    // 17. Breed / Mate
    registry.register('BreedGoal', {
        component: 'minecraft:behavior.breed',
        aliases: [
            'AnimalMateGoal',
            'VillagerMakeLove',
            'VillagerMakeLoveGoal',
            'FoxBreedGoal',
            'TurtleBreedGoal',
            'ChickenBreedGoal',
            'PigBreedGoal'
        ],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 5,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0
        })
    });

    // 18. Tempt
    registry.register('TemptGoal', {
        component: 'minecraft:behavior.tempt',
        aliases: [
            'FollowTemptationGoal',
            'StriderTemptGoal',
            'CamelTemptGoal',
            'GoatTemptGoal',
            'TurtleTemptGoal',
            'ChickenTemptGoal',
            'PigTemptGoal',
            'HorseTemptGoal',
            'CatTemptGoal',
            'SnifferTemptGoal'
        ],
        mapParams: (rawArgs, priority) => {
            const speed = rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.25) : 1.25;
            const items = rawArgs[2] !== undefined ? extractItemsFromIngredient(rawArgs[2]) : ['wheat'];
            const canScare = rawArgs[3] !== undefined ? parseBool(rawArgs[3], false) : false;
            return {
                priority: priority ?? 4,
                speed_multiplier: speed,
                items: items,
                can_get_scared: canScare
            };
        }
    });

    // 19. Avoid Entity
    registry.register('AvoidEntityGoal', {
        component: 'minecraft:behavior.avoid_mob_type',
        aliases: [
            'FleeEntityGoal',
            'OcelotAvoidEntityGoal',
            'WitchAvoidEntityGoal',
            'HoglinAvoidZoglinGoal',
            'PiglinAvoidZombifiedGoal',
            'FoxAvoidEntityGoal',
            'WolfAvoidEntityGoal',
            'WolfAvoidLlamaGoal',
            'CatFleeGoal',
            'RabbitAvoidEntityGoal',
            'RabbitFleeGoal',
            'PigAvoidEntityGoal',
            'GoatAvoidEntityGoal',
            'PandaFleeGoal',
            'WanderingTraderAvoidEntityGoal',
            'SquidEntity.EscapeAttackerGoal'
        ],
        mapParams: (rawArgs, priority) => {
            const targetClass = rawArgs[1] ? String(rawArgs[1]) : 'Player';
            const family = resolveTargetFamily(targetClass);
            const maxDist = rawArgs[2] !== undefined ? parseNum(rawArgs[2], 8.0) : 8.0;
            const walkSpeed = rawArgs[3] !== undefined ? parseNum(rawArgs[3], 1.2) : 1.2;
            const sprintSpeed = rawArgs[4] !== undefined ? parseNum(rawArgs[4], 1.4) : 1.4;
            return {
                priority: priority ?? 3,
                entity_types: [
                    {
                        filters: {
                            test: 'is_family',
                            subject: 'other',
                            value: family
                        },
                        max_dist: maxDist
                    }
                ],
                walk_speed_multiplier: walkSpeed,
                sprint_speed_multiplier: sprintSpeed
            };
        }
    });

    // 20. Panic / Escape Danger
    registry.register('PanicGoal', {
        component: 'minecraft:behavior.panic',
        aliases: [
            'EscapeDangerGoal',
            'PanicTrigger',
            'RunAroundLikeCrazyGoal',
            'WolfPanicGoal',
            'PolarBearPanicGoal',
            'TurtlePanicGoal',
            'RabbitPanicGoal',
            'ChickenPanicGoal',
            'HorseRunAroundLikeCrazyGoal',
            'VillagerPanicTrigger'
        ],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.35) : 1.35
        })
    });

    // 21. Leap At Target / Pounce
    registry.register('LeapAtTargetGoal', {
        component: 'minecraft:behavior.leap_at_target',
        aliases: ['PounceAtTargetGoal', 'FoxPounceGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            yd: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 0.4) : 0.4
        })
    });

    // 22. Restrict Sun
    registry.register('RestrictSunGoal', {
        component: 'minecraft:behavior.restrict_sun',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    // 23. Flee Sun / Escape Sunlight
    registry.register('FleeSunGoal', {
        component: 'minecraft:behavior.flee_sun',
        aliases: ['EscapeSunlightGoal', 'AvoidSunlightGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0
        })
    });

    // 24. Restrict Open Door
    registry.register('RestrictOpenDoorGoal', {
        component: 'minecraft:behavior.restrict_open_door',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    // 25. Open Door / Door Interact
    registry.register('OpenDoorGoal', {
        component: 'minecraft:behavior.open_door',
        aliases: ['DoorInteractGoal', 'InteractWithDoorGoal'],
        mapParams: (rawArgs, priority) => {
            const closeDoor = rawArgs[1] !== undefined ? parseBool(rawArgs[1], true) : true;
            return {
                priority: priority ?? 2,
                close_door_after: closeDoor
            };
        }
    });

    // 26. Break Door
    registry.register('BreakDoorGoal', {
        component: 'minecraft:behavior.break_door',
        aliases: ['VindicatorBreakDoorGoal', 'ZombieEntity.DoorBreakingGoal', 'DoorBreakingGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2
        })
    });

    // 27. Move Towards Restriction
    registry.register('MoveTowardsRestrictionGoal', {
        component: 'minecraft:behavior.move_towards_restriction',
        aliases: [
            'MoveBackToVillageGoal',
            'GoToVillageGoal',
            'MoveThroughVillageGoal',
            'MoveToRaidCenterGoal',
            'AttackHomeGoal',
            'TurtleGoHomeGoal',
            'TurtleEntity.GoHomeGoal',
            'RavagerMoveThroughVillageGoal',
            'GoToClosestVillage'
        ],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0
        })
    });

    // 28. Move Towards Target / Wander Near
    registry.register('MoveTowardsTargetGoal', {
        component: 'minecraft:behavior.move_towards_target',
        aliases: [
            'WanderNearTargetGoal',
            'GoToWalkTargetGoal',
            'PatrolApproachGoal',
            'RaiderEntity.PatrolApproachGoal',
            'FoxEntity.MoveToHuntGoal',
            'PhantomMoveTargetGoal',
            'WardenAscend'
        ],
        mapParams: (rawArgs, priority) => {
            const speed = rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0;
            const within = rawArgs[2] !== undefined ? parseNum(rawArgs[2], 32.0) : 32.0;
            return {
                priority: priority ?? 4,
                speed_multiplier: speed,
                within_radius: within
            };
        }
    });

    // 29. Move To Block / Water / Sky
    registry.register('MoveToBlockGoal', {
        component: 'minecraft:behavior.move_to_block',
        aliases: [
            'MoveToTargetPosGoal',
            'MoveIntoWaterGoal',
            'FindWaterGoal',
            'TryFindWaterGoal',
            'MoveToSkySeeingSpotGoal',
            'DrownedGoToWaterGoal',
            'DrownedGoToBeachGoal',
            'TurtleGoToWaterGoal',
            'TadpoleSeekWaterGoal',
            'StriderGoToLavaGoal',
            'BeeGoToHiveGoal',
            'BeeLocateHiveGoal',
            'BeeGoToKnownFlowerGoal',
            'DolphinTreasurePosGoal',
            'BreatheAirGoal',
            'BeePollinateGoal',
            'BeeEntity.PollinateGoal',
            'BeeEntity.GoToHiveGoal',
            'BeeEntity.GoToKnownFlowerGoal'
        ],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0,
            search_range: rawArgs[2] !== undefined ? parseNum(rawArgs[2], 16) : 16
        })
    });

    // 30. Swell / Creeper Explode
    registry.register('SwellGoal', {
        component: 'minecraft:behavior.swell',
        aliases: ['CreeperSwellGoal', 'CreeperIgniteGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            start_distance: 2.5,
            stop_distance: 6.0
        })
    });

    // 31. Eat Block / Eat Grass
    registry.register('EatBlockGoal', {
        component: 'minecraft:behavior.eat_block',
        aliases: ['EatGrassGoal', 'SheepEatGrassGoal', 'SheepWoolEatGoal', 'RabbitEatCarrotGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 5
        })
    });

    // 32. Use Bonemeal / Grow Crop
    registry.register('UseBonemealGoal', {
        component: 'minecraft:behavior.use_bonemeal',
        aliases: ['BeeGrowCropGoal', 'BeeEntity.GrowCropGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4
        })
    });

    // 33. Harvest Farm Block
    registry.register('HarvestFarmlandGoal', {
        component: 'minecraft:behavior.harvest_farm_block',
        aliases: ['RabbitRaidGardenGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0
        })
    });

    // 34. Remove Block / Block Interacts
    registry.register('RemoveBlockGoal', {
        component: 'minecraft:behavior.remove_block',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4
        })
    });

    // 35. Take Block / Place Block
    registry.register('TakeBlockGoal', {
        component: 'minecraft:behavior.take_block',
        aliases: ['EndermanTakeBlockGoal', 'EndermanEntity.PickUpBlockGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4
        })
    });

    registry.register('PlaceBlockGoal', {
        component: 'minecraft:behavior.place_block',
        aliases: ['EndermanLeaveBlockGoal', 'EndermanEntity.PlaceBlockGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4
        })
    });

    // 36. Play / Play Tag
    registry.register('PlayGoal', {
        component: 'minecraft:behavior.play',
        aliases: ['PlayTagWithOtherKidsGoal', 'PlayWithItemsGoal', 'PandaEntity.PlayGoal', 'AllayDanceGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 6,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0
        })
    });

    // 37. Pickup Items
    registry.register('PickupItemGoal', {
        component: 'minecraft:behavior.pickup_items',
        aliases: [
            'GoToWantedItemGoal',
            'HoldInHandsGoal',
            'AllayPickupItemGoal',
            'PandaEntity.PickUpFoodGoal',
            'FoxEntity.PickupItemGoal'
        ],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0
        })
    });

    // 38. Flower Interacts
    registry.register('TakeFlowerGoal', {
        component: 'minecraft:behavior.take_flower',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 6
        })
    });

    registry.register('OfferFlowerGoal', {
        component: 'minecraft:behavior.offer_flower',
        aliases: ['IronGolemOfferFlowerGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 6
        })
    });

    // 39. Ram Attack
    registry.register('RamTargetGoal', {
        component: 'minecraft:behavior.ram_attack',
        aliases: ['GoatRamGoal', 'PrepareRamNearestTargetGoal', 'GoatPrepareRamGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            ram_speed: 1.5
        })
    });

    // 40. Jump To Block / Long Jump
    registry.register('JumpToBlockGoal', {
        component: 'minecraft:behavior.jump_to_block',
        aliases: ['GoatLongJumpGoal', 'RabbitJumpGoal', 'DolphinJumpGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3
        })
    });

    // 41. Beg
    registry.register('BegGoal', {
        component: 'minecraft:behavior.beg',
        aliases: ['WolfBegGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 6,
            look_distance: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 8.0) : 8.0
        })
    });

    // 42. Stay While Sitting
    registry.register('SitWhenOrderedToGoal', {
        component: 'minecraft:behavior.stay_while_sitting',
        aliases: ['SitGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    // 43. Lay Down
    registry.register('CatLieOnBedGoal', {
        component: 'minecraft:behavior.lay_down',
        aliases: ['CatRelaxOnOwnerGoal', 'PandaEntity.LieOnBackGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 5
        })
    });

    // 44. Ocelot Attack
    registry.register('OcelotAttackGoal', {
        component: 'minecraft:behavior.ocelotattack',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3
        })
    });

    // 45. Lay Egg
    registry.register('LayEggGoal', {
        component: 'minecraft:behavior.lay_egg',
        aliases: ['TurtleLayEggGoal', 'FrogLaySpawnGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4
        })
    });

    // 46. Jump Around
    registry.register('SlimeKeepOnJumpingGoal', {
        component: 'minecraft:behavior.jump_around',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4
        })
    });

    // 47. Form Caravan
    registry.register('LlamaFollowCaravanGoal', {
        component: 'minecraft:behavior.follow_caravan',
        aliases: ['LlamaFollowTraderCaravanGoal', 'FormCaravanGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 5,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0
        })
    });

    // 48. Trade / Work / POI
    registry.register('TradeWithPlayerGoal', {
        component: 'minecraft:behavior.trade_with_player',
        aliases: ['WanderingTraderTradeGoal', 'StopFollowingCustomerGoal', 'VillagerTradeWithPlayerGoal', 'TradeWithVillagerGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    registry.register('TradeWithVillagerGoal', {
        component: 'minecraft:behavior.trade_with_villager',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    registry.register('ShowVillagerEffect', {
        component: 'minecraft:behavior.show_cute_item',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 6
        })
    });

    registry.register('WorkAtPoi', {
        component: 'minecraft:behavior.work',
        aliases: ['VillagerWorkAtPoi', 'WorkAtPoiGoal', 'VillagerWorkTask'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3
        })
    });

    registry.register('AcquirePoi', {
        component: 'minecraft:behavior.acquire_poi',
        aliases: ['VillagerAcquirePoi', 'AcquirePoiGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4
        })
    });

    registry.register('GoToPotentialJobSite', {
        component: 'minecraft:behavior.move_to_poi',
        aliases: ['VillagerGoToPotentialJobSite', 'VillagerStrollToPoiList', 'GoToPotentialJobSiteGoal', 'VillagerGoToJobSiteTask'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4,
            speed_multiplier: 1.0
        })
    });

    registry.register('CelebrateGoal', {
        component: 'minecraft:behavior.celebrate',
        aliases: ['CelebrateVillagersSurvivedRaidGoal', 'CelebrateRaidLossGoal', 'VillagerCelebrateSurvivedRaid', 'RaiderEntity.CelebrateGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 5
        })
    });

    registry.register('PiglinAdmireItem', {
        component: 'minecraft:behavior.admire_item',
        aliases: ['PiglinAiAdmireItem'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4
        })
    });

    // 49. Defend Village Target
    registry.register('DefendVillageTargetGoal', {
        component: 'minecraft:behavior.defend_village_target',
        aliases: ['IronGolemDefendVillageTargetGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2
        })
    });

    // 50. Warden Specific Behaviors
    registry.register('WardenSonicBoomGoal', {
        component: 'minecraft:behavior.sonic_boom',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2
        })
    });

    registry.register('WardenRoarGoal', {
        component: 'minecraft:behavior.roar',
        aliases: ['RavagerRoarGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2
        })
    });

    registry.register('WardenDigging', {
        component: 'minecraft:behavior.dig',
        aliases: ['WardenDig', 'SnifferDiggingGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3
        })
    });

    registry.register('WardenSniffing', {
        component: 'minecraft:behavior.sniff',
        aliases: ['SnifferExplodeGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4
        })
    });

    registry.register('WardenEmerge', {
        component: 'minecraft:behavior.emerge',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    registry.register('WardenInvestigateSuspiciousLocation', {
        component: 'minecraft:behavior.investigate_suspicious_location',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3
        })
    });

    // 51. Axolotl Play Dead
    registry.register('AxolotlPlayDeadGoal', {
        component: 'minecraft:behavior.play_dead',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    // 52. Spells & Charge Attacks
    registry.register('SpellcasterUseSpellGoal', {
        component: 'minecraft:behavior.cast_spell',
        aliases: [
            'UseSpellGoal',
            'EvokerAttackSpellGoal',
            'EvokerSummonSpellGoal',
            'EvokerWololoSpellGoal',
            'SpellcastingIllagerEntity.CastSpellGoal',
            'SpellcasterIllager'
        ],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2
        })
    });

    registry.register('VexChargeAttackGoal', {
        component: 'minecraft:behavior.charge_attack',
        aliases: ['VexEntity.ChargeTargetGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2
        })
    });

    // 53. Climb & Hide
    registry.register('SpiderClimbGoal', {
        component: 'minecraft:behavior.climb',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1
        })
    });

    registry.register('SilverfishMergeWithStoneGoal', {
        component: 'minecraft:behavior.hide',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4
        })
    });

    // 54. Pufferfish / Guardian / Phantom
    registry.register('GuardianAttackGoal', {
        component: 'minecraft:behavior.guardian_attack',
        aliases: ['ElderGuardianAttackGoal', 'GuardianEntity.FireBeamGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2
        })
    });

    registry.register('PhantomAttackStrategyGoal', {
        component: 'minecraft:behavior.phantom_attack',
        aliases: ['PhantomSweepAttackGoal', 'PhantomEntity.StartAttackGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2
        })
    });

    registry.register('PufferfishInflateGoal', {
        component: 'minecraft:behavior.pufferfish_attack',
        aliases: ['PufferfishEntity.InflateGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2
        })
    });

    // 55. Drink Potion / Barter
    registry.register('WitchConsumePotionGoal', {
        component: 'minecraft:behavior.drink_potion',
        aliases: ['WitchDrinkPotionGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2
        })
    });

    registry.register('PiglinBarter', {
        component: 'minecraft:behavior.barter',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4
        })
    });

    // 56. Bee Hive
    registry.register('BeeEnterHiveGoal', {
        component: 'minecraft:behavior.enter_block',
        aliases: ['BeeEntity.EnterHiveGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3
        })
    });

    registry.register('FrogTongueGoal', {
        component: 'minecraft:behavior.swallow',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2
        })
    });

    // 57. Use Item
    registry.register('UseItemGoal', {
        component: 'minecraft:behavior.use_item',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3
        })
    });

    // =========================================================================
    // ALEX'S MOBS & EXTENDED FORGE / FABRIC AI GOAL REGISTRATIONS
    // =========================================================================
    registry.register('AnimalAIFindWater', {
        component: 'minecraft:behavior.move_to_water',
        aliases: ['AnimalAIFindWaterLava', 'BoneSerpentAIFindLava'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            search_range: 16,
            speed_multiplier: 1.0
        })
    });

    registry.register('AnimalAILeaveWater', {
        component: 'minecraft:behavior.move_to_land',
        aliases: ['AnimalAILeaveWaterLava'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            search_range: 12,
            speed_multiplier: 1.0
        })
    });

    registry.register('AnimalAIRandomSwimming', {
        component: 'minecraft:behavior.random_swim',
        aliases: ['SemiAquaticAIRandomSwimming', 'LavaAndWaterAIRandomSwimming', 'LaviathanAIRandomSwimming', 'CrocodileAIRandomSwimming', 'WarpedToadAIRandomSwimming', 'AnimalAISwimBottom', 'AnimalAIWadeSwimming'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3,
            speed_multiplier: 1.0,
            interval: 20
        })
    });

    registry.register('BottomFeederAIWander', {
        component: 'minecraft:behavior.random_stroll',
        aliases: ['AnimalAIWanderRanged', 'HummingbirdAIWander'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 0.8) : 0.8
        })
    });

    registry.register('AnimalAIMeleeNearby', {
        component: 'minecraft:behavior.melee_attack',
        aliases: ['BlueJayAIMelee', 'BunfungusAIMelee', 'CaimanAIMelee', 'CapuchinAIMelee', 'CrocodileAIMelee', 'CrowAIMelee', 'FroststalkerAIMelee', 'KangarooAIMelee', 'MudskipperAIAttack', 'OrcaAIMeleeJump', 'RockyRollerAIMelee', 'SnowLeopardAIMelee', 'TarantulaHawkAIMelee', 'TigerAIMelee', 'BoneSerpentAIMeleeJump'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.25) : 1.25,
            track_target: true
        })
    });

    registry.register('CapuchinAIRangedAttack', {
        component: 'minecraft:behavior.ranged_attack',
        aliases: ['StraddlerAIShoot', 'MimiCubeAIRangedAttack'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            speed_multiplier: 1.1,
            attack_interval: 25,
            attack_radius: 12.0
        })
    });

    registry.register('EntityAINearestTarget3D', {
        component: 'minecraft:behavior.nearest_attackable_target',
        aliases: ['CapuchinAITargetBalloons', 'KomodoDragonAITargetHurtAndBabies', 'RattlesnakeShortDistanceTarget'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            entity_types: [{ filters: { test: 'is_family', subject: 'other', value: 'player' } }],
            must_see: true
        })
    });

    registry.register('AnimalAIHurtByTargetNotBaby', {
        component: 'minecraft:behavior.hurt_by_target',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1,
            hurt_owner: false
        })
    });

    registry.register('AnimalAIHerdPanic', {
        component: 'minecraft:behavior.panic',
        aliases: ['AnimalAIPanicBaby', 'AnimalAIFleeAdult', 'AnimalAIFleeLight', 'ShoebillAIFlightFlee'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 1,
            speed_multiplier: rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.35) : 1.35
        })
    });

    registry.register('AnimalAIFollowParentRanged', {
        component: 'minecraft:behavior.follow_parent',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4,
            speed_multiplier: 1.1
        })
    });

    registry.register('AnimalAITemptDistance', {
        component: 'minecraft:behavior.tempt',
        aliases: ['TameableAITempt', 'FlyingAITempt', 'MungusAITemptMushroom'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3,
            speed_multiplier: 1.1,
            items: ['minecraft:wheat', 'minecraft:sweet_berries']
        })
    });

    registry.register('AnimalAILeapRandomly', {
        component: 'minecraft:behavior.leap_at_target',
        aliases: ['BoneSerpentAIJump', 'OrcaAIJump'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            speed_multiplier: 1.2,
            yd: 0.4
        })
    });

    registry.register('ElephantAIFollowCaravan', {
        component: 'minecraft:behavior.follow_caravan',
        aliases: ['GorillaAIFollowCaravan', 'LeafcutterAntAIFollowCaravan', 'CosmicCodAIFollowLeader', 'FroststalkerAIFollowLeader'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3,
            speed_multiplier: 1.05
        })
    });

    registry.register('TameableAIFollowOwner', {
        component: 'minecraft:behavior.follow_owner',
        aliases: ['TameableAIFollowOwnerWater', 'CrowAIFollowOwner', 'FlyingAIFollowOwner'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 2,
            speed_multiplier: 1.2,
            start_distance: 10,
            stop_distance: 2
        })
    });

    registry.register('CreatureAITargetItems', {
        component: 'minecraft:behavior.pickup_items',
        aliases: ['FlyingAITargetDroppedItems', 'EndergradeAITargetItems', 'SealAIDiveForItems', 'PlatypusAIDigForItems', 'AnimalAILootChests', 'SeagullAIStealFromPlayers'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4,
            max_dist: 16,
            goal_radius: 2.0,
            speed_multiplier: 1.0
        })
    });

    registry.register('AnteaterAIRaidNest', {
        component: 'minecraft:behavior.eat_block',
        aliases: ['ElephantAIForageLeaves', 'GorillaAIForageLeaves', 'LeafcutterAntAIForageLeaves', 'GrizzlyBearAIBeehive', 'MantisShrimpAIBreakBlocks', 'EndergradeAIBreakFlowers', 'HummingbirdAIPollinate'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4,
            speed_multiplier: 1.0
        })
    });

    registry.register('BunfungusAIBeg', {
        component: 'minecraft:behavior.beg',
        aliases: ['JerboaAIBeg', 'RaccoonAIBeg'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4,
            look_distance: 8.0,
            items: ['minecraft:wheat', 'minecraft:apple']
        })
    });

    registry.register('KomodoDragonAIBreed', {
        component: 'minecraft:behavior.breed',
        aliases: ['TriopsBreedGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3,
            speed_multiplier: 1.0
        })
    });

    registry.register('CrocodileLayEggGoal', {
        component: 'minecraft:behavior.lay_egg',
        aliases: ['CaimanLayEggGoal', 'PlatypusLayEggGoal', 'TerrapinLayEggGoal', 'TriopsLayEggGoal'],
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 3,
            speed_multiplier: 1.0
        })
    });

    registry.register('CrowAICircleCrops', {
        component: 'minecraft:behavior.circle_around_anchor',
        mapParams: (rawArgs, priority) => ({
            priority: priority ?? 4,
            radius_range: [5, 10],
            height_offset_range: [3, 6]
        })
    });


    // =========================================================================
    // PARSER & CONVERTER CORE
    // =========================================================================

    class BehaviorAnalyzer {
        /**
         * Access the global GoalRegistry to register custom definitions or aliases.
         */
        static get registry() {
            return registry;
        }

        /**
         * Analyzes Java source code string (Forge or Fabric) and extracts registered goals.
         * Handles both:
         *   goalSelector.addGoal(priority, new SomeGoal(...))
         *   targetSelector.addGoal(...)
         *   goalSelector.add(priority, new SomeGoal(...))
         *   targetSelector.add(...)
         * 
         * @param {string} sourceCode 
         * @returns {Array<{ priority: number, selector: string, goalClass: string, rawArgs: Array, bedrockComponent: string, bedrockParams: object }>}
         */
        static parseJavaSource(sourceCode) {
            if (!sourceCode || typeof sourceCode !== 'string') return [];

            const goals = [];

            // Remove comments to prevent false matches
            const cleanCode = sourceCode
                .replace(/\/\*[\s\S]*?\*\//g, '')
                .replace(/\/\/.*/g, '');

            // Unified regex matching:
            // (goalSelector|targetSelector)\.(addGoal|add)\s*\(\s*([0-9]+)\s*,\s*new\s+([A-Za-z0-9_$.]+)(?:<[^>]*>)?\s*\(([\s\S]*?)\)\s*\);
            const goalRegex = /(?:this\.)?(goalSelector|targetSelector)\s*\.\s*(addGoal|add)\s*\(\s*([0-9]+)\s*,\s*new\s+([A-Za-z0-9_$.]+)(?:<[^>]*>)?\s*\(([\s\S]*?)\)\s*\)/g;

            let match;
            while ((match = goalRegex.exec(cleanCode)) !== null) {
                const selector = match[1]; // goalSelector or targetSelector
                const priority = parseInt(match[3], 10);
                const fullClassName = match[4];
                const rawArgsStr = match[5].trim();

                const simpleName = fullClassName.split('.').pop().split('$').pop();
                const rawArgs = this.splitArguments(rawArgsStr);

                const mapped = this.mapGoal(fullClassName, priority, rawArgs, selector);
                goals.push({
                    selector,
                    priority,
                    goalClass: simpleName,
                    rawArgs,
                    bedrockComponent: mapped ? mapped.component : null,
                    bedrockParams: mapped ? mapped.params : null
                });
            }

            // Also check for custom Goal class implementations in the source code
            if (cleanCode.includes('extends Goal') || cleanCode.includes('implements Goal')) {
                const customGoals = this.analyzeCustomGoalSubclasses(cleanCode);
                goals.push(...customGoals);
            }

            // Extract attributes from createAttributes() in Java source (Forge & Fabric)
            const attributes = {};
            const attrRegex = /(?:Attributes|EntityAttributes)\.(MOVEMENT_SPEED|MAX_HEALTH|ATTACK_DAMAGE|FOLLOW_RANGE|ATTACK_KNOCKBACK|KNOCKBACK_RESISTANCE|ARMOR|FLYING_SPEED|GENERIC_MOVEMENT_SPEED|GENERIC_MAX_HEALTH|GENERIC_ATTACK_DAMAGE|GENERIC_FOLLOW_RANGE|GENERIC_KNOCKBACK_RESISTANCE|GENERIC_ATTACK_KNOCKBACK|GENERIC_ARMOR|GENERIC_FLYING_SPEED)\s*,\s*([0-9.]+)[fFdD]?/gi;
            let am;
            while ((am = attrRegex.exec(cleanCode)) !== null) {
                const rawName = am[1].toLowerCase();
                const val = parseFloat(am[2]);
                if (!isNaN(val)) {
                    if (rawName.includes('speed') && !rawName.includes('flying')) attributes.speed = val;
                    else if (rawName.includes('flying')) attributes.flyingSpeed = val;
                    else if (rawName.includes('health')) attributes.health = val;
                    else if (rawName.includes('damage')) attributes.attack = val;
                    else if (rawName.includes('follow')) attributes.followRange = val;
                    else if (rawName.includes('knockback_res')) attributes.knockbackResistance = val;
                    else if (rawName.includes('knockback')) attributes.knockback = val;
                    else if (rawName.includes('armor')) attributes.armor = val;
                }
            }
            goals.attributes = attributes;

            return goals;
        }

        /**
         * Safely splits comma-separated argument strings while respecting nested parentheses.
         */
        static splitArguments(argStr) {
            if (!argStr) return [];
            const args = [];
            let current = '';
            let depth = 0;

            for (let i = 0; i < argStr.length; i++) {
                const c = argStr[i];
                if (c === '(' || c === '[' || c === '{' || c === '<') {
                    depth++;
                    current += c;
                } else if (c === ')' || c === ']' || c === '}' || c === '>') {
                    depth--;
                    current += c;
                } else if (c === ',' && depth === 0) {
                    args.push(current.trim());
                    current = '';
                } else {
                    current += c;
                }
            }
            if (current.trim()) {
                args.push(current.trim());
            }

            // Clean up typed parameters (e.g. 1.2F -> 1.2, Player.class -> Player)
            return args.map(arg => {
                const a = arg.trim();
                if (/^-?[0-9]+(?:\.[0-9]+)?[fFdDL]?$/.test(a)) {
                    return parseFloat(a.replace(/[fFdDL]$/i, ''));
                }
                if (a === 'true') return true;
                if (a === 'false') return false;
                return a;
            });
        }

        /**
         * Maps a single Forge or Fabric goal to Bedrock behavior pack format.
         */
        static mapGoal(className, priority, rawArgs = [], selector = 'goalSelector') {
            const def = registry.get(className);
            if (!def) {
                // Fallback heuristic if unknown goal name
                return this.heuristicFallback(className, priority, rawArgs, selector);
            }

            const params = def.mapParams(rawArgs, priority);
            return {
                component: def.component,
                params: params
            };
        }

        /**
         * Heuristic fallback for custom or unmapped Goal classes based on naming conventions.
         */
        static heuristicFallback(className, priority, rawArgs, selector = 'goalSelector') {
            const lower = (className || '').toLowerCase();
            let comp = null;
            let params = { priority: priority ?? 5 };

            if (selector === 'targetSelector' || lower.includes('target') || lower.includes('nearest') || lower.includes('hunt') || lower.includes('attacknear')) {
                if (lower.includes('hurt') || priority === 1) {
                    comp = 'minecraft:behavior.hurt_by_target';
                    params.hurt_owner = false;
                } else {
                    comp = 'minecraft:behavior.nearest_attackable_target';
                    params.entity_types = [{ filters: { test: 'is_family', subject: 'other', value: 'player' } }];
                    params.must_see = true;
                }
            } else if (lower.includes('attack') || lower.includes('melee') || lower.includes('tackle') || lower.includes('charge') || lower.includes('jostle') || lower.includes('drop')) {
                comp = 'minecraft:behavior.melee_attack';
                params.speed_multiplier = rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.2) : 1.2;
            } else if (lower.includes('ranged') || lower.includes('shoot') || lower.includes('bow') || lower.includes('spit')) {
                comp = 'minecraft:behavior.ranged_attack';
                params.speed_multiplier = 1.0;
                params.attack_interval = 20;
                params.attack_radius = 15.0;
            } else if (lower.includes('leavewater')) {
                comp = 'minecraft:behavior.move_to_land';
                params.search_range = 12;
            } else if (lower.includes('findwater') || lower.includes('enterwater')) {
                comp = 'minecraft:behavior.move_to_water';
                params.search_range = 16;
            } else if (lower.includes('swim') || lower.includes('water') || lower.includes('lava') || lower.includes('dive') || lower.includes('sink') || lower.includes('bottom') || lower.includes('wade')) {
                comp = 'minecraft:behavior.random_swim';
                params.speed_multiplier = 1.0;
            } else if (lower.includes('fly') || lower.includes('hover') || lower.includes('glide') || lower.includes('circle')) {
                comp = 'minecraft:behavior.flying_random_stroll';
                params.speed_multiplier = 1.0;
            } else if (lower.includes('stroll') || lower.includes('wander') || lower.includes('walk') || lower.includes('waddle') || lower.includes('idle')) {
                comp = 'minecraft:behavior.random_stroll';
                params.speed_multiplier = rawArgs[1] !== undefined ? parseNum(rawArgs[1], 1.0) : 1.0;
            } else if (lower.includes('look')) {
                comp = 'minecraft:behavior.look_at_player';
                params.target_distance = 8.0;
            } else if (lower.includes('panic') || lower.includes('flee') || lower.includes('escape') || lower.includes('scatter')) {
                comp = 'minecraft:behavior.panic';
                params.speed_multiplier = 1.35;
            } else if (lower.includes('tempt')) {
                comp = 'minecraft:behavior.tempt';
                params.items = ['minecraft:wheat'];
                params.speed_multiplier = 1.2;
            } else if (lower.includes('breed') || lower.includes('mate')) {
                comp = 'minecraft:behavior.breed';
                params.speed_multiplier = 1.0;
            } else if (lower.includes('egg')) {
                comp = 'minecraft:behavior.lay_egg';
                params.speed_multiplier = 1.0;
            } else if (lower.includes('beg')) {
                comp = 'minecraft:behavior.beg';
                params.look_distance = 8.0;
            } else if (lower.includes('caravan') || lower.includes('leader')) {
                comp = 'minecraft:behavior.follow_caravan';
                params.speed_multiplier = 1.1;
            } else if (lower.includes('followowner') || lower.includes('follow_owner')) {
                comp = 'minecraft:behavior.follow_owner';
                params.speed_multiplier = 1.2;
            } else if (lower.includes('follow')) {
                comp = 'minecraft:behavior.follow_parent';
                params.speed_multiplier = 1.1;
            } else if (lower.includes('leap') || lower.includes('jump')) {
                comp = 'minecraft:behavior.leap_at_target';
                params.speed_multiplier = 1.2;
            } else if (lower.includes('forage') || lower.includes('raid') || lower.includes('eat') || lower.includes('break') || lower.includes('pollinate') || lower.includes('beehive')) {
                comp = 'minecraft:behavior.eat_block';
                params.speed_multiplier = 1.0;
            } else if (lower.includes('pickup') || lower.includes('steal') || lower.includes('loot') || lower.includes('wash') || lower.includes('dig')) {
                comp = 'minecraft:behavior.pickup_items';
                params.max_dist = 16;
            } else if (lower.includes('ride')) {
                comp = 'minecraft:behavior.mount_pathing';
                params.speed_multiplier = 1.2;
            } else {
                return null;
            }

            return { component: comp, params };
        }

        /**
         * Analyzes custom subclasses of Goal based on method call heuristics.
         */
        static analyzeCustomGoalSubclasses(sourceCode) {
            const detected = [];
            if (/doHurtTarget\s*\(/.test(sourceCode)) {
                detected.push({
                    selector: 'goalSelector',
                    priority: 2,
                    goalClass: 'CustomMeleeGoal',
                    rawArgs: [],
                    bedrockComponent: 'minecraft:behavior.melee_attack',
                    bedrockParams: { priority: 2, speed_multiplier: 1.25 }
                });
            }
            if (/performRangedAttack\s*\(/.test(sourceCode)) {
                detected.push({
                    selector: 'goalSelector',
                    priority: 2,
                    goalClass: 'CustomRangedGoal',
                    rawArgs: [],
                    bedrockComponent: 'minecraft:behavior.ranged_attack',
                    bedrockParams: { priority: 2, speed_multiplier: 1.0, attack_radius: 16.0 }
                });
            }
            if (/getLookControl\(\)\.setLookAt\s*\(/.test(sourceCode)) {
                detected.push({
                    selector: 'goalSelector',
                    priority: 6,
                    goalClass: 'CustomLookGoal',
                    rawArgs: [],
                    bedrockComponent: 'minecraft:behavior.look_at_entity',
                    bedrockParams: { priority: 6, target_distance: 8.0 }
                });
            }
            if (/setFlags\s*\([^)]*Flag\.JUMP/.test(sourceCode) || /jumpFromGround\s*\(/.test(sourceCode)) {
                detected.push({
                    selector: 'goalSelector',
                    priority: 3,
                    goalClass: 'CustomJumpGoal',
                    rawArgs: [],
                    bedrockComponent: 'minecraft:behavior.jump_to_block',
                    bedrockParams: { priority: 3 }
                });
            }
            if (/setFlags\s*\([^)]*Flag\.TARGET/.test(sourceCode) || /setTarget\s*\(/.test(sourceCode) || /getNearestPlayer\s*\(/.test(sourceCode)) {
                detected.push({
                    selector: 'targetSelector',
                    priority: 1,
                    goalClass: 'CustomTargetGoal',
                    rawArgs: [],
                    bedrockComponent: 'minecraft:behavior.nearest_attackable_target',
                    bedrockParams: {
                        priority: 1,
                        entity_types: [{ filters: { test: 'is_family', subject: 'other', value: 'player' } }],
                        must_see: true
                    }
                });
            }
            if (/getNavigation\(\)\.moveTo\s*\(/.test(sourceCode)) {
                detected.push({
                    selector: 'goalSelector',
                    priority: 4,
                    goalClass: 'CustomMoveGoal',
                    rawArgs: [],
                    bedrockComponent: 'minecraft:behavior.move_towards_target',
                    bedrockParams: { priority: 4, speed_multiplier: 1.0, within_radius: 16.0 }
                });
            }
            return detected;
        }

        /**
         * Disassembles and inspects JVM bytecode (.class) for entity goal registrations.
         * Looks for calls to GoalSelector.addGoal(IL...Goal;)V or GoalSelector.add(IL...Goal;)V.
         * 
         * @param {Uint8Array} classBytes 
         * @returns {Array} List of mapped goals
         */
        static parseClassBytecode(classBytes) {
            const u8 = classBytes instanceof Uint8Array ? classBytes : new Uint8Array(classBytes);
            if (u8.byteLength < 10) return [];

            const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
            if (view.getUint32(0) !== 0xCAFEBABE) return [];

            const cpCount = view.getUint16(8);
            const cp = new Array(cpCount);
            const cpTags = new Uint8Array(cpCount);
            let offset = 10;
            const textDecoder = new TextDecoder('utf-8');

            for (let i = 1; i < cpCount; i++) {
                const tag = view.getUint8(offset++);
                cpTags[i] = tag;
                if (tag === 1) { // Utf8
                    const len = view.getUint16(offset);
                    offset += 2;
                    cp[i] = textDecoder.decode(new Uint8Array(u8.buffer, u8.byteOffset + offset, len));
                    offset += len;
                } else if (tag === 3) { // Integer
                    cp[i] = view.getInt32(offset);
                    offset += 4;
                } else if (tag === 4) { // Float
                    cp[i] = view.getFloat32(offset);
                    offset += 4;
                } else if (tag === 5) { // Long
                    const hi = view.getInt32(offset);
                    const lo = view.getUint32(offset + 4);
                    cp[i] = (hi * 4294967296) + lo;
                    offset += 8;
                    i++;
                } else if (tag === 6) { // Double
                    cp[i] = view.getFloat64(offset);
                    offset += 8;
                    i++;
                } else if (tag === 7 || tag === 8) { // Class / String
                    cp[i] = view.getUint16(offset);
                    offset += 2;
                } else if (tag === 9 || tag === 10 || tag === 11 || tag === 12) { // Fieldref, Methodref, InterfaceMethodref, NameAndType
                    cp[i] = [view.getUint16(offset), view.getUint16(offset + 2)];
                    offset += 4;
                } else if (tag === 15) {
                    offset += 3;
                } else if (tag === 16 || tag === 19 || tag === 20) {
                    offset += 2;
                } else if (tag === 17 || tag === 18) {
                    offset += 4;
                }
            }

            const resolveClassName = idx => {
                if (idx > 0 && idx < cpCount && cp[idx]) {
                    const sIdx = cp[idx];
                    return cp[sIdx] || '';
                }
                return '';
            };

            const resolveConstantValue = idx => {
                if (idx <= 0 || idx >= cpCount) return null;
                const tag = cpTags[idx];
                if (tag === 7) { // Class
                    const full = resolveClassName(idx);
                    return full.split('/').pop().split('$').pop();
                }
                if (tag === 8) { // String
                    const sIdx = cp[idx];
                    return cp[sIdx] || '';
                }
                return cp[idx];
            };

            const resolveMethod = mIdx => {
                const arr = cp[mIdx];
                if (!arr || !Array.isArray(arr)) return { className: '', name: '', desc: '' };
                const cName = resolveClassName(arr[0]);
                const nat = cp[arr[1]];
                const mName = nat ? (cp[nat[0]] || '') : '';
                const mDesc = nat ? (cp[nat[1]] || '') : '';
                return { className: cName, name: mName, desc: mDesc };
            };

            const resolveField = fIdx => {
                const arr = cp[fIdx];
                if (!arr || !Array.isArray(arr)) return { className: '', name: '', desc: '' };
                const cName = resolveClassName(arr[0]);
                const nat = cp[arr[1]];
                const fName = nat ? (cp[nat[0]] || '') : '';
                const fDesc = nat ? (cp[nat[1]] || '') : '';
                return { className: cName, name: fName, desc: fDesc };
            };

            const accessFlags = view.getUint16(offset); offset += 2;
            const thisClassIdx = view.getUint16(offset); offset += 2;
            const superClassIdx = view.getUint16(offset); offset += 2;
            const thisClass = resolveClassName(thisClassIdx);
            const superClass = resolveClassName(superClassIdx);

            const interfacesCount = view.getUint16(offset); offset += 2;
            const interfaces = [];
            for (let i = 0; i < interfacesCount; i++) {
                const ifaceIdx = view.getUint16(offset); offset += 2;
                interfaces.push(resolveClassName(ifaceIdx));
            }

            const skipAttributes = () => {
                const attrCount = view.getUint16(offset); offset += 2;
                for (let a = 0; a < attrCount; a++) {
                    offset += 2;
                    const len = view.getUint32(offset); offset += 4;
                    offset += len;
                }
            };

            const fieldsCount = view.getUint16(offset); offset += 2;
            for (let f = 0; f < fieldsCount; f++) {
                offset += 6;
                skipAttributes();
            }

            const methodsCount = view.getUint16(offset); offset += 2;
            const goals = [];
            const attributes = {};
            let dimensions = null;
            let hasFlyingNav = false;
            let hasWaterNav = false;

            for (let m = 0; m < methodsCount; m++) {
                offset += 2; // access
                const mNameIdx = view.getUint16(offset); offset += 2;
                const mDescIdx = view.getUint16(offset); offset += 2;
                const mName = cp[mNameIdx] || '';
                const mDesc = cp[mDescIdx] || '';

                const attrCount = view.getUint16(offset); offset += 2;
                for (let a = 0; a < attrCount; a++) {
                    const aNameIdx = view.getUint16(offset); offset += 2;
                    const aLen = view.getUint32(offset); offset += 4;
                    const aName = cp[aNameIdx] || '';

                    if (aName === 'Code') {
                        offset += 4; // maxStack, maxLocals
                        const codeLen = view.getUint32(offset); offset += 4;
                        const code = new Uint8Array(u8.buffer, u8.byteOffset + offset, codeLen);
                        offset += codeLen;
                        const exCount = view.getUint16(offset); offset += 2;
                        offset += exCount * 8;
                        skipAttributes();

                        // 1. Scan methods that initialize entity attributes: createAttributes, createMobAttributes, m_217036_
                        if (mName === 'createAttributes' || mName === 'createMobAttributes' ||
                            mName === 'createLivingAttributes' || mName.startsWith('m_217036') ||
                            mDesc.includes('AttributeSupplier') || mDesc.includes('DefaultAttributeContainer')) {
                            let currentAttr = '';
                            for (let pc = 0; pc < code.length; pc++) {
                                const op = code[pc];
                                if (op === 0xb2) { // getstatic
                                    const fIdx = (code[++pc] << 8) | code[++pc];
                                    const fld = resolveField(fIdx);
                                    currentAttr = fld.name || '';
                                } else if (op === 0x14 || op === 0x13) { // ldc2_w or ldc_w
                                    const cIdx = (code[++pc] << 8) | code[++pc];
                                    const val = resolveConstantValue(cIdx);
                                    if (typeof val === 'number') {
                                        applyAttribute(currentAttr, val);
                                    }
                                } else if (op === 0x12) { // ldc
                                    const cIdx = code[++pc];
                                    const val = resolveConstantValue(cIdx);
                                    if (typeof val === 'number') {
                                        applyAttribute(currentAttr, val);
                                    }
                                } else if (op === 0x0e) { // dconst_0
                                    applyAttribute(currentAttr, 0.0);
                                } else if (op === 0x0f) { // dconst_1
                                    applyAttribute(currentAttr, 1.0);
                                }
                            }
                        }

                        // 2. Scan methods for EntityType.Builder.sized(w, h) / m_20699_(FF) or EntityDimensions and Navigation
                        if (codeLen > 10) {
                            const numStack = [];
                            for (let pc = 0; pc < code.length; pc++) {
                                const op = code[pc];
                                if (op === 0xbb) { // new
                                    const cIdx = (code[++pc] << 8) | code[++pc];
                                    const cName = resolveClassName(cIdx).toLowerCase();
                                    if (cName.includes('flyingpathnavigation') || cName.includes('flyingmovecontrol')) hasFlyingNav = true;
                                    else if (cName.includes('waterboundpathnavigation') || cName.includes('waterpathnavigation') || cName.includes('smoothswimmingmovecontrol')) hasWaterNav = true;
                                } else if (op === 0x12) {
                                    const cIdx = code[++pc];
                                    const val = resolveConstantValue(cIdx);
                                    if (typeof val === 'number') numStack.push(val);
                                } else if (op === 0x13 || op === 0x14) {
                                    const cIdx = (code[++pc] << 8) | code[++pc];
                                    const val = resolveConstantValue(cIdx);
                                    if (typeof val === 'number') numStack.push(val);
                                } else if (op === 0xb6 || op === 0xb8 || op === 0xb7) {
                                    const mIdx = (code[++pc] << 8) | code[++pc];
                                    const invoked = resolveMethod(mIdx);
                                    if (invoked) {
                                        const cLow = (invoked.className || '').toLowerCase();
                                        if (cLow.includes('flyingpathnavigation') || cLow.includes('flyingmovecontrol')) hasFlyingNav = true;
                                        else if (cLow.includes('waterboundpathnavigation') || cLow.includes('smoothswimmingmovecontrol')) hasWaterNav = true;

                                        if (invoked.name === 'm_20699_' || invoked.name === 'sized' ||
                                            (invoked.className.includes('EntityDimensions') && invoked.name === 'fixed')) {
                                            if (numStack.length >= 2) {
                                                const h = numStack.pop();
                                                const w = numStack.pop();
                                                if (typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0 && w < 20 && h < 20) {
                                                    dimensions = {
                                                        width: Math.round(w * 100) / 100,
                                                        height: Math.round(h * 100) / 100
                                                    };
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        // 3. Scan methods that initialize goals: registerGoals, initGoals, m_8099_, func_184651_r
                        if (mName === 'registerGoals' || mName === 'initGoals' ||
                            mName.startsWith('m_8099') || mName.startsWith('func_184651') ||
                            mDesc.includes('GoalSelector') || codeLen > 20) {
                            const found = this.scanBytecodeForGoals(code, cp, cpTags, resolveClassName, resolveMethod, resolveConstantValue);
                            goals.push(...found);
                        }
                    } else {
                        offset += aLen;
                    }
                }
            }

            function applyAttribute(attrName, numVal) {
                if (!attrName || typeof numVal !== 'number' || isNaN(numVal)) return;
                const rounded = Math.round(numVal * 1000) / 1000;
                if (attrName.includes('f_22276_') || /max_health/i.test(attrName)) {
                    attributes.health = rounded;
                } else if (attrName.includes('f_22279_') || /movement_speed/i.test(attrName)) {
                    attributes.speed = rounded;
                } else if (attrName.includes('f_22281_') || /attack_damage/i.test(attrName)) {
                    attributes.attack = rounded;
                } else if (attrName.includes('f_22277_') || /follow_range/i.test(attrName)) {
                    attributes.followRange = rounded;
                } else if (attrName.includes('f_22282_') || /attack_knockback/i.test(attrName)) {
                    attributes.knockback = rounded;
                } else if (attrName.includes('f_22278_') || /knockback_resistance/i.test(attrName)) {
                    attributes.knockbackResistance = rounded;
                } else if (attrName.includes('f_22280_') || /flying_speed/i.test(attrName)) {
                    attributes.flyingSpeed = rounded;
                } else if (attrName.includes('f_22284_') || /armor/i.test(attrName)) {
                    attributes.armor = rounded;
                }
            }

            goals.thisClass = thisClass;
            goals.superClass = superClass;
            goals.interfaces = interfaces;
            goals.hasFlyingNavigation = hasFlyingNav;
            goals.hasWaterNavigation = hasWaterNav;
            goals.attributes = attributes;
            if (dimensions) goals.dimensions = dimensions;
            return goals;
        }

        /**
         * Scans method bytecode opcodes for GoalSelector.addGoal / add invocations.
         */
        static scanBytecodeForGoals(code, cp, cpTags, resolveClassName, resolveMethod, resolveConstantValue) {
            const found = [];
            const stack = [];

            for (let pc = 0; pc < code.length; pc++) {
                const op = code[pc];

                // Constant pushes
                if (op >= 0x02 && op <= 0x08) { // iconst_m1 to iconst_5
                    stack.push(op - 0x03);
                } else if (op === 0x10) { // bipush
                    stack.push(code[++pc]);
                } else if (op === 0x11) { // sipush
                    const v = (code[++pc] << 8) | code[++pc];
                    stack.push(v);
                } else if (op === 0x12) { // ldc
                    const idx = code[++pc];
                    stack.push(resolveConstantValue ? resolveConstantValue(idx) : cp[idx]);
                } else if (op === 0x13 || op === 0x14) { // ldc_w, ldc2_w
                    const idx = (code[++pc] << 8) | code[++pc];
                    stack.push(resolveConstantValue ? resolveConstantValue(idx) : cp[idx]);
                } else if (op >= 0x0b && op <= 0x0d) { // fconst_0 to fconst_2
                    stack.push(op - 0x0b);
                } else if (op >= 0x0e && op <= 0x0f) { // dconst_0, dconst_1
                    stack.push(op - 0x0e);
                } else if (op === 0x2a) { // aload_0 (this reference)
                    stack.push('this');
                } else if (op >= 0x2b && op <= 0x2d) { // aload_1 .. aload_3
                    stack.push('arg');
                } else if (op >= 0x15 && op <= 0x19) { // iload, lload, fload, dload, aload
                    pc++;
                    stack.push('local');
                } else if (op >= 0x36 && op <= 0x3a) { // istore .. astore
                    pc++;
                    stack.pop();
                } else if (op >= 0x3b && op <= 0x4e) { // istore_0 .. astore_3
                    stack.pop();
                } else if (op === 0x59) { // dup
                    if (stack.length > 0) {
                        stack.push(stack[stack.length - 1]);
                    }
                } else if (op === 0x57) { // pop
                    stack.pop();
                } else if (op === 0x58) { // pop2
                    stack.pop();
                    stack.pop();
                } else if (op === 0xb2) { // getstatic
                    pc += 2;
                    stack.push('static');
                } else if (op === 0xb3) { // putstatic
                    pc += 2;
                    stack.pop();
                } else if (op === 0xb4) { // getfield
                    const fIdx = (code[++pc] << 8) | code[++pc];
                    stack.pop(); // pop objectref
                    // Determine if this is goalSelector or targetSelector
                    let fName = 'goalSelector';
                    if (fIdx > 0 && fIdx < cp.length && Array.isArray(cp[fIdx])) {
                        const nat = cp[cp[fIdx][1]];
                        fName = nat ? (cp[nat[0]] || 'goalSelector') : 'goalSelector';
                    }
                    if (fName.includes('21346') || /target/i.test(fName)) {
                        fName = 'targetSelector';
                    }
                    stack.push({ isSelector: true, name: fName });
                } else if (op === 0xb5) { // putfield
                    pc += 2;
                    stack.pop();
                    stack.pop();
                } else if (op === 0x84) { // iinc
                    pc += 2;
                } else if (op === 0xbb) { // new <class>
                    const cIdx = (code[++pc] << 8) | code[++pc];
                    const className = resolveClassName(cIdx);
                    stack.push({ isNew: true, className });
                } else if (op === 0xbc) { // newarray
                    pc += 1;
                } else if (op === 0xbd) { // anewarray
                    pc += 2;
                } else if (op === 0xb7) { // invokespecial (constructor)
                    const mIdx = (code[++pc] << 8) | code[++pc];
                    const method = resolveMethod(mIdx);
                    if (method && method.name === '<init>') {
                        const rawClass = method.className.split('/').pop();
                        const parts = rawClass.split('$');
                        let simpleName = parts.pop();
                        if (/^\d+$/.test(simpleName)) {
                            simpleName = rawClass;
                        }
                        // Find the corresponding 'new' on stack
                        const args = [];
                        while (stack.length > 0) {
                            const top = stack.pop();
                            if (top && top.isNew && (top.className === method.className || top.className.endsWith('/' + rawClass) || top.className.endsWith('/' + simpleName) || top.className === simpleName || top.className === rawClass)) {
                                if (stack.length > 0 && stack[stack.length - 1] && stack[stack.length - 1].isNew &&
                                    (stack[stack.length - 1].className === method.className || stack[stack.length - 1].className.endsWith('/' + rawClass) || stack[stack.length - 1].className.endsWith('/' + simpleName) || stack[stack.length - 1].className === simpleName || stack[stack.length - 1].className === rawClass)) {
                                    stack.pop();
                                }
                                stack.push({ isInstantiatedGoal: true, className: simpleName, args: args.reverse() });
                                break;
                            }
                            args.push(top);
                        }
                    }
                } else if (op === 0xb8) { // invokestatic
                    pc += 2;
                } else if (op === 0xb6 || op === 0xb9) { // invokevirtual / invokeinterface
                    const mIdx = (code[++pc] << 8) | code[++pc];
                    if (op === 0xb9) pc += 2; // skip count, 0
                    const method = resolveMethod(mIdx);

                    // Look for addGoal(int, Goal) or add(int, Goal)
                    if (method && (method.name === 'addGoal' || method.name === 'add' || method.name === 'm_25352_')) {
                        const top1 = stack.pop();
                        const top2 = stack.pop();
                        const top3 = stack.pop();

                        let goalObj = top1;
                        let priorityVal = top2;
                        let selectorObj = top3;

                        // Resilient check in case operands are ordered differently
                        if (top1 && !top1.isInstantiatedGoal && top2 && top2.isInstantiatedGoal) {
                            goalObj = top2;
                            priorityVal = top1;
                        }

                        const priority = typeof priorityVal === 'number' ? priorityVal : 0;
                        const selectorName = (selectorObj && selectorObj.name) ? selectorObj.name : 'goalSelector';

                        if (goalObj && goalObj.isInstantiatedGoal) {
                            const mapped = this.mapGoal(goalObj.className, priority, goalObj.args || [], selectorName);
                            found.push({
                                selector: selectorName,
                                priority: priority,
                                goalClass: goalObj.className,
                                rawArgs: goalObj.args || [],
                                bedrockComponent: mapped ? mapped.component : null,
                                bedrockParams: mapped ? mapped.params : null
                            });
                        }
                    }
                } else if (op === 0xc0 || op === 0xc1) { // checkcast, instanceof
                    pc += 2;
                } else if (op === 0xc5) { // multianewarray
                    pc += 3;
                } else if (op >= 0x99 && op <= 0xa8) { // ifeq..if_acmpne, goto, jsr
                    pc += 2;
                } else if (op === 0xc6 || op === 0xc7) { // ifnull, ifnonnull
                    pc += 2;
                } else if (op === 0xc8 || op === 0xc9) { // goto_w, jsr_w
                    pc += 4;
                } else if (op === 0xba) { // invokedynamic
                    pc += 4;
                }
            }

            return found;
        }

        /**
         * Returns canonical vanilla Minecraft behavior components for mobs extending standard vanilla entity classes.
         */
        static getVanillaMobGoals(superClassName) {
            if (!superClassName) return null;
            const simple = superClassName.split('/').pop().split('$').pop().toLowerCase();
            const simpleClean = simple.replace(/[^a-z0-9]/g, '');

            if (simple === 'polarbear' || simple === 'polar_bear' || simpleClean === 'polarbear') {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.hurt_by_target': { priority: 1 },
                    'minecraft:behavior.melee_attack': { priority: 2, speed_multiplier: 1.25, track_target: true },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.4 },
                    'minecraft:behavior.follow_parent': { priority: 2, speed_multiplier: 1.25 },
                    'minecraft:behavior.random_stroll': { priority: 5, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 6, target_distance: 8.0 },
                    'minecraft:behavior.random_look_around': { priority: 7 },
                    'minecraft:behavior.nearest_attackable_target': {
                        priority: 2,
                        entity_types: [{ filters: { test: 'is_family', subject: 'other', value: 'player' } }],
                        must_see: true
                    }
                };
            }
            if (simple === 'cow' || simple === 'mooshroom') {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.25 },
                    'minecraft:behavior.breed': { priority: 2, speed_multiplier: 1.0 },
                    'minecraft:behavior.tempt': { priority: 3, speed_multiplier: 1.25, items: ['wheat'] },
                    'minecraft:behavior.follow_parent': { priority: 4, speed_multiplier: 1.25 },
                    'minecraft:behavior.random_stroll': { priority: 5, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 6, target_distance: 6.0 },
                    'minecraft:behavior.random_look_around': { priority: 7 }
                };
            }
            if (simple === 'sheep') {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.25 },
                    'minecraft:behavior.breed': { priority: 2, speed_multiplier: 1.0 },
                    'minecraft:behavior.tempt': { priority: 3, speed_multiplier: 1.1, items: ['wheat'] },
                    'minecraft:behavior.follow_parent': { priority: 4, speed_multiplier: 1.1 },
                    'minecraft:behavior.eat_block': { priority: 5 },
                    'minecraft:behavior.random_stroll': { priority: 6, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 7, target_distance: 6.0 },
                    'minecraft:behavior.random_look_around': { priority: 8 }
                };
            }
            if (simple === 'pig') {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.25 },
                    'minecraft:behavior.breed': { priority: 2, speed_multiplier: 1.0 },
                    'minecraft:behavior.tempt': { priority: 3, speed_multiplier: 1.2, items: ['carrot', 'potato', 'beetroot'] },
                    'minecraft:behavior.follow_parent': { priority: 4, speed_multiplier: 1.1 },
                    'minecraft:behavior.random_stroll': { priority: 5, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 6, target_distance: 6.0 },
                    'minecraft:behavior.random_look_around': { priority: 7 }
                };
            }
            if (simple === 'chicken') {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.4 },
                    'minecraft:behavior.breed': { priority: 2, speed_multiplier: 1.0 },
                    'minecraft:behavior.tempt': { priority: 3, speed_multiplier: 1.0, items: ['wheat_seeds', 'beetroot_seeds', 'melon_seeds', 'pumpkin_seeds'] },
                    'minecraft:behavior.follow_parent': { priority: 4, speed_multiplier: 1.1 },
                    'minecraft:behavior.random_stroll': { priority: 5, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 6, target_distance: 6.0 },
                    'minecraft:behavior.random_look_around': { priority: 7 }
                };
            }
            if (simple === 'horse' || simple === 'donkey' || simple === 'mule' || simple === 'camel') {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.2 },
                    'minecraft:behavior.breed': { priority: 2, speed_multiplier: 1.0 },
                    'minecraft:behavior.tempt': { priority: 3, speed_multiplier: 1.2, items: ['golden_apple', 'enchanted_golden_apple', 'golden_carrot'] },
                    'minecraft:behavior.follow_parent': { priority: 4, speed_multiplier: 1.0 },
                    'minecraft:behavior.random_stroll': { priority: 6, speed_multiplier: 0.7 },
                    'minecraft:behavior.look_at_player': { priority: 7, target_distance: 6.0 },
                    'minecraft:behavior.random_look_around': { priority: 8 }
                };
            }
            if (simple === 'llama') {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.2 },
                    'minecraft:behavior.breed': { priority: 2, speed_multiplier: 1.0 },
                    'minecraft:behavior.tempt': { priority: 3, speed_multiplier: 1.25, items: ['hay_block'] },
                    'minecraft:behavior.follow_parent': { priority: 4, speed_multiplier: 1.0 },
                    'minecraft:behavior.random_stroll': { priority: 6, speed_multiplier: 0.7 },
                    'minecraft:behavior.look_at_player': { priority: 7, target_distance: 6.0 },
                    'minecraft:behavior.random_look_around': { priority: 8 }
                };
            }
            if (simple === 'rabbit') {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.4 },
                    'minecraft:behavior.avoid_mob_type': {
                        priority: 2,
                        entity_types: [
                            { filters: { test: 'is_family', subject: 'other', value: 'player' }, max_dist: 12.0 },
                            { filters: { test: 'is_family', subject: 'other', value: 'wolf' }, max_dist: 16.0 },
                            { filters: { test: 'is_family', subject: 'other', value: 'monster' }, max_dist: 12.0 }
                        ],
                        walk_speed_multiplier: 1.3,
                        sprint_speed_multiplier: 1.6
                    },
                    'minecraft:behavior.tempt': { priority: 3, speed_multiplier: 1.0, items: ['carrot', 'golden_carrot'] },
                    'minecraft:behavior.breed': { priority: 4, speed_multiplier: 1.0 },
                    'minecraft:behavior.follow_parent': { priority: 5, speed_multiplier: 1.1 },
                    'minecraft:behavior.eat_block': { priority: 5 },
                    'minecraft:behavior.random_stroll': { priority: 6, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 7, target_distance: 8.0 }
                };
            }
            if (simple === 'goat') {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.ram_attack': { priority: 1, ram_speed: 1.5 },
                    'minecraft:behavior.jump_to_block': { priority: 2 },
                    'minecraft:behavior.tempt': { priority: 3, speed_multiplier: 1.0, items: ['wheat'] },
                    'minecraft:behavior.breed': { priority: 4, speed_multiplier: 1.0 },
                    'minecraft:behavior.follow_parent': { priority: 5, speed_multiplier: 1.1 },
                    'minecraft:behavior.random_stroll': { priority: 6, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 7, target_distance: 8.0 },
                    'minecraft:behavior.random_look_around': { priority: 8 }
                };
            }
            if (simple === 'ocelot') {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.avoid_mob_type': {
                        priority: 1,
                        entity_types: [{ filters: { test: 'is_family', subject: 'other', value: 'player' }, max_dist: 16.0 }],
                        walk_speed_multiplier: 0.8,
                        sprint_speed_multiplier: 1.33
                    },
                    'minecraft:behavior.tempt': { priority: 2, speed_multiplier: 0.6, items: ['cod', 'salmon'], can_get_scared: true },
                    'minecraft:behavior.breed': { priority: 3, speed_multiplier: 0.8 },
                    'minecraft:behavior.ocelotattack': { priority: 4 },
                    'minecraft:behavior.random_stroll': { priority: 5, speed_multiplier: 0.8 },
                    'minecraft:behavior.look_at_player': { priority: 6, target_distance: 10.0 }
                };
            }
            if (simple === 'dolphin') {
                return {
                    'minecraft:behavior.random_swim': { priority: 0, speed_multiplier: 1.0, interval: 40 },
                    'minecraft:behavior.follow_mob': { priority: 1, speed_multiplier: 1.2, stop_distance: 3.0, search_range: 16.0 },
                    'minecraft:behavior.jump_to_block': { priority: 2 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.4 }
                };
            }
            if (simple === 'abstractfish' || simple === 'abstractschoolingfish' || simple === 'wateranimal' || simple === 'watermob') {
                return {
                    'minecraft:behavior.random_swim': { priority: 1, speed_multiplier: 1.0, interval: 40 },
                    'minecraft:behavior.avoid_mob_type': {
                        priority: 2,
                        entity_types: [{ filters: { test: 'is_family', subject: 'other', value: 'player' }, max_dist: 8.0 }],
                        walk_speed_multiplier: 1.2,
                        sprint_speed_multiplier: 1.4
                    },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.4 },
                    'minecraft:behavior.follow_mob': { priority: 4, speed_multiplier: 1.25, stop_distance: 2.0, search_range: 8.0 }
                };
            }
            if (simple.includes('cat')) {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.4 },
                    'minecraft:behavior.tempt': { priority: 3, speed_multiplier: 0.6, items: ['cod', 'salmon'], can_get_scared: true },
                    'minecraft:behavior.breed': { priority: 4, speed_multiplier: 0.8 },
                    'minecraft:behavior.follow_owner': { priority: 5, speed_multiplier: 1.0, start_distance: 10.0, stop_distance: 2.0 },
                    'minecraft:behavior.random_stroll': { priority: 7, speed_multiplier: 0.8 },
                    'minecraft:behavior.look_at_player': { priority: 8, target_distance: 8.0 }
                };
            }
            if (simple.includes('fox')) {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.25 },
                    'minecraft:behavior.avoid_mob_type': {
                        priority: 2,
                        entity_types: [{ filters: { test: 'is_family', subject: 'other', value: 'player' }, max_dist: 16.0 }],
                        walk_speed_multiplier: 1.0,
                        sprint_speed_multiplier: 1.3
                    },
                    'minecraft:behavior.melee_attack': { priority: 5, speed_multiplier: 1.2, track_target: true },
                    'minecraft:behavior.random_stroll': { priority: 6, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 7, target_distance: 8.0 }
                };
            }
            if (simple.includes('wolf')) {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.stay_while_sitting': { priority: 1 },
                    'minecraft:behavior.leap_at_target': { priority: 3, yd: 0.4 },
                    'minecraft:behavior.melee_attack': { priority: 4, speed_multiplier: 1.2, track_target: true },
                    'minecraft:behavior.follow_owner': { priority: 5, speed_multiplier: 1.0, start_distance: 10.0, stop_distance: 2.0 },
                    'minecraft:behavior.breed': { priority: 6, speed_multiplier: 1.0 },
                    'minecraft:behavior.random_stroll': { priority: 7, speed_multiplier: 1.0 },
                    'minecraft:behavior.beg': { priority: 8, look_distance: 8.0 },
                    'minecraft:behavior.look_at_player': { priority: 9, target_distance: 8.0 },
                    'minecraft:behavior.random_look_around': { priority: 10 },
                    'minecraft:behavior.owner_hurt_by_target': { priority: 1 },
                    'minecraft:behavior.owner_hurt_target': { priority: 2 },
                    'minecraft:behavior.hurt_by_target': { priority: 3 }
                };
            }
            if (simple.includes('fox')) {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.4 },
                    'minecraft:behavior.leap_at_target': { priority: 2, yd: 0.4 },
                    'minecraft:behavior.melee_attack': { priority: 3, speed_multiplier: 1.2, track_target: true },
                    'minecraft:behavior.avoid_mob_type': {
                        priority: 4,
                        entity_types: [{ filters: { test: 'is_family', subject: 'other', value: 'player' }, max_dist: 16.0 }],
                        walk_speed_multiplier: 1.3,
                        sprint_speed_multiplier: 1.6
                    },
                    'minecraft:behavior.follow_parent': { priority: 5, speed_multiplier: 1.2 },
                    'minecraft:behavior.random_stroll': { priority: 6, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 7, target_distance: 8.0 }
                };
            }
            if (simple === 'animal' || simple === 'ageablemob' || simple === 'pathfindermob') {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.panic': { priority: 1, speed_multiplier: 1.25 },
                    'minecraft:behavior.breed': { priority: 2, speed_multiplier: 1.0 },
                    'minecraft:behavior.tempt': { priority: 3, speed_multiplier: 1.1, items: ['wheat', 'carrot', 'seeds', 'apple'] },
                    'minecraft:behavior.follow_parent': { priority: 4, speed_multiplier: 1.1 },
                    'minecraft:behavior.random_stroll': { priority: 5, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 6, target_distance: 8.0 },
                    'minecraft:behavior.random_look_around': { priority: 7 }
                };
            }
            if (simple.includes('flying') || simple.includes('bird')) {
                return {
                    'minecraft:behavior.random_hover': { priority: 3, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 5, target_distance: 8.0 },
                    'minecraft:behavior.random_look_around': { priority: 6 },
                    'minecraft:behavior.hurt_by_target': { priority: 1 }
                };
            }
            if (simple.includes('wateranimal')) {
                return {
                    'minecraft:behavior.random_swim': { priority: 1, speed_multiplier: 1.0, interval: 40 },
                    'minecraft:behavior.panic': { priority: 2, speed_multiplier: 1.2 },
                    'minecraft:behavior.look_at_player': { priority: 5, target_distance: 6.0 },
                    'minecraft:behavior.random_look_around': { priority: 6 }
                };
            }
            if (simple === 'monster' || simple.includes('hostile')) {
                return {
                    'minecraft:behavior.float': { priority: 0 },
                    'minecraft:behavior.hurt_by_target': { priority: 1 },
                    'minecraft:behavior.melee_attack': { priority: 2, speed_multiplier: 1.2, track_target: true },
                    'minecraft:behavior.random_stroll': { priority: 5, speed_multiplier: 1.0 },
                    'minecraft:behavior.look_at_player': { priority: 6, target_distance: 8.0 },
                    'minecraft:behavior.random_look_around': { priority: 7 },
                    'minecraft:behavior.nearest_attackable_target': {
                        priority: 2,
                        entity_types: [{ filters: { test: 'is_family', subject: 'other', value: 'player' } }],
                        must_see: true
                    }
                };
            }
            return null;
        }

        /**
         * Converts an array of parsed goals into a merged Bedrock Behavior Pack components dictionary.
         * 
         * @param {Array} goals - List of goals returned by parseJavaSource or parseClassBytecode
         * @returns {object} Dictionary of Bedrock behavior components ready for entity JSON
         */
        static convertGoalsToBedrockComponents(goals) {
            const components = {};

            if (!Array.isArray(goals)) return components;

            for (const g of goals) {
                if (!g.bedrockComponent || !g.bedrockParams) continue;

                // If duplicate component, keep the higher priority (lower numeric value)
                if (components[g.bedrockComponent]) {
                    const existingPrio = components[g.bedrockComponent].priority;
                    if (g.bedrockParams.priority !== undefined && existingPrio !== undefined) {
                        if (g.bedrockParams.priority < existingPrio) {
                            components[g.bedrockComponent] = Object.assign({}, components[g.bedrockComponent], g.bedrockParams);
                        }
                    }
                } else {
                    components[g.bedrockComponent] = Object.assign({}, g.bedrockParams);
                }
            }

            return components;
        }

        /**
         * Generates a complete standalone Bedrock Behavior Pack entity JSON string from parsed goals.
         * 
         * @param {string} identifier - e.g. "custom:golem"
         * @param {Array|object} goalsOrComponents - Parsed goals list OR components dictionary
         * @param {object} baseOptions - Optional movement, collision, health properties
         * @returns {string} Formatted Bedrock entity JSON
         */
        static generateBehaviorPackJson(identifier, goalsOrComponents, baseOptions = {}) {
            const behaviorComponents = Array.isArray(goalsOrComponents)
                ? this.convertGoalsToBedrockComponents(goalsOrComponents)
                : (goalsOrComponents || {});

            const fullId = identifier || 'custom:entity';
            const shortId = fullId.split(':').pop();

            const entityJson = {
                format_version: '1.16.0',
                'minecraft:entity': {
                    description: {
                        identifier: fullId,
                        is_spawnable: true,
                        is_summonable: true,
                        is_experimental: false
                    },
                    component_groups: {},
                    components: {
                        'minecraft:type_family': {
                            family: ['mob', shortId]
                        },
                        'minecraft:collision_box': {
                            width: baseOptions.collisionWidth ?? 0.8,
                            height: baseOptions.collisionHeight ?? 1.8
                        },
                        'minecraft:health': {
                            value: baseOptions.health ?? 20,
                            max: baseOptions.health ?? 20
                        },
                        'minecraft:movement': {
                            value: baseOptions.speed ?? 0.25
                        },
                        'minecraft:movement.basic': {},
                        'minecraft:jump.static': {},
                        'minecraft:can_climb': {},
                        'minecraft:physics': {},
                        'minecraft:pushable': {
                            is_pushable: true,
                            is_pushable_by_piston: true
                        },
                        'minecraft:nameable': {}
                    }
                }
            };

            // Supporting components based on active behaviors
            const entityComps = entityJson['minecraft:entity'].components;

            if (behaviorComponents['minecraft:behavior.melee_attack']) {
                entityComps['minecraft:attack'] = {
                    damage: baseOptions.attackDamage ?? 5
                };
            }

            if (behaviorComponents['minecraft:behavior.random_hover']) {
                entityComps['minecraft:can_fly'] = {};
                entityComps['minecraft:movement.fly'] = {};
                entityComps['minecraft:navigation.fly'] = { can_path_over_water: true };
            } else if (behaviorComponents['minecraft:behavior.random_swim']) {
                entityComps['minecraft:navigation.swim'] = { can_swim: true };
                entityComps['minecraft:movement.swimming'] = {};
            } else {
                entityComps['minecraft:navigation.walk'] = {
                    can_path_over_water: true,
                    avoid_water: !behaviorComponents['minecraft:behavior.random_swim']
                };
            }

            // Inject all analyzed behavior components
            Object.assign(entityComps, behaviorComponents);

            return JSON.stringify(entityJson, null, 2);
        }
    }

    // Export to global scope
    global.BehaviorAnalyzer = BehaviorAnalyzer;
    global.GoalRegistry = GoalRegistry;

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = BehaviorAnalyzer;
    }

})(typeof window !== 'undefined' ? window : this);
