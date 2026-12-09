/**
 * Bedrock Addon Pack Generator
 * Generates compliant Resource Pack (RP) and Behavior Pack (BP) structures.
 * Produces .mcaddon, .mcpack, and ZIP files directly in browser memory.
 */

let _ModelConverter = typeof ModelConverter !== 'undefined' ? ModelConverter : null;
let _ModParser = typeof ModParser !== 'undefined' ? ModParser : null;
let _BehaviorAnalyzer = typeof BehaviorAnalyzer !== 'undefined' ? BehaviorAnalyzer : null;

if (typeof require !== 'undefined') {
    try { if (!_ModelConverter) _ModelConverter = require('./model-converter.js'); } catch (e) {}
    try { if (!_ModParser) _ModParser = require('./mod-parser.js'); } catch (e) {}
    try { if (!_BehaviorAnalyzer) _BehaviorAnalyzer = require('./behavior-analyzer.js'); } catch (e) {}
}
if (typeof global !== 'undefined') {
    if (_ModelConverter && typeof global.ModelConverter === 'undefined') global.ModelConverter = _ModelConverter;
    if (_ModParser && typeof global.ModParser === 'undefined') global.ModParser = _ModParser;
    if (_BehaviorAnalyzer && typeof global.BehaviorAnalyzer === 'undefined') global.BehaviorAnalyzer = _BehaviorAnalyzer;
}

