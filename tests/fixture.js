// Builds small synthetic Java mods in memory so the converter can be tested without shipping real (licensed) jars.
const { JSZip, ModParser } = require('./env');

const png = (size, rgb) => Buffer.from(ModParser.encodePng(size, size, (x, y) => {
    const shade = (x + y) % 2 ? 0 : 24;
    return [Math.max(0, rgb[0] - shade), Math.max(0, rgb[1] - shade), Math.max(0, rgb[2] - shade), 255];
}));

const json = o => JSON.stringify(o, null, 2);

/** A Fabric mod with one modelled + animated mob, one texture-only mob, an item, a block, a recipe and a loot table. */
async function buildTestMod() {
    const z = new JSZip();
    const A = 'assets/testmod/';
    z.file('fabric.mod.json', json({ schemaVersion: 1, id: 'testmod', name: 'Test Mod', version: '1.0.0', authors: ['Tester'], description: 'Fixture mod' }));
    z.file(A + 'lang/en_us.json', json({
        'entity.testmod.glow_bug': 'Glow Bug',
        'entity.testmod.rock_golem': 'Rock Golem',
        'item.testmod.ruby': 'Ruby',
        'item.testmod.glow_bug_spawn_egg': 'Glow Bug Spawn Egg',
        'block.testmod.ruby_block': 'Block of Ruby'
    }));

    // Mob 1: GeckoLib geometry + animation + texture
    z.file(A + 'geo/glow_bug.geo.json', json({
        format_version: '1.12.0',
        'minecraft:geometry': [{
            description: { identifier: 'geometry.glow_bug', texture_width: 32, texture_height: 32 },
            bones: [
                { name: 'body', pivot: [0, 4, 0], cubes: [{ origin: [-3, 2, -4], size: [6, 4, 8], uv: [0, 0] }] },
                { name: 'head', parent: 'body', pivot: [0, 5, -4], cubes: [{ origin: [-2, 3, -7], size: [4, 3, 3], uv: [0, 12] }] },
                { name: 'leg0', parent: 'body', pivot: [-2, 2, 0], cubes: [{ origin: [-3, 0, -1], size: [1, 2, 1], uv: [20, 0] }] },
                { name: 'leg1', parent: 'body', pivot: [2, 2, 0], cubes: [{ origin: [2, 0, -1], size: [1, 2, 1], uv: [20, 0] }] }
            ]
        }]
    }));
    z.file(A + 'animations/glow_bug.animation.json', json({
        format_version: '1.8.0',
        animations: {
            'animation.glow_bug.walk': { loop: true, animation_length: 1, bones: { leg0: { rotation: { '0.0': [20, 0, 0], '0.5': [-20, 0, 0], '1.0': [20, 0, 0] } } } },
            'animation.glow_bug.idle': { loop: true, animation_length: 2, bones: { head: { rotation: { '0.0': [0, 0, 0], '1.0': [5, 0, 0], '2.0': [0, 0, 0] } } } }
        }
    }));
    z.file(A + 'textures/entity/glow_bug.png', png(32, [90, 200, 120]));

    // Mob 2: texture only -> placeholder model
    z.file(A + 'textures/entity/rock_golem/rock_golem.png', png(64, [120, 120, 130]));
    z.file(A + 'models/item/glow_bug_spawn_egg.json', json({ parent: 'minecraft:item/template_spawn_egg' }));

    // Item
    z.file(A + 'models/item/ruby.json', json({ parent: 'minecraft:item/generated', textures: { layer0: 'testmod:item/ruby' } }));
    z.file(A + 'textures/item/ruby.png', png(16, [200, 30, 60]));

    // Full cube block with blockstate
    z.file(A + 'blockstates/ruby_block.json', json({ variants: { '': { model: 'testmod:block/ruby_block' } } }));
    z.file(A + 'models/block/ruby_block.json', json({ parent: 'minecraft:block/cube_all', textures: { all: 'testmod:block/ruby_block' } }));
    z.file(A + 'models/item/ruby_block.json', json({ parent: 'testmod:block/ruby_block' }));
    z.file(A + 'textures/block/ruby_block.png', png(16, [170, 20, 50]));

    // Data
    z.file('data/testmod/recipes/ruby_block.json', json({
        type: 'minecraft:crafting_shaped',
        pattern: ['###', '###', '###'],
        key: { '#': { item: 'testmod:ruby' } },
        result: { item: 'testmod:ruby_block', count: 1 }
    }));
    z.file('data/testmod/loot_tables/entities/glow_bug.json', json({
        type: 'minecraft:entity',
        pools: [{ rolls: 1, entries: [{ type: 'minecraft:item', name: 'testmod:ruby' }] }]
    }));
    z.file('data/testmod/loot_tables/blocks/ruby_block.json', json({
        type: 'minecraft:block',
        pools: [{ rolls: 1, entries: [{ type: 'minecraft:item', name: 'testmod:ruby_block' }] }]
    }));

    return asBlob(z, 'testmod-1.0.0.jar');
}

/** A code-only mod: metadata and classes, nothing that can become Bedrock content. */
async function buildCodeOnlyMod() {
    const z = new JSZip();
    z.file('fabric.mod.json', json({ schemaVersion: 1, id: 'codeonly', name: 'Code Only', version: '0.1.0' }));
    z.file('com/example/codeonly/CodeOnly.class', Buffer.from([0xCA, 0xFE, 0xBA, 0xBE, 0, 0, 0, 61]));
    return asBlob(z, 'codeonly-0.1.0.jar');
}

async function asBlob(zip, name) {
    const buf = await zip.generateAsync({ type: 'uint8array' });
    const blob = new Blob([buf]);
    blob.name = name;
    return blob;
}

module.exports = { buildTestMod, buildCodeOnlyMod };
