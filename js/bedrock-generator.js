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
     * Generates intelligent procedural animations (walk & idle) tailored to the model's bones.
     */
    static generateAnimations(entityId, geo) {
        const bones = geo.bones || [];
        const walkBones = {};
        const idleBones = {};

        // Categorize bones
        const legBones = [];
        const headBones = [];
        const tailBones = [];
        const wingBones = [];

        for (const b of bones) {
            const name = b.name.toLowerCase();
            if (/head|neck/i.test(name)) headBones.push(b.name);
            else if (/tail/i.test(name)) tailBones.push(b.name);
            else if (/wing/i.test(name)) wingBones.push(b.name);
            else if (/leg|foot|paw|limb|hoof|claw/i.test(name) || /leg\d+/i.test(name)) legBones.push(b.name);
        }

        // Setup walk cycle for legs
        if (legBones.length >= 4) {
            // Quadruped / multi-legged mob
            legBones.forEach((bName, idx) => {
                const isLeft = /left|^l_|l\d/i.test(bName) || idx % 2 === 0;
                const isFront = /front|fore/i.test(bName) || idx < 2;
                // Diagonal trot: left front + right back swing together
                const sign = (isFront === isLeft) ? '' : '-';
                walkBones[bName] = {
                    rotation: [`${sign}Math.cos(query.anim_time * 38.17) * 40.0`, 0, 0]
                };
            });
        } else if (legBones.length > 0) {
            // Biped or simple legs
            legBones.forEach((bName, idx) => {
                const isLeft = /left|^l_/i.test(bName) || idx % 2 === 0;
                const sign = isLeft ? '' : '-';
                walkBones[bName] = {
                    rotation: [`${sign}Math.cos(query.anim_time * 38.17) * 40.0`, 0, 0]
                };
            });
        }

        // Tail wag while walking
        tailBones.forEach(bName => {
            walkBones[bName] = {
                rotation: [0, `Math.cos(query.anim_time * 38.17) * 18.0`, 0]
            };
        });

        // Wings flap if flying/walking
        wingBones.forEach((bName, idx) => {
            const isLeft = /left|^l_/i.test(bName) || idx % 2 === 0;
            const sign = isLeft ? '' : '-';
            walkBones[bName] = {
                rotation: [0, 0, `${sign}Math.cos(query.anim_time * 45.0) * 35.0`]
            };
        });

        // Head tracking for idle
        headBones.forEach(bName => {
            idleBones[bName] = {
                rotation: ['query.target_x_rotation', 'query.target_y_rotation', 0]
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
     * Builds complete Resource Pack files.
     */
    static buildResourcePack(entity, options, rpUuid, rpModuleUuid) {
        const entityId = entity.id;
        const modId = entity.modid || 'custom';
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
                        idle: `animation.${entityId}.idle`
                    },
                    scripts: {
                        animate: [
                            'idle',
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
     * Builds complete Behavior Pack files.
     */
    static buildBehaviorPack(entity, options, bpUuid, bpModuleUuid, rpUuid) {
        const entityId = entity.id;
        const modId = entity.modid || 'custom';
        const fullId = `${modId}:${entityId}`;

        // Behavior parameters
        const walkSpeed = options.walkSpeed || 0.25;
        const health = options.health || 20;
        const colWidth = options.collisionWidth || (entity.geometry.collision_width || 0.6);
        const colHeight = options.collisionHeight || (entity.geometry.collision_height || 0.9);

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
                components: {
                    'minecraft:type_family': {
                        family: ['mob', entityId, 'animal']
                    },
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
                    'minecraft:navigation.walk': {
                        can_path_over_water: true,
                        avoid_water: true,
                        can_pass_doors: false,
                        can_open_doors: false
                    },
                    'minecraft:movement.basic': {},
                    'minecraft:jump.static': {},
                    'minecraft:can_climb': {},
                    'minecraft:behavior.float': {
                        priority: 0
                    },
                    'minecraft:behavior.panic': {
                        priority: 1,
                        speed_multiplier: 1.3
                    },
                    'minecraft:behavior.random_stroll': {
                        priority: 6,
                        speed_multiplier: 0.8
                    },
                    'minecraft:behavior.look_at_player': {
                        priority: 7,
                        look_distance: 6.0,
                        probability: 0.02
                    },
                    'minecraft:behavior.random_look_around': {
                        priority: 8
                    },
                    'minecraft:physics': {},
                    'minecraft:pushable': {
                        is_pushable: true,
                        is_pushable_by_piston: true
                    },
                    'minecraft:nameable': {}
                }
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
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = BedrockGenerator;
}