class BedrockGenerator {
    /**
     * Generates standard RFC4122 version 4 UUID.
     */
    static generateUUID() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
            const r = Math.random() * 16 | 0;
            const v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    }

    /**
     * Identifies root limb bones (excluding sub-limb child bones to prevent broken/twisted animations).
     */
    static findRootLimbBones(bones) {
        const boneMap = {};
        for (const b of bones) {
            boneMap[b.name] = b;
        }

        // Expanded detection covering Java Forge/Fabric, GeckoLib, Bedrock, and legacy MCP naming conventions
        const isLimbName = (name) => {
            const n = name.toLowerCase();
            return /leg|foot|paw|limb|hoof|claw|thigh|foreleg|hindleg|frontleg|backleg|upper_leg|upperleg/i.test(n) ||
                   /(?:^|[_\W])(?:fl|fr|bl|br|hl|hr)(?:[_\W]|$)/i.test(n) ||
                   /^(fl|fr|bl|br|hl|hr)[_-]?leg/i.test(n) ||
                   /^leg[_-]?(fl|fr|bl|br|hl|hr)/i.test(n) ||
                   /^(front|back|hind|fore)[_-]?(left|right)/i.test(n) ||
                   /^(left|right)[_-]?(front|back|hind|fore)/i.test(n) ||
                   /^leg[_-]?\d+/i.test(n) ||
                   /arm/i.test(n); // front limbs in some quadruped models or biped arms
        };

        // Identifies sub-limb parts that should inherit parent movement, not be animated separately
        const isSubLimbPart = (name) => {
            return /shin|knee|ankle|foot|hoof|paw|claw|hock|pastern|toe|dewclaw|nail|lower|bottom|calf|wrist|elbow/i.test(name);
        };

        const rootLimbs = [];
        for (const b of bones) {
            if (!isLimbName(b.name)) continue;

            // Check if any ancestor is already a limb bone
            let current = b;
            let isChildLimb = false;
            while (current && current.parent) {
                const parent = boneMap[current.parent];
                if (parent && (isLimbName(parent.name) || (!/body|torso|root|main/i.test(parent.name) && isSubLimbPart(b.name)))) {
                    isChildLimb = true;
                    break;
                }
                current = parent;
            }

            if (!isChildLimb) {
                rootLimbs.push(b);
            }
        }
        return rootLimbs;
    }

    /**
     * Generates intelligent procedural animations (walk & idle) tailored to the model's bones.
     */
    static generateAnimations(entityId, geo) {
        const bones = geo.bones || [];
        const walkBones = {};
        const idleBones = {};

        // 1. Categorize non-limb bones
        const boneMap = {};
        for (const b of bones) boneMap[b.name] = b;

        // Helper to check if any ancestor of bone matches a regex
        const hasAncestor = (bone, regex) => {
            let curr = bone.parent ? boneMap[bone.parent] : null;
            while (curr) {
                if (regex.test(curr.name)) return true;
                curr = curr.parent ? boneMap[curr.parent] : null;
            }
            return false;
        };

        // Separate head vs neck bones to prevent double rotation (e.g. neck rotates 45 deg + head rotates 45 deg = 90-180 deg snap)
        const allHeadBones = bones.filter(b => /head/i.test(b.name) && !/wool|overlay|armor|helmet|horn|ear|eye|jaw|snout|mouth|teeth|tongue|hair/i.test(b.name));
        const allNeckBones = bones.filter(b => /neck/i.test(b.name));

        const headBones = [];
        if (allHeadBones.length > 0) {
            // If model has a head bone, ONLY apply rotation to root head bone(s) - NEVER neck
            for (const b of allHeadBones) {
                if (!hasAncestor(b, /head/i)) {
                    headBones.push(b.name);
                }
            }
        } else if (allNeckBones.length > 0) {
            // Fallback: only if no head bone exists, use root neck
            for (const b of allNeckBones) {
                if (!hasAncestor(b, /neck/i)) {
                    headBones.push(b.name);
                }
            }
        }

        const tailBones = [];
        const wingBones = [];

        for (const b of bones) {
            const name = b.name.toLowerCase();
            if (/tail/i.test(name)) {
                if (!hasAncestor(b, /tail/i)) tailBones.push(b.name);
            } else if (/wing/i.test(name)) {
                if (!hasAncestor(b, /wing/i)) wingBones.push(b.name);
            }
        }

        // 2. Identify root limbs only (avoids compounding limb rotations that break knees/feet)
        const rootLimbs = this.findRootLimbBones(bones);

        // Spider multi-leg scuttle detection
        const spiderLegs = bones.filter(b => /^leg_(?:left|right)_[1-4]$/i.test(b.name));
        if (spiderLegs.length >= 6) {
            spiderLegs.forEach(b => {
                const name = b.name.toLowerCase();
                const num = parseInt(name.match(/\d/)[0], 10);
                const isLeft = name.includes('left');
                const sign = isLeft ? 1 : -1;
                const alt = (num % 2 === 1) ? 1 : -1;
                walkBones[b.name] = {
                    rotation: [
                        0.0,
                        `${sign * alt * 20.0} * math.cos(query.anim_time * 50.0)`,
                        `${alt * 15.0} * math.sin(query.anim_time * 50.0)`
                    ]
                };
            });
        } else if (rootLimbs.length >= 4) {
            // Quadruped / multi-legged mob: classify spatial quadrants (Front-Left, Front-Right, Back-Left, Back-Right)
            const avgX = rootLimbs.reduce((sum, b) => sum + (b.pivot ? b.pivot[0] : 0), 0) / rootLimbs.length;
            const avgZ = rootLimbs.reduce((sum, b) => sum + (b.pivot ? b.pivot[2] : 0), 0) / rootLimbs.length;

            rootLimbs.forEach((b, idx) => {
                const name = b.name.toLowerCase();
                const px = b.pivot ? b.pivot[0] : 0;
                const pz = b.pivot ? b.pivot[2] : 0;

                // 1. Determine Left vs Right
                let isLeft = null;
                if (/(?:^|[_\W])(?:left|l|fl|bl|hl)(?:[_\W\d]|$)|left/i.test(name)) {
                    isLeft = true;
                } else if (/(?:^|[_\W])(?:right|r|fr|br|hr)(?:[_\W\d]|$)|right/i.test(name)) {
                    isLeft = false;
                }

                // 2. Determine Front vs Back
                let isFront = null;
                if (/(?:^|[_\W])(?:front|fore|fl|fr)(?:[_\W\d]|$)|front|fore/i.test(name)) {
                    isFront = true;
                } else if (/(?:^|[_\W])(?:back|rear|hind|bl|br|hl|hr)(?:[_\W\d]|$)|back|rear|hind/i.test(name)) {
                    isFront = false;
                }

                // Vanilla Java QuadrupedModel 0-indexed naming (leg0..leg3)
                if (isFront === null && isLeft === null) {
                    if (/leg[_-]?0\b/i.test(name)) {
                        isFront = false; isLeft = false; // leg0 = back-right
                    } else if (/leg[_-]?1\b/i.test(name)) {
                        isFront = false; isLeft = true;  // leg1 = back-left
                    } else if (/leg[_-]?2\b/i.test(name)) {
                        isFront = true; isLeft = false;  // leg2 = front-right
                    } else if (/leg[_-]?3\b/i.test(name)) {
                        isFront = true; isLeft = true;   // leg3 = front-left
                    }
                }

                // Spatial 3D pivot coordinate fallback (North = -Z, South = +Z, East = +X, West = -X)
                if (isLeft === null) {
                    isLeft = (px !== avgX) ? (px > avgX) : (idx % 2 === 0);
                }
                if (isFront === null) {
                    isFront = (pz !== avgZ) ? (pz < avgZ) : (idx < 2);
                }

                // Natural diagonal trot gait:
                // Front-Left & Back-Right swing forward together (+),
                // Front-Right & Back-Left swing backward together (-).
                const isPositiveSwing = (isFront && isLeft) || (!isFront && !isLeft);
                const sign = isPositiveSwing ? '' : '-';

                walkBones[b.name] = {
                    rotation: [`${sign}(math.cos(query.anim_time * 38.17) * 40.0)`, 0.0, 0.0]
                };
            });
        } else if (rootLimbs.length > 0) {
            // Biped or dual legs
            const avgX = rootLimbs.reduce((sum, b) => sum + (b.pivot ? b.pivot[0] : 0), 0) / rootLimbs.length;
            rootLimbs.forEach((b, idx) => {
                const name = b.name.toLowerCase();
                const px = b.pivot ? b.pivot[0] : 0;
                let isLeft = null;
                if (/(?:^|[_\W])(?:left|l)(?:[_\W\d]|$)|left/i.test(name)) {
                    isLeft = true;
                } else if (/(?:^|[_\W])(?:right|r)(?:[_\W\d]|$)|right/i.test(name)) {
                    isLeft = false;
                } else {
                    isLeft = (px !== avgX) ? (px > avgX) : (idx % 2 === 0);
                }

                const isArm = /arm|hand|wing/i.test(name);
                // In bipeds, arms swing opposite to legs on the same side
                const isPositiveSwing = isArm ? !isLeft : isLeft;
                const sign = isPositiveSwing ? '' : '-';

                walkBones[b.name] = {
                    rotation: [`${sign}(math.cos(query.anim_time * 38.17) * 40.0)`, 0.0, 0.0]
                };
            });
        }

        // Tail wag while walking
        tailBones.forEach(bName => {
            walkBones[bName] = {
                rotation: [0.0, `(math.cos(query.anim_time * 38.17) * 18.0)`, 0.0]
            };
        });

        // Wings flap
        wingBones.forEach((bName, idx) => {
            const isLeft = /left|^l_/i.test(bName) || idx % 2 === 0;
            const sign = isLeft ? '' : '-';
            walkBones[bName] = {
                rotation: [0.0, 0.0, `${sign}(math.cos(query.anim_time * 45.0) * 35.0)`]
            };
        });

        // Tentacle swaying (Ghast, Squids)
        const tentacleBones = bones.filter(b => /tentacle/i.test(b.name));
        if (tentacleBones.length > 0) {
            tentacleBones.forEach((b, idx) => {
                const angleOffset = (idx * 0.7).toFixed(2);
                idleBones[b.name] = {
                    rotation: [
                        `math.sin(query.anim_time * 20.0 + ${angleOffset} * 57.3) * 16.0`,
                        0.0,
                        `math.cos(query.anim_time * 20.0 + ${angleOffset} * 57.3) * 12.0`
                    ]
                };
                walkBones[b.name] = {
                    rotation: [
                        `math.sin(query.anim_time * 35.0 + ${angleOffset} * 57.3) * 28.0`,
                        0.0,
                        `math.cos(query.anim_time * 35.0 + ${angleOffset} * 57.3) * 18.0`
                    ]
                };
            });
        }

        // Blaze floating / orbiting rods
        const rodBones = bones.filter(b => /rod/i.test(b.name));
        if (rodBones.length > 0) {
            rodBones.forEach((b, idx) => {
                const phase = (idx * 30.0).toFixed(1);
                idleBones[b.name] = {
                    position: [
                        0.0,
                        `math.sin(query.anim_time * 40.0 + ${phase}) * 2.0`,
                        0.0
                    ],
                    rotation: [
                        0.0,
                        `math.sin(query.anim_time * 30.0 + ${phase}) * 15.0`,
                        0.0
                    ]
                };
            });
        }

        // Slime / Magma Cube squish and bounce
        const isSlime = bones.some(b => b.name === 'inner_core');
        if (isSlime) {
            idleBones['body'] = {
                scale: [
                    '1.0 + (math.sin(query.anim_time * 20.0) * 0.05)',
                    '1.0 - (math.sin(query.anim_time * 20.0) * 0.08)',
                    '1.0 + (math.sin(query.anim_time * 20.0) * 0.05)'
                ]
            };
            walkBones['body'] = {
                scale: [
                    '1.0 + (math.sin(query.anim_time * 45.0) * 0.2)',
                    '1.0 - (math.sin(query.anim_time * 45.0) * 0.3)',
                    '1.0 + (math.sin(query.anim_time * 45.0) * 0.2)'
                ]
            };
        }

        // Head tracking for idle (smooth natural clamp with subtle lifelike micro-motion)
        headBones.forEach(bName => {
            idleBones[bName] = {
                rotation: [
                    'math.clamp(query.target_x_rotation, -30.0, 30.0) + (math.sin(query.anim_time * 20.0) * 1.5)',
                    'math.clamp(query.target_y_rotation, -45.0, 45.0)',
                    0.0
                ]
            };
        });

        return {
            format_version: '1.8.0',
            animations: {
                [`animation.${entityId}.walk`]: {
                    anim_time_update: 'query.modified_distance_moved',
                    loop: true,
                    bones: walkBones
                },
                [`animation.${entityId}.idle`]: {
                    loop: true,
                    bones: idleBones
                }
            }
        };
    }

    /**
     * Generates standard Minecraft Bedrock 1.10.0 Animation Controllers
     * providing smooth blending, transitions, and state management for movement, attack, and actions.
     */
    static generateAnimationControllers(entityId, animObj, geo, aliasMap = null) {
        const controllers = {};
        const anims = (animObj && animObj.animations) ? animObj.animations : {};

        // Collect available animation aliases (callers may pass their own alias -> key map)
        const aliases = aliasMap ? Object.assign({}, aliasMap) : {};
        for (const fullKey of (aliasMap ? [] : Object.keys(anims))) {
            const parts = fullKey.split('.');
            let alias = parts.length > 2 ? parts.slice(2).join('_') : (parts.pop() || 'anim');
            alias = alias.toLowerCase().replace(/[^a-z0-9_]/g, '_');
            aliases[alias] = fullKey;
        }

        const findAliasMatching = (regex) => Object.keys(aliases).find(k => regex.test(k));

        const walkAlias = findAliasMatching(/walk|trot|gallop|move/);
        const runAlias = findAliasMatching(/run|sprint/);
        const idleAlias = findAliasMatching(/idle|stand|look/);
        const swimAlias = findAliasMatching(/swim/);
        const flyAlias = findAliasMatching(/fly|glide/);
        const attackAlias = findAliasMatching(/attack|strike|bite|melee/);
        const eatAlias = findAliasMatching(/eat|graze|grazing/);

        // 1. Move Controller (Idle <-> Walk <-> Run <-> Swim <-> Fly)
        const moveStates = {};

        // Idle state
        const idleAnimList = [];
        if (idleAlias) idleAnimList.push(idleAlias);
        const idleTransitions = [];
        if (walkAlias) idleTransitions.push({ walk: 'query.modified_move_speed > 0.05' });
        if (swimAlias) idleTransitions.push({ swimming: 'query.is_swimming' });
        if (flyAlias) idleTransitions.push({ flying: 'query.is_flying' });

        moveStates['idle'] = {
            animations: idleAnimList,
            transitions: idleTransitions,
            blend_transition: 0.2
        };

        // Walk state
        if (walkAlias) {
            const walkTransitions = [
                { idle: 'query.modified_move_speed <= 0.05' }
            ];
            if (runAlias) walkTransitions.unshift({ run: 'query.modified_move_speed > 0.7' });
            if (swimAlias) walkTransitions.push({ swimming: 'query.is_swimming' });
            if (flyAlias) walkTransitions.push({ flying: 'query.is_flying' });

            moveStates['walk'] = {
                animations: [walkAlias],
                transitions: walkTransitions,
                blend_transition: 0.2
            };
        }

        // Run state
        if (runAlias) {
            moveStates['run'] = {
                animations: [runAlias],
                transitions: [
                    { walk: 'query.modified_move_speed <= 0.7 && query.modified_move_speed > 0.05' },
                    { idle: 'query.modified_move_speed <= 0.05' }
                ],
                blend_transition: 0.2
            };
        }

        // Swimming state
        if (swimAlias) {
            moveStates['swimming'] = {
                animations: [swimAlias],
                transitions: [
                    { idle: '!query.is_swimming' }
                ],
                blend_transition: 0.2
            };
        }

        // Flying state
        if (flyAlias) {
            moveStates['flying'] = {
                animations: [flyAlias],
                transitions: [
                    { idle: '!query.is_flying' }
                ],
                blend_transition: 0.2
            };
        }

        controllers[`controller.animation.${entityId}.move`] = {
            initial_state: 'idle',
            states: moveStates
        };

        // 2. Attack Controller
        if (attackAlias) {
            controllers[`controller.animation.${entityId}.attack`] = {
                initial_state: 'default',
                states: {
                    default: {
                        transitions: [
                            { attacking: 'variable.attack_time > 0' }
                        ]
                    },
                    attacking: {
                        animations: [attackAlias],
                        transitions: [
                            { default: 'variable.attack_time <= 0 && query.all_animations_finished' }
                        ],
                        blend_transition: 0.1
                    }
                }
            };
        }

        // 3. Eating / Grazing Controller
        if (eatAlias) {
            controllers[`controller.animation.${entityId}.eat`] = {
                initial_state: 'default',
                states: {
                    default: {
                        transitions: [
                            { eating: 'query.is_grazing' }
                        ]
                    },
                    eating: {
                        animations: [eatAlias],
                        transitions: [
                            { default: '!query.is_grazing' }
                        ],
                        blend_transition: 0.2
                    }
                }
            };
        }

        return {
            format_version: '1.10.0',
            animation_controllers: controllers
        };
    }

    /**
     * Automatically detects mob behavior archetype from entity name and ID.
     */
    static detectMobArchetype(entityId, entityName = '') {
        const combined = `${entityId} ${entityName}`.toLowerCase();
        const hasWord = (word) => {
            const reg = new RegExp(`(^|[^a-z0-9])${word}([^a-z0-9]|$)`, 'i');
            return reg.test(combined);
        };

        // 1. Hostile (Monsters, bosses, aggressive creatures)
        const hostileKeywords = [
            'monster', 'hostile', 'beast', 'mutant', 'boss', 'demon', 'ghost', 'wraith',
            'undead', 'zombie', 'skeleton', 'creeper', 'spider', 'ghast', 'dragon', 'hydra',
            'predator', 'witch', 'slime', 'magma', 'wither', 'warden'
        ];
        if (hostileKeywords.some(hasWord)) return 'hostile';

        // 2. Aquatic / Swimming mobs
        const aquaticKeywords = [
            'aquatic', 'water', 'marine', 'swimming', 'ocean', 'sea', 'fish'
        ];
        if (aquaticKeywords.some(hasWord)) return 'aquatic';

        // 3. Flying / Avian mobs
        const flyingKeywords = [
            'flying', 'fly', 'aerial', 'avian', 'bird', 'winged'
        ];
        if (flyingKeywords.some(hasWord)) return 'flying';

        // 4. Neutral
        const neutralKeywords = [
            'neutral', 'golem', 'guard'
        ];
        if (neutralKeywords.some(hasWord)) return 'neutral';

        // 5. Default: Passive (Peaceful animals)
        return 'passive';
    }

    // ======================================================================
    // Bedrock validity tables
    // ======================================================================

    /** Entity components that exist in Bedrock (without the minecraft: prefix). */
    static get ENTITY_COMPONENTS() {
        if (!this._entComps) {
            this._entComps = new Set(('addrider admire_item ageable ambient_sound_interval anger_level angry annotation.break_door annotation.open_door area_attack attack attack_cooldown attack_damage balloonable barter block_climber block_sensor boostable boss break_blocks breathable breedable bribeable buoyant burns_in_daylight can_climb can_fly can_join_raid can_power_jump cannot_be_attacked celebrate_hunt collision_box color color2 combat_regeneration conditional_bandwidth_optimization custom_hit_test damage_over_time damage_sensor dash default_look_angle despawn dimension_bound drying_out_timer dweller economy_trade_table entity_sensor environment_sensor equip_item equipment equippable exhaustion_values experience_reward explode fall_damage fire_immune floats_in_liquid flocking flying_speed follow_range friction_modifier game_event_movement_tracking genetics giveable ground_offset group_size grows_crop healable health heartbeat hide home horse.jump_strength hurt_on_condition input_ground_controlled insomnia instant_despawn interact inventory is_baby is_charged is_chested is_dyeable is_hidden_when_invisible is_ignited is_illager_captain is_pregnant is_saddled is_shaking is_sheared is_stackable is_stunned is_tamed item_controllable item_hopper jump.dynamic jump.static knockback_resistance lava_movement leashable lookat loot luck managed_wandering_trader mark_variant mob_effect mob_effect_immunity movement movement.amphibious movement.basic movement.fly movement.generic movement.glide movement.hover movement.jump movement.skip movement.sway nameable navigation.climb navigation.float navigation.fly navigation.generic navigation.hover navigation.swim navigation.walk npc out_of_control peek persistent physics preferred_path projectile push_through pushable rail_movement rail_sensor ravager_blocked rideable scaffolding_climber scale scale_by_age scheduler shareables shooter sittable skin_id sound_volume spawn_entity spell_effects strength suffocate_on_block suspect_tracking tameable tamemount target_nearby_sensor teleport tick_world timer trade_resupply trade_table trail transformation trust trusting type_family underwater_movement variable_max_auto_step variant vibration_damper vibration_listener walk_animation_speed wants_jockey water_movement').split(' '));
        }
        return this._entComps;
    }

    /** AI goals that exist in Bedrock (behavior.<name>). */
    static get ENTITY_BEHAVIORS() {
        if (!this._entBeh) {
            this._entBeh = new Set(('avoid_block avoid_mob_type barter beg break_door breed celebrate celebrate_survive charge_attack charge_held_item circle_around_anchor controlled_by_player croak defend_trusted_target defend_village_target delayed_attack dig door_interact drink_milk drink_potion drop_item_for eat_block eat_carried_item eat_mob emerge equip_item explore_outskirts fertilize_farm_block find_cover find_mount find_underwater_treasure fire_at_target flee_sun float float_tempt float_wander follow_caravan follow_mob follow_owner follow_parent follow_target_captain go_and_give_items_to_noteblock go_and_give_items_to_owner go_home guardian_attack harvest_farm_block hide hold_ground hurt_by_target inspect_bookshelf investigate_suspicious_location jump_around_target jump_to_block knockback_roar lay_down lay_egg leap_at_target look_at_entity look_at_player look_at_target look_at_trading_player make_love melee_attack melee_box_attack mingle mount_pathing move_around_target move_indoors move_through_village move_to_block move_to_land move_to_lava move_to_liquid move_to_poi move_to_random_block move_to_village move_to_water move_towards_dwelling_restriction move_towards_home_restriction move_towards_restriction move_towards_target nap nearest_attackable_target nearest_prioritized_attackable_target ocelot_sit_on_block ocelotattack offer_flower open_door owner_hurt_by_target owner_hurt_target panic pet_sleep_with_owner pickup_items play play_dead player_ride_tamed raid_garden ram_attack random_breach random_fly random_hover random_look_around random_look_around_and_sit random_search_and_dig random_sitting random_stroll random_swim ranged_attack receive_love restrict_open_door restrict_sun rise_to_liquid_level roar roll run_around_like_crazy scared send_event share_items silverfish_merge_with_stone silverfish_wake_up_friends sleep slime_attack slime_float slime_keep_on_jumping slime_random_direction snacking sneeze sniff sonic_boom squid_dive squid_flee squid_idle squid_move_away_from_ground squid_out_of_water stalk_and_pounce_on_target stay_near_noteblock stay_while_sitting stomp_attack stomp_turtle_egg stroll_towards_village summon_entity swim_idle swim_up_for_breath swim_wander swim_with_entity swoop_attack take_flower teleport_to_owner tempt timer_flag_1 timer_flag_2 timer_flag_3 trade_interest trade_with_player vex_copy_owner_target vex_random_move wither_random_attack_pos_goal wither_target_highest_damage work work_composter').split(' '));
        }
        return this._entBeh;
    }

    /** Java goal names that the analyzer may emit, mapped to their Bedrock equivalent. */
    static get BEHAVIOR_ALIASES() {
        return {
            'behavior.flying_random_stroll': 'behavior.random_fly',
            'behavior.water_avoiding_random_stroll': 'behavior.random_stroll',
            'behavior.random_swimming': 'behavior.random_swim',
            'behavior.leap_at': 'behavior.leap_at_target',
            'behavior.avoid_entity': 'behavior.avoid_mob_type',
            'behavior.look_at_entity_goal': 'behavior.look_at_entity',
            'behavior.move_towards_restriction_goal': 'behavior.move_towards_restriction',
            'behavior.follow_mob_goal': 'behavior.follow_mob',
            'behavior.sit': 'behavior.stay_while_sitting'
        };
    }

    /** Bedrock biome tags, plus Java biome tag names mapped onto them. */
    static mapBiomeTag(raw) {
        const known = new Set('animal monster ocean deep frozen cold warm lukewarm river beach jungle bamboo savanna mesa desert plains forest birch roofed taiga mega extreme_hills mountains swamp mangrove_swamp mushroom_island nether the_end overworld hills ice ice_plains flower_forest cherry_grove lush_caves dripstone_caves deep_dark meadow grove snowy_slopes jagged_peaks frozen_peaks stony_peaks caves warped_forest crimson_forest soulsand_valley basalt_deltas nether_wastes stone'.split(' '));
        const alias = {
            mountain: 'mountains', badlands: 'mesa', dark_forest: 'roofed', snowy: 'frozen', end: 'the_end',
            deep_ocean: 'deep', warm_ocean: 'warm', frozen_ocean: 'frozen', cold_ocean: 'cold', lukewarm_ocean: 'lukewarm',
            windswept: 'extreme_hills', windswept_hills: 'extreme_hills', mushroom: 'mushroom_island', mushroom_fields: 'mushroom_island',
            hill: 'hills', snow: 'frozen', icy: 'ice', glacier: 'ice', wooded: 'forest', woodland: 'forest', marsh: 'swamp',
            bog: 'swamp', mangrove: 'mangrove_swamp', cherry: 'cherry_grove', peaks: 'stony_peaks', cave: 'caves', underground: 'caves',
            shore: 'beach', coast: 'beach', arid: 'desert', dry: 'savanna', hot: 'desert', in_overworld: 'overworld', in_nether: 'nether',
            in_end: 'the_end', spooky: 'roofed'
        };
        let t = String(raw || '').toLowerCase().split(':').pop().split('/').pop().replace(/^#/, '').replace(/^(is_|has_)/, '');
        if (known.has(t)) return t;
        if (alias[t]) return alias[t];
        t = t.replace(/s$/, '');
        if (known.has(t)) return t;
        if (alias[t]) return alias[t];
        return null;
    }

    static cleanNs(ns) {
        return String(ns || 'custom').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'custom';
    }

    static cleanId(id) {
        return String(id || 'unnamed').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'unnamed';
    }

    /** Converts any texture form (Uint8Array, ArrayBuffer, data URL) to bytes, or null. */
    static toBytes(data) {
        if (!data) return null;
        if (data instanceof Uint8Array) return data;
        if (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer) return new Uint8Array(data);
        if (data.buffer instanceof ArrayBuffer) return new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength || data.length);
        if (typeof data === 'string' && data.startsWith('data:') && typeof atob === 'function') {
            const bin = atob(data.split(',')[1] || '');
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
        }
        return null;
    }

    static placeholderPng(size, hex) {
        const MP = typeof ModParser !== 'undefined' ? ModParser : _ModParser;
        return MP && MP.generatePlaceholderPng ? MP.generatePlaceholderPng(size, hex) : null;
    }

    /** Renames animation / controller keys so they can never collide with vanilla or another mod. */
    static namespaceAnimationKeys(obj, root, prefix, scope) {
        const map = {};
        if (!obj || !obj[root]) return { obj, map };
        const out = {};
        for (const [key, val] of Object.entries(obj[root])) {
            const tail = key.replace(/^(controller\.)?animation\./, '').split('.').slice(1).join('.') || key.split('.').pop();
            const newKey = `${prefix}.${scope}.${tail.replace(/[^a-z0-9_.]/gi, '_').toLowerCase()}`;
            let unique = newKey, n = 1;
            while (out[unique]) unique = `${newKey}_${n++}`;
            out[unique] = val;
            map[key] = unique;
        }
        return { obj: Object.assign({}, obj, { [root]: out }), map };
    }

    /** Exports geometry under a given identifier, in the standard Bedrock 1.12.0 file format. */
    static geometryFile(geo, identifier, rootBinding = null) {
        const copy = JSON.parse(JSON.stringify(geo || { bones: [] }));
        copy.identifier = identifier;
        if (rootBinding && Array.isArray(copy.bones) && copy.bones.length) {
            const top = copy.bones.find(b => !b.parent) || copy.bones[0];
            top.binding = rootBinding;
        }
        // de-duplicate bone names (Bedrock refuses duplicates)
        const seen = {};
        for (const b of copy.bones || []) {
            const base = b.name || 'bone';
            if (seen[base] !== undefined) {
                let n = ++seen[base];
                while (seen[`${base}_${n}`] !== undefined) n++;
                b.name = `${base}_${n}`;
                seen[b.name] = 0;
            } else seen[base] = 0;
        }
        const names = new Set((copy.bones || []).map(b => b.name));
        for (const b of copy.bones || []) if (b.parent && !names.has(b.parent)) delete b.parent;
        return ModelConverter.exportBedrock(copy);
    }

    // ======================================================================
    // Entities
    // ======================================================================

    /**
     * Builds the resource-pack files for one entity.
     * ctx: { ns, rcName } shared pack context.
     */
    static buildResourcePack(entity, options = {}, ctx = null) {
        const ns = this.cleanNs(options.namespace || entity.modid);
        const entityId = this.cleanId(entity.id);
        const fullId = `${ns}:${entityId}`;
        const scope = `${ns}.${entityId}`;
        const geoIdentifier = `geometry.${scope}`;
        const files = {};

        const geo = JSON.parse(JSON.stringify(entity.geometry || { bones: [] }));
        files[`models/entity/${entityId}.geo.json`] = this.geometryFile(geo, geoIdentifier);

        // Animations: converted Java/GeckoLib animations, or procedural walk/idle animations
        let animObj = entity.animations && entity.animations.animations && Object.keys(entity.animations.animations).length
            ? JSON.parse(JSON.stringify(entity.animations))
            : this.generateAnimations(entityId, geo);
        // Always offer a head-look idle when the source has none
        const procedural = this.generateAnimations(entityId, geo);
        if (!Object.keys(animObj.animations).some(k => /idle|look/i.test(k))) {
            animObj.animations[`animation.${entityId}.idle`] = procedural.animations[`animation.${entityId}.idle`];
        }
        const renamed = this.namespaceAnimationKeys(animObj, 'animations', 'animation', scope);
        animObj = renamed.obj;
        animObj.format_version = animObj.format_version || '1.8.0';

        const clientAnimations = {};
        for (const fullKey of Object.keys(animObj.animations)) {
            let alias = fullKey.split('.').slice(3).join('_').toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'anim';
            let unique = alias, n = 1;
            while (clientAnimations[unique]) unique = `${alias}_${n++}`;
            clientAnimations[unique] = fullKey;
        }

        const controllers = this.generateAnimationControllers(scope, animObj, geo, Object.assign({}, clientAnimations));
        // the generator builds aliases with the same rule as above, so states already reference clientAnimations
        const scriptAnimate = [];
        for (const ctrlKey of Object.keys(controllers.animation_controllers)) {
            const alias = `ctrl_${ctrlKey.split('.').pop()}`;
            clientAnimations[alias] = ctrlKey;
            scriptAnimate.push(alias);
        }
        const lookAlias = Object.keys(clientAnimations).find(a => /^(idle|look)/.test(a));
        if (lookAlias && !Object.values(controllers.animation_controllers).some(c => JSON.stringify(c.states).includes(`"${lookAlias}"`))) {
            scriptAnimate.push({ [lookAlias]: '1.0 - math.min(1.0, query.modified_move_speed * 1.5)' });
        }
        // drop controller states that reference missing aliases
        for (const c of Object.values(controllers.animation_controllers)) {
            for (const st of Object.values(c.states || {})) {
                if (Array.isArray(st.animations)) {
                    st.animations = st.animations.filter(a => clientAnimations[typeof a === 'string' ? a : Object.keys(a)[0]]);
                }
            }
        }

        files[`animations/${entityId}.animation.json`] = JSON.stringify(animObj, null, 2);
        files[`animation_controllers/${entityId}.animation_controllers.json`] = JSON.stringify(controllers, null, 2);

        // Textures, including skin variants
        const textures = {};
        const variants = Array.isArray(entity.variants) ? entity.variants.filter(v => v && v.data) : [];
        if (variants.length > 1) {
            variants.forEach((v, i) => {
                textures[`v${i}`] = `textures/entity/${ns}/${entityId}_${i}`;
                files[`textures/entity/${ns}/${entityId}_${i}.png`] = this.toBytes(v.data);
            });
            textures.default = textures.v0;
        } else {
            textures.default = `textures/entity/${ns}/${entityId}`;
            files[`textures/entity/${ns}/${entityId}.png`] = this.toBytes(entity.textureData) || this.placeholderPng(64, '#8a8f98');
        }

        let renderController = ctx && ctx.rcName ? ctx.rcName : `controller.render.${ns}.entity`;
        if (variants.length > 1) {
            renderController = `controller.render.${scope}`;
            files[`render_controllers/${entityId}.render_controllers.json`] = JSON.stringify({
                format_version: '1.8.0',
                render_controllers: {
                    [renderController]: {
                        arrays: { textures: { 'Array.skins': variants.map((v, i) => `Texture.v${i}`) } },
                        geometry: 'Geometry.default',
                        materials: [{ '*': 'Material.default' }],
                        textures: ['Array.skins[query.variant]']
                    }
                }
            }, null, 2);
        } else if (!ctx) {
            files['render_controllers/entity.render_controllers.json'] = JSON.stringify(this.sharedRenderController(renderController), null, 2);
        }

        const colors = entity.spawnEggColors || {};
        const clientEntity = {
            format_version: '1.10.0',
            'minecraft:client_entity': {
                description: {
                    identifier: fullId,
                    materials: { default: 'entity_alphatest' },
                    textures,
                    geometry: { default: geoIdentifier },
                    animations: clientAnimations,
                    scripts: { animate: scriptAnimate },
                    render_controllers: [renderController],
                    spawn_egg: {
                        base_color: colors.primary || '#4f6d7a',
                        overlay_color: colors.secondary || '#c0d6df'
                    }
                }
            }
        };
        if (entity.isProjectile) delete clientEntity['minecraft:client_entity'].description.spawn_egg;
        files[`entity/${entityId}.entity.json`] = JSON.stringify(clientEntity, null, 2);

        const name = entity.name || this.titleCaseId(entityId);
        files['texts/en_US.lang'] = `entity.${fullId}.name=${name}\n` +
            (entity.isProjectile ? '' : `item.spawn_egg.entity.${fullId}.name=${name} Spawn Egg\n`);
        return files;
    }

    static sharedRenderController(name) {
        return {
            format_version: '1.8.0',
            render_controllers: {
                [name]: {
                    geometry: 'Geometry.default',
                    materials: [{ '*': 'Material.default' }],
                    textures: ['Texture.default']
                }
            }
        };
    }

    static titleCaseId(id) {
        return String(id || '').replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    }

    /**
     * Removes components Bedrock does not know (they make the whole entity fail to load)
     * and renames Java goal names that have a Bedrock equivalent.
     */
    static sanitizeEntityComponents(components, report = null, entityId = '') {
        const out = {};
        const aliases = this.BEHAVIOR_ALIASES;
        for (const [rawKey, val] of Object.entries(components || {})) {
            let key = rawKey.startsWith('minecraft:') ? rawKey.slice(10) : rawKey;
            if (aliases[key]) key = aliases[key];
            const ok = key.startsWith('behavior.')
                ? this.ENTITY_BEHAVIORS.has(key.slice(9))
                : this.ENTITY_COMPONENTS.has(key);
            if (!ok) {
                if (report) report.push(`${entityId}: removed unsupported component ${rawKey}`);
                continue;
            }
            if (out[`minecraft:${key}`] === undefined) out[`minecraft:${key}`] = val;
        }
        return out;
    }

    /**
     * Builds the behavior-pack files for one entity.
     */
    static buildBehaviorPack(entity, options = {}, report = null) {
        const ns = this.cleanNs(options.namespace || entity.modid);
        const entityId = this.cleanId(entity.id);
        const fullId = `${ns}:${entityId}`;
        const files = {};

        const archetype = options.archetype || entity.archetype || this.detectMobArchetype(entityId, entity.name);
        const num = (...vals) => { for (const v of vals) { const n = Number(v); if (v !== undefined && v !== null && v !== '' && isFinite(n)) return n; } return undefined; };
        const attr = entity.attributes || {};
        const walkSpeed = Math.min(1.5, Math.max(0.05, num(options.walkSpeed, entity.walkSpeed, attr.speed) ?? (archetype === 'hostile' ? 0.28 : 0.25)));
        const health = Math.max(1, Math.round(num(options.health, entity.health, attr.health) ?? (archetype === 'hostile' ? 24 : 16)));
        const attackDamage = Math.max(0, num(options.attackDamage, entity.attackDamage, attr.attack) ?? (archetype === 'hostile' ? 4 : 3));
        const geo = entity.geometry || {};
        const colWidth = Math.min(8, Math.max(0.1, num(options.collisionWidth, entity.collision_width, geo.collision_width) ?? 0.8));
        const colHeight = Math.min(16, Math.max(0.1, num(options.collisionHeight, entity.collision_height, geo.collision_height) ?? 1.0));

        let components = {
            'minecraft:collision_box': { width: colWidth, height: colHeight },
            'minecraft:health': { value: health, max: health },
            'minecraft:physics': {},
            'minecraft:pushable': { is_pushable: true, is_pushable_by_piston: true },
            'minecraft:nameable': {}
        };
        let componentGroups = {};
        let events = {};

        // Projectiles and thrown objects: no AI, not spawnable, no spawn rules
        if (entity.isProjectile) {
            components['minecraft:physics'] = {};
            components['minecraft:projectile'] = {
                on_hit: { impact_damage: { damage: Math.max(1, Math.round(attackDamage)), knockback: true }, remove_on_hit: {} },
                power: 1.5, gravity: 0.03, uncertainty_base: 1, uncertainty_multiplier: 0, anchor: 1, offset: [0, -0.1, 0]
            };
            delete components['minecraft:pushable'];
            delete components['minecraft:nameable'];
            const entityDef = {
                description: { identifier: fullId, is_spawnable: false, is_summonable: true, is_experimental: false },
                components: this.sanitizeEntityComponents(components, report, entityId)
            };
            files[`entities/${entityId}.json`] = JSON.stringify({ format_version: '1.20.80', 'minecraft:entity': entityDef }, null, 2);
            return files;
        }

        components['minecraft:movement'] = { value: walkSpeed };
        components['minecraft:jump.static'] = {};
        components['minecraft:type_family'] = { family: ['mob', entityId, archetype === 'hostile' ? 'monster' : 'animal'] };
        components['minecraft:despawn'] = { despawn_from_distance: {} };
        components['minecraft:conditional_bandwidth_optimization'] = {};

        const followRange = num(entity.followRange, attr.followRange);
        if (followRange) components['minecraft:follow_range'] = { value: Math.round(followRange), max: Math.round(followRange) };
        const kb = num(entity.knockbackResistance, attr.knockbackResistance);
        if (kb) components['minecraft:knockback_resistance'] = { value: Math.min(1, kb) };

        // Movement & navigation by archetype
        const movementFor = arch => {
            if (arch === 'flying') {
                components['minecraft:can_fly'] = {};
                components['minecraft:movement.fly'] = {};
                components['minecraft:navigation.fly'] = { can_path_over_water: true, can_path_from_air: true };
                components['minecraft:flying_speed'] = { value: Math.max(0.1, walkSpeed * 1.6) };
                components['minecraft:fall_damage'] = { value: 0 };
                components['minecraft:behavior.random_fly'] = { priority: 6, xz_dist: 14, y_dist: 7, y_offset: -2, speed_multiplier: 1.0, can_land_on_trees: true };
            } else if (arch === 'aquatic') {
                components['minecraft:navigation.generic'] = { is_amphibious: false, can_path_over_water: false, can_swim: true, can_walk: false, can_breach: false, can_sink: false };
                components['minecraft:movement.sway'] = { sway_amplitude: 0.0 };
                components['minecraft:underwater_movement'] = { value: Math.max(0.1, walkSpeed) };
                components['minecraft:breathable'] = { total_supply: 15, suffocate_time: 0, breathes_air: false, breathes_water: true };
                components['minecraft:physics'] = { has_gravity: false };
                components['minecraft:behavior.swim_wander'] = { priority: 4, interval: 0.0166, look_ahead: 5.0, speed_multiplier: 1.0, wander_time: 5.0 };
            } else if (arch === 'amphibious') {
                components['minecraft:navigation.generic'] = { is_amphibious: true, can_path_over_water: false, can_swim: true, can_walk: true, can_sink: false, avoid_damage_blocks: true };
                components['minecraft:movement.amphibious'] = { max_turn: 5.0 };
                components['minecraft:underwater_movement'] = { value: Math.max(0.1, walkSpeed * 0.8) };
                components['minecraft:breathable'] = { total_supply: 15, suffocate_time: 0, breathes_air: true, breathes_water: true };
                components['minecraft:behavior.random_stroll'] = { priority: 6, speed_multiplier: 1.0 };
                components['minecraft:behavior.random_swim'] = { priority: 7, speed_multiplier: 1.0, xz_dist: 16, y_dist: 4, interval: 60 };
            } else {
                components['minecraft:movement.basic'] = {};
                components['minecraft:navigation.walk'] = { can_path_over_water: true, avoid_water: true, avoid_damage_blocks: true };
                components['minecraft:behavior.random_stroll'] = { priority: 6, speed_multiplier: 1.0 };
            }
        };
        movementFor(archetype);

        // Shared goals
        if (archetype !== 'aquatic') components['minecraft:behavior.float'] = { priority: 0 };
        components['minecraft:behavior.look_at_player'] = { priority: 8, look_distance: 6.0, probability: 0.02 };
        components['minecraft:behavior.random_look_around'] = { priority: 9 };

        // Combat profile
        if (archetype === 'hostile') {
            components['minecraft:attack'] = { damage: attackDamage };
            components['minecraft:behavior.hurt_by_target'] = { priority: 1 };
            components['minecraft:behavior.nearest_attackable_target'] = {
                priority: 2, must_see: true, reselect_targets: true,
                entity_types: [{ filters: { any_of: [{ test: 'is_family', subject: 'other', value: 'player' }, { test: 'is_family', subject: 'other', value: 'irongolem' }] }, max_dist: 16 }]
            };
            components['minecraft:behavior.melee_attack'] = { priority: 3, speed_multiplier: 1.2, track_target: true };
            components['minecraft:type_family'].family.push('monster');
        } else if (archetype === 'neutral') {
            components['minecraft:attack'] = { damage: attackDamage };
            components['minecraft:behavior.hurt_by_target'] = { priority: 1 };
            components['minecraft:behavior.melee_attack'] = { priority: 3, speed_multiplier: 1.2, track_target: true };
        } else {
            components['minecraft:behavior.panic'] = { priority: 1, speed_multiplier: 1.25 };
        }

        // Goals analysed from the Java mod's bytecode / source override the archetype defaults
        const custom = (options && options.behaviorComponents) || entity.behaviorComponents;
        if (custom && Object.keys(custom).length > 0) {
            const movementKeys = /^minecraft:(navigation\.|movement\.|can_fly|underwater_movement|breathable|physics)/;
            for (const [k, v] of Object.entries(custom)) {
                if (movementKeys.test(k)) continue; // movement stays consistent with the archetype
                components[k] = v;
            }
            const attacks = custom['minecraft:behavior.melee_attack'] || custom['minecraft:behavior.ranged_attack'];
            if (attacks && !components['minecraft:attack']) components['minecraft:attack'] = { damage: attackDamage };
        }
        if (components['minecraft:behavior.melee_attack'] && !components['minecraft:attack']) {
            components['minecraft:attack'] = { damage: attackDamage };
        }
        components['minecraft:type_family'].family = [...new Set(components['minecraft:type_family'].family)];

        // Breeding (only when the Java mob actually breeds or is tempted)
        const tempt = components['minecraft:behavior.tempt'];
        const canBreed = !!components['minecraft:behavior.breed'] || (archetype === 'passive' && !!tempt);
        if (canBreed) {
            const breedItems = (tempt && Array.isArray(tempt.items) && tempt.items.length) ? tempt.items : ['wheat'];
            const breed = components['minecraft:behavior.breed'] || { priority: 3, speed_multiplier: 1.0 };
            delete components['minecraft:behavior.breed'];
            componentGroups.baby = {
                'minecraft:is_baby': {},
                'minecraft:scale': { value: 0.5 },
                'minecraft:ageable': { duration: 1200, feed_items: breedItems, grow_up: { event: 'grow_up', target: 'self' } },
                'minecraft:behavior.follow_parent': { priority: 5, speed_multiplier: 1.1 }
            };
            componentGroups.adult = {
                'minecraft:experience_reward': { on_bred: 'math.random(1,7)', on_death: 'query.last_hit_by_player ? math.random(1,3) : 0' },
                'minecraft:breedable': {
                    require_tame: false, breed_items: breedItems,
                    breeds_with: { mate_type: fullId, baby_type: fullId, breed_event: { event: 'minecraft:entity_born', target: 'baby' } }
                },
                'minecraft:behavior.breed': { priority: breed.priority || 3, speed_multiplier: breed.speed_multiplier || 1.0 }
            };
            events['minecraft:entity_born'] = { add: { component_groups: ['baby'] } };
            events.grow_up = { remove: { component_groups: ['baby'] }, add: { component_groups: ['adult'] } };
        } else {
            components['minecraft:experience_reward'] = { on_death: 'query.last_hit_by_player ? math.random(1,3) : 0' };
        }

        // Skin variants picked at spawn
        const variantCount = Array.isArray(entity.variants) ? entity.variants.filter(v => v && v.data).length : 0;
        const spawnSteps = [];
        if (canBreed) {
            spawnSteps.push({ randomize: [{ weight: 95, add: { component_groups: ['adult'] } }, { weight: 5, add: { component_groups: ['baby'] } }] });
        }
        if (variantCount > 1) {
            const pick = [];
            for (let i = 0; i < variantCount; i++) {
                componentGroups[`variant_${i}`] = { 'minecraft:variant': { value: i } };
                pick.push({ weight: 1, add: { component_groups: [`variant_${i}`] } });
            }
            spawnSteps.push({ randomize: pick });
        }
        if (spawnSteps.length === 1) events['minecraft:entity_spawned'] = spawnSteps[0];
        else if (spawnSteps.length > 1) events['minecraft:entity_spawned'] = { sequence: spawnSteps };

        // Loot table converted from the Java mod
        if (entity.lootTable && typeof entity.lootTable === 'object') {
            const conv = this.convertLootTable(entity.lootTable, ns);
            if (conv && conv.pools && conv.pools.length) {
                files[`loot_tables/entities/${ns}/${entityId}.json`] = JSON.stringify(conv, null, 2);
                components['minecraft:loot'] = { table: `loot_tables/entities/${ns}/${entityId}.json` };
            }
        }

        components = this.sanitizeEntityComponents(components, report, entityId);
        for (const [g, comps] of Object.entries(componentGroups)) componentGroups[g] = this.sanitizeEntityComponents(comps, report, entityId);

        const entityDef = {
            description: { identifier: fullId, is_spawnable: true, is_summonable: true, is_experimental: false },
            components
        };
        if (Object.keys(componentGroups).length) entityDef.component_groups = componentGroups;
        if (Object.keys(events).length) entityDef.events = events;
        files[`entities/${entityId}.json`] = JSON.stringify({ format_version: '1.20.80', 'minecraft:entity': entityDef }, null, 2);

        if (options.spawnRules !== false) {
            const spawnRule = this.buildSpawnRule(entity, Object.assign({}, options, { namespace: ns }));
            if (spawnRule) files[`spawn_rules/${entityId}.json`] = JSON.stringify(spawnRule, null, 2);
        }
        files['texts/en_US.lang'] = `entity.${fullId}.name=${entity.name || this.titleCaseId(entityId)}\n`;
        return files;
    }

    /**
     * Generates a 64x64 PNG pack icon.
     */
    static createDefaultPackIcon() {
        const MP = typeof ModParser !== 'undefined' ? ModParser : _ModParser;
        if (MP && MP.encodePng) {
            const g = [21, 166, 51], d = [20, 22, 26];
            return MP.encodePng(64, 64, (x, y) => {
                const inner = x >= 16 && x < 48 && y >= 16 && y < 48;
                const core = x >= 26 && x < 38 && y >= 26 && y < 38;
                return core ? [...d, 255] : inner ? [...g, 255] : [250, 249, 245, 255];
            });
        }
        return new Uint8Array(0);
    }

    static resolvePackIcon(options = {}) {
        const raw = options.packIcon || options.customIcon || options.iconData || (options.mod && options.mod.customIcon);
        const bytes = this.toBytes(raw);
        // must be a real PNG (signature check)
        if (bytes && bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return bytes;
        return this.createDefaultPackIcon();
    }

    /**
     * Formats pack description including mod description and required publishing attribution.
     */
    static formatPackDescription(baseSummary = '', options = {}) {
        const creditDisclaimer = 'Renderphoenix is publishing this , for pocket edition, but credits goes to owners, for contact, visit https://renderphoenix.com';
        let modDesc = '';
        if (typeof options.description === 'string' && options.description.trim()) modDesc = options.description.trim();
        else if (options.mod && typeof options.mod.description === 'string' && options.mod.description.trim()) modDesc = options.mod.description.trim();
        const authors = options.authors || (options.mod && options.mod.authors);
        const parts = [];
        if (modDesc) parts.push(modDesc);
        if (baseSummary && baseSummary.trim() && baseSummary.trim() !== modDesc) parts.push(baseSummary.trim());
        if (authors && !modDesc.includes(String(authors))) parts.push(`Original mod by: ${authors}`);
        if (options.attribution !== false) parts.push(creditDisclaimer);
        return parts.join('\n\n');
    }

    // ======================================================================
    // Items
    // ======================================================================

    static buildItemBehaviorPack(item, options = {}, ctx = {}) {
        const ns = this.cleanNs(options.namespace);
        const cleanId = this.cleanId(item.id);
        const identifier = `${ns}:${cleanId}`;
        const displayName = item.displayName || this.titleCaseId(cleanId);
        const iType = item.itemType || '';
        const iconKey = ctx.iconKey || `${ns}_${cleanId}`;

        let category = 'items';
        let group;
        if (item.isFood) { category = 'nature'; group = 'itemGroup.name.miscFood'; }
        else if (iType === 'bow') { category = 'equipment'; group = 'itemGroup.name.bow'; }
        else if (iType === 'crossbow') { category = 'equipment'; group = 'itemGroup.name.crossbow'; }
        else if (iType === 'shield') { category = 'equipment'; group = 'itemGroup.name.shield'; }
        else if (['sword', 'dagger', 'trident'].includes(iType) || item.category === 'Weapon') { category = 'equipment'; group = 'itemGroup.name.sword'; }
        else if (['pickaxe', 'axe', 'shovel', 'hoe'].includes(iType)) { category = 'equipment'; group = `itemGroup.name.${iType}`; }
        else if (item.armor) {
            category = 'equipment';
            const slot = item.armor.slot || item.wearableSlot;
            group = slot === 'slot.armor.head' ? 'itemGroup.name.helmet' : slot === 'slot.armor.legs' ? 'itemGroup.name.leggings' : slot === 'slot.armor.feet' ? 'itemGroup.name.boots' : 'itemGroup.name.chestplate';
        } else if (iType === 'arrow') { group = 'itemGroup.name.arrow'; }

        const handEquipped = !!(item.tool || ['sword', 'dagger', 'trident', 'axe', 'pickaxe', 'shovel', 'hoe', 'bow', 'crossbow'].includes(iType));
        const isTool = ['sword', 'dagger', 'trident', 'axe', 'pickaxe', 'shovel', 'hoe', 'shears', 'fishing_rod', 'bow', 'crossbow'].includes(iType) || !!item.tool;
        const maxStack = isTool || item.armor || iType === 'shield' ? 1 : Math.min(64, Math.max(1, Number(item.maxStackSize) || 64));

        const comps = {
            'minecraft:icon': { textures: { default: iconKey } },
            'minecraft:display_name': { value: displayName },
            'minecraft:max_stack_size': { value: maxStack }
        };
        if (handEquipped) comps['minecraft:hand_equipped'] = { value: true };
        if (item.foil) comps['minecraft:glint'] = true;
        const tags = [];

        if (item.isFood && item.food) {
            comps['minecraft:food'] = {
                nutrition: Math.max(0, Math.round(item.food.nutrition || 4)),
                saturation_modifier: typeof item.food.saturation_modifier === 'number' ? item.food.saturation_modifier : 0.6,
                can_always_eat: !!item.food.canAlwaysEat
            };
            if (/stew|soup/.test(cleanId)) comps['minecraft:food'].using_converts_to = 'minecraft:bowl';
            else if (/bottle|flask/.test(cleanId)) comps['minecraft:food'].using_converts_to = 'minecraft:glass_bottle';
            comps['minecraft:use_animation'] = iType === 'drink' ? 'drink' : 'eat';
            comps['minecraft:use_modifiers'] = { use_duration: item.food.fast ? 0.8 : 1.6, movement_modifier: 0.35 };
            if (item.food.isMeat) tags.push('minecraft:is_meat');
            tags.push('minecraft:is_food');
        } else if (iType === 'drink') {
            comps['minecraft:food'] = { nutrition: 0, saturation_modifier: 0, can_always_eat: true, using_converts_to: 'minecraft:glass_bottle' };
            comps['minecraft:use_animation'] = 'drink';
            comps['minecraft:use_modifiers'] = { use_duration: 1.6, movement_modifier: 0.35 };
        }

        if (iType === 'bow' || iType === 'crossbow') {
            comps['minecraft:use_animation'] = iType === 'bow' ? 'bow' : 'crossbow';
            comps['minecraft:use_modifiers'] = { use_duration: iType === 'bow' ? 72000 : 1.25, movement_modifier: 0.35 };
            comps['minecraft:shooter'] = {
                charge_on_draw: iType === 'bow', max_draw_duration: 1.0, scale_power_by_draw_duration: true,
                ammunition: [{ item: 'minecraft:arrow', use_offhand: true, search_inventory: true, use_in_creative: true }]
            };
            comps['minecraft:enchantable'] = { slot: iType, value: 1 };
        } else if (iType === 'shield') {
            comps['minecraft:wearable'] = { slot: 'slot.weapon.offhand' };
            comps['minecraft:allow_off_hand'] = { value: true };
        }

        if (iType === 'throwable') {
            comps['minecraft:throwable'] = { do_swing_animation: true, launch_power_scale: 1.0, max_launch_power: 1.0 };
            comps['minecraft:projectile'] = { projectile_entity: 'minecraft:snowball', minimum_critical_power: 1.0 };
            comps['minecraft:max_stack_size'] = { value: Math.min(16, maxStack) };
        }

        if (item.tool) {
            if (item.tool.damage) comps['minecraft:damage'] = { value: Math.max(1, Math.round(item.tool.damage)) };
            if (item.tool.durability) comps['minecraft:durability'] = { max_durability: Math.max(1, Math.round(item.tool.durability)) };
        }
        const diggerTags = { pickaxe: "query.any_tag('stone','metal','minecraft:is_pickaxe_item_destructible')", axe: "query.any_tag('wood','pumpkin','plant','minecraft:is_axe_item_destructible')", shovel: "query.any_tag('dirt','sand','gravel','grass','snow','minecraft:is_shovel_item_destructible')", hoe: "query.any_tag('minecraft:is_hoe_item_destructible','plant','crop')" };
        if (diggerTags[iType]) {
            comps['minecraft:digger'] = { use_efficiency: true, destroy_speeds: [{ block: { tags: diggerTags[iType] }, speed: 6 }] };
            comps['minecraft:enchantable'] = { slot: iType, value: 10 };
            tags.push(`minecraft:is_${iType}`, 'minecraft:is_tool');
        } else if (['sword', 'dagger'].includes(iType)) {
            comps['minecraft:enchantable'] = { slot: 'sword', value: 10 };
            tags.push('minecraft:is_sword', 'minecraft:is_tool');
        }

        if (item.armor) {
            const slot = item.armor.slot || item.wearableSlot || 'slot.armor.chest';
            comps['minecraft:wearable'] = { slot, protection: Math.max(0, Math.round(item.armor.protection || 0)) };
            if (item.armor.durability && !comps['minecraft:durability']) comps['minecraft:durability'] = { max_durability: Math.round(item.armor.durability) };
            const enchSlot = { 'slot.armor.head': 'armor_head', 'slot.armor.chest': 'armor_torso', 'slot.armor.legs': 'armor_legs', 'slot.armor.feet': 'armor_feet' }[slot];
            if (enchSlot) comps['minecraft:enchantable'] = { slot: enchSlot, value: 10 };
            tags.push('minecraft:is_armor');
        }

        if (item.cooldown && typeof item.cooldown === 'object') comps['minecraft:cooldown'] = item.cooldown;
        if (tags.length) comps['minecraft:tags'] = { tags: [...new Set(tags)] };

        const description = { identifier, menu_category: group ? { category, group } : { category } };
        return {
            [`items/${cleanId}.json`]: JSON.stringify({ format_version: '1.21.0', 'minecraft:item': { description, components: comps } }, null, 2),
            'texts/en_US.lang': `item.${identifier}.name=${displayName}\n`
        };
    }

    static buildItemResourcePack(item, options = {}, ctx = {}) {
        const ns = this.cleanNs(options.namespace);
        const cleanId = this.cleanId(item.id);
        const identifier = `${ns}:${cleanId}`;
        const files = {};
        const texPath = `textures/items/${ns}/${cleanId}`;
        files[`${texPath}.png`] = this.toBytes(item.textureData) || this.placeholderPng(16, '#b07ad9');

        // 3D items: attachable rendered in hand
        if (item.is3D && item.geometry && Array.isArray(item.geometry.bones) && item.geometry.bones.some(b => (b.cubes || []).length)) {
            const geoId = `geometry.${ns}.item.${cleanId}`;
            files[`models/entity/items/${cleanId}.geo.json`] = this.geometryFile(item.geometry, geoId, 'q.item_slot_to_bone_name(c.item_slot)');
            const rc = (ctx && ctx.itemRcName) || `controller.render.${ns}.item`;
            files[`attachables/${cleanId}.json`] = JSON.stringify({
                format_version: '1.10.0',
                'minecraft:attachable': {
                    description: {
                        identifier,
                        materials: { default: 'entity_alphatest', enchanted: 'entity_alphatest_glint' },
                        textures: { default: texPath, enchanted: 'textures/misc/enchanted_item_glint' },
                        geometry: { default: geoId },
                        render_controllers: [rc]
                    }
                }
            }, null, 2);
        }
        files['texts/en_US.lang'] = `item.${identifier}.name=${item.displayName || this.titleCaseId(cleanId)}\n`;
        return { files, texPath };
    }

    // ======================================================================
    // Blocks
    // ======================================================================

    static clampBox(box) {
        if (!box || !Array.isArray(box.origin) || !Array.isArray(box.size)) return null;
        const o = box.origin.map(Number), s = box.size.map(Number);
        if (o.concat(s).some(v => !isFinite(v))) return null;
        const lo = [-8, 0, -8], hi = [8, 16, 8];
        const origin = o.map((v, i) => Math.min(hi[i], Math.max(lo[i], v)));
        const size = s.map((v, i) => Math.max(0, Math.min(hi[i] - origin[i], v)));
        if (size.some(v => v <= 0)) return null;
        return { origin, size };
    }

    static buildBlockBehaviorPack(block, options = {}, ctx = {}) {
        const ns = this.cleanNs(options.namespace);
        const cleanId = this.cleanId(block.id);
        const identifier = `${ns}:${cleanId}`;
        const displayName = block.displayName || this.titleCaseId(cleanId);
        const files = {};

        const is3D = !!(block.is3D && block.geometry && Array.isArray(block.geometry.bones) && block.geometry.bones.some(b => (b.cubes || []).length));
        const geoId = is3D ? `geometry.${ns}.block.${cleanId}` : 'minecraft:geometry.full_block';
        const renderMethod = (block.renderMethod) || (block.isTransparent || is3D ? 'alpha_test' : 'opaque');
        const faceKeys = ctx.faceKeys || null;
        const materialInstances = {};
        if (faceKeys) {
            materialInstances['*'] = { texture: faceKeys.north || faceKeys.up, render_method: renderMethod };
            for (const f of ['up', 'down', 'north', 'south', 'east', 'west']) {
                if (faceKeys[f] && faceKeys[f] !== materialInstances['*'].texture) materialInstances[f] = { texture: faceKeys[f], render_method: renderMethod };
            }
        } else {
            materialInstances['*'] = { texture: ctx.textureKey || `${ns}_${cleanId}`, render_method: renderMethod };
        }

        const hardness = Number(block.hardness);
        const components = {
            'minecraft:destructible_by_mining': { seconds_to_destroy: isFinite(hardness) && hardness >= 0 ? hardness : 1.5 },
            'minecraft:destructible_by_explosion': { explosion_resistance: Math.max(0, Number(block.resistance) || 6) },
            'minecraft:geometry': geoId,
            'minecraft:material_instances': materialInstances,
            'minecraft:light_dampening': (block.isTransparent || is3D) ? 0 : 15,
            'minecraft:loot': `loot_tables/blocks/${ns}/${cleanId}.json`,
            'minecraft:map_color': block.mapColor || '#8a8a8a'
        };
        const light = Math.round(Number(block.lightEmission) || 0);
        if (light > 0) components['minecraft:light_emission'] = Math.min(15, light);

        const box = this.clampBox(block.collisionBox || (is3D && block.geometry && block.geometry.collision_box));
        if (block.noCollision) components['minecraft:collision_box'] = false;
        else if (box) components['minecraft:collision_box'] = box;
        if (box) components['minecraft:selection_box'] = box;

        files[`blocks/${cleanId}.json`] = JSON.stringify({
            format_version: '1.21.0',
            'minecraft:block': {
                description: { identifier, menu_category: { category: 'construction' } },
                components
            }
        }, null, 2);

        // Loot: converted Java table, or drop itself
        let loot = block.lootTable ? this.convertLootTable(block.lootTable, ns) : null;
        if (!loot || !loot.pools || !loot.pools.length) loot = { pools: [{ rolls: 1, entries: [{ type: 'item', name: identifier, weight: 1 }] }] };
        files[`loot_tables/blocks/${ns}/${cleanId}.json`] = JSON.stringify(loot, null, 2);
        files['texts/en_US.lang'] = `tile.${identifier}.name=${displayName}\n`;
        return files;
    }

    static buildBlockResourcePack(block, options = {}) {
        const ns = this.cleanNs(options.namespace);
        const cleanId = this.cleanId(block.id);
        const files = {};
        const atlas = {};
        let faceKeys = null;

        if (block.faceTextures) {
            faceKeys = {};
            const byPath = {};
            for (const [face, tex] of Object.entries(block.faceTextures)) {
                if (!tex || !tex.data) continue;
                const base = this.cleanId(String(tex.name || face).replace(/\.png$/i, ''));
                const key = `${ns}_${base}`;
                if (!byPath[key]) {
                    byPath[key] = true;
                    files[`textures/blocks/${ns}/${base}.png`] = this.toBytes(tex.data);
                    atlas[key] = { textures: `textures/blocks/${ns}/${base}` };
                }
                faceKeys[face] = key;
            }
            if (!Object.keys(faceKeys).length) faceKeys = null;
        }
        const textureKey = `${ns}_${cleanId}`;
        if (!faceKeys) {
            files[`textures/blocks/${ns}/${cleanId}.png`] = this.toBytes(block.textureData) || this.placeholderPng(16, '#9aa0a6');
            atlas[textureKey] = { textures: `textures/blocks/${ns}/${cleanId}` };
        }

        const is3D = !!(block.is3D && block.geometry && Array.isArray(block.geometry.bones) && block.geometry.bones.some(b => (b.cubes || []).length));
        if (is3D) {
            files[`models/blocks/${cleanId}.geo.json`] = this.geometryFile(block.geometry, `geometry.${ns}.block.${cleanId}`);
        }
        files['texts/en_US.lang'] = `tile.${ns}:${cleanId}.name=${block.displayName || this.titleCaseId(cleanId)}\n`;
        return { files, atlas, faceKeys, textureKey, sound: block.soundType || 'stone' };
    }

    // ======================================================================
    // Recipes, loot tables, spawn rules
    // ======================================================================

    static get TAG_TO_BEDROCK() {
        return {
            'forge:rods/wooden': 'minecraft:stick', 'c:rods/wooden': 'minecraft:stick', 'c:wooden_rods': 'minecraft:stick',
            'forge:ingots/iron': 'minecraft:iron_ingot', 'c:ingots/iron': 'minecraft:iron_ingot', 'c:iron_ingots': 'minecraft:iron_ingot',
            'forge:ingots/gold': 'minecraft:gold_ingot', 'c:ingots/gold': 'minecraft:gold_ingot', 'c:gold_ingots': 'minecraft:gold_ingot',
            'forge:ingots/copper': 'minecraft:copper_ingot', 'c:ingots/copper': 'minecraft:copper_ingot', 'c:copper_ingots': 'minecraft:copper_ingot',
            'forge:ingots/netherite': 'minecraft:netherite_ingot', 'c:ingots/netherite': 'minecraft:netherite_ingot',
            'forge:gems/diamond': 'minecraft:diamond', 'c:gems/diamond': 'minecraft:diamond', 'c:diamonds': 'minecraft:diamond',
            'forge:gems/emerald': 'minecraft:emerald', 'c:gems/emerald': 'minecraft:emerald', 'c:emeralds': 'minecraft:emerald',
            'forge:gems/amethyst': 'minecraft:amethyst_shard', 'c:gems/amethyst': 'minecraft:amethyst_shard',
            'forge:gems/quartz': 'minecraft:quartz', 'c:gems/quartz': 'minecraft:quartz',
            'forge:gems/lapis': 'minecraft:lapis_lazuli', 'c:gems/lapis': 'minecraft:lapis_lazuli',
            'forge:dusts/redstone': 'minecraft:redstone', 'c:dusts/redstone': 'minecraft:redstone', 'c:redstone_dusts': 'minecraft:redstone',
            'forge:dusts/glowstone': 'minecraft:glowstone_dust', 'c:dusts/glowstone': 'minecraft:glowstone_dust',
            'forge:leather': 'minecraft:leather', 'c:leathers': 'minecraft:leather', 'c:leather': 'minecraft:leather',
            'forge:bones': 'minecraft:bone', 'c:bones': 'minecraft:bone', 'forge:feathers': 'minecraft:feather', 'c:feathers': 'minecraft:feather',
            'forge:string': 'minecraft:string', 'c:strings': 'minecraft:string', 'c:string': 'minecraft:string',
            'forge:cobblestone': 'minecraft:cobblestone', 'c:cobblestones': 'minecraft:cobblestone', 'forge:stone': 'minecraft:stone', 'c:stones': 'minecraft:stone',
            'forge:glass': 'minecraft:glass', 'c:glass_blocks': 'minecraft:glass', 'forge:obsidian': 'minecraft:obsidian', 'c:obsidians': 'minecraft:obsidian',
            'forge:nuggets/iron': 'minecraft:iron_nugget', 'c:nuggets/iron': 'minecraft:iron_nugget', 'forge:nuggets/gold': 'minecraft:gold_nugget', 'c:nuggets/gold': 'minecraft:gold_nugget',
            'forge:chests/wooden': 'minecraft:chest', 'c:chests/wooden': 'minecraft:chest', 'forge:ender_pearls': 'minecraft:ender_pearl', 'c:ender_pearls': 'minecraft:ender_pearl',
            'forge:slimeballs': 'minecraft:slime_ball', 'c:slime_balls': 'minecraft:slime_ball', 'forge:gunpowder': 'minecraft:gunpowder', 'c:gunpowders': 'minecraft:gunpowder',
            'forge:eggs': 'minecraft:egg', 'c:eggs': 'minecraft:egg', 'forge:sand': 'minecraft:sand', 'c:sands': 'minecraft:sand', 'minecraft:sand': 'minecraft:sand',
            'forge:gravel': 'minecraft:gravel', 'c:gravels': 'minecraft:gravel', 'forge:crops/wheat': 'minecraft:wheat', 'c:crops/wheat': 'minecraft:wheat',
            'forge:seeds': 'minecraft:wheat_seeds', 'c:seeds': 'minecraft:wheat_seeds', 'forge:rods/blaze': 'minecraft:blaze_rod', 'c:rods/blaze': 'minecraft:blaze_rod',
            'forge:dyes/black': 'minecraft:black_dye', 'forge:dyes/white': 'minecraft:white_dye', 'forge:dyes/red': 'minecraft:red_dye',
            'forge:heads': 'minecraft:skull', 'minecraft:coals': 'minecraft:coal', 'minecraft:arrows': 'minecraft:arrow', 'minecraft:fishes': 'minecraft:cod',
            'minecraft:boats': 'minecraft:oak_boat', 'minecraft:saplings': 'minecraft:oak_sapling', 'minecraft:flowers': 'minecraft:dandelion',
            'minecraft:small_flowers': 'minecraft:dandelion', 'minecraft:leaves': 'minecraft:oak_leaves', 'minecraft:sand': 'minecraft:sand',
            'minecraft:wooden_slabs': 'minecraft:oak_slab', 'minecraft:wooden_stairs': 'minecraft:oak_stairs', 'minecraft:carpets': 'minecraft:white_carpet',
            'minecraft:beds': 'minecraft:bed', 'minecraft:candles': 'minecraft:candle', 'minecraft:anvil': 'minecraft:anvil'
        };
    }

    /** Bedrock item tags that recipes may reference directly with { "tag": ... }. */
    static get RECIPE_TAGS() {
        return { 'minecraft:planks': 'minecraft:planks', 'minecraft:logs': 'minecraft:logs', 'minecraft:logs_that_burn': 'minecraft:logs_that_burn', 'minecraft:wool': 'minecraft:wool', 'forge:wool': 'minecraft:wool', 'c:wools': 'minecraft:wool', 'minecraft:stone_crafting_materials': 'minecraft:stone_crafting_materials', 'minecraft:stone_tool_materials': 'minecraft:stone_tool_materials', 'minecraft:soul_fire_base_blocks': 'minecraft:soul_fire_base_blocks', 'minecraft:wooden_slabs': 'minecraft:wooden_slabs', 'forge:rods/wooden_planks': 'minecraft:planks' };
    }

    /** Java item ids that changed name in Bedrock. */
    static get JAVA_TO_BEDROCK_ITEMS() {
        return {
            'minecraft:turtle_scute': 'minecraft:turtle_scute', 'minecraft:scute': 'minecraft:turtle_scute',
            'minecraft:snow_block': 'minecraft:snow', 'minecraft:melon_slice': 'minecraft:melon_slice',
            'minecraft:zombified_piglin_spawn_egg': 'minecraft:zombie_pigman_spawn_egg', 'minecraft:mooshroom_spawn_egg': 'minecraft:mooshroom_spawn_egg',
            'minecraft:cod': 'minecraft:cod', 'minecraft:enchanted_golden_apple': 'minecraft:enchanted_golden_apple',
            'minecraft:magma_block': 'minecraft:magma', 'minecraft:nether_bricks': 'minecraft:nether_brick', 'minecraft:nether_brick': 'minecraft:netherbrick',
            'minecraft:red_nether_bricks': 'minecraft:red_nether_brick', 'minecraft:end_stone_bricks': 'minecraft:end_bricks',
            'minecraft:slime_block': 'minecraft:slime', 'minecraft:dead_bush': 'minecraft:deadbush', 'minecraft:lily_pad': 'minecraft:waterlily',
            'minecraft:cobweb': 'minecraft:web', 'minecraft:sugar_cane': 'minecraft:sugar_cane', 'minecraft:terracotta': 'minecraft:hardened_clay',
            'minecraft:rose_bush': 'minecraft:rose_bush', 'minecraft:jack_o_lantern': 'minecraft:lit_pumpkin', 'minecraft:spawner': 'minecraft:mob_spawner',
            'minecraft:note_block': 'minecraft:noteblock', 'minecraft:powered_rail': 'minecraft:golden_rail', 'minecraft:shulker_shell': 'minecraft:shulker_shell',
            'minecraft:popped_chorus_fruit': 'minecraft:popped_chorus_fruit', 'minecraft:nether_quartz_ore': 'minecraft:quartz_ore',
            'minecraft:map': 'minecraft:empty_map', 'minecraft:filled_map': 'minecraft:filled_map', 'minecraft:firework_rocket': 'minecraft:firework_rocket',
            'minecraft:dirt_path': 'minecraft:grass_path', 'minecraft:grass_block': 'minecraft:grass_block', 'minecraft:short_grass': 'minecraft:short_grass'
        };
    }

    /**
     * Converts a Java recipe. ctx.known(id) tells whether a custom item/block exists in the pack;
     * recipes using unknown ingredients are skipped (Bedrock rejects the whole file otherwise).
     */
    static convertRecipe(recipe, namespace = 'custom', ctx = {}) {
        if (!recipe || !recipe.json) return null;
        const j = recipe.json;
        const ns = this.cleanNs(namespace);
        const rawType = String(j.type || '').replace(/^minecraft:/, '');
        const cleanId = this.cleanId(recipe.name || 'recipe');
        const identifier = `${ns}:${cleanId}`;
        const known = ctx.known || (() => true);
        let failed = null;

        const mapId = (raw) => {
            const id = String(raw || '').toLowerCase();
            if (!id) return null;
            if (id.startsWith('minecraft:')) return this.JAVA_TO_BEDROCK_ITEMS[id] || id;
            const mapped = `${ns}:${this.cleanId(id.split(':').pop())}`;
            return known(mapped) ? mapped : null;
        };
        const ingredient = (ing) => {
            if (!ing) return null;
            if (Array.isArray(ing)) { for (const alt of ing) { const r = ingredient(alt); if (r) return r; } return null; }
            if (typeof ing === 'string') { const id = mapId(ing); return id ? { item: id } : null; }
            if (ing.item) { const id = mapId(ing.item); return id ? { item: id } : null; }
            if (ing.tag) {
                const tag = String(ing.tag).toLowerCase();
                if (this.RECIPE_TAGS[tag]) return { tag: this.RECIPE_TAGS[tag] };
                if (this.TAG_TO_BEDROCK[tag]) return { item: this.TAG_TO_BEDROCK[tag] };
                return null;
            }
            return null;
        };
        const need = (ing, what) => { const r = ingredient(ing); if (!r && !failed) failed = what; return r; };
        const result = (res) => {
            const id = typeof res === 'string' ? res : (res && (res.item || res.id));
            const mapped = mapId(id);
            if (!mapped) { if (!failed) failed = `result ${id}`; return null; }
            const count = res && typeof res.count === 'number' ? res.count : 1;
            return count > 1 ? { item: mapped, count } : { item: mapped };
        };
        const wrap = (type, body) => ({ path: `recipes/${cleanId}.json`, content: JSON.stringify({ format_version: '1.20.10', [type]: Object.assign({ description: { identifier } }, body) }, null, 2) });

        if (rawType === 'crafting_shaped') {
            if (!Array.isArray(j.pattern) || !j.key || !j.result) return null;
            const key = {};
            for (const [k, v] of Object.entries(j.key)) key[k] = need(v, `ingredient ${JSON.stringify(v)}`);
            const res = result(j.result);
            if (failed) return { skipped: failed };
            return wrap('minecraft:recipe_shaped', { tags: ['crafting_table'], pattern: j.pattern, key, result: res });
        }
        if (rawType === 'crafting_shapeless') {
            if (!Array.isArray(j.ingredients) || !j.result) return null;
            const ingredients = j.ingredients.map(i => need(i, `ingredient ${JSON.stringify(i)}`));
            const res = result(j.result);
            if (failed) return { skipped: failed };
            return wrap('minecraft:recipe_shapeless', { tags: ['crafting_table'], ingredients, result: res });
        }
        if (['smelting', 'blasting', 'smoking', 'campfire_cooking'].includes(rawType)) {
            const input = need(j.ingredient, `ingredient ${JSON.stringify(j.ingredient)}`);
            const res = result(j.result);
            if (failed) return { skipped: failed };
            if (input.tag) return { skipped: 'furnace recipes cannot use tags' };
            const tags = rawType === 'blasting' ? ['blast_furnace'] : rawType === 'smoking' ? ['smoker', 'campfire', 'soul_campfire'] : rawType === 'campfire_cooking' ? ['campfire', 'soul_campfire'] : ['furnace'];
            return wrap('minecraft:recipe_furnace', { tags, input: input.item, output: res.item });
        }
        if (rawType === 'stonecutting') {
            const input = need(j.ingredient, 'ingredient');
            const res = result(j.result || (j.result === undefined && j.item));
            if (failed) return { skipped: failed };
            if (typeof j.count === 'number' && j.count > 1) res.count = j.count;
            return wrap('minecraft:recipe_shapeless', { tags: ['stonecutter'], ingredients: [input], result: res });
        }
        if (rawType === 'smithing' || rawType === 'smithing_transform') {
            const base = need(j.base, 'base');
            const addition = need(j.addition, 'addition');
            const template = j.template ? need(j.template, 'template') : { item: 'minecraft:netherite_upgrade_smithing_template' };
            const res = result(j.result);
            if (failed) return { skipped: failed };
            return wrap('minecraft:recipe_smithing_transform', { tags: ['smithing_table'], template: template.item || 'minecraft:netherite_upgrade_smithing_template', base: base.item, addition: addition.item, result: res.item });
        }
        return { skipped: `recipe type ${j.type || 'unknown'} has no Bedrock equivalent` };
    }

    /**
     * Converts a Java entity or block loot table JSON into Bedrock format.
     * Entries pointing at items that do not exist in the pack are dropped.
     */
    static convertLootTable(lootJson, namespace = 'custom', known = null) {
        if (!lootJson || typeof lootJson !== 'object' || !Array.isArray(lootJson.pools)) return null;
        const ns = this.cleanNs(namespace);
        const isKnown = known || (this._knownIds ? (id => this._knownIds(id)) : (() => true));
        const mapName = raw => {
            const id = String(raw || '').toLowerCase();
            if (!id) return null;
            if (id.startsWith('minecraft:')) return this.JAVA_TO_BEDROCK_ITEMS[id] || id;
            const mapped = `${ns}:${this.cleanId(id.split(':').pop())}`;
            return isKnown(mapped) ? mapped : null;
        };
        const range = v => {
            if (typeof v === 'number') return v;
            if (v && typeof v === 'object') {
                if (typeof v.min === 'number' || typeof v.max === 'number') return { min: v.min != null ? v.min : 1, max: v.max != null ? v.max : (v.min != null ? v.min : 1) };
                if (typeof v.value === 'number') return v.value;
            }
            return 1;
        };
        const pools = [];
        for (const pool of lootJson.pools) {
            const entries = [];
            for (const entry of pool.entries || []) {
                const type = String(entry.type || '').replace(/^minecraft:/, '');
                const weight = typeof entry.weight === 'number' ? entry.weight : 1;
                if (type === 'empty') { entries.push({ type: 'empty', weight }); continue; }
                if (type !== 'item') continue;
                const name = mapName(entry.name || entry.item);
                if (!name) continue;
                const out = { type: 'item', name, weight };
                const functions = [];
                for (const fn of entry.functions || []) {
                    const f = String(fn.function || '').replace(/^minecraft:/, '');
                    if (f === 'set_count') functions.push({ function: 'set_count', count: range(fn.count) });
                    else if (f === 'looting_enchant' || f === 'enchanted_count_increase') {
                        const c = range(fn.count);
                        functions.push({ function: 'looting_enchant', count: typeof c === 'number' ? { min: 0, max: c } : c });
                    } else if (f === 'furnace_smelt') functions.push({ function: 'furnace_smelt', conditions: [{ condition: 'entity_properties', entity: 'this', properties: { on_fire: true } }] });
                    else if (f === 'set_damage') functions.push({ function: 'set_damage', damage: range(fn.damage) });
                }
                if (functions.length) out.functions = functions;
                entries.push(out);
            }
            if (!entries.some(e => e.type === 'item')) continue;
            const conditions = [];
            for (const cond of pool.conditions || []) {
                const c = String(cond.condition || '').replace(/^minecraft:/, '');
                if (c === 'killed_by_player') conditions.push({ condition: 'killed_by_player' });
                else if (c === 'random_chance') conditions.push({ condition: 'random_chance', chance: cond.chance != null ? cond.chance : 0.5 });
                else if (c === 'random_chance_with_looting' || c === 'random_chance_with_enchanted_bonus') {
                    conditions.push({ condition: 'random_chance_with_looting', chance: cond.chance != null ? (typeof cond.chance === 'number' ? cond.chance : 0.5) : 0.5, looting_multiplier: cond.looting_multiplier != null ? cond.looting_multiplier : 0.01 });
                }
            }
            const p = { rolls: range(pool.rolls), entries };
            if (conditions.length) p.conditions = conditions;
            pools.push(p);
        }
        return { pools };
    }

    /**
     * Builds Bedrock Spawn Rule JSON (BP/spawn_rules/<entity_id>.json)
     */
    static buildSpawnRule(entity, options = {}) {
        const ns = this.cleanNs(options.namespace || entity.modid);
        const entityId = this.cleanId(entity.id);
        const MP = typeof ModParser !== 'undefined' ? ModParser : _ModParser;
        const rule = entity.spawnRule || (MP ? MP.determineEntitySpawnRule(entity, {}) : {});
        const arch = entity.archetype || 'passive';
        const placement = options.spawnPlacement || rule.placement || (arch === 'aquatic' ? 'underwater' : 'surface');

        const condition = {};
        if (placement === 'underwater') condition['minecraft:spawns_underwater'] = {};
        else if (placement === 'underground') condition['minecraft:spawns_underground'] = {};
        else condition['minecraft:spawns_on_surface'] = {};

        const isMonster = (rule.populationControl || '') === 'monster' || arch === 'hostile';
        condition['minecraft:brightness_filter'] = {
            min: rule.lightMin !== undefined ? rule.lightMin : (isMonster ? 0 : 7),
            max: rule.lightMax !== undefined ? rule.lightMax : (isMonster ? 7 : 15),
            adjust_for_weather: isMonster
        };
        if (placement === 'surface' && !isMonster) condition['minecraft:spawns_on_block_filter'] = ['minecraft:grass_block', 'minecraft:sand', 'minecraft:snow', 'minecraft:dirt', 'minecraft:podzol'];
        condition['minecraft:weight'] = { default: Math.max(1, parseInt(options.spawnWeight !== undefined ? options.spawnWeight : (rule.weight || 20), 10) || 20) };

        let herdMin = rule.herdMin || 1, herdMax = rule.herdMax || 3;
        if (typeof options.spawnHerd === 'string' && options.spawnHerd.includes('-')) {
            const [a, b] = options.spawnHerd.split('-').map(p => parseInt(p.trim(), 10));
            if (!isNaN(a)) herdMin = a;
            if (!isNaN(b)) herdMax = b;
        }
        condition['minecraft:herd'] = { min_size: Math.max(1, herdMin), max_size: Math.max(herdMin, herdMax) };
        condition['minecraft:density_limit'] = { surface: isMonster ? 8 : 6, underground: 4 };

        const rawBiomes = (options.biomes && options.biomes.length) ? options.biomes : (rule.biomes || []);
        let biomes = [...new Set(rawBiomes.map(b => this.mapBiomeTag(b)).filter(Boolean))];
        if (!biomes.length) biomes = placement === 'underwater' ? ['ocean'] : ['plains', 'forest'];
        condition['minecraft:biome_filter'] = biomes.length === 1
            ? { test: 'has_biome_tag', operator: '==', value: biomes[0] }
            : { any_of: biomes.map(b => ({ test: 'has_biome_tag', operator: '==', value: b })) };

        const pop = ['animal', 'water_animal', 'monster', 'ambient'].includes(rule.populationControl) ? rule.populationControl
            : (isMonster ? 'monster' : placement === 'underwater' ? 'water_animal' : 'animal');
        return {
            format_version: '1.8.0',
            'minecraft:spawn_rules': {
                description: { identifier: `${ns}:${entityId}`, population_control: pop },
                conditions: [condition]
            }
        };
    }

    // ======================================================================
    // Packaging
    // ======================================================================

    /**
     * Converts entities, items, blocks, recipes and loot into ONE resource pack + behavior pack.
     * Returns { mcaddonBlob, rpBlob, bpBlob, report, ... }.
     */
    static async generateMultiAddonPackage(entities = [], options = {}) {
        const entityList = (Array.isArray(entities) ? entities : []).filter(Boolean);
        const blockList = (Array.isArray(options.blocks) ? options.blocks : []).filter(Boolean);
        const blockIdSet = new Set(blockList.map(b => this.cleanId(b.id)));
        // an item with the same id as a block would clash: the block provides its own item
        const itemList = (Array.isArray(options.items) ? options.items : []).filter(i => i && !blockIdSet.has(this.cleanId(i.id)));

        if (!entityList.length && !itemList.length && !blockList.length) {
            throw new Error('Nothing selected to convert');
        }
        if (typeof JSZip === 'undefined') throw new Error('JSZip library is required to build Bedrock add-ons');

        const ns = this.cleanNs(options.namespace);
        const opts = Object.assign({}, options, { namespace: ns });
        const packName = options.packName || `${ns} add-on`;
        const report = { warnings: [], skipped: [], counts: {} };
        const rp = {}, bp = {};
        const rpLang = new Map(), bpLang = new Map();
        const addLang = (map, text) => {
            for (const line of String(text || '').split('\n')) {
                const i = line.indexOf('=');
                if (i > 0) map.set(line.slice(0, i), line.slice(i + 1));
            }
        };
        const put = (target, files, skip = []) => {
            for (const [p, c] of Object.entries(files)) {
                if (p === 'texts/en_US.lang' || skip.includes(p) || c === null || c === undefined) continue;
                target[p] = c;
            }
        };

        // ids that exist in this pack (used to drop dangling recipe / loot references)
        const knownIds = new Set([...itemList.map(i => `${ns}:${this.cleanId(i.id)}`), ...blockList.map(b => `${ns}:${this.cleanId(b.id)}`)]);
        const known = id => !id || id.startsWith('minecraft:') || knownIds.has(id);
        this._knownIds = known;

        try {
            // ---- entities ----
            const rcName = `controller.render.${ns}.entity`;
            if (entityList.length) rp['render_controllers/entity.render_controllers.json'] = JSON.stringify(this.sharedRenderController(rcName), null, 2);
            const usedEntityIds = new Set();
            for (const entity of entityList) {
                const id = this.cleanId(entity.id);
                if (usedEntityIds.has(id)) { report.skipped.push(`entity ${id}: duplicate id`); continue; }
                usedEntityIds.add(id);
                try {
                    const entRp = this.buildResourcePack(entity, opts, { rcName });
                    const entBp = this.buildBehaviorPack(entity, opts, report.warnings);
                    put(rp, entRp);
                    put(bp, entBp);
                    addLang(rpLang, entRp['texts/en_US.lang']);
                    addLang(bpLang, entBp['texts/en_US.lang']);
                    if (entity.texturePlaceholder) report.warnings.push(`${id}: no texture found, used a placeholder`);
                    if (entity.hasModel === false) report.warnings.push(`${id}: no model found, used a placeholder model`);
                } catch (e) {
                    report.skipped.push(`entity ${id}: ${e.message}`);
                }
            }

            // ---- items ----
            const itemAtlas = {};
            let has3DItems = false;
            for (const item of itemList) {
                const id = this.cleanId(item.id);
                const iconKey = `${ns}_${id}`;
                try {
                    const { files, texPath } = this.buildItemResourcePack(item, opts, { itemRcName: `controller.render.${ns}.item` });
                    const itemBp = this.buildItemBehaviorPack(item, opts, { iconKey });
                    if (Object.keys(files).some(p => p.startsWith('attachables/'))) has3DItems = true;
                    put(rp, files);
                    put(bp, itemBp);
                    addLang(rpLang, files['texts/en_US.lang']);
                    itemAtlas[iconKey] = { textures: texPath };
                    if (!item.textureData) report.warnings.push(`item ${id}: no texture found, used a placeholder`);
                } catch (e) {
                    report.skipped.push(`item ${id}: ${e.message}`);
                }
            }
            if (has3DItems) rp['render_controllers/item.render_controllers.json'] = JSON.stringify({
                format_version: '1.8.0',
                render_controllers: {
                    [`controller.render.${ns}.item`]: {
                        geometry: 'Geometry.default',
                        materials: [{ '*': 'variable.is_enchanted ? Material.enchanted : Material.default' }],
                        textures: ['Texture.default', 'Texture.enchanted']
                    }
                }
            }, null, 2);
            if (Object.keys(itemAtlas).length) {
                rp['textures/item_texture.json'] = JSON.stringify({ resource_pack_name: ns, texture_name: 'atlas.items', texture_data: itemAtlas }, null, 2);
            }

            // ---- blocks ----
            const terrainAtlas = {};
            const blocksJson = { format_version: [1, 1, 0] };
            for (const block of blockList) {
                const id = this.cleanId(block.id);
                try {
                    const res = this.buildBlockResourcePack(block, opts);
                    const blockBp = this.buildBlockBehaviorPack(block, opts, { faceKeys: res.faceKeys, textureKey: res.textureKey });
                    put(rp, res.files);
                    put(bp, blockBp);
                    addLang(rpLang, res.files['texts/en_US.lang']);
                    Object.assign(terrainAtlas, res.atlas);
                    blocksJson[`${ns}:${id}`] = { sound: res.sound };
                    if (!block.textureData && !block.faceTextures) report.warnings.push(`block ${id}: no texture found, used a placeholder`);
                } catch (e) {
                    report.skipped.push(`block ${id}: ${e.message}`);
                }
            }
            if (blockList.length) {
                rp['textures/terrain_texture.json'] = JSON.stringify({ resource_pack_name: ns, texture_name: 'atlas.terrain', padding: 8, num_mip_levels: 4, texture_data: terrainAtlas }, null, 2);
                rp['blocks.json'] = JSON.stringify(blocksJson, null, 2);
            }

            // ---- recipes ----
            let recipeCount = 0;
            const recipeIds = new Set();
            for (const recipe of (Array.isArray(options.recipes) ? options.recipes : [])) {
                try {
                    const conv = this.convertRecipe(recipe, ns, { known });
                    if (!conv) continue;
                    if (conv.skipped) { report.skipped.push(`recipe ${recipe.name}: ${conv.skipped}`); continue; }
                    if (recipeIds.has(conv.path)) continue;
                    recipeIds.add(conv.path);
                    bp[conv.path] = conv.content;
                    recipeCount++;
                } catch (e) {
                    report.skipped.push(`recipe ${recipe && recipe.name}: ${e.message}`);
                }
            }
            report.counts.recipes = recipeCount;
        } finally {
            this._knownIds = null;
        }

        // ---- manifests ----
        const engine = [1, 21, 0];
        const rpUuid = this.generateUUID(), bpUuid = this.generateUUID();
        const summary = [
            entityList.length && `${entityList.length} mobs`,
            itemList.length && `${itemList.length} items`,
            blockList.length && `${blockList.length} blocks`,
            report.counts.recipes && `${report.counts.recipes} recipes`
        ].filter(Boolean).join(', ');
        const version = [1, 0, 0];
        rp['manifest.json'] = JSON.stringify({
            format_version: 2,
            header: { name: `${packName} RP`, description: this.formatPackDescription(`Resource pack: ${summary}`, opts), uuid: rpUuid, version, min_engine_version: engine },
            modules: [{ type: 'resources', uuid: this.generateUUID(), version }]
        }, null, 2);
        bp['manifest.json'] = JSON.stringify({
            format_version: 2,
            header: { name: `${packName} BP`, description: this.formatPackDescription(`Behavior pack: ${summary}`, opts), uuid: bpUuid, version, min_engine_version: engine },
            modules: [{ type: 'data', uuid: this.generateUUID(), version }],
            dependencies: [{ uuid: rpUuid, version }]
        }, null, 2);
        const langText = map => [...map.entries()].map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
        rp['texts/en_US.lang'] = langText(rpLang);
        bp['texts/en_US.lang'] = langText(bpLang);
        rp['texts/languages.json'] = JSON.stringify(['en_US']);
        bp['texts/languages.json'] = JSON.stringify(['en_US']);
        const icon = this.resolvePackIcon(opts);
        rp['pack_icon.png'] = icon;
        bp['pack_icon.png'] = icon;

        report.counts.entities = entityList.length;
        report.counts.items = itemList.length;
        report.counts.blocks = blockList.length;
        report.counts.files = Object.keys(rp).length + Object.keys(bp).length;

        // ---- zip ----
        const zipOpts = { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } };
        const folderName = (options.folderName || ns).replace(/[^a-z0-9_-]/gi, '_');
        const rpZip = new JSZip(), bpZip = new JSZip(), addonZip = new JSZip();
        const rpFolder = addonZip.folder(`${folderName}_RP`), bpFolder = addonZip.folder(`${folderName}_BP`);
        for (const [p, c] of Object.entries(rp)) { rpZip.file(p, c); rpFolder.file(p, c); }
        for (const [p, c] of Object.entries(bp)) { bpZip.file(p, c); bpFolder.file(p, c); }
        const [mcaddonBlob, rpBlob, bpBlob] = await Promise.all([addonZip.generateAsync(zipOpts), rpZip.generateAsync(zipOpts), bpZip.generateAsync(zipOpts)]);

        return {
            mcaddonBlob, rpBlob, bpBlob, report,
            rpFiles: rp, bpFiles: bp,
            entityCount: entityList.length, itemCount: itemList.length, blockCount: blockList.length,
            totalCount: entityList.length + itemList.length + blockList.length,
            namespace: ns,
            filenames: { mcaddon: `${folderName}.mcaddon`, rp: `${folderName}_RP.mcpack`, bp: `${folderName}_BP.mcpack` }
        };
    }

    /** Single entity → .mcaddon (same pipeline as a full conversion). */
    static async generateAddonPackage(entity, options = {}) {
        const id = this.cleanId(entity.id);
        const pkg = await this.generateMultiAddonPackage([entity], Object.assign({ packName: entity.name || id, folderName: `${this.cleanNs(options.namespace)}_${id}` }, options));
        pkg.entityId = entity.id;
        pkg.entityName = entity.name || entity.id;
        return pkg;
    }

    static async generateBlockPackage(block, options = {}) {
        const id = this.cleanId(block.id);
        return this.generateMultiAddonPackage([], Object.assign({ packName: block.displayName || id, folderName: `${this.cleanNs(options.namespace)}_${id}` }, options, { blocks: [block] }));
    }

    static async generateMultiBlockPackage(blocks = [], options = {}) {
        return this.generateMultiAddonPackage([], Object.assign({ folderName: `${this.cleanNs(options.namespace)}_blocks` }, options, { blocks }));
    }

    static async generateItemPackage(item, options = {}) {
        const id = this.cleanId(item.id);
        return this.generateMultiAddonPackage([], Object.assign({ recipes: item.recipes || [], packName: item.displayName || id, folderName: `${this.cleanNs(options.namespace)}_${id}` }, options, { items: [item] }));
    }

    static async generateMultiItemPackage(items = [], options = {}) {
        return this.generateMultiAddonPackage([], Object.assign({ recipes: items.flatMap(i => i.recipes || []), folderName: `${this.cleanNs(options.namespace)}_items` }, options, { items }));
    }

    /**
     * High-level helper: whole parsed mod → one .mcaddon.
     */
    static async generateAddon(mod, options = {}) {
        const ns = this.cleanNs(options.namespace || mod.modId);
        return this.generateMultiAddonPackage(options.entities || mod.entities || [], Object.assign({
            namespace: ns,
            packName: mod.displayName || ns,
            description: mod.description || '',
            packIcon: mod.customIcon,
            authors: mod.authors || '',
            mod,
            items: mod.items || [],
            blocks: mod.blocks || [],
            recipes: mod.recipes || []
        }, options));
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = BedrockGenerator;
}
