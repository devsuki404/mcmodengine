// End-to-end tests: synthetic mod -> parse -> generate -> structural validation.
// Run: npm test   (add real jars with: MOD_JARS="a.jar;b.jar" npm test)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ModParser, BedrockGenerator, parseFile, unpack } = require('./env');
const { buildTestMod, buildCodeOnlyMod } = require('./fixture');
const { Png } = require('../js/png.js');
const { Molang } = require('../js/molang.js');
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

test('models look like they do in Java', async () => {
    const mod = await parseFile(path.join(__dirname, 'fixtures/looks-mod.jar'));
    for (const e of mod.entities) e.extra = false;          // the raft is left out by default
    const pkg = await BedrockGenerator.generateAddon(mod, {}), rp = p => JSON.parse(pkg.rpFiles[p]), bp = p => JSON.parse(pkg.bpFiles[p])['minecraft:block'].components;
    const client = id => rp(`entity/${id}.entity.json`)['minecraft:client_entity'].description, models = id => rp(`models/entity/${id}.geo.json`)['minecraft:geometry'], uvs = bone => (bone.cubes || []).map(c => c.uv.join());
    const picture = id => Png.decode(pkg.rpFiles[client(id).textures.default + '.png']);
    const res = validateAddon(await unpack(pkg.mcaddonBlob, tmp('looks')));
    if (res.total) printReport(res, 10);
    assert.equal(res.total, 0);

    // PlayerModel: 64x64, a left arm and leg of their own, a second layer around every limb
    const [player] = models('keeper'), skin = Object.fromEntries(player.bones.filter(b => b.cubes).map(b => [b.name, uvs(b).join(' ')]));
    assert.deepEqual([player.description.texture_width, player.description.texture_height], [64, 64]);
    assert.deepEqual(skin, { head: '0,0', hat: '32,0', body: '16,16', jacket: '16,32', right_arm: '40,16', right_sleeve: '40,32', left_arm: '32,48', left_sleeve: '48,48', right_leg: '0,16', right_pants: '0,32', left_leg: '16,48', left_pants: '0,48' });
    assert.equal(player.bones.find(b => b.name === 'left_sleeve').parent, 'left_arm', 'the second layer moves with its limb');
    // its picture is solid enough for the cut-out material, with Java's limit of a tenth
    assert.deepEqual(client('keeper').materials, { default: 'entity_alphatest' });
    const keeper = await picture('keeper'), alpha = (x, y) => keeper.data[(y * keeper.width + x) * 4 + 3];
    assert.deepEqual([alpha(17, 21), alpha(17, 22), alpha(30, 30)], [255, 0, 255], '20 % stays, 5 % goes');

    // a model that sits already gets no sitting animation, the standing one keeps it
    const lemur = client('lemur'), sits = Object.keys(lemur.animations).filter(a => a.startsWith('sit_'));
    assert.equal(sits.length, 1);
    assert.ok(lemur.scripts.animate.some(a => a[sits[0]] && a[sits[0]].startsWith('!query.is_sitting')));
    assert.ok(lemur.scripts.animate.some(a => a.idle_sitting_lemur === 'query.is_sitting'), 'its own movement does not fade out');

    // it is not tamed here, so it sits down by itself now and then
    assert.equal(JSON.parse(pkg.bpFiles['entities/lemur.json'])['minecraft:entity'].components['minecraft:behavior.random_sitting'].cooldown, 20);

    // see-through: the solid core first, the bell blended over it
    const jelly = client('jelly'), rcs = rp('render_controllers/jelly.render_controllers.json').render_controllers, [solid, glass] = jelly.render_controllers.map(r => rcs[r]);
    assert.deepEqual(jelly.materials, { default: 'entity_alphatest', translucent: 'entity_alphablend' });
    assert.deepEqual([solid.materials, solid.part_visibility], [[{ '*': 'Material.default' }], [{ '*': true }, { bell: false }]]);
    assert.deepEqual([glass.materials, glass.part_visibility], [[{ '*': 'Material.translucent' }], [{ '*': false }, { bell: true }]]);
    const bell = await picture('jelly');
    assert.equal(Png.softness(bell, [[10, 10, 20, 10]]), 1, 'the bell keeps its half see-through pixels');
    assert.equal(Png.softness(bell, [[0, 40, 16, 8]]), 0);

    // the water mask is never seen
    assert.deepEqual(models('raft').flatMap(g => g.bones.filter(b => b.cubes).map(b => b.name)), ['hull']);

    // blocks: only parts of the default state are always there
    assert.deepEqual(rp('models/blocks/fruit_bowl.geo.json')['minecraft:geometry'].flatMap(g => g.bones.map(b => b.name)), ['fruit_bowl']);
    const wall = bp('blocks/brick_wall.json'), post = wall['minecraft:geometry'].bone_visibility.brick_wall_post;
    const shown = (...sides) => !!Molang.evaluate(post, { query: { block_state: s => sides.includes(s.replace('minecraft:connection_', '')) } });
    assert.deepEqual([shown(), shown('north'), shown('north', 'east'), shown('north', 'south', 'east')], [true, true, true, true]);
    assert.deepEqual([shown('north', 'south'), shown('east', 'west'), shown('north', 'south', 'east', 'west')], [false, false, false]);
    assert.deepEqual(wall['minecraft:destructible_by_mining'], { base_time_to_destroy: 60 });
    assert.deepEqual(wall['minecraft:tags'], ['minecraft:is_pickaxe_item_destructible']);
    assert.ok(Object.values(wall['minecraft:material_instances']).every(m => typeof m.ambient_occlusion !== 'boolean'));

    // one shape needs the newer block format: the boxes of the others follow it
    const lamp = JSON.parse(pkg.bpFiles['blocks/lamp.json']), other = lamp['minecraft:block'].permutations.map(p => p.components['minecraft:collision_box']);
    assert.equal(lamp.format_version, '1.26.70');
    assert.deepEqual(bp('blocks/lamp.json')['minecraft:collision_box'], [{ min: [4, 0, 4], max: [12, 6, 12] }]);
    assert.deepEqual(other, [[{ min: [4, 0, 4], max: [12, 2, 12] }, { min: [7, 2, 7], max: [9, 16, 9] }]]);
});

