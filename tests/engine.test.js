// The parts that need the code of a mod: tests/fixtures/modern-mod.jar has a tiger, a wisp and a robot
// (made by tests/fixtures/build-modern-mod.js). Settings, animation presets and the preview are tested here, too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BedrockGenerator, parseFile, unpack } = require('./env');
const { validateAddon, printReport } = require('./validate');
const { BedrockEntity } = require('../js/bedrock-entity.js');
const { AnimationPresets } = require('../js/animation-presets.js');
const { Actor } = require('../js/actor.js');

const JAR = path.join(__dirname, 'fixtures', 'modern-mod.jar');
let mod;
test.before(async () => { mod = await parseFile(JAR); });

async function build(options) {
    const pkg = await BedrockGenerator.generateAddon(mod, Object.assign({ debug: true }, options));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcmodengine-engine-'));
    const res = validateAddon(await unpack(pkg.mcaddonBlob, dir));
    if (res.total) printReport(res, 10);
    assert.equal(res.total, 0, 'no broken references');
    fs.rmSync(dir, { recursive: true, force: true });
    return pkg;
}
const behavior = (pkg, id) => JSON.parse(Object.entries(pkg.bpFiles).find(([f]) => new RegExp(`^entities/(.*/)?${id}(\\.[a-z]+)*\\.json$`).test(f))[1])['minecraft:entity'];

test('the code of the mod runs and names what it registers', () => {
    assert.ok(mod.code.ok);
    assert.deepEqual(mod.entities.map(e => e.id).sort(), ['robot', 'tiger', 'wisp']);
    assert.deepEqual(mod.items.map(i => i.id).sort(), ['gear', 'tiger_treat']);
    assert.deepEqual(mod.blocks.map(b => b.id), ['lamp']);
    const tiger = mod.entities.find(e => e.id === 'tiger');
    assert.ok(tiger.hasModel && tiger.hasTexture && tiger.hasAnimation);
    assert.equal(tiger.rec.rig.variants.length, 3, 'three skins');
    assert.ok(tiger.rec.rig.passes.some(p => p.kind === 'glow'), 'glowing eyes');
});

test('without settings the mod is kept as it is', async () => {
    const pkg = await build({});
    assert.equal(pkg.report.warnings.length, 0);
    const c = behavior(pkg, 'tiger').components;
    assert.equal(c['minecraft:health'].max, 30);
    assert.equal(pkg.entityCount, 3);
});

test('settings reach the add-on', async () => {
    const pkg = await build({
        namespace: 'my_pack', packName: 'My pack', version: [2, 1, 0],
        settings: { global: { healthScale: 2, recipes: false, sounds: 'none' }, entities: { tiger: { name: 'Big Cat', health: 50, scale: 1.5, spawn: { biomes: ['desert'], weight: 33 } } }, items: { gear: { stack: 7 } }, blocks: { lamp: { light: 3 } } }
    });
    const all = JSON.stringify([pkg.bpFiles, pkg.rpFiles]);
    const c = behavior(pkg, 'tiger').components;
    assert.equal(c['minecraft:health'].max, 50, 'a mob\'s own number wins over the multiplier');
    assert.equal(behavior(pkg, 'wisp').components['minecraft:health'].max, 12, 'the multiplier counts for the others');
    assert.match(pkg.rpFiles['entity/tiger.entity.json'], /"scale": ?"?[^"]*1\.65/, 'the size the mod has, times the chosen one');
    assert.ok(all.includes('Big Cat'));
    assert.ok(all.includes('my_pack:tiger') && !all.includes('modernmod:'), 'only the chosen namespace is used');
    const files = Object.keys(pkg.bpFiles);
    assert.ok(!files.some(f => /^recipes\//.test(f)), 'recipes are off');
    assert.ok(!Object.keys(pkg.rpFiles).some(f => /\.ogg$/.test(f)), 'sounds are off');
    const rule = pkg.bpFiles[files.find(f => /^spawn_rules\/.*tiger/.test(f))];
    assert.match(rule, /desert/);
    assert.match(rule, /33/);
    assert.match(pkg.bpFiles[files.find(f => /^items\/.*gear/.test(f))], /"minecraft:max_stack_size": ?7/);
    assert.match(pkg.bpFiles[files.find(f => /^blocks\/.*lamp/.test(f))], /"minecraft:light_emission": ?3/);
});

test('the older target builds, too', async () => { await build({ target: 'wide' }); });

test('every animation preset makes a valid add-on', async () => {
    // one build tests the n-th preset of every role on every mob
    const can = mod.entities.map(e => ({ e, roles: BedrockEntity.options({ ns: 'x', id: e.id, rig: e.rec.rig, settings: {}, hint: { kind: 'mob' } }) }));
    const rounds = Math.max(...can.flatMap(c => c.roles.map(r => r.presets.length))), used = new Set();
    for (let i = 0; i < rounds; i++) {
        const entities = {};
        for (const { e, roles } of can) {
            const animations = {};
            for (const r of roles) if (r.presets[i]) { animations[r.role] = { style: r.presets[i].id, speed: 1.5, strength: 0.7 }; used.add(r.role + ':' + r.presets[i].id); }
            entities[e.id] = { animations };
        }
        const pkg = await build({ settings: { entities } });
        for (const [f, text] of Object.entries(pkg.rpFiles)) if (/^animations?/.test(f)) assert.doesNotMatch(String(text), /NaN|undefined|Infinity/, f);
    }
    const total = Object.values(AnimationPresets.roles).reduce((n, r) => n + r.list.length, 0);
    assert.ok(used.size > total * 0.6, `${used.size} of ${total} presets fit the three mobs`);
});

test('the preview plays the converted files', async () => {
    const project = BedrockGenerator.project(mod, {});
    const visible = pic => { let n = 0; for (let i = 3; i < pic.data.length; i += 4) if (pic.data[i]) n++; return n; };
    for (const e of mod.entities) {
        const actor = await Actor.entity(project, e), shots = [];
        for (const at of [0.1, 0.35]) { actor.set('walk'); const pic = Actor.picture(actor, { width: 64, height: 64, at }); assert.ok(visible(pic) > 200, `${e.id} is visible`); shots.push(Buffer.from(pic.data).toString('base64')); }
        // the wisp only bobs up and down, and a picture always centers what it shows
        if (e.id !== 'wisp') assert.ok(shots[0] !== shots[1], `${e.id} moves`);
    }
    assert.ok(visible(Actor.picture(await Actor.block(project, mod.blocks[0]), { width: 64, height: 64 })) > 200);
    assert.ok(visible(Actor.picture(await Actor.item(project, mod.items[0]), { width: 64, height: 64 })) > 200);
});

test('the page loads every script it needs, and shows the same answers as its search data', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
    for (const s of srcs) assert.ok(fs.existsSync(path.join(__dirname, '..', s.split('?')[0])), s);
    assert.equal(new Set([...html.matchAll(/\?v=(\d+)/g)].map(m => m[1])).size, 1, 'one version for all files');
    const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
    const text = s => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&rsquo;/g, "'").replace(/&amp;/g, '&').trim();
    const shown = [...html.matchAll(/<details class="faqitem"><summary><h3>([\s\S]*?)<\/h3><\/summary><p>([\s\S]*?)<\/p>/g)].map(m => [text(m[1]), text(m[2])]);
    const told = data.find(d => d['@type'] === 'FAQPage').mainEntity.map(q => [q.name, q.acceptedAnswer.text]);
    assert.ok(shown.length > 5);
    assert.deepEqual(shown, told);
});

