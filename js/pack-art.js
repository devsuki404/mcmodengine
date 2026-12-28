/**
 * Pictures of an add-on: copies the mod's textures to where Bedrock wants them, keeps the two atlases and draws icons of 3D items.
 *
 *   const art = new PackArt({ ns, read })      read('assets/mod/textures/block/x.png') -> Promise<bytes | null>
 *   await art.terrain('mod:block/x')                       -> { key, clear, soft, color, grey, standard, missing }
 *   await art.icon('gear', ['mod:item/gear'])              -> atlas key of a flat icon (several layers are put together)
 *   await art.modelIcon('chair', quads, images, matrices)  -> atlas key of a drawn icon
 *   art.files (Map path -> bytes), art.atlas(name), art.flipbooks
 */

/* global Png, Mesh, BlockModels */
const PackArt = (() => {
    'use strict';
    const node = typeof module !== 'undefined' && module.exports;
    const png = () => (node ? require('./png.js').Png : Png), mesh = () => (node ? require('./mesh.js').Mesh : Mesh), models = () => (node ? require('./block-models.js').BlockModels : BlockModels);

    const DYES = { white: '#e9ecec', orange: '#f07613', magenta: '#bd44b3', light_blue: '#3aafd9', yellow: '#f8c627', lime: '#70b919', pink: '#ed8dac', gray: '#3e4447', light_gray: '#8e8e86', cyan: '#158991', purple: '#792aac', blue: '#35399d', brown: '#724728', green: '#546d1b', red: '#a12722', black: '#141519' };
    /** Colours of standard pictures: used for the map and wherever the picture itself isn't at hand. */
    const COLORS = [[/oak_planks|oak_door|oak_trapdoor|bookshelf|barrel|chest|crafting/, '#a2824e'], [/spruce_(planks|door|trap)/, '#735431'], [/birch_(planks|door|trap)/, '#c0af79'], [/jungle_(planks|door|trap)/, '#a07350'], [/acacia_(planks|door|trap)/, '#a85a32'], [/dark_oak_(planks|door|trap)/, '#422b14'],
        [/mangrove_(planks|door|trap)/, '#763630'], [/cherry_(planks|door|trap)/, '#e3b3ad'], [/bamboo/, '#c2ad50'], [/crimson/, '#653046'], [/warped/, '#2b6863'], [/dark_oak_log/, '#3c2e1a'], [/spruce_log/, '#3a2510'], [/birch_log/, '#d8d8d2'], [/jungle_log/, '#554319'], [/acacia_log/, '#676157'], [/log|wood|stripped/, '#6d5533'],
        [/leaves|vine|grass|fern|moss|lily|kelp|bush|sapling|crop|stem/, '#5f8f3a'], [/deepslate|blackstone|basalt/, '#4b4b4f'], [/gold|raw_gold/, '#f0cd45'], [/diamond/, '#62ede4'], [/emerald/, '#2acb57'], [/lapis/, '#1f438c'], [/redstone|nether_wart/, '#9c1a10'], [/coal|obsidian/, '#17131d'], [/netherite|ancient/, '#4a4245'], [/copper/, '#c06c4f'], [/iron|anvil|chain|hopper|rail|cauldron|bucket/, '#c9c9c9'],
        [/quartz|bone|calcite|snow|birch/, '#eae6df'], [/end_stone|sandstone|sand/, '#dbcfa3'], [/netherrack|nether/, '#5e2b2b'], [/brick/, '#96614f'], [/hay/, '#b0901d'], [/prismarine|sea_lantern/, '#7fb3a4'], [/purpur|chorus|amethyst/, '#9a72b0'], [/mud|dirt|farmland|soul|podzol/, '#86613f'], [/gravel|stone|andesite|tuff|smoker|furnace/, '#7f7f7f'], [/granite|terracotta|clay/, '#985f45'], [/diorite/, '#bdbdbe'], [/glow|torch|lantern|shroom|honey|campfire|fire|lava/, '#f0b24a'], [/ice|water|glass/, '#9cc8e8'], [/slime|cactus|melon/, '#6fae4c'], [/pumpkin|carrot/, '#d07b1f'], [/wool|carpet|cobweb/, '#e6e6e6']];
    const colorOf = name => {
        const base = String(name).split('/').pop();
        for (const c of ['light_blue', 'light_gray', ...Object.keys(DYES)]) if (base.startsWith(c + '_')) return DYES[c];
        return (COLORS.find(([re]) => re.test(base)) || [0, '#8a8a8a'])[1];
    };
    const HOLES = /glass|leaves|sapling|flower|tulip|orchid|allium|dandelion|poppy|bluet|daisy|cornflower|lily|bush|fern|grass$|_top$.*door|door|ladder|vine|rail|web|bars|chain|lantern$|torch|crop|stage|wart|mushroom$|roots|coral|kelp|seagrass|cane|bamboo_stalk|spawner|scaffolding|azalea|sprouts|campfire|redstone_dust|tripwire|cactus|pointed/;
    const SOFT = /stained_glass|^ice$|frosted_ice|slime|honey_block|water|nether_portal/;
    /** Standard item pictures with another name in Bedrock; the rest is the same or not known. */
    const ITEMS = { golden_sword: 'gold_sword', golden_pickaxe: 'gold_pickaxe', golden_axe: 'gold_axe', golden_shovel: 'gold_shovel', golden_hoe: 'gold_hoe', wooden_sword: 'wood_sword', wooden_pickaxe: 'wood_pickaxe', wooden_axe: 'wood_axe', wooden_shovel: 'wood_shovel', wooden_hoe: 'wood_hoe', bucket: 'bucket_empty', water_bucket: 'bucket_water', lava_bucket: 'bucket_lava', milk_bucket: 'bucket_milk', book: 'book_normal', written_book: 'book_written', writable_book: 'book_writable', enchanted_book: 'book_enchanted', glass_bottle: 'potion_bottle_empty', porkchop: 'porkchop_raw', cooked_porkchop: 'porkchop_cooked', beef: 'beef_raw', cooked_beef: 'beef_cooked', chicken: 'chicken_raw', cooked_chicken: 'chicken_cooked', mutton: 'mutton_raw', cooked_mutton: 'mutton_cooked', cod: 'fish_raw', cooked_cod: 'fish_cooked', salmon: 'fish_salmon_raw', cooked_salmon: 'fish_salmon_cooked', tropical_fish: 'fish_clownfish_raw', pufferfish: 'fish_pufferfish_raw', slime_ball: 'slimeball', wheat_seeds: 'seeds_wheat', pumpkin_seeds: 'seeds_pumpkin', melon_seeds: 'seeds_melon', beetroot_seeds: 'seeds_beetroot', melon_slice: 'melon', bow: 'bow_standby', fishing_rod: 'fishing_rod_uncast', redstone: 'redstone_dust', bow_pulling_0: 'bow_pulling_0', golden_apple: 'apple_golden', golden_carrot: 'carrot_golden', fire_charge: 'fireball', ink_sac: 'dye_powder_black', bone_meal: 'dye_powder_white' };
    const SAME = new Set('apple arrow baked_potato beetroot beetroot_soup blaze_powder blaze_rod bone book_normal bowl bread brick carrot charcoal clay_ball coal cookie diamond emerald ender_eye ender_pearl feather flint flint_and_steel ghast_tear glowstone_dust gold_ingot gold_nugget gunpowder iron_ingot iron_nugget leather magma_cream mushroom_stew nether_star nether_wart paper potato quartz rabbit_foot rabbit_hide rotten_flesh saddle shears snowball spider_eye stick string sugar wheat iron_sword iron_pickaxe iron_axe iron_shovel iron_hoe diamond_sword diamond_pickaxe diamond_axe diamond_shovel diamond_hoe stone_sword stone_pickaxe stone_axe stone_shovel stone_hoe netherite_ingot netherite_scrap amethyst_shard copper_ingot raw_iron raw_gold raw_copper compass_item clock_item name_tag lead'.split(' '));

    const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
    const split = ref => { const s = String(ref || ''), i = s.indexOf(':'); return i < 0 ? ['minecraft', s] : [s.slice(0, i), s.slice(i + 1)]; };
    const clean = s => String(s).toLowerCase().replace(/[^a-z0-9_./-]+/g, '_');
    const grey = img => { let s = 0, n = 0; for (let i = 0; i < img.data.length; i += 4) { if (img.data[i + 3] < 128) continue; const [r, g, b] = [img.data[i], img.data[i + 1], img.data[i + 2]]; s += Math.max(r, g, b) - Math.min(r, g, b); n++; } return n > 0 && s / n < 9; };
    const plain = (color, size = 16) => { const [r, g, b] = hex(color), data = new Uint8ClampedArray(size * size * 4); for (let i = 0; i < size * size; i++) { const v = ((i * 7919) % 13) - 6; data[i * 4] = r + v; data[i * 4 + 1] = g + v; data[i * 4 + 2] = b + v; data[i * 4 + 3] = 255; } return { width: size, height: size, data }; };

    class PackArt {
        constructor({ ns, read }) {
            this.ns = ns; this.read = read;
            this.files = new Map(); this.blocks = new Map(); this.items = new Map(); this.flipbooks = [];
            this.seen = new Map(); this.pictures = new Map(); this.icons = new Map(); this.taken = new Set();
        }
        file(ref) { const [ns, path] = split(ref); return `assets/${ns}/textures/${path.replace(/\.png$/, '')}.png`; }

        /** The picture itself: { bytes, image, frames, meta } or null. */
        picture(ref) {
            if (!this.pictures.has(ref)) this.pictures.set(ref, (async () => {
                const bytes = ref ? await this.read(this.file(ref)) : null;
                const image = bytes ? await png().decode(bytes).catch(() => null) : null;
                if (!image) return null;
                let meta = null;
                const m = await this.read(this.file(ref) + '.mcmeta');
                if (m) try { meta = JSON.parse(new TextDecoder().decode(m)).animation || null; } catch { /* not a valid mcmeta file */ }
                const fw = meta && meta.width ? meta.width : image.width, fh = meta ? meta.height || (meta.width ? meta.width : Math.min(image.width, image.height)) : image.height;
                return { bytes, image, meta, frames: meta ? Math.max(1, Math.floor(image.height / fh)) : 1, fw, fh };
            })());
            return this.pictures.get(ref);
        }
        /** First frame of a picture, or a plain picture in the right colour when it belongs to the game. */
        async image(ref) {
            const p = await this.picture(ref);
            if (p) return p.frames > 1 || p.fh !== p.image.height ? png().crop(p.image, 0, 0, p.fw, p.fh) : p.image;
            return plain(colorOf(split(ref)[1]));
        }
        name(path, folder) {
            let n = clean(path.replace(new RegExp('^' + folder + 's?/'), '')).replace(/\//g, '_');
            return n || 'texture';
        }

        // ------------------------------------------------ blocks
        terrain(ref) {
            const id = String(ref);
            if (!this.seen.has(id)) this.seen.set(id, this.makeTerrain(ref));
            return this.seen.get(id);
        }
        async makeTerrain(ref) {
            const P = png(), [ns, path] = split(ref), short = split(ref)[1].replace(/^blocks?\//, '');
            const p = ref ? await this.picture(ref) : null;
            if (!p) {
                const file = ref && ns === 'minecraft' ? models().standardTexture(path) : null;
                if (file) {
                    const key = `${this.ns}_mc_${this.name(path, 'block')}`;
                    this.blocks.set(key, { textures: file });
                    return { key, clear: HOLES.test(short), soft: SOFT.test(short), color: colorOf(short), grey: /leaves|grass|vine|fern|lily/.test(short), standard: true, missing: false };
                }
                const key = `${this.ns}_missing`;
                if (!this.blocks.has(key)) { this.blocks.set(key, { textures: `textures/blocks/${this.ns}/missing` }); this.files.set(`textures/blocks/${this.ns}/missing.png`, await P.encode(plain('#9aa0a6'))); }
                return { key, clear: false, soft: false, color: '#9aa0a6', grey: false, standard: false, missing: true };
            }
            let name = this.name(ns === this.ns || ns === 'minecraft' ? path : ns + '_' + path, 'block');
            while (this.taken.has('b:' + name)) name += '_2';
            this.taken.add('b:' + name);
            const key = `${this.ns}_${name}`, file = `textures/blocks/${this.ns}/${name}`, look = P.look(p.image);
            let bytes = p.bytes;
            if (p.frames > 1) {
                const list = Array.isArray(p.meta.frames) ? p.meta.frames.map(f => (typeof f === 'number' ? { index: f } : f)).filter(f => f && f.index < p.frames) : null;
                const time = Math.max(1, Math.round(p.meta.frametime || (list && list[0] && list[0].time) || 1));
                // frames that stay longer are repeated
                const order = list && list.length ? list.flatMap(f => Array(Math.max(1, Math.min(20, Math.round((f.time || time) / time)))).fill(f.index)) : null;
                const book = { flipbook_texture: file, atlas_tile: key, ticks_per_frame: time };
                if (order) book.frames = order;
                book.blend_frames = !!p.meta.interpolate;
                this.flipbooks.push(book);
                if (p.image.height !== p.fh * p.frames || p.image.width !== p.fw) bytes = await P.encode(P.crop(p.image, 0, 0, p.fw, p.fh * p.frames));
            } else if (p.meta && p.fh !== p.image.height) bytes = await P.encode(P.crop(p.image, 0, 0, p.fw, p.fh));
            this.files.set(file + '.png', bytes);
            this.blocks.set(key, { textures: file });
            return { key, file, clear: look.clear > 0.0005, soft: look.soft > 0.02, color: look.color, grey: grey(p.image), standard: false, missing: false };
        }

        // ------------------------------------------------ items
        /** Flat icon from one or more layers. */
        async icon(name, refs) {
            const list = (refs || []).filter(Boolean), id = list.join('|');
            if (!list.length) return null;
            if (this.icons.has(id)) return this.icons.get(id);
            const P = png(), layers = await Promise.all(list.map(r => this.picture(r)));
            if (!layers.some(Boolean)) {
                const [ns, path] = split(list[0]), base = path.split('/').pop();
                if (ns === 'minecraft') {
                    const file = path.startsWith('block/') ? models().standardTexture(path) : ITEMS[base] ? 'textures/items/' + ITEMS[base] : SAME.has(base) ? 'textures/items/' + base : null;
                    if (file) { const key = `${this.ns}_mc_item_${base}`; this.items.set(key, { textures: file }); this.icons.set(id, key); return key; }
                }
                return null;
            }
            const first = layers.find(Boolean);
            let bytes = first.bytes;
            if (layers.length > 1 || first.frames > 1 || first.fh !== first.image.height) {
                const frames = layers.filter(Boolean).map(p => P.crop(p.image, 0, 0, p.fw, p.fh)), w = Math.max(...frames.map(f => f.width)), h = Math.max(...frames.map(f => f.height)), data = new Uint8ClampedArray(w * h * 4);
                for (const f of frames) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
                    const s = (Math.floor((y * f.height) / h) * f.width + Math.floor((x * f.width) / w)) * 4, o = (y * w + x) * 4, a = f.data[s + 3] / 255;
                    if (!a) continue;
                    for (let i = 0; i < 3; i++) data[o + i] = f.data[s + i] * a + data[o + i] * (1 - a);
                    data[o + 3] = Math.max(data[o + 3], f.data[s + 3]);
                }
                bytes = await P.encode({ width: w, height: h, data });
            }
            const key = this.addIcon(name, bytes);
            this.icons.set(id, key);
            return key;
        }
        addIcon(name, bytes) {
            let n = clean(name).replace(/\//g, '_');
            while (this.taken.has('i:' + n)) n += '_2';
            this.taken.add('i:' + n);
            const key = `${this.ns}_${n}`, file = `textures/items/${this.ns}/${n}`;
            this.files.set(file + '.png', bytes);
            this.items.set(key, { textures: file });
            return key;
        }
        /** Icon of a 3D model, drawn the way Java shows it in the inventory. images: { material: picture } */
        async modelIcon(name, quads, images, matrices, size = 64) {
            const img = mesh().draw([{ quads, matrices, images }], { width: size, height: size, turn: [0, 0] });
            return this.addIcon(name, await png().encode(img));
        }
        async blank(name, color = '#b07ad9') { return this.addIcon(name, await png().encode(plain(color))); }

        json() {
            const out = {}, sorted = m => Object.fromEntries([...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
            if (this.blocks.size) out['textures/terrain_texture.json'] = { resource_pack_name: this.ns, texture_name: 'atlas.terrain', padding: 8, num_mip_levels: 4, texture_data: sorted(this.blocks) };
            if (this.items.size) out['textures/item_texture.json'] = { resource_pack_name: this.ns, texture_name: 'atlas.items', texture_data: sorted(this.items) };
            if (this.flipbooks.length) out['textures/flipbook_textures.json'] = this.flipbooks;
            return out;
        }
    }
    PackArt.colorOf = colorOf;
    PackArt.plain = plain;
    return PackArt;
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { PackArt };
else if (typeof self !== 'undefined') self.PackArt = PackArt;