test('the validator finds what the game would show wrongly', async () => {
    const mod = await parseFile(path.join(__dirname, 'fixtures/looks-mod.jar'));
    const pkg = await BedrockGenerator.generateAddon(mod, {}), dir = await unpack(pkg.mcaddonBlob, tmp('broken'));
    const change = (file, f) => { const p = path.join(dir, file), j = JSON.parse(fs.readFileSync(p, 'utf8')); f(j); fs.writeFileSync(p, JSON.stringify(j)); };
    const kinds = () => Object.fromEntries(Object.entries(validateAddon(dir).issues).map(([k, l]) => [k, l.length]));
    assert.deepEqual(kinds(), {});
    change('looksmod_BP/blocks/brick_wall.json', j => {
        const c = j['minecraft:block'].components;
        c['minecraft:destructible_by_mining'] = { seconds_to_destroy: 3 };
        c['minecraft:tags'] = ['stone'];
        c['tag:metal'] = {};
        c['minecraft:material_instances']['*'].ambient_occlusion = false;
        delete c['minecraft:geometry'].bone_visibility.brick_wall_post;
    });
    change('looksmod_BP/blocks/lamp.json', j => { j['minecraft:block'].components['minecraft:collision_box'] = { origin: [-4, 0, -4], size: [8, 6, 8] }; });
    change('looksmod_BP/entities/lemur.json', j => {
        const c = j['minecraft:entity'].components;
        c['minecraft:behavior.random_sitting'].cooldown_time = 20;
        c['minecraft:timer'] = { time: { min: 1, max: 2 } };      // right from 1.26.60 only
        c['minecraft:behavior.random_hover'] = { hover_height: [1, 4] };
    });
    change('looksmod_RP/entity/lemur.entity.json', j => { const a = j['minecraft:client_entity'].description.animations; a.sit_sit_sitting_lemur = a.sit_sit; });
    change('looksmod_RP/models/entity/keeper.geo.json', j => { j['minecraft:geometry'][0].description.texture_height = 32; });
    change('looksmod_RP/entity/jelly.entity.json', j => { j['minecraft:client_entity'].description.materials.translucent = 'entity_alphatest'; });
    assert.deepEqual(kinds(), { 'entity-format': 2, 'block-format': 5, 'block-wall-post': 1, 'sits-twice': 1, 'skin-layout': 1, 'cutout-soft-pixels': 1 });
});
