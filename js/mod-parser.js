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
            entityBehaviorSources: [],
            entityBehaviorClasses: [],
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
            // GeckoLib / Bedrock / Custom Geo JSON
            else if (/\.geo\.json$/i.test(lower) || /assets\/[^/]+\/(?:geo|models\/entity)\/.*\.json$/i.test(lower)) {
                try {
                    const text = await entry.async('text');
                    if (text.includes('"bones"') || text.includes('"minecraft:geometry"') || text.includes('format_version')) {
                        modInfo.geoModels.push({ path, name: basename, content: text });
                    }
                } catch (e) {}
            }
            // GeckoLib / Bedrock Animation JSON
            else if (/assets\/[^/]+\/animations?\/.*\.json$/i.test(lower) || /\.animation\.json$/i.test(lower) || (/\.json$/i.test(lower) && lower.includes('anim'))) {
                const text = await entry.async('text');
                modInfo.animationFiles.push({ path, name: basename, content: text });
            }
            // Java source models & behavior code (if source jar, mod, or decompiled)
            else if (/\.java$/i.test(lower)) {
                const text = await entry.async('text');
                if (text.includes('AnimationDefinition') || text.includes('KeyframeAnimations')) {
                    modInfo.javaAnimations.push({ path, name: basename, content: text });
                }
                if (text.includes('Model') || text.includes('setupAnim') || text.includes('setRotationAngles') || text.includes('ModelPart') || text.includes('EntityModel') || text.includes('TexturedModelData')) {
                    modInfo.javaModels.push({ path, name: basename, content: text });
                }
                if (text.includes('goalSelector') || text.includes('targetSelector') || text.includes('registerGoals') || text.includes('initGoals') || lower.includes('entity') || text.includes('extends Goal') || text.includes('implements Goal')) {
                    modInfo.entityBehaviorSources.push({ path, name: basename, content: text });
                }
            }
            // Java class models (*.class) & entity behavior classes
            else if (/\.class$/i.test(lower)) {
                if (lower.includes('model') || lower.includes('entity') || lower.includes('render') || lower.includes('mob') || lower.includes('goal')) {
                    try {
                        const data = await entry.async('uint8array');
                        const isNonBehavior = /[\/\\](?:animations?|render(?:ers?|ing)?|client|mixin|items?|models?)[\/\\]/i.test(lower);
                        if (!isNonBehavior && (lower.includes('entity') || lower.includes('mob') || lower.includes('goal') || lower.includes('animal'))) {
                            modInfo.entityBehaviorClasses.push({ path, name: basename, data });
                        }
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

            // Ignore non-mob textures: carpet layer textures, templates, base textures
            if (/[\/\\]carpet[\/\\]/i.test(tex.path) || /_carpet$/i.test(cleanId) ||
                cleanId === 'templ' || cleanId === 'texture' || cleanId === 'template' || cleanId === 'base') {
                continue;
            }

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

            // Fallback geometry: generate proportional mob model tailored to mob identity
            const finalGeo = matchedGeo || matchedClass || matchedJava || this.createModelForMob(targetMob || cleanId, cleanId);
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
                    const friendlyName = `Eldritch ${rawMob.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}`;
                    const geo = this.createModelForMob(rawMob, cleanId);
                    const procTex = this.generateProceduralTexture('eldritch', rawMob, cleanId);

                    entityRegistry[cleanId] = {
                        id: cleanId,
                        name: friendlyName,
                        modid: modInfo.modId || 'eldritch_mobs',
                        vanillaMob: rawMob,
                        archetype: (typeof BedrockGenerator !== 'undefined') ? BedrockGenerator.detectMobArchetype(cleanId, friendlyName) : 'hostile',
                        rank: 'Eldritch Boss',
                        abilities: ['berserk', 'lifesteal', 'toxic', 'undying', 'speedster', 'withering', 'thorny', 'resistant'],
                        health: 120,
                        attackDamage: 14,
                        walkSpeed: 0.35,
                        lootTable: 'eldritch_loot',
                        isBoss: true,
                        geometry: geo,
                        modelSource: `Eldritch ${rawMob.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())} Model`,
                        hasModel: true,
                        texturePath: `textures/entity/${cleanId}.png`,
                        textureUrl: procTex.url,
                        textureData: procTex.data,
                        textureName: `${cleanId}.png`,
                        hasAnimation: true
                    };
                }
            }
        } else if (Object.keys(entityRegistry).length === 0 && modInfo.entityTags.length > 0) {
            // Generic data-driven tag entities
            for (const tag of modInfo.entityTags) {
                for (const rawVal of tag.values) {
                    const baseId = rawVal.replace(/^[^:]+:/, '').toLowerCase();
                    const cleanId = baseId.replace(/[^a-z0-9_]/g, '_');
                    if (!entityRegistry[cleanId]) {
                        const procTex = this.generateProceduralTexture('eldritch', baseId, cleanId);
                        entityRegistry[cleanId] = {
                            id: cleanId,
                            name: cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
                            modid: modInfo.modId || 'convertedmod',
                            vanillaMob: baseId,
                            archetype: 'hostile',
                            geometry: this.createModelForMob(baseId, cleanId),
                            modelSource: 'Data Tag Definition',
                            hasModel: true,
                            textureUrl: procTex.url,
                            textureData: procTex.data,
                            hasAnimation: true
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
                    const procTex = this.generateProceduralTexture('eldritch', cleanId, cleanId);
                    entityRegistry[cleanId] = {
                        id: cleanId,
                        name: v || cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
                        modid: modInfo.modId || 'convertedmod',
                        vanillaMob: cleanId,
                        archetype: (typeof BedrockGenerator !== 'undefined') ? BedrockGenerator.detectMobArchetype(cleanId, v) : 'passive',
                        geometry: this.createModelForMob(cleanId, cleanId),
                        modelSource: 'Localization Definition',
                        hasModel: true,
                        textureUrl: procTex.url,
                        textureData: procTex.data,
                        hasAnimation: true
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

        // Pass 5: Analyze Entity AI Behaviors (Forge & Fabric)
        if (typeof BehaviorAnalyzer !== 'undefined') {
            onProgress({ phase: 'behaviors', message: 'Analyzing Forge & Fabric Entity AI Behaviors...' });
            for (const ent of Object.values(entityRegistry)) {
                const cleanId = (ent.id || '').toLowerCase();
                const idAlpha = cleanId.replace(/[^a-z0-9]/g, '');
                const targetMob = (ent.vanillaMob || cleanId).toLowerCase();
                const targetAlpha = targetMob.replace(/[^a-z0-9]/g, '');
                const entName = (ent.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');

                let matchedGoals = [];
                let detectedSuperClass = null;

                // 1. Check matching Java source files
                for (const src of modInfo.entityBehaviorSources) {
                    const sName = src.name.toLowerCase().replace(/\.java$/i, '');
                    const sClean = sName.replace(/[^a-z0-9]/g, '');
                    if (sClean.includes(idAlpha) || idAlpha.includes(sClean) ||
                        (targetAlpha && (sClean.includes(targetAlpha) || targetAlpha.includes(sClean))) ||
                        (entName && (sClean.includes(entName) || entName.includes(sClean)))) {
                        const parsed = BehaviorAnalyzer.parseJavaSource(src.content);
                        if (parsed && parsed.length > 0) {
                            matchedGoals.push(...parsed);
                            break;
                        }
                    }
                }

                // 2. Check matching compiled Java class files (.class)
                if (matchedGoals.length === 0) {
                    for (const cls of modInfo.entityBehaviorClasses) {
                        const cName = cls.name.toLowerCase().replace(/\.class$/i, '');
                        const cClean = cName.replace(/[^a-z0-9]/g, '');
                        const isExactEntityCls = cClean === `${idAlpha}entity` || cClean === `${targetAlpha}entity` || cClean === idAlpha;
                        const matches = isExactEntityCls || cClean.includes(idAlpha) || idAlpha.includes(cClean) ||
                            (targetAlpha && (cClean.includes(targetAlpha) || targetAlpha.includes(cClean))) ||
                            (entName && (cClean.includes(entName) || entName.includes(cClean)));

                        if (matches) {
                            try {
                                const parsed = BehaviorAnalyzer.parseClassBytecode(cls.data);
                                if (parsed) {
                                    if (parsed.superClass && (!detectedSuperClass || isExactEntityCls)) {
                                        detectedSuperClass = parsed.superClass;
                                    }
                                    if (parsed.length > 0) {
                                        matchedGoals.push(...parsed);
                                        break;
                                    }
                                    if (isExactEntityCls && detectedSuperClass) {
                                        break;
                                    }
                                }
                            } catch (e) {}
                        }
                    }
                }

                // 3. Mod superclass inheritance (e.g. EagleEntity -> AbstractPreyBirdEntity)
                if (detectedSuperClass) {
                    const superSimple = detectedSuperClass.split('/').pop().split('$').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
                    const modSuperCls = modInfo.entityBehaviorClasses.find(c => {
                        const cn = c.name.toLowerCase().replace(/\.class$/i, '').replace(/[^a-z0-9]/g, '');
                        return cn === superSimple || cn.includes(superSimple);
                    });
                    if (modSuperCls) {
                        try {
                            const superGoals = BehaviorAnalyzer.parseClassBytecode(modSuperCls.data);
                            if (superGoals && superGoals.length > 0) {
                                for (const sg of superGoals) {
                                    if (!matchedGoals.some(g => g.goalClass === sg.goalClass || (g.bedrockComponent && g.bedrockComponent === sg.bedrockComponent))) {
                                        matchedGoals.push(sg);
                                    }
                                }
                            }
                        } catch (e) {}
                    }
                }

                // 4. Inherit vanilla mob behaviors if entity extends a vanilla mob
                let finalComponents = {};
                if (detectedSuperClass) {
                    const vanillaGoals = BehaviorAnalyzer.getVanillaMobGoals(detectedSuperClass);
                    if (vanillaGoals) Object.assign(finalComponents, vanillaGoals);
                }
                if (Object.keys(finalComponents).length === 0 && ent.vanillaMob) {
                    const vanillaGoals = BehaviorAnalyzer.getVanillaMobGoals(ent.vanillaMob);
                    if (vanillaGoals) Object.assign(finalComponents, vanillaGoals);
                }

                // If entity defined custom goals in its own class, merge them on top of the inherited goals
                if (matchedGoals.length > 0) {
                    const customComps = BehaviorAnalyzer.convertGoalsToBedrockComponents(matchedGoals);
                    Object.assign(finalComponents, customComps);
                }

                if (Object.keys(finalComponents).length > 0) {
                    ent.forgeGoals = matchedGoals;
                    ent.behaviorComponents = finalComponents;

                    // Refine archetype if indicated by behaviors
                    if (finalComponents['minecraft:behavior.nearest_attackable_target'] ||
                        finalComponents['minecraft:behavior.melee_attack']) {
                        ent.archetype = 'hostile';
                    } else if (finalComponents['minecraft:behavior.random_swim']) {
                        ent.archetype = 'aquatic';
                    } else if (finalComponents['minecraft:behavior.random_hover'] || finalComponents['minecraft:behavior.circle_around_anchor'] || finalComponents['minecraft:behavior.swoop_attack']) {
                        ent.archetype = 'flying';
                    }
                }
            }
        }

        modInfo.entities = Object.values(entityRegistry);
        onProgress({ phase: 'complete', message: `Found ${modInfo.entities.length} entities, ${modInfo.blocksAndItems.length} blocks/items, and ${modInfo.entityTextures.length} textures!` });
        return modInfo;
    }

    /**
     * Generates a stylized procedural texture for entity preview and Bedrock export.
     * Matches standard Minecraft UV maps (Creeper face, Spider eyes, Enderman gaze, etc.).
     */
    static generateProceduralTexture(theme = 'eldritch', mobType = '', id = '') {
        if (typeof document === 'undefined') return { url: null, data: null };
        try {
            const m = (mobType || id || '').toLowerCase();
            const isGolem = m.includes('golem');
            const isGhast = m.includes('ghast');
            const isSpider = m.includes('spider');
            const isCreeper = m.includes('creeper');
            const isEnderman = m.includes('enderman');
            const isSkeleton = m.includes('skeleton') || m.includes('stray');
            const isSlime = m.includes('slime') || m.includes('magma');
            const isBlaze = m.includes('blaze');

            const width = isGolem ? 128 : 64;
            const height = isGolem ? 128 : 64;

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) return { url: null, data: null };

            // Theme color palette
            let baseColor = '#181028';     // deep void obsidian
            let accentColor = '#2d184d';   // dark purple shading
            let runeColor = '#8b5cf6';     // mystical violet
            let highlightColor = '#c084fc'; // vibrant glow
            let eyeColor = '#06d6a0';      // eldritch cyan/green

            if (theme === 'elite') {
                baseColor = '#241a0b';
                accentColor = '#3f2d12';
                runeColor = '#f59e0b';
                highlightColor = '#fbbf24';
                eyeColor = '#fb923c';
            } else if (theme === 'ultra') {
                baseColor = '#260a0f';
                accentColor = '#45101a';
                runeColor = '#e11d48';
                highlightColor = '#fb7185';
                eyeColor = '#f43f5e';
            }

            // Custom mob undertones
            if (isCreeper) {
                baseColor = '#0f241a';
                accentColor = '#133927';
                runeColor = '#10b981';
                highlightColor = '#34d399';
                eyeColor = '#a7f3d0';
            } else if (isEnderman) {
                baseColor = '#0c0714';
                accentColor = '#170f26';
                runeColor = '#a855f7';
                highlightColor = '#d946ef';
                eyeColor = '#e879f9';
            } else if (isSpider) {
                baseColor = '#17111a';
                accentColor = '#261b2c';
                runeColor = '#9333ea';
                highlightColor = '#c084fc';
                eyeColor = '#ef4444'; // spider red eyes
            } else if (isSkeleton) {
                baseColor = '#27272a';
                accentColor = '#3f3f46';
                runeColor = '#818cf8';
                highlightColor = '#a5b4fc';
                eyeColor = '#38bdf8';
            } else if (isBlaze) {
                baseColor = '#2d1205';
                accentColor = '#4a1e09';
                runeColor = '#f97316';
                highlightColor = '#fb923c';
                eyeColor = '#facc15';
            } else if (isGhast) {
                baseColor = '#2e273b';
                accentColor = '#433b52';
                runeColor = '#a78bfa';
                highlightColor = '#c4b5fd';
                eyeColor = '#dc2626';
            }

            // Fill base coat
            ctx.fillStyle = baseColor;
            ctx.fillRect(0, 0, width, height);

            // Shading & subtle texture noise across UV zones
            ctx.fillStyle = accentColor;
            for (let x = 0; x < width; x += 2) {
                for (let y = 0; y < height; y += 2) {
                    if ((x * 7 + y * 13) % 5 === 0) {
                        ctx.fillRect(x, y, 2, 2);
                    }
                }
            }

            // Mystical glowing eldritch runes & vein patterns
            ctx.fillStyle = runeColor;
            for (let x = 0; x < width; x += 4) {
                for (let y = 0; y < height; y += 4) {
                    if ((x * 3 + y * 11) % 17 === 0) {
                        ctx.fillRect(x, y, 2, 2);
                    }
                }
            }

            // Tailored UV face & feature painting
            if (isCreeper) {
                // Creeper head front is at UV [8, 8, 8, 8]
                // Eyes (dark recessed void with inner glow)
                ctx.fillStyle = '#05110b';
                ctx.fillRect(9, 10, 2, 2);
                ctx.fillRect(13, 10, 2, 2);
                // Glowing pupils
                ctx.fillStyle = eyeColor;
                ctx.fillRect(9, 10, 1, 1);
                ctx.fillRect(14, 10, 1, 1);
                // Creeper nose bridge
                ctx.fillStyle = '#05110b';
                ctx.fillRect(11, 12, 2, 2);
                // Creeper mouth
                ctx.fillRect(10, 13, 4, 3);
                ctx.fillRect(9, 14, 1, 2);
                ctx.fillRect(14, 14, 1, 2);
                // Inner mouth mystic glow
                ctx.fillStyle = highlightColor;
                ctx.fillRect(11, 14, 2, 1);
            } else if (isSpider) {
                // Spider head is at UV [32, 4, 8, 8] -> Front face is [34, 6] to [39, 10]
                ctx.fillStyle = eyeColor; // Crimson glowing cluster eyes
                // Main front eye pairs
                ctx.fillRect(34, 7, 1, 1);
                ctx.fillRect(35, 7, 1, 1);
                ctx.fillRect(37, 7, 1, 1);
                ctx.fillRect(38, 7, 1, 1);
                // Side eyes
                ctx.fillRect(33, 8, 1, 1);
                ctx.fillRect(39, 8, 1, 1);
                // Lower eye pair
                ctx.fillStyle = highlightColor;
                ctx.fillRect(35, 9, 1, 1);
                ctx.fillRect(37, 9, 1, 1);
                // Abdomen rune markings [0, 12, 10, 8]
                ctx.fillStyle = runeColor;
                ctx.fillRect(3, 14, 4, 2);
                ctx.fillRect(4, 17, 2, 3);
            } else if (isEnderman) {
                // Enderman head front is at UV [8, 8, 8, 8]
                // Glowing horizontal purple slit eyes
                ctx.fillStyle = highlightColor;
                ctx.fillRect(9, 11, 2, 1);
                ctx.fillRect(13, 11, 2, 1);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(10, 11, 1, 1);
                ctx.fillRect(13, 11, 1, 1);
            } else if (isSkeleton) {
                // Skeleton skull front is at UV [8, 8, 8, 8]
                // Hollow eye sockets
                ctx.fillStyle = '#0a0a0c';
                ctx.fillRect(9, 10, 2, 2);
                ctx.fillRect(13, 10, 2, 2);
                // Eye glow points
                ctx.fillStyle = eyeColor;
                ctx.fillRect(10, 10, 1, 1);
                ctx.fillRect(13, 10, 1, 1);
                // Nasal cavity
                ctx.fillStyle = '#0a0a0c';
                ctx.fillRect(11, 12, 2, 1);
                // Teeth
                ctx.fillStyle = '#d4d4d8';
                ctx.fillRect(10, 14, 1, 1);
                ctx.fillRect(11, 14, 1, 1);
                ctx.fillRect(12, 14, 1, 1);
                ctx.fillRect(13, 14, 1, 1);
                // Ribcage on body front [20, 20, 8, 12]
                ctx.fillStyle = '#52525b';
                ctx.fillRect(21, 22, 6, 1);
                ctx.fillRect(21, 24, 6, 1);
                ctx.fillRect(21, 26, 6, 1);
                ctx.fillStyle = runeColor;
                ctx.fillRect(23, 22, 2, 6); // spine glow
            } else if (isGhast) {
                // Ghast body front face is at [16, 16, 16, 16]
                // Closed/crying eyes
                ctx.fillStyle = '#1e1b2e';
                ctx.fillRect(19, 21, 3, 2);
                ctx.fillRect(26, 21, 3, 2);
                // Glowing teardrops streaming down
                ctx.fillStyle = eyeColor;
                ctx.fillRect(20, 23, 1, 4);
                ctx.fillRect(27, 23, 1, 4);
                // Open mouth
                ctx.fillStyle = '#1e1b2e';
                ctx.fillRect(22, 26, 4, 3);
                ctx.fillStyle = highlightColor;
                ctx.fillRect(23, 27, 2, 1);
            } else if (isSlime) {
                // Slime face eyes at UV [32, 0] and [32, 4]
                ctx.fillStyle = eyeColor;
                ctx.fillRect(32, 0, 2, 2);
                ctx.fillRect(32, 4, 2, 2);
                // Core glow at [0, 0, 6, 6]
                ctx.fillStyle = highlightColor;
                ctx.fillRect(2, 2, 4, 4);
            } else if (isGolem) {
                // Iron Golem (128x128), head front at [16, 16, 16, 20]
                ctx.fillStyle = eyeColor;
                ctx.fillRect(18, 22, 3, 2);
                ctx.fillRect(27, 22, 3, 2);
                // Stone nose at [22, 24, 4, 6]
                ctx.fillStyle = accentColor;
                ctx.fillRect(22, 24, 4, 6);
                // Eldritch vine tendrils across chest [0, 80, 36, 24]
                ctx.fillStyle = runeColor;
                ctx.fillRect(4, 84, 28, 2);
                ctx.fillRect(16, 82, 4, 12);
            } else {
                // Generic Biped / Animal Front Head Eyes [8, 8, 8, 8]
                ctx.fillStyle = eyeColor;
                ctx.fillRect(10, 11, 2, 1);
                ctx.fillRect(14, 11, 2, 1);
                // Highlight pupil
                ctx.fillStyle = highlightColor;
                ctx.fillRect(10, 11, 1, 1);
                ctx.fillRect(14, 11, 1, 1);
            }

            const dataUrl = canvas.toDataURL('image/png');
            let bytes = null;
            try {
                const base64 = dataUrl.split(',')[1];
                const bin = atob(base64);
                bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) {
                    bytes[i] = bin.charCodeAt(i);
                }
            } catch (e) {}

            return {
                url: dataUrl,
                data: bytes
            };
        } catch (e) {
            return { url: null, data: null };
        }
    }

    /**
     * Creates an authentic Minecraft geometry matching the mob's specific anatomy.
     */
    static createModelForMob(mobType = '', id = 'custom') {
        const t = (mobType || id || '').toLowerCase();
        if (t.includes('creeper')) {
            return this.createCreeperModel(id);
        } else if (t.includes('cave_spider')) {
            return this.createSpiderModel(id, true);
        } else if (t.includes('spider')) {
            return this.createSpiderModel(id, false);
        } else if (t.includes('enderman')) {
            return this.createEndermanModel(id);
        } else if (t.includes('magma_cube')) {
            return this.createSlimeModel(id, true);
        } else if (t.includes('slime')) {
            return this.createSlimeModel(id, false);
        } else if (t.includes('ghast')) {
            return this.createGhastModel(id);
        } else if (t.includes('iron_golem') || t.includes('golem')) {
            return this.createIronGolemModel(id);
        } else if (t.includes('blaze')) {
            return this.createBlazeModel(id);
        } else if (t.includes('phantom') || t.includes('bat') || t.includes('bee')) {
            return this.createFlyingMobModel(id);
        } else if (t.includes('wolf') || t.includes('dog') || t.includes('fox') || t.includes('cat') || t.includes('ocelot')) {
            return this.createWolfModel(id);
        } else if (t.includes('skeleton') || t.includes('stray')) {
            return this.createSkeletonModel(id);
        } else if (t.includes('zombie') || t.includes('drowned') || t.includes('husk') || t.includes('piglin')) {
            return this.createZombieModel(id);
        } else if (t.includes('pillager') || t.includes('vindicator') || t.includes('evoker') || t.includes('witch') || t.includes('villager') || t.includes('illager')) {
            return this.createIllagerModel(id);
        } else if (t.includes('cow') || t.includes('sheep') || t.includes('pig') || t.includes('hoglin') || t.includes('ravager') || t.includes('horse')) {
            return this.createProportionalAnimalModel(id);
        }

        return this.createProportionalBipedModel(id);
    }

    /**
     * Creeper Model: 4 legs, torso, head, no arms.
     */
    static createCreeperModel(id) {
        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 32,
            visible_bounds_width: 2,
            visible_bounds_height: 2,
            visible_bounds_offset: [0, 1, 0],
            collision_width: 0.6,
            collision_height: 1.7,
            bones: [
                {
                    name: 'body',
                    pivot: [0, 6, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 6, -2], size: [8, 12, 4], uv: [16, 16] }
                    ]
                },
                {
                    name: 'head',
                    parent: 'body',
                    pivot: [0, 18, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 18, -4], size: [8, 8, 8], uv: [0, 0] }
                    ]
                },
                {
                    name: 'leg_front_right',
                    pivot: [-2, 6, -4],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 0, -6], size: [4, 6, 4], uv: [0, 16] }
                    ]
                },
                {
                    name: 'leg_front_left',
                    pivot: [2, 6, -4],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [0, 0, -6], size: [4, 6, 4], uv: [0, 16] }
                    ]
                },
                {
                    name: 'leg_back_right',
                    pivot: [-2, 6, 4],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 0, 2], size: [4, 6, 4], uv: [0, 16] }
                    ]
                },
                {
                    name: 'leg_back_left',
                    pivot: [2, 6, 4],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [0, 0, 2], size: [4, 6, 4], uv: [0, 16] }
                    ]
                }
            ]
        };
    }

    /**
     * Spider Model: 8 splayed legs, cephalothorax (head), abdomen.
     */
    static createSpiderModel(id, isCave = false) {
        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 32,
            visible_bounds_width: 3,
            visible_bounds_height: 1.5,
            visible_bounds_offset: [0, 0.75, 0],
            collision_width: isCave ? 0.7 : 1.4,
            collision_height: isCave ? 0.5 : 0.9,
            bones: [
                {
                    name: 'body',
                    pivot: [0, 8, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-3, 5, -3], size: [6, 6, 6], uv: [0, 0] }
                    ]
                },
                {
                    name: 'head',
                    parent: 'body',
                    pivot: [0, 8, -3],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 4, -11], size: [8, 8, 8], uv: [32, 4] }
                    ]
                },
                {
                    name: 'abdomen',
                    parent: 'body',
                    pivot: [0, 9, 3],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-5, 4, 3], size: [10, 8, 12], uv: [0, 12] }
                    ]
                },
                // Right legs
                {
                    name: 'leg_right_1',
                    pivot: [-3, 8, -2],
                    rotation: [0, 30, -30],
                    cubes: [{ origin: [-19, 7, -3], size: [16, 2, 2], uv: [18, 0] }]
                },
                {
                    name: 'leg_right_2',
                    pivot: [-3, 8, 0],
                    rotation: [0, 10, -25],
                    cubes: [{ origin: [-19, 7, -1], size: [16, 2, 2], uv: [18, 0] }]
                },
                {
                    name: 'leg_right_3',
                    pivot: [-3, 8, 2],
                    rotation: [0, -10, -25],
                    cubes: [{ origin: [-19, 7, 1], size: [16, 2, 2], uv: [18, 0] }]
                },
                {
                    name: 'leg_right_4',
                    pivot: [-3, 8, 4],
                    rotation: [0, -30, -30],
                    cubes: [{ origin: [-19, 7, 3], size: [16, 2, 2], uv: [18, 0] }]
                },
                // Left legs
                {
                    name: 'leg_left_1',
                    pivot: [3, 8, -2],
                    rotation: [0, -30, 30],
                    cubes: [{ origin: [3, 7, -3], size: [16, 2, 2], uv: [18, 0] }]
                },
                {
                    name: 'leg_left_2',
                    pivot: [3, 8, 0],
                    rotation: [0, -10, 25],
                    cubes: [{ origin: [3, 7, -1], size: [16, 2, 2], uv: [18, 0] }]
                },
                {
                    name: 'leg_left_3',
                    pivot: [3, 8, 2],
                    rotation: [0, 10, 25],
                    cubes: [{ origin: [3, 7, 1], size: [16, 2, 2], uv: [18, 0] }]
                },
                {
                    name: 'leg_left_4',
                    pivot: [3, 8, 4],
                    rotation: [0, 30, 30],
                    cubes: [{ origin: [3, 7, 3], size: [16, 2, 2], uv: [18, 0] }]
                }
            ]
        };
    }

    /**
     * Enderman Model: 2.9m tall, elongated limbs.
     */
    static createEndermanModel(id) {
        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 32,
            visible_bounds_width: 2,
            visible_bounds_height: 3.5,
            visible_bounds_offset: [0, 1.75, 0],
            collision_width: 0.6,
            collision_height: 2.9,
            bones: [
                {
                    name: 'body',
                    pivot: [0, 29, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 29, -2], size: [8, 12, 4], uv: [0, 16] }
                    ]
                },
                {
                    name: 'head',
                    parent: 'body',
                    pivot: [0, 41, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 41, -4], size: [8, 8, 8], uv: [0, 0] }
                    ]
                },
                {
                    name: 'right_arm',
                    parent: 'body',
                    pivot: [-5, 40, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-6, 11, -1], size: [2, 30, 2], uv: [56, 0] }
                    ]
                },
                {
                    name: 'left_arm',
                    parent: 'body',
                    pivot: [5, 40, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [4, 11, -1], size: [2, 30, 2], uv: [56, 0], mirror: true }
                    ]
                },
                {
                    name: 'right_leg',
                    pivot: [-2, 30, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-3, 0, -1], size: [2, 30, 2], uv: [56, 0] }
                    ]
                },
                {
                    name: 'left_leg',
                    pivot: [2, 30, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [1, 0, -1], size: [2, 30, 2], uv: [56, 0], mirror: true }
                    ]
                }
            ]
        };
    }

    /**
     * Slime / Magma Cube Model: Outer cube, inner core, eyes, mouth.
     */
    static createSlimeModel(id, isMagma = false) {
        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 32,
            visible_bounds_width: 2,
            visible_bounds_height: 2,
            visible_bounds_offset: [0, 0.5, 0],
            collision_width: 0.8,
            collision_height: 0.8,
            bones: [
                {
                    name: 'body',
                    pivot: [0, 0, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 0, -4], size: [8, 8, 8], uv: [0, 16] }
                    ]
                },
                {
                    name: 'inner_core',
                    parent: 'body',
                    pivot: [0, 0, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-3, 1, -3], size: [6, 6, 6], uv: [0, 0] }
                    ]
                },
                {
                    name: 'right_eye',
                    parent: 'body',
                    pivot: [0, 0, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-3.5, 4, -4.2], size: [2, 2, 1], uv: [32, 0] }
                    ]
                },
                {
                    name: 'left_eye',
                    parent: 'body',
                    pivot: [0, 0, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [1.5, 4, -4.2], size: [2, 2, 1], uv: [32, 4] }
                    ]
                },
                {
                    name: 'mouth',
                    parent: 'body',
                    pivot: [0, 0, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-1, 1.5, -4.2], size: [1, 1, 1], uv: [32, 8] }
                    ]
                }
            ]
        };
    }

    /**
     * Ghast Model: 16x16 cube body with 9 hanging tentacles.
     */
    static createGhastModel(id) {
        const tentacles = [];
        const positions = [
            [-6, -6], [-1, -6], [4, -6],
            [-6, -1], [-1, -1], [4, -1],
            [-6, 4],  [-1, 4],  [4, 4]
        ];
        positions.forEach((pos, i) => {
            tentacles.push({
                name: `tentacle_${i}`,
                pivot: [pos[0] + 1, 8, pos[1] + 1],
                rotation: [0, 0, 0],
                cubes: [
                    { origin: [pos[0], -2, pos[1]], size: [2, 10, 2], uv: [0, 0] }
                ]
            });
        });

        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 64,
            visible_bounds_width: 5,
            visible_bounds_height: 5,
            visible_bounds_offset: [0, 1.5, 0],
            collision_width: 4.0,
            collision_height: 4.0,
            bones: [
                {
                    name: 'body',
                    pivot: [0, 16, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-8, 8, -8], size: [16, 16, 16], uv: [0, 0] }
                    ]
                },
                ...tentacles
            ]
        };
    }

    /**
     * Iron Golem Model: Massive broad chest, long arms, stone nose.
     */
    static createIronGolemModel(id) {
        return {
            identifier: `geometry.${id}`,
            texture_width: 128,
            texture_height: 128,
            visible_bounds_width: 3,
            visible_bounds_height: 3,
            visible_bounds_offset: [0, 1.5, 0],
            collision_width: 1.4,
            collision_height: 2.7,
            bones: [
                {
                    name: 'body',
                    pivot: [0, 21, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-9, 21, -6], size: [18, 12, 11], uv: [0, 40] },
                        { origin: [-4.5, 16, -3], size: [9, 5, 6], uv: [0, 70] }
                    ]
                },
                {
                    name: 'head',
                    parent: 'body',
                    pivot: [0, 33, -2],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 33, -7.5], size: [8, 10, 8], uv: [0, 0] },
                        { origin: [-1, 32, -9.5], size: [2, 4, 2], uv: [24, 0] }
                    ]
                },
                {
                    name: 'right_arm',
                    parent: 'body',
                    pivot: [-11, 31, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-13, 11, -3], size: [4, 30, 6], uv: [60, 21] }
                    ]
                },
                {
                    name: 'left_arm',
                    parent: 'body',
                    pivot: [11, 31, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [9, 11, -3], size: [4, 30, 6], uv: [60, 58] }
                    ]
                },
                {
                    name: 'right_leg',
                    pivot: [-4, 16, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-6.5, 0, -3], size: [6, 16, 5], uv: [37, 0] }
                    ]
                },
                {
                    name: 'left_leg',
                    pivot: [4, 16, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [0.5, 0, -3], size: [6, 16, 5], uv: [60, 0] }
                    ]
                }
            ]
        };
    }

    /**
     * Blaze Model: Floating head surrounded by 12 orbiting rods.
     */
    static createBlazeModel(id) {
        const rods = [];
        const upperOffsets = [[-7, -7], [7, -7], [7, 7], [-7, 7]];
        upperOffsets.forEach((pos, i) => {
            rods.push({
                name: `rod_${i}`,
                pivot: [pos[0], 18, pos[1]],
                cubes: [{ origin: [pos[0] - 1, 14, pos[1] - 1], size: [2, 8, 2], uv: [0, 16] }]
            });
        });
        const midOffsets = [[-5, 0], [5, 0], [0, -5], [0, 5]];
        midOffsets.forEach((pos, i) => {
            rods.push({
                name: `rod_${i + 4}`,
                pivot: [pos[0], 10, pos[1]],
                cubes: [{ origin: [pos[0] - 1, 6, pos[1] - 1], size: [2, 8, 2], uv: [0, 16] }]
            });
        });
        const lowOffsets = [[-3, -3], [3, -3], [3, 3], [-3, 3]];
        lowOffsets.forEach((pos, i) => {
            rods.push({
                name: `rod_${i + 8}`,
                pivot: [pos[0], 2, pos[1]],
                cubes: [{ origin: [pos[0] - 1, -2, pos[1] - 1], size: [2, 8, 2], uv: [0, 16] }]
            });
        });

        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 32,
            visible_bounds_width: 2,
            visible_bounds_height: 2.5,
            visible_bounds_offset: [0, 1.25, 0],
            collision_width: 0.6,
            collision_height: 1.8,
            bones: [
                {
                    name: 'head',
                    pivot: [0, 24, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 20, -4], size: [8, 8, 8], uv: [0, 0] }
                    ]
                },
                ...rods
            ]
        };
    }

    /**
     * Flying Mob Model (Phantom / Bat): Wings, body, head, tail.
     */
    static createFlyingMobModel(id) {
        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 32,
            visible_bounds_width: 3,
            visible_bounds_height: 1.5,
            visible_bounds_offset: [0, 0.75, 0],
            collision_width: 0.9,
            collision_height: 0.5,
            bones: [
                {
                    name: 'body',
                    pivot: [0, 4, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-2.5, 3, -4], size: [5, 3, 9], uv: [0, 8] }
                    ]
                },
                {
                    name: 'head',
                    parent: 'body',
                    pivot: [0, 4, -4],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-3.5, 2.5, -8], size: [7, 3, 5], uv: [0, 0] }
                    ]
                },
                {
                    name: 'right_wing',
                    parent: 'body',
                    pivot: [-2.5, 5, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-8.5, 4, -3], size: [6, 2, 9], uv: [23, 12] }
                    ]
                },
                {
                    name: 'left_wing',
                    parent: 'body',
                    pivot: [2.5, 5, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [2.5, 4, -3], size: [6, 2, 9], uv: [23, 12], mirror: true }
                    ]
                },
                {
                    name: 'tail',
                    parent: 'body',
                    pivot: [0, 4.5, 5],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-1.5, 3.5, 5], size: [3, 2, 6], uv: [0, 21] }
                    ]
                }
            ]
        };
    }

    /**
     * Wolf / Canine Model: Snout, upright ears, chest mane, 4 legs, tail.
     */
    static createWolfModel(id) {
        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 32,
            visible_bounds_width: 2,
            visible_bounds_height: 1.5,
            visible_bounds_offset: [0, 0.75, 0],
            collision_width: 0.6,
            collision_height: 0.85,
            bones: [
                {
                    name: 'body',
                    pivot: [0, 10, 2],
                    rotation: [90, 0, 0],
                    cubes: [
                        { origin: [-3, 7, -3], size: [6, 6, 9], uv: [18, 14] }
                    ]
                },
                {
                    name: 'mane',
                    pivot: [0, 10, -2],
                    rotation: [90, 0, 0],
                    cubes: [
                        { origin: [-4, 7, -3], size: [8, 6, 7], uv: [21, 0] }
                    ]
                },
                {
                    name: 'head',
                    pivot: [-1, 10.5, -7],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-3, 7.5, -9], size: [6, 6, 4], uv: [0, 0] },
                        { origin: [-1.5, 7.5, -12], size: [3, 3, 4], uv: [0, 10] },
                        { origin: [-3, 13.5, -7], size: [2, 2, 1], uv: [16, 14] },
                        { origin: [1, 13.5, -7], size: [2, 2, 1], uv: [16, 14] }
                    ]
                },
                {
                    name: 'leg_front_left',
                    pivot: [1.5, 8, -4],
                    rotation: [0, 0, 0],
                    cubes: [{ origin: [0.5, 0, -5], size: [2, 8, 2], uv: [0, 18] }]
                },
                {
                    name: 'leg_front_right',
                    pivot: [-1.5, 8, -4],
                    rotation: [0, 0, 0],
                    cubes: [{ origin: [-2.5, 0, -5], size: [2, 8, 2], uv: [0, 18] }]
                },
                {
                    name: 'leg_back_left',
                    pivot: [1.5, 8, 6],
                    rotation: [0, 0, 0],
                    cubes: [{ origin: [0.5, 0, 5], size: [2, 8, 2], uv: [0, 18] }]
                },
                {
                    name: 'leg_back_right',
                    pivot: [-1.5, 8, 6],
                    rotation: [0, 0, 0],
                    cubes: [{ origin: [-2.5, 0, 5], size: [2, 8, 2], uv: [0, 18] }]
                },
                {
                    name: 'tail',
                    pivot: [0, 12, 8],
                    rotation: [45, 0, 0],
                    cubes: [{ origin: [-1, 4, 7], size: [2, 8, 2], uv: [9, 18] }]
                }
            ]
        };
    }

    /**
     * Skeleton Model: Slender bone limbs, ribcage, hollow skull.
     */
    static createSkeletonModel(id) {
        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 32,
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
                        { origin: [-6, 12, -1], size: [2, 12, 2], uv: [40, 16] }
                    ]
                },
                {
                    name: 'left_arm',
                    parent: 'body',
                    pivot: [5, 22, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [4, 12, -1], size: [2, 12, 2], uv: [40, 16], mirror: true }
                    ]
                },
                {
                    name: 'right_leg',
                    pivot: [-2, 12, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-3, 0, -1], size: [2, 12, 2], uv: [0, 16] }
                    ]
                },
                {
                    name: 'left_leg',
                    pivot: [2, 12, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [1, 0, -1], size: [2, 12, 2], uv: [0, 16], mirror: true }
                    ]
                }
            ]
        };
    }

    /**
     * Zombie Model: Humanoid with forward outstretched arms.
     */
    static createZombieModel(id) {
        const biped = this.createProportionalBipedModel(id);
        for (const b of biped.bones) {
            if (b.name === 'right_arm' || b.name === 'left_arm') {
                b.rotation = [-90, 0, 0];
            }
        }
        return biped;
    }

    /**
     * Illager Model: Head with prominent nose, robe, folded arms.
     */
    static createIllagerModel(id) {
        return {
            identifier: `geometry.${id}`,
            texture_width: 64,
            texture_height: 64,
            visible_bounds_width: 2,
            visible_bounds_height: 2,
            visible_bounds_offset: [0, 1, 0],
            collision_width: 0.6,
            collision_height: 1.95,
            bones: [
                {
                    name: 'body',
                    pivot: [0, 24, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 12, -3], size: [8, 12, 6], uv: [16, 20] },
                        { origin: [-4, 6, -3], size: [8, 18, 6], uv: [0, 38] }
                    ]
                },
                {
                    name: 'head',
                    parent: 'body',
                    pivot: [0, 24, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 24, -4], size: [8, 10, 8], uv: [0, 0] },
                        { origin: [-1, 23, -6], size: [2, 4, 2], uv: [24, 0] }
                    ]
                },
                {
                    name: 'right_arm',
                    parent: 'body',
                    pivot: [-5, 22, 0],
                    rotation: [-45, 0, 0],
                    cubes: [
                        { origin: [-8, 12, -2], size: [4, 12, 4], uv: [40, 46] }
                    ]
                },
                {
                    name: 'left_arm',
                    parent: 'body',
                    pivot: [5, 22, 0],
                    rotation: [-45, 0, 0],
                    cubes: [
                        { origin: [4, 12, -2], size: [4, 12, 4], uv: [40, 46], mirror: true }
                    ]
                },
                {
                    name: 'right_leg',
                    pivot: [-2, 12, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [-4, 0, -2], size: [4, 12, 4], uv: [0, 22] }
                    ]
                },
                {
                    name: 'left_leg',
                    pivot: [2, 12, 0],
                    rotation: [0, 0, 0],
                    cubes: [
                        { origin: [0, 0, -2], size: [4, 12, 4], uv: [0, 22], mirror: true }
                    ]
                }
            ]
        };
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
     * for quadruped livestock (cows, pigs, sheep, etc.).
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
                        { origin: [-2, 8, -16], size: [4, 3, 3], uv: [30, 22] }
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
