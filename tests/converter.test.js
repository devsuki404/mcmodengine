// End-to-end tests: synthetic mod -> parse -> generate -> structural validation.
// Run: npm test   (add real jars with: MOD_JARS="a.jar;b.jar" npm test)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ModParser, BedrockGenerator, parseFile, unpack } = require('./env');
const { buildTestMod, buildCodeOnlyMod } = require('./fixture');
const { validateAddon, printReport } = require('./validate');

const tmp = name => fs.mkdtempSync(path.join(os.tmpdir(), `mcmodengine-${name}-`));

test('parses the fixture mod into mobs, items and blocks', async () => {
    const mod = await ModParser.parseJar(await buildTestMod(), () => {});
    assert.equal(mod.modId, 'testmod');
    assert.equal(mod.displayName, 'Test Mod');

    const ids = mod.entities.map(e => e.id).sort();
    assert.deepEqual(ids, ['glow_bug', 'rock_golem']);

    const bug = mod.entities.find(e => e.id === 'glow_bug');
    assert.equal(bug.name, 'Glow Bug');
    assert.ok(bug.hasModel, 'glow_bug uses its GeckoLib model');
    assert.equal(bug.geometry.bones.length, 4);
    assert.ok(bug.hasAnimation, 'glow_bug animation is linked');
    assert.ok(bug.textureData && bug.textureData.length > 0);

    const golem = mod.entities.find(e => e.id === 'rock_golem');
    assert.equal(golem.hasModel, false, 'rock_golem has no model and gets a placeholder');
    assert.match(golem.texturePath, /rock_golem/);

    assert.deepEqual(mod.items.map(i => i.id), ['ruby'], 'spawn eggs and block items are not separate items');
    assert.equal(mod.blocks.length, 1);
    assert.equal(mod.blocks[0].id, 'ruby_block');
    assert.equal(mod.blocks[0].is3D, false, 'cube_all is a full block');
    assert.ok(mod.blocks[0].faceTextures, 'full block resolves per-face textures');
});

test('generates a valid add-on from the fixture mod', async () => {
    const mod = await ModParser.parseJar(await buildTestMod(), () => {});
    const pkg = await BedrockGenerator.generateAddon(mod, {});
    assert.equal(pkg.entityCount, 2);
    assert.equal(pkg.itemCount, 1);
    assert.equal(pkg.blockCount, 1);
    assert.equal(pkg.namespace, 'testmod');
    assert.ok(pkg.report.counts.recipes >= 1, 'shaped recipe converted');

    const dir = await unpack(pkg.mcaddonBlob, tmp('fixture'));
    const res = validateAddon(dir);
    if (res.total) printReport(res, 10);
    assert.equal(res.total, 0, 'generated add-on passes structural validation');

    const rp = fs.readdirSync(dir).find(d => d.endsWith('_RP'));
    const bp = fs.readdirSync(dir).find(d => d.endsWith('_BP'));
    const client = JSON.parse(fs.readFileSync(path.join(dir, rp, 'entity/glow_bug.entity.json'), 'utf8'));
    assert.equal(client['minecraft:client_entity'].description.identifier, 'testmod:glow_bug');
    assert.ok(fs.existsSync(path.join(dir, bp, 'loot_tables/entities/testmod/glow_bug.json')));
});

test('selection limits what is written', async () => {
    const mod = await ModParser.parseJar(await buildTestMod(), () => {});
    const pkg = await BedrockGenerator.generateAddon(mod, {
        entities: mod.entities.filter(e => e.id === 'glow_bug'), items: [], blocks: []
    });
    assert.equal(pkg.entityCount, 1);
    assert.equal(pkg.itemCount, 0);
    assert.equal(pkg.blockCount, 0);
    const res = validateAddon(await unpack(pkg.mcaddonBlob, tmp('selection')));
    if (res.total) printReport(res, 10);
    assert.equal(res.total, 0);
});

test('code-only mods report nothing to convert', async () => {
    const mod = await ModParser.parseJar(await buildCodeOnlyMod(), () => {});
    assert.equal(mod.modId, 'codeonly');
    assert.equal(mod.entities.length + mod.items.length + mod.blocks.length, 0);
    await assert.rejects(() => BedrockGenerator.generateAddon(mod, {}), /Nothing selected/);
});

test('PNG encoder writes a decodable PNG', () => {
    const bytes = ModParser.generatePlaceholderPng(16, '#3366cc');
    assert.deepEqual([...bytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    const text = Buffer.from(bytes).toString('latin1');
    assert.ok(text.includes('IHDR') && text.includes('IDAT') && text.includes('IEND'));
});

test('name matching prefers the closest name', () => {
    assert.equal(ModParser.nameScore('grizzly_bear', 'grizzly_bear'), 100);
    assert.equal(ModParser.nameScore('crocodile_egg', 'crocodile'), 0, 'an egg never borrows the mob model');
    assert.ok(ModParser.nameScore('helicopter', 'VillagerHelicopterJavaModel') >= 70, 'qualified model names match');
    assert.equal(ModParser.nameScore('fly', 'flying_fish'), 0, 'short ids only match exactly');
});

// Optional: real mods from disk (not in CI, the jars are not redistributable)
const jars = (process.env.MOD_JARS || '').split(/[;,]/).map(s => s.trim()).filter(Boolean);
for (const jar of jars) {
    test(`real mod: ${path.basename(jar)}`, async () => {
        const mod = await parseFile(jar);
        const total = mod.entities.length + mod.items.length + mod.blocks.length;
        if (!total) {
            await assert.rejects(() => BedrockGenerator.generateAddon(mod, {}), /Nothing selected/);
            return;
        }
        const pkg = await BedrockGenerator.generateAddon(mod, {});
        const res = validateAddon(await unpack(pkg.mcaddonBlob, tmp('real')));
        if (res.total) printReport(res, 10);
        assert.equal(res.total, 0);
    });
}

test('writes recipes and animations the game accepts', async () => {
    const { JSZip } = require('./env');
    const json = { type: 'minecraft:crafting_shaped', pattern: ['SS', 'SR'], key: { S: { tag: 'minecraft:planks' }, R: [{ item: 'testmod:ruby' }] }, result: { id: 'testmod:ruby_block' } };

    // 1.20.5+ recipes with objects or lists as keys used to stop the whole mod from loading
    const zip = await JSZip.loadAsync(Buffer.from(await (await buildTestMod()).arrayBuffer()));
    zip.file('data/testmod/recipe/ruby_frame.json', JSON.stringify(json));
    const jar = new Blob([await zip.generateAsync({ type: 'nodebuffer' })]);
    jar.name = 'testmod.jar';
    const mod = await ModParser.parseJar(jar, () => {});
    assert.equal(mod.entities.length, 2);

    const pkg = await BedrockGenerator.generateAddon(mod, { debug: true });
    const recipe = Object.entries(pkg.bpFiles).find(([f]) => /recipes\/.*ruby_frame/.test(f));
    assert.ok(recipe, 'the recipe is written');
    const shaped = JSON.parse(recipe[1])['minecraft:recipe_shaped'];
    assert.deepEqual(shaped.key.S, { tag: 'minecraft:planks' });
    assert.equal(shaped.key.R.item, 'testmod:ruby');
    assert.ok(shaped.unlock && shaped.unlock.length, 'crafting recipes carry unlock data');
    for (const [f, text] of Object.entries(pkg.rpFiles)) {
        if (!/^animations\//.test(f)) continue;
        for (const [id, a] of Object.entries(JSON.parse(text).animations)) assert.ok(!a.bones || Object.keys(a.bones).length, `${id} has no empty bones object`);
    }
});
