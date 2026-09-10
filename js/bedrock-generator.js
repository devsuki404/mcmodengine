/**
 * Bedrock Addon Pack Generator
 * Generates compliant Resource Pack (RP) and Behavior Pack (BP) structures.
 * Produces .mcaddon, .mcpack, and ZIP files directly in browser memory.
 */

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

        const isLimbName = (name) => {
            return /leg|foot|paw|limb|hoof|claw|thigh/i.test(name) || /^leg\d+/i.test(name);
        };

        const rootLimbs = [];
        for (const b of bones) {
            if (!isLimbName(b.name)) continue;

            // Check if any ancestor is already a limb bone
            let current = b;
            let isChildLimb = false;
            while (current && current.parent) {
                const parent = boneMap[current.parent];
                if (parent && isLimbName(parent.name)) {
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

        if (rootLimbs.length >= 4) {
            // Quadruped / multi-legged mob: classify spatial quadrants (Front-Left, Front-Right, Back-Left, Back-Right)
            // In Minecraft coordinate system, Z+ is front/south or forward, X+ is left or right
            rootLimbs.forEach((b, idx) => {
                const name = b.name.toLowerCase();
                const px = b.pivot ? b.pivot[0] : 0;
                const pz = b.pivot ? b.pivot[2] : 0;

                const isLeft = /left|^l_|_l\b|l\d/i.test(name) || (!/right|^r_|_r\b|r\d/i.test(name) && px > 0);
                const isFront = /front|fore/i.test(name) || (!/back|rear|hind/i.test(name) && (pz > 0 || idx < 2));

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
            rootLimbs.forEach((b, idx) => {
                const name = b.name.toLowerCase();
                const px = b.pivot ? b.pivot[0] : 0;
                const isLeft = /left|^l_|_l\b/i.test(name) || px > 0 || idx % 2 === 0;
                const sign = isLeft ? '' : '-';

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

        // Head tracking for idle (clamped to prevent 180° neck snapping backwards when running or hit)
        headBones.forEach(bName => {
            idleBones[bName] = {
                rotation: [
                    'math.clamp(query.target_x_rotation, -30.0, 30.0)',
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
     * Automatically detects mob behavior archetype from entity name and ID.
     */
    static detectMobArchetype(entityId, entityName = '') {
        const combined = `${entityId} ${entityName}`.toLowerCase();

        // 1. Hostile (Monsters, predators, aggressive)
        const hostileKeywords = [
            'zombie', 'skeleton', 'creeper', 'spider', 'monster', 'hostile', 'beast',
            'mutant', 'demon', 'ghost', 'wraith', 'ghast', 'vampire', 'werewolf',
            'dragon', 'boss', 'hydra', 'predator', 'enderman', 'witch', 'slime',
            'magma', 'wither', 'warden', 'ravager', 'pillager', 'vindicator', 'evoker',
            'alligator', 'crocodile', 'shark', 't-rex', 'velociraptor', 'dinosaur'
        ];
        if (hostileKeywords.some(k => combined.includes(k))) return 'hostile';

        // 2. Neutral (Predators / defensive animals that fight back when attacked)
        const neutralKeywords = [
            'wolf', 'bear', 'polar_bear', 'grizzly', 'panda', 'bee', 'wasp', 'piglin',
            'iron_golem', 'golem', 'llama', 'fox', 'dolphin', 'badger', 'boar',
            'lion', 'tiger', 'leopard', 'cheetah', 'panther', 'jaguar', 'gorilla',
            'rhino', 'hippopotamus', 'hippo', 'elephant', 'hyena'
        ];
        if (neutralKeywords.some(k => combined.includes(k))) return 'neutral';

        // 3. Aquatic / Swimming mobs
        const aquaticKeywords = [
            'fish', 'salmon', 'cod', 'squid', 'glow_squid', 'whale', 'orca',
            'jellyfish', 'octopus', 'crab', 'lobster', 'shrimp', 'sea_turtle',
            'stingray', 'ray', 'eel', 'axolotl', 'tadpole'
        ];
        if (aquaticKeywords.some(k => combined.includes(k))) return 'aquatic';

        // 4. Flying / Avian mobs
        const flyingKeywords = [
            'bird', 'parrot', 'crow', 'raven', 'bat', 'eagle', 'falcon', 'hawk',
            'owl', 'toucan', 'seagull', 'sparrow', 'pigeon', 'pelican', 'vulture',
            'mosquito', 'dragonfly', 'moth', 'butterfly'
        ];
        if (flyingKeywords.some(k => combined.includes(k))) return 'flying';

        // 5. Default: Passive (Farm animals, peaceful creatures)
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

        // Animations
        const animJson = JSON.stringify(this.generateAnimations(entityId, geoCopy), null, 2);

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
                    animations: {
                        walk: `animation.${entityId}.walk`,
                        look_at_target: `animation.${entityId}.idle`
                    },
                    scripts: {
                        animate: [
                            { look_at_target: 'query.is_moving ? 0.0 : (1.0 - math.min(1.0, query.modified_move_speed * 1.5))' },
                            { walk: 'query.modified_move_speed' }
                        ]
                    },
                    render_controllers: [
                        'controller.render.default'
                    ],
                    spawn_egg: {
                        base_color: '#4f46e5',
                        overlay_color: '#10b981'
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
                description: `Resource Pack for ${entity.name || entityId} converted from Java mod`,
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

        // Behavior parameters
        const walkSpeed = options.walkSpeed || (archetype === 'hostile' ? 0.28 : 0.25);
        const health = options.health || (archetype === 'hostile' ? 30 : (archetype === 'neutral' ? 25 : 20));
        const attackDamage = options.attackDamage || (archetype === 'hostile' ? 5 : 4);

        // Accurate collision box detection (prevents oversized boxes)
        const colWidth = (options.collisionWidth !== undefined && options.collisionWidth !== null) 
            ? options.collisionWidth 
            : (entity.geometry && entity.geometry.collision_width ? entity.geometry.collision_width : 0.8);
        const colHeight = (options.collisionHeight !== undefined && options.collisionHeight !== null) 
            ? options.collisionHeight 
            : (entity.geometry && entity.geometry.collision_height ? entity.geometry.collision_height : 1.0);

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

        if (archetype === 'hostile') {
            components['minecraft:type_family'] = {
                family: ['mob', entityId, 'monster']
            };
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
            components['minecraft:type_family'] = {
                family: ['mob', entityId, 'animal', 'neutral']
            };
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
            components['minecraft:type_family'] = {
                family: ['mob', entityId, 'animal', 'aquatic']
            };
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

        } else if (archetype === 'flying') {
            components['minecraft:type_family'] = {
                family: ['mob', entityId, 'animal', 'flying']
            };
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
            components['minecraft:type_family'] = {
                family: ['mob', entityId, 'animal', 'passive']
            };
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

        // Server Entity Definition
        const serverEntity = {
            format_version: '1.16.0',
            'minecraft:entity': {
                description: {
                    identifier: fullId,
                    is_spawnable: true,
                    is_summonable: true,
                    is_experimental: false
                },
                component_groups: {},
                components: components
            }
        };

        // BP Manifest
        const bpManifest = {
            format_version: 2,
            header: {
                name: `${entity.name || entityId} BP`,
                description: `Behavior Pack for ${entity.name || entityId} converted from Java mod`,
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

        return {
            'manifest.json': JSON.stringify(bpManifest, null, 2),
            [`entities/${entityId}.json`]: JSON.stringify(serverEntity, null, 2),
            ['texts/en_US.lang']: `entity.${fullId}.name=${entity.name || entityId}\n`
        };
    }

    /**
     * Generates a 64x64 PNG pack icon as binary array buffer.
     */
    static createDefaultPackIcon() {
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
        const iconData = this.createDefaultPackIcon();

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
     * Packs MULTIPLE entities into a single unified Resource Pack and Behavior Pack (.mcaddon).
     */
    static async generateMultiAddonPackage(entities, options = {}) {
        if (!entities || entities.length === 0) {
            throw new Error('No entities selected for addon package');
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
        const iconData = this.createDefaultPackIcon();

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

        for (const entity of entities) {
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

        // Unified RP Manifest
        const rpManifest = {
            format_version: 2,
            header: {
                name: `${packName} RP`,
                description: `Resource Pack for ${entities.length} entities converted to Bedrock`,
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
                description: `Behavior Pack for ${entities.length} entities converted to Bedrock`,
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
            count: entities.length,
            namespace,
            filenames: {
                mcaddon: `${namespace}_multi_addon.mcaddon`,
                rp: `${namespace}_RP.mcpack`,
                bp: `${namespace}_BP.mcpack`
            }
        };
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = BedrockGenerator;
}
