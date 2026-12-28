/**
 * Opens a mod file for the page: a background worker reads it (js/parser-worker.js), the page only gets the result.
 *
 *   await ModLoader.load(file, progress => {})   -> the mod, see js/mod-data.js; mod.read(path) gives single files
 */

/* global JSZip, ModData, ModParser */
const ModLoader = (() => {
    'use strict';
    /** What reads a mod, in loading order. The page itself doesn't need these files. */
    const READER = ['model-converter', 'behavior-analyzer', 'java-class', 'java-constants', 'java-names', 'sym-expr', 'java-vm', 'java-minecraft', 'java-mod', 'java-goals', 'bedrock-ids', 'java-spawns', 'java-items', 'bone-math', 'file-rig', 'java-convert', 'mod-code', 'bedrock-data', 'mod-data', 'mod-parser'];

    /** The ?v= of this script's own address: a new version never mixes with old files from the cache. */
    const version = () => { try { const tag = document.querySelector('script[src*="mod-loader.js"]'), m = tag && /\?v=[\w.-]+/.exec(tag.getAttribute('src')); return m ? m[0] : ''; } catch (e) { return ''; } };

    function finish(mod, file) {
        mod.iconUrl = mod.customIcon ? URL.createObjectURL(new Blob([mod.customIcon], { type: 'image/png' })) : null;
        // addresses made inside the worker ended with it; pictures are read from the file when something shows them
        for (const kind of ['entities', 'items', 'blocks']) for (const o of mod[kind] || []) if (o.textureUrl) o.textureUrl = null;
        return ModData.attach(mod, async () => JSZip.loadAsync(await file.arrayBuffer()));
    }

    function inWorker(file, buffer, onProgress) {
        return new Promise((resolve, reject) => {
            const worker = new Worker('js/parser-worker.js' + version());
            let started = false;
            const stop = () => worker.terminate();
            worker.onmessage = e => {
                const m = e.data || {};
                started = true;
                if (m.type === 'progress') onProgress(m.progress);
                else if (m.type === 'success') { stop(); resolve(m.modInfo); } else if (m.type === 'error') { stop(); reject(Object.assign(new Error(m.error ? m.error.message : 'The file could not be read'), { fromReader: true })); }
            };
            worker.onerror = e => { stop(); reject(Object.assign(new Error(e.message || 'The reader stopped'), { fromReader: started })); };
            worker.postMessage({ type: 'parse', fileOrBuffer: buffer, name: file.name }, [buffer]);
        });
    }

    /** Without a worker the page reads the mod itself; the reader's scripts are only fetched then. */
    async function here(file, onProgress) {
        const have = new Set([...document.scripts].map(s => (s.getAttribute('src') || '').split('?')[0]));
        for (const name of READER) {
            const src = 'js/' + name + '.js';
            if (have.has(src)) continue;
            await new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = src + version(); s.onload = resolve; s.onerror = () => reject(new Error('Could not load ' + src)); document.head.appendChild(s); });
        }
        return ModParser.parseJar(file, onProgress);
    }

    async function load(file, onProgress = () => {}) {
        onProgress({ phase: 'loading', message: 'Opening the file...' });
        let mod;
        try { mod = await inWorker(file, await file.arrayBuffer(), onProgress); } catch (err) {
            if (err.fromReader) throw err;
            console.warn('No background worker here, reading on the page:', err);
            mod = await here(file, onProgress);
        }
        return finish(mod, file);
    }

    return { load, READER };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { ModLoader };
else if (typeof self !== 'undefined') self.ModLoader = ModLoader;
