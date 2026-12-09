/**
 * Minecraft Model Converter
 * Bidirectional conversion between Java Edition (1.17+ & Legacy), GeckoLib, and Bedrock Geometry.
 * Exact coordinate, rotation, and UV preservation conforming to Blockbench specifications.
 */

class ModelConverter {
    static radToDeg(rad) {
        return rad * (180 / Math.PI);
    }

    static degToRad(deg) {
        return deg * (Math.PI / 180);
    }

    static roundVal(val, decimals = 6) {
        const factor = Math.pow(10, decimals);
        return Math.round(val * factor) / factor;
    }

    static parseFloats(str) {
        if (!str) return [];
        // Clean out string literals and wrapper instantiations like new CubeDeformation(0.5F) or new Dilation(0.5F)
        const clean = str.replace(/"[^"]*"/g, '')
                         .replace(/new\s+(?:CubeDeformation|Dilation)\s*\((.*?)\)/g, '$1')
                         .replace(/(?:CubeDeformation|Dilation)\s*\.\s*(?:of|create)\s*\((.*?)\)/g, '$1')
                         .replace(/\(float\)/g, '')
                         .replace(/[fF](?![a-zA-Z])/g, '');
        const m = clean.match(/-?\d+\.?\d*(?:[eE][-+]?\d+)?/g) || [];
        return m.map(Number);
    }

