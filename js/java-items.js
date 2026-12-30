/**
 * Items and blocks as the mod registers them: food values, tool and armour numbers, stack sizes, egg colours, block hardness,
 * light, sounds and shapes. Everything is taken from the running code, nothing from names.
 *
 *   JavaItems.prepare(mod)          before mod.boot()
 *   JavaItems.item(mod, entry)      one plain record per registered item
 *   JavaItems.block(mod, entry)     one plain record per registered block
 */

/* global JObj, JavaVM, JavaClass */
const JavaItems = (() => {
    'use strict';
    const node = typeof module !== 'undefined' && module.exports;
    const VM = () => (node ? require('./java-vm.js') : { JObj, JavaVM });
    const Cls = () => (node ? require('./java-class.js').JavaClass : JavaClass);

    const TIERS = { WOOD: [59, 2, 0, 0], STONE: [131, 4, 1, 1], COPPER: [190, 5, 1, 1], IRON: [250, 6, 2, 2], DIAMOND: [1561, 8, 3, 3], GOLD: [32, 12, 0, 0], NETHERITE: [2031, 9, 4, 4] };
    const TIER_ITEMS = { WOOD: 'planks', STONE: 'cobblestone', COPPER: 'copper_ingot', IRON: 'iron_ingot', DIAMOND: 'diamond', GOLD: 'gold_ingot', NETHERITE: 'netherite_ingot' };
    /** durability factor, protection of boots, leggings, chestplate, helmet, toughness */
    const ARMORS = { LEATHER: [5, 1, 2, 3, 1, 0], CHAIN: [15, 1, 4, 5, 2, 0], CHAINMAIL: [15, 1, 4, 5, 2, 0], IRON: [15, 2, 5, 6, 2, 0], GOLD: [7, 1, 3, 5, 2, 0], DIAMOND: [33, 3, 6, 8, 3, 2], TURTLE: [25, 2, 5, 6, 2, 0], TURTLE_SCUTE: [25, 2, 5, 6, 2, 0], NETHERITE: [37, 3, 6, 8, 3, 3], COPPER: [11, 1, 3, 4, 2, 0], ARMADILLO: [4, 3, 6, 8, 3, 0], ARMADILLO_SCUTE: [4, 3, 6, 8, 3, 0] };
    const SLOTS = ['boots', 'leggings', 'chestplate', 'helmet'], BASE = { boots: 13, leggings: 15, chestplate: 16, helmet: 11 };
    const SLOT_OF = { FEET: 'boots', BOOTS: 'boots', LEGS: 'leggings', LEGGINGS: 'leggings', CHEST: 'chestplate', CHESTPLATE: 'chestplate', BODY: 'chestplate', HEAD: 'helmet', HELMET: 'helmet' };
    const TOOLS = { SwordItem: 'sword', PickaxeItem: 'pickaxe', AxeItem: 'axe', ShovelItem: 'shovel', HoeItem: 'hoe', TridentItem: 'trident', BowItem: 'bow', CrossbowItem: 'crossbow', ShieldItem: 'shield', ShearsItem: 'shears', FishingRodItem: 'fishing_rod', MaceItem: 'mace', SpearItem: 'spear', ProjectileWeaponItem: 'bow', ShootableItem: 'bow' };
    /** What the constructors add when a mod leaves the numbers out. */
    const BASE_DAMAGE = { sword: 3, pickaxe: 1, axe: 6, shovel: 1.5, hoe: 0, trident: 8, mace: 5, spear: 2 };

    const prepare = mod => {
        const vm = mod.vm, N = vm.natives, K = N.kind, C = N.cls, INIT = N.init, { JObj: Obj, JavaVM: Vm } = VM(), PASS = Vm.PASS;
        const kind = o => (o instanceof Obj ? o.kind : '');
        const shape = boxes => vm.make('shape', { boxes: boxes.filter(b => b.every(n => typeof n === 'number')).slice(0, 64) }, 'net/minecraft/world/phys/shapes/VoxelShape');
        const px = a => { const b = a.slice(0, 6).map(v => (typeof v === 'number' ? v : NaN)); return [Math.min(b[0], b[3]), Math.min(b[1], b[4]), Math.min(b[2], b[5]), Math.max(b[0], b[3]), Math.max(b[1], b[4]), Math.max(b[2], b[5])]; };
        const boxesOf = o => (kind(o) === 'shape' ? o.boxes : o instanceof Obj && o.items ? o.items.flatMap(boxesOf) : o instanceof Obj && o.pair ? [] : []);
        const join = (v, _, a) => { const op = String(a[2] && (a[2].name || a[2].label) || ''); const [p, q] = [boxesOf(a[0]), boxesOf(a[1])]; return shape(/ONLY_FIRST|f_82685_|FIRST/.test(op) ? p : /ONLY_SECOND/.test(op) ? q : /AND/.test(op) ? (p.length < q.length ? p : q) : [...p, ...q]); };
        const block = C.Block = Object.assign({}, C.Block);
        block.box = (v, _, a) => (a.length === 6 ? shape([px(a)]) : PASS);
        const shapes = { block: () => shape([[0, 0, 0, 16, 16, 16]]), empty: () => shape([]), box: (v, _, a) => shape([px(a).map(n => n * 16)]), create: (v, _, a) => shape(kind(a[0]) === 'aabb' ? [a[0].box.map(n => n * 16)] : a.length === 6 ? [px(a).map(n => n * 16)] : []), or: (v, _, a) => shape(a.flatMap(boxesOf)), join, joinUnoptimized: join, joinIsNotEmpty: () => 1 };
        for (const n of ['Shapes', 'VoxelShapes', 'class_259']) C[n] = shapes;
        K.shape = { move: (v, s, a) => shape(s.boxes.map(b => b.map((n, i) => n + (typeof a[i % 3] === 'number' ? a[i % 3] * 16 : 0)))), optimize: (v, s) => s, isEmpty: (v, s) => (s.boxes.length ? 0 : 1), toAabbs: (v, s) => vm.list(s.boxes.map(b => vm.make('aabb', { box: b.map(n => n / 16) }))), forAllBoxes: (v, s, a, x) => { for (const b of s.boxes) vm.callFn(a[0], b.map(n => n / 16), x.path); }, bounds: (v, s) => vm.make('aabb', { box: hull(s.boxes).map(n => n / 16) }) };
        const aabb = K.aabb || (K.aabb = {});
        for (const n of ['AABB', 'AxisAlignedBB', 'class_238']) if (!INIT[n]) INIT[n] = (v, self, a) => { self.kind = 'aabb'; self.box = a.length === 6 ? px(a) : [0, 0, 0, 1, 1, 1]; };
        if (!aabb.move) aabb.move = (v, s, a) => vm.make('aabb', { box: s.box.map((n, i) => n + (typeof a[i % 3] === 'number' ? a[i % 3] : 0)) });
        for (const [n, i] of [['minX', 0], ['minY', 1], ['minZ', 2], ['maxX', 3], ['maxY', 4], ['maxZ', 5]]) aabb[n] = (v, s) => (s.box ? s.box[i] : 0);
        // a block state while shapes are asked for: facing north, everything else off
        const plain = K.opaque || {};
        K.shapestate = Object.assign({}, plain, {
            getValue: (v, s, a) => { const n = String(a[0] && (a[0].name || a[0].label) || '') + String(a[0] && a[0].cls || ''); return /FACING|f_54117_|f_61374_|f_61372_|f_52588_|field_185512_D|field_176387_N|field_11177|field_10927|DirectionProperty/i.test(n) ? vm.constantObject('Direction', 'NORTH', 'net/minecraft/core/Direction') : /Boolean|Integer|class_2746|class_2758/.test(n) || /^[A-Z_]+$/.test(String(a[0] && a[0].name || '')) ? 0 : PASS; },
            is: () => 0, getBlock: (v, s) => s.block, '*': PASS
        });
        // the numbers of 1.20.5+ are put together separately
        const attributes = (v, _, a) => vm.make('itemattributes', { tier: a[0], damage: a.find((q, i) => i && typeof q === 'number'), speed: a.filter((q, i) => i && typeof q === 'number')[1] });
        for (const n of ['SwordItem', 'DiggerItem', 'AxeItem', 'PickaxeItem', 'ShovelItem', 'HoeItem', 'MaceItem', 'TridentItem']) C[n] = Object.assign({}, C[n], { createAttributes: attributes });
    };

    const hull = boxes => (boxes.length ? boxes.reduce((h, b) => h.map((v, i) => (i < 3 ? Math.min(v, b[i]) : Math.max(v, b[i]))), [16, 16, 16, 0, 0, 0]) : [0, 0, 0, 16, 16, 16]);
    const round = (n, d = 3) => Math.round(n * Math.pow(10, d)) / Math.pow(10, d);

    /** Asks an object of the mod's own class for a number, by the official method name. */
    const ask = (mod, o, names, args = []) => {
        const { JObj: Obj } = VM();
        if (!(o instanceof Obj) || !o.cls || !mod.program.has(o.cls)) return undefined;
        for (const n of names) {
            const m = mod.find(o.cls, n);
            if (!m) continue;
            const want = Cls().descriptor(m.desc).args.length;
            const v = mod.quiet(() => mod.vm.sandbox(() => mod.invoke(m, o, args.slice(0, want))), 60000);
            if (typeof v === 'number') return v;
            if (mod.vm.isNum(v)) { const x = mod.S.evaluate(v, () => 0); if (isFinite(x)) return x; }
        }
        return undefined;
    };

    const tierOf = (mod, t) => {
        t = mod.mc.resolve(t);
        if (!t) return null;
        if (t.kind === 'ext') { const r = TIERS[String(t.name).replace(/^WOODEN$/, 'WOOD').replace(/^GOLDEN$/, 'GOLD')]; return r ? { uses: r[0], speed: r[1], bonus: r[2], level: r[3], repair: 'minecraft:' + TIER_ITEMS[t.name] } : null; }
        const uses = ask(mod, t, ['getUses']);
        if (uses !== undefined) return { uses, speed: ask(mod, t, ['getSpeed']) || 6, bonus: ask(mod, t, ['getAttackDamageBonus']) || 0, level: ask(mod, t, ['getLevel']) };
        // ForgeTier, SimpleTier and records: (level, uses, speed, bonus, ...)
        const n = (t.ctor || t.args || []).filter(q => typeof q === 'number');
        if (n.length >= 4) return n[1] >= 16 ? { level: n[0], uses: n[1], speed: n[2], bonus: n[3] } : null;
        if (n.length === 3 || n.length === 4) return { uses: n[0], speed: n[1], bonus: n[2] };
        return null;
    };

    const armorOf = (mod, material, slot) => {
        material = mod.mc.resolve(material);
        const { JObj: Obj } = VM();
        if (!(material instanceof Obj)) return null;
        const at = SLOTS.indexOf(slot);
        if (material.kind === 'ext') { const r = ARMORS[String(material.name).replace(/^GOLDEN$/, 'GOLD')]; return r ? { material: String(material.name).toLowerCase(), protection: r[1 + at], durability: r[0] * BASE[slot], toughness: r[5] } : null; }
        const type = [mod.vm.constantObject('ArmorItem$Type', slot.toUpperCase(), 'net/minecraft/world/item/ArmorItem$Type')], eq = [mod.vm.constantObject('EquipmentSlot', { boots: 'FEET', leggings: 'LEGS', chestplate: 'CHEST', helmet: 'HEAD' }[slot], 'net/minecraft/world/entity/EquipmentSlot')];
        const either = names => { const a = ask(mod, material, names, type); return a !== undefined && a > 0 ? a : ask(mod, material, names, eq) || a; };
        const protection = either(['getDefenseForType', 'getDefenseForSlot', 'getDamageReductionAmount', 'getDefense']);
        const durability = either(['getDurabilityForType', 'getDurabilityForSlot', 'getDurability']);
        const name = Object.values(material.f || {}).find(v => typeof v === 'string');
        if (protection === undefined && durability === undefined) return name ? { material: name.split(':').pop() } : null;
        return { material: name ? name.split(':').pop() : undefined, protection, durability, toughness: ask(mod, material, ['getToughness']) || 0, knockback: ask(mod, material, ['getKnockbackResistance']) || 0 };
    };

    const RARITY = { COMMON: 'common', UNCOMMON: 'uncommon', RARE: 'rare', EPIC: 'epic' };

    const item = (mod, entry) => {
        const o = entry.object, mc = mod.mc, out = { ns: entry.ns, id: entry.path, base: '', type: 'item' };
        if (!o || o.kind !== 'item') return out;
        const p = (o.props && o.props.p) || {}, args = (o.args || []).map(a => mc.resolve(a)), numbers = (o.args || []).filter(a => typeof a === 'number');
        out.base = o.base || '';
        out.cls = o.cls ? o.cls.split('/').pop() : '';
        if (typeof p.stack === 'number') out.stack = p.stack;
        if (typeof p.durability === 'number') out.durability = p.durability;
        if (RARITY[p.rarity]) out.rarity = RARITY[p.rarity];
        if (p.fireproof) out.fireproof = true;
        const f = p.food && (p.food.food || p.food);
        if (f && typeof f.nutrition === 'number') out.food = { nutrition: f.nutrition, saturation: typeof f.saturation === 'number' ? f.saturation : 0.3, always: !!f.always, meat: !!f.meat, fast: !!f.fast, effects: (f.effects || []).filter(e => e && e.id).map(e => ({ id: e.id, duration: e.duration, amplifier: e.amplifier, chance: typeof e.chance === 'number' ? e.chance : 1 })) };
        if (o.egg) {
            const t = mc.resolve(o.egg.type);
            out.type = 'spawn_egg';
            out.egg = { entity: t && t.regId || '', primary: o.egg.primary, secondary: o.egg.secondary };
            return out;
        }
        const placed = o.block && mc.resolve(o.block);
        if (placed && placed.regId) { out.block = placed.regId; out.type = 'block'; return out; }
        if (/MobBucket|FishBucket|EntityBucket/.test(out.base + out.cls)) { const t = args.find(a => a && a.kind === 'entitytype'); out.type = 'bucket'; if (t && t.regId) out.entity = t.regId; out.stack = 1; return out; }
        if (/RecordItem|MusicDisc/.test(out.base)) { const s = args.find(a => a && a.kind === 'sound'); out.type = 'record'; out.stack = 1; if (s) out.sound = s.regId || mc.idText(s.sound); out.ticks = numbers.length > 1 ? numbers[numbers.length - 1] : undefined; out.signal = numbers[0]; return out; }
        const at = args.find(a => a && a.kind === 'ext' && SLOT_OF[a.name] && /ArmorItem\$Type|ArmorType|EquipmentSlot/.test(a.owner)) || (p.armor && mc.resolve(p.armor.type));
        const slot = at && SLOT_OF[at.name];
        if (slot && (/Armor|Elytra/.test(out.base) || p.armor)) {
            const material = p.armor ? p.armor.material : (o.args || []).find(a => { const r = mc.resolve(a); return r && r !== at && !['itemprops', 'fn'].includes(r.kind); });
            const a = armorOf(mod, material, slot) || {};
            out.type = 'armor';
            out.armor = Object.assign({ slot }, a);
            out.durability = out.durability || a.durability;
            out.stack = 1;
            return out;
        }
        if (/ElytraItem/.test(out.base)) { out.type = 'elytra'; out.stack = 1; return out; }
        const tool = TOOLS[out.base] || (p.tool && TOOLS[p.tool.base]);
        if (tool) {
            const from = p.tool ? p.tool.args : o.args || [], attrs = p.attributes && p.attributes.kind === 'itemattributes' ? p.attributes : null;
            const tier = tierOf(mod, (attrs && attrs.tier) || from.find(a => { const r = mc.resolve(a); return r && r.kind !== 'itemprops' && r.kind !== 'fn'; }));
            const n = attrs ? [attrs.damage, attrs.speed] : from.filter(a => typeof a === 'number');
            const extra = typeof n[0] === 'number' ? n[0] : BASE_DAMAGE[tool] || 0;
            out.type = 'tool';
            out.tool = { kind: tool, damage: round(extra + (tier ? tier.bonus : 0) + 1, 1), speed: tier ? tier.speed : undefined, level: tier ? tier.level : undefined, repair: tier ? tier.repair : undefined };
            if (tool === 'bow' || tool === 'crossbow' || tool === 'shield' || tool === 'shears' || tool === 'fishing_rod') delete out.tool.damage;
            out.durability = out.durability || (tier ? tier.uses : { bow: 384, crossbow: 465, shield: 336, shears: 238, fishing_rod: 64, trident: 250, mace: 500 }[tool]) || 250;
            out.stack = 1;
            return out;
        }
        if (out.food) out.type = /BowlFood|Bottle|Drink|Honey|Milk/.test(out.base + out.cls) || /stew|soup/.test(out.id) ? 'food' : 'food';
        else if (/Snowball|Egg|Enderpearl|ThrowablePotion|Projectile/.test(out.base)) out.type = 'throwable';
        else if (/Arrow/.test(out.base)) out.type = 'arrow';
        return out;
    };

    /** Vanilla constants whose name is not the name of the property. */
    const PROPERTY_NAMES = [[/FACING/, 'facing'], [/^HORIZONTAL_AXIS$/, 'axis'], [/^DOUBLE_BLOCK_HALF$/, 'half'], [/^ATTACH_FACE$/, 'face'], [/^DOOR_HINGE$/, 'hinge'], [/^BED_PART$/, 'part'], [/^BAMBOO_LEAVES$/, 'leaves'], [/_SHAPE(_STRAIGHT)?$/, 'shape'], [/^(SLAB|CHEST|PISTON)_TYPE$/, 'type'],
        [/^NOTEBLOCK_INSTRUMENT$/, 'instrument'], [/^BELL_ATTACHMENT$/, 'attachment'], [/MODE/, 'mode'], [/^STABILITY_DISTANCE$/, 'distance'], [/^(AGE|LEVEL|ROTATION)_/, (m, all) => all.split('_')[0].toLowerCase()], [/^(NORTH|EAST|SOUTH|WEST)_(WALL|REDSTONE)$/, (m, all) => all.split('_')[0].toLowerCase()]];
    const OBFUSCATED = /^(?:[fm]_\d+_|(?:field|func|method)_\d+\w*)$/;

    /** The properties of a block and their values in its default state, as far as the mod's own code tells: { fruit: 'false', level: 0 }. */
    const startOf = (mod, o) => {
        const { vm, mc } = mod, { JObj: Obj } = VM(), out = {};
        if (o.initial === null) return null;
        const own = mod.program.chain(o.cls), nameOf = p => {
            if (p.kind === 'property') return p.name;
            let name = mod.names.field(p.name || '');
            if (OBFUSCATED.test(name)) for (const c of own) for (const [k, v] of Object.entries(vm.staticsOf(c.name))) if (v === p && !OBFUSCATED.test(k)) name = k;
            if (!name || OBFUSCATED.test(name)) return null;
            const known = PROPERTY_NAMES.find(([re]) => re.test(name));
            return known ? (typeof known[1] === 'string' ? known[1] : known[1](null, name)) : name.toLowerCase();
        };
        const textOf = v => {
            const list = v instanceof Obj ? [v] : mc.options(v);
            if (typeof v === 'number') return v;
            if (list.length !== 1) return undefined;
            if (list[0].kind === 'ext') return OBFUSCATED.test(list[0].name) ? undefined : list[0].name.toLowerCase();
            if (list[0].kind !== 'enum') return undefined;
            const m = mod.find(list[0].cls, 'getSerializedName') || mod.find(list[0].cls, 'asString'), s = m && mod.quiet(() => vm.sandbox(() => mod.invoke(m, list[0], [])), 20000);
            return typeof s === 'string' ? s : String(list[0].f.$name).toLowerCase();
        };
        // the first value of a property is the one it has when the mod sets none
        const firstOf = p => {
            if (/BooleanProperty$|class_2746$/.test(p.cls || '')) return 1;
            if (p.kind !== 'property') return undefined;
            if (p.type === 'integer') return typeof p.from[0] === 'number' ? p.from[0] : undefined;
            const list = p.from.slice(1).flatMap(q => (q instanceof Obj && q.items ? q.items : q instanceof Obj && ['ext', 'enum'].includes(q.kind) ? [q] : []));
            if (p.from.length > 1 && !list.length) return undefined;
            const type = p.from[0] instanceof Obj && p.from[0].kind === 'class' ? p.from[0].name : null;
            if (!list.length && type && mod.program.has(type)) { const all = mod.quiet(() => vm.call('static', { owner: type, name: 'values', desc: '()[L' + type + ';' }, [], vm.S.T), 60000); if (all instanceof Obj && all.items) list.push(...all.items); }
            return list.length ? textOf(list[0]) : undefined;
        };
        const define = mod.find(o.cls, 'createBlockStateDefinition');
        if (define) {
            const builder = vm.make('statebuilder', { list: [] });
            mod.quiet(() => vm.sandbox(() => mod.invoke(define, o, [builder])), 60000);
            for (const p of builder.list) if (p instanceof Obj) { const name = nameOf(p), v = firstOf(p); if (name && v !== undefined) out[name] = v; }
        }
        if (o.initial) for (const [p, value] of o.initial.values) { const name = nameOf(p), v = textOf(value); if (name) { if (v === undefined) delete out[name]; else out[name] = v; } }
        return out;
    };

    const block = (mod, entry) => {
        const o = entry.object, out = { ns: entry.ns, id: entry.path, base: '' };
        if (!o || o.kind !== 'block') return out;
        const p = (o.props && o.props.p) || {};
        out.base = o.base || '';
        out.chain = mod.program.has(o.cls) ? mod.program.chain(o.cls).map(c => c.name.split('/').pop()) : [];
        for (const k of ['hardness', 'resistance', 'light', 'friction']) if (typeof p[k] === 'number') out[k] = round(p[k]);
        for (const k of ['noCollision', 'noOcclusion', 'needsTool']) if (p[k]) out[k] = true;
        if (typeof p.sound === 'string') out.sound = p.sound; else if (p.sound && p.sound.name) out.sound = p.sound.name;
        if (typeof p.material === 'string') out.material = p.material;
        if (typeof p.like === 'string') out.like = p.like;
        // shapes
        const state = mod.vm.make('shapestate', { block: o, label: 'state', sym: true }, 'net/minecraft/world/level/block/state/BlockState');
        const shapeOf = name => {
            const m = mod.program.has(o.cls) && mod.find(o.cls, name);
            if (!m) return null;
            const args = Cls().descriptor(m.desc).args.map((t, i) => (i === 0 ? state : 'ZBCSIJFD'.includes(t[0]) ? 0 : mod.vm.unknown(t, 'arg' + i)));
            const v = mod.quiet(() => mod.vm.sandbox(() => mod.invoke(m, o, args)), 120000);
            const list = mod.mc.options(v).filter(s => s && s.kind === 'shape');
            return list.length ? list[0].boxes.map(b => b.map(n => round(n))) : null;
        };
        const s = shapeOf('getShape'), c = shapeOf('getCollisionShape');
        if (s) out.shape = s;
        if (c) out.collision = c;
        // the state it starts with
        if (mod.program.has(o.cls)) { const start = startOf(mod, o); if (start && Object.keys(start).length) out.start = start; }
        // which way it faces when a player places it
        const put = mod.program.has(o.cls) && mod.find(o.cls, 'getStateForPlacement'), code = put && put.cls.code(put);
        if (code) {
            const calls = new Set(code.ins.filter(i => i.op >= 0xb6 && i.op <= 0xb9 && i.a && i.a.name).map(i => mod.vm.names.method(i.a.name)));
            const place = { horizontal: calls.has('getHorizontalDirection'), opposite: calls.has('getOpposite'), face: calls.has('getClickedFace'), look: calls.has('getNearestLookingDirection') || calls.has('getNearestLookingDirections') };
            if (place.horizontal || place.face || place.look) out.place = place;
        }
        return out;
    };

    return { prepare, item, block, hull, TIERS };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { JavaItems };
else if (typeof self !== 'undefined') self.JavaItems = JavaItems;
