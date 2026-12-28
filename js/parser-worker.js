/**
 * Reads a mod in the background, so the page stays smooth: unpacks the archive, reads its files and runs its code
 * in the interpreter. Started by js/mod-loader.js.
 */
/* global importScripts, ModLoader, ModParser */

self.onmessage = async e => {
    const data = e.data;
    if (!data || data.type !== 'parse') return;
    try {
        if (typeof ModParser === 'undefined') {
            // the same ?v= as the worker's own address, so a new version never mixes with old files from the cache
            const v = self.location.search || '';
            importScripts('../lib/jszip.min.js', 'mod-loader.js' + v);
            importScripts(...ModLoader.READER.map(name => name + '.js' + v));
        }
        const file = data.fileOrBuffer instanceof ArrayBuffer ? new Blob([data.fileOrBuffer]) : data.fileOrBuffer;
        if (data.name) file.name = data.name;
        const modInfo = await ModParser.parseJar(file, progress => self.postMessage({ type: 'progress', progress }));
        self.postMessage({ type: 'success', modInfo });
    } catch (err) {
        self.postMessage({ type: 'error', error: { message: (err && err.message) || 'The file could not be read', stack: (err && err.stack) || '' } });
    }
};