    /**
     * Parses a Java 1.17+ or Legacy EntityModel source file.
     */
    static parseJava(code, fallbackName = 'model') {
        const geo = {
            identifier: 'geometry.' + fallbackName.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
            texture_width: 64,
            texture_height: 64,
            bones: []
        };

        if (!code) return geo;

        // De-obfuscate Mojang SRG / intermediary names if present
        code = code
            .replace(/m_171576_\s*\(\s*\)/g, 'getRoot()')
            .replace(/m_171599_\s*\(/g, 'addOrReplaceChild(')
            .replace(/m_171558_\s*\(\s*\)/g, 'create()')
            .replace(/m_171514_\s*\(/g, 'texOffs(')
            .replace(/m_171488_\s*\(/g, 'addBox(')
            .replace(/m_171480_\s*\(\s*\)/g, 'mirror()')
            .replace(/m_171555_\s*\(/g, 'mirror(')
            .replace(/m_171419_\s*\(/g, 'offset(')
            .replace(/m_171423_\s*\(/g, 'offsetAndRotation(')
            .replace(/m_171565_\s*\(/g, 'create(')
            .replace(/m_171324_\s*\(/g, 'getChild(');

        // Extract class name
        const classMatch = code.match(/public\s+class\s+([A-Za-z0-9_]+)/);
        if (classMatch) {
            let id = classMatch[1].replace(/Model$/, '').toLowerCase();
            if (!id) id = classMatch[1].toLowerCase();
            geo.identifier = 'geometry.' + id;
        }

        // Texture dimensions (Mojang LayerDefinition or Fabric TexturedModelData)
        const texMatch = code.match(/LayerDefinition\.create\s*\(\s*[\s\S]*?,\s*(\d+)\s*,\s*(\d+)\s*\)/) ||
                         code.match(/TexturedModelData\.of\s*\(\s*[\s\S]*?,\s*(\d+)\s*,\s*(\d+)\s*\)/) ||
                         code.match(/(?:textureWidth|texWidth)\s*=\s*(\d+)/i);
        if (texMatch) {
            geo.texture_width = parseInt(texMatch[1]);
            const heightMatch = code.match(/(?:textureHeight|texHeight)\s*=\s*(\d+)/i);
            geo.texture_height = parseInt(texMatch[2] || (heightMatch ? heightMatch[1] : texMatch[1]));
        }

        const bonesMap = {};
        // Match Java 1.17+ PartDefinition / Fabric ModelPartData definitions
        // Supports ModelTransform.NONE and PartPose.ZERO without parenthesis
        const partRegex = /(?:(?:PartDefinition|ModelPartData)\s+([A-Za-z0-9_]+)\s*=\s*)?([A-Za-z0-9_]+)\.(?:addOrReplaceChild|addChild)\s*\(\s*"([^"]+)"\s*,\s*([\s\S]*?),\s*(?:PartPose|ModelTransform)\.([A-Za-z0-9_]+)(?:\s*\(([\s\S]*?)\))?\s*\);/g;
        let m;
        let found117 = false;

        while ((m = partRegex.exec(code)) !== null) {
            found117 = true;
            const varName = m[1] || m[3];
            const parentVar = m[2];
            const boneName = m[3];
            const cubesBlock = m[4];
            const poseMethod = m[5];
            const poseParams = m[6] || '';

            const bone = {
                name: boneName,
                pivot: [0, 0, 0],
                rotation: [0, 0, 0],
                cubes: []
            };

            // Link parent bone if not root
            if (bonesMap[parentVar]) {
                bone.parent = bonesMap[parentVar].name;
            }

            const nums = this.parseFloats(poseParams);
            const jx = nums[0] || 0;
            const jy = nums[1] || 0;
            const jz = nums[2] || 0;

            if (!bone.parent) {
                // Java root is relative to (0, 24, 0)
                bone.pivot = [this.roundVal(jx), this.roundVal(24 - jy), this.roundVal(jz)];
            } else {
                const pb = bonesMap[parentVar];
                bone.pivot = [
                    this.roundVal(pb.pivot[0] + jx),
                    this.roundVal(pb.pivot[1] - jy),
                    this.roundVal(pb.pivot[2] + jz)
                ];
            }

            // Rotations (if offsetAndRotation or ModelTransform.of or rotation)
            if (nums.length >= 6) {
                bone.rotation = [
                    this.roundVal(this.radToDeg(nums[3])),
                    this.roundVal(this.radToDeg(nums[4])),
                    this.roundVal(this.radToDeg(nums[5]))
                ];
            } else if (poseMethod.toLowerCase().includes('rotation') && nums.length >= 3) {
                bone.rotation = [
                    this.roundVal(this.radToDeg(nums[0])),
                    this.roundVal(this.radToDeg(nums[1])),
                    this.roundVal(this.radToDeg(nums[2]))
                ];
            }

            // Parse cubes inside CubeListBuilder or ModelPartBuilder
            let currentU = 0, currentV = 0;
            let currentMirror = false;
            const methodCallRegex = /\.(texOffs|uv|mirror|mirrored|addBox|cuboid)\s*(?:\(([\s\S]*?)\))?/g;
            let mcm;
            while ((mcm = methodCallRegex.exec(cubesBlock)) !== null) {
                const method = mcm[1];
                const args = mcm[2] || '';
                if (method === 'texOffs' || method === 'uv') {
                    const uvNums = this.parseFloats(args);
                    if (uvNums.length >= 2) {
                        currentU = Math.round(uvNums[0]);
                        currentV = Math.round(uvNums[1]);
                    }
                } else if (method === 'mirror' || method === 'mirrored') {
                    const cleanArgs = args.trim().toLowerCase();
                    currentMirror = cleanArgs === '' || cleanArgs === 'true';
                } else if (method === 'addBox' || method === 'cuboid') {
                    const cnums = this.parseFloats(args);
                    if (cnums.length >= 6) {
                        const [cx, cy, cz, dx, dy, dz] = cnums;
                        const inflate = cnums[6] || 0;
                        const origin = [
                            this.roundVal(bone.pivot[0] + cx),
                            this.roundVal(bone.pivot[1] - cy - dy),
                            this.roundVal(bone.pivot[2] + cz)
                        ];
                        const cube = {
                            origin,
                            size: [this.roundVal(dx), this.roundVal(dy), this.roundVal(dz)],
                            uv: [currentU, currentV]
                        };
                        if (inflate !== 0) cube.inflate = this.roundVal(inflate);
                        if (currentMirror) cube.mirror = true;
                        bone.cubes.push(cube);
                    }
                }
            }

            bonesMap[varName] = bone;
            bonesMap[boneName] = bone;
            geo.bones.push(bone);
        }

        if (!found117) {
            this.parseLegacyJava(code, geo);
        }

        this.calculateBounds(geo);
        return geo;
    }

    /**
     * Parses legacy Minecraft 1.12-1.16 ModelRenderer Java code.
     */
    static parseLegacyJava(code, geo) {
        const rendererRegex = /([A-Za-z0-9_]+)\s*=\s*new\s+(?:ModelRenderer|RendererModel)\s*\(\s*this\s*,\s*(\d+)\s*,\s*(\d+)\s*\);/g;
        let rm;
        const boneMap = {};

        while ((rm = rendererRegex.exec(code)) !== null) {
            const name = rm[1];
            const bone = {
                name: name,
                pivot: [0, 24, 0],
                rotation: [0, 0, 0],
                cubes: []
            };
            bone._uv = [parseInt(rm[2]), parseInt(rm[3])];
            boneMap[name] = bone;
            geo.bones.push(bone);
        }

        // Positions
        const posRegex = /([A-Za-z0-9_]+)\.set(?:RotationPoint|Pos)\s*\(\s*(-?\d+\.?\d*)\s*F?\s*,\s*(-?\d+\.?\d*)\s*F?\s*,\s*(-?\d+\.?\d*)\s*F?\s*\);/g;
        let pm;
        while ((pm = posRegex.exec(code)) !== null) {
            const b = boneMap[pm[1]];
            if (b) {
                const jx = parseFloat(pm[2]), jy = parseFloat(pm[3]), jz = parseFloat(pm[4]);
                b.pivot = [this.roundVal(jx), this.roundVal(24 - jy), this.roundVal(jz)];
            }
        }

        // Rotations
        const rotRegex = /(?:setRotation\s*\(\s*([A-Za-z0-9_]+)|([A-Za-z0-9_]+)\.rotateAngle[XYZ])/g;
        // Simple angle setter
        const rotAngleRegex = /([A-Za-z0-9_]+)\.rotateAngle([XYZ])\s*=\s*(-?\d+\.?\d*)\s*F?;/g;
        let am;
        while ((am = rotAngleRegex.exec(code)) !== null) {
            const b = boneMap[am[1]];
            if (b) {
                const axis = am[2];
                const angleDeg = this.roundVal(this.radToDeg(parseFloat(am[3])));
                if (axis === 'X') b.rotation[0] = angleDeg;
                if (axis === 'Y') b.rotation[1] = angleDeg;
                if (axis === 'Z') b.rotation[2] = angleDeg;
            }
        }

        // Boxes
        const boxRegex = /([A-Za-z0-9_]+)\.addBox\s*\(\s*(.*?)\s*\);/g;
        let bm;
        while ((bm = boxRegex.exec(code)) !== null) {
            const b = boneMap[bm[1]];
            if (b) {
                const nums = this.parseFloats(bm[2]);
                if (nums.length >= 6) {
                    const [cx, cy, cz, dx, dy, dz] = nums;
                    const inflate = nums[6] || 0;
                    const origin = [
                        this.roundVal(b.pivot[0] + cx),
                        this.roundVal(b.pivot[1] - cy - dy),
                        this.roundVal(b.pivot[2] + cz)
                    ];
                    const cube = {
                        origin,
                        size: [this.roundVal(dx), this.roundVal(dy), this.roundVal(dz)],
                        uv: b._uv || [0, 0]
                    };
                    if (inflate !== 0) cube.inflate = this.roundVal(inflate);
                    b.cubes.push(cube);
                }
            }
        }
    }

    /**
     * Parses GeckoLib or standard Bedrock JSON geometry.
     */
    static parseBedrockOrGecko(jsonInput) {
        const data = typeof jsonInput === 'string' ? JSON.parse(jsonInput) : jsonInput;
        const gList = data['minecraft:geometry'] || data.geometries || (Array.isArray(data) ? data : [data]);
        const g = Array.isArray(gList) ? gList[0] : gList;

        const desc = g.description || {};
        const geo = {
            identifier: desc.identifier || 'geometry.model',
            texture_width: desc.texture_width || 64,
            texture_height: desc.texture_height || 64,
            bones: []
        };

        const bones = g.bones || [];
        for (const b of bones) {
            const bone = {
                name: b.name || 'bone',
                pivot: b.pivot ? b.pivot.map(n => ModelConverter.roundVal(n)) : [0, 0, 0],
                rotation: b.rotation ? b.rotation.map(n => ModelConverter.roundVal(n)) : [0, 0, 0],
                cubes: []
            };
            if (b.parent) bone.parent = b.parent;

            if (b.cubes) {
                for (const c of b.cubes) {
                    const cube = {
                        origin: (c.origin || [0, 0, 0]).map(n => ModelConverter.roundVal(n)),
                        size: (c.size || [0, 0, 0]).map(n => ModelConverter.roundVal(n)),
                        uv: Array.isArray(c.uv) ? c.uv.map(n => ModelConverter.roundVal(n)) : [0, 0]
                    };
                    if (c.inflate) cube.inflate = ModelConverter.roundVal(c.inflate);
                    if (c.mirror) cube.mirror = true;
                    bone.cubes.push(cube);
                }
            }
            geo.bones.push(bone);
        }

        this.calculateBounds(geo);
        return geo;
    }

    /**
     * Calculates visible bounds and estimated mob dimensions from cubes.
     */
    static calculateBounds(geo) {
        if (!geo) return;
        let minX = Infinity, maxX = -Infinity;
        let minY = Infinity, maxY = -Infinity;
        let minZ = Infinity, maxZ = -Infinity;
        let hasCubes = false;

        for (const b of geo.bones || []) {
            for (const c of b.cubes || []) {
                hasCubes = true;
                minX = Math.min(minX, c.origin[0]);
                maxX = Math.max(maxX, c.origin[0] + c.size[0]);
                minY = Math.min(minY, c.origin[1]);
                maxY = Math.max(maxY, c.origin[1] + c.size[1]);
                minZ = Math.min(minZ, c.origin[2]);
                maxZ = Math.max(maxZ, c.origin[2] + c.size[2]);
            }
        }

        if (!hasCubes) {
            geo.visible_bounds_width = 2;
            geo.visible_bounds_height = 2;
            geo.visible_bounds_offset = [0, 1, 0];
            geo.collision_width = 0.6;
            geo.collision_height = 1.0;
            return;
        }

        const radius = Math.max(Math.abs(minX), Math.abs(maxX), Math.abs(minZ), Math.abs(maxZ));
        geo.visible_bounds_width = Math.max(1, Math.ceil((radius * 2) / 16));
        const yMin = minY / 16;
        const yMax = maxY / 16;
        geo.visible_bounds_height = Math.max(1, Math.ceil(yMax - yMin));
        geo.visible_bounds_offset = [0, this.roundVal((yMax + yMin) / 2), 0];

        // Estimated collision box for Bedrock behavior pack (in blocks, 16 units = 1 block)
        // Note: Minecraft collision box width is transverse body width (X axis), NOT animal length (Z axis).
        // Check for torso/body bone width to avoid oversized collision boxes from wings, horns, antlers, or spread legs.
        let bodyMinX = Infinity, bodyMaxX = -Infinity;
        let hasBodyCubes = false;

        for (const b of geo.bones || []) {
            if (/body|torso|chest|trunk|main|core/i.test(b.name)) {
                for (const c of b.cubes || []) {
                    hasBodyCubes = true;
                    bodyMinX = Math.min(bodyMinX, c.origin[0]);
                    bodyMaxX = Math.max(bodyMaxX, c.origin[0] + c.size[0]);
                }
            }
        }

        let spanX = Math.max(0.1, (maxX - minX) / 16);
        let spanY = Math.max(0.1, (maxY - minY) / 16);

        if (hasBodyCubes && (bodyMaxX - bodyMinX) > 0) {
            const bodySpanX = (bodyMaxX - bodyMinX) / 16;
            // Torso width + slight leg clearance (typically 1.15x torso width)
            spanX = Math.min(spanX, bodySpanX * 1.15);
        }

        // Apply intelligent Minecraft entity scale constraints based on mob type/name
        const idLower = (geo.identifier || '').toLowerCase();
        let maxWidth = 0.9; // Standard animal default (sheep, cow, pig, goat, wolf)
        let maxHeight = 1.4;

        if (/chicken|bird|parrot|bat|rabbit|bunny|frog|toad|tadpole|rat|mouse|fish|bee|silverfish|endermite/i.test(idLower)) {
            maxWidth = 0.5;
            maxHeight = 0.7;
        } else if (/zombie|skeleton|human|player|villager|illager|knight|guard|witch|enderman/i.test(idLower)) {
            maxWidth = 0.6;
            maxHeight = 2.0;
        } else if (/bear|horse|donkey|mule|ravager|golem|elephant|rhino|hippo|dinosaur|t-rex|boss|dragon/i.test(idLower)) {
            maxWidth = 1.4;
            maxHeight = 2.4;
        } else if (/spider|crab|turtle/i.test(idLower)) {
            maxWidth = 1.3;
            maxHeight = 0.9;
        }

        const widthInBlocks = Math.max(0.3, Math.min(maxWidth, this.roundVal(spanX, 1)));
        const heightInBlocks = Math.max(0.4, Math.min(maxHeight, this.roundVal(spanY * 0.95, 1)));
        geo.collision_width = widthInBlocks;
        geo.collision_height = heightInBlocks;
    }

    /**
     * Exports internal geometry object to standard Minecraft Bedrock geometry JSON (1.12.0 format).
     */
    static exportBedrock(geo) {
        if (!geo) return '{}';
        this.calculateBounds(geo);
        const model = {
            format_version: '1.12.0',
            'minecraft:geometry': [
                {
                    description: {
                        identifier: geo.identifier || 'geometry.model',
                        texture_width: geo.texture_width || 64,
                        texture_height: geo.texture_height || 64,
                        visible_bounds_width: geo.visible_bounds_width || 2,
                        visible_bounds_height: geo.visible_bounds_height || 2,
                        visible_bounds_offset: geo.visible_bounds_offset || [0, 1, 0]
                    },
                    bones: (geo.bones || []).map(b => {
                        const bo = {
                            name: b.name,
                            pivot: (Array.isArray(b.pivot) ? b.pivot : [0, 0, 0]).map(n => ModelConverter.roundVal(n))
                        };
                        if (b.parent) bo.parent = b.parent;
                        if (b.binding) bo.binding = b.binding;
                        if (b.rotation && (b.rotation[0] || b.rotation[1] || b.rotation[2])) {
                            bo.rotation = (Array.isArray(b.rotation) ? b.rotation : [0, 0, 0]).map(n => ModelConverter.roundVal(n));
                        }
                        if (b.cubes && b.cubes.length) {
                            bo.cubes = b.cubes.map(c => {
                                const cube = {
                                    origin: (Array.isArray(c.origin) ? c.origin : [0, 0, 0]).map(n => ModelConverter.roundVal(n)),
                                    size: (Array.isArray(c.size) ? c.size : [1, 1, 1]).map(n => ModelConverter.roundVal(n))
                                };
                                if (Array.isArray(c.uv)) {
                                    cube.uv = c.uv.map(n => ModelConverter.roundVal(n));
                                } else if (c.uv && typeof c.uv === 'object') {
                                    cube.uv = c.uv;
                                } else {
                                    cube.uv = [0, 0];
                                }
                                if (c.inflate) cube.inflate = ModelConverter.roundVal(c.inflate);
                                if (c.mirror) cube.mirror = true;
                                if (c.material_instance) cube.material_instance = c.material_instance;
                                return cube;
                            });
                        }
                        return bo;
                    })
                }
            ]
        };
        return JSON.stringify(model, null, 2);
    }

    /**
     * Compatibility alias for exportJava117.
     */
    static exportJava(geo, classNameFallback = 'CustomModel') {
        return this.exportJava117(geo, classNameFallback);
    }

    /**
     * Exports internal geometry object back to Java 1.17+ EntityModel class.
     */
    static exportJava117(geo, classNameFallback = 'CustomModel') {
        let className = (geo.identifier || classNameFallback).replace(/^geometry\./, '');
        className = className.charAt(0).toUpperCase() + className.slice(1);
        const boneMap = {};
        for (const b of geo.bones || []) boneMap[b.name] = b;

        let code = `// Exported for Minecraft 1.17+ Mojang Mappings\n`;
        code += `package net.minecraft.client.model;\n\n`;
        code += `import com.mojang.blaze3d.vertex.PoseStack;\n`;
        code += `import com.mojang.blaze3d.vertex.VertexConsumer;\n`;
        code += `import net.minecraft.client.model.geom.ModelLayerLocation;\n`;
        code += `import net.minecraft.client.model.geom.ModelPart;\n`;
        code += `import net.minecraft.client.model.geom.PartPose;\n`;
        code += `import net.minecraft.client.model.geom.builders.*;\n`;
        code += `import net.minecraft.resources.ResourceLocation;\n`;
        code += `import net.minecraft.world.entity.Entity;\n\n`;

        code += `public class ${className}Model<T extends Entity> extends EntityModel<T> {\n`;
        code += `\tpublic static final ModelLayerLocation LAYER_LOCATION = new ModelLayerLocation(ResourceLocation.fromNamespaceAndPath("modid", "${className.toLowerCase()}"), "main");\n\n`;

        for (const b of geo.bones || []) {
            code += `\tprivate final ModelPart ${b.name};\n`;
        }

        code += `\n\tpublic ${className}Model(ModelPart root) {\n`;
        for (const b of geo.bones || []) {
            if (!b.parent) {
                code += `\t\tthis.${b.name} = root.getChild("${b.name}");\n`;
            } else {
                code += `\t\tthis.${b.name} = this.${b.parent}.getChild("${b.name}");\n`;
            }
        }
        code += `\t}\n\n`;

        code += `\tpublic static LayerDefinition createBodyLayer() {\n`;
        code += `\t\tMeshDefinition meshdefinition = new MeshDefinition();\n`;
        code += `\t\tPartDefinition partdefinition = meshdefinition.getRoot();\n\n`;

        for (const b of geo.bones || []) {
            const parentVar = b.parent || 'partdefinition';
            let jx, jy, jz;
            if (!b.parent) {
                jx = b.pivot[0];
                jy = 24 - b.pivot[1];
                jz = b.pivot[2];
            } else {
                const p = boneMap[b.parent] || { pivot: [0, 24, 0] };
                jx = b.pivot[0] - p.pivot[0];
                jy = -(b.pivot[1] - p.pivot[1]);
                jz = b.pivot[2] - p.pivot[2];
            }

            code += `\t\tPartDefinition ${b.name} = ${parentVar}.addOrReplaceChild("${b.name}", CubeListBuilder.create()`;

            for (const c of b.cubes || []) {
                const cx = this.roundVal(c.origin[0] - b.pivot[0]);
                const cy = this.roundVal(b.pivot[1] - c.origin[1] - c.size[1]);
                const cz = this.roundVal(c.origin[2] - b.pivot[2]);
                const uvArr = Array.isArray(c.uv) ? c.uv : [0, 0];
                code += `\n\t\t\t.texOffs(${uvArr[0]}, ${uvArr[1]})`;
                if (c.mirror) code += `.mirror()`;
                code += `.addBox(${cx}F, ${cy}F, ${cz}F, ${c.size[0]}F, ${c.size[1]}F, ${c.size[2]}F, new CubeDeformation(${c.inflate || 0}F))`;
                if (c.mirror) code += `.mirror(false)`;
            }

            const hasRot = b.rotation && (b.rotation[0] || b.rotation[1] || b.rotation[2]);
            if (hasRot) {
                const rx = this.roundVal(this.degToRad(b.rotation[0]));
                const ry = this.roundVal(this.degToRad(b.rotation[1]));
                const rz = this.roundVal(this.degToRad(b.rotation[2]));
                code += `,\n\t\t\tPartPose.offsetAndRotation(${jx}F, ${jy}F, ${jz}F, ${rx}F, ${ry}F, ${rz}F));\n\n`;
            } else {
                code += `,\n\t\t\tPartPose.offset(${jx}F, ${jy}F, ${jz}F));\n\n`;
            }
        }

        code += `\t\treturn LayerDefinition.create(meshdefinition, ${geo.texture_width || 64}, ${geo.texture_height || 64});\n\t}\n\n`;
        code += `\t@Override\n\tpublic void setupAnim(T entity, float limbSwing, float limbSwingAmount, float ageInTicks, float netHeadYaw, float headPitch) {}\n\n`;
        code += `\t@Override\n\tpublic void renderToBuffer(PoseStack poseStack, VertexConsumer vertexConsumer, int packedLight, int packedOverlay, int color) {\n`;
        for (const b of geo.bones || []) {
            if (!b.parent) code += `\t\t${b.name}.render(poseStack, vertexConsumer, packedLight, packedOverlay, color);\n`;
        }
        code += `\t}\n}\n`;

        return code;
    }

    /**
     * Parses Tabula (.tbl / model.json) model format into Bedrock 1.12.0 geometry.
     * Supports multi-level parented cubes, rotations, pivots, offsets, and texture dimensions.
     */
    static parseTabula(jsonOrObj, fallbackName = 'model') {
        try {
            const data = typeof jsonOrObj === 'string' ? JSON.parse(jsonOrObj) : jsonOrObj;
            if (!data || (!data.cubes && !data.cubeGroups)) return null;

            const cleanId = (fallbackName || data.modelName || 'model').toLowerCase().replace(/[^a-z0-9_]/g, '_');
            const texWidth = data.textureWidth || 256;
            const texHeight = data.textureHeight || 128;

            const geo = {
                identifier: `geometry.${cleanId}`,
                texture_width: texWidth,
                texture_height: texHeight,
                visible_bounds_width: 5,
                visible_bounds_height: 4,
                visible_bounds_offset: [0, 2, 0],
                bones: []
            };

            const usedNames = {};
            const makeUniqueName = (raw) => {
                let name = (raw || 'bone').toLowerCase().replace(/[^a-z0-9_]/g, '_');
                if (!usedNames[name]) {
                    usedNames[name] = 1;
                    return name;
                }
                const unique = `${name}_${usedNames[name]++}`;
                return unique;
            };

            const processCubeNode = (node, parentName, parentPivot) => {
                if (!node || node.hidden) return;
                const boneName = makeUniqueName(node.name);

                const localPos = Array.isArray(node.position) ? node.position : [0, 0, 0];
                const lx = localPos[0] || 0;
                const ly = localPos[1] || 0;
                const lz = localPos[2] || 0;

                let globalPivot;
                if (!parentPivot) {
                    globalPivot = [-lx, 24 - ly, lz];
                } else {
                    globalPivot = [
                        parentPivot[0] - lx,
                        parentPivot[1] - ly,
                        parentPivot[2] + lz
                    ];
                }

                const rot = Array.isArray(node.rotation) ? node.rotation : [0, 0, 0];
                const boneRot = [
                    this.roundVal(rot[0] || 0),
                    this.roundVal(-(rot[1] || 0)),
                    this.roundVal(-(rot[2] || 0))
                ];

                const dims = Array.isArray(node.dimensions) ? node.dimensions : [1, 1, 1];
                const offs = Array.isArray(node.offset) ? node.offset : [0, 0, 0];
                const dx = dims[0] || 1;
                const dy = dims[1] || 1;
                const dz = dims[2] || 1;
                const ox = offs[0] || 0;
                const oy = offs[1] || 0;
                const oz = offs[2] || 0;

                const origin = [
                    this.roundVal(globalPivot[0] + ox),
                    this.roundVal(globalPivot[1] - oy - dy),
                    this.roundVal(globalPivot[2] + oz)
                ];

                const uv = Array.isArray(node.txOffset) ? node.txOffset : [0, 0];
                const cube = {
                    origin,
                    size: [this.roundVal(dx), this.roundVal(dy), this.roundVal(dz)],
                    uv: [uv[0] || 0, uv[1] || 0]
                };
                if (node.txMirror) cube.mirror = true;
                if (node.mcScale) cube.inflate = this.roundVal(node.mcScale);

                const bone = {
                    name: boneName,
                    pivot: [this.roundVal(globalPivot[0]), this.roundVal(globalPivot[1]), this.roundVal(globalPivot[2])],
                    rotation: boneRot,
                    cubes: [cube]
                };
                if (parentName) bone.parent = parentName;

                geo.bones.push(bone);

                if (Array.isArray(node.children)) {
                    for (const child of node.children) {
                        processCubeNode(child, boneName, globalPivot);
                    }
                }
            };

            const rootCubes = Array.isArray(data.cubes) ? data.cubes : [];
            for (const rootNode of rootCubes) {
                processCubeNode(rootNode, null, null);
            }

            if (geo.bones.length === 0) return null;
            return geo;
        } catch (e) {
            console.warn('Failed to parse Tabula model:', e);
            return null;
        }
    }

    /**
     * Parses a compiled Java JVM .class file directly in memory.
     * Extracts 1.17+ createBodyLayer() geometry with exact bones, pivots, rotations, UVs, and cubes.
     */
    static parseJavaClass(classBytes, fallbackName = 'model') {
        const u8 = classBytes instanceof Uint8Array ? classBytes : new Uint8Array(classBytes);
        if (u8.byteLength < 10) return null;

        const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        if (view.getUint32(0) !== 0xCAFEBABE) {
            return null;
        }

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
            } else if (tag === 5 || tag === 6) { // Long / Double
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

        const accessFlags = view.getUint16(offset); offset += 2;
        const thisClassIdx = view.getUint16(offset); offset += 2;
        const superClassIdx = view.getUint16(offset); offset += 2;

        const resolveClassName = idx => {
            if (idx > 0 && idx < cpCount && cp[idx]) {
                const sIdx = cp[idx];
                return cp[sIdx] || '';
            }
            return '';
        };

        const thisClassName = resolveClassName(thisClassIdx);
        let id = fallbackName.replace(/\.class$/i, '');
        if (thisClassName) {
            const parts = thisClassName.split('/');
            const cName = parts[parts.length - 1];
            id = cName.replace(/^Model(New)?/i, '').replace(/Model$/i, '').toLowerCase() || cName.toLowerCase();
        }

        const interfacesCount = view.getUint16(offset); offset += 2;
        offset += interfacesCount * 2;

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

        let hasModelIndicators = false;
        for (let i = 1; i < cpCount; i++) {
            if (cpTags[i] === 1 && typeof cp[i] === 'string') {
                const s = cp[i];
                if (s.includes('ModelPart') || s.includes('ModelRenderer') || s.includes('AdvancedModelBox') ||
                    s.includes('BasicModelPart') || s.includes('RendererModel') || s.includes('CubeListBuilder') ||
                    s.includes('MeshDefinition') || s.includes('createBodyLayer') || s.includes('getTexturedModelData') ||
                    s.includes('method_32034') || s.includes('LayerDefinition') || s.includes('TexturedModelData')) {
                    hasModelIndicators = true;
                    break;
                }
            }
        }
        if (!hasModelIndicators) {
            return null;
        }

        const methodsCount = view.getUint16(offset); offset += 2;
        let bodyLayerCode = null;
        let initCode = null;
        let longestInitLen = 0;

        for (let m = 0; m < methodsCount; m++) {
            const mAccess = view.getUint16(offset); offset += 2;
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
                    const maxStack = view.getUint16(offset); offset += 2;
                    const maxLocals = view.getUint16(offset); offset += 2;
                    const codeLen = view.getUint32(offset); offset += 4;
                    const code = new Uint8Array(u8.buffer, u8.byteOffset + offset, codeLen);
                    offset += codeLen;
                    const exCount = view.getUint16(offset); offset += 2;
                    offset += exCount * 8;
                    skipAttributes();

                    if (mName === 'createBodyLayer' || mName === 'getTexturedModelData' ||
                        mName === 'method_32034' ||
                        mDesc.includes('LayerDefinition') || mDesc.includes('TexturedModelData') ||
                        mDesc.includes('class_5607') || mDesc.includes('ModelData')) {
                        bodyLayerCode = code;
                    } else if (mName === '<init>' && codeLen > longestInitLen) {
                        longestInitLen = codeLen;
                        initCode = code;
                    }
                } else {
                    offset += aLen;
                }
            }
        }

        if (bodyLayerCode) {
            return this.simulateCreateBodyLayerBytecode(bodyLayerCode, cp, cpTags, cpCount, resolveClassName, id);
        }

        if (initCode) {
            return this.simulateConstructorBytecode(initCode, cp, cpTags, cpCount, resolveClassName, id);
        }

        return null;
    }

    static simulateCreateBodyLayerBytecode(code, cp, cpTags, cpCount, resolveClassName, id) {
        const geo = {
            identifier: 'geometry.' + id.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
            texture_width: 64,
            texture_height: 64,
            bones: []
        };

        const stack = [];
        const locals = {};

        const resolveConst = idx => {
            const val = cp[idx];
            if (typeof val === 'number' && cpTags[idx] === 8) {
                return cp[val] || '';
            }
            return val;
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

        const toFloat = obj => {
            if (obj == null) return 0;
            if (typeof obj === 'number') return obj;
            if (typeof obj === 'boolean') return obj ? 1 : 0;
            return 0;
        };

        const toInt = obj => {
            if (obj == null) return 0;
            if (typeof obj === 'number') return Math.round(obj);
            if (typeof obj === 'boolean') return obj ? 1 : 0;
            return 0;
        };

        let pc = 0;
        let maxSteps = 50000;
        while (pc < code.length && --maxSteps > 0) {
            const op = code[pc++];
            switch (op) {
                case 0x00: break; // nop
                case 0x01: stack.push(null); break; // aconst_null
                case 0x02: stack.push(-1); break;
                case 0x03: stack.push(0); break;
                case 0x04: stack.push(1); break;
                case 0x05: stack.push(2); break;
                case 0x06: stack.push(3); break;
                case 0x07: stack.push(4); break;
                case 0x08: stack.push(5); break;
                case 0x09: stack.push(0); break;
                case 0x0a: stack.push(1); break;
                case 0x0b: stack.push(0.0); break;
                case 0x0c: stack.push(1.0); break;
                case 0x0d: stack.push(2.0); break;
                case 0x10: { // bipush
                    let v = code[pc++];
                    if (v >= 128) v -= 256;
                    stack.push(v);
                    break;
                }
                case 0x11: { // sipush
                    let v = (code[pc++] << 8) | code[pc++];
                    if (v >= 32768) v -= 65536;
                    stack.push(v);
                    break;
                }
                case 0x12: { // ldc
                    const idx = code[pc++];
                    stack.push(resolveConst(idx));
                    break;
                }
                case 0x13: // ldc_w
                case 0x14: { // ldc2_w
                    const idx = (code[pc++] << 8) | code[pc++];
                    stack.push(resolveConst(idx));
                    break;
                }
                case 0x15: // iload
                case 0x17: // fload
                case 0x19: { // aload
                    const idx = code[pc++];
                    stack.push(locals[idx] !== undefined ? locals[idx] : null);
                    break;
                }
                case 0x1a: stack.push(locals[0]); break;
                case 0x1b: stack.push(locals[1]); break;
                case 0x1c: stack.push(locals[2]); break;
                case 0x1d: stack.push(locals[3]); break;
                case 0x22: stack.push(locals[0]); break;
                case 0x23: stack.push(locals[1]); break;
                case 0x24: stack.push(locals[2]); break;
                case 0x25: stack.push(locals[3]); break;
                case 0x2a: stack.push(locals[0]); break;
                case 0x2b: stack.push(locals[1]); break;
                case 0x2c: stack.push(locals[2]); break;
                case 0x2d: stack.push(locals[3]); break;
                case 0x36: // istore
                case 0x38: // fstore
                case 0x3a: { // astore
                    const idx = code[pc++];
                    locals[idx] = stack.pop();
                    break;
                }
                case 0x3b: locals[0] = stack.pop(); break;
                case 0x3c: locals[1] = stack.pop(); break;
                case 0x3d: locals[2] = stack.pop(); break;
                case 0x3e: locals[3] = stack.pop(); break;
                case 0x43: locals[0] = stack.pop(); break;
                case 0x44: locals[1] = stack.pop(); break;
                case 0x45: locals[2] = stack.pop(); break;
                case 0x46: locals[3] = stack.pop(); break;
                case 0x4b: locals[0] = stack.pop(); break;
                case 0x4c: locals[1] = stack.pop(); break;
                case 0x4d: locals[2] = stack.pop(); break;
                case 0x4e: locals[3] = stack.pop(); break;
                case 0x57: if (stack.length > 0) stack.pop(); break; // pop
                case 0x59: stack.push(stack[stack.length - 1]); break; // dup
                case 0x76: stack.push(-toFloat(stack.pop())); break; // fneg
                case 0x86: // i2f
                case 0x87: // i2d
                case 0x8b: // f2i
                case 0x8d: // f2d
                case 0x8e: // d2i
                case 0x84: { // iinc
                    const idx = code[pc++];
                    let inc = code[pc++];
                    if (inc >= 128) inc -= 256;
                    locals[idx] = toInt(locals[idx]) + inc;
                    break;
                }
                case 0xa7: { // goto
                    let toff = (code[pc++] << 8) | code[pc++];
                    if (toff >= 32768) toff -= 65536;
                    if (toff > 3) {
                        const target = pc + toff - 3;
                        if (target < code.length) pc = target;
                        else pc = code.length;
                    }
                    break;
                }
                case 0x99: case 0x9a: case 0x9b: case 0x9c: case 0x9d: case 0x9e:
                case 0x9f: case 0xa0: case 0xa1: case 0xa2: case 0xa3: case 0xa4:
                case 0xa5: case 0xa6: case 0xc6: case 0xc7: {
                    pc += 2;
                    if (op >= 0x9f && op <= 0xa6) {
                        if (stack.length > 0) stack.pop();
                        if (stack.length > 0) stack.pop();
                    } else {
                        if (stack.length > 0) stack.pop();
                    }
                    break;
                }
                case 0xb2: { // getstatic (e.g. ModelTransform.NONE or PartPose.ZERO)
                    const fIdx = (code[pc++] << 8) | code[pc++];
                    const arr = cp[fIdx];
                    let fName = '';
                    let cName = '';
                    if (arr && Array.isArray(arr)) {
                        cName = resolveClassName(arr[0]);
                        const nat = cp[arr[1]];
                        fName = nat ? (cp[nat[0]] || '') : '';
                    }
                    if (fName === 'NONE' || fName === 'ZERO' || fName === 'field_27734' || fName === 'f_171404_' || cName.includes('PartPose')) {
                        stack.push({ pivot: [0, 0, 0], rotation: [0, 0, 0] });
                    } else {
                        stack.push({ type: 'STATIC_FIELD', class: cName, field: fName });
                    }
                    break;
                }
                case 0xb3: { // putstatic
                    pc += 2;
                    if (stack.length > 0) stack.pop();
                    break;
                }
                case 0xb4: { // getfield
                    pc += 2;
                    if (stack.length > 0) {
                        stack.pop();
                        stack.push(null);
                    }
                    break;
                }
                case 0xb5: { // putfield
                    pc += 2;
                    if (stack.length > 0) stack.pop();
                    if (stack.length > 0) stack.pop();
                    break;
                }
                case 0xbb: { // new
                    const cidx = (code[pc++] << 8) | code[pc++];
                    const cName = resolveClassName(cidx);
                    if (cName.includes('CubeDeformation') || cName.includes('Dilation') || cName.includes('class_5605')) {
                        stack.push({ type: 'CubeDeformation', inflate: 0 });
                    } else if (cName.includes('MeshDefinition') || cName.includes('ModelData') || cName.includes('class_5609')) {
                        stack.push({ type: 'MeshDefinition' });
                    } else {
                        stack.push({ type: 'NEW', class: cName });
                    }
                    break;
                }
                case 0xb6: // invokevirtual
                case 0xb7: // invokespecial
                case 0xb8: // invokestatic
                case 0xb9: { // invokeinterface
                    const isInterface = (op === 0xb9);
                    const mIdx = (code[pc++] << 8) | code[pc++];
                    if (isInterface) {
                        pc += 2; // skip count and 0
                    }
                    const m = resolveMethod(mIdx);
                    const name = m.name;

                    if (name === 'm_171576_' || name === 'getRoot' || name === 'method_32094') {
                        stack.pop(); // MeshDefinition / ModelData
                        stack.push({ name: 'root', worldPivot: [0, 24, 0] });
                    } else if (name === 'm_171558_' || name === 'create' || name === 'method_32082') {
                        stack.push({ uv: [0, 0], mirror: false, cubes: [] });
                    } else if (name === 'm_171514_' || name === 'texOffs' || name === 'uv' || name === 'method_32085') {
                        const v = toInt(stack.pop());
                        const u = toInt(stack.pop());
                        const builder = stack.pop();
                        if (builder && typeof builder === 'object') {
                            builder.uv = [u, v];
                            stack.push(builder);
                        } else {
                            stack.push(builder);
                        }
                    } else if (name === 'm_171480_' || ((name === 'mirror' || name === 'mirrored' || name === 'method_32086') && !m.desc.includes('Z'))) {
                        const builder = stack.pop();
                        if (builder && typeof builder === 'object') {
                            builder.mirror = true;
                            stack.push(builder);
                        } else {
                            stack.push(builder);
                        }
                    } else if (name === 'm_171555_' || ((name === 'mirror' || name === 'mirrored' || name === 'method_32086') && m.desc.includes('Z'))) {
                        const val = toInt(stack.pop());
                        const builder = stack.pop();
                        if (builder && typeof builder === 'object') {
                            builder.mirror = val !== 0;
                            stack.push(builder);
                        } else {
                            stack.push(builder);
                        }
                    } else if (name === '<init>' && (m.className.includes('CubeDeformation') || m.className.includes('Dilation') || m.className.includes('class_5605'))) {
                        const inflate = toFloat(stack.pop());
                        const def = stack.pop();
                        if (def && typeof def === 'object') {
                            def.inflate = inflate;
                        }
                    } else if (name === '<init>' && (m.className.includes('MeshDefinition') || m.className.includes('ModelData') || m.className.includes('class_5609'))) {
                        stack.pop(); // pop uninitialized MeshDefinition/ModelData
                        stack.push({ type: 'MeshDefinition' });
                    } else if (name === 'm_171488_' || name === 'm_171481_' || name.startsWith('m_17148') || name.startsWith('m_171512') || name.startsWith('m_171504') || name === 'addBox' || name === 'cuboid' || name === 'method_32088' || name === 'method_32089') {
                        if (m.desc.includes('FF)L')) {
                            stack.pop(); // vScale
                            stack.pop(); // uScale
                        }
                        let inflate = 0;
                        let mirrorOverride = null;

                        if (m.desc.includes('CubeDeformation') || m.desc.includes('Dilation') || m.desc.includes('class_5605')) {
                            const defObj = stack.pop();
                            inflate = defObj && typeof defObj.inflate === 'number' ? defObj.inflate : toFloat(defObj);
                        } else if (m.desc.includes('Z)L')) {
                            mirrorOverride = toInt(stack.pop()) !== 0;
                        }

                        const dz = toFloat(stack.pop());
                        const dy = toFloat(stack.pop());
                        const dx = toFloat(stack.pop());
                        const z = toFloat(stack.pop());
                        const y = toFloat(stack.pop());
                        const x = toFloat(stack.pop());

                        if (m.desc.includes('Ljava/lang/String;')) {
                            stack.pop(); // box name string
                        }

                        const builder = stack.pop();
                        if (builder && builder.cubes) {
                            builder.cubes.push({
                                origin: [x, y, z],
                                size: [dx, dy, dz],
                                uv: (builder.uv && builder.uv.length >= 2) ? [builder.uv[0], builder.uv[1]] : [0, 0],
                                inflate: inflate,
                                mirror: mirrorOverride !== null ? mirrorOverride : (builder.mirror || false)
                            });
                            stack.push(builder);
                        }
                    } else if (name === 'm_171419_' || name === 'offset' || name === 'pivot' || name === 'method_32103') {
                        const z = toFloat(stack.pop());
                        const y = toFloat(stack.pop());
                        const x = toFloat(stack.pop());
                        stack.push({ pivot: [x, y, z], rotation: [0, 0, 0] });
                    } else if (name === 'm_171423_' || name === 'offsetAndRotation' || (name === 'of' && m.desc.includes('FFFFFF')) || name === 'method_32100') {
                        const rz = toFloat(stack.pop());
                        const ry = toFloat(stack.pop());
                        const rx = toFloat(stack.pop());
                        const z = toFloat(stack.pop());
                        const y = toFloat(stack.pop());
                        const x = toFloat(stack.pop());
                        stack.push({ pivot: [x, y, z], rotation: [rx, ry, rz] });
                    } else if (name === 'rotation' || name === 'method_32101') {
                        const rz = toFloat(stack.pop());
                        const ry = toFloat(stack.pop());
                        const rx = toFloat(stack.pop());
                        stack.push({ pivot: [0, 0, 0], rotation: [rx, ry, rz] });
                    } else if (name === 'm_171599_' || name === 'addOrReplaceChild' || name === 'addChild' || name === 'method_32098' || name === 'method_32099') {
                        const rawPose = stack.pop();
                        const pose = (rawPose && Array.isArray(rawPose.pivot)) ? rawPose : { pivot: [0, 0, 0], rotation: [0, 0, 0] };
                        if (!Array.isArray(pose.rotation)) pose.rotation = [0, 0, 0];
                        const builder = stack.pop() || { cubes: [] };
                        const childName = stack.pop() || 'part';
                        const parentDef = stack.pop();

                        const parentName = (parentDef && parentDef.name !== 'root') ? parentDef.name : null;
                        const parentWorldPivot = (parentDef && parentDef.worldPivot) ? parentDef.worldPivot : [0, 24, 0];

                        let worldPivot;
                        if (!parentName) {
                            worldPivot = [
                                ModelConverter.roundVal(pose.pivot[0]),
                                ModelConverter.roundVal(24 - pose.pivot[1]),
                                ModelConverter.roundVal(pose.pivot[2])
                            ];
                        } else {
                            worldPivot = [
                                ModelConverter.roundVal(parentWorldPivot[0] + pose.pivot[0]),
                                ModelConverter.roundVal(parentWorldPivot[1] - pose.pivot[1]),
                                ModelConverter.roundVal(parentWorldPivot[2] + pose.pivot[2])
                            ];
                        }

                        const bone = {
                            name: childName,
                            pivot: worldPivot,
                            rotation: [
                                ModelConverter.roundVal(ModelConverter.radToDeg(pose.rotation[0])),
                                ModelConverter.roundVal(ModelConverter.radToDeg(pose.rotation[1])),
                                ModelConverter.roundVal(ModelConverter.radToDeg(pose.rotation[2]))
                            ],
                            cubes: []
                        };
                        if (parentName) {
                            bone.parent = parentName;
                        }

                        for (const c of builder.cubes || []) {
                            const origin = [
                                ModelConverter.roundVal(worldPivot[0] + c.origin[0]),
                                ModelConverter.roundVal(worldPivot[1] - c.origin[1] - c.size[1]),
                                ModelConverter.roundVal(worldPivot[2] + c.origin[2])
                            ];
                            const cube = {
                                origin,
                                size: [c.size[0], c.size[1], c.size[2]],
                                uv: [c.uv[0], c.uv[1]]
                            };
                            if (c.inflate) cube.inflate = ModelConverter.roundVal(c.inflate);
                            if (c.mirror) cube.mirror = true;
                            bone.cubes.push(cube);
                        }

                        geo.bones.push(bone);
                        stack.push({ name: childName, worldPivot });
                    } else if (name === 'm_171565_' || name === 'create' || (name === 'of' && (m.className.includes('TexturedModelData') || m.desc.includes('TexturedModelData') || m.desc.includes('class_5607') || name === 'method_32110'))) {
                        const h = toInt(stack.pop());
                        const w = toInt(stack.pop());
                        stack.pop(); // MeshDefinition or ModelData
                        geo.texture_width = w;
                        geo.texture_height = h;
                        stack.push('ModelDataDefinition');
                    }
                    break;
                }
                case 0xb0: // areturn
                    this.calculateBounds(geo);
                    return geo;
            }
        }

        this.calculateBounds(geo);
        return geo;
    }

    /**
     * Simulates compiled JVM constructor bytecode (<init>) for Citadel / Tabula / AdvancedModelBox / ModelRenderer entity models.
     * Extracts full bone hierarchies, custom pivots, rotations, UV offsets, and 3D cubes into Bedrock geometry.
     */
    static simulateConstructorBytecode(code, cp, cpTags, cpCount, resolveClassName, id) {
        const geo = {
            identifier: 'geometry.' + id.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
            texture_width: 64,
            texture_height: 64,
            bones: []
        };

        const stack = [];
        const locals = { 0: { type: 'THIS' }, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0 };
        const fields = {};
        const bonesList = [];

        const resolveConst = idx => {
            const val = cp[idx];
            if (typeof val === 'number' && cpTags[idx] === 8) {
                return cp[val] || '';
            }
            return val;
        };

        const resolveMethod = mIdx => {
            const arr = cp[mIdx];
            if (!arr || !Array.isArray(arr)) return { className: '', name: '', desc: '' };
            const cName = resolveClassName(arr[0]);
            const nat = cp[arr[1]];
            const mName = nat ? (cp[nat[0]] || '') : '';
            const mDesc = nat ? (cp[nat[1]] || '') : '';
            return { className: cName, name: ModelConverter.SRG_METHODS[mName] || mName, desc: mDesc };
        };

        const resolveField = fIdx => {
            const arr = cp[fIdx];
            if (!arr || !Array.isArray(arr)) return { className: '', name: '' };
            const cName = resolveClassName(arr[0]);
            const nat = cp[arr[1]];
            const fName = nat ? (cp[nat[0]] || '') : '';
            return { className: cName, name: ModelConverter.SRG_FIELDS[fName] || fName };
        };

        const toFloat = obj => {
            if (obj == null) return 0;
            if (typeof obj === 'number') return obj;
            if (typeof obj === 'boolean') return obj ? 1 : 0;
            return 0;
        };

        const toInt = obj => {
            if (obj == null) return 0;
            if (typeof obj === 'number') return Math.round(obj);
            if (typeof obj === 'boolean') return obj ? 1 : 0;
            return 0;
        };

        let pc = 0;
        let maxSteps = 50000;
        while (pc < code.length && --maxSteps > 0) {
            const op = code[pc++];
            switch (op) {
                case 0x00: break;
                case 0x01: stack.push(null); break;
                case 0x02: stack.push(-1); break;
                case 0x03: stack.push(0); break;
                case 0x04: stack.push(1); break;
                case 0x05: stack.push(2); break;
                case 0x06: stack.push(3); break;
                case 0x07: stack.push(4); break;
                case 0x08: stack.push(5); break;
                case 0x09: stack.push(0); break;
                case 0x0a: stack.push(1); break;
                case 0x0b: stack.push(0.0); break;
                case 0x0c: stack.push(1.0); break;
                case 0x0d: stack.push(2.0); break;
                case 0x0e: stack.push(0.0); break;
                case 0x0f: stack.push(1.0); break;
                case 0x10: {
                    let v = code[pc++];
                    if (v >= 128) v -= 256;
                    stack.push(v);
                    break;
                }
                case 0x11: {
                    let v = (code[pc++] << 8) | code[pc++];
                    if (v >= 32768) v -= 65536;
                    stack.push(v);
                    break;
                }
                case 0x12: stack.push(resolveConst(code[pc++])); break;
                case 0x13:
                case 0x14: {
                    const idx = (code[pc++] << 8) | code[pc++];
                    stack.push(resolveConst(idx));
                    break;
                }
                case 0x15: case 0x17: case 0x18: case 0x19: {
                    const idx = code[pc++];
                    stack.push(locals[idx] !== undefined ? locals[idx] : 0);
                    break;
                }
                case 0x1a: case 0x22: case 0x26: case 0x2a: stack.push(locals[0] !== undefined ? locals[0] : 0); break;
                case 0x1b: case 0x23: case 0x27: case 0x2b: stack.push(locals[1] !== undefined ? locals[1] : 0); break;
                case 0x1c: case 0x24: case 0x28: case 0x2c: stack.push(locals[2] !== undefined ? locals[2] : 0); break;
                case 0x1d: case 0x25: case 0x29: case 0x2d: stack.push(locals[3] !== undefined ? locals[3] : 0); break;
                case 0x36: case 0x38: case 0x39: case 0x3a: {
                    const idx = code[pc++];
                    locals[idx] = stack.pop();
                    break;
                }
                case 0x3b: case 0x43: case 0x47: case 0x4b: locals[0] = stack.pop(); break;
                case 0x3c: case 0x44: case 0x48: case 0x4c: locals[1] = stack.pop(); break;
                case 0x3d: case 0x45: case 0x49: case 0x4d: locals[2] = stack.pop(); break;
                case 0x3e: case 0x46: case 0x4a: case 0x4e: locals[3] = stack.pop(); break;
                case 0x57: if (stack.length > 0) stack.pop(); break;
                case 0x58: if (stack.length > 0) stack.pop(); if (stack.length > 0) stack.pop(); break;
                case 0x59: stack.push(stack[stack.length - 1]); break;
                case 0x5a: {
                    const v1 = stack.pop();
                    const v2 = stack.pop();
                    stack.push(v1);
                    stack.push(v2);
                    stack.push(v1);
                    break;
                }
                case 0x5c: {
                    const v1 = stack.pop();
                    const v2 = stack.pop();
                    stack.push(v2);
                    stack.push(v1);
                    stack.push(v2);
                    stack.push(v1);
                    break;
                }
                case 0x5f: {
                    const v1 = stack.pop();
                    const v2 = stack.pop();
                    stack.push(v1);
                    stack.push(v2);
                    break;
                }
                case 0x60: { const b = toInt(stack.pop()), a = toInt(stack.pop()); stack.push(a + b); break; }
                case 0x64: { const b = toInt(stack.pop()), a = toInt(stack.pop()); stack.push(a - b); break; }
                case 0x68: { const b = toInt(stack.pop()), a = toInt(stack.pop()); stack.push(a * b); break; }
                case 0x6c: { const b = toInt(stack.pop()), a = toInt(stack.pop()); stack.push(b !== 0 ? Math.trunc(a / b) : 0); break; }
                case 0x62: { const b = toFloat(stack.pop()), a = toFloat(stack.pop()); stack.push(a + b); break; }
                case 0x66: { const b = toFloat(stack.pop()), a = toFloat(stack.pop()); stack.push(a - b); break; }
                case 0x6a: { const b = toFloat(stack.pop()), a = toFloat(stack.pop()); stack.push(a * b); break; }
                case 0x6e: { const b = toFloat(stack.pop()), a = toFloat(stack.pop()); stack.push(b !== 0 ? a / b : 0); break; }
                case 0x74: stack.push(-toInt(stack.pop())); break;
                case 0x76: case 0x77: stack.push(-toFloat(stack.pop())); break;
                case 0x85: case 0x86: case 0x87: case 0x8b: case 0x8d: case 0x8e: case 0x90: break;
                case 0x84: { // iinc
                    const idx = code[pc++];
                    let inc = code[pc++];
                    if (inc >= 128) inc -= 256;
                    locals[idx] = toInt(locals[idx]) + inc;
                    break;
                }
                case 0x16: { // lload
                    const idx = code[pc++];
                    stack.push(locals[idx] !== undefined ? locals[idx] : 0);
                    break;
                }
                case 0x37: { // lstore
                    const idx = code[pc++];
                    locals[idx] = stack.pop();
                    break;
                }
                case 0x2e: case 0x2f: case 0x30: case 0x31: case 0x32: case 0x33: case 0x34: case 0x35: {
                    const idx = toInt(stack.pop());
                    const arr = stack.pop();
                    if (Array.isArray(arr) && arr[idx] !== undefined) {
                        stack.push(arr[idx]);
                    } else {
                        stack.push(null);
                    }
                    break;
                }
                case 0x4f: case 0x50: case 0x51: case 0x52: case 0x53: case 0x54: case 0x55: case 0x56: {
                    const val = stack.pop();
                    const idx = toInt(stack.pop());
                    const arr = stack.pop();
                    if (Array.isArray(arr)) {
                        arr[idx] = val;
                    }
                    break;
                }
                case 0xa7: { // goto
                    let toff = (code[pc++] << 8) | code[pc++];
                    if (toff >= 32768) toff -= 65536;
                    if (toff > 3) {
                        const target = pc + toff - 3;
                        if (target < code.length) pc = target;
                        else pc = code.length;
                    }
                    break;
                }
                case 0xc8: { // goto_w
                    let toff = (code[pc++] << 24) | (code[pc++] << 16) | (code[pc++] << 8) | code[pc++];
                    if (toff > 5) {
                        const target = pc + toff - 5;
                        if (target < code.length) pc = target;
                        else pc = code.length;
                    }
                    break;
                }
                case 0xba: { // invokedynamic
                    pc += 4;
                    stack.push(null);
                    break;
                }
                case 0xbc: { // newarray
                    pc += 1;
                    if (stack.length > 0) stack.pop();
                    stack.push([]);
                    break;
                }
                case 0xbd: { // anewarray
                    pc += 2;
                    if (stack.length > 0) stack.pop();
                    stack.push([]);
                    break;
                }
                case 0xbe: { // arraylength
                    const arr = stack.pop();
                    stack.push(Array.isArray(arr) ? arr.length : 0);
                    break;
                }
                case 0xc0: { // checkcast
                    pc += 2;
                    break;
                }
                case 0xc1: { // instanceof
                    pc += 2;
                    if (stack.length > 0) stack.pop();
                    stack.push(1);
                    break;
                }
                case 0xc5: { // multianewarray
                    pc += 3;
                    stack.push([]);
                    break;
                }
                case 0x99: case 0x9a: case 0x9b: case 0x9c: case 0x9d: case 0x9e:
                case 0x9f: case 0xa0: case 0xa1: case 0xa2: case 0xa3: case 0xa4:
                case 0xa5: case 0xa6: case 0xc6: case 0xc7: {
                    pc += 2;
                    if (op >= 0x9f && op <= 0xa6) {
                        if (stack.length > 0) stack.pop();
                        if (stack.length > 0) stack.pop();
                    } else {
                        if (stack.length > 0) stack.pop();
                    }
                    break;
                }
                case 0xb1: pc = code.length; break;
                case 0xb2: {
                    pc += 2;
                    stack.push(null);
                    break;
                }
                case 0xb3: {
                    pc += 2;
                    if (stack.length > 0) stack.pop();
                    break;
                }
                case 0xb4: {
                    const fIdx = (code[pc++] << 8) | code[pc++];
                    const f = resolveField(fIdx);
                    const target = stack.pop();
                    if (fields[f.name] !== undefined) {
                        stack.push(fields[f.name]);
                    } else if (target && target[f.name] !== undefined) {
                        stack.push(target[f.name]);
                    } else {
                        stack.push(null);
                    }
                    break;
                }
                case 0xb5: {
                    const fIdx = (code[pc++] << 8) | code[pc++];
                    const f = resolveField(fIdx);
                    const val = stack.pop();
                    const target = stack.pop();
                    if (f.name === 'texWidth' || f.name === 'textureWidth' || f.name === 'f_102610_') {
                        const w = toInt(val);
                        if (w > 0) geo.texture_width = w;
                    } else if (f.name === 'texHeight' || f.name === 'textureHeight' || f.name === 'f_102611_') {
                        const h = toInt(val);
                        if (h > 0) geo.texture_height = h;
                    } else if (f.name === 'rotateAngleX' || f.name === 'xRot' || f.name === 'f_104203_') {
                        if (target && target._isBone) target.rotation[0] = toFloat(val);
                    } else if (f.name === 'rotateAngleY' || f.name === 'yRot' || f.name === 'f_104204_') {
                        if (target && target._isBone) target.rotation[1] = toFloat(val);
                    } else if (f.name === 'rotateAngleZ' || f.name === 'zRot' || f.name === 'f_104205_') {
                        if (target && target._isBone) target.rotation[2] = toFloat(val);
                    } else if (f.name === 'rotationPointX' || f.name === 'rotationPointY' || f.name === 'rotationPointZ') {
                        if (target && target._isBone) target.pivot['XYZ'.indexOf(f.name.slice(-1))] = toFloat(val);
                    } else if (f.name === 'mirror') {
                        if (target && target._isBone) target.mirror = !!val;
                    } else {
                        if (val && val._isBone) {
                            fields[f.name] = val;
                            if (!val.name) val.name = f.name;
                            val.fieldName = f.name;
                        } else {
                            fields[f.name] = val;
                        }
                    }
                    break;
                }
                case 0xbb: {
                    const cidx = (code[pc++] << 8) | code[pc++];
                    const cName = resolveClassName(cidx);
                    if (cName.includes('AdvancedModelBox') || cName.includes('ModelRenderer') || cName.includes('BasicModelPart') || cName.includes('ModelPart') || cName.includes('RendererModel')) {
                        const boneObj = {
                            _isBone: true,
                            name: '',
                            parent: null,
                            pivot: [0, 0, 0],
                            rotation: [0, 0, 0],
                            currentUv: [0, 0],
                            mirror: false,
                            cubes: [],
                            children: []
                        };
                        bonesList.push(boneObj);
                        stack.push(boneObj);
                    } else {
                        stack.push({ type: 'NEW', class: cName });
                    }
                    break;
                }
                case 0xb6:
                case 0xb7:
                case 0xb8:
                case 0xb9: {
                    const isInterface = (op === 0xb9);
                    const mIdx = (code[pc++] << 8) | code[pc++];
                    if (isInterface) pc += 2;
                    const m = resolveMethod(mIdx);
                    const name = m.name;

                    if (name === '<init>') {
                        if (m.className.includes('AdvancedModelBox') || m.className.includes('ModelRenderer') || m.className.includes('BasicModelPart') || m.className.includes('RendererModel')) {
                            if (m.desc.includes('String')) {
                                const nameVal = stack.pop();
                                const modelVal = stack.pop();
                                const boneObj = stack[stack.length - 1];
                                if (boneObj && boneObj._isBone && typeof nameVal === 'string') {
                                    boneObj.name = nameVal;
                                }
                            } else if (m.desc.includes('II)V') && !m.desc.includes('IIII')) {
                                const v = toInt(stack.pop());
                                const u = toInt(stack.pop());
                                if (m.desc.includes(';')) stack.pop();
                                const boneObj = stack[stack.length - 1];
                                if (boneObj && boneObj._isBone) {
                                    boneObj.currentUv = [u, v];
                                }
                            } else if (m.desc.includes('IIII)V')) {
                                const v = toInt(stack.pop());
                                const u = toInt(stack.pop());
                                const th = toInt(stack.pop());
                                const tw = toInt(stack.pop());
                                if (tw > 0) geo.texture_width = tw;
                                if (th > 0) geo.texture_height = th;
                                const boneObj = stack[stack.length - 1];
                                if (boneObj && boneObj._isBone) {
                                    boneObj.currentUv = [u, v];
                                }
                            } else if (m.desc.includes(';')) {
                                stack.pop();
                            }
                        } else {
                            const paramsMatch = m.desc.match(/\((.*?)\)/);
                            const paramsStr = paramsMatch ? paramsMatch[1] : '';
                            const argCount = (paramsStr.match(/\[?[ZBCSIJFD]|L[^;]+;/g) || []).length;
                            for (let i = 0; i < argCount; i++) stack.pop();
                            if (stack.length > 0) stack.pop();
                        }
                    } else if (name === 'setPos' || name === 'setRotationPoint' || name === 'm_85837_' || name === 'm_104227_') {
                        const z = toFloat(stack.pop());
                        const y = toFloat(stack.pop());
                        const x = toFloat(stack.pop());
                        const bone = stack.pop();
                        if (bone && bone._isBone) {
                            bone.pivot = [x, y, z];
                        }
                        if (m.desc.includes(')L')) stack.push(bone);
                    } else if (name === 'setTextureSize') {
                        const h = toInt(stack.pop());
                        const w = toInt(stack.pop());
                        const bone = stack.pop();
                        if (w > 0 && h > 0) { geo.texture_width = w; geo.texture_height = h; }
                        if (m.desc.includes(')L')) stack.push(bone);
                    } else if (name === 'addChild' || name === 'm_104257_') {
                        const child = stack.pop();
                        const parent = stack.pop();
                        if (child && child._isBone && parent && parent._isBone) {
                            child.parent = parent;
                            if (!parent.children.includes(child)) parent.children.push(child);
                        }
                    } else if (name === 'setTextureOffset' || name === 'texOffs' || name === 'm_104229_') {
                        const v = toInt(stack.pop());
                        const u = toInt(stack.pop());
                        const bone = stack.pop();
                        if (bone && bone._isBone) {
                            bone.currentUv = [u, v];
                        }
                        if (m.desc.includes(')L')) stack.push(bone);
                    } else if (name === 'addBox' || name === 'm_104239_' || name === 'm_104245_') {
                        // read the arguments from the descriptor, so every overload works:
                        // (FFFFFF) (FFFFFFF inflate) (FFFFFFFFF dx dy dz) (..Z mirror) (FFFIII..) and
                        // (String;FFFIIIFII) = name, x y z, w h d, inflate, u v
                        const pm = m.desc.match(/\((.*?)\)/);
                        const types = (pm ? pm[1] : '').match(/\[?[ZBCSIJFD]|\[?L[^;]+;/g) || [];
                        const args = new Array(types.length);
                        for (let i = types.length - 1; i >= 0; i--) args[i] = stack.pop();
                        const bone = stack.pop();
                        let k = 0;
                        if (types[0] && types[0].startsWith('L')) k = 1; // box name
                        const num = i => toFloat(args[i]);
                        const x = num(k), y = num(k + 1), z = num(k + 2);
                        const dx = num(k + 3), dy = num(k + 4), dz = num(k + 5);
                        const rest = types.slice(k + 6);
                        let inflate = 0, mirror = false, uv = null;
                        if (k === 1 && rest.length >= 3) {
                            inflate = num(k + 6);
                            uv = [toInt(args[k + 7]), toInt(args[k + 8])];
                        } else {
                            const floats = [];
                            rest.forEach((t, i) => {
                                if (t === 'Z') mirror = !!args[k + 6 + i];
                                else floats.push(num(k + 6 + i));
                            });
                            if (floats.length) inflate = Math.max(...floats.map(Math.abs)) * Math.sign(floats.find(f => f) || 0);
                        }
                        if (bone && bone._isBone) {
                            if (uv) bone.currentUv = uv;
                            bone.cubes.push({
                                origin: [x, y, z],
                                size: [dx, dy, dz],
                                inflate: inflate,
                                mirror: mirror || bone.mirror,
                                uv: [bone.currentUv[0], bone.currentUv[1]]
                            });
                        }
                        if (m.desc.includes(')L')) stack.push(bone);
                    } else if (name === 'setRotationAngle' || name === 'setRotateAngle') {
                        const rz = toFloat(stack.pop());
                        const ry = toFloat(stack.pop());
                        const rx = toFloat(stack.pop());
                        const bone = stack.pop();
                        if (op === 0xb6 || op === 0xb7) {
                            stack.pop();
                        }
                        if (bone && bone._isBone) {
                            bone.rotation = [rx, ry, rz];
                        }
                    } else {
                        const paramsMatch = m.desc.match(/\((.*?)\)/);
                        const paramsStr = paramsMatch ? paramsMatch[1] : '';
                        const argCount = (paramsStr.match(/\[?[ZBCSIJFD]|L[^;]+;/g) || []).length;
                        for (let i = 0; i < argCount; i++) stack.pop();
                        if (op === 0xb6 || op === 0xb7 || op === 0xb9) {
                            if (stack.length > 0) stack.pop();
                        }
                        if (!m.desc.endsWith(')V')) {
                            stack.push(null);
                        }
                    }
                    break;
                }
            }
        }

        const usedNames = new Set();
        for (let i = 0; i < bonesList.length; i++) {
            const b = bonesList[i];
            if (!b.name) b.name = b.fieldName || ('bone_' + i);
            b.name = b.name.replace(/[^a-zA-Z0-9_]/g, '_');
            let unique = b.name;
            let suffix = 1;
            while (usedNames.has(unique)) {
                unique = `${b.name}_${suffix++}`;
            }
            b.name = unique;
            usedNames.add(b.name);
        }

        const computeWorldPivot = (b, visited = new Set()) => {
            if (b._computedWorldPivot) return b._computedWorldPivot;
            if (visited.has(b)) return [0, 24, 0];
            visited.add(b);

            if (!b.parent) {
                b._computedWorldPivot = [
                    ModelConverter.roundVal(b.pivot[0]),
                    ModelConverter.roundVal(24 - b.pivot[1]),
                    ModelConverter.roundVal(b.pivot[2])
                ];
            } else {
                const pPivot = computeWorldPivot(b.parent, visited);
                b._computedWorldPivot = [
                    ModelConverter.roundVal(pPivot[0] + b.pivot[0]),
                    ModelConverter.roundVal(pPivot[1] - b.pivot[1]),
                    ModelConverter.roundVal(pPivot[2] + b.pivot[2])
                ];
            }
            return b._computedWorldPivot;
        };

        for (const b of bonesList) {
            const worldPivot = computeWorldPivot(b);
            const bedrockCubes = [];
            for (const c of b.cubes) {
                if (!c || !Array.isArray(c.origin) || !Array.isArray(c.size)) continue;
                const origin = [
                    ModelConverter.roundVal(worldPivot[0] + (c.origin[0] || 0)),
                    ModelConverter.roundVal(worldPivot[1] - (c.origin[1] || 0) - (c.size[1] || 0)),
                    ModelConverter.roundVal(worldPivot[2] + (c.origin[2] || 0))
                ];
                const cube = {
                    origin,
                    size: [
                        ModelConverter.roundVal(c.size[0] || 0),
                        ModelConverter.roundVal(c.size[1] || 0),
                        ModelConverter.roundVal(c.size[2] || 0)
                    ],
                    uv: [c.uv && c.uv[0] ? c.uv[0] : 0, c.uv && c.uv[1] ? c.uv[1] : 0]
                };
                if (c.inflate) cube.inflate = ModelConverter.roundVal(c.inflate);
                if (c.mirror) cube.mirror = true;
                bedrockCubes.push(cube);
            }

            const bone = {
                name: b.name,
                pivot: worldPivot,
                rotation: [
                    // Bedrock bone rotations use the same signs as Java ModelRenderer angles
                    // (Java cow body xRot = +90deg <-> Bedrock cow body rotation [90, 0, 0])
                    ModelConverter.roundVal(ModelConverter.radToDeg(b.rotation[0])),
                    ModelConverter.roundVal(ModelConverter.radToDeg(b.rotation[1])),
                    ModelConverter.roundVal(ModelConverter.radToDeg(b.rotation[2]))
                ],
                cubes: bedrockCubes
            };
            if (b.parent) {
                bone.parent = b.parent.name;
            }
            geo.bones.push(bone);
        }

        if (geo.bones.length === 0) return null;

        this.calculateBounds(geo);
        return geo;
    }

    /**
     * Normalizes Molang variable namespaces (e.g. q. -> query., v. -> variable., t. -> temp., c. -> context.)
     * matching Blockbench's processPlaceholderVariables.
     */
    static normalizeMolang(text) {
        if (typeof text !== 'string') return text;
        return text
            .replace(/\bv\./g, 'variable.')
            .replace(/\bq\./g, 'query.')
            .replace(/\bt\./g, 'temp.')
            .replace(/\bc\./g, 'context.');
    }

    /**
     * Mathematical inversion of Molang expressions or numbers, faithfully implementing
     * Blockbench's invertMolang algorithm (from Blockbench js/util/molang.ts).
     */
    static invertMolang(molang) {
        if (typeof molang === 'number') return -molang;
        if (molang == null || molang === '' || molang === '0') return molang;
        const str = String(molang).trim();
        if (/^-?\d+(\.\d+f?)?$/.test(str)) {
            const val = parseFloat(str);
            return (-val).toString();
        }

        const processReturn = (m, callback) => {
            if (m.includes('return ')) {
                return m.replace(/return (.+?)(;|$)/g, (match, expr, end) => `return ${callback(expr)}${end}`);
            }
            m = m.replace(/;+$/, '');
            const lastSemi = m.lastIndexOf(';');
            if (lastSemi === -1) {
                return m.includes('=') ? m + ';' + callback('') : callback(m);
            }
            const before = m.substring(0, lastSemi);
            const after = m.substring(lastSemi + 1);
            return after.includes('=') ? m + ';' + callback('') : before + ';' + callback(after);
        };

        return processReturn(str, (expr) => {
            let invert = true;
            let bracketDepth = 0;
            let lastOp;
            let result = '';
            for (const char of expr) {
                if (!bracketDepth) {
                    let op;
                    let hadInput = true;
                    if (char === '-' && lastOp !== '*' && lastOp !== '/') {
                        if (!invert && !lastOp) result += '+';
                        invert = false;
                        continue;
                    } else if (char === ' ' || char === '\n') {
                        hadInput = false;
                    } else if (char === '+' && lastOp !== '*' && lastOp !== '/') {
                        result += '-';
                        invert = false;
                        continue;
                    } else if ('?:'.includes(char)) {
                        invert = true;
                        op = char;
                    } else if (invert) {
                        result += '-';
                        invert = false;
                    } else if ('+-*/&|'.includes(char)) {
                        op = char;
                    }
                    if (hadInput) lastOp = op;
                }
                if ('{([<'.includes(char)) bracketDepth++;
                else if ('})]>'.includes(char)) bracketDepth--;
                result += char;
            }
            return result;
        });
    }

    /**
     * Coordinate conversion from Java/Blockbench scene space to Bedrock Animation format.
     * In Blockbench (keyframe.compileBedrockKeyframe):
     * - channel == 'position': array[0] (X) is inverted
     * - channel == 'rotation': array[0] (X) and array[1] (Y) are inverted
     */
    static flipVectorForBedrock(vec, channel) {
        if (!Array.isArray(vec)) return vec;
        const res = [...vec];
        if (channel === 'position') {
            res[0] = this.invertMolang(res[0]);
        } else if (channel === 'rotation') {
            res[0] = this.invertMolang(res[0]);
            res[1] = this.invertMolang(res[1]);
        }
        return res;
    }

    /**
     * Converts Java / GeckoLib animations to standard Minecraft Bedrock 1.8.0 format.
     * Supports GeckoLib JSON files (*.animation.json), Java 1.19+ AnimationDefinition code,
     * Fabric 1.19+ Yarn Transformation animations, and Java EntityModel setupAnim / setRotationAngles procedural math.
     * Uses Blockbench-accurate axis transforms and Molang normalization.
     */
    static convertAnimationToBedrock(source, entityId = 'custom') {
        if (!source) return null;

        // Case 1: JSON String or Object (GeckoLib / Bedrock animation format)
        if (typeof source === 'object' || (typeof source === 'string' && source.trim().startsWith('{'))) {
            try {
                const data = typeof source === 'object' ? source : JSON.parse(source);
                const rawAnims = data.animations || {};
                const converted = {
                    format_version: '1.8.0',
                    animations: {}
                };

                for (const [animKey, animDef] of Object.entries(rawAnims)) {
                    // Extract action name (e.g. 'walk', 'idle', 'attack', 'run', 'death')
                    let action = animKey.toLowerCase();
                    if (action.includes('.')) {
                        action = action.split('.').pop();
                    }
                    action = action.replace(/[^a-z0-9_]/g, '_');
                    const bedrockKey = `animation.${entityId}.${action}`;

                    const convertedBones = {};
                    const rawBones = animDef.bones || {};

                    for (const [boneName, rawBone] of Object.entries(rawBones)) {
                        const boneObj = {};

                        // Normalize channels: rotation, position, scale
                        for (const channel of ['rotation', 'position', 'scale']) {
                            if (!rawBone[channel]) continue;
                            const chData = rawBone[channel];

                            if (Array.isArray(chData)) {
                                // Direct vector: [x, y, z]
                                boneObj[channel] = chData.map(v => {
                                    if (typeof v === 'number') return this.roundVal(v, 4);
                                    if (typeof v === 'string') return this.normalizeMolang(v);
                                    return v;
                                });
                            } else if (typeof chData === 'string' || typeof chData === 'number') {
                                boneObj[channel] = typeof chData === 'string' ? this.normalizeMolang(chData) : chData;
                            } else if (typeof chData === 'object') {
                                // Keyframe dictionary: e.g. { "0.0": [0,0,0] } or { "0.5": { "vector": [15,0,0], "easing": "linear" } }
                                const kfMap = {};
                                for (const [timeStr, val] of Object.entries(chData)) {
                                    const timeKey = parseFloat(timeStr).toString();
                                    if (Array.isArray(val)) {
                                        kfMap[timeKey] = val.map(v => {
                                            if (typeof v === 'number') return this.roundVal(v, 4);
                                            if (typeof v === 'string') return this.normalizeMolang(v);
                                            return v;
                                        });
                                    } else if (typeof val === 'object' && val !== null) {
                                        if (val.vector && Array.isArray(val.vector)) {
                                            const coords = val.vector.map(v => typeof v === 'number' ? this.roundVal(v, 4) : this.normalizeMolang(v));
                                            if (val.easing && val.easing !== 'linear') {
                                                kfMap[timeKey] = {
                                                    pre: coords,
                                                    post: coords,
                                                    lerp_mode: val.easing === 'catmullrom' ? 'catmullrom' : 'linear'
                                                };
                                            } else {
                                                kfMap[timeKey] = coords;
                                            }
                                        } else if (val.post && Array.isArray(val.post)) {
                                            kfMap[timeKey] = {
                                                pre: (val.pre && Array.isArray(val.pre)) ? val.pre.map(v => typeof v === 'number' ? this.roundVal(v, 4) : this.normalizeMolang(v)) : undefined,
                                                post: val.post.map(v => typeof v === 'number' ? this.roundVal(v, 4) : this.normalizeMolang(v)),
                                                lerp_mode: val.lerp_mode || 'linear'
                                            };
                                        } else {
                                            kfMap[timeKey] = val;
                                        }
                                    } else {
                                        kfMap[timeKey] = typeof val === 'string' ? this.normalizeMolang(val) : val;
                                    }
                                }
                                boneObj[channel] = kfMap;
                            }
                        }

                        convertedBones[boneName] = boneObj;
                    }

                    // Calculate animation length if not explicitly provided
                    let animLen = animDef.animation_length;
                    if (!animLen) {
                        let maxT = 0;
                        for (const b of Object.values(convertedBones)) {
                            for (const ch of ['rotation', 'position', 'scale']) {
                                if (b[ch] && typeof b[ch] === 'object' && !Array.isArray(b[ch])) {
                                    for (const t of Object.keys(b[ch])) {
                                        const numT = parseFloat(t);
                                        if (!isNaN(numT) && numT > maxT) maxT = numT;
                                    }
                                }
                            }
                        }
                        animLen = maxT > 0 ? this.roundVal(maxT, 2) : 1.0;
                    }

                    // Loop mode handling matching Blockbench
                    let loopMode = true;
                    if (animDef.loop === 'hold_on_last_frame' || animDef.loop === 'hold') {
                        loopMode = 'hold_on_last_frame';
                    } else if (animDef.loop === false) {
                        loopMode = false;
                    }

                    const animEntry = {
                        animation_length: animLen,
                        loop: loopMode,
                        bones: convertedBones
                    };

                    if (animDef.anim_time_update) {
                        animEntry.anim_time_update = this.normalizeMolang(animDef.anim_time_update);
                    } else if (action === 'walk' || action === 'run') {
                        animEntry.anim_time_update = 'query.modified_distance_moved';
                    }

                    if (animDef.blend_weight) {
                        animEntry.blend_weight = this.normalizeMolang(animDef.blend_weight);
                    }

                    // Preserve Blockbench / GeckoLib sound effects, particle effects, and timeline
                    if (animDef.sound_effects && typeof animDef.sound_effects === 'object') {
                        animEntry.sound_effects = animDef.sound_effects;
                    }
                    if (animDef.particle_effects && typeof animDef.particle_effects === 'object') {
                        animEntry.particle_effects = animDef.particle_effects;
                    }
                    if (animDef.timeline && typeof animDef.timeline === 'object') {
                        animEntry.timeline = animDef.timeline;
                    }

                    converted.animations[bedrockKey] = animEntry;
                }

                if (Object.keys(converted.animations).length > 0) {
                    return converted;
                }
            } catch (e) {
                console.warn('Failed to parse JSON animation:', e);
            }
        }

        // Case 2: Java 1.19+ Keyframe Animations (Mojang AnimationDefinition & Fabric Yarn Transformation)
        if (typeof source === 'string' && (
            source.includes('AnimationDefinition') ||
            source.includes('KeyframeAnimations') ||
            source.includes('AnimationChannel') ||
            source.includes('Transformation') ||
            source.includes('AnimationHelper')
        )) {
            try {
                // Match both Mojang (AnimationDefinition.Builder.withLength) and Fabric Yarn (Animation.Builder.create)
                const animRegex = /(?:public\s+|protected\s+|private\s+)?(?:static\s+)?(?:final\s+)?(?:AnimationDefinition|Animation)\s+([A-Za-z0-9_]+)\s*=\s*(?:AnimationDefinition|Animation)\.Builder\.(?:withLength|create)\s*\(\s*([0-9.]+)[fF]?\s*\)([\s\S]*?)\.build\s*\(\s*\);/g;
                let am;
                const converted = {
                    format_version: '1.8.0',
                    animations: {}
                };

                while ((am = animRegex.exec(source)) !== null) {
                    const rawName = am[1].toLowerCase();
                    const length = parseFloat(am[2]) || 1.0;
                    const body = am[3];
                    const isLooping = body.includes('.looping()');

                    const bedrockKey = `animation.${entityId}.${rawName}`;
                    const convertedBones = {};

                    // Extract bone channels: .addAnimation("bone", new AnimationChannel(...)) OR .addBoneAnimation("bone", new Transformation(...))
                    const channelRegex = /\.(?:addAnimation|addBoneAnimation)\s*\(\s*"([^"]+)"\s*,\s*new\s+(?:AnimationChannel|Transformation)\s*\(\s*(?:AnimationChannel|Transformation)\.Targets\.([A-Z_]+)\s*,([\s\S]*?)\)\s*\)/g;
                    let cm;
                    while ((cm = channelRegex.exec(body)) !== null) {
                        const boneName = cm[1];
                        const targetRaw = cm[2].toUpperCase();
                        // Map targets: ROTATION/ROTATE -> rotation, POSITION/TRANSLATE -> position, SCALE -> scale
                        let targetType = 'rotation';
                        if (targetRaw === 'POSITION' || targetRaw === 'TRANSLATE') targetType = 'position';
                        else if (targetRaw === 'SCALE') targetType = 'scale';

                        if (!convertedBones[boneName]) convertedBones[boneName] = {};
                        const kfMap = {};
                        const keyframesBlock = cm[3];

                        // Extract Keyframes:
                        // Mojang: new Keyframe(time, KeyframeAnimations.degreeVec(x, y, z), AnimationChannel.Interpolations.LINEAR)
                        // Fabric: new Keyframe(time, AnimationHelper.createRotationalVector(x, y, z), Transformation.Interpolations.LINEAR)
                        const kfRegex = /new\s+Keyframe\s*\(\s*([0-9.]+)[fF]?\s*,\s*(?:KeyframeAnimations\.(?:degreeVec|posVec|scaleVec)|AnimationHelper\.(?:createRotationalVector|createTranslationalVector|createScalingVector)|new\s+Vector3f)\s*\(\s*([0-9.-]+)[fF]?\s*,\s*([0-9.-]+)[fF]?\s*,\s*([0-9.-]+)[fF]?\s*\)(?:,\s*(?:AnimationChannel|Transformation)\.Interpolations\.([A-Z_]+))?/gi;
                        let km;
                        while ((km = kfRegex.exec(keyframesBlock)) !== null) {
                            const time = parseFloat(km[1]);
                            const x = parseFloat(km[2]);
                            const y = parseFloat(km[3]);
                            const z = parseFloat(km[4]);
                            const interp = km[5] ? km[5].toUpperCase() : 'LINEAR';

                            // Blockbench Coordinate Transform:
                            // In Blockbench, Java degreeVec/posVec values are flipped for Bedrock space:
                            // - Rotation: X -> -X, Y -> -Y
                            // - Position: X -> -X
                            const rawVec = [this.roundVal(x, 2), this.roundVal(y, 2), this.roundVal(z, 2)];
                            const bedrockCoords = this.flipVectorForBedrock(rawVec, targetType);

                            const isCatmullrom = (interp === 'CATMULLROM' || interp === 'CUBIC');
                            const isStep = (interp === 'STEP');

                            if (isCatmullrom) {
                                kfMap[time.toString()] = {
                                    pre: bedrockCoords,
                                    post: bedrockCoords,
                                    lerp_mode: 'catmullrom'
                                };
                            } else if (isStep) {
                                kfMap[time.toString()] = {
                                    pre: bedrockCoords,
                                    post: bedrockCoords,
                                    lerp_mode: 'step'
                                };
                            } else {
                                kfMap[time.toString()] = bedrockCoords;
                            }
                        }

                        if (Object.keys(kfMap).length > 0) {
                            convertedBones[boneName][targetType] = kfMap;
                        }
                    }

                    converted.animations[bedrockKey] = {
                        animation_length: length,
                        loop: isLooping,
                        bones: convertedBones
                    };

                    if (rawName.includes('walk') || rawName.includes('run')) {
                        converted.animations[bedrockKey].anim_time_update = 'query.modified_distance_moved';
                    }
                }

                if (Object.keys(converted.animations).length > 0) {
                    return converted;
                }
            } catch (e) {
                console.warn('Failed to parse Java Keyframe Animation:', e);
            }
        }

        // Case 3: Java EntityModel setupAnim / setRotationAngles procedural math parsing
        if (typeof source === 'string' && (source.includes('setupAnim') || source.includes('setRotationAngles'))) {
            try {
                const walkBones = {};
                const idleBones = {};

                // 1. Walk limb swings: Match bone rotation assignments with limbSwing / limbSwingAmount
                // Handles xRot, yRot, zRot across Mth/MathHelper/Math cos/sin
                const boneSwingRegex = /(?:this\.)?([A-Za-z0-9_]+)\.(?:(xRot|rotateAngleX)|(yRot|rotateAngleY)|(zRot|rotateAngleZ))\s*=\s*(?:Mth|MathHelper|Math)\.(?:cos|sin)\s*\(\s*(?:limbSwing|f)\s*\*\s*([0-9.]+)[fF]?(?:\s*([+-])\s*(?:\(float\)\s*)?(?:Math\.PI|3\.14159[0-9]*[fF]?))?\s*\)\s*\*\s*([0-9.]+)[fF]?\s*\*\s*(?:limbSwingAmount|f1);/gi;
                let sm;

                while ((sm = boneSwingRegex.exec(source)) !== null) {
                    const boneVar = sm[1];
                    const isX = !!sm[2];
                    const isY = !!sm[3];
                    const isZ = !!sm[4];
                    const freq = parseFloat(sm[5]) || 0.6662;
                    const hasPhaseSign = sm[6];
                    const amp = parseFloat(sm[7]) || 1.4;

                    // Convert Java radians to degrees
                    const degAmp = this.roundVal(this.radToDeg(amp) * 0.5, 1);
                    const molangFreq = this.roundVal(freq * 57.3, 2);

                    // Blockbench sign conventions:
                    // Java xRot is inverted for Bedrock (-), yRot is inverted (-), zRot is preserved (+)
                    let sign = hasPhaseSign ? '-' : '';
                    if (isX || isY) {
                        sign = sign === '-' ? '' : '-';
                    }

                    const snakeBone = boneVar.replace(/([A-Z])/g, '_$1').toLowerCase().replace(/^_/, '');
                    if (!walkBones[snakeBone]) walkBones[snakeBone] = { rotation: [0, 0, 0] };

                    const rotExpr = `${sign}(math.cos(query.anim_time * ${molangFreq}) * ${degAmp})`;
                    if (isX) walkBones[snakeBone].rotation[0] = rotExpr;
                    else if (isY) walkBones[snakeBone].rotation[1] = rotExpr;
                    else if (isZ) walkBones[snakeBone].rotation[2] = rotExpr;
                }

                // 2. Head look tracking: e.g. this.head.yRot = netHeadYaw * ((float)Math.PI / 180F)
                const headTrackRegex = /(?:this\.)?([A-Za-z0-9_]+)\.(?:yRot|rotateAngleY|xRot|rotateAngleX)\s*=\s*(?:netHeadYaw|headPitch|f3|f4)/i;
                const headMatch = headTrackRegex.exec(source);
                if (headMatch) {
                    const headBone = headMatch[1].replace(/([A-Z])/g, '_$1').toLowerCase().replace(/^_/, '');
                    // Bedrock head look tracking with Blockbench axis inversion (-query.target_x_rotation, -query.target_y_rotation)
                    idleBones[headBone] = {
                        rotation: [
                            'math.clamp(-query.target_x_rotation, -30.0, 30.0) + (math.sin(query.anim_time * 20.0) * 1.5)',
                            'math.clamp(-query.target_y_rotation, -45.0, 45.0)',
                            0.0
                        ]
                    };
                }

                // 3. Continuous idle / wing flap / tail sway with ageInTicks (20 ticks/sec in Java)
                const idleWaveRegex = /(?:this\.)?([A-Za-z0-9_]+)\.(?:(xRot|rotateAngleX)|(yRot|rotateAngleY)|(zRot|rotateAngleZ))\s*=\s*(?:Mth|MathHelper|Math)\.(?:cos|sin)\s*\(\s*(?:ageInTicks|f2)\s*\*\s*([0-9.]+)[fF]?(?:\s*([+-])\s*(?:\(float\)\s*)?(?:Math\.PI|3\.14159[0-9]*[fF]?))?\s*\)\s*\*\s*([0-9.]+)[fF]?;/gi;
                let wm;
                while ((wm = idleWaveRegex.exec(source)) !== null) {
                    const boneVar = wm[1];
                    const isX = !!wm[2];
                    const isY = !!wm[3];
                    const isZ = !!wm[4];
                    const freq = parseFloat(wm[5]) || 0.1;
                    const hasPhaseSign = wm[6];
                    const amp = parseFloat(wm[7]) || 0.2;

                    const degAmp = this.roundVal(this.radToDeg(amp), 1);
                    // Java ageInTicks (20 ticks/sec) -> Bedrock query.anim_time (seconds): freq * 20
                    const molangFreq = this.roundVal(freq * 20, 2);

                    let sign = hasPhaseSign ? '-' : '';
                    if (isX || isY) {
                        sign = sign === '-' ? '' : '-';
                    }

                    const snakeBone = boneVar.replace(/([A-Z])/g, '_$1').toLowerCase().replace(/^_/, '');
                    if (!idleBones[snakeBone]) idleBones[snakeBone] = { rotation: [0, 0, 0] };

                    const rotExpr = `${sign}(math.sin(query.anim_time * ${molangFreq}) * ${degAmp})`;
                    if (isX) idleBones[snakeBone].rotation[0] = rotExpr;
                    else if (isY) idleBones[snakeBone].rotation[1] = rotExpr;
                    else if (isZ) idleBones[snakeBone].rotation[2] = rotExpr;
                }

                if (Object.keys(walkBones).length > 0 || Object.keys(idleBones).length > 0) {
                    const anims = {};
                    if (Object.keys(walkBones).length > 0) {
                        anims[`animation.${entityId}.walk`] = {
                            anim_time_update: 'query.modified_distance_moved',
                            loop: true,
                            bones: walkBones
                        };
                    }
                    if (Object.keys(idleBones).length > 0) {
                        anims[`animation.${entityId}.idle`] = {
                            loop: true,
                            bones: idleBones
                        };
                    }
                    return {
                        format_version: '1.8.0',
                        animations: anims
                    };
                }
            } catch (e) {
                console.warn('Failed to parse setupAnim procedural walk:', e);
            }
        }

        return null;
    }

    /**
     * Parses a Minecraft Java Edition 3D block or item JSON model containing "elements".
     * Converts to Bedrock 1.12.0 format geometry with per-face UV, bone rotations, and texture mapping.
     */
    static parseMinecraftJsonModel(jsonInput, fallbackName = 'item') {
        let jsonObj = jsonInput;
        if (typeof jsonInput === 'string') {
            try {
                jsonObj = JSON.parse(jsonInput);
            } catch (e) {
                return null;
            }
        }

        if (!jsonObj || typeof jsonObj !== 'object') return null;

        const cleanId = fallbackName.toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const elements = jsonObj.elements;
        if (!Array.isArray(elements) || elements.length === 0) {
            return null;
        }

        // Texture width / height
        let texWidth = 16;
        let texHeight = 16;
        if (jsonObj.texture_size && Array.isArray(jsonObj.texture_size)) {
            texWidth = jsonObj.texture_size[0] || 16;
            texHeight = jsonObj.texture_size[1] || 16;
        }

        const geo = {
            format_version: '1.12.0',
            identifier: 'geometry.' + cleanId,
            texture_width: texWidth,
            texture_height: texHeight,
            visible_bounds_width: 2,
            visible_bounds_height: 2,
            visible_bounds_offset: [0, 0.5, 0],
            textures: jsonObj.textures || {},
            bones: []
        };

        const rootBone = {
            name: 'root',
            pivot: [0, 0, 0],
            cubes: []
        };
        geo.bones.push(rootBone);

        let minBoundX = 16, minYBound = 16, minBoundZ = 16;
        let maxBoundX = 0, maxYBound = 0, maxBoundZ = 0;

        elements.forEach((elem, idx) => {
            if (!elem.from || !elem.to) return;

            // Java block coordinate bounds: [0..16] centered at 8
            // Bedrock attachable / item coordinate bounds: centered at 0
            const fromX = Number(elem.from[0]) || 0;
            const fromY = Number(elem.from[1]) || 0;
            const fromZ = Number(elem.from[2]) || 0;

            const toX = Number(elem.to[0]) || 0;
            const toY = Number(elem.to[1]) || 0;
            const toZ = Number(elem.to[2]) || 0;

            const minX = Math.min(fromX, toX);
            const minY = Math.min(fromY, toY);
            const minZ = Math.min(fromZ, toZ);

            const maxX = Math.max(fromX, toX);
            const maxY = Math.max(fromY, toY);
            const maxZ = Math.max(fromZ, toZ);

            minBoundX = Math.min(minBoundX, minX);
            minYBound = Math.min(minYBound, minY);
            minBoundZ = Math.min(minBoundZ, minZ);
            maxBoundX = Math.max(maxBoundX, maxX);
            maxYBound = Math.max(maxYBound, maxY);
            maxBoundZ = Math.max(maxBoundZ, maxZ);

            const sizeX = Math.abs(toX - fromX);
            const sizeY = Math.abs(toY - fromY);
            const sizeZ = Math.abs(toZ - fromZ);

            // Bedrock center shift: [-8, 0, -8]
            const origin = [
                this.roundVal(minX - 8),
                this.roundVal(minY),
                this.roundVal(minZ - 8)
            ];
            const size = [
                this.roundVal(sizeX),
                this.roundVal(sizeY),
                this.roundVal(sizeZ)
            ];

            // Build per-face UV
            let uvObj = null;
            if (elem.faces && typeof elem.faces === 'object') {
                uvObj = {};
                const faceNames = ['north', 'south', 'east', 'west', 'up', 'down'];
                for (const face of faceNames) {
                    const fData = elem.faces[face];
                    if (fData && Array.isArray(fData.uv) && fData.uv.length >= 4) {
                        const u1 = Number(fData.uv[0]);
                        const v1 = Number(fData.uv[1]);
                        const u2 = Number(fData.uv[2]);
                        const v2 = Number(fData.uv[3]);
                        uvObj[face] = {
                            uv: [this.roundVal(u1), this.roundVal(v1)],
                            uv_size: [this.roundVal(u2 - u1), this.roundVal(v2 - v1)]
                        };
                        if (fData.texture) {
                            uvObj[face].texture = fData.texture;
                        }
                    } else if (fData) {
                        // Standard Java Edition default cubic UV calculation when uv array is omitted
                        let u = 0, v = 0, du = sizeX, dv = sizeY;
                        switch (face) {
                            case 'down':
                                u = minX; v = 16 - maxZ; du = sizeX; dv = sizeZ; break;
                            case 'up':
                                u = minX; v = minZ; du = sizeX; dv = sizeZ; break;
                            case 'north':
                                u = 16 - maxX; v = 16 - maxY; du = sizeX; dv = sizeY; break;
                            case 'south':
                                u = minX; v = 16 - maxY; du = sizeX; dv = sizeY; break;
                            case 'west':
                                u = minZ; v = 16 - maxY; du = sizeZ; dv = sizeY; break;
                            case 'east':
                                u = 16 - maxZ; v = 16 - maxY; du = sizeZ; dv = sizeY; break;
                        }
                        uvObj[face] = {
                            uv: [this.roundVal(u), this.roundVal(v)],
                            uv_size: [this.roundVal(du), this.roundVal(dv)]
                        };
                        if (fData.texture) {
                            uvObj[face].texture = fData.texture;
                        }
                    } else {
                        // Default fallback UV
                        uvObj[face] = {
                            uv: [0, 0],
                            uv_size: [this.roundVal(sizeX), this.roundVal(sizeY)]
                        };
                    }
                }
            }

            const cube = {
                origin,
                size
            };
            if (uvObj) {
                cube.uv = uvObj;
            } else {
                cube.uv = [0, 0];
            }

            // Handle element rotation
            if (elem.rotation && elem.rotation.axis && typeof elem.rotation.angle === 'number' && elem.rotation.angle !== 0) {
                const rot = elem.rotation;
                const ox = (Array.isArray(rot.origin) ? Number(rot.origin[0]) : 8) - 8;
                const oy = Array.isArray(rot.origin) ? Number(rot.origin[1]) : 8;
                const oz = (Array.isArray(rot.origin) ? Number(rot.origin[2]) : 8) - 8;
                const angle = Number(rot.angle) || 0;

                const axis = String(rot.axis).toLowerCase();
                const boneRot = [
                    axis === 'x' ? -angle : 0,
                    axis === 'y' ? -angle : 0,
                    axis === 'z' ? angle : 0
                ];

                const rotBone = {
                    name: `element_${idx}`,
                    parent: 'root',
                    pivot: [this.roundVal(ox), this.roundVal(oy), this.roundVal(oz)],
                    rotation: boneRot,
                    cubes: [cube]
                };
                geo.bones.push(rotBone);
            } else {
                rootBone.cubes.push(cube);
            }
        });

        // Clean up empty root bone ONLY if children don't reference it as parent
        if (rootBone.cubes.length === 0 && geo.bones.length > 1) {
            const hasChildrenReferencingRoot = geo.bones.some(b => b.parent === 'root');
            if (!hasChildrenReferencingRoot) {
                geo.bones.shift();
            }
        }

        // Attach parsed bounding boxes (normalized in Bedrock block coordinates)
        if (minBoundX <= maxBoundX && minYBound <= maxYBound && minBoundZ <= maxBoundZ) {
            geo.collision_box = {
                origin: [this.roundVal(minBoundX - 8), this.roundVal(minYBound), this.roundVal(minBoundZ - 8)],
                size: [this.roundVal(maxBoundX - minBoundX), this.roundVal(maxYBound - minYBound), this.roundVal(maxBoundZ - minBoundZ)]
            };
            geo.bounds = {
                min: [minBoundX, minYBound, minBoundZ],
                max: [maxBoundX, maxYBound, maxBoundZ]
            };
        }

        return geo;
    }

    /**
     * Synthesizes 3D Bedrock geometry for standard Minecraft block model templates.
     * Supports cube_all, cube, cube_column, cube_bottom_top, cross, stairs, slab,
     * carpet, torch, lantern, fence_post, wall_post, orientable, button, pressure_plate.
     */
    static generateVanillaTemplateModel(parentPath, textures = {}, fallbackName = 'block') {
        const cleanParent = (parentPath || '').replace(/^minecraft:/, '').toLowerCase();
        const cleanId = fallbackName.toLowerCase().replace(/[^a-z0-9_]/g, '_');

        const texAll = textures.all || textures.texture || textures.cross || textures.top || Object.values(textures)[0] || cleanId;
        const texTop = textures.top || textures.end || texAll;
        const texBottom = textures.bottom || textures.end || texAll;
        const texSide = textures.side || texAll;
        const texFront = textures.front || texSide;

        let elements = null;

        if (cleanParent.includes('cross') || cleanParent.includes('plant') || cleanParent.includes('flower') || cleanParent.includes('crop') || cleanParent.includes('sapling') || cleanParent.includes('coral_fan')) {
            // Cutout cross model (two intersecting diagonal planes)
            elements = [
                {
                    from: [0.8, 0, 8],
                    to: [15.2, 16, 8],
                    rotation: { origin: [8, 8, 8], axis: 'y', angle: 45, rescale: true },
                    faces: {
                        north: { uv: [0, 0, 16, 16], texture: '#cross' },
                        south: { uv: [0, 0, 16, 16], texture: '#cross' }
                    }
                },
                {
                    from: [0.8, 0, 8],
                    to: [15.2, 16, 8],
                    rotation: { origin: [8, 8, 8], axis: 'y', angle: -45, rescale: true },
                    faces: {
                        north: { uv: [0, 0, 16, 16], texture: '#cross' },
                        south: { uv: [0, 0, 16, 16], texture: '#cross' }
                    }
                }
            ];
        } else if (cleanParent.includes('stairs')) {
            elements = [
                {
                    from: [0, 0, 0],
                    to: [16, 8, 16],
                    faces: {
                        down: { uv: [0, 0, 16, 16], texture: '#bottom' },
                        up: { uv: [0, 0, 16, 16], texture: '#top' },
                        north: { uv: [0, 8, 16, 16], texture: '#side' },
                        south: { uv: [0, 8, 16, 16], texture: '#side' },
                        west: { uv: [0, 8, 16, 16], texture: '#side' },
                        east: { uv: [0, 8, 16, 16], texture: '#side' }
                    }
                },
                {
                    from: [0, 8, 8],
                    to: [16, 16, 16],
                    faces: {
                        up: { uv: [0, 8, 16, 16], texture: '#top' },
                        north: { uv: [0, 0, 16, 8], texture: '#side' },
                        south: { uv: [0, 0, 16, 8], texture: '#side' },
                        west: { uv: [8, 0, 16, 8], texture: '#side' },
                        east: { uv: [0, 0, 8, 8], texture: '#side' }
                    }
                }
            ];
        } else if (cleanParent.includes('slab')) {
            elements = [
                {
                    from: [0, 0, 0],
                    to: [16, 8, 16],
                    faces: {
                        down: { uv: [0, 0, 16, 16], texture: '#bottom' },
                        up: { uv: [0, 0, 16, 16], texture: '#top' },
                        north: { uv: [0, 8, 16, 16], texture: '#side' },
                        south: { uv: [0, 8, 16, 16], texture: '#side' },
                        west: { uv: [0, 8, 16, 16], texture: '#side' },
                        east: { uv: [0, 8, 16, 16], texture: '#side' }
                    }
                }
            ];
        } else if (cleanParent.includes('carpet')) {
            elements = [
                {
                    from: [0, 0, 0],
                    to: [16, 1, 16],
                    faces: {
                        down: { uv: [0, 0, 16, 16], texture: '#wool' },
                        up: { uv: [0, 0, 16, 16], texture: '#wool' },
                        north: { uv: [0, 15, 16, 16], texture: '#wool' },
                        south: { uv: [0, 15, 16, 16], texture: '#wool' },
                        west: { uv: [0, 15, 16, 16], texture: '#wool' },
                        east: { uv: [0, 15, 16, 16], texture: '#wool' }
                    }
                }
            ];
        } else if (cleanParent.includes('torch')) {
            elements = [
                {
                    from: [7, 0, 7],
                    to: [9, 10, 9],
                    faces: {
                        down: { uv: [7, 7, 9, 9], texture: '#torch' },
                        up: { uv: [7, 6, 9, 8], texture: '#torch' },
                        north: { uv: [7, 6, 9, 16], texture: '#torch' },
                        south: { uv: [7, 6, 9, 16], texture: '#torch' },
                        west: { uv: [7, 6, 9, 16], texture: '#torch' },
                        east: { uv: [7, 6, 9, 16], texture: '#torch' }
                    }
                }
            ];
        } else if (cleanParent.includes('lantern')) {
            elements = [
                {
                    from: [5, 0, 5],
                    to: [11, 7, 11],
                    faces: {
                        down: { uv: [5, 5, 11, 11], texture: '#lantern' },
                        up: { uv: [5, 5, 11, 11], texture: '#lantern' },
                        north: { uv: [5, 9, 11, 16], texture: '#lantern' },
                        south: { uv: [5, 9, 11, 16], texture: '#lantern' },
                        west: { uv: [5, 9, 11, 16], texture: '#lantern' },
                        east: { uv: [5, 9, 11, 16], texture: '#lantern' }
                    }
                },
                {
                    from: [6, 7, 6],
                    to: [10, 9, 10],
                    faces: {
                        up: { uv: [6, 6, 10, 10], texture: '#lantern' },
                        north: { uv: [6, 7, 10, 9], texture: '#lantern' },
                        south: { uv: [6, 7, 10, 9], texture: '#lantern' },
                        west: { uv: [6, 7, 10, 9], texture: '#lantern' },
                        east: { uv: [6, 7, 10, 9], texture: '#lantern' }
                    }
                }
            ];
        } else if (cleanParent.includes('fence')) {
            elements = [
                {
                    from: [6, 0, 6],
                    to: [10, 16, 10],
                    faces: {
                        down: { uv: [6, 6, 10, 10], texture: '#texture' },
                        up: { uv: [6, 6, 10, 10], texture: '#texture' },
                        north: { uv: [6, 0, 10, 16], texture: '#texture' },
                        south: { uv: [6, 0, 10, 16], texture: '#texture' },
                        west: { uv: [6, 0, 10, 16], texture: '#texture' },
                        east: { uv: [6, 0, 10, 16], texture: '#texture' }
                    }
                }
            ];
        } else if (cleanParent.includes('button')) {
            elements = [
                {
                    from: [5, 6, 14],
                    to: [11, 10, 16],
                    faces: {
                        north: { uv: [5, 6, 11, 10], texture: '#texture' },
                        south: { uv: [5, 6, 11, 10], texture: '#texture' },
                        up: { uv: [5, 14, 11, 16], texture: '#texture' },
                        down: { uv: [5, 14, 11, 16], texture: '#texture' },
                        west: { uv: [14, 6, 16, 10], texture: '#texture' },
                        east: { uv: [14, 6, 16, 10], texture: '#texture' }
                    }
                }
            ];
        } else {
            // Default full cubic block (cube_all, cube, cube_column, cube_bottom_top, orientable, etc.)
            elements = [
                {
                    from: [0, 0, 0],
                    to: [16, 16, 16],
                    faces: {
                        down: { uv: [0, 0, 16, 16], texture: '#bottom' },
                        up: { uv: [0, 0, 16, 16], texture: '#top' },
                        north: { uv: [0, 0, 16, 16], texture: '#north' },
                        south: { uv: [0, 0, 16, 16], texture: '#south' },
                        west: { uv: [0, 0, 16, 16], texture: '#west' },
                        east: { uv: [0, 0, 16, 16], texture: '#east' }
                    }
                }
            ];
        }

        const modelJson = {
            elements,
            textures: Object.assign({
                all: texAll,
                top: texTop,
                bottom: texBottom,
                side: texSide,
                north: texFront,
                south: texSide,
                east: texSide,
                west: texSide,
                torch: texAll,
                lantern: texAll,
                cross: texAll,
                texture: texAll,
                wool: texAll
            }, textures)
        };

        return this.parseMinecraftJsonModel(modelJson, cleanId);
    }
}

// Forge SRG names (1.12-1.16 production jars) for the ModelRenderer API, mapped to the readable names the
// constructor simulator understands.
ModelConverter.SRG_METHODS = {
    func_78793_a: 'setRotationPoint',
    func_78784_a: 'setTextureOffset',
    func_78787_b: 'setTextureSize',
    func_78792_a: 'addChild',
    func_78789_a: 'addBox',
    func_78790_a: 'addBox',
    func_228300_a_: 'addBox',
    func_228301_a_: 'addBox',
    func_228302_a_: 'addBox',
    func_228303_a_: 'addBox',
    func_228304_a_: 'addBox',
    func_217178_a: 'addBox'
};
ModelConverter.SRG_FIELDS = {
    field_78795_f: 'rotateAngleX',
    field_78796_g: 'rotateAngleY',
    field_78808_h: 'rotateAngleZ',
    field_78809_i: 'mirror',
    field_78800_c: 'rotationPointX',
    field_78797_d: 'rotationPointY',
    field_78798_e: 'rotationPointZ',
    field_78806_j: 'showModel',
    field_78090_t: 'textureWidth',
    field_78089_u: 'textureHeight'
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = ModelConverter;
}
