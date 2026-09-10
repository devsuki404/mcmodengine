/**
 * Mod Parser & Asset Inspector
 * Inspects Forge and NeoForge JAR archives or unpacked folders.
 * Unpacks assets, textures, block models, lang strings, and entity definitions.
 */

class ModParser {
    /**
     * Parses simple TOML format (neoforge.mods.toml / mods.toml).
     */
    static parseToml(tomlStr) {
        const result = { mods: [] };
        let currentSection = null;
        let currentMod = null;

        const lines = tomlStr.split(/\r?\n/);
        for (let line of lines) {
            line = line.trim();
            if (!line || line.startsWith('#')) continue;

            const sectionMatch = line.match(/^\[\[(.*?)\]\]$/);
            if (sectionMatch) {
                currentSection = sectionMatch[1];
                if (currentSection === 'mods') {
                    currentMod = {};
                    result.mods.push(currentMod);
                }
                continue;
            }

            const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.*)$/);
            if (kvMatch && currentMod) {
                const key = kvMatch[1].trim();
                let val = kvMatch[2].trim();
                if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                    val = val.slice(1, -1);
                }
                currentMod[key] = val;
            }
        }
        return result;
    }

    /**
     * Inspects a JAR (ZIP) file and extracts all mod assets and entities.
     */
    static async parseJar(fileOrBlob, onProgress = () => {}) {
        if (typeof JSZip === 'undefined') {
            throw new Error('JSZip library is required to unpack mod archives');
        }

        onProgress({ phase: 'loading', message: 'Reading mod archive in memory...' });
        const zip = await JSZip.loadAsync(fileOrBlob);

        const modInfo = {
            modId: 'unknown_mod',
            displayName: fileOrBlob.name ? fileOrBlob.name.replace(/\.(jar|zip)$/i, '') : 'Mod',
            version: '1.0.0',
            loader: 'Unknown',
            description: '',
            authors: '',
            filesCount: 0,
            entities: [],
            entityTextures: [],
            blockTextures: [],
            itemTextures: [],
            standaloneTextures: [],
            blockModels: [],
            itemModels: [],
            geoModels: [],
            javaModels: [],
            classModels: [],
            animationFiles: [],
            javaAnimations: [],
            translations: {},
            entityTags: [],
            entityLootTables: [],
            blockLootTables: [],
            recipes: [],
            titles: {},
            blocksAndItems: [],
            customIcon: null,
            iconUrl: null,
            rawFiles: []
        };

        const fileNames = Object.keys(zip.files);
        modInfo.filesCount = fileNames.length;

        // 1. Detect Loader & Mod Metadata
        let metaToml = zip.file('META-INF/neoforge.mods.toml') || zip.file('META-INF/mods.toml');
        if (metaToml) {
            modInfo.loader = zip.file('META-INF/neoforge.mods.toml') ? 'NeoForge' : 'Forge';
            const tomlText = await metaToml.async('text');
            const parsed = this.parseToml(tomlText);
            if (parsed.mods.length > 0) {
                const m0 = parsed.mods[0];
                if (m0.modId) modInfo.modId = m0.modId;
                if (m0.displayName) modInfo.displayName = m0.displayName;
                if (m0.version) modInfo.version = m0.version;
                if (m0.description) modInfo.description = m0.description;
                if (m0.authors) modInfo.authors = m0.authors;
            }
        } else if (zip.file('fabric.mod.json')) {
            modInfo.loader = 'Fabric';
            try {
                const fJson = JSON.parse(await zip.file('fabric.mod.json').async('text'));
                if (fJson.id) modInfo.modId = fJson.id;
                if (fJson.name) modInfo.displayName = fJson.name;
                if (fJson.version) modInfo.version = fJson.version;
                if (fJson.description) modInfo.description = fJson.description;
                if (fJson.authors) {
                    if (Array.isArray(fJson.authors)) {
                        modInfo.authors = fJson.authors
                            .map(a => (typeof a === 'string' ? a : (a && a.name ? a.name : '')))
                            .filter(Boolean)
                            .join(', ');
                    } else if (typeof fJson.authors === 'string') {
                        modInfo.authors = fJson.authors;
                    }
                }
                // Custom Icon from Fabric
                if (fJson.icon) {
                    let iconPath = typeof fJson.icon === 'string' ? fJson.icon : (fJson.icon['128'] || fJson.icon['64'] || Object.values(fJson.icon)[0]);
                    if (iconPath && zip.file(iconPath)) {
                        const iconData = await zip.file(iconPath).async('arraybuffer');
                        modInfo.customIcon = new Uint8Array(iconData);
                    }
                }
            } catch (e) {
                console.warn('Failed to parse fabric.mod.json:', e);
            }
        } else if (zip.file('quilt.mod.json')) {
            modInfo.loader = 'Quilt';
            try {
                const qJson = JSON.parse(await zip.file('quilt.mod.json').async('text'));
                const meta = (qJson.quilt_loader && qJson.quilt_loader.metadata) || {};
                if (qJson.quilt_loader && qJson.quilt_loader.id) modInfo.modId = qJson.quilt_loader.id;
                if (meta.name) modInfo.displayName = meta.name;
                if (meta.version) modInfo.version = meta.version;
                if (meta.description) modInfo.description = meta.description;
                if (meta.contributors) {
                    modInfo.authors = Object.keys(meta.contributors).join(', ');
                }
                if (meta.icon) {
                    const iconPath = meta.icon;
                    if (zip.file(iconPath)) {
                        const iconData = await zip.file(iconPath).async('arraybuffer');
                        modInfo.customIcon = new Uint8Array(iconData);
                    }
                }
            } catch (e) {
                console.warn('Failed to parse quilt.mod.json:', e);
            }
        }

        // Fallback icon search in zip root or assets
        if (!modInfo.customIcon) {
            const possibleIcons = [
                `assets/${modInfo.modId}/icon.png`,
                'assets/icon.png',
                'icon.png',
                'pack.png',
                'logo.png'
            ];
            for (const pi of possibleIcons) {
                if (zip.file(pi)) {
                    const iconData = await zip.file(pi).async('arraybuffer');
                    modInfo.customIcon = new Uint8Array(iconData);
                    break;
                }
            }
        }

        if (modInfo.customIcon && !modInfo.iconUrl) {
            let binary = '';
            const bytes = modInfo.customIcon;
            const len = bytes.byteLength;
            for (let i = 0; i < len; i++) {
                binary += String.fromCharCode(bytes[i]);
            }
            modInfo.iconUrl = 'data:image/png;base64,' + btoa(binary);
            modInfo.standaloneTextures.push({
                name: 'Mod Icon',
                path: 'icon.png',
                url: modInfo.iconUrl,
                data: modInfo.customIcon,
                cat: 'Mod Icon'
            });
        }

        // 2. Parse Translations (assets/<modid>/lang/en_us.json)
        onProgress({ phase: 'lang', message: 'Scanning localizations...' });
        for (const path of fileNames) {
            if (/assets\/([^/]+)\/lang\/en_us\.json$/i.test(path)) {
                try {
                    const langJson = JSON.parse(await zip.file(path).async('text'));
                    Object.assign(modInfo.translations, langJson);
                } catch (e) {}
            }
        }

        // 3. Scan Textures & Models
        onProgress({ phase: 'assets', message: 'Extracting textures and models...' });
        const textureMap = {};

        for (const path of fileNames) {
            const entry = zip.file(path);
            if (!entry || entry.dir) continue;

            const lower = path.toLowerCase();
            const basename = path.split('/').pop();

            // Track raw file tree
            modInfo.rawFiles.push({ path, size: entry._data ? entry._data.uncompressedSize : 0 });

            // Entity Textures (supports Forge, NeoForge, Fabric, Quilt, and GeckoLib paths)
            if (/assets\/[^/]+\/textures\/(?:models?\/)?entit(?:y|ies)\/.*\.png$/i.test(lower)) {
                const blob = await entry.async('blob');
                const arrayBuffer = await entry.async('arraybuffer');
                const url = URL.createObjectURL(blob);
                const pathParts = path.split('/');
                const parentFolder = pathParts.length > 2 ? pathParts[pathParts.length - 2] : '';

                const texObj = {
                    path,
                    name: basename,
                    parentFolder,
                    url,
                    data: new Uint8Array(arrayBuffer),
                    blob
                };
                modInfo.entityTextures.push(texObj);
                const baseKey = basename.toLowerCase().replace(/\.png$/i, '');
                textureMap[baseKey] = texObj;
                textureMap[basename.toLowerCase()] = texObj;
                if (parentFolder && !/entit(?:y|ies)/i.test(parentFolder)) {
                    textureMap[`${parentFolder}_${baseKey}`] = texObj;
                }
            }
            // Block Textures
            else if (/assets\/[^/]+\/textures\/block\/.*\.png$/i.test(lower)) {
                const blob = await entry.async('blob');
                const url = URL.createObjectURL(blob);
                modInfo.blockTextures.push({ path, name: basename, url });
            }
            // Item Textures
            else if (/assets\/[^/]+\/textures\/item\/.*\.png$/i.test(lower)) {
                const blob = await entry.async('blob');
                const url = URL.createObjectURL(blob);
                modInfo.itemTextures.push({ path, name: basename, url });
            }
            // Standalone Textures (e.g. icon.png, banners, logos, ui)
            else if (/\.(png|jpg|jpeg)$/i.test(lower)) {
                const blob = await entry.async('blob');
                const arrayBuffer = await entry.async('arraybuffer');
                const url = URL.createObjectURL(blob);
                const isIcon = lower.includes('icon') || basename.toLowerCase() === 'icon.png';
                modInfo.standaloneTextures.push({
                    path,
                    name: basename,
                    url,
                    data: new Uint8Array(arrayBuffer),
                    cat: isIcon ? 'Mod Icon' : 'Standalone'
                });
                if (isIcon && !modInfo.iconUrl) {
                    modInfo.iconUrl = url;
                }
            }
            // GeckoLib / Bedrock Geo JSON
            else if (/assets\/[^/]+\/geo\/.*\.geo\.json$/i.test(lower) || /assets\/[^/]+\/models\/.*\.geo\.json$/i.test(lower)) {
                const text = await entry.async('text');
                modInfo.geoModels.push({ path, name: basename, content: text });
            }
            // GeckoLib / Bedrock Animation JSON
            else if (/assets\/[^/]+\/animations?\/.*\.json$/i.test(lower) || /\.animation\.json$/i.test(lower) || (/\.json$/i.test(lower) && lower.includes('anim'))) {
                const text = await entry.async('text');
                modInfo.animationFiles.push({ path, name: basename, content: text });
            }
            // Java source models (if source jar or decompiled)
            else if (/\.java$/i.test(lower) && (/model/i.test(lower) || /entity/i.test(lower) || /render/i.test(lower))) {
                const text = await entry.async('text');
                if (text.includes('AnimationDefinition') || text.includes('KeyframeAnimations')) {
                    modInfo.javaAnimations.push({ path, name: basename, content: text });
                }
                if (text.includes('Model') || text.includes('setupAnim') || text.includes('setRotationAngles') || text.includes('ModelPart') || text.includes('EntityModel') || text.includes('TexturedModelData')) {
                    modInfo.javaModels.push({ path, name: basename, content: text });
                }
            }
            // Java animation definitions (e.g. *Animations.java, *Animation.java)
            else if (/\.java$/i.test(lower) && (/anim/i.test(lower) || /motion/i.test(lower))) {
                const text = await entry.async('text');
                modInfo.javaAnimations.push({ path, name: basename, content: text });
            }
            // Any other Java file with animation or model code
            else if (/\.java$/i.test(lower)) {
                const text = await entry.async('text');
                if (text.includes('AnimationDefinition') || text.includes('KeyframeAnimations')) {
                    modInfo.javaAnimations.push({ path, name: basename, content: text });
                } else if (text.includes('setupAnim') || text.includes('setRotationAngles') || text.includes('ModelPart') || text.includes('TexturedModelData')) {
                    modInfo.javaModels.push({ path, name: basename, content: text });
                }
            }
            // Java class models (*.class)
            else if (/\.class$/i.test(lower)) {
                if (lower.includes('model') || lower.includes('entity') || lower.includes('render')) {
                    try {
                        const data = await entry.async('uint8array');
                        const parsedGeo = ModelConverter.parseJavaClass(data, basename);
                        if (parsedGeo && parsedGeo.bones && parsedGeo.bones.length > 0) {
                            modInfo.classModels.push({
                                path,
                                name: basename,
                                className: basename.replace(/\.class$/i, ''),
                                geometry: parsedGeo
                            });
                        }
                    } catch (e) {}
                }
            }
            // Block / Item models
            else if (/assets\/[^/]+\/models\/block\/.*\.json$/i.test(lower)) {
                modInfo.blockModels.push({ path, name: basename });
            }
            else if (/assets\/[^/]+\/models\/item\/.*\.json$/i.test(lower)) {
                modInfo.itemModels.push({ path, name: basename });
            }
            // Mod Icon
            else if (lower.endsWith('icon.png') || lower.includes('/icon.png')) {
                try {
                    const blob = await entry.async('blob');
                    const arrayBuffer = await entry.async('arraybuffer');
                    modInfo.customIcon = new Uint8Array(arrayBuffer);
                    modInfo.iconUrl = URL.createObjectURL(blob);
                    modInfo.standaloneTextures.push({
                        path,
                        name: 'Mod Icon',
                        url: modInfo.iconUrl,
                        cat: 'Icon'
                    });
                } catch(e) {}
            }
            // Entity Type Tags (e.g. data/<namespace>/tags/entity_types/allowed.json)
            else if (/data\/[^/]+\/tags\/entity_types?\/.*\.json$/i.test(lower) || /data\/minecraft\/tags\/entity_types?\/.*\.json$/i.test(lower)) {
                try {
                    const text = await entry.async('text');
                    const t = JSON.parse(text);
                    modInfo.entityTags.push({ path, name: basename.replace(/\.json$/i, ''), values: t.values || [] });
                } catch(e) {}
            }
            // Entity Loot Tables (e.g. data/<namespace>/loot_tables/entities/eldritch_loot.json)
            else if (/data\/[^/]+\/loot_tables?\/entities\/.*\.json$/i.test(lower)) {
                try {
                    const text = await entry.async('text');
                    const l = JSON.parse(text);
                    modInfo.entityLootTables.push({ path, name: basename.replace(/\.json$/i, ''), json: l });
                } catch(e) {}
            }
            // Block Loot Tables (e.g. data/<namespace>/loot_tables/blocks/soothing_lantern.json)
            else if (/data\/[^/]+\/loot_tables?\/blocks\/.*\.json$/i.test(lower)) {
                try {
                    const text = await entry.async('text');
                    const bl = JSON.parse(text);
                    modInfo.blockLootTables.push({ path, name: basename.replace(/\.json$/i, ''), json: bl });
                } catch(e) {}
            }
            // Recipes (e.g. data/<namespace>/recipes/soothing_lantern.json)
            else if (/data\/[^/]+\/recipes?\/.*\.json$/i.test(lower)) {
                try {
                    const text = await entry.async('text');
                    const r = JSON.parse(text);
                    modInfo.recipes.push({ path, name: basename.replace(/\.json$/i, ''), json: r });
                } catch(e) {}
            }
            // Titles / Ranks (e.g. data/<namespace>/titles/eldritch.json)
            else if (/data\/[^/]+\/titles?\/.*\.json$/i.test(lower)) {
                try {
                    const text = await entry.async('text');
                    const tt = JSON.parse(text);
                    modInfo.titles[basename.replace(/\.json$/i, '')] = tt.values || [];
                } catch(e) {}
            }
        }

        // Scan for Entity Dimensions (e.g. Fabric EntityDimensions.fixed(w, h) or Forge EntityType.Builder.sized)
        const entityDimensions = {};
        for (const jm of [...modInfo.javaModels, ...modInfo.javaAnimations]) {
            if (!jm.content) continue;
            // Match Fabric EntityDimensions.fixed(width, height)
            const dimRegex = /(?:([A-Za-z0-9_]+)\s*=\s*)?.*?EntityDimensions\.(?:fixed|changing)\s*\(\s*([0-9.]+)f?\s*,\s*([0-9.]+)f?\s*\)/gi;
            let dm;
            while ((dm = dimRegex.exec(jm.content)) !== null) {
                const entName = (dm[1] || '').toLowerCase().replace(/[^a-z0-9_]/g, '_');
                const w = parseFloat(dm[2]);
                const h = parseFloat(dm[3]);
                if (entName && w && h) {
                    entityDimensions[entName] = { width: w, height: h };
                }
            }
            // Match Forge/NeoForge .sized(w, h)
            const sizeRegex = /(?:([A-Za-z0-9_]+)\s*=\s*)?.*?\.sized\s*\(\s*([0-9.]+)f?\s*,\s*([0-9.]+)f?\s*\)/gi;
            let sm;
            while ((sm = sizeRegex.exec(jm.content)) !== null) {
                const entName = (sm[1] || '').toLowerCase().replace(/[^a-z0-9_]/g, '_');
                const w = parseFloat(sm[2]);
                const h = parseFloat(sm[3]);
                if (entName && w && h) {
                    entityDimensions[entName] = { width: w, height: h };
                }
            }
        }

        // 4. Synthesize Entities
        onProgress({ phase: 'entities', message: 'Synthesizing entity catalog...' });
        const entityRegistry = {};

        // Common mob aliases so variants map to their core model
        const mobAliases = {
            lamb: 'sheep',
            mooshroom: 'cow',
            mooshroom_brown: 'cow',
            donkey: 'horse',
            mule: 'horse',
            cave_spider: 'spider',
            glow_squid: 'squid',
            polarbear: 'polarbear',
            polar_bear: 'polarbear',
            ocelot: 'cat'
        };

        // Match from entity textures
        for (const tex of modInfo.entityTextures) {
            const rawId = tex.name.replace(/\.png$/i, '').toLowerCase();
            const cleanId = rawId.replace(/[^a-z0-9_]/g, '_');
            const targetMob = mobAliases[cleanId] || cleanId;
            const parentClean = (tex.parentFolder && !/entit(?:y|ies)/i.test(tex.parentFolder))
                ? tex.parentFolder.toLowerCase().replace(/[^a-z0-9_]/g, '_')
                : '';

            // Find friendly name from translations
            let friendlyName = '';
            for (const [k, v] of Object.entries(modInfo.translations)) {
                if (k.toLowerCase().includes(cleanId) && (k.startsWith('entity.') || k.startsWith('item.'))) {
                    friendlyName = v;
                    break;
                }
                if (parentClean && k.toLowerCase().includes(parentClean) && (k.startsWith('entity.') || k.startsWith('item.'))) {
                    friendlyName = v;
                    break;
                }
            }
            if (!friendlyName) {
                const displayNameBase = (parentClean && cleanId.includes('variant')) ? `${parentClean} ${cleanId}` : cleanId;
                friendlyName = displayNameBase.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
            }

            // 1. Look for matching GeckoLib geo model
            let matchedGeo = null;
            for (const gm of modInfo.geoModels) {
                const gName = gm.name.toLowerCase();
                const gBase = gName.replace('.geo.json', '');
                if (gName.includes(cleanId) || cleanId.includes(gBase) || gName.includes(targetMob) ||
                    (parentClean && (gName.includes(parentClean) || parentClean.includes(gBase)))) {
                    try {
                        matchedGeo = ModelConverter.parseBedrockOrGecko(gm.content);
                        break;
                    } catch (e) {}
                }
            }

            // 2. Look for matching compiled Java class model (*.class)
            let matchedClass = null;
            if (!matchedGeo) {
                for (const cm of modInfo.classModels) {
                    const cName = cm.className.toLowerCase();
                    const cSimple = cName.replace(/^model(new)?/i, '').replace(/model$/i, '');
                    if (cleanId === cSimple ||
                        targetMob === cSimple ||
                        cleanId.includes(cSimple) ||
                        cSimple.includes(cleanId) ||
                        targetMob.includes(cSimple) ||
                        cSimple.includes(targetMob) ||
                        (parentClean && (parentClean === cSimple || parentClean.includes(cSimple) || cSimple.includes(parentClean)))) {
                        matchedClass = cm.geometry;
                        break;
                    }
                }
            }

            // 3. Look for matching java source model (*.java)
            let matchedJava = null;
            if (!matchedGeo && !matchedClass) {
                for (const jm of modInfo.javaModels) {
                    const jName = jm.name.toLowerCase();
                    const jBase = jName.replace('model.java', '').replace('.java', '');
                    if (jName.includes(cleanId) || cleanId.includes(jBase) || jName.includes(targetMob) ||
                        (parentClean && (jName.includes(parentClean) || parentClean.includes(jBase)))) {
                        try {
                            matchedJava = ModelConverter.parseJava(jm.content, cleanId);
                            break;
                        } catch (e) {}
                    }
                }
            }

            // Fallback geometry: generate proportional animal model if none provided
            const finalGeo = matchedGeo || matchedClass || matchedJava || this.createProportionalAnimalModel(cleanId);
            const modelSource = matchedGeo
                ? 'GeckoLib (.geo.json)'
                : (matchedClass
                    ? 'Java Bytecode (.class)'
                    : (matchedJava
                        ? 'Java Source (.java)'
                        : 'Procedural Base Model'));

            // Apply extracted collision dimensions if available (e.g. from Fabric EntityDimensions or Forge sized)
            const matchedDim = entityDimensions[cleanId] || entityDimensions[targetMob] || (parentClean ? entityDimensions[parentClean] : null);
            if (matchedDim) {
                finalGeo.collision_width = matchedDim.width;
                finalGeo.collision_height = matchedDim.height;
            }

            const archetype = (typeof BedrockGenerator !== 'undefined')
                ? BedrockGenerator.detectMobArchetype(cleanId, friendlyName)
                : 'passive';

            // 4. Look for matching converted animations (GeckoLib or Java AnimationDefinition / setupAnim)
            let matchedAnim = null;
            for (const af of modInfo.animationFiles) {
                const aName = af.name.toLowerCase();
                const aBase = aName.replace('.animation.json', '').replace('.json', '');
                if (aName.includes(cleanId) || cleanId.includes(aBase) || aName.includes(targetMob) || targetMob.includes(aBase) ||
                    (parentClean && (aName.includes(parentClean) || parentClean.includes(aBase)))) {
                    try {
                        matchedAnim = ModelConverter.convertAnimationToBedrock(af.content, cleanId);
                        if (matchedAnim) break;
                    } catch (e) {}
                }
            }
            if (!matchedAnim) {
                for (const ja of [...modInfo.javaAnimations, ...modInfo.javaModels]) {
                    const jName = ja.name.toLowerCase();
                    if (jName.includes(cleanId) || jName.includes(targetMob) || (parentClean && jName.includes(parentClean)) ||
                        (ja.content && (ja.content.toLowerCase().includes(cleanId) || (parentClean && ja.content.toLowerCase().includes(parentClean))))) {
                        try {
                            matchedAnim = ModelConverter.convertAnimationToBedrock(ja.content, cleanId);
                            if (matchedAnim) break;
                        } catch (e) {}
                    }
                }
            }

            entityRegistry[cleanId] = {
                id: cleanId,
                name: friendlyName,
                modid: modInfo.modId || 'convertedmod',
                archetype: archetype,
                texturePath: tex.path,
                textureUrl: tex.url,
                textureData: tex.data,
                textureName: tex.name,
                modelSource: modelSource,
                geometry: finalGeo,
                hasModel: !!(matchedGeo || matchedClass || matchedJava),
                animations: matchedAnim,
                hasAnimation: !!matchedAnim
            };
        }

        // Pass 2: Unmatched 3D Models (Geo, Java, Class)
        for (const gm of modInfo.geoModels) {
            const cleanId = gm.name.replace('.geo.json', '').toLowerCase().replace(/[^a-z0-9_]/g, '_');
            if (!entityRegistry[cleanId]) {
                try {
                    const geo = ModelConverter.parseBedrockOrGecko(gm.content);
                    entityRegistry[cleanId] = {
                        id: cleanId,
                        name: cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
                        modid: modInfo.modId || 'convertedmod',
                        archetype: (typeof BedrockGenerator !== 'undefined') ? BedrockGenerator.detectMobArchetype(cleanId, cleanId) : 'passive',
                        geometry: geo,
                        modelSource: 'GeckoLib Model (.geo.json)',
                        hasModel: true,
                        textureUrl: null,
                        textureData: null
                    };
                } catch(e) {}
            }
        }

        // Pass 3: Mob Modifiers, Entity Tags, and Tag-Driven Entities (e.g. Eldritch Mobs, Infernal Mobs, Champions)
        const isModifierMod = modInfo.entityLootTables.some(l => /eldritch|elite|ultra|champion|infernal/i.test(l.name)) ||
                              /imbue|powers?|modifier|eldritch/i.test(modInfo.description) ||
                              /eldritch|infernal|champion/i.test(modInfo.modId);

        const allowedTag = modInfo.entityTags.find(t => t.name === 'allowed' || t.name.includes('entity') || t.name.includes('mob'));
        const taggedMobs = allowedTag ? allowedTag.values.map(v => v.replace(/^minecraft:/, '')) : [];

        if (isModifierMod && taggedMobs.length > 0) {
            for (const rawMob of taggedMobs) {
                const cleanId = `eldritch_${rawMob.replace(/[^a-z0-9_]/g, '_')}`;
                if (!entityRegistry[cleanId]) {
                    const isHumanoid = /zombie|skeleton|drowned|husk|stray|wither_skeleton|piglin|piglin_brute|vindicator|pillager|witch|evoker|illusioner/i.test(rawMob);
                    const friendlyName = `Eldritch ${rawMob.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}`;
                    const geo = isHumanoid
                        ? this.createProportionalBipedModel(cleanId)
                        : this.createProportionalAnimalModel(cleanId);

                    // Accurate collision dimensions
                    if (isHumanoid) {
                        geo.collision_width = 0.6;
                        geo.collision_height = 1.9;
                    } else if (/creeper|spider|wolf|fox|hoglin/i.test(rawMob)) {
                        geo.collision_width = 0.8;
                        geo.collision_height = 0.9;
                    } else if (/warden|golem|ravager/i.test(rawMob)) {
                        geo.collision_width = 1.4;
                        geo.collision_height = 2.4;
                    }

                    const procTex = this.generateProceduralTexture('eldritch', cleanId);

                    entityRegistry[cleanId] = {
                        id: cleanId,
                        name: friendlyName,
                        modid: modInfo.modId || 'eldritch_mobs',
                        archetype: 'hostile',
                        rank: 'Eldritch Boss',
                        abilities: ['berserk', 'lifesteal', 'toxic', 'undying', 'speedster', 'withering', 'thorny', 'resistant'],
                        health: 120,
                        attackDamage: 14,
                        walkSpeed: 0.35,
                        lootTable: 'eldritch_loot',
                        isBoss: true,
                        geometry: geo,
                        modelSource: 'Eldritch Mob Model',
                        hasModel: true,
                        texturePath: `textures/entity/${cleanId}.png`,
                        textureUrl: procTex.url,
                        textureData: procTex.data,
                        textureName: `${cleanId}.png`,
                        hasAnimation: false
                    };
                }
            }
        } else if (Object.keys(entityRegistry).length === 0 && modInfo.entityTags.length > 0) {
            // Generic data-driven tag entities
            for (const tag of modInfo.entityTags) {
                for (const rawVal of tag.values) {
                    const cleanId = rawVal.replace(/^[^:]+:/, '').toLowerCase().replace(/[^a-z0-9_]/g, '_');
                    if (!entityRegistry[cleanId]) {
                        entityRegistry[cleanId] = {
                            id: cleanId,
                            name: cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
                            modid: modInfo.modId || 'convertedmod',
                            archetype: 'hostile',
                            geometry: this.createProportionalAnimalModel(cleanId),
                            modelSource: 'Data Tag Definition',
                            hasModel: true,
                            textureUrl: null,
                            textureData: null
                        };
                    }
                }
            }
        }

        // Pass 4: Translation keys entity.<modid>.<name>
        for (const [k, v] of Object.entries(modInfo.translations)) {
            if (k.startsWith(`entity.${modInfo.modId}.`)) {
                const cleanId = k.replace(`entity.${modInfo.modId}.`, '').toLowerCase().replace(/[^a-z0-9_]/g, '_');
                if (!entityRegistry[cleanId]) {
                    entityRegistry[cleanId] = {
                        id: cleanId,
                        name: v || cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
                        modid: modInfo.modId || 'convertedmod',
                        archetype: (typeof BedrockGenerator !== 'undefined') ? BedrockGenerator.detectMobArchetype(cleanId, v) : 'passive',
                        geometry: this.createProportionalAnimalModel(cleanId),
                        modelSource: 'Localization Definition',
                        hasModel: true,
                        textureUrl: null,
                        textureData: null
                    };
                }
            }
        }

        // Synthesize Blocks & Items (from block models, item models, block loot tables, and recipes)
        const blockItemMap = {};
        for (const bm of modInfo.blockModels) {
            const cleanId = bm.name.replace(/\.json$/i, '').toLowerCase();
            blockItemMap[cleanId] = {
                id: cleanId,
                name: cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
                type: 'Block',
                model: bm.path,
                source: 'Block Model JSON'
            };
        }
        for (const im of modInfo.itemModels) {
            const cleanId = im.name.replace(/\.json$/i, '').toLowerCase();
            if (!blockItemMap[cleanId]) {
                blockItemMap[cleanId] = {
                    id: cleanId,
                    name: cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
                    type: 'Item',
                    model: im.path,
                    source: 'Item Model JSON'
                };
            }
        }
        for (const bl of modInfo.blockLootTables) {
            const cleanId = bl.name.replace(/\.json$/i, '').toLowerCase();
            if (!blockItemMap[cleanId]) {
                blockItemMap[cleanId] = {
                    id: cleanId,
                    name: cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
                    type: 'Block',
                    lootTable: bl.path,
                    source: 'Block Loot Table'
                };
            } else {
                blockItemMap[cleanId].lootTable = bl.path;
            }
        }
        for (const r of modInfo.recipes) {
            const cleanId = r.name.replace(/\.json$/i, '').toLowerCase();
            let recipeDesc = '';
            if (r.json && r.json.result && r.json.result.id) {
                const keyNames = Object.entries(r.json.key || {}).map(([k, v]) => `${v.split(':').pop()}`).join(', ');
                recipeDesc = `${r.json.type ? r.json.type.split(':').pop().replace(/_/g, ' ') : 'Recipe'}: ${keyNames || 'Ingredients'}`;
            }
            if (!blockItemMap[cleanId]) {
                blockItemMap[cleanId] = {
                    id: cleanId,
                    name: cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
                    type: 'Craftable Block / Item',
                    recipe: recipeDesc,
                    source: 'Recipe JSON'
                };
            } else if (recipeDesc) {
                blockItemMap[cleanId].recipe = recipeDesc;
            }
        }
        modInfo.blocksAndItems = Object.values(blockItemMap);

        modInfo.entities = Object.values(entityRegistry);
        onProgress({ phase: 'complete', message: `Found ${modInfo.entities.length} entities, ${modInfo.blocksAndItems.length} blocks/items, and ${modInfo.entityTextures.length} textures!` });
        return modInfo;
    }

    /**
     * Generates a stylized procedural texture for entity preview and Bedrock export.
     */
    static generateProceduralTexture(theme = 'eldritch', id = '') {
        if (typeof document === 'undefined') return { url: null, data: null };
        try {
            const canvas = document.createElement('canvas');
            canvas.width = 64;
            canvas.height = 64;
            const ctx = canvas.getContext('2d');
            if (!ctx) return { url: null, data: null };

            let baseColor = '#241442';
            let runeColor = '#8338ec';
            let eyeColor = '#06d6a0';

            if (theme === 'elite') {
                baseColor = '#3a2e12';
                runeColor = '#ffb703';
                eyeColor = '#fb8500';
            } else if (theme === 'ultra') {
                baseColor = '#3d0c11';
                runeColor = '#d90429';
                eyeColor = '#ef233c';
            }

            ctx.fillStyle = baseColor;
            ctx.fillRect(0, 0, 64, 64);

            // Shading & mystic runes
            ctx.fillStyle = runeColor;
            for (let x = 0; x < 64; x += 4) {
                for (let y = 0; y < 64; y += 4) {
                    if ((x * 3 + y * 5) % 11 === 0) {
                        ctx.fillRect(x, y, 2, 2);
                    }
                }
            }

            // Head eyes (UV 0,0 box: head front is at [8, 8, 8, 8])
            ctx.fillStyle = eyeColor;
            ctx.fillRect(10, 11, 2, 1);
            ctx.fillRect(14, 11, 2, 1);

            return {
                url: canvas.toDataURL('image/png'),
                data: null
            };
        } catch (e) {
            return { url: null, data: null };
        }
    }

    /**
     * Creates a proportional biped base model (head, body, arms, legs)
     * matching standard Minecraft humanoid dimensions (zombie, skeleton, etc.).
     */
    static createProportionalBipedModel(id) {
        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 64,
            visible_bounds_width: 2,
            visible_bounds_height: 2,
            visible_bounds_offset: [0, 1, 0],
            collision_width: 0.6,
            collision_height: 1.9,
            bones: [
                {
                    name: 'body',
                    pivot: [0, 24, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16] }
                    ]
                },
                {
                    name: 'head',
                    parent: 'body',
                    pivot: [0, 24, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] }
                    ]
                },
                {
                    name: 'right_arm',
                    parent: 'body',
                    pivot: [-5, 22, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-8, 12, -2], size: [4, 12, 4], uv: [40, 16] }
                    ]
                },
                {
                    name: 'left_arm',
                    parent: 'body',
                    pivot: [5, 22, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [4, 12, -2], size: [4, 12, 4], uv: [32, 48], mirror: true }
                    ]
                },
                {
                    name: 'right_leg',
                    pivot: [-1.9, 12, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-3.9, 0, -2], size: [4, 12, 4], uv: [0, 16] }
                    ]
                },
                {
                    name: 'left_leg',
                    pivot: [1.9, 12, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-0.1, 0, -2], size: [4, 12, 4], uv: [16, 48], mirror: true }
                    ]
                }
            ]
        };
    }

    /**
     * Creates a proportional animal base model (body, head, 4 legs)
     * if the mod only contains compiled .class without source, ensuring
     * instant visual verification and 100% working Bedrock export.
     */
    static createProportionalAnimalModel(id) {
        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 64,
            visible_bounds_width: 2,
            visible_bounds_height: 2,
            visible_bounds_offset: [0, 1, 0],
            collision_width: 0.7,
            collision_height: 0.9,
            bones: [
                {
                    name: 'body',
                    pivot: [0, 9, 2],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-5, 6, -6], size: [10, 8, 14], uv: [0, 0] }
                    ]
                },
                {
                    name: 'head',
                    parent: 'body',
                    pivot: [0, 12, -7],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 9, -13], size: [8, 7, 7], uv: [0, 22] },
                        { origin: [-2, 8, -16], size: [4, 3, 3], uv: [30, 22] } // snout
                    ]
                },
                {
                    name: 'leg_front_left',
                    pivot: [3.5, 6, -4],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [2, 0, -5], size: [3, 6, 3], uv: [0, 36] }
                    ]
                },
                {
                    name: 'leg_front_right',
                    pivot: [-3.5, 6, -4],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-5, 0, -5], size: [3, 6, 3], uv: [12, 36] }
                    ]
                },
                {
                    name: 'leg_back_left',
                    pivot: [3.5, 6, 6],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [2, 0, 5], size: [3, 6, 3], uv: [24, 36] }
                    ]
                },
                {
                    name: 'leg_back_right',
                    pivot: [-3.5, 6, 6],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-5, 0, 5], size: [3, 6, 3], uv: [36, 36] }
                    ]
                },
                {
                    name: 'tail',
                    parent: 'body',
                    pivot: [0, 11, 8],
                    rotation: [-20, 0, 0],
                    cubes: [
                        { origin: [-1, 7, 8], size: [2, 6, 2], uv: [48, 36] }
                    ]
                }
            ]
        };
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = ModParser;
}
