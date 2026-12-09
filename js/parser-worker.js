/**
 * parser-worker.js - Dedicated background Web Worker for off-thread mod archive processing.
 * Executes ZIP decompression, constant-pool analysis, and bytecode simulation in an isolated thread,
 * ensuring the main UI thread stays at a responsive 60 FPS.
 */
/* global importScripts, JSZip, ModelConverter, BehaviorAnalyzer, BedrockGenerator, ModParser */

self.onmessage = async function(e) {
    const data = e.data;
    if (!data || data.type !== 'parse') return;

    const { id, fileOrBuffer, name } = data;

    try {
        // Dynamically load required libraries inside the worker context
        if (typeof JSZip === 'undefined') {
            // same ?v= as the worker URL, so a new deploy never mixes with cached old scripts
            const q = self.location.search || '';
            importScripts(
                '../lib/jszip.min.js',
                'model-converter.js' + q,
                'behavior-analyzer.js' + q,
                'bedrock-generator.js' + q,
                'mod-parser.js' + q
            );
        }

        let inputData = fileOrBuffer;
        if (fileOrBuffer instanceof ArrayBuffer) {
            inputData = new Blob([fileOrBuffer]);
        }
        if (name && inputData) {
            inputData.name = name;
        }

        const modInfo = await ModParser.parseJar(inputData, progress => {
            self.postMessage({ type: 'progress', id, progress });
        });

        self.postMessage({ type: 'success', id, modInfo });
    } catch (err) {
        self.postMessage({
            type: 'error',
            id,
            error: {
                message: err.message || 'Worker error',
                stack: err.stack || ''
            }
        });
    }
};
