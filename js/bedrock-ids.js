/**
 * Java names -> Bedrock names: items and blocks that were renamed, item tags, biomes.
 *
 *   BedrockIds.item('minecraft:lily_pad')            -> 'minecraft:waterlily'   (null when Bedrock has no such item)
 *   BedrockIds.tag('forge:ingots/iron', tags)        -> { items: ['minecraft:iron_ingot'] }  or  { tag: 'minecraft:planks' }
 *   BedrockIds.biomes(['#minecraft:is_forest'], t)   -> ['forest', 'flower_forest', ...]     keys; 'ocean+deep' = both tags
 *   BedrockIds.biomeFilter(['forest', 'ocean+deep']) -> the filter for a spawn rule
 */
const BedrockIds = (() => {
    'use strict';
    const pairs = text => new Map(text.trim().split(/\s+/).map(p => p.split('=')));

    // ------------------------------------------------------------------ items
    const RENAMED = pairs(`
        scute=turtle_scute snow_block=snow snow=snow_layer magma_block=magma nether_bricks=nether_brick nether_brick=netherbrick red_nether_bricks=red_nether_brick
        end_stone_bricks=end_bricks slime_block=slime dead_bush=deadbush lily_pad=waterlily cobweb=web terracotta=hardened_clay jack_o_lantern=lit_pumpkin spawner=mob_spawner
        note_block=noteblock powered_rail=golden_rail nether_quartz_ore=quartz_ore map=empty_map dirt_path=grass_path grass=short_grass melon=melon_block bricks=brick_block
        stone_slab=normal_stone_slab stone_stairs=normal_stone_stairs cobblestone_stairs=stone_stairs prismarine_brick_stairs=prismarine_bricks_stairs
        end_stone_brick_stairs=end_brick_stairs shulker_box=undyed_shulker_box stonecutter=stonecutter_block rooted_dirt=dirt_with_roots
        flowering_azalea_leaves=azalea_leaves_flowered small_dripleaf=small_dripleaf_block waxed_copper_block=waxed_copper item_frame=frame glow_item_frame=glow_frame
        oak_door=wooden_door oak_button=wooden_button oak_pressure_plate=wooden_pressure_plate oak_trapdoor=trapdoor oak_fence_gate=fence_gate
        light_gray_glazed_terracotta=silver_glazed_terracotta tipped_arrow=arrow zombified_piglin_spawn_egg=zombie_pigman_spawn_egg kelp_plant=kelp
        cave_vines=glow_berries redstone_wire=redstone wheat_block=wheat sea_grass=seagrass iron_chain=chain`);
    const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
    for (const c of COLORS) { RENAMED.set(c + '_bed', 'bed'); RENAMED.set(c + '_banner', 'banner'); }
    /** Java items Bedrock doesn't have. */
    const ABSENT = new Set('air debug_stick knowledge_book spectral_arrow furnace_minecart petrified_oak_slab light player_wall_head potato_peels'.split(' '));

    /** Tags a Bedrock recipe can use directly. */
    const RECIPE_TAGS = pairs(`
        minecraft:planks=minecraft:planks minecraft:logs=minecraft:logs minecraft:logs_that_burn=minecraft:logs_that_burn minecraft:wool=minecraft:wool forge:wool=minecraft:wool c:wools=minecraft:wool c:wool=minecraft:wool
        minecraft:stone_crafting_materials=minecraft:stone_crafting_materials minecraft:stone_tool_materials=minecraft:stone_tool_materials minecraft:soul_fire_base_blocks=minecraft:soul_fire_base_blocks
        minecraft:coals=minecraft:coals minecraft:crimson_stems=minecraft:crimson_stems minecraft:warped_stems=minecraft:warped_stems minecraft:mangrove_logs=minecraft:mangrove_logs`);

    const FISH = 'cod salmon tropical_fish pufferfish', MEAT = 'beef porkchop chicken mutton rabbit', COOKED = 'cooked_beef cooked_porkchop cooked_chicken cooked_mutton cooked_rabbit';
    const SMALL_FLOWERS = 'dandelion poppy blue_orchid allium azure_bluet red_tulip orange_tulip white_tulip pink_tulip oxeye_daisy cornflower lily_of_the_valley';
    const SEEDS = 'wheat_seeds beetroot_seeds melon_seeds pumpkin_seeds';
    /** Tag path (without its namespace) -> items. */
    const TAGS = new Map(Object.entries({
        'fishes': FISH, 'raw_fishes': FISH, 'foods/raw_fish': FISH, 'raw_fish': FISH, 'foods/raw_fishes': FISH, 'cooked_fishes': 'cooked_cod cooked_salmon', 'foods/cooked_fish': 'cooked_cod cooked_salmon', 'cooked_fish': 'cooked_cod cooked_salmon',
        'meat': MEAT + ' ' + COOKED + ' rotten_flesh', 'wolf_food': MEAT + ' ' + COOKED + ' rotten_flesh', 'foods/raw_meat': MEAT, 'raw_meat': MEAT, 'raw_meats': MEAT, 'foods/raw_meats': MEAT, 'foods/cooked_meat': COOKED, 'cooked_meat': COOKED,
        'raw_beef': 'beef', 'raw_chicken': 'chicken', 'raw_pork': 'porkchop', 'raw_mutton': 'mutton', 'raw_rabbit': 'rabbit', 'cat_food': 'cod salmon', 'ocelot_food': 'cod salmon', 'axolotl_food': 'tropical_fish_bucket',
        'small_flowers': SMALL_FLOWERS, 'flowers': SMALL_FLOWERS + ' sunflower lilac rose_bush peony', 'tall_flowers': 'sunflower lilac rose_bush peony', 'bee_food': SMALL_FLOWERS,
        'seeds': SEEDS, 'chicken_food': SEEDS, 'parrot_food': SEEDS, 'seeds/wheat': 'wheat_seeds', 'seeds/pumpkin': 'pumpkin_seeds', 'seeds/melon': 'melon_seeds', 'seeds/beetroot': 'beetroot_seeds',
        'crops': 'wheat carrot potato beetroot', 'crops/wheat': 'wheat', 'crops/carrot': 'carrot', 'crops/potato': 'potato', 'crops/beetroot': 'beetroot', 'crops/nether_wart': 'nether_wart',
        'fruits': 'apple melon_slice sweet_berries glow_berries', 'foods/fruit': 'apple melon_slice sweet_berries glow_berries', 'foods/berry': 'sweet_berries glow_berries', 'foods/berries': 'sweet_berries glow_berries', 'berries': 'sweet_berries glow_berries', 'fox_food': 'sweet_berries glow_berries',
        'vegetables': 'carrot potato beetroot', 'foods/vegetable': 'carrot potato beetroot', 'foods/bread': 'bread', 'bread': 'bread', 'cow_food': 'wheat', 'sheep_food': 'wheat', 'goat_food': 'wheat', 'pig_food': 'carrot potato beetroot', 'rabbit_food': 'carrot golden_carrot dandelion',
        'horse_food': 'wheat sugar hay_block apple golden_carrot golden_apple', 'panda_food': 'bamboo', 'turtle_food': 'seagrass', 'frog_food': 'slime_ball', 'llama_food': 'wheat hay_block', 'camel_food': 'cactus', 'hoglin_food': 'crimson_fungus', 'strider_food': 'warped_fungus',
        'rods/wooden': 'stick', 'wooden_rods': 'stick', 'rods/blaze': 'blaze_rod', 'blaze_rods': 'blaze_rod', 'rods': 'stick blaze_rod', 'rods/breeze': 'breeze_rod',
        'ingots/iron': 'iron_ingot', 'iron_ingots': 'iron_ingot', 'ingots/gold': 'gold_ingot', 'gold_ingots': 'gold_ingot', 'ingots/copper': 'copper_ingot', 'copper_ingots': 'copper_ingot', 'ingots/netherite': 'netherite_ingot', 'netherite_ingots': 'netherite_ingot', 'ingots/brick': 'brick', 'bricks/normal': 'brick', 'ingots/nether_brick': 'netherbrick', 'bricks/nether': 'netherbrick',
        'raw_materials/iron': 'raw_iron', 'raw_materials/gold': 'raw_gold', 'raw_materials/copper': 'raw_copper', 'raw_iron_ores': 'raw_iron', 'raw_gold_ores': 'raw_gold', 'raw_copper_ores': 'raw_copper',
        'nuggets/iron': 'iron_nugget', 'iron_nuggets': 'iron_nugget', 'nuggets/gold': 'gold_nugget', 'gold_nuggets': 'gold_nugget',
        'gems/diamond': 'diamond', 'diamonds': 'diamond', 'gems/emerald': 'emerald', 'emeralds': 'emerald', 'gems/amethyst': 'amethyst_shard', 'amethysts': 'amethyst_shard', 'gems/quartz': 'quartz', 'quartz': 'quartz', 'gems/lapis': 'lapis_lazuli', 'lapis': 'lapis_lazuli', 'gems/prismarine': 'prismarine_crystals',
        'dusts/redstone': 'redstone', 'redstone_dusts': 'redstone', 'dusts/glowstone': 'glowstone_dust', 'glowstone_dusts': 'glowstone_dust', 'dusts/prismarine': 'prismarine_shard',
        'leather': 'leather', 'leathers': 'leather', 'bones': 'bone', 'feathers': 'feather', 'string': 'string', 'strings': 'string', 'gunpowder': 'gunpowder', 'gunpowders': 'gunpowder', 'eggs': 'egg', 'slimeballs': 'slime_ball', 'slime_balls': 'slime_ball', 'ender_pearls': 'ender_pearl', 'nether_stars': 'nether_star', 'mushrooms': 'brown_mushroom red_mushroom', 'heads': 'skeleton_skull', 'skulls': 'skeleton_skull', 'shears': 'shears', 'tools/shears': 'shears', 'tools/shear': 'shears',
        'cobblestone': 'cobblestone', 'cobblestones': 'cobblestone', 'cobblestone/normal': 'cobblestone', 'cobblestones/normal': 'cobblestone', 'cobblestone/deepslate': 'cobbled_deepslate', 'stone': 'stone', 'stones': 'stone', 'glass': 'glass', 'glass_blocks': 'glass', 'glass/colorless': 'glass', 'glass_blocks/colorless': 'glass', 'glass_panes': 'glass_pane', 'glass_panes/colorless': 'glass_pane', 'obsidian': 'obsidian', 'obsidians': 'obsidian', 'sand': 'sand', 'sands': 'sand', 'sand/colorless': 'sand', 'sands/colorless': 'sand', 'sand/red': 'red_sand', 'sands/red': 'red_sand', 'gravel': 'gravel', 'gravels': 'gravel', 'netherrack': 'netherrack', 'netherracks': 'netherrack', 'end_stones': 'end_stone', 'sandstone': 'sandstone',
        'storage_blocks/iron': 'iron_block', 'storage_blocks/gold': 'gold_block', 'storage_blocks/diamond': 'diamond_block', 'storage_blocks/emerald': 'emerald_block', 'storage_blocks/redstone': 'redstone_block', 'storage_blocks/copper': 'copper_block', 'storage_blocks/coal': 'coal_block', 'storage_blocks/lapis': 'lapis_block', 'storage_blocks/netherite': 'netherite_block', 'storage_blocks/quartz': 'quartz_block', 'storage_blocks/bone_meal': 'bone_block', 'storage_blocks/slime': 'slime_block', 'storage_blocks/wheat': 'hay_block',
        'ores/iron': 'iron_ore', 'ores/gold': 'gold_ore', 'ores/diamond': 'diamond_ore', 'ores/coal': 'coal_ore', 'ores/copper': 'copper_ore', 'ores/emerald': 'emerald_ore', 'ores/lapis': 'lapis_ore', 'ores/redstone': 'redstone_ore', 'ores/quartz': 'nether_quartz_ore', 'ores/netherite_scrap': 'ancient_debris',
        'chests': 'chest', 'chests/wooden': 'chest', 'wooden_chests': 'chest', 'barrels': 'barrel', 'barrels/wooden': 'barrel', 'arrows': 'arrow', 'boats': 'oak_boat', 'saplings': 'oak_sapling spruce_sapling birch_sapling jungle_sapling acacia_sapling dark_oak_sapling', 'leaves': 'oak_leaves spruce_leaves birch_leaves jungle_leaves acacia_leaves dark_oak_leaves',
        'planks': 'oak_planks spruce_planks birch_planks jungle_planks acacia_planks dark_oak_planks', 'logs': 'oak_log spruce_log birch_log jungle_log acacia_log dark_oak_log', 'logs_that_burn': 'oak_log spruce_log birch_log jungle_log acacia_log dark_oak_log', 'wool': 'white_wool', 'wools': 'white_wool',
        'trapdoors': 'oak_trapdoor spruce_trapdoor birch_trapdoor jungle_trapdoor acacia_trapdoor dark_oak_trapdoor iron_trapdoor', 'doors': 'oak_door spruce_door birch_door jungle_door acacia_door dark_oak_door iron_door', 'fence_gates': 'oak_fence_gate spruce_fence_gate birch_fence_gate jungle_fence_gate acacia_fence_gate dark_oak_fence_gate', 'fences_gates': 'oak_fence_gate spruce_fence_gate birch_fence_gate jungle_fence_gate acacia_fence_gate dark_oak_fence_gate', 'walls': 'cobblestone_wall mossy_cobblestone_wall stone_brick_wall brick_wall', 'pressure_plates': 'oak_pressure_plate stone_pressure_plate', 'banners': 'white_banner', 'rails': 'rail powered_rail detector_rail activator_rail', 'hanging_signs': 'oak_hanging_sign', 'gems/pearl': 'ender_pearl', 'axolotl_tempt_items': 'tropical_fish_bucket', 'terracotta': 'terracotta', 'bookshelves': 'bookshelf', 'buckets': 'bucket', 'buckets/empty': 'bucket', 'buckets/water': 'water_bucket', 'buckets/lava': 'lava_bucket', 'buckets/milk': 'milk_bucket', 'ropes': 'lead', 'workbench': 'crafting_table', 'player_workstations/crafting_tables': 'crafting_table', 'player_workstations/furnaces': 'furnace', 'concretes': 'white_concrete', 'concrete': 'white_concrete', 'honey_bottles': 'honey_bottle', 'mushroom_blocks': 'brown_mushroom_block red_mushroom_block',
        'wooden_slabs': 'oak_slab', 'wooden_stairs': 'oak_stairs', 'wooden_fences': 'oak_fence', 'fences/wooden': 'oak_fence', 'fence_gates/wooden': 'oak_fence_gate', 'wooden_buttons': 'oak_button', 'wooden_pressure_plates': 'oak_pressure_plate', 'wooden_doors': 'oak_door', 'wooden_trapdoors': 'oak_trapdoor', 'signs': 'oak_sign', 'slabs': 'oak_slab', 'stairs': 'oak_stairs', 'fences': 'oak_fence', 'buttons': 'stone_button', 'carpets': 'white_carpet', 'wool_carpets': 'white_carpet', 'beds': 'white_bed', 'candles': 'candle', 'anvil': 'anvil', 'dirt': 'dirt', 'ice': 'ice', 'coral_blocks': 'tube_coral_block brain_coral_block bubble_coral_block fire_coral_block horn_coral_block', 'coals': 'coal charcoal', 'oak_logs': 'oak_log', 'spruce_logs': 'spruce_log', 'birch_logs': 'birch_log', 'jungle_logs': 'jungle_log', 'acacia_logs': 'acacia_log', 'dark_oak_logs': 'dark_oak_log', 'cherry_logs': 'cherry_log', 'bamboo_blocks': 'bamboo_block', 'music_discs': 'music_disc_cat', 'buckets/water': 'water_bucket', 'buckets/lava': 'lava_bucket', 'buckets/milk': 'milk_bucket', 'buckets/empty': 'bucket', 'milk': 'milk_bucket', 'dyes': 'white_dye', 'workbench': 'crafting_table', 'player_workstations/crafting_tables': 'crafting_table', 'player_workstations/furnaces': 'furnace', 'swords': 'iron_sword', 'axes': 'iron_axe', 'pickaxes': 'iron_pickaxe', 'shovels': 'iron_shovel', 'hoes': 'iron_hoe'
    }).map(([k, v]) => [k, v.split(' ')]));
    for (const c of COLORS) { TAGS.set('dyes/' + c, [c + '_dye']); TAGS.set(c + '_dyes', [c + '_dye']); TAGS.set('dyed/' + c, [c + '_wool']); TAGS.set('glass/' + c, [c + '_stained_glass']); }

    const item = raw => {
        const id = String(raw || '').toLowerCase().trim();
        if (!id) return null;
        const [ns, path] = id.includes(':') ? id.split(':') : ['minecraft', id];
        if (ns !== 'minecraft') return ns + ':' + path;
        if (ABSENT.has(path)) return null;
        return 'minecraft:' + (RENAMED.get(path) || path);
    };

    /** What a tag means: a tag recipes know, or the items in it (the mod's own tag files first). */
    const tag = (raw, own, depth = 0) => {
        const id = String(raw || '').toLowerCase().replace(/^#/, ''), path = id.split(':').pop();
        const known = RECIPE_TAGS.get(id.includes(':') ? id : 'minecraft:' + id);
        const out = [];
        const values = own && own.get && own.get(id.includes(':') ? id : 'minecraft:' + id);
        for (const v of values || []) {
            const x = typeof v === 'string' ? v : v && v.id;
            if (!x) continue;
            if (x[0] === '#') { if (depth < 5) out.push(...(tag(x, own, depth + 1).items || [])); } else out.push(item(x));
        }
        if (/^(minecraft|forge|c|neoforge|fabric):|^[^:]+$/.test(id) || !values) for (const v of TAGS.get(path) || []) out.push(item(v));
        const items = [...new Set(out.filter(Boolean))];
        return known ? { tag: known, items } : { items };
    };

    // ------------------------------------------------------------------ biomes
    /** What the page offers, with the Bedrock biome tags behind it ('+' = both). */
    const BIOMES = [
        ['overworld', 'Whole Overworld'], ['plains', 'Plains'], ['meadow', 'Meadow'], ['forest', 'Forest'], ['flower_forest', 'Flower forest'], ['birch', 'Birch forest'], ['roofed', 'Dark forest'], ['pale_garden', 'Pale garden'], ['cherry_grove', 'Cherry grove'],
        ['taiga', 'Taiga'], ['mega+taiga', 'Old growth taiga'], ['jungle', 'Jungle'], ['bamboo', 'Bamboo jungle'], ['savanna', 'Savanna'], ['desert', 'Desert'], ['mesa', 'Badlands'], ['swamp', 'Swamp'], ['mangrove_swamp', 'Mangrove swamp'],
        ['extreme_hills', 'Windswept hills'], ['mountains', 'Mountains'], ['grove', 'Grove'], ['snowy_slopes', 'Snowy slopes'], ['jagged_peaks', 'Jagged peaks'], ['frozen_peaks', 'Frozen peaks'], ['ice_plains', 'Snowy plains'], ['frozen', 'Frozen biomes'], ['cold', 'Cold biomes'],
        ['beach', 'Beach'], ['river', 'River'], ['ocean', 'Ocean'], ['ocean+deep', 'Deep ocean'], ['ocean+warm', 'Warm ocean'], ['ocean+lukewarm', 'Lukewarm ocean'], ['ocean+cold', 'Cold ocean'], ['ocean+frozen', 'Frozen ocean'], ['mooshroom_island', 'Mushroom fields'],
        ['caves', 'Caves'], ['lush_caves', 'Lush caves'], ['dripstone_caves', 'Dripstone caves'], ['deep_dark', 'Deep dark'],
        ['nether', 'Whole Nether'], ['nether_wastes', 'Nether wastes'], ['crimson_forest', 'Crimson forest'], ['warped_forest', 'Warped forest'], ['soulsand_valley', 'Soul sand valley'], ['basalt_deltas', 'Basalt deltas'], ['the_end', 'The End']
    ];
    const KEYS = new Set([...BIOMES.map(b => b[0]), 'savanna+plateau', 'savanna+mutated', 'extreme_hills+forest', 'mesa+plateau', 'mesa+mutated', 'plains+mutated', 'birch+mutated', 'river+frozen', 'taiga+cold', 'beach+cold', 'jungle+edge', 'ice_plains+mutated', 'ocean+frozen+deep', 'ocean+lukewarm+deep', 'ocean+cold+deep', 'stone', 'hills', 'plateau', 'rare', 'animal', 'monster', 'mega']);
    const HOT = 'desert mesa savanna jungle', COLD = 'cold frozen';
    /** Java biome tag (without namespace, "is_" and "/overworld") -> keys. */
    const BIOME_TAGS = new Map(Object.entries({
        overworld: 'overworld', forest: 'forest', flower_forest: 'flower_forest', taiga: 'taiga', jungle: 'jungle', savanna: 'savanna', badlands: 'mesa', beach: 'beach', ocean: 'ocean', deep_ocean: 'ocean+deep', shallow_ocean: 'ocean', aquatic: 'ocean river', river: 'river', mountain: 'mountains extreme_hills', hill: 'extreme_hills', nether: 'nether', end: 'the_end', outer_end_island: 'the_end',
        dry: 'desert mesa savanna', hot: HOT, warm: HOT, sandy: 'desert mesa beach', desert: 'desert', snowy: 'frozen ice_plains snowy_slopes', icy: 'frozen ice_plains', cold: COLD, swamp: 'swamp mangrove_swamp', plains: 'plains', snowy_plains: 'ice_plains', wet: 'swamp mangrove_swamp jungle river', dense: 'jungle roofed', dense_vegetation: 'jungle roofed', sparse: 'savanna plains desert', sparse_vegetation: 'savanna plains desert', lush: 'jungle flower_forest lush_caves', magical: 'flower_forest', rare: 'rare', floral: 'flower_forest meadow cherry_grove', temperate: 'plains forest',
        peak: 'frozen_peaks jagged_peaks', slope: 'snowy_slopes grove', mountain_peak: 'frozen_peaks jagged_peaks', mountain_slope: 'snowy_slopes grove', extreme_hills: 'extreme_hills', windswept: 'extreme_hills', spooky: 'roofed', dead: 'mesa desert', wasteland: 'mesa', cave: 'caves', underground: 'caves', void: 'the_end', mushroom: 'mooshroom_island', water: 'ocean river', plateau: 'plateau', birch_forest: 'birch', dark_forest: 'roofed', coniferous: 'taiga', coniferous_tree: 'taiga', deciduous_tree: 'forest', savanna_tree: 'savanna', jungle_tree: 'jungle', stony_shores: 'stone', old_growth: 'mega+taiga', no_default_monsters: '', modified: '', legacy: ''
    }).map(([k, v]) => [k, v ? v.split(' ') : []]));
    const BIOME_NAMES = pairs(`
        mangrove_swamp=mangrove_swamp bamboo_jungle=bamboo sparse_jungle=jungle+edge jungle_edge=jungle+edge jungle=jungle jungle_hills=jungle cherry_grove=cherry_grove meadow=meadow dripstone_caves=dripstone_caves lush_caves=lush_caves deep_dark=deep_dark
        crimson_forest=crimson_forest warped_forest=warped_forest soul_sand_valley=soulsand_valley basalt_deltas=basalt_deltas nether_wastes=nether_wastes the_nether=nether nether=nether the_end=the_end end_highlands=the_end end_midlands=the_end small_end_islands=the_end end_barrens=the_end
        snowy_slopes=snowy_slopes jagged_peaks=jagged_peaks frozen_peaks=frozen_peaks grove=grove stony_peaks=mountains mountains=extreme_hills wooded_mountains=extreme_hills+forest gravelly_mountains=extreme_hills snowy_mountains=ice_plains
        windswept_hills=extreme_hills windswept_forest=extreme_hills+forest windswept_gravelly_hills=extreme_hills windswept_savanna=savanna+mutated shattered_savanna=savanna+mutated old_growth_pine_taiga=mega+taiga old_growth_spruce_taiga=mega+taiga giant_tree_taiga=mega+taiga giant_spruce_taiga=mega+taiga
        desert=desert desert_hills=desert desert_lakes=desert badlands=mesa wooded_badlands=mesa+plateau badlands_plateau=mesa+plateau eroded_badlands=mesa+mutated savanna=savanna savanna_plateau=savanna+plateau
        river=river frozen_river=river+frozen ocean=ocean deep_ocean=ocean+deep frozen_ocean=ocean+frozen deep_frozen_ocean=ocean+frozen+deep warm_ocean=ocean+warm lukewarm_ocean=ocean+lukewarm deep_lukewarm_ocean=ocean+lukewarm+deep cold_ocean=ocean+cold deep_cold_ocean=ocean+cold+deep
        mushroom_fields=mooshroom_island mushroom_field_shore=mooshroom_island beach=beach snowy_beach=beach+cold stony_shore=stone stone_shore=stone swamp=swamp swamp_hills=swamp birch_forest=birch birch_forest_hills=birch tall_birch_forest=birch+mutated old_growth_birch_forest=birch+mutated
        dark_forest=roofed dark_forest_hills=roofed flower_forest=flower_forest forest=forest wooded_hills=forest plains=plains sunflower_plains=plains+mutated snowy_plains=ice_plains snowy_tundra=ice_plains ice_spikes=ice_plains+mutated taiga=taiga taiga_hills=taiga snowy_taiga=taiga+cold snowy_taiga_hills=taiga+cold pale_garden=pale_garden`);

    /** Java biome ids and #tags (opened with the mod's own biome tags) -> keys. */
    const biomes = (list, own, depth = 0) => {
        const out = new Set();
        for (const raw of [].concat(list || [])) {
            const text = String(raw && typeof raw === 'object' ? raw.id || raw.biome || (raw.tag ? '#' + raw.tag : '') : raw || '').toLowerCase().trim();
            if (!text) continue;
            if (KEYS.has(text)) { out.add(text); continue; }
            const isTag = text[0] === '#', id = text.replace(/^#/, ''), path = id.split(':').pop();
            const values = own && own.get && own.get(id.includes(':') ? id : 'minecraft:' + id);
            if (values && depth < 6) { for (const k of biomes(values, own, depth + 1)) out.add(k); if (out.size) continue; }
            const word = path.split('/')[0].replace(/^(is_|in_|has_|spawns_in_|spawns_)/, '');
            const byTag = BIOME_TAGS.get(word) || BIOME_TAGS.get(word.replace(/s$/, ''));
            if (!isTag && BIOME_NAMES.has(path)) out.add(BIOME_NAMES.get(path));
            else if (byTag) byTag.forEach(k => out.add(k));
            else if (BIOME_NAMES.has(word)) out.add(BIOME_NAMES.get(word));
        }
        return [...out];
    };

    const test = value => ({ test: 'has_biome_tag', operator: '==', value });
    const biomeFilter = keys => {
        const list = [...new Set(keys)];
        // some mutated overworld biomes carry only the second tag
        if (list.includes('overworld')) return { any_of: [test('overworld'), test('overworld_generation')] };
        const each = list.map(k => { const t = k.split('+').map(test); return t.length === 1 ? t[0] : { all_of: t }; });
        return each.length === 1 ? each[0] : { any_of: each };
    };
    const NETHER = /^(nether|nether_wastes|crimson_forest|warped_forest|soulsand_valley|basalt_deltas)$/, CAVE = /^(caves|lush_caves|dripstone_caves|deep_dark)$/, WATER = /^(ocean|river)/;
    const dimension = keys => {
        if (!keys.length) return 'overworld';
        if (keys.every(k => NETHER.test(k))) return 'nether';
        if (keys.every(k => k === 'the_end')) return 'end';
        if (keys.every(k => CAVE.test(k))) return 'cave';
        if (keys.every(k => WATER.test(k))) return 'water';
        return 'overworld';
    };

    return { item, tag, biomes, biomeFilter, dimension, BIOMES, COLORS };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { BedrockIds };
else if (typeof self !== 'undefined') self.BedrockIds = BedrockIds;
