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
    static generateAnimationControllers(entityId, animObj, geo) {
        const controllers = {};
        const anims = (animObj && animObj.animations) ? animObj.animations : {};

        // Collect available animation aliases
        const aliases = {};
        for (const fullKey of Object.keys(anims)) {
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
                            { attacking: 'query.all_animations_finished == 0.0' }
                        ]
                    },
                    attacking: {
                        animations: [attackAlias],
                        transitions: [
                            { default: 'query.all_animations_finished' }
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

    /**
     * Builds complete Resource Pack files.
     */
    static buildResourcePack(entity, options, rpUuid, rpModuleUuid) {
        const entityId = entity.id;
        const modId = options.namespace || entity.modid || 'custom';
        const fullId = `${modId}:${entityId}`;
        const geoIdentifier = `geometry.${entityId}`;

        // Ensure geometry has correct identifier
        const geoCopy = JSON.parse(JSON.stringify(entity.geometry));
        geoCopy.identifier = geoIdentifier;
        const bedrockGeoJson = ModelConverter.exportBedrock(geoCopy);

        // Animations: prioritize converted Java / GeckoLib animations, or generate tailored procedural animations
        let animObj = entity.animations;
        if (!animObj || !animObj.animations || Object.keys(animObj.animations).length === 0) {
            animObj = this.generateAnimations(entityId, geoCopy);
        } else {
            // Clone to avoid mutating original
            animObj = JSON.parse(JSON.stringify(animObj));
        }

        // Build client entity animation references and scripts
        const clientAnimations = {};
        const scriptAnimate = [];

        for (const fullAnimKey of Object.keys(animObj.animations || {})) {
            const parts = fullAnimKey.split('.');
            let alias = parts.length > 2 ? parts.slice(2).join('_') : (parts.pop() || 'anim');
            alias = alias.toLowerCase().replace(/[^a-z0-9_]/g, '_');

            let uniqueAlias = alias;
            let counter = 1;
            while (clientAnimations[uniqueAlias]) {
                uniqueAlias = `${alias}_${counter++}`;
            }
            clientAnimations[uniqueAlias] = fullAnimKey;
        }

        // Ensure smooth head look tracking is included if not present in custom animation
        if (!Object.keys(clientAnimations).some(k => /idle|look/i.test(k))) {
            const proceduralIdleKey = `animation.${entityId}.idle`;
            const procAnims = this.generateAnimations(entityId, geoCopy);
            if (procAnims.animations[proceduralIdleKey]) {
                animObj.animations[proceduralIdleKey] = procAnims.animations[proceduralIdleKey];
                clientAnimations['look_at_target'] = proceduralIdleKey;
            }
        } else if (!clientAnimations['look_at_target']) {
            // Find existing idle/look animation key to alias as look_at_target for head blending
            const lookKey = Object.keys(clientAnimations).find(k => /idle|look/i.test(k));
            if (lookKey) {
                clientAnimations['look_at_target'] = clientAnimations[lookKey];
            }
        }

        // 1. Resolve or Generate Animation Controllers
        // Prioritize existing/source animation controllers if provided on entity
        let animControllers = entity.animationControllers || entity.animation_controllers;
        if (!animControllers || !animControllers.animation_controllers || Object.keys(animControllers.animation_controllers).length === 0) {
            animControllers = this.generateAnimationControllers(entityId, animObj, geoCopy);
        } else {
            // Deep clone to avoid mutating source
            animControllers = JSON.parse(JSON.stringify(animControllers));
        }

        // Normalize controller transitions for Blockbench & Bedrock: { [targetState]: conditionString }
        const controllerMap = animControllers.animation_controllers || {};
        for (const [ctrlId, ctrlDef] of Object.entries(controllerMap)) {
            if (!ctrlDef || typeof ctrlDef !== 'object' || !ctrlDef.states) continue;
            for (const [stateName, stateDef] of Object.entries(ctrlDef.states)) {
                if (!stateDef || typeof stateDef !== 'object') continue;

                // Validate and resolve state animations to clientAnimations
                if (Array.isArray(stateDef.animations)) {
                    stateDef.animations = stateDef.animations.map(animRef => {
                        let refKey = typeof animRef === 'object' ? Object.keys(animRef)[0] : animRef;
                        if (!refKey) return animRef;
                        
                        // If reference already matches an alias in clientAnimations, keep it
                        if (clientAnimations[refKey]) return animRef;

                        // Try finding matching full key
                        const fullMatch = Object.keys(animObj.animations || {}).find(k => k === refKey || k.endsWith(`.${refKey}`));
                        if (fullMatch) {
                            // Find alias pointing to fullMatch
                            const existingAlias = Object.keys(clientAnimations).find(a => clientAnimations[a] === fullMatch);
                            if (existingAlias) {
                                return typeof animRef === 'object' ? { [existingAlias]: animRef[refKey] } : existingAlias;
                            }
                            // Or create new alias
                            const cleanAlias = refKey.replace(/[^a-z0-9_]/gi, '_').toLowerCase();
                            clientAnimations[cleanAlias] = fullMatch;
                            return typeof animRef === 'object' ? { [cleanAlias]: animRef[refKey] } : cleanAlias;
                        }

                        return animRef;
                    });
                }

                // Normalize transitions for full Blockbench and Bedrock compatibility
                if (Array.isArray(stateDef.transitions)) {
                    const normalizedTransitions = [];
                    for (const tr of stateDef.transitions) {
                        let targetState = '';
                        let condition = '1.0';

                        if (typeof tr === 'string') {
                            targetState = tr;
                            condition = '1.0';
                        } else if (typeof tr === 'object' && tr !== null) {
                            if (tr.target && tr.condition !== undefined) {
                                targetState = tr.target;
                                condition = String(tr.condition).trim() || '1.0';
                            } else {
                                const keys = Object.keys(tr);
                                if (keys.length > 0) {
                                    targetState = keys[0];
                                    condition = String(tr[targetState] !== undefined && tr[targetState] !== null ? tr[targetState] : '1.0').trim() || '1.0';
                                }
                            }
                        }

                        if (targetState) {
                            // Clean single-line Molang expression
                            condition = condition.replace(/[\r\n]+/g, ' ').trim();
                            normalizedTransitions.push({ [targetState]: condition });
                        }
                    }
                    stateDef.transitions = normalizedTransitions;
                }
            }
        }

        const animControllerJson = JSON.stringify(animControllers, null, 2);

        // Bind all animation controllers dynamically into clientAnimations and scriptAnimate
        for (const ctrlKey of Object.keys(controllerMap)) {
            const parts = ctrlKey.split('.');
            const ctrlType = parts[parts.length - 1] || 'move';
            let alias = `controller_${ctrlType}`;
            let counter = 1;
            while (clientAnimations[alias] && clientAnimations[alias] !== ctrlKey) {
                alias = `controller_${ctrlType}_${counter++}`;
            }
            clientAnimations[alias] = ctrlKey;
            if (!scriptAnimate.includes(alias)) {
                scriptAnimate.push(alias);
            }
        }

        // Smooth head look tracking overlay
        if (clientAnimations['look_at_target'] && !scriptAnimate.some(s => typeof s === 'object' && s.look_at_target)) {
            scriptAnimate.push({ look_at_target: '1.0 - math.min(1.0, query.modified_move_speed * 1.5)' });
        }

        const animJson = JSON.stringify(animObj, null, 2);

        // Client Entity Definition
        const clientEntity = {
            format_version: '1.10.0',
            'minecraft:client_entity': {
                description: {
                    identifier: fullId,
                    materials: {
                        default: 'entity_alphatest'
                    },
                    textures: {
                        default: `textures/entity/${entityId}`
                    },
                    geometry: {
                        default: geoIdentifier
                    },
                    animations: clientAnimations,
                    scripts: {
                        animate: scriptAnimate
                    },
                    render_controllers: [
                        'controller.render.default'
                    ],
                    spawn_egg: {
                        base_color: (entity.spawnEggColors && entity.spawnEggColors.primary) || '#4f46e5',
                        overlay_color: (entity.spawnEggColors && entity.spawnEggColors.secondary) || '#10b981'
                    }
                }
            }
        };

        // Render controller
        const renderController = {
            format_version: '1.8.0',
            render_controllers: {
                'controller.render.default': {
                    geometry: 'Geometry.default',
                    materials: [{ '*': 'Material.default' }],
                    textures: ['Texture.default']
                }
            }
        };

        // RP Manifest
        const rpManifest = {
            format_version: 2,
            header: {
                name: `${entity.name || entityId} RP`,
                description: BedrockGenerator.formatPackDescription(
                    `Resource Pack for ${entity.name || entityId} converted from Java mod`,
                    options,
                    'RP'
                ),
                uuid: rpUuid,
                version: [1, 0, 0],
                min_engine_version: [1, 20, 0]
            },
            modules: [
                {
                    type: 'resources',
                    uuid: rpModuleUuid,
                    version: [1, 0, 0]
                }
            ]
        };

        // Localization
        const langText = `entity.${fullId}.name=${entity.name || entityId}\nitem.spawn_egg.entity.${fullId}.name=Spawn ${entity.name || entityId}\n`;

        return {
            'manifest.json': JSON.stringify(rpManifest, null, 2),
            [`models/entity/${entityId}.geo.json`]: bedrockGeoJson,
            [`entity/${entityId}.entity.json`]: JSON.stringify(clientEntity, null, 2),
            [`animations/${entityId}.animation.json`]: animJson,
            [`animation_controllers/${entityId}.animation_controllers.json`]: animControllerJson,
            ['render_controllers/default.render_controllers.json']: JSON.stringify(renderController, null, 2),
            ['texts/en_US.lang']: langText,
            [`textures/entity/${entityId}.png`]: entity.textureData // binary or ArrayBuffer
        };
    }

    /**
     * Builds complete Behavior Pack files with intelligent mob archetypes.
     */
    static buildBehaviorPack(entity, options, bpUuid, bpModuleUuid, rpUuid) {
        const entityId = entity.id;
        const modId = options.namespace || entity.modid || 'custom';
        const fullId = `${modId}:${entityId}`;

        // Detect or use specified archetype
        const archetype = options.archetype || entity.archetype || this.detectMobArchetype(entityId, entity.name);

        // Behavior parameters: prioritize extracted Java mod attributes
        const walkSpeed = (entity.walkSpeed !== undefined && entity.walkSpeed !== null)
            ? entity.walkSpeed
            : ((entity.attributes && entity.attributes.speed !== undefined)
                ? entity.attributes.speed
                : (options.walkSpeed || (archetype === 'hostile' ? 0.28 : 0.25)));

        const health = (entity.health !== undefined && entity.health !== null)
            ? entity.health
            : ((entity.attributes && entity.attributes.health !== undefined)
                ? entity.attributes.health
                : (options.health || (archetype === 'hostile' ? 30 : (archetype === 'neutral' ? 25 : 20))));

        const attackDamage = (entity.attackDamage !== undefined && entity.attackDamage !== null)
            ? entity.attackDamage
            : ((entity.attributes && entity.attributes.attack !== undefined)
                ? entity.attributes.attack
                : (options.attackDamage || (archetype === 'hostile' ? 5 : 4)));

        // Accurate collision box detection (prioritize extracted bytecode dimensions)
        const colWidth = (options.collisionWidth !== undefined && options.collisionWidth !== null) 
            ? options.collisionWidth 
            : ((entity.collision_width !== undefined && entity.collision_width !== null)
                ? entity.collision_width
                : (entity.geometry && entity.geometry.collision_width ? entity.geometry.collision_width : 0.8));

        const colHeight = (options.collisionHeight !== undefined && options.collisionHeight !== null) 
            ? options.collisionHeight 
            : ((entity.collision_height !== undefined && entity.collision_height !== null)
                ? entity.collision_height
                : (entity.geometry && entity.geometry.collision_height ? entity.geometry.collision_height : 1.0));

        // Base components
        const components = {
            'minecraft:collision_box': {
                width: colWidth,
                height: colHeight
            },
            'minecraft:health': {
                value: health,
                max: health
            },
            'minecraft:movement': {
                value: walkSpeed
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
        };

        // Follow range & knockback resistance attributes if defined in Java mod
        const followRange = entity.followRange || (entity.attributes && entity.attributes.followRange);
        if (followRange) {
            components['minecraft:follow_range'] = {
                value: followRange
            };
        }
        const knockbackRes = entity.knockbackResistance || (entity.attributes && entity.attributes.knockbackResistance);
        if (knockbackRes) {
            components['minecraft:knockback_resistance'] = {
                value: knockbackRes
            };
        }

        // Support Mob Modifiers & Boss components (e.g. Eldritch Mobs)
        if (entity.isBoss || (entity.rank && entity.rank.includes('Boss'))) {
            components['minecraft:boss'] = {
                should_darken_sky: false,
                hud_range: 24,
                name: entity.name
            };
        }
        if (entity.lootTable || entity.lootTableId) {
            const ltId = (entity.lootTableId || entityId).toLowerCase().replace(/[^a-z0-9_]/g, '_');
            components['minecraft:loot'] = {
                table: `loot_tables/entities/${ltId}.json`
            };
        }
        if (entity.abilities && Array.isArray(entity.abilities)) {
            components['minecraft:type_family'] = {
                family: Array.from(new Set(['mob', entityId, 'monster', 'eldritch', ...entity.abilities]))
            };
        }

        const addTypeFamily = (families) => {
            if (!components['minecraft:type_family']) {
                components['minecraft:type_family'] = { family: families };
            } else {
                components['minecraft:type_family'].family = Array.from(new Set([
                    ...components['minecraft:type_family'].family,
                    ...families
                ]));
            }
        };

        // Check for analyzed behaviors from Java mod code (Forge or Fabric)
        const customBehaviors = (options && options.behaviorComponents) || entity.behaviorComponents;
        if (customBehaviors && Object.keys(customBehaviors).length > 0) {
            const defaultFamily = archetype === 'hostile' ? ['mob', entityId, 'monster'] : ['mob', entityId, 'animal'];
            addTypeFamily(defaultFamily);

            // Determine navigation & movement based on active behaviors
            if (customBehaviors['minecraft:behavior.random_hover'] || customBehaviors['minecraft:behavior.circle_around_anchor'] || customBehaviors['minecraft:behavior.swoop_attack'] || archetype === 'flying') {
                components['minecraft:can_fly'] = {};
                components['minecraft:movement.fly'] = {};
                components['minecraft:navigation.fly'] = { can_path_over_water: true };
            } else if (customBehaviors['minecraft:behavior.random_swim'] || customBehaviors['minecraft:behavior.swim_idle'] || archetype === 'aquatic') {
                components['minecraft:navigation.swim'] = { can_swim: true, can_path_over_water: false };
                components['minecraft:movement.swimming'] = {};
                components['minecraft:breathable'] = {
                    breathes_water: true,
                    breathes_air: false,
                    generates_bubbles: true
                };
            } else {
                components['minecraft:navigation.walk'] = {
                    can_path_over_water: true,
                    avoid_water: !customBehaviors['minecraft:behavior.random_swim']
                };
            }

            // Attack capability
            if (customBehaviors['minecraft:behavior.melee_attack'] || customBehaviors['minecraft:behavior.ranged_attack'] || customBehaviors['minecraft:behavior.swoop_attack'] || archetype === 'hostile') {
                components['minecraft:attack'] = {
                    damage: attackDamage
                };
            }

            // Inject all analyzed behavior components directly
            Object.assign(components, customBehaviors);

        } else if (archetype === 'hostile') {
            addTypeFamily(['mob', entityId, 'monster']);
            components['minecraft:navigation.walk'] = {
                can_path_over_water: true,
                avoid_water: false
            };
            components['minecraft:attack'] = {
                damage: attackDamage
            };
            components['minecraft:behavior.float'] = { priority: 0 };
            components['minecraft:behavior.hurt_by_target'] = { priority: 1 };
            components['minecraft:behavior.nearest_attackable_target'] = {
                priority: 2,
                entity_types: [
                    { filters: { test: 'is_family', subject: 'other', value: 'player' }, max_dist: 16 },
                    { filters: { test: 'is_family', subject: 'other', value: 'villager' }, max_dist: 16 },
                    { filters: { test: 'is_family', subject: 'other', value: 'iron_golem' }, max_dist: 16 }
                ],
                must_see: true
            };
            components['minecraft:behavior.melee_attack'] = {
                priority: 3,
                speed_multiplier: 1.25,
                track_target: true
            };
            components['minecraft:behavior.random_stroll'] = {
                priority: 6,
                speed_multiplier: 0.9
            };
            components['minecraft:behavior.look_at_player'] = {
                priority: 7,
                look_distance: 8.0,
                probability: 0.05
            };
            components['minecraft:behavior.random_look_around'] = { priority: 8 };

        } else if (archetype === 'neutral') {
            addTypeFamily(['mob', entityId, 'animal', 'neutral']);
            components['minecraft:navigation.walk'] = {
                can_path_over_water: true,
                avoid_water: true
            };
            components['minecraft:attack'] = {
                damage: attackDamage
            };
            components['minecraft:behavior.float'] = { priority: 0 };
            components['minecraft:behavior.hurt_by_target'] = { priority: 1 };
            components['minecraft:behavior.melee_attack'] = {
                priority: 2,
                speed_multiplier: 1.25,
                track_target: true
            };
            components['minecraft:behavior.random_stroll'] = {
                priority: 6,
                speed_multiplier: 0.8
            };
            components['minecraft:behavior.look_at_player'] = {
                priority: 7,
                look_distance: 6.0,
                probability: 0.02
            };
            components['minecraft:behavior.random_look_around'] = { priority: 8 };

        } else if (archetype === 'aquatic') {
            addTypeFamily(['mob', entityId, 'animal', 'aquatic']);
            components['minecraft:breathable'] = {
                breathes_water: true,
                breathes_air: false,
                generates_bubbles: true
            };
            components['minecraft:navigation.swim'] = {
                can_swim: true,
                can_path_over_water: false
            };
            components['minecraft:movement.swimming'] = {};
            components['minecraft:behavior.panic'] = {
                priority: 1,
                speed_multiplier: 1.4
            };
            components['minecraft:behavior.swim_wander'] = {
                priority: 4,
                interval: 0.1,
                speed_multiplier: 1.0
            };
            components['minecraft:behavior.random_look_around'] = { priority: 8 };

        } else if (archetype === 'amphibious' || archetype === 'semi_aquatic') {
            addTypeFamily(['mob', entityId, 'animal', 'amphibious']);
            components['minecraft:breathable'] = {
                breathes_water: true,
                breathes_air: true,
                generates_bubbles: false
            };
            components['minecraft:navigation.walk'] = {
                can_path_over_water: true,
                avoid_water: false
            };
            components['minecraft:movement.amphibious'] = {};
            components['minecraft:behavior.random_stroll'] = {
                priority: 6,
                speed_multiplier: 0.8
            };
            components['minecraft:behavior.random_swim'] = {
                priority: 5,
                speed_multiplier: 1.0
            };
            components['minecraft:behavior.look_at_player'] = {
                priority: 7,
                look_distance: 6.0,
                probability: 0.02
            };
            components['minecraft:behavior.random_look_around'] = { priority: 8 };

        } else if (archetype === 'flying') {
            addTypeFamily(['mob', entityId, 'animal', 'flying']);
            components['minecraft:can_fly'] = {};
            components['minecraft:navigation.fly'] = {
                can_path_over_water: true
            };
            components['minecraft:movement.fly'] = {};
            components['minecraft:behavior.float'] = { priority: 0 };
            components['minecraft:behavior.panic'] = {
                priority: 1,
                speed_multiplier: 1.4
            };
            components['minecraft:behavior.random_stroll'] = {
                priority: 6,
                speed_multiplier: 1.0
            };
            components['minecraft:behavior.look_at_player'] = {
                priority: 7,
                look_distance: 8.0,
                probability: 0.02
            };
            components['minecraft:behavior.random_look_around'] = { priority: 8 };

        } else { // default: passive
            addTypeFamily(['mob', entityId, 'animal', 'passive']);
            components['minecraft:navigation.walk'] = {
                can_path_over_water: true,
                avoid_water: true,
                can_pass_doors: false,
                can_open_doors: false
            };
            components['minecraft:behavior.float'] = { priority: 0 };
            components['minecraft:behavior.panic'] = {
                priority: 1,
                speed_multiplier: 1.35
            };
            components['minecraft:behavior.tempt'] = {
                priority: 2,
                speed_multiplier: 1.1,
                items: ['wheat', 'carrot', 'potato', 'beetroot', 'wheat_seeds']
            };
            components['minecraft:behavior.breed'] = {
                priority: 3,
                speed_multiplier: 1.0
            };
            components['minecraft:behavior.random_stroll'] = {
                priority: 6,
                speed_multiplier: 0.8
            };
            components['minecraft:behavior.look_at_player'] = {
                priority: 7,
                look_distance: 6.0,
                probability: 0.02
            };
            components['minecraft:behavior.random_look_around'] = { priority: 8 };
        }

        // Breeding & Baby configuration (strictly derived from Java mod goals, not mob names)
        const hasBreed = !!(components['minecraft:behavior.breed'] || (customBehaviors && customBehaviors['minecraft:behavior.breed']));
        const hasTempt = !!(components['minecraft:behavior.tempt'] || (customBehaviors && customBehaviors['minecraft:behavior.tempt']));
        const isBreedable = hasBreed || (hasTempt && archetype === 'passive');

        let componentGroups = {};
        let events = {};

        if (isBreedable) {
            const tempt = components['minecraft:behavior.tempt'] || (customBehaviors && customBehaviors['minecraft:behavior.tempt']);
            const breedItems = (tempt && Array.isArray(tempt.items) && tempt.items.length > 0)
                ? tempt.items
                : ['wheat', 'carrot', 'potato', 'beetroot', 'wheat_seeds', 'apple'];

            const breedSpeed = components['minecraft:behavior.breed']?.speed_multiplier || 1.0;
            const breedPriority = components['minecraft:behavior.breed']?.priority || 3;

            // Remove behavior.breed from general components so babies do not attempt to breed
            delete components['minecraft:behavior.breed'];

            componentGroups = {
                baby: {
                    'minecraft:is_baby': {},
                    'minecraft:scale': {
                        value: 0.5
                    },
                    'minecraft:ageable': {
                        duration: 1200,
                        feed_items: breedItems,
                        grow_up: {
                            event: 'grow_up',
                            target: 'self'
                        }
                    },
                    'minecraft:behavior.follow_parent': {
                        priority: 5,
                        speed_multiplier: 1.1
                    }
                },
                adult: {
                    'minecraft:experience_reward': {
                        on_bred: 'math.random(1, 7)',
                        on_death: 'query.last_hit_by_player ? math.random(1, 3) : 0'
                    },
                    'minecraft:breedable': {
                        require_tame: false,
                        breed_items: breedItems,
                        breeds_with: {
                            mate_type: fullId,
                            baby_type: fullId,
                            breed_event: {
                                event: 'minecraft:entity_born',
                                target: 'baby'
                            }
                        }
                    },
                    'minecraft:behavior.breed': {
                        priority: breedPriority,
                        speed_multiplier: breedSpeed
                    }
                }
            };

            events = {
                'minecraft:entity_spawned': {
                    randomize: [
                        { weight: 95, add: { component_groups: ['adult'] } },
                        { weight: 5, add: { component_groups: ['baby'] } }
                    ]
                },
                'minecraft:entity_born': {
                    add: { component_groups: ['baby'] }
                },
                grow_up: {
                    remove: { component_groups: ['baby'] },
                    add: { component_groups: ['adult'] }
                }
            };
        }

        // Server Entity Definition
        const entityDef = {
            description: {
                identifier: fullId,
                is_spawnable: true,
                is_summonable: true,
                is_experimental: false
            },
            component_groups: componentGroups,
            components: components
        };
        if (Object.keys(events).length > 0) {
            entityDef.events = events;
        }

        const serverEntity = {
            format_version: '1.16.0',
            'minecraft:entity': entityDef
        };

        // BP Manifest
        const bpManifest = {
            format_version: 2,
            header: {
                name: `${entity.name || entityId} BP`,
                description: BedrockGenerator.formatPackDescription(
                    `Behavior Pack for ${entity.name || entityId} converted from Java mod`,
                    options,
                    'BP'
                ),
                uuid: bpUuid,
                version: [1, 0, 0],
                min_engine_version: [1, 20, 0]
            },
            modules: [
                {
                    type: 'data',
                    uuid: bpModuleUuid,
                    version: [1, 0, 0]
                }
            ],
            dependencies: [
                {
                    uuid: rpUuid,
                    version: [1, 0, 0]
                }
            ]
        };

        const cleanEntityId = (entity.id || 'entity').toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const bpOutput = {
            'manifest.json': JSON.stringify(bpManifest, null, 2),
            [`entities/${cleanEntityId}.json`]: JSON.stringify(serverEntity, null, 2),
            ['texts/en_US.lang']: `entity.${fullId}.name=${entity.name || entityId}\n`
        };

        if (entity.lootTable) {
            const ltId = (entity.lootTableId || cleanEntityId).toLowerCase().replace(/[^a-z0-9_]/g, '_');
            const conv = typeof entity.lootTable === 'object'
                ? BedrockGenerator.convertLootTable(entity.lootTable, modId)
                : null;
            if (conv) {
                bpOutput[`loot_tables/entities/${ltId}.json`] = JSON.stringify(conv, null, 2);
            }
        }

        // Entity Natural World Spawn Rule & Biome Filter
        if (!entity.isBlock && !entity.isItem && entity.type !== 'block' && entity.type !== 'item') {
            const spawnRule = BedrockGenerator.buildSpawnRule(entity, options);
            if (spawnRule) {
                bpOutput[`spawn_rules/${cleanEntityId}.json`] = JSON.stringify(spawnRule, null, 2);
            }
        }

        return bpOutput;
    }

    /**
     * Generates a 64x64 PNG pack icon as binary array buffer.
     */
    static createDefaultPackIcon() {
        if (typeof document === 'undefined' || !document.createElement) {
            if (typeof ModParser !== 'undefined' && ModParser.generateSpawnEggPng) {
                return ModParser.generateSpawnEggPng('#2563eb', '#059669');
            }
            return new Uint8Array([
                0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
                0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
                0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
                0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x60, 0x60, 0x60, 0x60,
                0x00, 0x00, 0x00, 0x05, 0x00, 0x01, 0xa7, 0x35, 0x18, 0xd5, 0x00, 0x00,
                0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
            ]);
        }

        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');

        // Clean modern icon
        const grad = ctx.createLinearGradient(0, 0, 128, 128);
        grad.addColorStop(0, '#2563eb');
        grad.addColorStop(1, '#059669');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 128, 128);

        // Subtle border
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 4;
        ctx.strokeRect(6, 6, 116, 116);

        // Icon Graphic: Isometric Block
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.beginPath();
        ctx.moveTo(64, 28);
        ctx.lineTo(96, 46);
        ctx.lineTo(64, 64);
        ctx.lineTo(32, 46);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
        ctx.beginPath();
        ctx.moveTo(32, 46);
        ctx.lineTo(64, 64);
        ctx.lineTo(64, 100);
        ctx.lineTo(32, 82);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
        ctx.beginPath();
        ctx.moveTo(64, 64);
        ctx.lineTo(96, 46);
        ctx.lineTo(96, 82);
        ctx.lineTo(64, 100);
        ctx.closePath();
        ctx.fill();

        // Convert canvas to binary blob/Uint8Array
        const dataUrl = canvas.toDataURL('image/png');
        const bin = atob(dataUrl.split(',')[1]);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return arr;
    }

    /**
     * Resolves the pack icon from options, mod metadata, or entity textures.
     * Falls back to default generated pack icon if none is provided.
     */
    static resolvePackIcon(options = {}, entity = null) {
        let rawIcon = options.packIcon ||
                      options.customIcon ||
                      options.iconData ||
                      (options.mod && (options.mod.customIcon || options.mod.packIcon || options.mod.iconUrl)) ||
                      (entity && (entity.packIcon || entity.customIcon || entity.iconData));

        if (!rawIcon) {
            return this.createDefaultPackIcon();
        }

        // If it's already a Uint8Array
        if (rawIcon instanceof Uint8Array) {
            return rawIcon;
        }
        // If it's an ArrayBuffer
        if (typeof ArrayBuffer !== 'undefined' && rawIcon instanceof ArrayBuffer) {
            return new Uint8Array(rawIcon);
        }
        if (rawIcon.buffer && rawIcon.buffer instanceof ArrayBuffer) {
            return new Uint8Array(rawIcon.buffer, rawIcon.byteOffset || 0, rawIcon.byteLength || rawIcon.length);
        }

        // If it's a data URL string
        if (typeof rawIcon === 'string') {
            if (rawIcon.startsWith('data:')) {
                try {
                    const base64 = rawIcon.split(',')[1];
                    if (typeof atob === 'function') {
                        const bin = atob(base64);
                        const arr = new Uint8Array(bin.length);
                        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
                        return arr;
                    }
                } catch (e) {
                    console.warn('Failed to decode base64 pack icon:', e);
                }
            }
        }

        return this.createDefaultPackIcon();
    }

    /**
     * Formats pack description including mod description and required publishing attribution.
     */
    static formatPackDescription(baseSummary = '', options = {}, packType = 'RP') {
        const creditDisclaimer = 'Renderphoenix is publishing this , for pocket edition, but credits goes to owners, for contact, visit https://renderphoenix.com';

        let modDesc = '';
        if (typeof options.description === 'string' && options.description.trim()) {
            modDesc = options.description.trim();
        } else if (options.mod && typeof options.mod.description === 'string' && options.mod.description.trim()) {
            modDesc = options.mod.description.trim();
        }

        const authorInfo = (options.authors || (options.mod && options.mod.authors))
            ? `Original mod by: ${options.authors || options.mod.authors}`
            : '';

        const parts = [];
        if (modDesc) {
            parts.push(modDesc);
        }
        if (baseSummary && baseSummary.trim() && baseSummary.trim() !== modDesc) {
            parts.push(baseSummary.trim());
        }
        if (authorInfo && !modDesc.includes(authorInfo)) {
            parts.push(authorInfo);
        }
        if (!parts.some(p => p.includes('Renderphoenix is publishing this'))) {
            parts.push(creditDisclaimer);
        }

        return parts.join('\n\n');
    }

    /**
     * Packs all RP and BP files into JSZip instances.
     */
    static async generateAddonPackage(entity, options = {}) {
        if (typeof JSZip === 'undefined') {
            throw new Error('JSZip library is required to build Bedrock add-ons');
        }

        const rpUuid = this.generateUUID();
        const rpModuleUuid = this.generateUUID();
        const bpUuid = this.generateUUID();
        const bpModuleUuid = this.generateUUID();

        const rpFiles = this.buildResourcePack(entity, options, rpUuid, rpModuleUuid);
        const bpFiles = this.buildBehaviorPack(entity, options, bpUuid, bpModuleUuid, rpUuid);
        const iconData = this.resolvePackIcon(options, entity);

        // 1. Build RP Zip
        const rpZip = new JSZip();
        for (const [path, content] of Object.entries(rpFiles)) {
            if (content) rpZip.file(path, content);
        }
        rpZip.file('pack_icon.png', iconData);

        // 2. Build BP Zip
        const bpZip = new JSZip();
        for (const [path, content] of Object.entries(bpFiles)) {
            if (content) bpZip.file(path, content);
        }
        bpZip.file('pack_icon.png', iconData);

        // 3. Build .mcaddon Zip (Contains RP and BP folders)
        const mcaddonZip = new JSZip();
        const rpFolder = mcaddonZip.folder(`${entity.id}_RP`);
        for (const [path, content] of Object.entries(rpFiles)) {
            if (content) rpFolder.file(path, content);
        }
        rpFolder.file('pack_icon.png', iconData);

        const bpFolder = mcaddonZip.folder(`${entity.id}_BP`);
        for (const [path, content] of Object.entries(bpFiles)) {
            if (content) bpFolder.file(path, content);
        }
        bpFolder.file('pack_icon.png', iconData);

        const mcaddonBlob = await mcaddonZip.generateAsync({ type: 'blob' });
        const rpBlob = await rpZip.generateAsync({ type: 'blob' });
        const bpBlob = await bpZip.generateAsync({ type: 'blob' });

        return {
            mcaddonBlob,
            rpBlob,
            bpBlob,
            entityId: entity.id,
            entityName: entity.name || entity.id,
            filenames: {
                mcaddon: `${entity.id}_bedrock_addon.mcaddon`,
                rp: `${entity.id}_RP.mcpack`,
                bp: `${entity.id}_BP.mcpack`
            }
        };
    }

    /**
     * Builds Bedrock Behavior Pack files for a converted Item.
     * Conforms to Bedrock 1.20.0+ item format with components.
     */
    static buildItemBehaviorPack(item, options = {}) {
        const namespace = (options.namespace || 'custom').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const cleanId = (item.id || 'item').toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const identifier = `${namespace}:${cleanId}`;
        const displayName = item.displayName || cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());

        let category = 'items';
        let group = 'itemGroup.name.misc';

        const iType = item.itemType || '';

        if (item.isFood) {
            category = 'nature';
            group = 'itemGroup.name.miscFood';
        } else if (item.category === 'Egg' || iType === 'throwable') {
            category = 'nature';
            group = 'itemGroup.name.egg';
        } else if (item.category === 'Spawn Egg' || iType === 'spawn_egg') {
            category = 'nature';
            group = 'itemGroup.name.spawnEgg';
        } else if (item.category === 'Drink' || iType === 'drink') {
            category = 'items';
            group = 'itemGroup.name.potion';
        } else if (iType === 'bow') {
            category = 'equipment';
            group = 'itemGroup.name.bow';
        } else if (iType === 'crossbow') {
            category = 'equipment';
            group = 'itemGroup.name.crossbow';
        } else if (iType === 'shield') {
            category = 'equipment';
            group = 'itemGroup.name.shield';
        } else if (item.category === 'Weapon' || iType === 'sword' || iType === 'dagger' || iType === 'trident') {
            category = 'equipment';
            group = 'itemGroup.name.sword';
        } else if (item.category === 'Tool' || iType === 'pickaxe' || iType === 'axe' || iType === 'shovel' || iType === 'hoe' || iType === 'shears' || iType === 'fishing_rod') {
            category = 'equipment';
            group = iType === 'axe' || cleanId.includes('axe') ? 'itemGroup.name.axe' :
                    iType === 'pickaxe' || cleanId.includes('pickaxe') ? 'itemGroup.name.pickaxe' :
                    iType === 'shovel' || cleanId.includes('shovel') ? 'itemGroup.name.shovel' :
                    iType === 'hoe' || cleanId.includes('hoe') ? 'itemGroup.name.hoe' : 'itemGroup.name.misc';
        } else if (item.isBlock || item.category === '3D Block Item' || item.category === 'Block' || iType === 'block_item') {
            category = 'construction';
            group = 'itemGroup.name.construction';
        } else if (item.category === 'Armor' || item.armor || iType === 'helmet' || iType === 'chestplate' || iType === 'leggings' || iType === 'boots') {
            category = 'equipment';
            const slot = (item.armor && item.armor.slot) || item.wearableSlot || '';
            group = slot === 'slot.armor.head' || iType === 'helmet' ? 'itemGroup.name.helmet' :
                    slot === 'slot.armor.legs' || iType === 'leggings' ? 'itemGroup.name.leggings' :
                    slot === 'slot.armor.feet' || iType === 'boots' ? 'itemGroup.name.boots' :
                    'itemGroup.name.chestplate';
        } else if (iType === 'arrow') {
            category = 'items';
            group = 'itemGroup.name.arrow';
        }

        const bpItem = {
            format_version: '1.20.0',
            'minecraft:item': {
                description: {
                    identifier: identifier,
                    menu_category: {
                        category: category,
                        group: group
                    }
                },
                components: {
                    'minecraft:icon': {
                        texture: item.textureId || cleanId
                    },
                    'minecraft:display_name': {
                        value: displayName
                    },
                    'minecraft:max_stack_size': item.maxStackSize || (item.isFood ? 64 : item.tool ? 1 : 64),
                    'minecraft:hand_equipped': !!(item.is3D || item.tool || item.category === 'Weapon' || item.category === 'Tool' || item.isBlock || item.category === '3D Block Item' || item.category === 'Block' || iType === 'sword' || iType === 'axe' || iType === 'pickaxe' || iType === 'shovel' || iType === 'hoe' || iType === 'bow' || iType === 'crossbow' || iType === 'shield')
                }
            }
        };

        const comps = bpItem['minecraft:item'].components;

        // Enchanted glint
        if (item.foil) {
            comps['minecraft:foil'] = true;
        }

        // 1. Food Properties
        if (item.isFood && item.food) {
            comps['minecraft:food'] = {
                nutrition: item.food.nutrition || 4,
                saturation_modifier: typeof item.food.saturation_modifier === 'number' ? item.food.saturation_modifier : 0.6,
                can_always_eat: !!item.food.canAlwaysEat
            };
            if (cleanId.includes('stew') || cleanId.includes('soup')) {
                comps['minecraft:food'].using_converts_to = 'minecraft:bowl';
            } else if (cleanId.includes('bottle') || cleanId.includes('flask') || cleanId.includes('ambrosia')) {
                comps['minecraft:food'].using_converts_to = 'minecraft:glass_bottle';
            }
            comps['minecraft:use_animation'] = (item.category === 'Drink' || iType === 'drink') ? 'drink' : 'eat';
            comps['minecraft:use_modifiers'] = {
                use_duration: item.food.fast ? 0.8 : 1.6,
                movement_modifier: 0.35
            };
            if (item.food.effects && item.food.effects.length > 0) {
                comps['minecraft:food'].effects = item.food.effects;
            }
        }

        // 2. Drink Properties
        if (item.category === 'Drink' || iType === 'drink') {
            comps['minecraft:use_animation'] = 'drink';
            if (!comps['minecraft:use_modifiers']) {
                comps['minecraft:use_modifiers'] = {
                    use_duration: 1.6,
                    movement_modifier: 0.35
                };
            }
        }

        // 3. Ranged Weapons: Bow, Crossbow, Shield
        if (iType === 'bow') {
            comps['minecraft:use_animation'] = 'bow';
            comps['minecraft:use_modifiers'] = { use_duration: 1.0, movement_modifier: 0.35 };
            comps['minecraft:shooter'] = {
                charge_on_draw: true,
                max_draw_duration: 1.0,
                scale_power_by_draw_duration: true,
                ammunition: [
                    { item: 'minecraft:arrow', use_offhand: true, search_inventory: true }
                ]
            };
        } else if (iType === 'crossbow') {
            comps['minecraft:use_animation'] = 'cross_bow';
            comps['minecraft:use_modifiers'] = { use_duration: 1.25, movement_modifier: 0.25 };
            comps['minecraft:shooter'] = {
                charge_on_draw: true,
                max_draw_duration: 1.25,
                scale_power_by_draw_duration: true,
                ammunition: [
                    { item: 'minecraft:arrow', use_offhand: true, search_inventory: true }
                ]
            };
        } else if (iType === 'shield') {
            comps['minecraft:wearable'] = { slot: 'slot.weapon.offhand' };
            comps['minecraft:use_animation'] = 'block';
            comps['minecraft:use_modifiers'] = { use_duration: 72000.0, movement_modifier: 0.35 };
        }

        // 4. Throwable Properties
        if (item.category === 'Egg' || iType === 'throwable') {
            comps['minecraft:throwable'] = {
                do_swing: true,
                max_draw_duration: 0.0,
                min_draw_duration: 0.0,
                scale_power_by_draw_duration: false
            };
            comps['minecraft:projectile'] = {
                projectile_entity: 'minecraft:egg'
            };
            comps['minecraft:use_modifiers'] = {
                use_duration: 0.0,
                movement_modifier: 1.0
            };
        }

        // 5. Spawn Egg Properties
        if (item.category === 'Spawn Egg' || iType === 'spawn_egg') {
            const spawnedEntId = cleanId.endsWith('_spawn_egg') ? cleanId.replace(/_spawn_egg$/, '') : cleanId;
            comps['minecraft:entity_placer'] = {
                entity: `${namespace}:${spawnedEntId}`
            };
        }

        // 6. Weapon / Tool Properties
        if (item.tool) {
            if (item.tool.damage) {
                comps['minecraft:damage'] = item.tool.damage;
            }
            if (item.tool.durability) {
                comps['minecraft:durability'] = {
                    max_durability: item.tool.durability
                };
            }
        }

        // 7. Armor Properties
        if (item.armor) {
            comps['minecraft:wearable'] = {
                slot: item.armor.slot || item.wearableSlot || 'slot.armor.chest',
                dispensable: true
            };
            if (item.armor.protection) {
                comps['minecraft:armor'] = {
                    protection: item.armor.protection
                };
            }
            if (item.armor.durability && !comps['minecraft:durability']) {
                comps['minecraft:durability'] = {
                    max_durability: item.armor.durability
                };
            }
        }

        // 8. Block Placer (for items that place blocks)
        if (item.isBlock || item.category === '3D Block Item' || item.category === 'Block' || iType === 'block_item') {
            comps['minecraft:block_placer'] = {
                block: identifier
            };
        }

        // 9. Cooldown
        if (item.cooldown) {
            comps['minecraft:cooldown'] = item.cooldown;
        }

        const bpFiles = {};
        bpFiles[`items/${cleanId}.json`] = JSON.stringify(bpItem, null, 2);

        // Localization
        const bpLang = `item.${identifier}=${displayName}\nitem.${identifier}.name=${displayName}\n`;
        bpFiles['texts/en_US.lang'] = bpLang;

        return bpFiles;
    }

    /**
     * Builds Bedrock Resource Pack files for a converted Item.
     * Conforms to Bedrock 1.10.0+ item format and attachables for 3D items.
     */
    static buildItemResourcePack(item, options = {}) {
        const namespace = (options.namespace || 'custom').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const cleanId = (item.id || 'item').toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const identifier = `${namespace}:${cleanId}`;
        const textureId = item.textureId || cleanId;
        const displayName = item.displayName || cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());

        const rpFiles = {};

        // 1. RP Item definition (v1.10.0)
        const rpItem = {
            format_version: '1.10.0',
            'minecraft:item': {
                description: {
                    identifier: identifier,
                    category: item.isFood ? 'nature' : item.tool ? 'equipment' : 'items'
                },
                components: {
                    'minecraft:icon': textureId
                }
            }
        };
        rpFiles[`items/${cleanId}.json`] = JSON.stringify(rpItem, null, 2);

        // 2. Texture file
        if (item.textureData) {
            rpFiles[`textures/items/${cleanId}.png`] = item.textureData;
        }

        // 3. 3D Item Attachable & Geometry (if 3D item)
        if (item.is3D && item.geometry) {
            const geoId = item.geometry.identifier || `geometry.${cleanId}`;
            const attachable = {
                format_version: '1.10.0',
                'minecraft:attachable': {
                    description: {
                        identifier: identifier,
                        item: {
                            [identifier]: "query.is_owner_identifier_any('minecraft:player')"
                        },
                        materials: {
                            default: 'entity_alphatest'
                        },
                        textures: {
                            default: `textures/items/${cleanId}`
                        },
                        geometry: {
                            default: geoId
                        },
                        scripts: {
                            parent_setup: 'variable.item_scale = 1.0;'
                        },
                        render_controllers: [
                            'controller.render.item_default'
                        ]
                    }
                }
            };
            rpFiles[`attachables/${cleanId}.json`] = JSON.stringify(attachable, null, 2);

            // Shared item render controller
            rpFiles['render_controllers/item_default.render_controllers.json'] = JSON.stringify({
                format_version: '1.8.0',
                render_controllers: {
                    'controller.render.item_default': {
                        geometry: 'Geometry.default',
                        materials: [{ '*': 'Material.default' }],
                        textures: ['Texture.default']
                    }
                }
            }, null, 2);

            // Item Bedrock Geometry: deep copy and bind top-level bone dynamically
            const copiedGeo = JSON.parse(JSON.stringify(item.geometry));
            copiedGeo.identifier = geoId;
            if (Array.isArray(copiedGeo.bones) && copiedGeo.bones.length > 0) {
                const topBone = copiedGeo.bones.find(b => !b.parent) || copiedGeo.bones[0];
                if (topBone && !topBone.binding) {
                    topBone.binding = 'q.item_slot_to_bone_name(context.item_slot)';
                }
            }

            const geoFile = {
                format_version: '1.12.0',
                'minecraft:geometry': [
                    copiedGeo
                ]
            };
            rpFiles[`models/entity/${cleanId}.geo.json`] = JSON.stringify(geoFile, null, 2);
        }

        // 4. Localization
        const rpLang = `item.${identifier}=${displayName}\nitem.${identifier}.name=${displayName}\n`;
        rpFiles['texts/en_US.lang'] = rpLang;

        return rpFiles;
    }

    /**
     * Packs MULTIPLE entities AND ITEMS into a single unified Resource Pack and Behavior Pack (.mcaddon).
     */
    static async generateMultiAddonPackage(entities = [], options = {}) {
        const entityList = Array.isArray(entities) ? entities : [];
        const itemList = Array.isArray(options.items) ? options.items : [];
        const blockList = Array.isArray(options.blocks) ? options.blocks : [];

        if (entityList.length === 0 && itemList.length === 0 && blockList.length === 0) {
            throw new Error('No entities, items, or blocks selected for addon package');
        }
        if (typeof JSZip === 'undefined') {
            throw new Error('JSZip library is required to build Bedrock add-ons');
        }

        const namespace = (options.namespace || 'custom').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const packName = options.packName || `${namespace.toUpperCase()} Addon`;
        const rpUuid = this.generateUUID();
        const rpModuleUuid = this.generateUUID();
        const bpUuid = this.generateUUID();
        const bpModuleUuid = this.generateUUID();
        const iconData = this.resolvePackIcon(options);

        const rpFiles = {};
        const bpFiles = {};
        let combinedRpLang = '';
        let combinedBpLang = '';

        // Shared render controller
        const renderController = {
            format_version: '1.8.0',
            render_controllers: {
                'controller.render.default': {
                    geometry: 'Geometry.default',
                    materials: [{ '*': 'Material.default' }],
                    textures: ['Texture.default']
                }
            }
        };
        rpFiles['render_controllers/default.render_controllers.json'] = JSON.stringify(renderController, null, 2);

        // 1. Convert & Package Entities
        for (const entity of entityList) {
            const entOptions = Object.assign({}, options, { namespace });
            const entRp = this.buildResourcePack(entity, entOptions, rpUuid, rpModuleUuid);
            const entBp = this.buildBehaviorPack(entity, entOptions, bpUuid, bpModuleUuid, rpUuid);

            for (const [p, content] of Object.entries(entRp)) {
                if (p === 'manifest.json' || p === 'texts/en_US.lang') continue;
                rpFiles[p] = content;
            }
            for (const [p, content] of Object.entries(entBp)) {
                if (p === 'manifest.json' || p === 'texts/en_US.lang') continue;
                bpFiles[p] = content;
            }

            combinedRpLang += entRp['texts/en_US.lang'] || '';
            combinedBpLang += entBp['texts/en_US.lang'] || '';
        }

        // 2. Convert & Package Items (2D & 3D)
        const itemTextureAtlas = {
            resource_pack_name: packName,
            texture_name: 'atlas.items',
            texture_data: {}
        };

        for (const item of itemList) {
            const itemOptions = Object.assign({}, options, { namespace });
            const itemRp = this.buildItemResourcePack(item, itemOptions);
            const itemBp = this.buildItemBehaviorPack(item, itemOptions);

            for (const [p, content] of Object.entries(itemRp)) {
                if (p === 'texts/en_US.lang') continue;
                rpFiles[p] = content;
            }
            for (const [p, content] of Object.entries(itemBp)) {
                if (p === 'texts/en_US.lang') continue;
                bpFiles[p] = content;
            }

            combinedRpLang += itemRp['texts/en_US.lang'] || '';
            combinedBpLang += itemBp['texts/en_US.lang'] || '';

            // Register in item texture atlas
            const cleanId = (item.id || 'item').toLowerCase().replace(/[^a-z0-9_]/g, '_');
            const texKey = item.textureId || cleanId;
            itemTextureAtlas.texture_data[texKey] = {
                textures: `textures/items/${cleanId}`
            };
            if (texKey !== cleanId) {
                itemTextureAtlas.texture_data[cleanId] = {
                    textures: `textures/items/${cleanId}`
                };
            }
        }

        // Also add entity spawn eggs to item texture atlas and generate textures
        for (const entity of entityList) {
            const cleanId = (entity.id || 'entity').toLowerCase().replace(/[^a-z0-9_]/g, '_');
            const eggKey = `spawn_egg_${cleanId}`;
            itemTextureAtlas.texture_data[eggKey] = {
                textures: `textures/items/${eggKey}`
            };

            const eggPath = `textures/items/${eggKey}.png`;
            if (!rpFiles[eggPath] && typeof ModParser !== 'undefined' && ModParser.generateSpawnEggPng) {
                const pColor = (entity.spawnEggColors && entity.spawnEggColors.primary) || '#4f46e5';
                const sColor = (entity.spawnEggColors && entity.spawnEggColors.secondary) || '#10b981';
                rpFiles[eggPath] = ModParser.generateSpawnEggPng(pColor, sColor);
            }
        }

        rpFiles['textures/item_texture.json'] = JSON.stringify(itemTextureAtlas, null, 2);

        // 3. Convert & Package Blocks
        const terrainTextureAtlas = {
            resource_pack_name: packName,
            texture_name: 'atlas.terrain',
            padding: 8,
            num_mip_levels: 4,
            texture_data: {}
        };
        const blocksJson = {};

        for (const block of blockList) {
            const blockOptions = Object.assign({}, options, { namespace });
            const blockRp = this.buildBlockResourcePack(block, blockOptions);
            const blockBp = this.buildBlockBehaviorPack(block, blockOptions);

            for (const [p, content] of Object.entries(blockRp)) {
                if (p === 'texts/en_US.lang' || p === 'textures/terrain_texture.json' || p === 'blocks.json') continue;
                rpFiles[p] = content;
            }
            for (const [p, content] of Object.entries(blockBp)) {
                if (p === 'texts/en_US.lang') continue;
                bpFiles[p] = content;
            }

            combinedRpLang += blockRp['texts/en_US.lang'] || '';
            combinedBpLang += blockBp['texts/en_US.lang'] || '';

            // Merge terrain texture atlas entries (register both cleanId and textureName)
            const cleanId = (block.id || 'block').toLowerCase().replace(/[^a-z0-9_]/g, '_');
            const texKey = block.textureName || cleanId;
            terrainTextureAtlas.texture_data[cleanId] = {
                textures: `textures/blocks/${cleanId}`
            };
            if (texKey !== cleanId) {
                terrainTextureAtlas.texture_data[texKey] = {
                    textures: `textures/blocks/${cleanId}`
                };
            }

            // Merge blocks.json sound entries
            const bIdentifier = `${namespace}:${cleanId}`;
            blocksJson[bIdentifier] = {
                sound: block.soundType || 'stone'
            };
        }

        if (blockList.length > 0) {
            rpFiles['textures/terrain_texture.json'] = JSON.stringify(terrainTextureAtlas, null, 2);
            rpFiles['blocks.json'] = JSON.stringify(blocksJson, null, 2);
        }

        // 4. Convert & Package Recipes
        const recipeList = Array.isArray(options.recipes) ? options.recipes : [];
        for (const recipe of recipeList) {
            try {
                const conv = this.convertRecipe(recipe, namespace);
                if (conv && conv.path && conv.content) {
                    bpFiles[conv.path] = conv.content;
                }
            } catch (e) {}
        }

        // 5. Convert & Package Entity & Block Loot Tables
        const entityLootList = Array.isArray(options.entityLootTables) ? options.entityLootTables : [];
        for (const lt of entityLootList) {
            try {
                const cleanId = (lt.name || 'loot').toLowerCase().replace(/[^a-z0-9_]/g, '_');
                const conv = this.convertLootTable(lt.json, namespace);
                if (conv) {
                    bpFiles[`loot_tables/entities/${cleanId}.json`] = JSON.stringify(conv, null, 2);
                }
            } catch (e) {}
        }

        const blockLootList = Array.isArray(options.blockLootTables) ? options.blockLootTables : [];
        for (const bl of blockLootList) {
            try {
                const cleanId = (bl.name || 'loot').toLowerCase().replace(/[^a-z0-9_]/g, '_');
                const conv = this.convertLootTable(bl.json, namespace);
                if (conv) {
                    bpFiles[`loot_tables/blocks/${cleanId}.json`] = JSON.stringify(conv, null, 2);
                }
            } catch (e) {}
        }

        // Unified RP Manifest
        const descParts = [];
        if (entityList.length > 0) descParts.push(`${entityList.length} entities`);
        if (itemList.length > 0) descParts.push(`${itemList.length} items`);
        if (blockList.length > 0) descParts.push(`${blockList.length} blocks`);
        if (recipeList.length > 0) descParts.push(`${recipeList.length} recipes`);
        if (entityLootList.length > 0) descParts.push(`${entityLootList.length} loot tables`);
        const descSummary = descParts.join(', ');

        const rpManifest = {
            format_version: 2,
            header: {
                name: `${packName} RP`,
                description: BedrockGenerator.formatPackDescription(
                    `Resource Pack for ${descSummary} converted to Bedrock`,
                    options,
                    'RP'
                ),
                uuid: rpUuid,
                version: [1, 0, 0],
                min_engine_version: [1, 20, 0]
            },
            modules: [
                {
                    type: 'resources',
                    uuid: rpModuleUuid,
                    version: [1, 0, 0]
                }
            ]
        };
        rpFiles['manifest.json'] = JSON.stringify(rpManifest, null, 2);
        rpFiles['texts/en_US.lang'] = combinedRpLang;

        // Unified BP Manifest
        const bpManifest = {
            format_version: 2,
            header: {
                name: `${packName} BP`,
                description: BedrockGenerator.formatPackDescription(
                    `Behavior Pack for ${descSummary} converted to Bedrock`,
                    options,
                    'BP'
                ),
                uuid: bpUuid,
                version: [1, 0, 0],
                min_engine_version: [1, 20, 0]
            },
            modules: [
                {
                    type: 'data',
                    uuid: bpModuleUuid,
                    version: [1, 0, 0]
                }
            ],
            dependencies: [
                {
                    uuid: rpUuid,
                    version: [1, 0, 0]
                }
            ]
        };
        bpFiles['manifest.json'] = JSON.stringify(bpManifest, null, 2);
        bpFiles['texts/en_US.lang'] = combinedBpLang;

        // 1. Build RP Zip
        const rpZip = new JSZip();
        for (const [path, content] of Object.entries(rpFiles)) {
            if (content) rpZip.file(path, content);
        }
        rpZip.file('pack_icon.png', iconData);

        // 2. Build BP Zip
        const bpZip = new JSZip();
        for (const [path, content] of Object.entries(bpFiles)) {
            if (content) bpZip.file(path, content);
        }
        bpZip.file('pack_icon.png', iconData);

        // 3. Build .mcaddon Zip (Contains RP and BP folders)
        const mcaddonZip = new JSZip();
        const rpFolder = mcaddonZip.folder(`${namespace}_RP`);
        for (const [path, content] of Object.entries(rpFiles)) {
            if (content) rpFolder.file(path, content);
        }
        rpFolder.file('pack_icon.png', iconData);

        const bpFolder = mcaddonZip.folder(`${namespace}_BP`);
        for (const [path, content] of Object.entries(bpFiles)) {
            if (content) bpFolder.file(path, content);
        }
        bpFolder.file('pack_icon.png', iconData);

        const mcaddonBlob = await mcaddonZip.generateAsync({ type: 'blob' });
        const rpBlob = await rpZip.generateAsync({ type: 'blob' });
        const bpBlob = await bpZip.generateAsync({ type: 'blob' });

        return {
            mcaddonBlob,
            rpBlob,
            bpBlob,
            entityCount: entityList.length,
            itemCount: itemList.length,
            blockCount: blockList.length,
            totalCount: entityList.length + itemList.length + blockList.length,
            namespace,
            filenames: {
                mcaddon: `${namespace}_multi_addon.mcaddon`,
                rp: `${namespace}_RP.mcpack`,
                bp: `${namespace}_BP.mcpack`
            }
        };
    }

    /**
     * Builds Bedrock Behavior Pack files for a converted Block.
     * Conforms to Bedrock 1.20+ block format.
     */
    static buildBlockBehaviorPack(block, options = {}) {
        const namespace = (options.namespace || 'custom').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const cleanId = (block.id || 'block').toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const identifier = `${namespace}:${cleanId}`;
        const displayName = block.displayName || cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());

        const geoId = (block.is3D && block.geometry)
            ? (block.geometry.identifier || `geometry.${cleanId}`)
            : 'minecraft:geometry.full_block';

        // Build material instances
        const textureName = block.textureName || cleanId;
        const renderMethod = block.isTransparent ? 'alpha_test' : 'opaque';
        const materialInstances = {
            '*': {
                texture: textureName,
                render_method: renderMethod
            }
        };

        // Determine collision and selection boxes
        let collisionBox = { origin: [-8, 0, -8], size: [16, 16, 16] };
        let selectionBox = { origin: [-8, 0, -8], size: [16, 16, 16] };

        if (block.collisionBox) {
            collisionBox = block.collisionBox;
            selectionBox = block.collisionBox;
        } else if (block.is3D && block.geometry && block.geometry.collision_box) {
            collisionBox = block.geometry.collision_box;
            selectionBox = block.geometry.collision_box;
        }

        const components = {
            'minecraft:destructible_by_mining': {
                seconds_to_destroy: block.hardness != null ? block.hardness : 1.5
            },
            'minecraft:destructible_by_explosion': {
                explosion_resistance: block.resistance != null ? block.resistance : 6.0
            },
            'minecraft:friction': block.friction != null ? block.friction : 0.6,
            'minecraft:light_dampening': block.isTransparent ? 0 : 15,
            'minecraft:loot': `loot_tables/blocks/${cleanId}.json`,
            'minecraft:geometry': {
                identifier: geoId
            },
            'minecraft:material_instances': materialInstances,
            'minecraft:selection_box': selectionBox
        };

        if (block.noCollision) {
            components['minecraft:collision_box'] = false;
        } else {
            components['minecraft:collision_box'] = collisionBox;
        }

        if (block.lightEmission && block.lightEmission > 0) {
            components['minecraft:light_emission'] = Math.min(15, Math.max(1, block.lightEmission));
        }

        const bpBlock = {
            format_version: '1.20.0',
            'minecraft:block': {
                description: {
                    identifier,
                    menu_category: {
                        category: 'construction',
                        group: 'itemGroup.name.construction'
                    }
                },
                components
            }
        };

        const bpFiles = {};
        bpFiles[`blocks/${cleanId}.json`] = JSON.stringify(bpBlock, null, 2);

        // Block loot table
        if (block.lootTable) {
            let ltStr = JSON.stringify(block.lootTable, null, 2);
            if (block.modid && block.modid !== namespace) {
                ltStr = ltStr.replaceAll(`"${block.modid}:`, `"${namespace}:`);
            }
            bpFiles[`loot_tables/blocks/${cleanId}.json`] = ltStr;
        } else {
            // Default: drop self
            bpFiles[`loot_tables/blocks/${cleanId}.json`] = JSON.stringify({
                pools: [{
                    rolls: 1,
                    entries: [{ type: 'item', name: identifier }]
                }]
            }, null, 2);
        }

        // Localization
        bpFiles['texts/en_US.lang'] = `tile.${identifier}.name=${displayName}\n`;

        return bpFiles;
    }

    /**
     * Builds Bedrock Resource Pack files for a converted Block.
     * Emits blocks.json sound, terrain_texture.json atlas entry, block texture PNG,
     * optional 3D geometry, and localization.
     */
    static buildBlockResourcePack(block, options = {}) {
        const namespace = (options.namespace || 'custom').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const cleanId = (block.id || 'block').toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const identifier = `${namespace}:${cleanId}`;
        const displayName = block.displayName || cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
        const textureName = block.textureName || cleanId;

        const rpFiles = {};

        // blocks.json sound entry
        rpFiles['blocks.json'] = JSON.stringify({
            [identifier]: {
                sound: block.soundType || 'stone'
            }
        }, null, 2);

        // terrain_texture.json atlas entry (register both textureName and cleanId)
        const atlasData = {
            [textureName]: {
                textures: `textures/blocks/${cleanId}`
            }
        };
        if (textureName !== cleanId) {
            atlasData[cleanId] = {
                textures: `textures/blocks/${cleanId}`
            };
        }

        rpFiles['textures/terrain_texture.json'] = JSON.stringify({
            resource_pack_name: `${namespace}_addon`,
            texture_name: 'atlas.terrain',
            padding: 8,
            num_mip_levels: 4,
            texture_data: atlasData
        }, null, 2);

        // Texture PNG (Uint8Array or Data URI)
        if (block.textureData) {
            rpFiles[`textures/blocks/${cleanId}.png`] = block.textureData;
        } else if (block.textureUrl && block.textureUrl.startsWith('data:image/png;base64,')) {
            try {
                const b64 = block.textureUrl.replace(/^data:image\/png;base64,/, '');
                const binStr = atob(b64);
                const bytes = new Uint8Array(binStr.length);
                for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
                rpFiles[`textures/blocks/${cleanId}.png`] = bytes;
            } catch (e) {}
        }

        // 3D geometry (for custom block models)
        if (block.is3D && block.geometry) {
            const geoId = block.geometry.identifier || `geometry.${cleanId}`;
            const copiedGeo = JSON.parse(JSON.stringify(block.geometry));
            copiedGeo.identifier = geoId;

            const geoFile = {
                format_version: '1.12.0',
                'minecraft:geometry': [copiedGeo]
            };
            const geoJson = JSON.stringify(geoFile, null, 2);
            rpFiles[`models/blocks/${cleanId}.geo.json`] = geoJson;
            rpFiles[`models/entity/${cleanId}.geo.json`] = geoJson;
        }

        // Localization
        rpFiles['texts/en_US.lang'] = `tile.${identifier}.name=${displayName}\n`;

        return rpFiles;
    }

    /**
     * Converts a Java shaped, shapeless, or furnace recipe into a Bedrock 1.20+ recipe definition.
     */
    static convertRecipe(recipe, namespace = 'custom') {
        if (!recipe || !recipe.json) return null;
        const j = recipe.json;
        const rawType = (j.type || '').replace(/^minecraft:/, '');
        const cleanId = (recipe.name || 'recipe').toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const identifier = `${namespace}:${cleanId}`;

        // Helper to translate Java items / tags to Bedrock items
        const translateIngredient = (ing) => {
            if (!ing) return 'minecraft:air';
            let itemStr = null;
            if (typeof ing === 'string') {
                itemStr = ing;
            } else if (ing.item) {
                itemStr = ing.item;
            } else if (ing.tag) {
                const tag = ing.tag.toLowerCase();
                const tagMap = {
                    'forge:rods/wooden': 'minecraft:stick',
                    'forge:rods/wood': 'minecraft:stick',
                    'c:wooden_rods': 'minecraft:stick',
                    'forge:ingots/iron': 'minecraft:iron_ingot',
                    'c:iron_ingots': 'minecraft:iron_ingot',
                    'forge:ingots/gold': 'minecraft:gold_ingot',
                    'c:gold_ingots': 'minecraft:gold_ingot',
                    'forge:ingots/copper': 'minecraft:copper_ingot',
                    'c:copper_ingots': 'minecraft:copper_ingot',
                    'forge:ingots/netherite': 'minecraft:netherite_ingot',
                    'c:netherite_ingots': 'minecraft:netherite_ingot',
                    'forge:gems/diamond': 'minecraft:diamond',
                    'c:diamonds': 'minecraft:diamond',
                    'forge:gems/emerald': 'minecraft:emerald',
                    'c:emeralds': 'minecraft:emerald',
                    'forge:gems/amethyst': `${namespace}:amythest_gem`,
                    'c:amethysts': `${namespace}:amythest_gem`,
                    'forge:storage_blocks/amethyst': `${namespace}:amythest_block`,
                    'forge:leather': 'minecraft:leather',
                    'c:leather': 'minecraft:leather',
                    'forge:bones': 'minecraft:bone',
                    'c:bones': 'minecraft:bone',
                    'forge:feathers': 'minecraft:feather',
                    'c:feathers': 'minecraft:feather',
                    'forge:string': 'minecraft:string',
                    'c:string': 'minecraft:string',
                    'forge:cobblestone': 'minecraft:cobblestone',
                    'c:cobblestone': 'minecraft:cobblestone',
                    'forge:stone': 'minecraft:stone',
                    'c:stone': 'minecraft:stone',
                    'forge:glass': 'minecraft:glass',
                    'c:glass': 'minecraft:glass',
                    'forge:obsidian': 'minecraft:obsidian',
                    'c:obsidian': 'minecraft:obsidian',
                    'minecraft:planks': 'minecraft:planks',
                    'minecraft:logs': 'minecraft:log',
                    'minecraft:wool': 'minecraft:wool',
                    'forge:wool': 'minecraft:wool',
                    'forge:nuggets/iron': 'minecraft:iron_nugget',
                    'c:iron_nuggets': 'minecraft:iron_nugget',
                    'forge:nuggets/gold': 'minecraft:gold_nugget',
                    'c:gold_nuggets': 'minecraft:gold_nugget',
                    'forge:chests/wooden': 'minecraft:chest',
                    'forge:ender_pearls': 'minecraft:ender_pearl',
                    'forge:slimeballs': 'minecraft:slime_ball'
                };
                if (tagMap[tag]) return tagMap[tag];
                const tagLeaf = tag.split('/').pop().split(':').pop();
                return `${namespace}:${tagLeaf}`;
            } else if (Array.isArray(ing) && ing.length > 0) {
                return translateIngredient(ing[0]);
            }
            if (!itemStr) return 'minecraft:air';
            if (itemStr.startsWith('minecraft:')) return itemStr;
            const leaf = itemStr.split(':').pop().toLowerCase();
            return `${namespace}:${leaf}`;
        };

        const translateResult = (res) => {
            let resItem = 'minecraft:air';
            let count = 1;
            if (typeof res === 'string') {
                resItem = res;
            } else if (res && res.item) {
                resItem = res.item;
                if (typeof res.count === 'number') count = res.count;
            } else if (res && res.id) {
                resItem = res.id;
                if (typeof res.count === 'number') count = res.count;
            }
            if (!resItem.startsWith('minecraft:')) {
                const leaf = resItem.split(':').pop().toLowerCase();
                resItem = `${namespace}:${leaf}`;
            }
            return { item: resItem, count };
        };

        // 1. Shaped Crafting Recipe
        if (rawType === 'crafting_shaped') {
            if (!Array.isArray(j.pattern) || !j.key || !j.result) return null;
            const bedrockKey = {};
            for (const [k, v] of Object.entries(j.key)) {
                bedrockKey[k] = { item: translateIngredient(v) };
            }
            const res = translateResult(j.result);
            return {
                path: `recipes/${cleanId}.json`,
                content: JSON.stringify({
                    format_version: '1.20.80',
                    'minecraft:recipe_shaped': {
                        description: { identifier },
                        tags: ['crafting_table'],
                        pattern: j.pattern,
                        key: bedrockKey,
                        result: res
                    }
                }, null, 2)
            };
        }

        // 2. Shapeless Crafting Recipe
        if (rawType === 'crafting_shapeless') {
            if (!Array.isArray(j.ingredients) || !j.result) return null;
            const ingredients = j.ingredients.map(ing => ({ item: translateIngredient(ing) }));
            const res = translateResult(j.result);
            return {
                path: `recipes/${cleanId}.json`,
                content: JSON.stringify({
                    format_version: '1.20.80',
                    'minecraft:recipe_shapeless': {
                        description: { identifier },
                        tags: ['crafting_table'],
                        ingredients,
                        result: res
                    }
                }, null, 2)
            };
        }

        // 3. Furnace / Smelting / Blasting / Smoking Recipe
        if (rawType === 'smelting' || rawType === 'blasting' || rawType === 'smoking' || rawType === 'campfire_cooking') {
            if (!j.ingredient || !j.result) return null;
            const inputItem = translateIngredient(j.ingredient);
            const res = translateResult(j.result);
            const tags = rawType === 'blasting' ? ['blast_furnace', 'furnace'] :
                         rawType === 'smoking' ? ['smoker'] :
                         rawType === 'campfire_cooking' ? ['campfire'] : ['furnace'];
            return {
                path: `recipes/${cleanId}.json`,
                content: JSON.stringify({
                    format_version: '1.20.80',
                    'minecraft:recipe_furnace': {
                        description: { identifier },
                        tags,
                        input: inputItem,
                        output: res.item
                    }
                }, null, 2)
            };
        }

        // 4. Stonecutting Recipe
        if (rawType === 'stonecutting') {
            if (!j.ingredient || !j.result) return null;
            const inputItem = translateIngredient(j.ingredient);
            const res = translateResult(j.result);
            return {
                path: `recipes/${cleanId}.json`,
                content: JSON.stringify({
                    format_version: '1.20.80',
                    'minecraft:recipe_shapeless': {
                        description: { identifier },
                        tags: ['stonecutter'],
                        ingredients: [{ item: inputItem }],
                        result: res
                    }
                }, null, 2)
            };
        }

        // 5. Smithing Recipe
        if (rawType === 'smithing') {
            const base = translateIngredient(j.base);
            const addition = translateIngredient(j.addition);
            const res = translateResult(j.result);
            return {
                path: `recipes/${cleanId}.json`,
                content: JSON.stringify({
                    format_version: '1.20.80',
                    'minecraft:recipe_shapeless': {
                        description: { identifier },
                        tags: ['smithing_table', 'crafting_table'],
                        ingredients: [{ item: base }, { item: addition }],
                        result: res
                    }
                }, null, 2)
            };
        }

        return null;
    }

    /**
     * Converts a Java entity or block loot table JSON into Bedrock 1.20+ format.
     */
    static convertLootTable(lootJson, namespace = 'custom') {
        if (!lootJson || typeof lootJson !== 'object') return null;
        if (!Array.isArray(lootJson.pools)) {
            if (lootJson.type === 'minecraft:entity' || lootJson.type === 'entity' || lootJson.type === 'minecraft:block' || lootJson.type === 'block') {
                return { pools: [] };
            }
            return null;
        }

        const translateItemName = (rawName) => {
            if (!rawName) return 'minecraft:air';
            if (rawName.startsWith('minecraft:')) return rawName;
            const leaf = rawName.split(':').pop().toLowerCase();
            return `${namespace}:${leaf}`;
        };

        const bedrockPools = [];

        for (const pool of lootJson.pools) {
            let rolls = 1;
            if (typeof pool.rolls === 'number') {
                rolls = pool.rolls;
            } else if (pool.rolls && typeof pool.rolls === 'object') {
                rolls = {
                    min: pool.rolls.min != null ? pool.rolls.min : 1,
                    max: pool.rolls.max != null ? pool.rolls.max : 1
                };
            }

            const entries = [];
            if (Array.isArray(pool.entries)) {
                for (const entry of pool.entries) {
                    const rawType = (entry.type || '').replace(/^minecraft:/, '');
                    if (rawType === 'empty') {
                        entries.push({
                            type: 'empty',
                            weight: typeof entry.weight === 'number' ? entry.weight : 1
                        });
                    } else if (rawType === 'item' || rawType === 'tag') {
                        const itemName = translateItemName(entry.name || entry.item);
                        const bEntry = {
                            type: 'item',
                            name: itemName,
                            weight: typeof entry.weight === 'number' ? entry.weight : 1
                        };

                        if (Array.isArray(entry.functions)) {
                            const functions = [];
                            for (const fn of entry.functions) {
                                const fnType = (fn.function || '').replace(/^minecraft:/, '');
                                if (fnType === 'set_count') {
                                    let countObj = 1;
                                    if (typeof fn.count === 'number') countObj = fn.count;
                                    else if (fn.count && typeof fn.count === 'object') {
                                        countObj = {
                                            min: fn.count.min != null ? fn.count.min : 1,
                                            max: fn.count.max != null ? fn.count.max : 1
                                        };
                                    }
                                    functions.push({
                                        function: 'set_count',
                                        count: countObj
                                    });
                                } else if (fnType === 'looting_enchant') {
                                    let countObj = { min: 0, max: 1 };
                                    if (typeof fn.count === 'number') countObj = { min: 0, max: fn.count };
                                    else if (fn.count && typeof fn.count === 'object') {
                                        countObj = {
                                            min: fn.count.min != null ? fn.count.min : 0,
                                            max: fn.count.max != null ? fn.count.max : 1
                                        };
                                    }
                                    functions.push({
                                        function: 'looting_enchant',
                                        count: countObj
                                    });
                                }
                            }
                            if (functions.length > 0) bEntry.functions = functions;
                        }
                        entries.push(bEntry);
                    }
                }
            }

            const conditions = [];
            if (Array.isArray(pool.conditions)) {
                for (const cond of pool.conditions) {
                    const cType = (cond.condition || '').replace(/^minecraft:/, '');
                    if (cType === 'killed_by_player') {
                        conditions.push({ condition: 'killed_by_player' });
                    } else if (cType === 'random_chance') {
                        conditions.push({
                            condition: 'random_chance',
                            chance: cond.chance != null ? cond.chance : 0.5
                        });
                    } else if (cType === 'random_chance_with_looting') {
                        conditions.push({
                            condition: 'random_chance_with_looting',
                            chance: cond.chance != null ? cond.chance : 0.5,
                            looting_multiplier: cond.looting_multiplier != null ? cond.looting_multiplier : 0.1
                        });
                    }
                }
            }

            const bPool = {
                rolls,
                entries
            };
            if (conditions.length > 0) bPool.conditions = conditions;
            bedrockPools.push(bPool);
        }

        return {
            pools: bedrockPools
        };
    }

    /**
     * Builds Bedrock Spawn Rule JSON (BP/spawn_rules/<entity_id>.json)
     */
    static buildSpawnRule(entity, options = {}) {
        const namespace = options.namespace || entity.modid || 'custom';
        const entityId = (entity.id || 'entity').toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const identifier = `${namespace}:${entityId}`;

        const rule = entity.spawnRule || (typeof ModParser !== 'undefined' ? ModParser.determineEntitySpawnRule(entity) : {
            biomes: ['plains', 'forest'],
            placement: 'surface',
            populationControl: (entity.archetype === 'hostile' ? 'monster' : 'animal'),
            weight: (entity.archetype === 'hostile' ? 40 : 30),
            herdMin: 1,
            herdMax: 3,
            lightMin: (entity.archetype === 'hostile' ? 0 : 7),
            lightMax: (entity.archetype === 'hostile' ? 7 : 15)
        });

        // Bedrock conditions array
        const condition = {};

        // Placement
        const placement = options.spawnPlacement || rule.placement || 'surface';
        if (placement === 'underwater') {
            condition['minecraft:spawns_underwater'] = {};
        } else if (placement === 'underground') {
            condition['minecraft:spawns_underground'] = {};
        } else {
            condition['minecraft:spawns_on_surface'] = {};
        }

        // Brightness Filter
        condition['minecraft:brightness_filter'] = {
            min: rule.lightMin !== undefined ? rule.lightMin : (entity.archetype === 'hostile' ? 0 : 7),
            max: rule.lightMax !== undefined ? rule.lightMax : (entity.archetype === 'hostile' ? 7 : 15),
            adjust_for_weather: false
        };

        // Weight
        condition['minecraft:weight'] = {
            default: (options.spawnWeight !== undefined) ? parseInt(options.spawnWeight) : (rule.weight || 40)
        };

        // Herd
        let herdMin = 1;
        let herdMax = 3;
        if (options.spawnHerd && typeof options.spawnHerd === 'string' && options.spawnHerd.includes('-')) {
            const parts = options.spawnHerd.split('-').map(p => parseInt(p.trim()));
            if (!isNaN(parts[0])) herdMin = parts[0];
            if (!isNaN(parts[1])) herdMax = parts[1];
        } else {
            herdMin = (options.herdMin !== undefined) ? options.herdMin : (rule.herdMin || 1);
            herdMax = (options.herdMax !== undefined) ? options.herdMax : (rule.herdMax || 3);
        }

        condition['minecraft:herd'] = {
            min_size: herdMin,
            max_size: herdMax
        };

        // Biome Filter
        const biomeList = (options.biomes && options.biomes.length > 0) ? options.biomes : (rule.biomes || ['plains', 'forest']);
        if (biomeList.length > 0) {
            condition['minecraft:biome_filter'] = {
                any_of: biomeList.map(b => ({
                    test: 'has_biome_tag',
                    operator: '==',
                    value: b
                }))
            };
        }

        return {
            format_version: '1.8.0',
            'minecraft:spawn_rules': {
                description: {
                    identifier: identifier,
                    population_control: rule.populationControl || (entity.archetype === 'hostile' ? 'monster' : 'animal')
                },
                conditions: [condition]
            }
        };
    }

    /**
     * Packs a SINGLE block into a complete .mcaddon package.
     */
    static async generateBlockPackage(block, options = {}) {
        const namespace = options.namespace || 'custom';
        const cleanId = (block.id || 'block').toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const pkg = await this.generateMultiAddonPackage([], Object.assign({}, options, {
            blocks: [block],
            packName: options.packName || `${namespace.toUpperCase()} ${block.displayName || cleanId}`
        }));
        pkg.filenames = {
            mcaddon: `${namespace}_${cleanId}.mcaddon`,
            rp: `${namespace}_${cleanId}_RP.mcpack`,
            bp: `${namespace}_${cleanId}_BP.mcpack`
        };
        return pkg;
    }

    /**
     * Packs MULTIPLE blocks into a complete .mcaddon package.
     */
    static async generateMultiBlockPackage(blocks = [], options = {}) {
        const namespace = options.namespace || 'custom';
        const pkg = await this.generateMultiAddonPackage([], Object.assign({}, options, {
            blocks,
            packName: options.packName || `${namespace.toUpperCase()} Blocks Addon`
        }));
        pkg.filenames = {
            mcaddon: `${namespace}_blocks_addon.mcaddon`,
            rp: `${namespace}_blocks_RP.mcpack`,
            bp: `${namespace}_blocks_BP.mcpack`
        };
        return pkg;
    }

    /**
     * Packs a SINGLE item into a complete .mcaddon package.
     */
    static async generateItemPackage(item, options = {}) {
        const namespace = options.namespace || 'custom';
        const cleanId = (item.id || 'item').toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const pkg = await this.generateMultiAddonPackage([], Object.assign({
            recipes: item.recipes || []
        }, options, {
            items: [item],
            packName: options.packName || `${namespace.toUpperCase()} ${item.displayName || cleanId}`
        }));
        pkg.filenames = {
            mcaddon: `${namespace}_${cleanId}.mcaddon`,
            rp: `${namespace}_${cleanId}_RP.mcpack`,
            bp: `${namespace}_${cleanId}_BP.mcpack`
        };
        return pkg;
    }

    /**
     * Packs MULTIPLE items into a complete .mcaddon package.
     */
    static async generateMultiItemPackage(items = [], options = {}) {
        const namespace = options.namespace || 'custom';
        const allItemRecipes = options.recipes || items.flatMap(i => i.recipes || []);
        const pkg = await this.generateMultiAddonPackage([], Object.assign({
            recipes: allItemRecipes
        }, options, {
            items,
            packName: options.packName || `${namespace.toUpperCase()} Items Addon`
        }));
        pkg.filenames = {
            mcaddon: `${namespace}_items_addon.mcaddon`,
            rp: `${namespace}_items_RP.mcpack`,
            bp: `${namespace}_items_BP.mcpack`
        };
        return pkg;
    }

    /**
     * High-level helper to generate a complete Bedrock Addon package (.mcaddon) from a parsed mod.
     */
    static async generateAddon(mod, options = {}) {
        const namespace = (options.namespace || mod.modId || 'custom').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const pkg = await this.generateMultiAddonPackage(mod.entities || [], Object.assign({
            namespace,
            packName: options.packName || `${mod.displayName || namespace} Addon`,
            description: options.description || mod.description || '',
            packIcon: options.packIcon || mod.customIcon,
            authors: options.authors || mod.authors || '',
            mod,
            items: mod.items || [],
            blocks: mod.blocks || [],
            recipes: mod.recipes || [],
            entityLootTables: mod.entityLootTables || [],
            blockLootTables: mod.blockLootTables || []
        }, options));
        pkg.filenames = {
            mcaddon: `${namespace}_addon.mcaddon`,
            rp: `${namespace}_RP.mcpack`,
            bp: `${namespace}_BP.mcpack`
        };
        return pkg;
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = BedrockGenerator;
}
