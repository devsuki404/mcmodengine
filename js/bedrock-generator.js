/**
 * Writes the add-on: everything chosen on the page -> resource pack + behavior pack -> .mcaddon.
 *
 *   const project = BedrockGenerator.project(mod, options)
 *   await project.entity(e) / project.block(b) / project.build(i)    one thing, without packing it (the preview uses this)
 *   await BedrockGenerator.generateAddon(mod, options)               the whole add-on
 *
 * options: { entities, items, blocks      what to convert (default: everything except helper objects)
 *            namespace, packName, description, authors, packIcon, folderName, version: [1, 0, 0],
 *            target: 'latest' | 'wide'    'wide' avoids block features that only the newest game knows
 *            scripting: true              allow a small script (doors, crops, food effects, buckets, music discs)
 *            settings: { global, entities: { id: {} }, items: { id: {} }, blocks: { id: {} } }
 *            onProgress({ done, total, message }) }
 * global:  { smooth, fill, animationSpeed, healthScale, damageScale, speedScale, spawn: bool, spawnScale, loot: bool, recipes: bool, sounds: 'used' | 'all' | 'none' }
 * entity:  settings of js/bedrock-mob.js and js/bedrock-entity.js, plus name, eggColors: [base, spots], mute
 */

/* global JSZip, PackArt, Png, BlockModels, BedrockMob, BedrockEntity, BedrockBlocks, BedrockItems, BedrockData, BedrockIds, ModCode */
const BedrockGenerator = (() => {
    'use strict';
    const node = typeof module !== 'undefined' && module.exports;
    const M = {
        get Art() { return node ? require('./pack-art.js').PackArt : PackArt; }, get Png() { return node ? require('./png.js').Png : Png; }, get Models() { return node ? require('./block-models.js').BlockModels : BlockModels; },
        get Mob() { return node ? require('./bedrock-mob.js').BedrockMob : BedrockMob; }, get Entity() { return node ? require('./bedrock-entity.js').BedrockEntity : BedrockEntity; }, get Blocks() { return node ? require('./bedrock-blocks.js').BedrockBlocks : BedrockBlocks; },
        get Items() { return node ? require('./bedrock-items.js').BedrockItems : BedrockItems; }, get Data() { return node ? require('./bedrock-data.js').BedrockData : BedrockData; }, get Ids() { return node ? require('./bedrock-ids.js').BedrockIds : BedrockIds; }, get Code() { return node ? require('./mod-code.js').ModCode : ModCode; }
    };

    const VERSION = '3.0.0', LINK = 'https://mcaddon.net/mod-converter/';
    const text = o => JSON.stringify(o, null, 2);
    const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? a : b; return a; };
    const cleanNs = ns => String(ns || 'custom').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'custom';
    const cleanId = id => String(id || 'unnamed').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'unnamed';
    const titleCase = id => String(id || '').replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    const hexColor = v => (typeof v === 'number' ? '#' + (v & 0xffffff).toString(16).padStart(6, '0') : /^#[0-9a-f]{6}$/i.test(v || '') ? String(v).toLowerCase() : null);
    const times = (v, k, digits = 2) => { const q = 10 ** digits; return Math.round(v * k * q) / q; };

    /** Where the cubes of some bones lie in a picture: [x, y, w, h] in its pixels. */
    function faces(geometry, names, image) {
        const kx = image.width / (geometry.texture_width || 64), ky = image.height / (geometry.texture_height || 64), out = [], add = (x, y, w, h) => { if (w && h) out.push([Math.min(x, x + w) * kx, Math.min(y, y + h) * ky, Math.abs(w) * kx, Math.abs(h) * ky]); };
        for (const b of geometry.bones || []) if (names.includes(b.name)) for (const c of b.cubes || []) {
            if (Array.isArray(c.uv)) { const [u, v] = c.uv, [w, h, d] = c.size.map(Math.floor); add(u + d, v, 2 * w, d); add(u, v + d, 2 * (d + w), h); } else for (const f of Object.values(c.uv || {})) if (f && f.uv) add(f.uv[0], f.uv[1], ...(f.uv_size || [0, 0]));
        }
        return out;
    }

    /** The same words always give the same id, so converting a mod again updates the add-on in a world instead of adding a second one. */
    function stableUuid(...words) {
        let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a];
        for (const c of words.join('\u0001')) { const k = c.codePointAt(0); h = [Math.imul(h[1] ^ Math.imul(h[0] ^ k, 597399067), 1), Math.imul(h[2] ^ Math.imul(h[1] ^ k, 2869860233), 1), Math.imul(h[3] ^ Math.imul(h[2] ^ k, 951274213), 1), Math.imul(h[0] ^ Math.imul(h[3] ^ k, 2716044179), 1)]; }
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) h[j] = Math.imul(h[j] ^ (h[(j + 1) % 4] >>> 15), 0x85ebca6b) ^ (h[(j + 3) % 4] >>> 13);
        const s = h.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
        return `${s.slice(0, 8)}-${s.slice(8, 12)}-5${s.slice(13, 16)}-${'89ab'[parseInt(s[16], 16) & 3]}${s.slice(17, 20)}-${s.slice(20, 32)}`;
    }
    const randomUuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); });

    /** Turns any form a picture may come in into bytes, or null. */
    function toBytes(data) {
        if (!data) return null;
        if (data instanceof Uint8Array) return data;
        if (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer) return new Uint8Array(data);
        if (data.buffer instanceof ArrayBuffer) return new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength || data.length);
        if (typeof data === 'string' && data.startsWith('data:') && typeof atob === 'function') { const bin = atob(data.split(',')[1] || ''), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
        return null;
    }
    /** A plain 64 x 64 icon: a green frame on a light ground. */
    function defaultIcon() {
        const size = 64, data = new Uint8ClampedArray(size * size * 4);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const inner = x >= 16 && x < 48 && y >= 16 && y < 48, core = x >= 26 && x < 38 && y >= 26 && y < 38;
            data.set(core ? [20, 22, 26, 255] : inner ? [21, 166, 51, 255] : [250, 249, 245, 255], (y * size + x) * 4);
        }
        return M.Png.encode({ width: size, height: size, data });
    }
    async function packIcon(options) {
        const bytes = toBytes(options.packIcon || (options.mod && options.mod.customIcon));
        const image = bytes && M.Png.isPng(bytes) ? await M.Png.decode(bytes).catch(() => null) : null;
        if (!image) return defaultIcon();
        // the game shows square icons; anything else is centred on an empty square, very large ones are made smaller
        const side = Math.max(image.width, image.height);
        if (image.width === image.height && side <= 512) return bytes;
        const out = Math.min(256, side), data = new Uint8ClampedArray(out * out * 4), k = side / out, ox = (side - image.width) / 2, oy = (side - image.height) / 2;
        for (let y = 0; y < out; y++) for (let x = 0; x < out; x++) { const X = Math.floor(x * k - ox), Y = Math.floor(y * k - oy); if (X < 0 || Y < 0 || X >= image.width || Y >= image.height) continue; const s = (Y * image.width + X) * 4; data.set(image.data.subarray(s, s + 4), (y * out + x) * 4); }
        return M.Png.encode({ width: out, height: out, data });
    }
    /** The mod's own words, its authors, and which tool made the pack. */
    function describe(summary, options) {
        const credit = `Converted by Mod Converter (${LINK}). All credit goes to the original mod authors.`;
        const own = String(options.description || (options.mod && options.mod.description) || '').trim(), authors = options.authors || (options.mod && options.mod.authors), parts = [];
        if (own) parts.push(own);
        if (summary && summary !== own) parts.push(summary);
        if (authors && !own.includes(String(authors))) parts.push(`Original mod by: ${authors}`);
        if (options.attribution !== false) parts.push(credit);
        return parts.join('\n\n');
    }

    /** Projectiles of the game with another name in Bedrock. */
    const SHOTS = { arrow: 'arrow', spectral_arrow: 'arrow', snowball: 'snowball', egg: 'egg', fireball: 'fireball', small_fireball: 'small_fireball', dragon_fireball: 'dragon_fireball', wither_skull: 'wither_skull', shulker_bullet: 'shulker_bullet', llama_spit: 'llama_spit', trident: 'thrown_trident', potion: 'splash_potion', splash_potion: 'splash_potion', experience_bottle: 'xp_bottle', wind_charge: 'wind_charge_projectile', breeze_wind_charge: 'breeze_wind_charge_projectile', ender_pearl: 'ender_pearl' };
    const of = o => (o.ns || o.modid);

    // ------------------------------------------------------------------ one add-on
    class Project {
        constructor(mod, options = {}) {
            this.mod = mod;
            this.options = options = Object.assign({ mod }, options);
            this.settings = Object.assign({ global: {}, entities: {}, items: {}, blocks: {} }, options.settings);
            this.global = this.settings.global || {};
            this.ns = cleanNs(options.namespace || mod.modId);
            this.wide = options.target === 'wide';
            this.scripting = options.scripting !== false;
            this.read = mod.read || (async () => null);
            this.data = Object.assign({ states: {}, models: {}, refs: {}, equipment: {}, itemTags: {}, blockTags: {}, loot: {}, recipes: [], lang: {}, sounds: {} }, mod.data);
            this.lib = M.Models.library(new Map(Object.entries(this.data.models)));
            this.itemTags = new Map(Object.entries(this.data.itemTags));
            this.blockTags = this.expand(this.data.blockTags);
            this.art = new (M.Art)({ ns: this.ns, read: path => this.read(path) });
            this.rp = {}; this.bp = {};
            this.names = new Map();
            this.usedSounds = new Set(); this.definitions = M.Data.sounds(this.data.sounds, null).definitions;
            this.tables = new Map();
            this.blockScripts = new Set(); this.itemScripts = { food: {}, bucket: {}, record: {} };
            this.report = { warnings: [], skipped: [], counts: {}, notes: {}, needs: null };
            this.format = '1.21.100';
            this.choose(options.entities || (mod.entities || []).filter(e => e && !e.extra), options.items || mod.items || [], options.blocks || mod.blocks || []);
        }

        /** Tag files may name other tags; the tool tags are asked for by block id. */
        expand(tags) {
            const full = v => (v.includes(':') ? v : 'minecraft:' + v), open = (id, depth) => (tags[id] || []).flatMap(v => (v[0] === '#' ? (depth < 6 ? open(full(v.slice(1)), depth + 1) : []) : [full(v)]));
            return new Map(Object.keys(tags).map(id => [id, new Set(open(id, 0))]));
        }

        java(o) { return (of(o) || this.mod.modId) + ':' + o.id; }

        /** Gives everything its id in the add-on. An item with the same id as a block would clash: the block provides its own item. */
        choose(entities, items, blocks) {
            const pick = (list, taken) => {
                const map = new Map();
                for (const o of list.filter(Boolean)) {
                    const java = this.java(o);
                    if (map.has(java)) { this.skip(o.id, 'listed twice'); continue; }
                    let id = cleanId(o.id);
                    if (taken.has(id)) id = cleanId((of(o) || 'other') + '_' + o.id);
                    if (taken.has(id)) { this.skip(o.id, 'another thing has the same id'); continue; }
                    taken.add(id);
                    map.set(java, { source: o, id, full: this.ns + ':' + id });
                }
                return map;
            };
            this.entities = pick(entities, new Set());
            // a plant in a flower pot is not a block of its own in Bedrock: the pot takes the plant
            const all = new Set(blocks.filter(Boolean).map(b => this.java(b))), plant = b => (/^potted_/.test(b.id) ? this.java(b).replace(':potted_', ':') : null);
            this.potted = new Set(blocks.filter(Boolean).map(plant).filter(p => p && all.has(p)));
            this.blocks = pick(blocks.filter(b => b && !this.potted.has(plant(b))), new Set());
            this.items = pick(items.filter(i => i && !this.blocks.has(this.java(i))), new Set([...this.blocks.values()].map(b => b.id)));
            const eggs = this.mod.eggs || [];
            this.eggs = new Map(eggs.filter(e => this.entities.has(e.entity)).map(e => [e.id, this.entities.get(e.entity).full + '_spawn_egg']));
            this.eggOf = new Map(eggs.map(e => [e.entity, e]));
            this.held = new Set(this.mod.blockItems || this.blocks.keys());
            this.total = this.entities.size + this.items.size + this.blocks.size;
        }

        skip(what, why) { this.report.skipped.push(`${what}: ${why}`); }
        warn(what, why) { this.report.warnings.push(`${what}: ${why}`); }
        note(kind, id, list) { const l = [...new Set((list || []).filter(Boolean))]; if (l.length) this.report.notes[kind + ':' + id] = l; }

        /** Java item id -> id in this add-on or in Bedrock, or null. */
        item(id) {
            if (!id) return null;
            const full = String(id).includes(':') ? String(id) : 'minecraft:' + id;
            const own = this.items.get(full) || (this.blocks.has(full) && this.held.has(full) ? this.blocks.get(full) : null);
            if (own) return own.full;
            if (this.eggs.has(full)) return this.eggs.get(full);
            return full.startsWith('minecraft:') ? M.Ids.item(full) : null;
        }
        shot(id) {
            const full = String(id || ''), own = this.entities.get(full);
            if (own) return own.full;
            const s = full.startsWith('minecraft:') ? SHOTS[full.slice(10)] : null;
            return s ? 'minecraft:' + s : null;
        }
        /** Java sound -> name in Bedrock, or null. */
        sound(id) {
            if (!id || this.global.sounds === 'none') return null;
            const full = String(id).includes(':') ? String(id) : 'minecraft:' + id;
            if (full.startsWith('minecraft:') && !this.data.sounds[full]) return M.Data.sound(full);
            const name = full.replace(':', '.').replace(/\//g, '.');
            if (!this.definitions[name]) return null;
            this.usedSounds.add(full);
            return name;
        }

        // ------------------------------------------------ names
        /** key: what Bedrock calls it; keys: what the mod's language files call it; own: a name typed on the page. */
        name(key, english, keys, own) { this.names.set(key, { english: M.Data.line(own || english), keys: own ? [] : keys }); }
        keysFor(kind, ns, id) { const d = String(id).replace(/\//g, '.'), k = kind === 'block' ? 'tile' : kind; return [`${kind}.${ns}.${d}`, `${kind}.${ns}.${id}`, `${kind}.${ns}.${d}.name`, `${k}.${ns}.${d}.name`, `${k}.${d}.name`]; }
        languages() {
            const maps = new Map([['en_US', null]]), files = {};
            for (const [code, map] of Object.entries(this.data.lang)) { const locale = M.Data.locale(code); if (locale && !maps.get(locale)) maps.set(locale, map); }
            for (const [locale, map] of maps) {
                let found = 0;
                const lines = [...this.names].map(([key, n]) => { const own = map && locale !== 'en_US' ? n.keys.map(k => map[k]).find(Boolean) : null; if (own) found++; return `${key}=${own ? M.Data.line(own) : n.english}`; });
                // a language without a single name of its own would only repeat the English file
                if (locale === 'en_US' || found) files[locale] = lines.join('\n') + '\n';
            }
            return files;
        }

        // ------------------------------------------------ loot
        /** Path of the converted table, or null when the mod has none (or nothing is left of it). */
        loot(ref, { path, state = {}, instead } = {}) {
            if (this.global.loot === false && !instead) return null;
            const source = this.data.loot[ref], key = path || `loot_tables/${ref.replace(':', '/').replace(/[^a-z0-9_/]/gi, '_').toLowerCase()}.json`;
            if (this.tables.has(key)) return key;
            if (source) {
                this.tables.set(key, { pools: [] });
                const t = M.Data.loot(source, { item: id => this.item(id), tags: this.itemTags, state, table: r => (this.data.loot[r] ? this.loot(r) : null) });
                // an empty table in the mod means "drops nothing"; one that only lost its entries here falls back
                if (t && (t.pools.length || !(source.pools || []).length)) { this.tables.set(key, t); return key; }
                this.tables.delete(key);
            }
            if (instead) { this.tables.set(key, { pools: instead }); return key; }
            return null;
        }

        // ------------------------------------------------ mobs
        /** given: settings to use in place of the chosen ones; {} shows what the mod itself asks for. */
        async entity(e, given) {
            const { ns } = this, java = this.java(e), id = (this.entities.get(java) || { id: cleanId(e.id) }).id;
            const rec = e.rec, own = Object.assign({}, given || this.settings.entities[e.id]), g = this.global, notes = (rec.notes || []).slice();
            const drops = this.loot(rec.ns + ':entities/' + rec.id, { path: `loot_tables/entities/${ns}/${id}.json` });
            const ctx = { item: q => this.item(q), itemTags: this.itemTags, projectile: q => this.shot(q), loot: !!drops };
            if (rec.kind === 'mob' && ['healthScale', 'damageScale', 'speedScale'].some(k => g[k] && g[k] !== 1)) {
                const base = M.Mob.plan(rec, own, ctx), free = k => own[k] === undefined || own[k] === '' || own[k] === null;
                if (g.healthScale && free('health')) own.health = Math.max(1, Math.round(base.health * g.healthScale));
                if (g.damageScale && free('damage') && base.damage) own.damage = times(base.damage, g.damageScale, 1);
                if (g.speedScale && free('speed')) own.speed = times(base.speed, g.speedScale, 3);
            }
            if (g.spawn === false) own.spawn = Object.assign({ on: false }, own.spawn);
            let rig = rec.rig, stand = null;
            if (!rig) {
                rig = M.Code.flat('sprite', e.texturePath || '', rec.kind);
                stand = e.texturePath ? null : 'textures/items/snowball';
                notes.push('no model found: shown as a flat picture');
            }
            const mob = M.Mob.build({ ns, id, rec, rig, settings: own, ctx }), p = mob.plan;
            const hint = {
                kind: rec.kind, archetype: p.move === 'swim' || p.move === 'amphibious' ? 'aquatic' : p.move === 'fly' || p.move === 'hover' ? 'flying' : '', hasBaby: p.hasBaby, canSit: p.sits || p.wildSits, canSleep: p.sleeps,
                attacks: rec.kind === 'mob' && p.attack !== 'none', holdsItems: !!rig.held
            };
            const settings = { smooth: own.smooth === undefined ? g.smooth !== false : own.smooth, fill: own.fill || g.fill || 'all', animationSpeed: own.animationSpeed || g.animationSpeed || 1, scale: Number(own.scale) || 1, animations: own.animations || {}, hiddenLayers: own.hiddenLayers || [], glow: own.glow, translucent: own.translucent, glass: own.translucent === undefined ? await this.glass(rig) : {} };
            const look = M.Entity.build({ ns, id, rig, hint, settings });
            const spawn = rec.kind === 'mob' ? M.Mob.spawnRule({ ns, id, rec, plan: p, settings: own }) : null;
            if (spawn && g.spawnScale && g.spawnScale !== 1) for (const c of spawn.rule['minecraft:spawn_rules'].conditions) if (c['minecraft:weight']) c['minecraft:weight'].default = Math.max(1, Math.round(c['minecraft:weight'].default * g.spawnScale));
            return { id, full: ns + ':' + id, java, rec, rig, plan: p, hint, mob, look, spawn, drops, stand, settings: own, lookSettings: settings, notes: [...notes, ...mob.notes, ...look.warnings, ...(rig.notes || [])] };
        }

        /** A texture of a mob: the first picture of a film strip, or null. */
        async skin(source) {
            const m = /^assets\/([^/]+)\/textures\/(.+)\.png$/.exec(source || ''), pic = m ? await this.art.picture(m[1] + ':' + m[2]) : null;
            if (!pic) return null;
            return { bytes: pic.bytes, whole: pic.image, image: pic.frames > 1 || pic.fh !== pic.image.height ? M.Png.crop(pic.image, 0, 0, pic.fw, pic.fh) : pic.image };
        }

        /**
         * What really has to be blended. Many mods draw mobs with a see-through render type although their pictures are solid; those keep
         * the cut-out material, which sorts better. Returns { pass id: true (all of it) or [names of the bones] }.
         */
        async glass(rig) {
            const out = {}, names = (one, list, kind) => new Set([...JSON.stringify([one, list || {}]).matchAll(new RegExp(kind + '\\.(\\w+)', 'g'))].map(m => m[1]));
            for (const p of rig.passes || []) {
                if (p.kind !== 'glow' && !(p.kind === 'base' && rig.blend)) continue;
                const arrays = p.arrays || {}, soft = new Set(), drawn = new Set();
                for (const key of names(p.texture, arrays.textures, 'Texture')) {
                    const pic = await this.skin((rig.textures || {})[key]);
                    if (!pic) continue;
                    for (const g of names(p.geometry, arrays.geometries, 'Geometry')) for (const b of (rig.geometries[g] || {}).bones || []) {
                        if (!(b.cubes || []).length) continue;
                        const areas = faces(rig.geometries[g], [b.name], pic.image);
                        drawn.add(b.name);
                        if (M.Png.softness(pic.image, areas) > 0.03) soft.add(b.name);
                    }
                }
                if (soft.size) out[p.id] = p.kind === 'glow' || soft.size === drawn.size ? true : [...soft];
            }
            return out;
        }

        async writeEntity(e) {
            const { rp, bp } = this, r = await this.entity(e), { id, full, look, rec } = r, client = look.files.client['minecraft:client_entity'].description;
            // ---- pictures
            let first = null;
            for (const t of look.textures) {
                if (r.stand) { client.textures[t.key] = r.stand; continue; }
                const pic = await this.skin(t.source);
                if (!pic) {
                    const bytes = t.source ? await this.read(t.source) : null;
                    if (bytes && M.Png.isPng(bytes)) { rp[t.file + '.png'] = bytes; continue; }
                    rp[t.file + '.png'] = await M.Png.encode(M.Art.plain('#9aa0a6', 64));
                    if (t.key === 'default') { r.notes.push('its texture was not found in the mod: a plain grey one is used'); this.warn(id, 'no texture found, used a placeholder'); }
                    continue;
                }
                // half see-through pixels only stay where they are drawn that way
                const bones = look.blended.get(t.key), all = [[0, 0, pic.image.width, pic.image.height]];
                const image = M.Png.cut(pic.image, bones === null ? all : bones ? look.files.geometry['minecraft:geometry'].flatMap(g => faces({ texture_width: g.description.texture_width, texture_height: g.description.texture_height, bones: g.bones }, bones, pic.image)) : []);
                rp[t.file + '.png'] = image === pic.whole ? pic.bytes : await M.Png.encode(image);
                if (!first || t.key === 'default') first = image;
            }
            // ---- spawn egg
            const spawnable = rec.kind === 'mob' && !rec.part;
            if (spawnable) client.spawn_egg = await this.egg(r, first);
            r.mob.entity['minecraft:entity'].description.is_spawnable = spawnable;
            // ---- files
            rp[`entity/${id}.entity.json`] = text(look.files.client);
            rp[`models/entity/${id}.geo.json`] = JSON.stringify(look.files.geometry);
            if (look.files.animations) rp[`animations/${id}.animation.json`] = text(look.files.animations);
            if (look.files.controllers) rp[`animation_controllers/${id}.animation_controllers.json`] = text(look.files.controllers);
            rp[`render_controllers/${id}.render_controllers.json`] = text(look.files.renderControllers);
            bp[`entities/${id}.json`] = text(r.mob.entity);
            if (r.spawn) bp[`spawn_rules/${id}.json`] = text(r.spawn.rule);
            // ---- sounds
            if (!r.settings.mute) {
                const events = {};
                for (const k of M.Data.EVENTS) { const s = this.sound((rec.sounds || {})[k]); if (s) events[k] = s; }
                if (Object.keys(events).length) (this.mobSounds = this.mobSounds || {})[full] = { volume: 1, pitch: [0.8, 1.2], events };
            }
            // ---- names
            const name = r.settings.name || e.name || titleCase(e.id), egg = this.eggOf.get(r.java);
            this.name(`entity.${full}.name`, name, this.keysFor('entity', rec.ns, rec.id), r.settings.name);
            if (spawnable) this.name(`item.spawn_egg.entity.${full}.name`, `${name} Spawn Egg`, egg && !r.settings.name ? this.keysFor('item', ...egg.id.split(':')) : []);
            if (e.hasModel === false && rec.rig) this.warn(id, 'no model found, used a stand-in');
            this.note('entity', id, r.notes);
            return r;
        }

        /** The mod's own egg picture, its two egg colours, or two colours of the mob itself. */
        async egg(r, image) {
            const own = (r.settings.eggColors || []).map(hexColor), java = this.eggOf.get(r.java) || r.rec.egg;
            if (!own[0] && java && java.id) {
                const look = M.Models.item(this.lib, this.data.refs[java.id] || java.id.replace(':', ':item/'));
                if (look && look.flat && !look.flat.every(t => t.startsWith('minecraft:'))) { const key = await this.art.icon('spawn_egg_' + r.id, look.flat); if (key) return { texture: key, texture_index: 0 }; }
            }
            const given = java && typeof java.primary === 'number' && java.primary !== java.secondary ? [hexColor(java.primary), hexColor(java.secondary)] : null;
            const [base, spots] = given || (image ? M.Png.pair(image) : ['#9aa0a6', '#4d5157']);
            return { base_color: own[0] || base, overlay_color: own[1] || spots };
        }

        // ------------------------------------------------ blocks
        async block(b) {
            const java = this.java(b), id = (this.blocks.get(java) || { id: cleanId(b.id) }).id, own = this.settings.blocks[b.id] || {}, holds = this.held.has(java), ref = java.replace(':', ':blocks/');
            const look = holds ? M.Models.item(this.lib, this.data.refs[java] || java.replace(':', ':item/')) : null;
            const drop = (state, name) => {
                // two slabs in one block give two back even when the mod has no table for it
                const two = state.type === 'double' && holds ? [{ rolls: 1, entries: [{ type: 'item', name: `${this.ns}:${id}`, weight: 1, functions: [{ function: 'set_count', count: 2 }] }] }] : undefined;
                return this.data.loot[ref] || two ? this.loot(ref, { path: `loot_tables/blocks/${this.ns}/${name}.json`, state, instead: two }) : null;
            };
            const r = await M.Blocks.build({
                ns: this.ns, id, java, state: b.state, lib: this.lib, rec: b.rec, tags: this.blockTags, art: this.art, settings: own, target: this.wide ? 'wide' : 'latest', scripting: this.scripting, loot: drop,
                item: { exists: holds, icon: look && look.flat ? await this.art.icon(id, look.flat) : null }, potted: this.potted.has(java)
            });
            return Object.assign(r, { id, full: this.ns + ':' + id, java });
        }
        async writeBlock(b) {
            const { rp, bp } = this, r = await this.block(b), own = this.settings.blocks[b.id] || {};
            if (r.failed) this.warn(r.id, 'its shape is drawn by the mod\'s code, a simple stand-in is used');
            bp[`blocks/${r.id}.json`] = text(r.block);
            if (r.geometry) rp[`models/blocks/${r.id}.geo.json`] = JSON.stringify(r.geometry);
            if (r.itemFile) bp[`items/${r.id}.json`] = text(r.itemFile);
            (this.blockSounds = this.blockSounds || {})[r.full] = { sound: r.sound };
            for (const s of r.scripts) this.blockScripts.add(s);
            this.format = newer(this.format, r.format);
            this.name(`tile.${r.full}.name`, b.displayName || titleCase(b.id), this.keysFor('block', of(b) || this.mod.modId, b.id), own.name);
            this.note('block', r.id, r.notes);
            return r;
        }

        // ------------------------------------------------ items
        /** Picture of worn armour -> where it lies in the resource pack, or null. */
        async armorTexture(rec, id) {
            const { material, slot } = rec.armor, m = String(material || ''), [ns, name] = m.includes(':') ? m.split(':') : [rec.ns, m], legs = slot === 'leggings', kind = legs ? 'humanoid_leggings' : 'humanoid', n2 = legs ? 2 : 1;
            const eq = this.data.equipment[ns + ':' + name], layer = eq && eq.layers && (eq.layers[kind] || [])[0], list = [];
            if (layer && layer.texture) { const [a, b] = layer.texture.includes(':') ? layer.texture.split(':') : ['minecraft', layer.texture]; list.push(`assets/${a}/textures/entity/equipment/${kind}/${b}.png`); }
            for (const n of new Set([name.split('/').pop(), id, id.replace(/_(helmet|chestplate|leggings|boots)$/, '')])) if (n) for (const p of [`models/armor/${n}_layer_${n2}`, `entity/equipment/${kind}/${n}`, `models/armor/${n}`, `armor/${n}_layer_${n2}`, `armor/${n}`]) list.push(`assets/${ns}/textures/${p}.png`);
            for (const path of list) {
                const bytes = await this.read(path), size = bytes && M.Png.size(bytes);
                // pictures for models of their own don't fit the game's armour
                if (!size || (size.width !== size.height * 2 && size.width !== size.height)) continue;
                const to = `textures/models/armor/${this.ns}/${cleanId(path.split('/textures/').pop().replace(/\.png$/, '').replace(/^(models\/armor|entity\/equipment|armor)\//, ''))}`;
                this.art.files.set(to + '.png', size.width === size.height ? await M.Png.encode(M.Png.crop(await M.Png.decode(bytes), 0, 0, size.width, size.height / 2)) : bytes);
                return to;
            }
            return null;
        }
        async build(i) {
            const java = this.java(i), id = (this.items.get(java) || { id: cleanId(i.id) }).id, rec = i.rec, ns = of(i) || this.mod.modId;
            const r = await M.Items.build({
                ns: this.ns, id, rec, look: M.Models.item(this.lib, this.data.refs[java] || java.replace(':', ':item/')), lib: this.lib, art: this.art, settings: this.settings.items[i.id] || {}, scripting: this.scripting,
                item: q => this.item(q), entity: q => (this.entities.has(q) ? this.entities.get(q).full : this.shot(q)), sound: q => this.sound(q), block: q => (this.blocks.has(q) ? this.blocks.get(q).full : null), armorTexture: () => this.armorTexture(rec, id),
                fallbackIcon: async () => { for (const p of ['item/', 'items/', 'item/' + i.id + '/', 'block/']) { const ref = `${ns}:${p}${i.id}`; if (await this.art.picture(ref)) return this.art.icon(id, [ref]); } return null; }
            });
            return Object.assign(r, { id, full: this.ns + ':' + id, java });
        }
        async writeItem(i) {
            const { rp, bp } = this, r = await this.build(i), own = this.settings.items[i.id] || {};
            bp[`items/${r.id}.json`] = text(r.item);
            if (r.attachable) rp[`attachables/${r.id}.attachable.json`] = text(r.attachable);
            if (r.geometry) rp[`models/entity/item_${r.id}.geo.json`] = JSON.stringify(r.geometry);
            if (r.animations) rp[`animations/item_${r.id}.animation.json`] = text(r.animations);
            for (const s of r.scripts) this.itemScripts[s.name][r.full] = s.data;
            this.name(`item.${r.full}`, i.displayName || titleCase(i.id), this.keysFor('item', of(i) || this.mod.modId, i.id), own.name);
            this.note('item', r.id, r.notes);
            return r;
        }

        // ------------------------------------------------ scripts
        scripts() {
            const blocks = M.Blocks.script(this.ns, [...this.blockScripts]), items = M.Items.script(this.ns, this.itemScripts), files = {};
            if (blocks) files['scripts/blocks.js'] = blocks;
            if (items) files['scripts/items.js'] = items;
            const list = Object.keys(files);
            if (list.length) files['scripts/main.js'] = list.map(f => `import './${f.slice(8)}';`).join('\n') + '\n';
            return files;
        }

        // ------------------------------------------------ everything
        async write() {
            const { rp, bp, report, options } = this, progress = options.onProgress || (() => {});
            const jobs = [['entity', this.entities], ['block', this.blocks], ['item', this.items]].flatMap(([kind, map]) => [...map.values()].map(v => [kind, v]));
            const did = { entity: 0, block: 0, item: 0 };
            let rest = Date.now(), n = 0;
            for (const [kind, v] of jobs) {
                try {
                    await (kind === 'entity' ? this.writeEntity(v.source) : kind === 'block' ? this.writeBlock(v.source) : this.writeItem(v.source));
                    did[kind]++;
                } catch (err) { if (options.debug) throw err; this.skip(`${kind} ${v.id}`, err && err.message); }
                n++;
                if (Date.now() - rest > 40) { progress({ done: n, total: jobs.length, message: titleCase(v.id) }); await new Promise(r => setTimeout(r, 0)); rest = Date.now(); }
            }
            progress({ done: jobs.length, total: jobs.length, message: 'Recipes, sounds and languages' });

            // ---- recipes: only for things that are in the add-on
            let recipes = 0;
            if (this.global.recipes !== false) for (const source of options.recipes || this.mod.recipes || []) {
                let made;
                try { made = M.Data.recipe(source, { ns: this.ns, item: id => this.item(id), tags: this.itemTags }); } catch (err) { made = { skipped: err.message }; }
                if (made.skipped) { if (!/^its result/.test(made.skipped)) this.skip(`recipe ${String(source.name).split(':').pop()}`, made.skipped); continue; }
                for (const f of made.files) {
                    let name = f.name;
                    while (bp[`recipes/${name}.json`]) name += '_b';
                    for (const v of Object.values(f.json)) if (v && v.description) v.description.identifier = `${this.ns}:${name}`;
                    bp[`recipes/${name}.json`] = text(f.json);
                }
                recipes++;
            }
            for (const [path, table] of this.tables) bp[path] = text(table);

            // ---- sounds
            const sounds = M.Data.sounds(this.data.sounds, this.global.sounds === 'none' ? new Set() : this.global.sounds === 'all' ? null : this.usedSounds);
            let copied = 0;
            for (const f of sounds.files) { const bytes = await this.read(f.from); if (bytes) { rp[f.to] = bytes; copied++; } }
            if (Object.keys(sounds.definitions).length) rp['sounds/sound_definitions.json'] = text({ format_version: '1.20.20', sound_definitions: sounds.definitions });
            if (this.mobSounds) rp['sounds.json'] = text({ entity_sounds: { entities: this.mobSounds } });
            if (this.blockSounds) rp['blocks.json'] = text(Object.assign({ format_version: [1, 1, 0] }, this.blockSounds));

            // ---- pictures, names, scripts
            for (const [path, bytes] of this.art.files) rp[path] = bytes;
            for (const [path, json] of Object.entries(this.art.json())) rp[path] = text(json);
            const languages = this.languages(), scripts = this.scripts();
            for (const [locale, lines] of Object.entries(languages)) rp[`texts/${locale}.lang`] = lines;
            rp['texts/languages.json'] = JSON.stringify(Object.keys(languages));
            Object.assign(bp, scripts);
            await this.manifests(did, recipes, Object.keys(scripts).length > 0);

            Object.assign(report.counts, { entities: did.entity, items: did.item, blocks: did.block, recipes, sounds: copied, languages: Object.keys(languages).length, spawnRules: Object.keys(bp).filter(p => p.startsWith('spawn_rules/')).length, scripts: Object.keys(scripts).length, files: Object.keys(rp).length + Object.keys(bp).length });
            report.needs = this.format;
            return this;
        }

        async manifests(did, recipes, scripted) {
            const { rp, bp, options, ns } = this, name = String(options.packName || this.mod.displayName || titleCase(ns)).trim(), version = Array.isArray(options.version) ? options.version : [1, 0, 0], engine = this.format.split('.').map(Number);
            const summary = [did.entity && `${did.entity} mobs and entities`, did.block && `${did.block} blocks`, did.item && `${did.item} items`, recipes && `${recipes} recipes`].filter(Boolean).join(', ');
            const id = part => (options.uniqueIds === false ? randomUuid() : stableUuid('mod-converter', ns, name, part)), rpId = id('resources'), bpId = id('behaviors');
            const authors = [].concat(options.authors || this.mod.authors || []).flatMap(a => String(a).split(/\s*,\s*/)).filter(Boolean).slice(0, 12);
            const metadata = { authors: authors.length ? authors : ['Unknown'], product_type: 'addon', generated_with: { mod_converter: [VERSION] } };
            const header = (what, uuid) => ({ name: `${name} ${what}`, description: describe(summary, options), uuid, version, min_engine_version: engine });
            rp['manifest.json'] = text({ format_version: 2, header: header('RP', rpId), modules: [{ type: 'resources', uuid: id('resources module'), version }], dependencies: [{ uuid: bpId, version }], capabilities: ['pbr'], metadata });
            bp['manifest.json'] = text({
                format_version: 2, header: header('BP', bpId), modules: [{ type: 'data', uuid: id('data module'), version }, ...(scripted ? [{ type: 'script', language: 'javascript', uuid: id('script module'), version, entry: 'scripts/main.js' }] : [])],
                dependencies: [{ uuid: rpId, version }, ...(scripted ? [{ module_name: '@minecraft/server', version: '2.1.0' }] : [])], metadata
            });
            rp['pack_icon.png'] = bp['pack_icon.png'] = await packIcon(options);
        }
    }

    // ------------------------------------------------------------------ packing
    /** Pictures and sounds are compressed already; storing them saves a lot of time. */
    const put = (zip, files) => { for (const [path, content] of Object.entries(files)) zip.file(path, content, /\.(png|ogg|tga|jpg)$/.test(path) ? { compression: 'STORE' } : undefined); return zip; };
    const pack = zip => zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 }, mimeType: 'application/octet-stream' });

    async function generateAddon(mod, options = {}) {
        const project = new Project(mod, options);
        if (!project.total) throw new Error('Nothing selected to convert');
        if (typeof JSZip === 'undefined') throw new Error('JSZip library is required to build Bedrock add-ons');
        await project.write();
        const { rp, bp, report, ns } = project, folder = String(options.folderName || ns).replace(/[^a-z0-9_-]/gi, '_'), addon = new JSZip();
        put(addon.folder(`${folder}_RP`), rp);
        put(addon.folder(`${folder}_BP`), bp);
        const [mcaddonBlob, rpBlob, bpBlob] = await Promise.all([addon, put(new JSZip(), rp), put(new JSZip(), bp)].map(pack));
        return {
            mcaddonBlob, rpBlob, bpBlob, report, rpFiles: rp, bpFiles: bp, project,
            entityCount: report.counts.entities, itemCount: report.counts.items, blockCount: report.counts.blocks, totalCount: report.counts.entities + report.counts.items + report.counts.blocks,
            namespace: ns, filenames: { mcaddon: `${folder}.mcaddon`, rp: `${folder}_RP.mcpack`, bp: `${folder}_BP.mcpack` }
        };
    }

    return { VERSION, project: (mod, options) => new Project(mod, options), generateAddon, cleanNs, cleanId, titleCaseId: titleCase, toBytes, stableUuid, generateUUID: randomUuid, put, pack, packIcon };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BedrockGenerator;
else if (typeof self !== 'undefined') self.BedrockGenerator = BedrockGenerator;