test('the unusual habits of real animal mods', async () => {
    const wild = await parseFile(path.join(__dirname, 'fixtures', 'wild-mod.jar')), rig = id => wild.entities.find(e => e.id === id).rec.rig;
    const files = id => Object.values(rig(id).textures).map(p => p.split('/').pop().replace('.png', '')).sort();
    // renderers and layers registered one by one through the mod's own helper
    assert.deepEqual(wild.entities.map(e => e.id).sort(), ['cactus_beast', 'drowner', 'egg', 'knight', 'limpet', 'mole', 'snake', 'whale', 'whale_shark']);
    for (const e of wild.entities.filter(q => !/^(cactus_beast|egg|limpet|mole)$/.test(q.id))) assert.ok(e.rec.rig && !e.rec.rig.flat, e.id + ' has its own model');
    // looks from data files, and babies in their own texture
    assert.deepEqual(files('whale'), ['whale_baby', 'whale_blue', 'whale_grey']);
    assert.deepEqual(rig('whale').variants.map(v => v.name), ['Blue', 'Grey']);
    assert.match(rig('whale').passes[0].texture, /^query\.is_baby \?/);
    assert.deepEqual(files('whale_shark'), ['whale_shark'], 'a whale shark is no whale');
    // setTexture("copper") in the code
    assert.deepEqual(files('snake'), ['copper', 'emerald']);
    // LLibrary: texture size from the model's fields, clips behind "if (getAnimation() == ATTACK)"
    assert.equal(rig('knight').geometries.default.texture_width, 128);
    const attack = rig('knight').clips.find(c => c.role === 'attack');
    assert.ok(attack && attack.def.arm.rotation, 'the arm swings');
    // a ready-made vanilla body, put back into place by the vanilla pose
    const bone = n => rig('drowner').geometries.default.bones.find(b => b.name === n);
    assert.deepEqual([bone('body').pivot[1], bone('right_arm').pivot[1]], [24, 22]);
    const pkg = await BedrockGenerator.generateAddon(wild, { debug: true }), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcmodengine-wild-'));
    const res = validateAddon(await unpack(pkg.mcaddonBlob, dir));
    if (res.total) printReport(res, 10);
    assert.equal(res.total, 0, 'no broken references');
    fs.rmSync(dir, { recursive: true, force: true });
    // ---- behaviour
    const all = id => { const e = behavior(pkg, id); return Object.assign({}, ...Object.values(e.component_groups || {}), e.components); }, does = (id, what) => Object.keys(all(id)).some(k => k.startsWith('minecraft:' + what));
    // settings kept as a JSON text; a FLYING_SPEED alone does not make a flyer
    assert.deepEqual([all('mole')['minecraft:health'].value, all('mole')['minecraft:movement'].value], [13, 0.21]);
    assert.ok(does('mole', 'behavior.random_stroll') && !does('mole', 'behavior.melee') && !does('mole', 'navigation.fly') && !does('mole', 'can_fly'), 'a peaceful walker');
    // shells and eggs stay where they are
    assert.equal(all('limpet')['minecraft:health'].value, 4);
    assert.ok(all('limpet')['minecraft:breathable'].breathes_water);
    for (const id of ['limpet', 'egg']) { assert.equal(all(id)['minecraft:movement'].value, 0, id); assert.ok(!does(id, 'behavior.random') && !does(id, 'behavior.panic'), id + ' does not walk'); }
    // Java's default speed 0.7 with a pace of 0.4: the same product in Bedrock's terms
    assert.equal(all('cactus_beast')['minecraft:movement'].value, 0.25);
    assert.equal(all('cactus_beast')['minecraft:behavior.random_stroll'].speed_multiplier, 1.12);
});
