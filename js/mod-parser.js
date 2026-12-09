/**
 * Mod Parser & Asset Inspector
 * Inspects Forge and NeoForge JAR archives or unpacked folders.
 * Unpacks assets, textures, block models, lang strings, and entity definitions.
 */

let _MC = typeof ModelConverter !== 'undefined' ? ModelConverter : null;
let _BA = typeof BehaviorAnalyzer !== 'undefined' ? BehaviorAnalyzer : null;
if (typeof require !== 'undefined') {
    try { if (!_MC) _MC = require('./model-converter.js'); } catch (e) {}
    try { if (!_BA) _BA = require('./behavior-analyzer.js'); } catch (e) {}
}
if (typeof global !== 'undefined') {
    if (_MC && typeof global.ModelConverter === 'undefined') global.ModelConverter = _MC;
    if (_BA && typeof global.BehaviorAnalyzer === 'undefined') global.BehaviorAnalyzer = _BA;
}

class ModParser {
    /**
     * Parses simple TOML format (neoforge.mods.toml / mods.toml).
     */
    static parseToml(tomlStr) {
        const result = { mods: [] };
        let currentSection = null;
        let currentMod = null;

        const lines = tomlStr.split(/\r?\n/);
        for (let rawLine of lines) {
            let line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;

            // Strip trailing inline comments if not inside quotes
            let inQuotes = false;
            let quoteChar = null;
            let commentIdx = -1;
            for (let i = 0; i < line.length; i++) {
                const ch = line[i];
                if (!inQuotes && (ch === '"' || ch === "'")) {
                    inQuotes = true;
                    quoteChar = ch;
                } else if (inQuotes && ch === quoteChar && line[i - 1] !== '\\') {
                    inQuotes = false;
                    quoteChar = null;
                } else if (!inQuotes && ch === '#') {
                    commentIdx = i;
                    break;
                }
            }
            if (commentIdx >= 0) {
                line = line.substring(0, commentIdx).trim();
            }

            const sectionMatch = line.match(/^\[\[(.*?)\]\]/);
            if (sectionMatch) {
                currentSection = sectionMatch[1].trim();
                if (currentSection === 'mods') {
                    currentMod = {};
                    result.mods.push(currentMod);
                } else {
                    currentMod = null;
                }
                continue;
            }

            const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.*)$/);
            if (kvMatch && currentMod) {
                const key = kvMatch[1].trim();
                let val = kvMatch[2].trim();
                // Strip multiline string markers (''' or """)
                val = val.replace(/^('{3}|"{3})/, '').replace(/('{3}|"{3})$/, '');
                if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                    val = val.slice(1, -1);
                }
                currentMod[key] = val;
            }
        }
        return result;
    }

    /**
     * Inspects a JAR (ZIP) file in a dedicated background Web Worker thread for zero UI lag.
     * Automatically falls back to main-thread parseJar if Web Workers are not supported or restricted.
     */
    static async parseJarWorker(fileOrBlob, onProgress = () => {}) {
        const canUseWorker = typeof Worker !== 'undefined' && typeof window !== 'undefined';
        if (!canUseWorker) {
            return this.parseJar(fileOrBlob, onProgress);
        }

        try {
            return await new Promise(async (resolve, reject) => {
                let worker = null;
                try {
                    worker = new Worker('js/parser-worker.js' + ModParser.assetQuery());
                } catch (workerErr) {
                    console.warn('Could not initialize parser-worker.js, falling back to main thread:', workerErr);
                    return resolve(this.parseJar(fileOrBlob, onProgress));
                }

                const taskId = 'task_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
                let isComplete = false;

                const cleanup = () => {
                    if (worker) {
                        worker.terminate();
                        worker = null;
                    }
                };

                worker.onmessage = e => {
                    const data = e.data;
                    if (!data || data.id !== taskId) return;

                    if (data.type === 'progress') {
                        onProgress(data.progress);
                    } else if (data.type === 'success') {
                        isComplete = true;
                        cleanup();
                        const modInfo = data.modInfo;

                        // Blob URLs made inside the worker die with it: rebuild every URL on the main thread
                        if (modInfo) {
                            const toUrl = data => {
                                try { return URL.createObjectURL(new Blob([data], { type: 'image/png' })); } catch (e) { return null; }
                            };
                            if (modInfo.customIcon) modInfo.iconUrl = toUrl(modInfo.customIcon);
                            for (const key of ['entities', 'items', 'blocks']) {
                                for (const obj of modInfo[key] || []) {
                                    if (obj.textureData) obj.textureUrl = toUrl(obj.textureData);
                                    else if (obj.textureUrl && obj.textureUrl.startsWith('blob:')) obj.textureUrl = null;
                                    for (const v of obj.variants || []) {
                                        if (v.data) v.url = toUrl(v.data);
                                    }
                                    if (obj.faceTextures) {
                                        const seen = new Map();
                                        for (const t of Object.values(obj.faceTextures)) {
                                            if (!t || !t.data) continue;
                                            if (!seen.has(t.data)) seen.set(t.data, toUrl(t.data));
                                            t.url = seen.get(t.data);
                                        }
                                    }
                                }
                            }
                        }

                        resolve(modInfo);
                    } else if (data.type === 'error') {
                        isComplete = true;
                        cleanup();
                        reject(new Error(data.error ? data.error.message : 'Worker error'));
                    }
                };

                worker.onerror = err => {
                    if (!isComplete) {
                        console.warn('Worker error event, falling back to main thread:', err);
                        cleanup();
                        this.parseJar(fileOrBlob, onProgress).then(resolve).catch(reject);
                    }
                };

                onProgress({ phase: 'loading', message: 'Delegating mod to background thread...' });
                let arrayBuffer = null;
                if (fileOrBlob && typeof fileOrBlob.arrayBuffer === 'function') {
                    try {
                        arrayBuffer = await fileOrBlob.arrayBuffer();
                    } catch (e) {}
                }

                if (arrayBuffer) {
                    worker.postMessage({
                        type: 'parse',
                        id: taskId,
                        fileOrBuffer: arrayBuffer,
                        name: fileOrBlob.name
                    }, [arrayBuffer]);
                } else {
                    worker.postMessage({
                        type: 'parse',
                        id: taskId,
                        fileOrBuffer: fileOrBlob,
                        name: fileOrBlob.name
                    });
                }
            });
        } catch (e) {
            console.warn('Worker execution failed, running on main thread:', e);
            return this.parseJar(fileOrBlob, onProgress);
        }
    }

    /**
     * Inspects a JAR (ZIP) file and extracts all mod assets and entities.
     */
    static async parseJar(fileOrBlob, onProgress = () => {}) {
        if (typeof JSZip === 'undefined') {
            throw new Error('JSZip library is required to unpack mod archives');
        }

        onProgress({ phase: 'loading', message: 'Reading mod archive in memory...' });
        let dataToLoad = fileOrBlob;
        if (fileOrBlob && typeof fileOrBlob.arrayBuffer === 'function') {
            dataToLoad = await fileOrBlob.arrayBuffer();
        }
        const zip = await JSZip.loadAsync(dataToLoad);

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
            biomeModifiers: [],
            titles: {},
            blocksAndItems: [],
            items: [],
            itemClasses: [],
            blocks: [],
            blockClasses: [],
            blockStates: [],
            customIcon: null,
            iconUrl: null,
            rawFiles: []
        };

        const fileNames = Object.keys(zip.files);
        modInfo.filesCount = fileNames.length;

        // 1. Detect Loader & Mod Metadata (supports compiled .jar, source .jar, and GitHub source repo zips)
        const findZipEntry = (pattern) => {
            for (const fn of fileNames) {
                if (pattern.test(fn)) return zip.file(fn);
            }
            return null;
        };

        let metaNeoToml = zip.file('META-INF/neoforge.mods.toml') || findZipEntry(/(?:^|\/)META-INF\/neoforge\.mods\.toml$/i);
        let metaToml = metaNeoToml || zip.file('META-INF/mods.toml') || findZipEntry(/(?:^|\/)META-INF\/mods\.toml$/i);
        let metaFabric = zip.file('fabric.mod.json') || findZipEntry(/(?:^|\/)fabric\.mod\.json$/i);
        let metaQuilt = zip.file('quilt.mod.json') || findZipEntry(/(?:^|\/)quilt\.mod\.json$/i);

        if (metaToml) {
            modInfo.loader = metaNeoToml ? 'NeoForge' : 'Forge';
            const tomlText = await metaToml.async('text');
            const parsed = this.parseToml(tomlText);
            if (parsed.mods.length > 0) {
                const m0 = parsed.mods[0];
                if (m0.modId) modInfo.modId = m0.modId;
                if (m0.displayName) modInfo.displayName = m0.displayName;
                if (m0.version && !m0.version.includes('${')) modInfo.version = m0.version;
                if (m0.description) modInfo.description = m0.description;
                if (m0.authors) modInfo.authors = m0.authors;
                if (m0.logoFile) {
                    const lf = m0.logoFile.replace(/^[/\\]+/, '');
                    const iconFile = zip.file(lf) ||
                                     zip.file(`assets/${m0.modId || modInfo.modId}/${lf}`) ||
                                     findZipEntry(new RegExp(`(?:^|[/\\\\])${lf.replace(/[^a-z0-9_.]/gi, '')}$`, 'i'));
                    if (iconFile) {
                        try {
                            const iconData = await iconFile.async('arraybuffer');
                            modInfo.customIcon = new Uint8Array(iconData);
                        } catch (e) {
                            console.warn('Failed to read logoFile:', e);
                        }
                    }
                }
            }
            if (!modInfo.version || modInfo.version.includes('${')) {
                const fnMatch = (fileOrBlob.name || '').match(/[-_]([0-9]+(?:\.[0-9]+)+(?:[-_][a-zA-Z0-9_.]+)?)\.jar$/i);
                if (fnMatch) modInfo.version = fnMatch[1];
            }
        } else if (metaFabric) {
            modInfo.loader = 'Fabric';
            try {
                const fJson = JSON.parse(await metaFabric.async('text'));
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
                    const iconFile = iconPath && (zip.file(iconPath) || findZipEntry(new RegExp(`${iconPath.replace(/[^a-z0-9_.]/gi, '')}$`, 'i')));
                    if (iconFile) {
                        const iconData = await iconFile.async('arraybuffer');
                        modInfo.customIcon = new Uint8Array(iconData);
                    }
                }
            } catch (e) {
                console.warn('Failed to parse fabric.mod.json:', e);
            }
        } else if (metaQuilt) {
            modInfo.loader = 'Quilt';
            try {
                const qJson = JSON.parse(await metaQuilt.async('text'));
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
                `assets/${modInfo.modId}/pack.png`,
                `assets/${modInfo.modId}/logo.png`,
                `assets/${modInfo.modId}/${modInfo.modId}.png`,
                `${modInfo.modId}.png`,
                'assets/icon.png',
                'assets/pack.png',
                'assets/logo.png',
                'icon.png',
                'pack.png',
                'logo.png'
            ];
            for (const pi of possibleIcons) {
                const entry = zip.file(pi);
                if (entry) {
                    try {
                        const iconData = await entry.async('arraybuffer');
                        modInfo.customIcon = new Uint8Array(iconData);
                        break;
                    } catch (e) {}
                }
            }
        }
        if (!modInfo.customIcon) {
            const anyIcon = findZipEntry(/(?:^|\/)(?:pack|icon|logo)\.png$/i);
            if (anyIcon) {
                try {
                    const iconData = await anyIcon.async('arraybuffer');
                    modInfo.customIcon = new Uint8Array(iconData);
                } catch (e) {}
            }
        }

        if (modInfo.customIcon && !modInfo.iconUrl) {
            const bytes = modInfo.customIcon;
            if (typeof URL !== 'undefined' && typeof Blob !== 'undefined') {
                try {
                    modInfo.iconUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
                } catch (e) {}
            }
            if (!modInfo.iconUrl) {
                const chunks = [];
                const chunkSize = 8192;
                for (let i = 0; i < bytes.length; i += chunkSize) {
                    chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
                }
                modInfo.iconUrl = 'data:image/png;base64,' + btoa(chunks.join(''));
            }
            modInfo.standaloneTextures.push({
                name: 'Mod Icon',
                path: 'icon.png',
                url: modInfo.iconUrl,
                data: modInfo.customIcon,
                cat: 'Mod Icon'
            });
        }

        // 2. Parse Translations (sort so en_us / en_gb are applied last to take precedence)
        onProgress({ phase: 'lang', message: 'Scanning localizations...' });
        const langPaths = fileNames.filter(p => /assets\/[^/]+\/lang\/.*\.(json|lang)$/i.test(p));
        langPaths.sort((a, b) => {
            const aIsEn = /en_us|en_gb/i.test(a);
            const bIsEn = /en_us|en_gb/i.test(b);
            if (aIsEn && !bIsEn) return 1;
            if (!aIsEn && bIsEn) return -1;
            return 0;
        });

        for (const path of langPaths) {
            if (/\.json$/i.test(path)) {
                try {
                    const langJson = JSON.parse(await zip.file(path).async('text'));
                    Object.assign(modInfo.translations, langJson);
                } catch (e) {}
            } else if (/\.lang$/i.test(path)) {
                try {
                    const langText = await zip.file(path).async('text');
                    langText.split('\n').forEach(line => {
                        line = line.trim();
                        if (line && !line.startsWith('#') && line.includes('=')) {
                            const eqIdx = line.indexOf('=');
                            const k = line.substring(0, eqIdx).trim();
                            const v = line.substring(eqIdx + 1).trim();
                            if (k && v) modInfo.translations[k] = v;
                        }
                    });
                } catch (e) {}
            }
        }

        // 3. Scan Textures & Models
        onProgress({ phase: 'assets', message: 'Extracting textures and models...' });
        const textureMap = {};
        let fileIndex = 0;
        const totalFiles = fileNames.length;

        // Process files in parallel batches of 32 for optimal CPU concurrency
        const BATCH_SIZE = 32;
        for (let i = 0; i < totalFiles; i += BATCH_SIZE) {
            const batch = fileNames.slice(i, i + BATCH_SIZE);
            fileIndex += batch.length;
            if (fileIndex % 96 === 0 || fileIndex >= totalFiles) {
                onProgress({
                    phase: 'assets',
                    message: `Extracting textures and models (${fileIndex}/${totalFiles})...`,
                    percent: Math.round((fileIndex / totalFiles) * 100)
                });
                await new Promise(r => setTimeout(r, 0));
            }

            await Promise.all(batch.map(async path => {
                const entry = zip.file(path);
                if (!entry || entry.dir) return;

                const lower = path.toLowerCase();
                const basename = path.split('/').pop();

                // Track raw file tree
                modInfo.rawFiles.push({ path, size: entry._data ? entry._data.uncompressedSize : 0 });

                // Entity Textures (supports Forge, NeoForge, Fabric, Quilt, GeckoLib, and custom models/*/ paths)
                if (/assets\/[^/]+\/textures\/(?:models?\/(?!armor\/|gui\/|block|item)|entit(?:y|ies)\/|mobs?\/).*\.png$/i.test(lower)) {
                    const arrayBuffer = await entry.async('arraybuffer');
                    const data = new Uint8Array(arrayBuffer);
                    const blob = (typeof Blob !== 'undefined') ? new Blob([data], { type: 'image/png' }) : null;
                    const url = (blob && typeof URL !== 'undefined' && URL.createObjectURL) ? URL.createObjectURL(blob) : null;
                    const pathParts = path.split('/');
                    const parentFolder = pathParts.length > 2 ? pathParts[pathParts.length - 2] : '';

                    const texObj = {
                        path,
                        name: basename,
                        parentFolder,
                        url,
                        data,
                        blob
                    };
                    modInfo.entityTextures.push(texObj);
                    const baseKey = basename.toLowerCase().replace(/\.png$/i, '');
                    textureMap[baseKey] = texObj;
                    textureMap[basename.toLowerCase()] = texObj;
                    if (parentFolder && !/^(?:entit(?:y|ies)|models?|textures)$/i.test(parentFolder)) {
                        const cleanParent = parentFolder.toLowerCase().replace(/[^a-z0-9_]/g, '_');
                        textureMap[cleanParent] = texObj;
                        textureMap[`${cleanParent}_${baseKey}`] = texObj;
                    }
                }
                // Block Textures
                else if (/assets\/[^/]+\/textures\/(?:block|blocks)\/.*\.png$/i.test(lower)) {
                    const arrayBuffer = await entry.async('arraybuffer');
                    const data = new Uint8Array(arrayBuffer);
                    const blob = (typeof Blob !== 'undefined') ? new Blob([data], { type: 'image/png' }) : null;
                    const url = (blob && typeof URL !== 'undefined' && URL.createObjectURL) ? URL.createObjectURL(blob) : null;
                    modInfo.blockTextures.push({
                        path,
                        name: basename,
                        url,
                        data,
                        blob
                    });
                }
                // Item Textures
                else if (/assets\/[^/]+\/textures\/(?:item|items)\/.*\.png$/i.test(lower)) {
                    const arrayBuffer = await entry.async('arraybuffer');
                    const data = new Uint8Array(arrayBuffer);
                    const blob = (typeof Blob !== 'undefined') ? new Blob([data], { type: 'image/png' }) : null;
                    const url = (blob && typeof URL !== 'undefined' && URL.createObjectURL) ? URL.createObjectURL(blob) : null;
                    modInfo.itemTextures.push({
                        path,
                        name: basename,
                        url,
                        data,
                        blob
                    });
                }
                // Standalone Textures (armor, gui, etc.)
                else if (/\.png$/i.test(lower)) {
                    const arrayBuffer = await entry.async('arraybuffer');
                    const data = new Uint8Array(arrayBuffer);
                    const blob = (typeof Blob !== 'undefined') ? new Blob([data], { type: 'image/png' }) : null;
                    const url = (blob && typeof URL !== 'undefined' && URL.createObjectURL) ? URL.createObjectURL(blob) : null;
                    const isIcon = lower.includes('icon') || basename.toLowerCase() === 'icon.png';
                    modInfo.standaloneTextures.push({
                        path,
                        name: basename,
                        url,
                        data,
                        cat: isIcon ? 'Mod Icon' : 'Standalone'
                    });
                    if (isIcon && !modInfo.iconUrl && url) {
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
                // Tabula Model Archives (.tbl)
                else if (/\.tbl$/i.test(lower) || /assets\/[^/]+\/models\/tabula\/.*\.tbl$/i.test(lower)) {
                    try {
                        const arrayBuffer = await entry.async('arraybuffer');
                        if (typeof JSZip !== 'undefined') {
                            const tblZip = await JSZip.loadAsync(arrayBuffer);
                            const modelEntry = tblZip.file('model.json') || Object.values(tblZip.files).find(f => f.name && f.name.endsWith('.json'));
                            if (modelEntry) {
                                const modelJson = await modelEntry.async('text');
                                const cleanName = basename.replace(/\.tbl$/i, '').toLowerCase();
                                const MC = typeof ModelConverter !== 'undefined' ? ModelConverter : null;
                                if (MC && MC.parseTabula) {
                                    const geo = MC.parseTabula(modelJson, cleanName);
                                    if (geo && geo.bones && geo.bones.length > 0) {
                                        modInfo.geoModels.push({
                                            path,
                                            name: `${cleanName}.geo.json`,
                                            content: JSON.stringify(geo),
                                            geometry: geo
                                        });
                                    }
                                }
                            }
                        }
                    } catch (e) {}
                }
                // GeckoLib / Bedrock Animation JSON
                else if ((/assets\/[^/]+\/animations?\/.*\.json$/i.test(lower) || /\.animations?\.json$/i.test(lower)) &&
                         !/\/(?:book|books|patchouli_books|lang|advancements?|loot_tables?|recipes?)\//i.test(lower)) {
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
                    if (lower.includes('block') || text.includes('FabricBlockSettings') || text.includes('BlockBehaviour.Properties') || text.includes('Block.Properties') || text.includes('extends Block')) {
                        modInfo.blockJavaSources = modInfo.blockJavaSources || [];
                        modInfo.blockJavaSources.push({ path, name: basename, content: text });
                    }
                }
                // Java class models (*.class) & entity/item/block behavior classes
                else if (/\.class$/i.test(lower)) {
                    try {
                        const data = await entry.async('uint8array');
                        if (lower.includes('item') || lower.includes('food') || lower.includes('armor') || lower.includes('weapon') || lower.includes('tool')) {
                            modInfo.itemClasses.push({ path, name: basename, data });
                        }
                        if (lower.includes('block')) {
                            modInfo.blockClasses.push({ path, name: basename, data });
                        }
                        if (lower.includes('render') && (lower.includes('block') || lower.includes('tile'))) {
                            modInfo.blockRenderers = modInfo.blockRenderers || [];
                            modInfo.blockRenderers.push({ path, name: basename, data });
                        }
                        if (lower.includes('model') || lower.includes('entity') || lower.includes('render') || lower.includes('mob') || lower.includes('goal')) {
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
                                    // KoalaModel$Adult -> KoalaModel, so inner pose/age classes match the mob
                                    baseName: basename.replace(/\.class$/i, '').split('$')[0],
                                    variantRank: ModParser.classVariantRank(basename),
                                    geometry: parsedGeo
                                });
                            }
                        }
                    } catch (e) {}
                }
                // Block States (assets/<namespace>/blockstates/*.json)
                else if (/assets\/[^/]+\/blockstates\/.*\.json$/i.test(lower)) {
                    try {
                        const text = await entry.async('text');
                        const json = JSON.parse(text);
                        modInfo.blockStates.push({ path, name: basename, json, content: text });
                    } catch (e) {
                        modInfo.blockStates.push({ path, name: basename });
                    }
                }
                // Block / Item models
                else if (/assets\/[^/]+\/models\/block\/.*\.json$/i.test(lower)) {
                    try {
                        const text = await entry.async('text');
                        const json = JSON.parse(text);
                        modInfo.blockModels.push({ path, name: basename, json, content: text });
                    } catch (e) {
                        modInfo.blockModels.push({ path, name: basename });
                    }
                }
                else if (/assets\/[^/]+\/models\/item\/.*\.json$/i.test(lower)) {
                    try {
                        const text = await entry.async('text');
                        const json = JSON.parse(text);
                        modInfo.itemModels.push({ path, name: basename, json, content: text });
                    } catch (e) {
                        modInfo.itemModels.push({ path, name: basename });
                    }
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
                // Forge Biome Modifiers & Biome Tags (e.g. data/<namespace>/forge/biome_modifier/*.json)
                else if (/data\/[^/]+\/forge\/biome_modifier\/.*\.json$/i.test(lower) || /data\/[^/]+\/tags\/(?:worldgen\/)?biome\/.*\.json$/i.test(lower)) {
                    try {
                        const text = await entry.async('text');
                        const bm = JSON.parse(text);
                        modInfo.biomeModifiers.push({ path, name: basename.replace(/\.json$/i, ''), json: bm });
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
            }));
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

        // Scan for Entity Dimensions from Java bytecode registry classes (Forge DeferredRegister, Fabric FabricEntityTypeBuilder)
        for (const cls of modInfo.entityBehaviorClasses) {
            if (!cls.data || cls.data.byteLength < 30) continue;
            try {
                const u8 = cls.data;
                const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
                if (view.getUint32(0) !== 0xCAFEBABE) continue;

                const cpCount = view.getUint16(8);
                const cp = new Array(cpCount);
                const cpTags = new Uint8Array(cpCount);
                let offset = 10;
                const textDecoder = new TextDecoder('utf-8');
                let hasEntityTypeOrSized = false;

                for (let i = 1; i < cpCount; i++) {
                    const tag = view.getUint8(offset++);
                    cpTags[i] = tag;
                    if (tag === 1) { // Utf8
                        const len = view.getUint16(offset); offset += 2;
                        const str = textDecoder.decode(new Uint8Array(u8.buffer, u8.byteOffset + offset, len));
                        cp[i] = str;
                        offset += len;
                        if (str === 'm_20699_' || str === 'sized' || str === 'EntityDimensions' || str === 'registerEntity') {
                            hasEntityTypeOrSized = true;
                        }
                    } else if (tag === 3) {
                        cp[i] = view.getInt32(offset); offset += 4;
                    } else if (tag === 4) {
                        cp[i] = view.getFloat32(offset); offset += 4;
                    } else if (tag === 5 || tag === 6) {
                        offset += 8; i++;
                    } else if (tag === 7 || tag === 8) {
                        cp[i] = view.getUint16(offset); offset += 2;
                    } else if (tag >= 9 && tag <= 12) {
                        cp[i] = [view.getUint16(offset), view.getUint16(offset + 2)]; offset += 4;
                    } else if (tag === 15) { offset += 3; }
                    else if (tag === 16 || tag === 19 || tag === 20) { offset += 2; }
                    else if (tag === 17 || tag === 18) { offset += 4; }
                }

                if (!hasEntityTypeOrSized) continue;

                const resolveMethod = mIdx => {
                    const arr = cp[mIdx];
                    if (!arr || !Array.isArray(arr)) return { name: '' };
                    const nat = cp[arr[1]];
                    return { name: nat ? (cp[nat[0]] || '') : '' };
                };

                offset += 6; // access, thisClass, superClass
                const ifCount = view.getUint16(offset); offset += 2 + ifCount * 2;
                const fCount = view.getUint16(offset); offset += 2;
                for (let f = 0; f < fCount; f++) {
                    offset += 6;
                    const ac = view.getUint16(offset); offset += 2;
                    for (let a = 0; a < ac; a++) { offset += 2; const l = view.getUint32(offset); offset += 4 + l; }
                }

                const mCount = view.getUint16(offset); offset += 2;
                for (let m = 0; m < mCount; m++) {
                    offset += 6;
                    const ac = view.getUint16(offset); offset += 2;
                    for (let a = 0; a < ac; a++) {
                        const aName = cp[view.getUint16(offset)] || ''; offset += 2;
                        const aLen = view.getUint32(offset); offset += 4;
                        if (aName === 'Code') {
                            offset += 4;
                            const codeLen = view.getUint32(offset); offset += 4;
                            const code = new Uint8Array(u8.buffer, u8.byteOffset + offset, codeLen);
                            offset += codeLen;
                            const exLen = view.getUint16(offset); offset += 2 + exLen * 8;
                            const subAc = view.getUint16(offset); offset += 2;
                            for (let sa = 0; sa < subAc; sa++) { offset += 2; const sl = view.getUint32(offset); offset += 4 + sl; }

                            let lastW = null, lastH = null;
                            const stack = [];
                            for (let pc = 0; pc < code.length; pc++) {
                                const op = code[pc];
                                if (op === 0x12) {
                                    const idx = code[++pc];
                                    stack.push(cpTags[idx] === 8 ? cp[cp[idx]] : cp[idx]);
                                } else if (op === 0x13) {
                                    const idx = (code[++pc] << 8) | code[++pc];
                                    stack.push(cpTags[idx] === 8 ? cp[cp[idx]] : cp[idx]);
                                } else if (op === 0x0b || op === 0x0c || op === 0x0d) {
                                    stack.push(op - 0x0b);
                                } else if (op === 0xb6 || op === 0xb8) {
                                    const mIdx = (code[++pc] << 8) | code[++pc];
                                    const method = resolveMethod(mIdx);
                                    if (method.name === 'm_20699_' || method.name === 'sized') {
                                        const h = stack.pop();
                                        const w = stack.pop();
                                        if (typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0) {
                                            lastW = Math.round(w * 100) / 100;
                                            lastH = Math.round(h * 100) / 100;
                                        }
                                    } else if (method.name === 'registerEntity' || method.name === 'register' || method.name === 'build') {
                                        let entId = null;
                                        while (stack.length > 0) {
                                            const top = stack.pop();
                                            if (typeof top === 'string' && /^[a-z0-9_]+$/.test(top)) {
                                                entId = top.toLowerCase();
                                                break;
                                            }
                                        }
                                        if (entId && lastW !== null && lastH !== null) {
                                            entityDimensions[entId] = { width: lastW, height: lastH };
                                            lastW = null; lastH = null;
                                        }
                                    }
                                }
                            }
                        } else {
                            offset += aLen;
                        }
                    }
                }
            } catch (e) {}
        }

        // 4. Synthesize Entities from the mod's real entity registry (lang keys, spawn eggs, loot tables),
        //    then attach the best-matching texture, model and animation to each one by name score.
        onProgress({ phase: 'entities', message: 'Building entity catalog...' });
        await new Promise(r => setTimeout(r, 0));
        const entityRegistry = this.buildEntityCatalog(modInfo, entityDimensions);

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
                let detectedAttributes = null;
                let detectedDimensions = null;
                let detectedNavigation = null;
                let detectedInterfaces = [];

                // 1. Best matching Java source file (ranked, never "first substring hit")
                const nameKeys = [cleanId, targetMob, ent.name || ''].filter(Boolean);
                const rank = (list, nameOf) => (list || [])
                    .map(e => ({ e, s: Math.max(...nameKeys.map(k => ModParser.nameScore(k, nameOf(e)))) }))
                    .filter(x => x.s >= 70)
                    .sort((x, y) => y.s - x.s)
                    .map(x => x.e);
                for (const src of rank(modInfo.entityBehaviorSources, x => x.name)) {
                    const parsed = BehaviorAnalyzer.parseJavaSource(src.content);
                    if (parsed && parsed.length > 0) {
                        matchedGoals.push(...parsed);
                        if (parsed.attributes && Object.keys(parsed.attributes).length > 0) {
                            detectedAttributes = Object.assign({}, parsed.attributes);
                        }
                        break;
                    }
                }

                // 2. Best matching Java bytecode class (.class)
                if (matchedGoals.length === 0 || !detectedAttributes || !detectedSuperClass) {
                    const BA = typeof BehaviorAnalyzer !== 'undefined' ? (BehaviorAnalyzer.BehaviorAnalyzer || BehaviorAnalyzer) : null;
                    const ranked = rank(modInfo.entityBehaviorClasses, x => x.name.split('$')[0]).slice(0, 3);
                    for (const cls of ranked) {
                        try {
                            const parsed = BA && BA.parseClassBytecode ? BA.parseClassBytecode(cls.data) : null;
                            if (!parsed) continue;
                            if (parsed.superClass && !detectedSuperClass) detectedSuperClass = parsed.superClass;
                            if (Array.isArray(parsed.interfaces)) detectedInterfaces.push(...parsed.interfaces);
                            if (parsed.hasFlyingNavigation) detectedNavigation = 'flying';
                            else if (parsed.hasWaterNavigation && !detectedNavigation) detectedNavigation = 'aquatic';
                            if (parsed.attributes && Object.keys(parsed.attributes).length > 0) {
                                if (!detectedAttributes) detectedAttributes = {};
                                Object.assign(detectedAttributes, parsed.attributes);
                            }
                            if (parsed.dimensions) detectedDimensions = parsed.dimensions;
                            if (matchedGoals.length === 0 && parsed.length > 0) matchedGoals.push(...parsed);
                            // the best ranked class is authoritative; extra classes only fill gaps
                            if (detectedSuperClass && matchedGoals.length) break;
                        } catch (e) {}
                    }
                }

                // 3. Mod superclass inheritance (e.g. EagleEntity -> AbstractPreyBirdEntity)
                if (detectedSuperClass) {
                    const superSimple = detectedSuperClass.split('/').pop().split('$').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
                    const modSuperCls = modInfo.entityBehaviorClasses.find(c => {
                        const cn = c.name.toLowerCase().replace(/\.class$/i, '').replace(/[^a-z0-9]/g, '');
                        return cn === superSimple;
                    });
                    if (modSuperCls) {
                        try {
                            const BA = typeof BehaviorAnalyzer !== 'undefined' ? (BehaviorAnalyzer.BehaviorAnalyzer || BehaviorAnalyzer) : null;
                            const superGoals = BA && BA.parseClassBytecode ? BA.parseClassBytecode(modSuperCls.data) : null;
                            if (superGoals) {
                                if (superGoals.hasFlyingNavigation) detectedNavigation = 'flying';
                                else if (superGoals.hasWaterNavigation && !detectedNavigation) detectedNavigation = 'aquatic';
                                if (superGoals.interfaces && Array.isArray(superGoals.interfaces)) {
                                    detectedInterfaces.push(...superGoals.interfaces);
                                }
                                if (superGoals.attributes) {
                                    if (!detectedAttributes) detectedAttributes = {};
                                    for (const [k, v] of Object.entries(superGoals.attributes)) {
                                        if (detectedAttributes[k] === undefined) detectedAttributes[k] = v;
                                    }
                                }
                                if (superGoals.dimensions && !detectedDimensions) {
                                    detectedDimensions = superGoals.dimensions;
                                }
                                if (superGoals.length > 0) {
                                    for (const sg of superGoals) {
                                        if (!matchedGoals.some(g => g.goalClass === sg.goalClass || (g.bedrockComponent && g.bedrockComponent === sg.bedrockComponent))) {
                                            matchedGoals.push(sg);
                                        }
                                    }
                                }
                            }
                        } catch (e) {}
                    }
                }

                // 4. Inherit vanilla mob behaviors if entity extends a vanilla mob
                let finalComponents = {};
                const BA = typeof BehaviorAnalyzer !== 'undefined' ? (BehaviorAnalyzer.BehaviorAnalyzer || BehaviorAnalyzer) : null;
                if (detectedSuperClass && BA && BA.getVanillaMobGoals) {
                    const vanillaGoals = BA.getVanillaMobGoals(detectedSuperClass);
                    if (vanillaGoals) Object.assign(finalComponents, vanillaGoals);
                }
                if (Object.keys(finalComponents).length === 0 && ent.vanillaMob && BA && BA.getVanillaMobGoals) {
                    const vanillaGoals = BA.getVanillaMobGoals(ent.vanillaMob);
                    if (vanillaGoals) Object.assign(finalComponents, vanillaGoals);
                }

                // If entity defined custom goals in its own class, merge them on top of the inherited goals
                if (matchedGoals.length > 0 && BA && BA.convertGoalsToBedrockComponents) {
                    const customComps = BA.convertGoalsToBedrockComponents(matchedGoals);
                    Object.assign(finalComponents, customComps);
                }

                // 5. Apply extracted attributes (speed, health, attack, followRange, knockback) to entity
                if (detectedAttributes) {
                    ent.attributes = detectedAttributes;
                    if (detectedAttributes.speed !== undefined) ent.walkSpeed = detectedAttributes.speed;
                    if (detectedAttributes.health !== undefined) ent.health = detectedAttributes.health;
                    if (detectedAttributes.attack !== undefined) ent.attackDamage = detectedAttributes.attack;
                    if (detectedAttributes.followRange !== undefined) ent.followRange = detectedAttributes.followRange;
                    if (detectedAttributes.knockback !== undefined) ent.knockback = detectedAttributes.knockback;
                }
                if (detectedDimensions) {
                    ent.collision_width = detectedDimensions.width;
                    ent.collision_height = detectedDimensions.height;
                    ent.dimensions = { width: detectedDimensions.width, height: detectedDimensions.height };
                } else if (!ent.dimensions && (entityDimensions[cleanId] || entityDimensions[idAlpha])) {
                    const d = entityDimensions[cleanId] || entityDimensions[idAlpha];
                    ent.collision_width = d.width;
                    ent.collision_height = d.height;
                    ent.dimensions = { width: d.width, height: d.height };
                }

                ent.forgeGoals = matchedGoals || [];
                ent.aiGoals = matchedGoals || [];
                ent.behaviorComponents = finalComponents || {};

                // Modular bytecode-driven archetype determination for ALL mods:
                let arch = null;

                // Priority 1: Direct navigation or move controller from Java bytecode
                if (detectedNavigation === 'flying') arch = 'flying';
                else if (detectedNavigation === 'aquatic') arch = 'aquatic';
                else if (detectedNavigation === 'amphibious') arch = 'amphibious';

                // Priority 1b: the mod's own base class usually says it (ComplexMobAquatic, AbstractFlyingMob...)
                if (!arch && detectedSuperClass) {
                    const sn = detectedSuperClass.split('/').pop().toLowerCase();
                    if (/amphibi|semiaquatic/.test(sn)) arch = 'amphibious';
                    else if (/aquatic|fish|swimming|watermob|wateranimal/.test(sn)) arch = 'aquatic';
                    else if (/flying|flier|flyer|bird(?!.*terrestrial)/.test(sn)) arch = 'flying';
                }

                // Priority 2: Flight or swim behavior components
                if (!arch) {
                    if (finalComponents['minecraft:behavior.move_to_land'] && finalComponents['minecraft:behavior.move_to_water']) {
                        arch = 'amphibious';
                    } else if (finalComponents['minecraft:behavior.random_hover'] || finalComponents['minecraft:behavior.circle_around_anchor'] || finalComponents['minecraft:behavior.swoop_attack']) {
                        arch = 'flying';
                    } else if ((finalComponents['minecraft:behavior.random_swim'] || finalComponents['minecraft:behavior.swim_idle']) &&
                               !finalComponents['minecraft:behavior.random_stroll']) {
                        // a mob that also wanders on land only *can* swim (SmartSwimGoal etc.); it is not a fish
                        arch = 'aquatic';
                    }
                }

                // Priority 3: Minecraft Java superclass hierarchy
                if (!arch && detectedSuperClass) {
                    const sc = detectedSuperClass.toLowerCase();
                    if (sc.includes('wateranimal') || sc.includes('watermob') || sc.includes('abstractfish') || sc.includes('schoolingfish') || sc.includes('dolphin') || sc.includes('squid')) {
                        arch = 'aquatic';
                    } else if (sc.includes('flyingmob') || sc.includes('flyinganimal')) {
                        arch = 'flying';
                    } else if (sc.includes('monster') || sc.includes('enemy')) {
                        arch = 'hostile';
                    }
                }

                // Priority 4: Java interfaces (ISemiAquatic, NeutralMob, FlyingAnimal, Enemy)
                if (!arch && detectedInterfaces.length > 0) {
                    for (const iface of detectedInterfaces) {
                        const il = iface.toLowerCase();
                        if (il.includes('semiaquatic')) { arch = 'amphibious'; break; }
                        if (il.includes('neutralmob')) { arch = 'neutral'; break; }
                        if (il.includes('flyinganimal')) { arch = 'flying'; break; }
                        if (il.includes('enemy')) { arch = 'hostile'; break; }
                    }
                }

                // Priority 5: Flying attributes
                if (!arch && (ent.flyingSpeed || (detectedAttributes && detectedAttributes.flyingSpeed))) {
                    arch = 'flying';
                }

                // Priority 6: Combat / Defensive behavior profile
                if (!arch) {
                    const hasAttack = !!(finalComponents['minecraft:behavior.melee_attack'] || finalComponents['minecraft:behavior.ranged_attack'] || (detectedAttributes && detectedAttributes.attack > 0));
                    const hasTarget = !!finalComponents['minecraft:behavior.nearest_attackable_target'];
                    const hasPanic = !!finalComponents['minecraft:behavior.panic'];
                    // animals that breed or follow parents defend themselves but are not monsters
                    const isAnimal = !!((detectedSuperClass && /animal/i.test(detectedSuperClass)) ||
                        finalComponents['minecraft:behavior.breed'] || finalComponents['minecraft:behavior.follow_parent'] ||
                        finalComponents['minecraft:behavior.tempt']);

                    if (hasAttack && hasTarget) {
                        arch = (hasPanic || isAnimal) ? 'neutral' : 'hostile';
                    } else if (hasAttack && (finalComponents['minecraft:behavior.hurt_by_target'] || isAnimal)) {
                        arch = 'neutral';
                    }
                }

                if (arch) {
                    ent.archetype = arch;
                }
            }
        }

        modInfo.entities = Object.values(entityRegistry);

        // Pass 5.5: Match & Attach Entity Loot Tables & Drops
        for (const ent of modInfo.entities) {
            const entId = (ent.id || '').toLowerCase();
            const cleanNoMod = (modInfo.modId && entId.startsWith(modInfo.modId.toLowerCase() + '_'))
                ? entId.substring(modInfo.modId.length + 1)
                : entId;
            const matchedLoot = (modInfo.entityLootTables || []).find(lt => {
                const ltName = lt.name.toLowerCase();
                const ltPath = lt.path ? lt.path.toLowerCase() : '';
                return ltName === entId || ltName === cleanNoMod ||
                       ltPath.endsWith(`/${entId}.json`) ||
                       ltPath.endsWith(`/${cleanNoMod}.json`) ||
                       ltPath.endsWith(`/${entId}_female.json`) ||
                       ltPath.endsWith(`/${cleanNoMod}_female.json`) ||
                       (entId.includes('dragon') && ltPath.includes(cleanNoMod));
            });

            if (matchedLoot) {
                ent.lootTable = matchedLoot.json;
                ent.lootTableId = matchedLoot.name;
                ent.lootTablePath = matchedLoot.path;
                ent.lootDrops = ModParser.summarizeLootDrops(matchedLoot.json, modInfo.modId);
            }
        }

        // Pass 5.6: Determine & Attach Entity Spawn Rules & Biomes
        for (const ent of modInfo.entities) {
            const spawnRule = ModParser.determineEntitySpawnRule(ent, modInfo);
            ent.spawnRule = spawnRule;
            ent.biomes = spawnRule.biomes;
            ent.spawnPlacement = spawnRule.placement;
        }

        // Pass 6: Extract and convert all custom Blocks (3D models, behaviors, materials)
        onProgress({ phase: 'blocks', message: 'Analyzing & converting mod blocks and 3D models...' });
        await new Promise(r => setTimeout(r, 0));
        modInfo.blocks = this.parseBlocks(modInfo, zip);

        // Pass 7: Extract and convert all Forge, Fabric, and NeoForge Items (including 3D items and block items)
        onProgress({ phase: 'items', message: 'Analyzing & converting mod items, 3D items, and food properties...' });
        await new Promise(r => setTimeout(r, 0));
        modInfo.items = this.parseItems(modInfo, zip);

        onProgress({ phase: 'complete', message: `Found ${modInfo.entities.length} entities, ${modInfo.items.length} items, ${modInfo.blocks.length} blocks, and ${modInfo.entityTextures.length} textures!` });
        return modInfo;
    }

    // ------------------------------------------------------------------
    // Name matching helpers (shared by entity, block and item discovery)
    // ------------------------------------------------------------------

    /** Lower-case alphanumeric form of a file / class / id name, without extensions. */
    static normName(s) {
        return String(s || '')
            .toLowerCase()
            .replace(/\.(png|json|class|java|tbl)$/i, '')
            .replace(/\.(geo|animation|animations)$/i, '')
            .replace(/[^a-z0-9]/g, '');
    }

    /** Strips common Java naming affixes such as ModelBison, BisonModel, EntityBison, RenderBison. */
    static stripAffixes(n) {
        let s = n;
        for (let i = 0; i < 2; i++) {
            s = s.replace(/^(model|entity|render|renderer|layer|geo)/, '')
                 .replace(/(model|entity|renderer|render|layer|geo|java|bedrock)$/, '');
        }
        return s;
    }

    /**
     * Scores how well a candidate file/class name matches an id (0-100).
     * 100 = exact, 60-90 = one is a prefix of the other, 0 = no match.
     * Short names (< 4 chars) only match exactly, which avoids "fly" matching "flying_fish".
     */
    static nameScore(id, candidate) {
        const a = String(id || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const raw = this.normName(candidate);
        const b = this.stripAffixes(raw);
        if (!a || !b) return 0;
        if (a === b || a === raw) return 100;
        // token-order independent match (large_antlers vs antlers_large)
        const ta = String(id).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).sort().join('');
        const tb = String(candidate).toLowerCase().replace(/\.[a-z.]+$/, '').split(/[^a-z0-9]+/).filter(Boolean).sort().join('');
        if (ta && ta === tb) return 92;
        if (b.length >= 4 && a.startsWith(b)) {
            // "crocodile_egg" is a different entity than "crocodile": never borrow its model/texture
            if (/^(egg|eggs|shot|spit|rocket|grapple|projectile|ball|part|seat|arrow|dart|cloud|lasso|bullet|bomb|item)/.test(a.slice(b.length))) return 0;
            return 60 + Math.round(30 * b.length / a.length);
        }
        if (a.length >= 4 && b.startsWith(a)) return 50 + Math.round(30 * a.length / b.length);
        // "helicopter" vs "villager_helicopter": the candidate adds a qualifier in front of the id
        if (a.length >= 5 && b.endsWith(a)) return 60 + Math.round(25 * a.length / b.length);
        return 0;
    }

    /** Picks the highest scoring entry from a list. Ties keep the earlier (preferred) source. */
    static bestMatch(id, list, nameOf, minScore = 60) {
        let best = null;
        let bestScore = minScore - 1;
        for (const entry of list || []) {
            const s = this.nameScore(id, nameOf(entry));
            if (s > bestScore) { best = entry; bestScore = s; }
        }
        return best ? { entry: best, score: bestScore } : null;
    }

    /**
     * Inner model classes are poses or ages of one mob (Model$Adult, Model$Child, Model$Adult$Sitting,
     * Model$Flying). Lower rank = better default pose for Bedrock.
     */
    /** "?v=N" from the page's own mod-parser.js tag (index.html), reused for the worker scripts. */
    static assetQuery() {
        try {
            const tag = typeof document !== 'undefined' && document.querySelector('script[src*="mod-parser.js"]');
            const m = tag && tag.getAttribute('src').match(/\?v=[\w.-]+/);
            return m ? m[0] : '';
        } catch (e) { return ''; }
    }

    static classVariantRank(name) {
        const parts = String(name).replace(/\.class$/i, '').split('$').slice(1).map(p => p.toLowerCase());
        if (!parts.length) return 1;
        let r = 0;
        for (const p of parts) {
            if (/^\d+$/.test(p)) return 99; // anonymous class
            if (/^(adult|default|normal|main|base)/.test(p)) r += 0;
            else if (/^(adultmale|male|adultfemale|female)|(male|female|adult)$/.test(p)) r += 1;
            else if (/sit|sleep|lay|lying|rest|stand|swim|fly|flying|child|baby|tadpole|young|juvenile|egg/.test(p)) r += 6;
            else r += 3;
        }
        return r;
    }

    /**
     * Best compiled model class for an entity: name score first, then the default pose.
     * Names tried: the outer class (KoalaModel), the full name, the outer class without the mod prefix
     * (ZawaCodModel -> CodModel) and each inner class without age/pose words (FrogBaseModel$TreeFrogAdult -> TreeFrog).
     */
    static bestClassModel(id, list, modId = '', textureName = '') {
        const tn = String(textureName || '').toLowerCase();
        const sex = /female/.test(tn) ? 'female' : /(^|_)male/.test(tn) ? 'male' : '';
        const prefix = String(modId || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const POSE = /(adult|child|baby|male|female|sitting|standing|flying|swimming|sleeping|default)+$/i;
        let best = null, bestScore = 64, bestRank = Infinity;
        for (const c of list || []) {
            const full = c.className || '';
            const parts = full.split('$');
            const names = [c.baseName || parts[0], full];
            if (prefix && parts[0].toLowerCase().startsWith(prefix) && parts[0].length > prefix.length + 2) names.push(parts[0].slice(prefix.length));
            for (const inner of parts.slice(1)) {
                const n = inner.replace(POSE, '');
                if (n.length >= 3 && !/^\d+$/.test(n)) names.push(n);
            }
            let s = 0;
            for (const n of names) s = Math.max(s, this.nameScore(id, n));
            let r = c.variantRank != null ? c.variantRank : 1;
            const cl = full.toLowerCase();
            if (sex && (sex === 'female' ? /female/.test(cl) : /male/.test(cl) && !/female/.test(cl))) r -= 0.5;
            if (s > bestScore || (s === bestScore && r < bestRank)) { best = c; bestScore = s; bestRank = r; }
        }
        return best ? { entry: best, score: bestScore } : null;
    }

    static titleCase(id) {
        return String(id || '').replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    }

    /** Small deterministic colour pair for spawn eggs, so every mob gets a distinct egg. */
    static eggColorsFor(id) {
        let h = 0;
        for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        const hsl = (hue, s, l) => {
            const k = n => (n + hue / 30) % 12;
            const a = s * Math.min(l, 1 - l);
            const f = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
            return '#' + [f(0), f(8), f(4)].map(v => v.toString(16).padStart(2, '0')).join('');
        };
        const hue = h % 360;
        return { primary: hsl(hue, 0.45, 0.42), secondary: hsl((hue + 150) % 360, 0.55, 0.62) };
    }

    // Texture name suffixes that are render layers, not the mob's base skin.
    static get OVERLAY_SUFFIX() {
        return /(?:^|_)(eyes?|glow|glowing|overlay|emissive|e|layer|saddle|saddled|armou?r|collar|harness|outline|lights?|marking|markings|pattern|spots|decor|chest|chested|bridle|tassel|tassels|ribbon|band|cape|hat|crown|hood|mask)$/;
    }
    // Suffixes that describe a state of the same mob (baby, sleeping, ...), used as low-priority textures.
    static get STATE_SUFFIX() {
        return /(?:^|_)(baby|child|young|sleeping|sleep|angry|tame|tamed|shiny|sheared|shedding|blood|bloody|spit|moss|mossy|open|closed|attack|attacking|fly|flying|dead|hurt|charged|transforming|pressurized|depressurized|snowy|wet|dry|fat|thin|old)$/;
    }

    /**
     * Builds the entity catalog. Candidate ids come from the mod's registry data
     * (entity.<ns>.<id> lang keys, spawn egg items, entity loot tables) and each id is
     * matched to its texture, model and animation by score, never by "first substring hit".
     */
    static buildEntityCatalog(modInfo, entityDimensions = {}) {
        const registry = {};
        const namespaces = new Set([String(modInfo.modId || '').toLowerCase()]);
        for (const t of modInfo.entityTextures) {
            const m = t.path.match(/assets\/([^/]+)\//i);
            if (m) namespaces.add(m[1].toLowerCase());
        }
        namespaces.delete('');
        namespaces.delete('minecraft');

        // --- 1. Candidate ids from registry data -------------------------------------------
        const candidates = new Map(); // id -> { source, name }
        const addCandidate = (id, source, name) => {
            const clean = String(id || '').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '');
            if (!clean || candidates.has(clean)) return;
            candidates.set(clean, { source, name: name || '' });
        };
        for (const [k, v] of Object.entries(modInfo.translations)) {
            const m = k.match(/^entity\.([a-z0-9_.-]+?)\.([a-z0-9_]+)$/i);
            if (m && namespaces.has(m[1].toLowerCase())) addCandidate(m[2], 'lang', v);
        }
        for (const im of modInfo.itemModels) {
            const n = im.name.replace(/\.json$/i, '').toLowerCase();
            const m = n.match(/^(.+)_spawn_egg$/) || n.match(/^spawn_egg_(.+)$/);
            if (m) addCandidate(m[1], 'spawn_egg');
        }

        const texList = modInfo.entityTextures.filter(t => !/[/\\]carpet[/\\]/i.test(t.path));
        const texBase = t => t.name.replace(/\.png$/i, '').toLowerCase();

        const scoreTexture = (id, t) => {
            const base = texBase(t);
            const parent = String(t.parentFolder || '').toLowerCase();
            let s = this.nameScore(id, base);
            const parentScore = (parent && !/^(entity|entities|mob|mobs|models?|textures)$/.test(parent))
                ? this.nameScore(id, parent) : 0;
            if (parentScore >= 90) s = Math.max(s, parentScore - 5);
            if (s <= 0) return 0;
            const rest = base.startsWith(id) ? base.slice(id.length) : base;
            if (this.OVERLAY_SUFFIX.test(rest || base)) s -= 40;
            else if (this.STATE_SUFFIX.test(rest || base)) s -= 15;
            return s;
        };
        const findTexture = id => {
            let best = null, bestScore = 59, bestLen = Infinity;
            for (const t of texList) {
                const s = scoreTexture(id, t);
                const len = t.name.length;
                if (s > bestScore || (s === bestScore && len < bestLen)) { best = t; bestScore = s; bestLen = len; }
            }
            return best ? { tex: best, score: bestScore } : null;
        };

        // loot tables only add an entity when a texture or model clearly belongs to it
        for (const lt of modInfo.entityLootTables) {
            const id = lt.name.toLowerCase();
            if (candidates.has(id)) continue;
            // catfish_large / guster_red are variants of an already known entity
            if ([...candidates.keys()].some(c => id.startsWith(c + '_'))) continue;
            const t = findTexture(id);
            if (t && t.score >= 85) addCandidate(id, 'loot_table');
        }

        // Fallbacks for mods without registry data: GeckoLib models, then grouped textures
        if (candidates.size === 0) {
            for (const gm of modInfo.geoModels) addCandidate(this.normName(gm.name.replace(/\.geo\.json$/i, '')) && gm.name.replace(/\.geo\.json$/i, '').replace(/\.json$/i, ''), 'geo_model');
        }
        if (candidates.size === 0) {
            for (const t of texList) {
                const base = texBase(t);
                if (this.OVERLAY_SUFFIX.test(base) || this.STATE_SUFFIX.test(base)) continue;
                const parent = String(t.parentFolder || '').toLowerCase();
                const id = (parent && !/^(entity|entities|mob|mobs|models?|textures)$/.test(parent)) ? parent : base.replace(/_\d+$/, '');
                addCandidate(id, 'texture');
            }
        }

        // --- 2. Resolve assets for each candidate ---------------------------------------------
        const MC = typeof ModelConverter !== 'undefined' ? ModelConverter : _MC;
        const BG = typeof BedrockGenerator !== 'undefined' ? BedrockGenerator : null;
        const isProjectileId = id => /(?:^|_)(arrow|dart|bolt|projectile|spit|bullet|shot|fireball|ball|bomb|echo|bubble|shuriken|spear|harpoon|orb|missile|potion|egg|lasso|grapple|rocket)$/.test(id);
        const isPartId = id => /(?:^|_)(part|segment|seat|hitbox|dummy|fake|marker)$/.test(id);

        const candidateIds = [...candidates.keys()];
        for (const [id, cand] of candidates) {
            let texHit = findTexture(id);
            // hippo_common / rhino_black are species variants registered as lang keys of one entity:
            // without a texture of their own they would only become placeholder duplicates.
            const parentId = candidateIds.find(c => c !== id && id.startsWith(c + '_'));
            if (parentId && !(texHit && texHit.score >= 90)) continue;

            // Model: GeckoLib/Tabula geo > compiled class > java source
            let geometry = null, modelSource = '', modelScore = 0;
            const geoHit = this.bestMatch(id, modInfo.geoModels, g => g.name.replace(/\.geo\.json$/i, ''), 70);
            const classHit = this.bestClassModel(id, modInfo.classModels, modInfo.modId, texHit && texHit.tex && texHit.tex.name);
            const javaHit = this.bestMatch(id, modInfo.javaModels, j => j.name, 70);
            if (geoHit && (!classHit || geoHit.score >= classHit.score)) {
                try {
                    geometry = geoHit.entry.geometry || MC.parseBedrockOrGecko(geoHit.entry.content);
                    modelSource = 'GeckoLib / Bedrock geometry';
                    modelScore = geoHit.score;
                } catch (e) { geometry = null; }
            }
            if (!geometry && classHit) {
                geometry = classHit.entry.geometry;
                modelSource = 'Java bytecode model';
                modelScore = classHit.score;
            }
            if (!geometry && javaHit) {
                try {
                    geometry = MC.parseJava(javaHit.entry.content, id);
                    if (geometry && geometry.bones && geometry.bones.length) {
                        modelSource = 'Java source model';
                        modelScore = javaHit.score;
                    } else geometry = null;
                } catch (e) { geometry = null; }
            }

            // The model file often names the texture folder (villager_helicopter.geo.json -> textures/entity/villager_helicopter/)
            const modelName = modelSource.startsWith('GeckoLib') ? geoHit.entry.name.replace(/\.geo\.json$/i, '').replace(/\.json$/i, '')
                : modelSource === 'Java bytecode model' ? classHit.entry.className : '';
            if (modelName && !(texHit && texHit.score >= 85)) {
                const mn = this.stripAffixes(this.normName(modelName));
                const linked = texList.filter(t => {
                    const base = texBase(t);
                    if (this.OVERLAY_SUFFIX.test(base)) return false;
                    return this.normName(t.parentFolder || '') === mn || this.normName(base) === mn;
                }).sort((x, y) => x.name.length - y.name.length)[0];
                if (linked) texHit = { tex: linked, score: 80 };
            }
            const tex = texHit ? texHit.tex : null;

            // Skip registry entries that have neither a texture nor a model (multipart hitboxes etc.)
            if (!tex && !geometry) continue;
            if (isPartId(id) && !(texHit && texHit.score >= 90)) continue;

            const hasModel = !!geometry;
            if (!geometry) {
                geometry = this.createModelForMob(id, id);
                modelSource = 'Placeholder model';
            } else {
                geometry = JSON.parse(JSON.stringify(geometry));
            }
            geometry.identifier = `geometry.${id}`;

            const dim = entityDimensions[id] || entityDimensions[id.replace(/_/g, '')];
            if (dim) {
                geometry.collision_width = dim.width;
                geometry.collision_height = dim.height;
            }

            // Animations: GeckoLib animation JSON or Java AnimationDefinition with a matching name
            let animations = null;
            const animHit = this.bestMatch(id, modInfo.animationFiles, a => a.name.replace(/\.animations?\.json$/i, '').replace(/\.json$/i, ''), 70);
            if (animHit) {
                try { animations = MC.convertAnimationToBedrock(animHit.entry.content, id); } catch (e) { animations = null; }
            }
            if (!animations) {
                const jaHit = this.bestMatch(id, modInfo.javaAnimations, a => a.name.replace(/animations?\.java$/i, '').replace(/\.java$/i, ''), 70);
                if (jaHit) {
                    try { animations = MC.convertAnimationToBedrock(jaHit.entry.content, id); } catch (e) { animations = null; }
                }
            }
            if (animations && (!animations.animations || Object.keys(animations.animations).length === 0)) animations = null;

            // Skin variants: crocodile_0 / crocodile_1, banana_slug/banana_slug_2, ...
            const variants = [];
            if (tex) {
                const base = texBase(tex);
                const stem = base.replace(/_?\d+$/, '');
                for (const t of texList) {
                    if (t === tex) continue;
                    const b = texBase(t);
                    const sameFolder = t.parentFolder && t.parentFolder === tex.parentFolder;
                    const m = b.match(/^(.*?)_?(\d+)$/);
                    if (m && m[1] === stem && (sameFolder || t.path.replace(/[^/]+$/, '') === tex.path.replace(/[^/]+$/, ''))) {
                        variants.push(t);
                    }
                }
                variants.sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }));
            }

            const name = modInfo.translations[`entity.${modInfo.modId}.${id}`] || cand.name || this.titleCase(id);
            const archetype = BG ? BG.detectMobArchetype(id, name) : 'passive';

            registry[id] = {
                id,
                name,
                modid: modInfo.modId || 'convertedmod',
                source: cand.source,
                archetype,
                texturePath: tex ? tex.path : `textures/entity/${id}.png`,
                textureUrl: tex ? tex.url : null,
                textureData: tex ? tex.data : null,
                textureName: tex ? tex.name : `${id}.png`,
                textureScore: texHit ? texHit.score : 0,
                variants: variants.length ? [tex, ...variants].map(t => ({ name: t.name, path: t.path, url: t.url, data: t.data })) : [],
                modelSource,
                modelScore,
                geometry,
                hasModel,
                animations,
                hasAnimation: !!animations,
                isProjectile: isProjectileId(id),
                spawnEggColors: this.eggColorsFor(id)
            };
        }

        // Missing textures get a generated placeholder so the add-on still loads
        for (const ent of Object.values(registry)) {
            if (!ent.textureData) {
                ent.textureData = this.generatePlaceholderPng(64, ent.spawnEggColors.primary);
                ent.textureUrl = null;
                ent.texturePlaceholder = true;
            }
        }
        return registry;
    }

    /**
     * Extracts a concise, human-readable summary of drops from a Java or Bedrock loot table JSON.
     */
    static summarizeLootDrops(lootJson, modId) {
        const drops = [];
        if (!lootJson || !Array.isArray(lootJson.pools)) return drops;

        for (const pool of lootJson.pools) {
            let conditionText = '';
            let playerKillOnly = false;
            let chance = 1.0;
            let lootingBonus = 0;

            if (Array.isArray(pool.conditions)) {
                for (const cond of pool.conditions) {
                    const c = (cond.condition || '').replace(/^minecraft:/, '');
                    if (c === 'killed_by_player') {
                        conditionText = 'Player Kill Only';
                        playerKillOnly = true;
                    } else if (c === 'random_chance') {
                        chance = cond.chance != null ? cond.chance : 1.0;
                        conditionText = `${Math.round(chance * 100)}% Chance`;
                    } else if (c === 'random_chance_with_looting') {
                        chance = cond.chance != null ? cond.chance : 1.0;
                        lootingBonus = cond.looting_multiplier != null ? cond.looting_multiplier : 0.1;
                        conditionText = `${Math.round(chance * 100)}% (+${Math.round(lootingBonus * 100)}% Looting)`;
                    }
                }
            }

            if (Array.isArray(pool.entries)) {
                for (const entry of pool.entries) {
                    const rawType = (entry.type || '').replace(/^minecraft:/, '');
                    if (rawType === 'empty') continue;

                    const rawName = entry.name || entry.item || 'Unknown Item';
                    let min = 1, max = 1;
                    if (Array.isArray(entry.functions)) {
                        for (const fn of entry.functions) {
                            const fnType = (fn.function || '').replace(/^minecraft:/, '');
                            if (fnType === 'set_count') {
                                if (typeof fn.count === 'number') { min = fn.count; max = fn.count; }
                                else if (fn.count && typeof fn.count.min === 'number') { min = fn.count.min; max = fn.count.max; }
                            }
                        }
                    }
                    const cleanName = rawName.split(':').pop().replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
                    drops.push({
                        item: rawName,
                        cleanName,
                        count: min === max ? `${min}` : `${min}-${max}`,
                        min,
                        max,
                        chance,
                        looting: lootingBonus > 0,
                        lootingBonus: Math.round(lootingBonus * 100) / 100,
                        playerKillOnly,
                        condition: conditionText || 'Normal Drop'
                    });
                }
            }
        }
        return drops;
    }

    /**
     * Determines Bedrock Spawn Rule & Biome filters for an entity
     */
    static determineEntitySpawnRule(ent, modInfo = {}) {
        const id = (ent.id || '').toLowerCase();
        const name = (ent.name || '').toLowerCase();
        const arch = ent.archetype || 'passive';

        // 1. Biome detection based on id, name, and attributes
        let biomes = [];
        let placement = 'surface'; // 'surface' | 'underwater' | 'underground'
        let popControl = (arch === 'hostile') ? 'monster' : ((arch === 'aquatic' || arch === 'water_animal') ? 'water_animal' : 'animal');
        let weight = (arch === 'hostile') ? 40 : 30;
        let herdMin = 1;
        let herdMax = 3;
        let lightMin = (arch === 'hostile') ? 0 : 7;
        let lightMax = (arch === 'hostile') ? 7 : 15;

        // Check if there are explicit biome modifiers in modInfo
        if (modInfo.biomeModifiers && modInfo.biomeModifiers.length > 0) {
            const cleanIdNoMod = (modInfo.modId && id.startsWith(modInfo.modId.toLowerCase() + '_'))
                ? id.substring(modInfo.modId.length + 1)
                : id;
            for (const bm of modInfo.biomeModifiers) {
                const j = bm.json || {};
                const entities = j.entities || (j.entity ? [j.entity] : []);
                const match = entities.some(e => {
                    const eId = typeof e === 'string' ? e.toLowerCase().split(':').pop() : '';
                    return eId === id || eId === cleanIdNoMod;
                });
                if (match && j.biomes) {
                    const rawBiomes = Array.isArray(j.biomes) ? j.biomes : [j.biomes];
                    rawBiomes.forEach(b => {
                        const bStr = (typeof b === 'string' ? b : (b.tag || b.biome || '')).toLowerCase().split(':').pop().split('/').pop();
                        if (bStr && !biomes.includes(bStr)) biomes.push(bStr);
                    });
                }
            }
        }

        // Aquatic mobs
        if (/(?:sea_serpent|hippocampus|siren|fish|shark|whale|clam|squid|water|dolphin|sea|marine|water_dragon)/i.test(id) ||
            /(?:sea serpent|hippocampus|siren|fish|shark|whale|clam|squid|water|dolphin|sea)/i.test(name)) {
            placement = 'underwater';
            popControl = (arch === 'hostile') ? 'monster' : 'water_animal';
            biomes = biomes.length > 0 ? biomes : ['ocean', 'deep_ocean', 'warm_ocean', 'frozen_ocean', 'river'];
            weight = id.includes('dragon') || id.includes('serpent') ? 15 : 40;
            herdMin = 1;
            herdMax = id.includes('fish') ? 6 : 2;
            lightMin = 0;
            lightMax = 15;
        }
        // Frozen / Cold / Snow mobs
        else if (/(?:ice_dragon|frost|snow|yeti|dread|polar|ice|cold|glacier|taiga)/i.test(id) ||
                 /(?:ice dragon|frost|snow|yeti|dread|polar|ice|cold|glacier|taiga)/i.test(name)) {
            biomes = biomes.length > 0 ? biomes : ['frozen', 'ice', 'cold', 'taiga', 'mountain'];
            if (id.includes('dread')) {
                popControl = 'monster';
                weight = 50;
            }
            if (id.includes('ice_dragon')) {
                weight = 10;
                herdMin = 1;
                herdMax = 1;
                lightMin = 0;
                lightMax = 15;
            }
        }
        // Desert / Arid / Warm mobs
        else if (/(?:death_?worm|cockatrice|sand|desert|mummy|camel|cactus|dune)/i.test(id) ||
                 /(?:death worm|cockatrice|sand|desert|mummy|camel|cactus|dune)/i.test(name)) {
            biomes = biomes.length > 0 ? biomes : ['desert', 'mesa', 'savanna'];
            if (id.includes('death_?worm')) {
                weight = 25;
                herdMin = 1;
                herdMax = 2;
            }
        }
        // Jungle mobs
        else if (/(?:amphithere|jungle|monkey|parrot|ocelot|jaguar)/i.test(id) ||
                 /(?:amphithere|jungle|monkey|parrot|ocelot|jaguar)/i.test(name)) {
            biomes = biomes.length > 0 ? biomes : ['jungle'];
            if (id.includes('amphithere')) {
                weight = 20;
                herdMin = 1;
                herdMax = 3;
            }
        }
        // Forest / Woodland / Hills mobs
        else if (/(?:pixie|hippogryph|wolf|fox|deer|boar|bear|forest|woodland|taiga)/i.test(id) ||
                 /(?:pixie|hippogryph|wolf|fox|deer|boar|bear|forest|woodland|taiga)/i.test(name)) {
            biomes = biomes.length > 0 ? biomes : ['forest', 'plains', 'taiga'];
            if (id.includes('pixie')) {
                popControl = 'ambient';
                weight = 35;
                herdMin = 2;
                herdMax = 4;
            } else if (id.includes('hippogryph')) {
                weight = 20;
                herdMin = 1;
                herdMax = 2;
            }
        }
        // Mountain / Rocky / Hill mobs
        else if (/(?:cyclops|troll|gorgon|mountain|extreme_hills|hills|stymphalian)/i.test(id) ||
                 /(?:cyclops|troll|gorgon|mountain|extreme hills|hills|stymphalian)/i.test(name)) {
            biomes = biomes.length > 0 ? biomes : ['mountain', 'extreme_hills', 'hills'];
            if (id.includes('troll')) {
                placement = id.includes('cave') ? 'underground' : 'surface';
            }
            if (id.includes('cyclops') || id.includes('gorgon')) {
                weight = 15;
                herdMin = 1;
                herdMax = 1;
            }
        }
        // Swamp / Marsh mobs
        else if (/(?:hydra|swamp|marsh|witch|slime|frog|bog)/i.test(id) ||
                 /(?:hydra|swamp|marsh|witch|slime|frog|bog)/i.test(name)) {
            biomes = biomes.length > 0 ? biomes : ['swamp'];
            if (id.includes('hydra')) {
                weight = 10;
                herdMin = 1;
                herdMax = 1;
            }
        }
        // Fire / Lightning Dragon & Roost
        else if (/(?:fire_dragon|lightning_dragon|dragon)/i.test(id) || /(?:fire dragon|lightning dragon|dragon)/i.test(name)) {
            biomes = biomes.length > 0 ? biomes : ['mountain', 'hills', 'plains', 'desert'];
            weight = 12;
            herdMin = 1;
            herdMax = 1;
            lightMin = 0;
            lightMax = 15;
        }
        // Nether mobs
        else if (/(?:nether|wither|ghast|blaze|piglin|hoglin|magma)/i.test(id) ||
                 /(?:nether|wither|ghast|blaze|piglin|hoglin|magma)/i.test(name)) {
            biomes = biomes.length > 0 ? biomes : ['nether'];
            placement = 'surface';
            popControl = 'monster';
            lightMin = 0;
            lightMax = 15;
        }
        // Fallbacks
        else {
            if (arch === 'hostile') {
                biomes = biomes.length > 0 ? biomes : ['plains', 'forest', 'desert', 'taiga', 'savanna'];
                weight = 50;
            } else {
                biomes = biomes.length > 0 ? biomes : ['plains', 'forest', 'savanna'];
                weight = 35;
                herdMin = 2;
                herdMax = 4;
            }
        }

        return {
            biomes: biomes,
            placement: placement,
            populationControl: popControl,
            weight: weight,
            herdMin: herdMin,
            herdMax: herdMax,
            lightMin: lightMin,
            lightMax: lightMax
        };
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

    /**
     * Inspects compiled JVM .class bytecode for FoodProperties, Tools, Weapons, and Item stats.
     */
    static extractBytecodeItemStats(classBytes, foodDefs, itemStats) {
        if (!classBytes || classBytes.byteLength < 10) return;
        const u8 = classBytes instanceof Uint8Array ? classBytes : new Uint8Array(classBytes);
        const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        if (view.getUint32(0) !== 0xCAFEBABE) return;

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
            } else if (tag >= 9 && tag <= 12) { // Fieldref, Methodref, InterfaceMethodref, NameAndType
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

        const resolveString = idx => {
            if (idx > 0 && idx < cpCount) {
                const sIdx = cpTags[idx] === 8 ? cp[idx] : idx;
                return typeof cp[sIdx] === 'string' ? cp[sIdx] : '';
            }
            return '';
        };

        const resolveMethod = mIdx => {
            if (mIdx > 0 && mIdx < cpCount && Array.isArray(cp[mIdx])) {
                const natIdx = cp[mIdx][1];
                if (natIdx > 0 && natIdx < cpCount && Array.isArray(cp[natIdx])) {
                    const name = cp[cp[natIdx][0]];
                    const desc = cp[cp[natIdx][1]];
                    return { name: name || '', desc: desc || '' };
                }
            }
            return null;
        };

        const resolveField = fIdx => {
            if (fIdx > 0 && fIdx < cpCount && Array.isArray(cp[fIdx])) {
                const natIdx = cp[fIdx][1];
                if (natIdx > 0 && natIdx < cpCount && Array.isArray(cp[natIdx])) {
                    const name = cp[cp[natIdx][0]];
                    return name || '';
                }
            }
            return '';
        };

        // Skip interfaces and fields
        offset += 6;
        const ic = view.getUint16(offset);
        offset += 2 + (ic * 2);

        const skipAttrs = off => {
            const ac = view.getUint16(off);
            off += 2;
            for (let a = 0; a < ac; a++) {
                off += 2;
                const len = view.getUint32(off);
                off += 4 + len;
            }
            return off;
        };

        const fc = view.getUint16(offset);
        offset += 2;
        for (let f = 0; f < fc; f++) {
            offset += 6;
            offset = skipAttrs(offset);
        }

        // Methods
        const mc = view.getUint16(offset);
        offset += 2;
        for (let m = 0; m < mc; m++) {
            offset += 2;
            const mNameIdx = view.getUint16(offset); offset += 2;
            const mDescIdx = view.getUint16(offset); offset += 2;
            const mName = cp[mNameIdx];
            const ac = view.getUint16(offset); offset += 2;
            for (let a = 0; a < ac; a++) {
                const aNameIdx = view.getUint16(offset); offset += 2;
                const aLen = view.getUint32(offset); offset += 4;
                const aName = cp[aNameIdx];
                if (aName === 'Code') {
                    const codeStart = offset + 8;
                    const codeLen = view.getUint32(offset + 4);
                    let pc = codeStart;
                    const end = codeStart + codeLen;

                    let lastInt = 0;
                    let lastFloat = 0.0;
                    let lastStr = '';

                    // Active food builder tracking
                    let curNut = 0;
                    let curSat = 0.0;
                    let curMeat = false;
                    let curAlwaysEat = false;
                    let curFast = false;
                    let hasFoodProps = false;

                    while (pc < end) {
                        const op = u8[pc++];
                        if (op >= 0x02 && op <= 0x08) {
                            lastInt = op - 3;
                        } else if (op === 0x10) { // bipush
                            lastInt = view.getInt8(pc++);
                        } else if (op === 0x11) { // sipush
                            lastInt = view.getInt16(pc); pc += 2;
                        } else if (op === 0x12) { // ldc
                            const idx = u8[pc++];
                            const val = cp[idx];
                            if (typeof val === 'number') {
                                if (cpTags[idx] === 3) lastInt = val;
                                else lastFloat = val;
                            } else if (cpTags[idx] === 8) {
                                lastStr = resolveString(idx);
                            }
                        } else if (op === 0x13 || op === 0x14) { // ldc_w / ldc2_w
                            const idx = view.getUint16(pc); pc += 2;
                            const val = cp[idx];
                            if (typeof val === 'number') {
                                if (cpTags[idx] === 3) lastInt = val;
                                else lastFloat = val;
                            } else if (cpTags[idx] === 8) {
                                lastStr = resolveString(idx);
                            }
                        } else if (op === 0xb6 || op === 0xb7 || op === 0xb8) { // invokevirtual / invokespecial / invokestatic
                            const mIdx = view.getUint16(pc); pc += 2;
                            const meth = resolveMethod(mIdx);
                            if (meth) {
                                const mn = meth.name;
                                // Food builder methods
                                if (mn === 'm_38760_' || mn === 'nutrition' || mn === 'hunger') {
                                    curNut = lastInt;
                                    hasFoodProps = true;
                                } else if (mn === 'm_38758_' || mn === 'saturationMod' || mn === 'saturationModifier') {
                                    curSat = Number(lastFloat.toFixed(3));
                                    hasFoodProps = true;
                                } else if (mn === 'm_38757_' || mn === 'meat') {
                                    curMeat = true;
                                    hasFoodProps = true;
                                } else if (mn === 'm_38765_' || mn === 'alwaysEat' || mn === 'alwaysEdible') {
                                    curAlwaysEat = true;
                                    hasFoodProps = true;
                                } else if (mn === 'm_38766_' || mn === 'fast' || mn === 'snack') {
                                    curFast = true;
                                    hasFoodProps = true;
                                }
                                // Item property methods
                                else if (mn === 'm_41487_' || mn === 'stacksTo' || mn === 'maxCount') {
                                    if (lastStr) {
                                        if (!itemStats[lastStr]) itemStats[lastStr] = {};
                                        itemStats[lastStr].maxStackSize = lastInt;
                                    }
                                } else if (mn === 'm_41495_' || mn === 'durability' || mn === 'maxDamage') {
                                    if (lastStr) {
                                        if (!itemStats[lastStr]) itemStats[lastStr] = {};
                                        itemStats[lastStr].durability = lastInt;
                                    }
                                }
                            }
                        } else if (op === 0xb3) { // putstatic
                            const fIdx = view.getUint16(pc); pc += 2;
                            const fName = resolveField(fIdx);
                            if (fName && hasFoodProps) {
                                const cleanKey = fName.toLowerCase();
                                const foodObj = {
                                    nutrition: curNut || 4,
                                    saturation_modifier: curSat || 0.6,
                                    isMeat: curMeat,
                                    canAlwaysEat: curAlwaysEat,
                                    fast: curFast
                                };
                                foodDefs[cleanKey] = foodObj;
                                foodDefs[cleanKey.replace(/_/g, '')] = foodObj;

                                curNut = 0;
                                curSat = 0.0;
                                curMeat = false;
                                curAlwaysEat = false;
                                curFast = false;
                                hasFoodProps = false;
                            }
                        }
                    }
                }
                offset += aLen;
            }
        }
    }

    /**
     * Encodes RGBA pixels as a PNG (stored/uncompressed deflate blocks, works without DOM or zlib).
     * pixel(x, y) must return [r, g, b, a].
     */
    static encodePng(width, height, pixel) {
        const rowLen = width * 4 + 1;
        const raw = new Uint8Array(rowLen * height);
        for (let y = 0; y < height; y++) {
            raw[y * rowLen] = 0;
            for (let x = 0; x < width; x++) {
                const c = pixel(x, y);
                raw.set([c[0] & 255, c[1] & 255, c[2] & 255, c[3] == null ? 255 : c[3] & 255], y * rowLen + 1 + x * 4);
            }
        }
        const crcTable = ModParser._crcTable || (ModParser._crcTable = (() => {
            const t = new Uint32Array(256);
            for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c; }
            return t;
        })());
        const crc32 = (buf) => { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

        // zlib stream made of stored deflate blocks (max 65535 bytes each)
        const blocks = Math.max(1, Math.ceil(raw.length / 65535));
        const zlib = new Uint8Array(2 + raw.length + blocks * 5 + 4);
        let o = 0;
        zlib[o++] = 0x78; zlib[o++] = 0x01;
        for (let b = 0; b < blocks; b++) {
            const start = b * 65535;
            const len = Math.min(65535, raw.length - start);
            zlib[o++] = b === blocks - 1 ? 1 : 0;
            zlib[o++] = len & 255; zlib[o++] = (len >> 8) & 255;
            zlib[o++] = ~len & 255; zlib[o++] = (~len >> 8) & 255;
            zlib.set(raw.subarray(start, start + len), o); o += len;
        }
        let s1 = 1, s2 = 0;
        for (let i = 0; i < raw.length; i++) { s1 = (s1 + raw[i]) % 65521; s2 = (s2 + s1) % 65521; }
        const adler = ((s2 << 16) | s1) >>> 0;
        zlib[o++] = adler >>> 24; zlib[o++] = (adler >> 16) & 255; zlib[o++] = (adler >> 8) & 255; zlib[o++] = adler & 255;

        const chunk = (type, data) => {
            const out = new Uint8Array(12 + data.length);
            const dv = new DataView(out.buffer);
            dv.setUint32(0, data.length);
            for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
            out.set(data, 8);
            dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
            return out;
        };
        const ihdr = new Uint8Array(13);
        const hv = new DataView(ihdr.buffer);
        hv.setUint32(0, width); hv.setUint32(4, height);
        ihdr.set([8, 6, 0, 0, 0], 8);
        const parts = [new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib), chunk('IEND', new Uint8Array(0))];
        const total = parts.reduce((n, p) => n + p.length, 0);
        const png = new Uint8Array(total);
        let p = 0;
        for (const part of parts) { png.set(part, p); p += part.length; }
        return png;
    }

    static hexToRgb(hex) {
        hex = String(hex || '#4f46e5').replace('#', '');
        if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
        const num = parseInt(hex, 16) || 0;
        return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
    }

    static generateSpawnEggPng(baseHex = '#4f46e5', spotHex = '#10b981') {
        const EGG_MAP = [
            "....XXXXXXXX....", "...X11111111X...", "..X1122111111X..", ".X112222112211X.",
            ".X112222122221X.", "X11112211222211X", "X12211111122111X", "X22221111111111X",
            "X22221122111221X", "X12211222212222X", "X11111222212222X", ".X111112211122X.",
            ".X111111111111X.", "..X1111111111X..", "...X11111111X...", "....XXXXXXXX...."
        ];
        const base = this.hexToRgb(baseHex);
        const spot = this.hexToRgb(spotHex);
        const border = base.map(v => Math.max(0, v - 65));
        return this.encodePng(16, 16, (x, y) => {
            const ch = EGG_MAP[y][x];
            if (ch === 'X') return [...border, 255];
            if (ch === '2') return [...spot, 255];
            if (ch === '1') return [...base, 255];
            return [0, 0, 0, 0];
        });
    }

    /** Checkered placeholder texture used when a mod asset has no texture of its own. */
    static generatePlaceholderPng(size = 16, hex = '#9aa0a6') {
        const a = this.hexToRgb(hex);
        const b = a.map(v => Math.max(0, v - 40));
        const cell = Math.max(1, size / 4);
        return this.encodePng(size, size, (x, y) => ((Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? [...a, 255] : [...b, 255]));
    }

    /**
     * Parses and converts all mod items across Forge, Fabric, and NeoForge.
     * Extracts food properties, tool/weapon stats, armor, stack sizes, and 3D geometries.
     */
    static parseItems(modInfo, zip) {
        const items = [];
        const itemMap = {};

        // 1. Extract Food Properties & Item Stats from JVM Bytecode
        const foodDefinitions = {};
        const itemBytecodeStats = {};

        const classesToScan = (modInfo.itemClasses || []).concat(modInfo.entityBehaviorClasses || []);
        for (const cls of classesToScan) {
            try {
                this.extractBytecodeItemStats(cls.data, foodDefinitions, itemBytecodeStats);
            } catch (e) {}
        }

        // Pre-index recipes by result item
        const recipesByResult = {};
        for (const rec of modInfo.recipes || []) {
            if (!rec.json) continue;
            let resultItem = null;
            if (rec.json.result) {
                if (typeof rec.json.result === 'string') resultItem = rec.json.result;
                else if (rec.json.result.item) resultItem = rec.json.result.item;
            }
            if (resultItem) {
                const cleanResult = resultItem.split(':').pop().toLowerCase();
                if (!recipesByResult[cleanResult]) recipesByResult[cleanResult] = [];
                recipesByResult[cleanResult].push(rec);
            }
        }

        // Pre-build egg color lookup from parsed entities
        const entityEggColors = {};
        for (const ent of modInfo.entities || []) {
            const cleanId = (ent.id || '').toLowerCase();
            entityEggColors[cleanId] = {
                base: ent.eggBaseColor || '#4f46e5',
                spot: ent.eggOverlayColor || '#10b981'
            };
        }

        // Texture lookup helper
        const findItemTexture = (texName, itemId) => {
            const cleanTex = (texName || '').split('/').pop().replace(/\.png$/i, '').toLowerCase();
            const cleanId = (itemId || '').toLowerCase();
            const cleanNoBlock = cleanId.replace(/_block$|_item$/, '');

            // Check itemTextures first
            for (const t of modInfo.itemTextures || []) {
                const bName = t.name.replace(/\.png$/i, '').toLowerCase();
                if (bName === cleanTex || bName === cleanId || bName === cleanNoBlock || bName.endsWith(`_${cleanTex}`) || bName.endsWith(`_${cleanId}`)) {
                    return t;
                }
            }
            // Check blockTextures second
            for (const t of modInfo.blockTextures || []) {
                const bName = t.name.replace(/\.png$/i, '').toLowerCase();
                if (bName === cleanTex || bName === cleanId || bName === cleanNoBlock || bName.endsWith(`_${cleanTex}`) || bName.endsWith(`_${cleanId}`)) {
                    return t;
                }
            }
            // Check standalone textures
            for (const t of modInfo.standaloneTextures || []) {
                const bName = t.name.replace(/\.png$/i, '').toLowerCase();
                if (bName === cleanTex || bName === cleanId || bName === cleanNoBlock) {
                    return t;
                }
            }
            return null;
        };

        // Class model lookup helper (for 3D items like LargeAntlersModel -> large_antlers)
        const find3DClassModel = (itemId) => {
            if (/spawn_egg|bucket|cooked|raw|meat|egg$/i.test(itemId)) return null;
            const cleanIdAlpha = itemId.toLowerCase().replace(/[^a-z0-9]/g, '');
            for (const cm of modInfo.classModels || []) {
                const cAlpha = cm.className.toLowerCase().replace(/model$/i, '').replace(/[^a-z0-9]/g, '');
                if (cAlpha === cleanIdAlpha || cAlpha === `${cleanIdAlpha}block` || `${cAlpha}block` === cleanIdAlpha) {
                    return cm.geometry;
                }
            }
            return null;
        };

        // Geo model lookup helper
        const findGeoModel = (itemId) => {
            if (/spawn_egg|bucket|cooked|raw|meat|egg$/i.test(itemId)) return null;
            const cleanIdAlpha = itemId.toLowerCase().replace(/[^a-z0-9]/g, '');
            for (const gm of modInfo.geoModels || []) {
                const gAlpha = gm.name.toLowerCase().replace(/(\.geo)?\.json$/i, '').replace(/[^a-z0-9]/g, '');
                if (gAlpha === cleanIdAlpha) {
                    try {
                        return ModelConverter.parseBedrockOrGecko(gm.content);
                    } catch (e) {}
                }
            }
            return null;
        };

        // 2. Process all Item Models (assets/<modid>/models/item/*.json)
        const blockIds = new Set((modInfo.blocks || []).map(b => b.id));
        const seenItems = new Set();
        for (const im of modInfo.itemModels || []) {
            const cleanId = im.name.replace(/\.json$/i, '').toLowerCase();
            const json = im.json || {};
            if (seenItems.has(cleanId)) continue;
            seenItems.add(cleanId);
            // Spawn eggs are generated from the converted entities (client_entity spawn_egg)
            if (/(^spawn_egg_|_spawn_egg$)/.test(cleanId)) continue;
            // Block items: a Bedrock block already provides its own item
            if (blockIds.has(cleanId)) continue;
            // Sub-models used by item overrides (bow pulling frames, etc.) are not items
            if (/_(pulling|charged|cast|blocking|throwing|open|closed|empty|filled)(_\d+)?$/.test(cleanId) &&
                (modInfo.itemModels || []).some(o => o !== im && cleanId.startsWith(o.name.replace(/\.json$/i, '').toLowerCase() + '_'))) continue;
            let is3D = false;
            let geometry = null;
            let textureName = '';

            // Check if model contains 3D elements
            if (Array.isArray(json.elements) && json.elements.length > 0) {
                is3D = true;
                geometry = ModelConverter.parseMinecraftJsonModel(json, cleanId);
            } else if (json.parent) {
                const parentPath = json.parent.replace(/^[^:]+:/, '');
                const parentModel = (modInfo.blockModels || []).find(b => b.path.toLowerCase().includes(parentPath.toLowerCase()) || b.name.replace(/\.json$/i, '').toLowerCase() === parentPath.split('/').pop().toLowerCase());
                if (parentModel && parentModel.json && Array.isArray(parentModel.json.elements) && parentModel.json.elements.length > 0) {
                    is3D = true;
                    geometry = ModelConverter.parseMinecraftJsonModel(parentModel.json, cleanId);
                }
                // item/generated and item/handheld are flat sprites: they stay 2D icons in Bedrock
            }

            // Items rendered by Java code (builtin/entity) may have a GeckoLib model with the same name
            if (!geometry && /builtin\/entity$/.test(String(json.parent || ''))) {
                geometry = findGeoModel(cleanId);
                if (geometry) is3D = true;
            }

            // Extract texture name
            if (json.textures) {
                textureName = json.textures.layer0 || json.textures.texture || json.textures.all || json.textures.particle || Object.values(json.textures)[0] || '';
            }

            let matchedTex = findItemTexture(textureName, cleanId);

            // Procedural texture generation for spawn eggs missing dedicated textures
            const isSpawnEgg = cleanId.includes('spawn_egg');
            if (isSpawnEgg && !matchedTex) {
                const entId = cleanId.replace(/_spawn_egg$/, '');
                const colors = entityEggColors[entId] || { base: '#4f46e5', spot: '#10b981' };
                const eggBytes = this.generateSpawnEggPng(colors.base, colors.spot);
                let url = null;
                if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
                    try {
                        url = URL.createObjectURL(new Blob([eggBytes], { type: 'image/png' }));
                    } catch(e) {}
                }
                matchedTex = {
                    path: `textures/items/${cleanId}.png`,
                    name: `${cleanId}.png`,
                    url: url,
                    data: eggBytes
                };
            }

            // Display name from lang
            const langKey1 = `item.${modInfo.modId}.${cleanId}`;
            const langKey2 = `item.${modInfo.modId}.${cleanId}.name`;
            const langKey3 = `block.${modInfo.modId}.${cleanId}`;
            const langKey4 = `block.${modInfo.modId}.${cleanId}.name`;
            const displayName = modInfo.translations[langKey1] ||
                                modInfo.translations[langKey2] ||
                                modInfo.translations[langKey3] ||
                                modInfo.translations[langKey4] ||
                                cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());

            // Food properties matching
            let food = foodDefinitions[cleanId] ||
                       foodDefinitions[cleanId.replace(/^(raw|cooked)_/, '')] ||
                       foodDefinitions[cleanId.replace(/_/g, '')];

            if (!food) {
                const stripFoodId = cleanId.replace(/^raw_/, '').replace(/^cooked_/, '');
                if (foodDefinitions[stripFoodId]) {
                    const baseFood = foodDefinitions[stripFoodId];
                    if (cleanId.startsWith('cooked_')) {
                        food = {
                            nutrition: Math.min(20, (baseFood.nutrition || 2) + 4),
                            saturation_modifier: Math.min(1.0, (baseFood.saturation_modifier || 0.3) + 0.3),
                            isMeat: baseFood.isMeat,
                            canAlwaysEat: baseFood.canAlwaysEat,
                            fast: baseFood.fast
                        };
                    } else {
                        food = Object.assign({}, baseFood);
                    }
                }
            }

            // 3. Universal Minecraft naming conventions for cooked / raw / mod foods
            if (!food) {
                const isCooked = cleanId.startsWith('cooked_');
                const isRaw = cleanId.startsWith('raw_');
                const isFoodWord = /(?:^|_)(flesh|stew|soup|meal|meat|pie|cake|apple|cookie|ambrosia|bread|berry|berries)(?:$|_)/i.test(cleanId);
                const isOreOrBlock = /(?:^|_)(ore|block|ingot|nugget|dust|gear|plate|chunk|crystal|gem|metal)(?:$|_)/i.test(cleanId);

                if (!isOreOrBlock) {
                    if (isCooked) {
                        food = { nutrition: 6, saturation_modifier: 0.8, isMeat: true, canAlwaysEat: false, fast: false };
                    } else if (isRaw) {
                        food = { nutrition: 2, saturation_modifier: 0.3, isMeat: true, canAlwaysEat: false, fast: false };
                    } else if (isFoodWord) {
                        food = {
                            nutrition: /flesh|meat/i.test(cleanId) ? 4 : 6,
                            saturation_modifier: 0.6,
                            isMeat: /flesh|meat/i.test(cleanId),
                            canAlwaysEat: /ambrosia|meal|stew/i.test(cleanId),
                            fast: false
                        };
                    }
                }
            }

            // Bytecode stats (durability, attackDamage, armor)
            const stats = itemBytecodeStats[cleanId] || {};

            // Strict tool/weapon checks to prevent false positives (e.g. swordfish, raw_swordfish, cooked_swordfish)
            const isNonWeapon = isSpawnEgg || cleanId.endsWith('_bucket') || cleanId.startsWith('raw_') || cleanId.startsWith('cooked_') || cleanId.includes('carpet');
            const isWeaponName = !isNonWeapon && /(?:^|_)(sword|spear|dagger|knife|blade|katana|mace|halberd|warhammer|scythe)(?:$|_)/i.test(cleanId);
            const isToolName = !isNonWeapon && (
                /(?:^|_)(pickaxe|shovel|spade|hoe|axe|shears|fishing_rod|wrench)(?:$|_)/i.test(cleanId) ||
                (stats.durability && !isWeaponName && !stats.armor)
            );
            const isEgg = !isSpawnEgg && (/(?:^|_)(egg)(?:$|_)/i.test(cleanId) || cleanId.endsWith('_egg'));
            const isBucket = cleanId.endsWith('_bucket');
            const isDrink = /(?:^|_)(flask|bottle|potion|drink|beverage|brew|wine|mead|beer|cider|juice|milk)(?:$|_)/i.test(cleanId) ||
                            cleanId.endsWith('_flask') || cleanId.endsWith('_bottle') || cleanId.endsWith('_drink');
            const isCarpet = /(?:^|_)(carpet)(?:$|_)/i.test(cleanId) || cleanId.endsWith('_carpet');

            // Fine-grained Item Type & Category classification
            let itemType = 'item';
            let category = 'Item';
            let wearableSlot = null;

            if (isSpawnEgg) {
                itemType = 'spawn_egg';
                category = 'Spawn Egg';
            } else if (food) {
                itemType = 'food';
                category = 'Food';
            } else if (isDrink) {
                itemType = 'drink';
                category = 'Drink';
            } else if (cleanId.includes('shield')) {
                itemType = 'shield';
                wearableSlot = 'slot.weapon.offhand';
                category = 'Armor';
            } else if (cleanId.includes('crossbow')) {
                itemType = 'crossbow';
                category = 'Weapon';
            } else if (cleanId.includes('bow') && !cleanId.includes('bowl')) {
                itemType = 'bow';
                category = 'Weapon';
            } else if (/(?:^|_)(sword|blade|katana|mace|halberd|warhammer|scythe|club)(?:$|_)/i.test(cleanId) || (stats.damage && !isNonWeapon)) {
                itemType = 'sword';
                category = 'Weapon';
            } else if (/(?:^|_)(spear|trident|pike|lance)(?:$|_)/i.test(cleanId)) {
                itemType = 'trident';
                category = 'Weapon';
            } else if (/(?:^|_)(dagger|knife)(?:$|_)/i.test(cleanId)) {
                itemType = 'dagger';
                category = 'Weapon';
            } else if (cleanId.includes('pickaxe')) {
                itemType = 'pickaxe';
                category = 'Tool';
            } else if (cleanId.includes('axe') && !cleanId.includes('pickaxe')) {
                itemType = 'axe';
                category = 'Tool';
            } else if (cleanId.includes('shovel') || cleanId.includes('spade')) {
                itemType = 'shovel';
                category = 'Tool';
            } else if (cleanId.includes('hoe') || cleanId.includes('mattock') || cleanId.includes('sickle')) {
                itemType = 'hoe';
                category = 'Tool';
            } else if (cleanId.includes('shears')) {
                itemType = 'shears';
                category = 'Tool';
            } else if (cleanId.includes('fishing_rod')) {
                itemType = 'fishing_rod';
                category = 'Tool';
            } else if (/helmet|hood|cap|mask|crown|coif/i.test(cleanId) || (stats.armor && stats.armor.slot === 'slot.armor.head')) {
                itemType = 'helmet';
                wearableSlot = 'slot.armor.head';
                category = 'Armor';
            } else if (/chestplate|tunic|robe|hauberk|cuirass|jacket|vest/i.test(cleanId) || (stats.armor && stats.armor.slot === 'slot.armor.chest') || isCarpet) {
                itemType = 'chestplate';
                wearableSlot = 'slot.armor.chest';
                category = 'Armor';
            } else if (/leggings|pants|greaves|trousers/i.test(cleanId) || (stats.armor && stats.armor.slot === 'slot.armor.legs')) {
                itemType = 'leggings';
                wearableSlot = 'slot.armor.legs';
                category = 'Armor';
            } else if (/boots|shoes|sabaton/i.test(cleanId) || (stats.armor && stats.armor.slot === 'slot.armor.feet')) {
                itemType = 'boots';
                wearableSlot = 'slot.armor.feet';
                category = 'Armor';
            } else if (/(?:^|_)(arrow|bolt)(?:$|_)/i.test(cleanId)) {
                itemType = 'arrow';
                category = 'Item';
            } else if (isEgg || /(?:^|_)(snowball|pearl|bomb)(?:$|_)/i.test(cleanId)) {
                itemType = 'throwable';
                category = 'Item';
            } else if (isBucket) {
                itemType = 'bucket';
                category = 'Item';
            } else if (is3D) {
                itemType = '3d_item';
                category = '3D Item';
            }

            // Material-tiered durability and stats heuristics if not explicitly extracted
            let durability = stats.durability;
            let damage = stats.damage;
            let protection = stats.armor ? stats.armor.protection : null;

            const isDragonsteel = /dragonsteel/i.test(cleanId);
            const isDragonbone = /dragonbone|dragon_bone/i.test(cleanId);
            const isTideOrSeaSerpent = /sea_serpent|tide/i.test(cleanId);
            const isMyrmex = /myrmex/i.test(cleanId);
            const isSilverOrCopper = /silver|copper/i.test(cleanId);
            const isGhost = /ghost/i.test(cleanId);
            const isDread = /dread/i.test(cleanId);

            if (!durability) {
                if (isDragonsteel) durability = 3000;
                else if (isDragonbone) durability = 1650;
                else if (isTideOrSeaSerpent) durability = 1200;
                else if (isDread) durability = 1500;
                else if (isGhost) durability = 1000;
                else if (isMyrmex) durability = 800;
                else if (isSilverOrCopper) durability = 350;
                else if (category === 'Weapon' || category === 'Tool') durability = 250;
                else if (category === 'Armor') durability = itemType === 'chestplate' ? 320 : itemType === 'leggings' ? 280 : 200;
            }

            if (category === 'Weapon') {
                if (!damage) {
                    if (isDragonsteel) damage = 12;
                    else if (isDragonbone) damage = 8;
                    else if (isGhost) damage = 9;
                    else if (isDread) damage = 7.5;
                    else if (isTideOrSeaSerpent) damage = 7;
                    else if (isMyrmex) damage = 6.5;
                    else if (isSilverOrCopper) damage = 5.5;
                    else damage = itemType === 'sword' ? 6 : itemType === 'dagger' ? 4 : 5;
                }
            } else if (category === 'Tool') {
                if (!damage) {
                    damage = itemType === 'axe' ? 7 : itemType === 'pickaxe' ? 4 : itemType === 'shovel' ? 3 : 2;
                }
            }

            if (category === 'Armor') {
                if (!protection) {
                    if (isDragonsteel) protection = itemType === 'chestplate' ? 9 : itemType === 'leggings' ? 7 : itemType === 'helmet' ? 4 : 4;
                    else if (isDragonbone || isTideOrSeaSerpent || isDread) protection = itemType === 'chestplate' ? 7 : itemType === 'leggings' ? 6 : itemType === 'helmet' ? 3 : 3;
                    else if (isSilverOrCopper) protection = itemType === 'chestplate' ? 5 : itemType === 'leggings' ? 4 : itemType === 'helmet' ? 2 : 2;
                    else protection = itemType === 'chestplate' ? 6 : itemType === 'leggings' ? 5 : itemType === 'helmet' ? 3 : 2;
                }
            }

            const hasFoil = /(?:dragonsteel|magic|enchanted|fire_sword|ice_sword|lightning_sword|gorgon_head|dragon_heart|troll_weapon|amphithere_macuahuitl|ghost_sword)/i.test(cleanId);
            const itemRecipes = recipesByResult[cleanId] || [];

            const itemObj = {
                id: cleanId,
                name: cleanId,
                displayName: displayName,
                modid: modInfo.modId,
                is3D: is3D,
                geometry: geometry,
                textureUrl: matchedTex ? matchedTex.url : null,
                textureData: matchedTex ? matchedTex.data : null,
                textureName: matchedTex ? matchedTex.name.replace(/\.png$/i, '') : cleanId,
                category: category,
                itemType: itemType,
                wearableSlot: wearableSlot,
                foil: hasFoil,
                recipes: itemRecipes,
                hasRecipe: itemRecipes.length > 0,
                isFood: !!food,
                food: food,
                tool: (category === 'Weapon' || category === 'Tool') ? {
                    damage: damage || 4,
                    durability: durability || 250
                } : null,
                armor: (category === 'Armor') ? {
                    slot: wearableSlot || 'slot.armor.chest',
                    protection: protection || 3,
                    durability: durability || 250
                } : null,
                maxStackSize: stats.maxStackSize || (
                    isBucket || category === 'Tool' || category === 'Weapon' || (category === 'Armor' && !isCarpet) || isDrink ? 1 :
                    isEgg || isSpawnEgg ? 16 : 64
                ),
                rawModel: json
            };

            items.push(itemObj);
            itemMap[cleanId] = itemObj;
        }

        return items;
    }

    /**
     * Parses block behaviors (hardness, resistance, light emission, sound, transparency, collision)
     * from Forge, NeoForge, and Fabric compiled class bytecode and Java source code.
     */
    static parseBlockBehaviors(modInfo) {
        const behaviors = {};

        const vanillaCatalog = {
            bone_block: { hardness: 2.0, resistance: 2.0, soundType: 'bone_block' },
            bone: { hardness: 2.0, resistance: 2.0, soundType: 'bone_block' },
            stone: { hardness: 1.5, resistance: 6.0, soundType: 'stone' },
            cobblestone: { hardness: 2.0, resistance: 6.0, soundType: 'stone' },
            mossy_cobblestone: { hardness: 2.0, resistance: 6.0, soundType: 'stone' },
            deepslate: { hardness: 3.0, resistance: 6.0, soundType: 'deepslate' },
            oak_planks: { hardness: 2.0, resistance: 3.0, soundType: 'wood' },
            wood: { hardness: 2.0, resistance: 3.0, soundType: 'wood' },
            oak_log: { hardness: 2.0, resistance: 2.0, soundType: 'wood' },
            log: { hardness: 2.0, resistance: 2.0, soundType: 'wood' },
            glass: { hardness: 0.3, resistance: 0.3, soundType: 'glass', isTransparent: true },
            iron_block: { hardness: 5.0, resistance: 6.0, soundType: 'metal' },
            gold_block: { hardness: 3.0, resistance: 6.0, soundType: 'metal' },
            diamond_block: { hardness: 5.0, resistance: 6.0, soundType: 'metal' },
            netherite_block: { hardness: 50.0, resistance: 1200.0, soundType: 'metal' },
            obsidian: { hardness: 50.0, resistance: 1200.0, soundType: 'stone' },
            dirt: { hardness: 0.5, resistance: 0.5, soundType: 'gravel' },
            farmland: { hardness: 0.6, resistance: 0.6, soundType: 'gravel' },
            grass_block: { hardness: 0.6, resistance: 0.6, soundType: 'grass' },
            sand: { hardness: 0.5, resistance: 0.5, soundType: 'sand' },
            gravel: { hardness: 0.6, resistance: 0.6, soundType: 'gravel' },
            wool: { hardness: 0.8, resistance: 0.8, soundType: 'cloth' },
            snow_block: { hardness: 0.2, resistance: 0.2, soundType: 'snow' },
            ice: { hardness: 0.5, resistance: 0.5, soundType: 'glass', friction: 0.98, isTransparent: true },
            lantern: { hardness: 3.5, resistance: 3.5, soundType: 'lantern', lightEmission: 15, isTransparent: true },
            torch: { hardness: 0.0, resistance: 0.0, soundType: 'wood', lightEmission: 14, isTransparent: true, noCollision: true },
            coral_block: { hardness: 1.5, resistance: 6.0, soundType: 'coral' },
            copper_block: { hardness: 3.0, resistance: 6.0, soundType: 'copper' },
            amethyst_block: { hardness: 1.5, resistance: 1.5, soundType: 'amethyst' }
        };

        const mapSoundName = (raw) => {
            const s = (raw || '').toLowerCase();
            if (s.includes('bone')) return 'bone_block';
            if (s.includes('wood') || s.includes('bamboo') || s.includes('cherry')) return 'wood';
            if (s.includes('stone') || s.includes('cobble') || s.includes('basalt')) return 'stone';
            if (s.includes('metal') || s.includes('iron') || s.includes('copper') || s.includes('anvil')) return 'metal';
            if (s.includes('glass')) return 'glass';
            if (s.includes('sand') || s.includes('soul')) return 'sand';
            if (s.includes('wool') || s.includes('cloth') || s.includes('carpet')) return 'cloth';
            if (s.includes('grass') || s.includes('leaf') || s.includes('leaves') || s.includes('moss')) return 'grass';
            if (s.includes('gravel') || s.includes('dirt') || s.includes('mud')) return 'gravel';
            if (s.includes('snow') || s.includes('powder')) return 'snow';
            if (s.includes('coral')) return 'coral';
            if (s.includes('deepslate')) return 'deepslate';
            if (s.includes('lantern')) return 'lantern';
            if (s.includes('amethyst')) return 'amethyst';
            return null;
        };

        // 1. Parse compiled .class files
        const parseCp = (data) => {
            try {
                const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
                if (u8.byteLength < 10) return null;
                const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
                if (view.getUint32(0) !== 0xCAFEBABE) return null;
                const cpCount = view.getUint16(8);
                const cp = new Array(cpCount);
                const cpTags = new Uint8Array(cpCount);
                let offset = 10;
                const dec = new TextDecoder('utf-8');

                for (let i = 1; i < cpCount; i++) {
                    const tag = view.getUint8(offset++);
                    cpTags[i] = tag;
                    if (tag === 1) {
                        const len = view.getUint16(offset); offset += 2;
                        cp[i] = dec.decode(new Uint8Array(u8.buffer, u8.byteOffset + offset, len));
                        offset += len;
                    } else if (tag === 3) {
                        cp[i] = view.getInt32(offset); offset += 4;
                    } else if (tag === 4) {
                        cp[i] = view.getFloat32(offset); offset += 4;
                    } else if (tag === 5) {
                        offset += 8; i++; // long
                    } else if (tag === 6) {
                        cp[i] = view.getFloat64(offset); offset += 8; i++; // double
                    } else if (tag === 7 || tag === 8) {
                        cp[i] = view.getUint16(offset); offset += 2;
                    } else if (tag === 9 || tag === 10 || tag === 11 || tag === 12) {
                        cp[i] = [view.getUint16(offset), view.getUint16(offset + 2)]; offset += 4;
                    } else if (tag === 15) {
                        offset += 3;
                    } else if (tag === 16 || tag === 19 || tag === 20) {
                        offset += 2;
                    } else if (tag === 17 || tag === 18) {
                        offset += 4;
                    }
                }
                return { cp, cpTags, cpCount };
            } catch (e) {
                return null;
            }
        };

        for (const bc of (modInfo.blockClasses || [])) {
            const parsed = parseCp(bc.data);
            if (!parsed) continue;
            const { cp, cpTags, cpCount } = parsed;

            const strings = [];
            const floats = [];
            const doubles = [];
            const integers = [];
            let hasNoOcclusion = false;
            let hasNoCollision = false;
            let copiedBlock = null;
            let soundRef = null;

            for (let i = 1; i < cpCount; i++) {
                if (cpTags[i] === 1 && typeof cp[i] === 'string') {
                    const s = cp[i];
                    strings.push(s);
                    if (s === 'noOcclusion' || s === 'nonOpaque' || s === 'm_60955_') hasNoOcclusion = true;
                    if (s === 'noCollission' || s === 'noCollision' || s === 'm_60958_') hasNoCollision = true;
                    if (/SoundType\.([A-Z_]+)/.test(s) || /BlockSoundGroup\.([A-Z_]+)/.test(s)) {
                        soundRef = s;
                    }
                } else if (cpTags[i] === 4 && typeof cp[i] === 'number') {
                    floats.push(cp[i]);
                } else if (cpTags[i] === 6 && typeof cp[i] === 'number') {
                    doubles.push(cp[i]);
                } else if (cpTags[i] === 3 && typeof cp[i] === 'number') {
                    if (cp[i] >= 0 && cp[i] <= 15) integers.push(cp[i]);
                } else if (cpTags[i] === 8 && typeof cp[i] === 'number') {
                    const str = cp[cp[i]];
                    if (str && typeof str === 'string') strings.push(str);
                }
            }

            // Detect copy(Blocks.XYZ)
            for (const s of strings) {
                const lowerS = s.toLowerCase();
                if (lowerS.includes('bone_block') || s === 'f_50595_') copiedBlock = 'bone_block';
                else if (lowerS.includes('stone') && !lowerS.includes('sound')) copiedBlock = copiedBlock || 'stone';
                else if (lowerS.includes('plank') || lowerS.includes('wood')) copiedBlock = copiedBlock || 'oak_planks';
                else if (lowerS.includes('glass')) copiedBlock = copiedBlock || 'glass';
                else if (lowerS.includes('lantern')) copiedBlock = copiedBlock || 'lantern';
                else if (lowerS.includes('torch')) copiedBlock = copiedBlock || 'torch';
                else if (lowerS.includes('coral')) copiedBlock = copiedBlock || 'coral_block';
            }

            // Detect SoundType
            for (const s of strings) {
                const mapped = mapSoundName(s);
                if (mapped) { soundRef = mapped; break; }
            }

            // Detect VoxelShape coordinates: Block.box(minX, minY, minZ, maxX, maxY, maxZ)
            let voxelBox = null;
            if (doubles.length >= 6) {
                const d = doubles;
                const minX = Math.min(d[0], d[3]), maxX = Math.max(d[0], d[3]);
                const minY = Math.min(d[1], d[4]), maxY = Math.max(d[1], d[4]);
                const minZ = Math.min(d[2], d[5]), maxZ = Math.max(d[2], d[5]);
                if (maxX <= 16 && maxY <= 16 && maxZ <= 16) {
                    voxelBox = {
                        origin: [Math.round((minX - 8) * 10) / 10, Math.round(minY * 10) / 10, Math.round((minZ - 8) * 10) / 10],
                        size: [Math.round((maxX - minX) * 10) / 10, Math.round((maxY - minY) * 10) / 10, Math.round((maxZ - minZ) * 10) / 10]
                    };
                }
            }

            // Identify which block ID this class belongs to
            const classSimple = bc.name.replace(/\.class$/i, '').toLowerCase();
            const cleanIdCandidates = [];
            cleanIdCandidates.push(classSimple.replace(/block$/i, ''));
            cleanIdCandidates.push(classSimple);

            for (const s of strings) {
                if (/^[a-z0-9_]{3,30}$/.test(s) && !/^(init|main|class|true|false|this|void|root|head)$/i.test(s)) {
                    cleanIdCandidates.push(s);
                }
            }

            // Calculate hardness & resistance
            const baseProps = copiedBlock ? (vanillaCatalog[copiedBlock] || {}) : {};
            let hardness = baseProps.hardness != null ? baseProps.hardness : 1.5;
            let resistance = baseProps.resistance != null ? baseProps.resistance : 6.0;

            const validFloats = floats.filter(f => f > 0 && f <= 100);
            if (validFloats.length >= 2) {
                hardness = Math.round(validFloats[0] * 10) / 10;
                resistance = Math.round(validFloats[1] * 10) / 10;
            } else if (validFloats.length === 1) {
                hardness = Math.round(validFloats[0] * 10) / 10;
                resistance = Math.round(hardness * 4 * 10) / 10;
            }

            const lightEmission = integers.length > 0 ? Math.max(...integers.filter(n => n <= 15)) : (baseProps.lightEmission || 0);
            const isTransparent = hasNoOcclusion || !!baseProps.isTransparent;
            const soundType = soundRef || baseProps.soundType || 'stone';

            for (const cid of cleanIdCandidates) {
                if (!behaviors[cid]) {
                    behaviors[cid] = {
                        hardness,
                        resistance,
                        lightEmission,
                        isTransparent,
                        noCollision: hasNoCollision || !!baseProps.noCollision,
                        soundType,
                        collisionBox: voxelBox
                    };
                }
            }
        }

        // 2. Parse Java source files if present
        for (const src of (modInfo.blockJavaSources || [])) {
            const text = src.content || '';
            const regMatches = text.matchAll(/(?:register\s*\(\s*["']([^"']+)["']|new\s+Identifier\s*\(\s*["'][^"']+["']\s*,\s*["']([^"']+)["']\))/g);
            for (const rm of regMatches) {
                const bId = (rm[1] || rm[2] || '').toLowerCase().trim();
                if (!bId) continue;

                let hardness = 1.5, resistance = 6.0, lightEmission = 0, isTransparent = false, noCollision = false, soundType = 'stone';

                const strMatch = text.match(/\.strength\s*\(\s*([\d\.]+)f?(?:\s*,\s*([\d\.]+)f?)?\s*\)/);
                if (strMatch) {
                    hardness = parseFloat(strMatch[1]) || 1.5;
                    resistance = strMatch[2] ? (parseFloat(strMatch[2]) || hardness * 4) : hardness * 4;
                }

                const lightMatch = text.match(/\.(?:lightLevel|luminance|lightEmission)\s*\([^)]*?(\d+)\s*\)/);
                if (lightMatch) {
                    lightEmission = parseInt(lightMatch[1]) || 0;
                }

                if (text.includes('.noOcclusion()') || text.includes('.nonOpaque()')) isTransparent = true;
                if (text.includes('.noCollision()')) noCollision = true;

                const soundMatch = text.match(/\.(?:sound|sounds)\s*\(\s*(?:SoundType|BlockSoundGroup)\.([A-Z_]+)\s*\)/);
                if (soundMatch) {
                    soundType = mapSoundName(soundMatch[1]) || 'stone';
                }

                const copyMatch = text.match(/\.copy(?:Of)?\s*\(\s*Blocks\.([A-Z_]+)\s*\)/);
                if (copyMatch) {
                    const cKey = copyMatch[1].toLowerCase();
                    const cBase = vanillaCatalog[cKey] || {};
                    if (cBase.hardness != null) hardness = cBase.hardness;
                    if (cBase.resistance != null) resistance = cBase.resistance;
                    if (cBase.soundType) soundType = cBase.soundType;
                    if (cBase.lightEmission) lightEmission = cBase.lightEmission;
                    if (cBase.isTransparent) isTransparent = cBase.isTransparent;
                }

                behaviors[bId] = Object.assign(behaviors[bId] || {}, {
                    hardness,
                    resistance,
                    lightEmission,
                    isTransparent,
                    noCollision,
                    soundType
                });
            }
        }

        return behaviors;
    }

    /**
     * Parses and converts all custom blocks from any Forge, Fabric, NeoForge, or Quilt mod.
     * Produces a generic block descriptor list consumed by BedrockGenerator.buildBlockBehaviorPack
     * and BedrockGenerator.buildBlockResourcePack.
     */
    static parseBlocks(modInfo, zip) {
        const blocks = [];
        const blockMap = {};

        // Parse behaviors from class files & Java sources
        const parsedBehaviors = this.parseBlockBehaviors(modInfo);

        // Process Block Entity Renderers to map block target <-> model class <-> texture path
        const rendererMap = {};
        for (const br of (modInfo.blockRenderers || [])) {
            try {
                const u8 = br.data instanceof Uint8Array ? br.data : new Uint8Array(br.data);
                const dec = new TextDecoder('utf-8');
                const rawStr = dec.decode(u8);
                const texMatch = rawStr.match(/textures\/(?:block|blocks)\/[a-zA-Z0-9_\-\/]+\.png/i);
                const modelMatch = rawStr.match(/([a-zA-Z0-9_]+Model)/);
                const blockMatch = rawStr.match(/([a-zA-Z0-9_]+Block(?:Entity)?)/);

                if (texMatch && (modelMatch || blockMatch)) {
                    const bKey = (blockMatch ? blockMatch[1] : (modelMatch ? modelMatch[1] : ''))
                        .replace(/BlockEntity$/i, '')
                        .replace(/Block$/i, '')
                        .replace(/Model$/i, '')
                        .toLowerCase();
                    rendererMap[bKey] = {
                        texturePath: texMatch[0],
                        modelClass: modelMatch ? modelMatch[1] : null
                    };
                }
            } catch (e) {}
        }

        // ---- helpers ----
        const sortTokens = str => str.toLowerCase().replace(/[^a-z0-9]/g, '_').split('_').filter(Boolean).sort().join('_');

        const findBlockTexture = (blockId) => {
            const target = sortTokens(blockId);
            const cleanId = blockId.toLowerCase();
            const cleanNoBlock = cleanId.replace(/_block$/, '');

            // Priority 0: Check rendererMap
            const rend = rendererMap[cleanId] || rendererMap[cleanNoBlock];
            if (rend && rend.texturePath) {
                const rTex = (modInfo.blockTextures || []).find(t => t.path && t.path.toLowerCase().includes(rend.texturePath.toLowerCase()));
                if (rTex) return rTex;
            }

            // Priority 1: exact name match in blockTextures
            for (const t of modInfo.blockTextures || []) {
                const bName = t.name.replace(/\.png$/i, '').toLowerCase();
                if (bName === cleanId || bName === cleanNoBlock) return t;
            }
            // Priority 2: token-sorted fuzzy match in blockTextures
            for (const t of modInfo.blockTextures || []) {
                const bTokens = sortTokens(t.name.replace(/\.png$/i, ''));
                if (bTokens === target) return t;
            }
            // Priority 3: suffix match (e.g. antlers/antlers_large.png for large_antlers)
            for (const t of modInfo.blockTextures || []) {
                const bName = t.name.replace(/\.png$/i, '').toLowerCase();
                if (bName.endsWith(cleanId) || bName.endsWith(cleanNoBlock) ||
                    cleanId.endsWith(bName) || cleanNoBlock.endsWith(bName)) return t;
            }
            // Priority 4: any texture whose path includes the block id tokens
            const tokens = cleanId.split('_').filter(w => w.length > 2);
            if (tokens.length > 0) {
                for (const t of modInfo.blockTextures || []) {
                    const bPath = t.path ? t.path.toLowerCase() : t.name.toLowerCase();
                    if (tokens.every(tok => bPath.includes(tok))) return t;
                }
            }
            return null;
        };

        // 3D class model lookup
        const find3DClassModel = (blockId) => {
            const cleanIdAlpha = blockId.toLowerCase().replace(/[^a-z0-9]/g, '');
            for (const cm of modInfo.classModels || []) {
                const cAlpha = cm.className.toLowerCase().replace(/model$/i, '').replace(/[^a-z0-9]/g, '');
                if (cAlpha === cleanIdAlpha ||
                    cAlpha === `${cleanIdAlpha}block` ||
                    `${cAlpha}block` === cleanIdAlpha ||
                    cAlpha === cleanIdAlpha.replace(/block$/, '')) {
                    return cm.geometry;
                }
            }
            // Check rendererMap
            const rend = rendererMap[blockId.toLowerCase()] || rendererMap[blockId.toLowerCase().replace(/_block$/, '')];
            if (rend && rend.modelClass) {
                const cm = (modInfo.classModels || []).find(c => c.className.toLowerCase() === rend.modelClass.toLowerCase());
                if (cm && cm.geometry) return cm.geometry;
            }
            return null;
        };

        // GeckoLib geo model lookup for blocks
        const findGeoModel = (blockId) => {
            const cleanIdAlpha = blockId.toLowerCase().replace(/[^a-z0-9]/g, '');
            for (const gm of modInfo.geoModels || []) {
                const gAlpha = gm.name.toLowerCase().replace(/(\.geo)?\.json$/i, '').replace(/[^a-z0-9]/g, '');
                if (gAlpha === cleanIdAlpha || gAlpha === `${cleanIdAlpha}block` || cleanIdAlpha.includes(gAlpha)) {
                    try {
                        return ModelConverter.parseBedrockOrGecko(gm.content);
                    } catch (e) {}
                }
            }
            return null;
        };

        // Sound type fallback inference
        const inferSoundType = (blockId) => {
            const id = blockId.toLowerCase();
            if (/bone|antler|horn|skull|skeleton/.test(id)) return 'bone_block';
            if (/coral|clam|mussel|oyster|shell/.test(id)) return 'coral';
            if (/glass|crystal|ice/.test(id)) return 'glass';
            if (/wood|plank|log|beam|fence/.test(id)) return 'wood';
            if (/sand|gravel|soul/.test(id)) return 'sand';
            if (/wool|cloth|carpet/.test(id)) return 'cloth';
            if (/metal|iron|gold|copper|steel|anvil/.test(id)) return 'metal';
            if (/grass|leaf|leaves/.test(id)) return 'grass';
            if (/snow/.test(id)) return 'snow';
            if (/dirt|mud|clay/.test(id)) return 'gravel';
            return 'stone';
        };

        // ---- resolve the list of real blocks ----
        // Blockstates are the source of truth: every registered block has one, while models/block/
        // also holds sub-models (bubbles, _on, _inventory, templates) that are not blocks.
        const modelByRef = {};
        for (const bm of modInfo.blockModels || []) {
            const m = (bm.path || '').match(/assets\/([^/]+)\/models\/(.+)\.json$/i);
            if (m) modelByRef[`${m[1]}:${m[2]}`.toLowerCase()] = bm;
        }
        const resolveModelRef = ref => {
            if (!ref || typeof ref !== 'string') return null;
            let r = ref.toLowerCase();
            if (!r.includes(':')) r = `minecraft:${r}`;
            return modelByRef[r] || modelByRef[r.replace(':block/', ':blocks/')] || null;
        };
        const stateModelRef = json => {
            if (!json) return null;
            if (json.variants && typeof json.variants === 'object') {
                const v = Object.values(json.variants)[0];
                const e = Array.isArray(v) ? v[0] : v;
                return e && e.model;
            }
            if (Array.isArray(json.multipart)) {
                for (const part of json.multipart) {
                    const a = Array.isArray(part.apply) ? part.apply[0] : part.apply;
                    if (a && a.model) return a.model;
                }
            }
            return null;
        };
        const blockEntries = [];
        if ((modInfo.blockStates || []).length > 0) {
            for (const bs of modInfo.blockStates) {
                const id = bs.name.replace(/\.json$/i, '').toLowerCase();
                const ref = stateModelRef(bs.json);
                const bm = resolveModelRef(ref) ||
                           (modInfo.blockModels || []).find(b => b.name.replace(/\.json$/i, '').toLowerCase() === id) ||
                           { name: `${id}.json`, path: '', json: (ref && /^minecraft:/i.test(ref)) ? { parent: ref } : null };
                blockEntries.push({ id, bm });
            }
        } else {
            for (const bm of modInfo.blockModels || []) {
                blockEntries.push({ id: bm.name.replace(/\.json$/i, '').toLowerCase(), bm });
            }
        }
        const FULL_CUBE_PARENT = /^(?:minecraft:)?(?:block\/)?(cube|cube_all|cube_column|cube_column_horizontal|cube_bottom_top|cube_top|orientable|orientable_with_bottom|orientable_vertical|leaves|cube_mirrored_all|cube_directional)$/i;

        // ---- process each block ----
        for (const { id: cleanId, bm } of blockEntries) {
            if (blockMap[cleanId]) continue;

            let geometry = null;
            let is3D = false;
            let faceTextures = null;

            // 1. Try JSON block model elements first
            if (bm.json && Array.isArray(bm.json.elements) && bm.json.elements.length > 0) {
                try {
                    geometry = ModelConverter.parseMinecraftJsonModel(bm.json, cleanId);
                    if (geometry) is3D = true;
                } catch (e) {}
            } else if (bm.json && bm.json.parent) {
                const parentPath = bm.json.parent.replace(/^[^:]+:/, '');
                const parentModel = (modInfo.blockModels || []).find(b => b.path.toLowerCase().includes(parentPath.toLowerCase()) || b.name.replace(/\.json$/i, '').toLowerCase() === parentPath.split('/').pop().toLowerCase());
                if (parentModel && parentModel.json && Array.isArray(parentModel.json.elements) && parentModel.json.elements.length > 0) {
                    try {
                        geometry = ModelConverter.parseMinecraftJsonModel(parentModel.json, cleanId);
                        if (geometry) is3D = true;
                    } catch (e) {}
                } else if (bm.json.parent.startsWith('minecraft:block/') || bm.json.parent.startsWith('minecraft:item/')) {
                    // Standard Minecraft template resolution (cube_all, cross, stairs, slab, lantern, torch, etc.)
                    try {
                        geometry = ModelConverter.generateVanillaTemplateModel(bm.json.parent, bm.json.textures || {}, cleanId);
                        if (geometry) is3D = true;
                    } catch (e) {}
                }
            }

            // Plain cubes stay full Bedrock blocks (minecraft:geometry.full_block) with per-face textures
            const isFullCube = !!(bm.json && !Array.isArray(bm.json.elements) && FULL_CUBE_PARENT.test(bm.json.parent || ''));
            if (isFullCube) {
                geometry = null;
                is3D = false;
                const t = bm.json.textures || {};
                const pick = (...keys) => {
                    for (const k of keys) {
                        let v = t[k];
                        for (let i = 0; i < 4 && typeof v === 'string' && v.startsWith('#'); i++) v = t[v.slice(1)];
                        if (typeof v === 'string') { const tex = findBlockTexture(v.split(':').pop().split('/').pop()); if (tex) return tex; }
                    }
                    return null;
                };
                const all = pick('all', 'side', 'texture', 'particle');
                const up = pick('top', 'end', 'up', 'all') || all;
                const down = pick('bottom', 'end', 'down', 'all') || all;
                const side = pick('side', 'all') || all;
                const front = pick('front') || side;
                if (up || down || side) {
                    faceTextures = { up, down, north: front, south: side, east: side, west: side };
                }
            }

            // 2. Try Java class model
            if (!geometry && !isFullCube) {
                geometry = find3DClassModel(cleanId);
                if (geometry) is3D = true;
            }

            // 3. Try GeckoLib block model
            if (!geometry && !isFullCube) {
                geometry = findGeoModel(cleanId);
                if (geometry) is3D = true;
            }

            // Find matching texture
            let explicitTex = null;
            if (bm.json && bm.json.textures) {
                const rawTex = bm.json.textures.all || bm.json.textures.texture || bm.json.textures.top || bm.json.textures.cross || Object.values(bm.json.textures)[0];
                if (rawTex && typeof rawTex === 'string') {
                    explicitTex = rawTex.split(':').pop().split('/').pop();
                }
            }
            const matchedTex = (explicitTex ? findBlockTexture(explicitTex) : null) || findBlockTexture(cleanId);

            // Display name from translations
            const langKey1 = `block.${modInfo.modId}.${cleanId}`;
            const langKey2 = `block.${modInfo.modId}.${cleanId}.name`;
            const displayName = modInfo.translations[langKey1] ||
                                modInfo.translations[langKey2] ||
                                cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());

            // Loot table & Recipe
            const loot = (modInfo.blockLootTables || []).find(lt => lt.name.replace(/\.json$/i, '').toLowerCase() === cleanId);
            const recipe = (modInfo.recipes || []).find(r => {
                const rId = r.name.replace(/\.json$/i, '').toLowerCase();
                return rId === cleanId || (r.json && r.json.result && (r.json.result.id || '').split(':').pop().toLowerCase() === cleanId);
            });

            // Behaviors
            const beh = parsedBehaviors[cleanId] || parsedBehaviors[cleanId.replace(/_block$/, '')] || {};
            const hardness = (beh.hardness !== undefined) ? beh.hardness : 1.5;
            const resistance = (beh.resistance !== undefined) ? beh.resistance : Math.round(hardness * 4 * 10) / 10;
            const lightEmission = (beh.lightEmission !== undefined) ? beh.lightEmission : 0;
            const isTransparent = (beh.isTransparent !== undefined) ? beh.isTransparent : false;
            const soundType = beh.soundType || inferSoundType(cleanId);
            const noCollision = !!beh.noCollision;
            const collisionBox = beh.collisionBox || (geometry && geometry.collision_box) || null;

            const block = {
                id: cleanId,
                name: cleanId,
                displayName,
                modid: modInfo.modId,
                type: 'block',
                isBlock: true,
                is3D,
                geometry,
                faceTextures,
                textureUrl: matchedTex ? matchedTex.url : null,
                textureData: matchedTex ? matchedTex.data : null,
                textureName: matchedTex ? matchedTex.name.replace(/\.png$/i, '') : cleanId,
                lootTable: loot ? loot.json : null,
                recipe: recipe ? recipe.json : null,
                soundType,
                hardness,
                resistance,
                lightEmission,
                isTransparent,
                noCollision,
                collisionBox,
                rawModel: bm.json || null
            };

            blocks.push(block);
            blockMap[cleanId] = block;
        }

        // Also pick up any block states that don't have an associated block model
        for (const bs of modInfo.blockStates || []) {
            const cleanId = bs.name.replace(/\.json$/i, '').toLowerCase();
            if (blockMap[cleanId]) continue;

            const displayName = (modInfo.translations[`block.${modInfo.modId}.${cleanId}`]) ||
                                (modInfo.translations[`block.${modInfo.modId}.${cleanId}.name`]) ||
                                cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
            const matchedTex = findBlockTexture(cleanId);
            let geo = find3DClassModel(cleanId) || findGeoModel(cleanId);

            // If no class model, try vanilla cube template
            if (!geo) {
                geo = ModelConverter.generateVanillaTemplateModel('minecraft:block/cube_all', {}, cleanId);
            }

            const beh = parsedBehaviors[cleanId] || parsedBehaviors[cleanId.replace(/_block$/, '')] || {};
            const hardness = (beh.hardness !== undefined) ? beh.hardness : 1.5;
            const resistance = (beh.resistance !== undefined) ? beh.resistance : Math.round(hardness * 4 * 10) / 10;
            const lightEmission = (beh.lightEmission !== undefined) ? beh.lightEmission : 0;
            const isTransparent = (beh.isTransparent !== undefined) ? beh.isTransparent : false;
            const soundType = beh.soundType || inferSoundType(cleanId);
            const noCollision = !!beh.noCollision;
            const collisionBox = beh.collisionBox || (geo && geo.collision_box) || null;

            const block = {
                id: cleanId,
                name: cleanId,
                displayName,
                modid: modInfo.modId,
                type: 'block',
                isBlock: true,
                is3D: !!geo,
                geometry: geo,
                textureUrl: matchedTex ? matchedTex.url : null,
                textureData: matchedTex ? matchedTex.data : null,
                textureName: matchedTex ? matchedTex.name.replace(/\.png$/i, '') : cleanId,
                lootTable: null,
                recipe: null,
                soundType,
                hardness,
                resistance,
                lightEmission,
                isTransparent,
                noCollision,
                collisionBox,
                rawModel: null
            };
            blocks.push(block);
            blockMap[cleanId] = block;
        }

        // Also pick up any block loot tables that don't have an associated block model (data-only blocks)
        for (const lt of ((modInfo.blockStates || []).length ? [] : (modInfo.blockLootTables || []))) {
            const cleanId = lt.name.replace(/\.json$/i, '').toLowerCase();
            if (blockMap[cleanId]) continue;

            const displayName = (modInfo.translations[`block.${modInfo.modId}.${cleanId}`]) ||
                                cleanId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
            const matchedTex = findBlockTexture(cleanId);
            const geo = find3DClassModel(cleanId) || findGeoModel(cleanId);

            const beh = parsedBehaviors[cleanId] || parsedBehaviors[cleanId.replace(/_block$/, '')] || {};
            const hardness = (beh.hardness !== undefined) ? beh.hardness : 1.5;
            const resistance = (beh.resistance !== undefined) ? beh.resistance : Math.round(hardness * 4 * 10) / 10;
            const lightEmission = (beh.lightEmission !== undefined) ? beh.lightEmission : 0;
            const isTransparent = (beh.isTransparent !== undefined) ? beh.isTransparent : false;
            const soundType = beh.soundType || inferSoundType(cleanId);
            const noCollision = !!beh.noCollision;
            const collisionBox = beh.collisionBox || (geo && geo.collision_box) || null;

            const block = {
                id: cleanId,
                name: cleanId,
                displayName,
                modid: modInfo.modId,
                type: 'block',
                isBlock: true,
                is3D: !!geo,
                geometry: geo,
                textureUrl: matchedTex ? matchedTex.url : null,
                textureData: matchedTex ? matchedTex.data : null,
                textureName: matchedTex ? matchedTex.name.replace(/\.png$/i, '') : cleanId,
                lootTable: lt.json || null,
                recipe: null,
                soundType,
                hardness,
                resistance,
                lightEmission,
                isTransparent,
                noCollision,
                collisionBox,
                rawModel: null
            };
            blocks.push(block);
            blockMap[cleanId] = block;
        }

        return blocks;
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = ModParser;
}
