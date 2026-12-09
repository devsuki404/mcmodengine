// Loads the browser scripts into Node the same way index.html does (globals, fixed order).
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

global.JSZip = require(path.join(ROOT, 'lib/jszip.min.js'));
global.BehaviorAnalyzer = require(path.join(ROOT, 'js/behavior-analyzer.js'));
global.ModelConverter = require(path.join(ROOT, 'js/model-converter.js'));
global.BedrockGenerator = require(path.join(ROOT, 'js/bedrock-generator.js'));
global.ModParser = require(path.join(ROOT, 'js/mod-parser.js'));

async function parseFile(file) {
    const blob = new Blob([fs.readFileSync(file)]);
    blob.name = path.basename(file);
    return global.ModParser.parseJar(blob, () => {});
}

/** Writes a generated .mcaddon blob into a folder so the validator can read it. */
async function unpack(mcaddonBlob, dir) {
    fs.rmSync(dir, { recursive: true, force: true });
    const zip = await global.JSZip.loadAsync(Buffer.from(await mcaddonBlob.arrayBuffer()));
    for (const [name, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const out = path.join(dir, name);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, await entry.async('nodebuffer'));
    }
    return dir;
}

module.exports = {
    ROOT,
    JSZip: global.JSZip,
    ModParser: global.ModParser,
    BedrockGenerator: global.BedrockGenerator,
    parseFile,
    unpack
};
