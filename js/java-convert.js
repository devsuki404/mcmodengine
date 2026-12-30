/**
 * Turns what js/java-mod.js read from a mob's code into a "rig": geometry, texture choices, layers, scale, Molang
 * formulas and keyframe clips, all as plain data that can be sent between threads.
 *
 * js/bedrock-entity.js builds the resource-pack files from a rig, and the 3D preview plays those same files.
 *
 * Steps for one mob
 *   StateBridge   says what each Java input is on Bedrock: a query, a variable that is kept up to date, or nothing
 *   variants      which looks exist (texture, model and size per VARIANT / GENDER / ...), found by trying the choices
 *   ModelBuilder  Java model parts and pose-stack transforms -> bones, a rest pose, and what moves relative to it
 *   split()       every formula is cut into walk, look, idle, fly, ... parts that add up to exactly the same motion
 */

/* global JObj, Sel, FileRig */
const JC = (typeof module !== 'undefined' && module.exports)
    ? Object.assign({}, require('./java-vm.js'), require('./file-rig.js'))
    : { JObj, Sel, FileRig };

const TO_DEG = 180 / Math.PI;
const camelWords = name => String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(/[\s_$.]+/).map(w => w.toLowerCase()).filter(Boolean);
const snake = name => camelWords(name).join('_').replace(/[^a-z0-9_]/g, '') || 'x';
const round = (n, d = 5) => { const k = 10 ** d, r = Math.round(n * k) / k; return Object.is(r, -0) ? 0 : r; };

/** Variables the generated client entity keeps up to date before each frame. */
const HELPERS = {
    ticks: { pre: 'math.min(query.delta_time * 20, 5)' },
    age: { pre: 'query.life_time * 20' },
    limb_amount: { pre: 'math.min(query.modified_move_speed, 1)' },
    limb_swing: { init: '0', pre: 'variable.limb_swing + variable.limb_amount * variable.ticks', needs: ['limb_amount', 'ticks'] },
    is_moving: { bool: true, pre: 'query.modified_move_speed > 0.05' },
    is_running: { bool: true, pre: 'query.modified_move_speed > {run}' },
    is_flying: { bool: true, pre: '!query.is_on_ground && !query.is_in_water' },
    is_airborne: { bool: true, pre: '!query.is_on_ground && !query.is_in_water && math.abs(query.vertical_speed) > 0.5' },
    act_attack: { bool: true, pre: 'variable.attack_time > 0' }
};

/** Java state words, what they are on Bedrock, and which part of the animation they belong to. First match wins. */
const STATE_WORDS = [
    [/^(baby|child|young|juvenile|cub|calf|fawn|chick|pup|puppy|foal|lamb)$/, 'query.is_baby', 'baby'],
    [/^(sit|sits|sitting|seated|sat|squat|squatting)$/, 'query.is_sitting', 'sit'],
    [/^(sleep|sleeps|sleeping|asleep|nap|napping|slumber|hibernating|snooze|snoozing|dormant)$/, 'query.is_sleeping', 'sleep'],
    [/^(dead|death|dying|die)$/, '!query.is_alive', 'death'],
    [/^(attack|attacking|bite|biting|strike|striking|slam|slamming|stomp|stomping|swing|swinging|punch|punching|claw|clawing|slash|sting|stinging|spit|spitting|shoot|shooting|lunge|tackle|tackling|grab|grabbing|ram|headbutt|kick|kicking|swipe|gulp|chomp|mouth|jaw|jostle|gore|constrict)$/, 'variable.act_attack', 'attack'],
    [/^(fly|flying|flight|flap|flapping|glide|gliding|airborne|hover|hovering|soar|soaring|air|wing|wings)$/, 'variable.is_flying', 'fly'],
    [/^(swim|swims|swimming|submerged|underwater|dive|diving|aquatic|water|wet|bobbing)$/, 'query.is_in_water', 'swim'],
    [/^(active|activated|awake|awakened)$/, 'query.is_alive', null],
    [/^(land|beach|beached|stranded|suffocating|dry)$/, '!query.is_in_water', 'land'],
    [/^(ground|grounded)$/, 'query.is_on_ground', null],
    [/^(run|running|sprint|sprinting|gallop|galloping|charge|charging|dash|dashing|stampede|chase|chasing|rushing|sneak|stalk|stalking)$/, 'variable.is_running', 'run'],
    [/^(climb|climbing|wall)$/, 'query.is_wall_climbing', 'climb'],
    [/^(jump|jumping|leap|leaping|hop|hopping|pounce|pouncing|rebound|fall|falling)$/, 'variable.is_airborne', 'jump'],
    [/^(angry|anger|aggressive|aggression|aggro|hostile|rage|raging|enraged|mad|furious|provoked|combat|target)$/, 'query.has_target', 'angry'],
    [/^(tame|tamed)$/, 'query.is_tamed', null], [/^(saddle|saddled)$/, 'query.is_saddled', null], [/^(chest|chested)$/, 'query.is_chested', null],
    [/^(shear|sheared|shorn)$/, 'query.is_sheared', null], [/^(leash|leashed)$/, 'query.is_leashed', null], [/^(powered|charged)$/, 'query.is_powered', null],
    [/^(ridden|rider)$/, 'query.has_rider', null], [/^(fire|burning)$/, 'query.is_on_fire', null], [/^(lava)$/, 'query.is_in_lava', null],
    [/^(dance|dancing|party|disco)$/, 'query.is_dancing', 'dance'], [/^(beg|begging)$/, 'query.is_interested', 'beg']
];

/** States with no Bedrock counterpart that suit a mob standing around: played now and then as an idle action. */
const IDLE_WORDS = [
    [/^(stand|standing|rear|rearing|upright)$/, 'stand'], [/^(eat|eating|graze|grazing|feed|feeding|forage|foraging|chew|chewing|drink|drinking|sip|sipping|peck|pecking|filter)$/, 'eat'],
    [/^(rest|resting|lay|laying|lie|lying|lounge|lounging|relax|relaxing|bask|basking)$/, 'rest'], [/^(wash|washing|groom|grooming|preen|preening|clean|cleaning|scratch|scratching|lick)$/, 'groom'],
    [/^(roar|roaring|howl|howling|call|calling|scream|screaming|sing|singing|croak|bark|display|threat|threaten)$/, 'call'], [/^(dig|digging|sniff|sniffing|smell|smelling|search|searching|sense|sensing)$/, 'dig'],
    [/^(curl|curled|curling|ball|roll|rolling|rolled)$/, 'curl'], [/^(stretch|stretching|yawn|yawning|shake|shaking|wag|wagging|look|looking|peek|play|playing|blink)$/, 'fidget']
];

const VARIANT_WORD = /^(variant|variants|type|skin|colou?r|gender|sex|male|female|species|breed|pattern|morph|kind|texture|coat|fur|marking|markings|subspecies|phase|dimorphism|biome|arctic|desert|swamp|jungle|albino|melanistic|leucistic|titled|king|antlered|tusked|silverback)$/;
const EASTER_EGG = /april|fool|easter|holiday|christmas|halloween|config|calendar|chatformatting|getname|secret|specialday|festive|birthday|contributor|patreon/i;
const TIMER_WORD = /^(tick|ticks|timer|time|cooldown|counter|count|duration|index|id|uuid|pos|position|target|delay|stage|yaw|pitch|rot|rotation|angle|speed|offset)$/;

/** Decides what every input of a formula is on Bedrock. */
class StateBridge {
    constructor(mod, info) {
        this.mod = mod;
        this.info = info;
        this.S = mod.S;
        this.known = new Map();
        this.memo = new Map();
        this.defs = new Map();       // variable -> { init, pre, needs, role }
        this.roles = new Map();      // query or variable -> animation part it belongs to
        this.actions = new Map();    // idle action -> { name, variable }
        this.variants = new Map();   // Java name -> node, left in place until the looks are known
        this.choice = new Set();     // names that decide textures or models
        this.unknown = new Set();
        this.answer = Object.assign(n => this.input(n), { objects: atom => this.compare(atom) });
        const speed = info.attributes && info.attributes.MOVEMENT_SPEED;
        this.run = round(Math.min(Math.max((speed || 0.3) * 1.6, 0.4), 0.9), 3);
        for (const [, name, role] of STATE_WORDS) if (role && name[0] !== '!') this.roles.set(name, role);
    }

    value(x) { return this.S.substitute(x, this.answer, this.memo); }

    /** "getAnimation() == ANIMATION_BITE" and other object comparisons: only the do-nothing value is true. */
    compare(atom) {
        const S = this.S, name = [atom.a, atom.b].map(q => (q.k === 'ref' ? q.label || '' : '')).join(' ');
        const calm = /(^|[._ ])(NO_ANIMATION|NONE|EMPTY|DEFAULT|IDLE|STANDING|NORMAL|COMMON|REGULAR)\b/i.test(name);
        return calm && atom.op === '==' ? S.T : S.F;
    }

    /** A query or variable used as a yes/no condition, "!name" for its opposite. */
    yes(name) {
        const S = this.S, no = name[0] === '!', plain = no ? name.slice(1) : name;
        if (plain.startsWith('variable.')) this.need(plain.slice(9));
        const v = S.v(plain, { bool: true });
        return no ? S.bool(S.not(S.atom(v))) : v;
    }

    /** A helper variable; asking for it adds it (and what it needs) to the client entity. */
    variable(name) { this.need(name); return this.S.v('variable.' + name, HELPERS[name] && HELPERS[name].bool ? { bool: true } : null); }

    need(name) {
        const h = HELPERS[name];
        if (!h || this.defs.has(name)) return;
        for (const n of h.needs || []) this.need(n);
        this.defs.set(name, { init: h.init, pre: name === 'limb_swing' && this.babySteps ? h.pre + ' * (query.is_baby ? 3 : 1)' : h.pre.replace('{run}', this.run) });
    }

    input(n) {
        if (this.known.has(n.name)) return this.known.get(n.name);
        const r = this.decide(n);
        if (!this.known.has(n.name)) this.known.set(n.name, r);
        return this.known.get(n.name);
    }

    decide(n) {
        const S = this.S, name = n.name;
        if (/^(query|variable)\./.test(name)) return n;
        switch (name) {
            case 'limbSwing': return this.variable('limb_swing');
            case 'limbSwingAmount': return this.variable('limb_amount');
            case 'age': return this.variable('age');
            case 'headYaw': return S.v('query.target_y_rotation');
            case 'headPitch': return S.v('query.target_x_rotation');
            case 'attackTime': return S.v('variable.attack_time');
            case 'moving': return this.variable('is_moving');
            case 'model.young': return this.yes('query.is_baby');
            case 'model.riding': return this.yes('query.is_riding');
            case 'model.crouching': return this.yes('query.is_sneaking');
            case 'e.motion.x': return 0;
            case 'e.motion.y': return S.scale(S.v('query.vertical_speed'), 0.05);
            case 'e.motion.z': return S.scale(S.v('query.ground_speed'), 0.05);
            case 'e.x': return S.v('query.position(0)');
            case 'e.y': return S.v('query.position(1)');
            case 'e.z': return S.v('query.position(2)');
            case 'level.isDay': return S.bool(S.and(S.cmp('>', S.v('query.time_of_day'), 0.25), S.cmp('<', S.v('query.time_of_day'), 0.75)));
            case 'level.isNight': return S.bool(S.not(S.and(S.cmp('>', S.v('query.time_of_day'), 0.25), S.cmp('<', S.v('query.time_of_day'), 0.75))));
            case 'level.dayTime': return S.fn('mod', S.add(S.scale(S.v('query.time_of_day'), 24000), 18000), 24000);
        }
        if (EASTER_EGG.test(name)) return 0;
        const m = /^([ed])\.([A-Za-z_$][\w$]*)(\.(?:booleanValue|intValue|floatValue|doubleValue|byteValue|started|x|y|z))?$/.exec(name);
        if (!m && /^[ed]\.[\w$]+\.(isEmpty|isPresent)$/.test(name)) return /isEmpty$/.test(name) ? 1 : 0; // nothing held, nothing stored: how a mob spawns
        if (!m) return this.other(n);
        const [, side, key, tail] = m;
        if (tail === '.started') return 0;
        const bool = !!(n.meta && n.meta.bool) || tail === '.booleanValue';
        const words = camelWords(key);
        if (this.isVariant(n, side, key, words)) { this.variants.set(name, n); return n; }
        const exact = side === 'e' ? this.exact(key, bool) : undefined;
        if (exact !== undefined) return exact;
        if (bool) return this.flag(words, side === 'd' ? key : null);
        if (side === 'e') return this.progress(n, key, words);
        const d = this.defaultOf(key);
        if (d !== null && d !== 0) return d;
        return words.some(w => /^(progress|amount)$/.test(w)) ? this.progress(n, key, words) : 0;
    }

    /** Vanilla getters and fields whose meaning is certain. */
    exact(key, bool) {
        const S = this.S;
        const E = StateBridge.EXACT[key];
        if (E !== undefined) return typeof E === 'number' ? E : bool ? this.yes(E) : E.startsWith('variable.') || HELPERS[E] ? this.variable(E.replace('variable.', '')) : S.v(E);
        if (/^(yHeadRot|getYHeadRot|yHeadRotO|getViewYRot)$/.test(key)) return S.add(S.v('query.body_y_rotation'), S.v('query.target_y_rotation'));
        return undefined;
    }

    /** Looks decided once per mob, not states that come and go. */
    isVariant(n, side, key, words) {
        if (words.some(w => /^(total|count|amount|size|prev|old|next)$/.test(w))) return false;
        const list = words.filter(w => !/^(is|get|has|data|id|value|index)$/.test(w));
        const e = this.info.entity;
        if (list.some(w => VARIANT_WORD.test(w)) && !(e && e.written && e.written.has(key) && n.meta && n.meta.bool)) return true;
        if (side !== 'd' || !this.choice.has(n.name) || (e && e.written && e.written.has(key))) return false;
        return !this.stateOf(words) && !IDLE_WORDS.some(([re]) => words.some(w => re.test(w))) && !words.some(w => TIMER_WORD.test(w)) && !/sick|depressur|level|scale|honey|blood|soul|baby/i.test(key);
    }

    stateOf(words) {
        // "on_land", "out of water" and "not sitting" turn the meaning around
        for (const [re, name, role] of STATE_WORDS) {
            const at = words.findIndex(w => re.test(w));
            if (at < 0) continue;
            const flip = words.slice(0, at).some(w => /^(not|no|out|un|stop|stopped|without)$/.test(w));
            return { name: flip ? (name[0] === '!' ? name.slice(1) : '!' + name) : name, role: flip ? null : role };
        }
        return null;
    }

    /** A yes/no state by the words in its name. */
    flag(words, accessor) {
        const s = this.stateOf(words);
        if (s) return this.yes(s.name);
        for (const [re, name] of IDLE_WORDS) if (words.some(w => re.test(w))) return this.action(name);
        const d = accessor ? this.defaultOf(accessor) : null;
        if (!d) this.unknown.add(words.join(' '));
        return d || 0;
    }

    action(name) {
        if (this.info.kind !== 'mob') return 0;
        const id = 'act_' + name;
        if (!this.defs.has(id)) this.defs.set(id, { init: '0', pre: null });
        this.actions.set(name, { name, variable: 'variable.' + id });
        this.roles.set('variable.' + id, name);
        return this.S.v('variable.' + id, { bool: true });
    }

    defaultOf(key) {
        const d = this.info.entity && this.info.entity.defaults && this.info.entity.defaults.get(key);
        return typeof d === 'number' ? d : null;
    }

    /** sitProgress, flapAmount, ...: a number that follows a state. Uses the mod's own per-tick rule when it was read. */
    progress(n, key, words) {
        const S = this.S, id = 's_' + snake(key), self = S.v('variable.' + id);
        const rule = this.info.states && this.info.states.get(key);
        if (rule !== undefined && S.size(rule) < 2500) {
            this.known.set(n.name, self);
            const next = this.value(rule), change = S.sub(next, self);
            const drivers = [...S.vars(change)].filter(v => v !== self);
            if (typeof change === 'object' && drivers.length && !drivers.some(v => this.variants.has(v.name))) {
                const [lo, hi] = this.limits(rule, n);
                if (hi > lo) {
                    this.need('ticks');
                    const role = this.roleOf(words, drivers);
                    this.defs.set(id, { init: '0', pre: 'math.clamp(variable.' + id + ' + (' + S.toMolang(change, v => v.name) + ') * variable.ticks, ' + round(lo) + ', ' + round(hi) + ')', needs: drivers.map(v => v.name) });
                    if (role) this.roles.set('variable.' + id, role);
                    return self;
                }
            }
            // not trackable after all: forget results that already mention it
            this.known.delete(n.name);
            this.memo.clear();
            if (this.memo.conditions) this.memo.conditions.clear();
        }
        if (words.some(w => TIMER_WORD.test(w)) || !words.some(w => /^(progress|amount|ticks?|timer|anim|animation)$/.test(w))) return 0;
        const s = this.stateOf(words);
        const idle = s ? null : IDLE_WORDS.find(([re]) => words.some(w => re.test(w)));
        if (!s && !idle) return 0;
        const max = words.includes('amount') ? 1 : 5;
        const on = S.truth(s ? this.yes(s.name) : this.action(idle[1]));
        if (on === S.F || on === S.T) return 0;
        this.need('ticks');
        this.defs.set(id, { init: '0', pre: 'math.clamp(variable.' + id + ' + (' + S.toMolang(on, v => v.name) + ' ? ' + (max / 5) + ' : -' + (max / 5) + ') * variable.ticks, 0, ' + max + ')' });
        const role = s ? s.role : idle[1];
        if (role) this.roles.set('variable.' + id, role);
        return self;
    }

    roleOf(words, drivers) {
        const s = this.stateOf(words);
        if (s && s.role) return s.role;
        const idle = IDLE_WORDS.find(([re]) => words.some(w => re.test(w)));
        if (idle) return idle[1];
        for (const d of drivers) if (this.roles.has(d.name)) return this.roles.get(d.name);
        return null;
    }

    /** Range of a tracked number, from what its own rule compares it with. */
    limits(rule, n) {
        const S = this.S, found = [];
        const seen = new Set();
        const mentions = x => typeof x === 'object' && S.vars(x).has(n);
        const cond = c => {
            if (c === S.T || c === S.F || seen.has('b' + c.id)) return;
            seen.add('b' + c.id);
            const a = S.atoms[c.v];
            if (a.k === 'cmp') { if (typeof a.b === 'number' && mentions(a.a)) found.push(a.b - (typeof a.a === 'object' && a.a.k === 'sum' ? a.a.c : 0)); if (typeof a.a === 'number' && mentions(a.b)) found.push(a.a - (a.b.k === 'sum' ? a.b.c : 0)); }
            cond(c.hi); cond(c.lo);
        };
        const value = x => {
            if (typeof x !== 'object' || seen.has(x.id)) return;
            seen.add(x.id);
            if (x.k === 'sum') x.t.forEach(([q]) => value(q));
            else if (x.k === 'mul') x.f.forEach(value);
            else if (x.k === 'cond') { cond(x.c); value(x.a); value(x.b); }
            else if (x.k === 'fn') {
                if (/^(min|max|clamp)$/.test(x.n) && x.a.some(mentions)) x.a.forEach(q => { if (typeof q === 'number') found.push(q); });
                x.a.forEach(value);
            }
        };
        value(rule);
        if (!found.length) return [0, 0];
        const lo = Math.min(0, ...found), hi = Math.max(...found);
        return [lo, hi > 200 ? 0 : hi];
    }

    /** Anything the mod asks the world about: neutral, except "how many are there", which must not read as none. */
    other(n) {
        if (/(total|max|num)\w*(variants?|counts?|sizes?|types?|skins?|textures?)$/i.test(n.name)) return 1e6;
        if (/ is (Player|LivingEntity|Mob)$| exists$/.test(n.name) && /^e\.getTarget/.test(n.name)) return this.yes('query.has_target');
        if (/getRenderType\(.* exists$/i.test(n.name)) return 1;
        return 0;
    }
}

StateBridge.EXACT = {
    isBaby: 'query.is_baby', isChild: 'query.is_baby', isPassenger: 'query.is_riding', isVehicle: 'query.has_rider', isBeingRidden: 'query.has_rider', isInWater: 'query.is_in_water', isInWaterOrBubble: 'query.is_in_water', isInWaterRainOrBubble: 'query.is_in_water_or_rain',
    isUnderWater: 'query.is_in_water', wasTouchingWater: 'query.is_in_water', onGround: 'query.is_on_ground', isOnGround: 'query.is_on_ground', isInLava: 'query.is_in_lava', isOnFire: 'query.is_on_fire', isAlive: 'query.is_alive', dead: '!query.is_alive', isDeadOrDying: '!query.is_alive',
    isSleeping: 'query.is_sleeping', isInSittingPose: 'query.is_sitting', isOrderedToSit: 'query.is_sitting', isTame: 'query.is_tamed', isSprinting: 'variable.is_running', isAggressive: 'query.has_target', isCrouching: 'query.is_sneaking', isShiftKeyDown: 'query.is_sneaking', isSaddled: 'query.is_saddled', isLeashed: 'query.is_leashed',
    isInvisible: 0, isNoAi: 0, isSilent: 0, isSpectator: 0, isUsingItem: 'query.is_using_item', isFallFlying: 'query.is_gliding', isSwimming: 'query.is_in_water', isVisuallySwimming: 'query.is_in_water', onClimbable: 'query.is_wall_climbing', horizontalCollision: 0, isGlowing: 0, isInvisibleTo: 0, isMoving: 'variable.is_moving', swinging: 'variable.act_attack',
    getHealth: 'query.health', getMaxHealth: 'query.max_health', hurtTime: 'query.hurt_time', deathTime: 'query.death_ticks', getXRot: 'query.target_x_rotation', xRot: 'query.target_x_rotation', xRotO: 'query.target_x_rotation', getViewXRot: 'query.target_x_rotation',
    yBodyRot: 'query.body_y_rotation', yBodyRotO: 'query.body_y_rotation', getYRot: 'query.body_y_rotation', yRot: 'query.body_y_rotation', yRotO: 'query.body_y_rotation', swimAmount: 'query.swim_amount', getSwimAmount: 'query.swim_amount', getId: 0, tickCount: 'variable.age', getBbHeight: 1, getBbWidth: 1, getEyeHeight: 1, getScale: 1
};

const EMPTY = new Set();
/** States are looked at in this order: a sleeping mob that is in water sleeps. */
const MODE_ORDER = ['death', 'sleep', 'sit', 'rest', 'curl', 'dance', 'swim', 'land', 'climb', 'fly', 'jump', 'stand', 'eat', 'dig', 'groom', 'call', 'fidget', 'beg', 'angry', 'run', 'walk'];

/** A bone being built: a Java model part, or a transform the renderer applied. */
class RigBone {
    constructor(name, parent, values, visible) { Object.assign(this, { name, parent, values, visible, cubes: [], children: [], scaleChildren: true, part: null }); if (parent) parent.children.push(this); }
}

class JavaConverter {
    /**
     * @param mod     a booted JavaMod
     * @param assets  { files: Set of paths in the jar, textures: [png paths], json(path) -> object|null }
     */
    constructor(mod, assets) {
        this.mod = mod;
        this.S = mod.S;
        this.assets = assets;
        this.vm = mod.vm;
        this.mc = mod.mc;
    }

    /** The rig of one mob, or null when its code draws nothing usable. info is JavaMod.readEntity()'s result. */
    rig(info) {
        const release = this.S.budget(600000);
        try {
            if (!info.look) return null;
            return info.look.geo ? this.geckoRig(info) : new EntityRig(this, info).build();
        } catch (e) {
            this.mod.notes.push(info.id + ': ' + e.message);
            if (JC.JavaVM && JC.JavaVM.debug) console.error(info.id, e);
            return null;
        } finally { release(); }
    }

    /** Model or animation files an id may stand for, in the folders GeckoLib and AzureLib use. */
    filePaths(value, kind) {
        if (!(value instanceof JC.JObj) || value.kind !== 'id') return [];
        const { texts } = this.assets, ns = typeof value.ns === 'string' && value.ns ? value.ns : null;
        const ends = kind === 'model' ? ['', '.geo.json', '.json'] : ['', '.animation.json', '.animations.json', '.json'];
        const dirs = kind === 'model' ? ['', 'geckolib/models/', 'geo/', 'azurelib/models/', 'models/'] : ['', 'geckolib/animations/', 'animations/', 'azurelib/animations/'];
        if (typeof value.path === 'string') {
            for (const dir of dirs) for (const end of ends) {
                const tail = '/' + dir + value.path + end;
                if (ns && texts.has('assets/' + ns + tail)) return ['assets/' + ns + tail];
                if (!ns) for (const p of texts.keys()) if (p.startsWith('assets/') && p.endsWith(tail)) return [p];
            }
            return [];
        }
        // part of the name is decided at run time: every file that fits
        const text = value.path && value.path.parts ? value.path.parts.map(p => (typeof p === 'string' ? p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '[a-z0-9_]+')).join('') : null;
        if (!text || !/[a-z]{3}/.test(text.replace(/\[a-z0-9_\]\+/g, ''))) return [];
        const re = new RegExp('^assets/' + (ns || '[^/]+') + '/(?:' + dirs.join('|') + ')' + text + '(?:' + ends.map(e => e.replace(/\./g, '\\.')).join('|') + ')$');
        return [...texts.keys()].filter(p => re.test(p)).slice(0, 8);
    }

    /** GeckoLib / AzureLib: model and clips come from files, what plays when comes from the code. */
    geckoRig(info) {
        const { S, assets } = this, geo = info.look.geo, { FileRig } = JC;
        if (!assets.texts) return null;
        const er = new EntityRig(this, info), { bridge } = er;
        const read = path => { try { return FileRig.geometries(assets.texts.get(path)); } catch (e) { return []; } };
        const named = kind => {
            const files = [...assets.texts.keys()].filter(p => (kind === 'model' ? /\/(geo|models|geckolib\/models)\// : /animations?\//).test(p)), own = p => snake(p.split('/').pop().replace(/\.(geo|animations?|model)?\.?json$/, ''));
            const exact = files.filter(p => own(p) === info.id);
            // sporeling_red_overworld.geo.json in a folder called sporeling
            return exact.length || kind !== 'model' ? exact : files.filter(p => p.split('/').slice(3, -1).includes(info.id) && own(p).startsWith(info.id + '_')).sort();
        };
        const standard = kind => (geo.defaulted && geo.defaulted.id ? (([ns, path]) => { const id = new JC.JObj(0, '', 'id'); id.ns = ns; id.path = (geo.defaulted.sub ? geo.defaulted.sub + '/' : '') + path; return this.filePaths(id, kind); })(String(geo.defaulted.id).split(':')) : []);
        // model files
        let pairs = null;
        for (const c of [...geo.model, ...geo.texture]) for (const v of S.vars(c.when)) bridge.choice.add(v.name);
        const files = [];
        for (const c of geo.model) { const p = this.filePaths(c.value, 'model')[0]; if (p) files.push({ when: bridge.value(c.when), path: p }); }
        if (!files.length) { const p = standard('model')[0] || named('model')[0]; if (p) files.push({ when: S.T, path: p }); }
        if (!geo.model.some(c => this.filePaths(c.value, 'model').length) && !standard('model').length) {
            // one model file per look (sporeling_red_overworld, sporeling_brown_nether): each with the texture of the same name
            const list = named('model').map(p => { const name = '/' + p.split('/').pop().replace(/(\.geo)?\.json$/, '.png'); return { path: p, texture: assets.textures.find(t => t.endsWith(name) && /\/entit(y|ies)\//.test(t)) }; }).filter(q => q.texture).slice(0, 16);
            if (list.length > 1) {
                const look = S.v('e.$look');
                bridge.variants.set(look.name, look);
                pairs = list.map((q, i) => ({ when: S.cmp('==', look, i), path: q.path, value: { asset: q.texture } }));
                files.splice(0, files.length, ...pairs.map(q => ({ when: q.when, path: q.path })));
            } else if (list.length) { pairs = [{ when: S.T, value: { asset: list[0].texture } }]; files.splice(0, files.length, { when: S.T, path: list[0].path }); }
        }
        const models = [];
        for (const f of files) {
            const same = models.find(m => m.path === f.path);
            if (same) { same.when = S.or(same.when, f.when); continue; }
            const g = read(f.path)[0];
            if (!g || f.when === S.F) continue;
            let key = models.length ? snake(f.path.split('/').pop().replace(/\.geo\.json$|\.json$/, '')) : 'default';
            for (let i = 2, k = key; models.some(m => m.key === key); i++) key = k + '_' + i;
            models.push({ key, path: f.path, when: f.when, geometry: Object.assign(g, g.visible_bounds_width ? {} : boundsOf(g.bones)), model: null, draws: [], bones: [], roots: [], roles: new Map() });
        }
        if (!models.length) return null;
        er.modelList.push(...models);
        // textures and looks
        let textures = geo.texture.map(c => ({ when: bridge.value(c.when), value: c.value })).filter(c => c.when !== S.F && this.texturePaths(c.value, Object.assign(() => 0, { has: () => true })).length);
        if (!textures.length && geo.defaulted && geo.defaulted.id) { const [ns, path] = String(geo.defaulted.id).split(':'), file = 'assets/' + ns + '/textures/' + (geo.defaulted.sub ? geo.defaulted.sub + '/' : '') + path + '.png'; if (assets.files.has(file)) textures = [{ when: S.T, value: { asset: file } }]; }
        if (pairs) textures = pairs.map(q => ({ when: q.when, value: q.value }));
        er.draws = [];
        er.scale = 1;
        er.findVariants(textures, models, []);
        er.basePass(models);
        const base = er.passes[0];
        const glowOf = p => p && ['_glowmask', '_glow', '_eyes', '_emissive', '_e'].map(x => p.replace(/\.png$/, x + '.png')).find(q => assets.files.has(q));
        const flat = er.situations.map((_, s) => er.variants.map(v => glowOf(v.textures[s]) || null)), some = flat.flat().find(Boolean);
        if (some) { const arrays = { textures: {}, geometries: base.arrays.geometries }; er.passes.push({ id: 'glow', kind: 'glow', geometry: base.geometry, texture: er.select(flat.map(l => l.map(p => p || some)), p => er.texture(p), arrays.textures, 'Array.glow'), arrays, when: null, visibility: [] }); }
        // clips
        const clipFiles = new Set(geo.animation.flatMap(c => this.filePaths(c.value, 'animation')));
        if (!clipFiles.size) for (const p of [...standard('animation'), ...named('animation')].slice(0, 1)) clipFiles.add(p);
        const animations = {}, notes = new Set();
        for (const p of clipFiles) try { Object.assign(animations, FileRig.animations(assets.texts.get(p), notes)); } catch (e) { notes.add('unreadable animation file'); }
        const triggers = new Map(), known = n => animations[n] !== undefined;
        const controllers = [];
        for (const c of geo.controllers) {
            for (const [t, steps] of Object.entries(c.triggers || {})) for (const q of steps || []) triggers.set(q.name, t);
            const states = [];
            for (const p of c.plays) {
                const when = er.special(bridge.value(p.when)), steps = p.steps.filter(q => known(q.name)).map(q => ({ clip: q.name, loop: q.loop === 'hold' ? 'hold_on_last_frame' : q.loop }));
                if (when === S.F || !steps.length) continue;
                states.push({ steps, when: when === S.T ? null : er.text(when) });
            }
            if (states.length) controllers.push({ name: c.name, transition: Math.min(typeof c.transition === 'number' ? c.transition : 5, 20) / 20, states });
        }
        // bones moved by the code itself
        const parts = new Map(), real = new Map(models.flatMap(m => m.geometry.bones.map(b => [b.name.toLowerCase(), b])));
        for (const b of geo.bones) {
            const own = real.get(String(b.name).toLowerCase());
            if (!own) continue;
            for (const [key, raw] of Object.entries(b.values)) {
                const m = /^(rot|pos|sca)([XYZ])$/.exec(key);
                if (!m) continue;
                const at = 'XYZ'.indexOf(m[2]), channel = { rot: 'rotation', pos: 'position', sca: 'scale' }[m[1]];
                let v = er.special(bridge.value(raw));
                if (channel === 'rotation') { v = S.scale(v, at === 2 ? TO_DEG : -TO_DEG); if (!b.relative[key] && own.rotation && own.rotation[at]) v = S.sub(v, own.rotation[at]); }
                if (channel === 'scale' ? v === 1 : v === 0) continue;
                for (const [role, part] of channel === 'scale' ? [['setup', v]] : er.split(v, 0)) {
                    if (!parts.has(role)) parts.set(role, {});
                    const slot = parts.get(role)[own.name] = parts.get(role)[own.name] || {};
                    (slot[channel] = slot[channel] || (channel === 'scale' ? [1, 1, 1] : [0, 0, 0]))[at] = part;
                }
            }
        }
        const names = n => { if (n.name.startsWith('variable.')) bridge.need(n.name.slice(9)); return n.name; };
        if (geo.defaulted && geo.defaulted.head && !geo.bones.length && real.has('head')) parts.set('look', { [real.get('head').name]: { rotation: [S.v('query.target_x_rotation'), S.v('query.target_y_rotation'), 0] } });
        const formulas = {};
        for (const [role, bones] of parts) {
            for (const b of Object.values(bones)) for (const ch in b) b[ch] = b[ch].map(v => (typeof v === 'number' ? round(v, 4) : S.toMolang(v, names)));
            formulas['code_' + role] = { role, models: ['default'], bones, loop: true, when: null, state: null };
        }
        // size: withScale(), plus what the renderer does for babies
        let scale = geo.scale || 1;
        for (const o of geo.ops || []) { const k = bridge.value(Array.isArray(o.v) ? o.v[0] : o.v), when = o.path ? bridge.value(o.path) : S.T; if (k !== 1) scale = S.mul(scale, S.ite(when, k, 1)); }
        const baby = S.v('query.is_baby', { bool: true }), size = v => { const q = er.special(S.substitute(scale, n => (n === baby ? v : undefined))); return typeof q === 'number' ? round(q, 4) : S.toMolang(q, names); };
        const depends = typeof scale === 'object' && S.vars(scale).has(baby);
        const rig = FileRig.build({
            source: 'geckolib', kind: info.kind, geometries: models.map(m => ({ key: m.key, geometry: m.geometry, when: m.when === S.T ? null : er.text(m.when) })), animations, controllers, formulas,
            textures: er.textures, roleOf: id => clipRole(id), scale: { adult: size(0), baby: size(1), depends }, runSpeed: bridge.run, actions: [...bridge.actions.values()], notes: [...notes]
        });
        for (const c of rig.clips) if (triggers.has(c.full)) { const role = clipRole(triggers.get(c.full)); if (c.role === 'other' || role === 'attack') c.role = role; }
        rig.passes = er.passes;
        rig.variants = er.variants.map(v => ({ name: v.name, texture: v.textures[0] }));
        rig.guessedTextures = !!er.guessed;
        rig.variables = er.orderVariables();
        rig.shadow = round(info.look.shadow || 0.5, 3);
        return rig;
    }

    /** Asset paths a texture may stand for: [{ path, key }]; key is the text that unknown parts of the name stood for. */
    texturePaths(value, env) {
        const S = this.S;
        if (!(value instanceof JC.JObj) || value.kind !== 'id') return [];
        const piece = p => {
            if (typeof p === 'string') return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            if (typeof p === 'number') return String(p);
            if (S.isNode(p)) { const v = S.evaluate(p, env); return [...S.vars(p)].every(n => env.has && env.has(n)) ? String(v) : '([a-z0-9_]+)'; }
            if (p instanceof JC.JObj && p.kind === 'str') return p.parts.map(piece).join('');
            return '([a-z0-9_]+)';
        };
        const ns = typeof value.ns === 'string' && value.ns ? piece(value.ns) : '[^/]+';
        const text = piece(value.path);
        if (typeof value.path === 'string') { const path = 'assets/' + (value.ns || 'minecraft') + '/' + value.path; return this.assets.files.has(path) ? [{ path, key: '' }] : []; }
        if (!/[a-z]{3}/.test(text.replace(/\(\[a-z0-9_\]\+\)/g, '').replace(/textures|entity|png/g, ''))) return [];
        const re = new RegExp('^assets/' + ns + '/' + text + '$');
        const out = [];
        for (const path of this.assets.textures) { const m = re.exec(path); if (m) out.push({ path, key: m.slice(1).join('/') }); if (out.length > 64) break; }
        return out;
    }
}

/** Everything needed to turn one mob into a rig. */
class EntityRig {
    constructor(conv, info) {
        Object.assign(this, { conv, info, S: conv.S, mod: conv.mod, mc: conv.mc, look: info.look, notes: [], textures: {}, geometries: {}, passes: [], animations: {}, actions: [] });
        this.bridge = new StateBridge(conv.mod, info);
        this.modelOf = new Map();
    }

    build() {
        const { S, look, bridge } = this;
        const living = d => d.ops.some(o => o.t === 'living');
        const all = look.draws.filter(d => d.path !== S.F);
        let base = all.filter(d => !d.layer && (!d.rt || d.rt.kind === 'base'));
        if (!base.length) base = all.filter(d => !d.layer);
        if (!base.length) return null;
        this.living = base.some(living);
        // drawn with half-transparent pixels: whether there are any is for the pictures to tell (js/bedrock-generator.js)
        this.blend = base.some(d => d.rt && /translucent|ghost/i.test(d.rt.type || ''));
        bridge.babySteps = this.living && this.info.chain && !!this.mod.find(this.info.cls, 'getBreedOffspring');
        const layers = all.filter(d => !base.includes(d));
        // names that decide how the mob looks
        const texture = base[0].rt && base[0].rt.texture ? null : look.texture;
        const list = texture ? this.mod.choices(texture) : this.textureOfDraws(base);
        for (const c of list) for (const v of S.vars(c.when)) bridge.choice.add(v.name);
        for (const d of base) for (const v of S.vars(d.path)) bridge.choice.add(v.name);

        this.draws = base.slice(0, 160).map(d => this.prepare(d)).filter(d => d.path !== S.F);
        if (!this.draws.length) return null;
        const models = this.groupModels(this.draws);
        const textures = list.map(c => ({ when: bridge.value(c.when), value: c.value })).filter(c => c.when !== S.F);
        // what else a VARIANT or GENDER changes: horns that are hidden, another size
        const traits = new Set();
        for (const d of this.draws) {
            if (typeof d.scale === 'object') traits.add(d.scale);
            for (const v of d.values.values()) for (let i = 0; i < 10; i++) if (typeof v[i] === 'object') { const x = bridge.value(v[i]); if (i === 9 && typeof x === 'object') traits.add(x); }
        }
        this.findVariants(textures, models, [...traits].filter(x => [...S.vars(x)].some(v => bridge.variants.has(v.name))).slice(0, 40));

        // geometry and motion
        this.scale = this.entityScale(this.draws);
        for (const m of models) this.buildModel(m);
        const usable = models.filter(m => m.geometry && m.geometry.bones.some(b => b.cubes));
        if (!usable.length) return null;
        this.basePass(usable, textures);
        this.layerPasses(layers, usable);
        this.addClips(usable);
        return this.finish(usable);
    }

    /** Every texture named by the draws themselves, for renderers that don't use getTextureLocation(). */
    textureOfDraws(draws) {
        const out = [];
        for (const d of draws) if (d.rt && d.rt.texture) for (const c of this.mod.choices(d.rt.texture, d.path)) out.push(c);
        return out;
    }

    // ------------------------------------------------------------------ transforms the renderer applied
    /** Sorts a draw's pose-stack steps into "around the feet" and "inside the model", in model pixels (y down). */
    prepare(d) {
        const { S, bridge } = this, val = x => bridge.value(x);
        const path = val(d.path);
        const at = d.ops.findIndex(o => o.t === 'living'), model = d.ops.findIndex(o => o.t === 'model');
        const out = { draw: d, model: d.model, part: d.part, path, scale: 1, feet: [], inner: [], values: d.values };
        const step = (o, unit) => {
            const when = o.path && o.path !== S.T ? S.assume(val(o.path), path) : S.T;
            if (when === S.F) return null;
            if (o.t === 'part') return { t: 'part', part: o.part, when, op: o };
            if (o.t === 'rotate') return { t: 'rotate', v: [o.v[0].map(q => (typeof q === 'number' ? q : S.evaluate(q, () => 0))), val(o.v[1])], when, op: o };
            const v = o.v.slice(0, 3).map(q => val(q));
            while (v.length < 3) v.push(o.t === 'scale' ? v[0] === undefined ? 1 : v[0] : 0);
            return { t: o.t, v: o.t === 'translate' ? v.map(q => S.scale(q, unit)) : v, when, op: o };
        };
        if (at < 0) {
            // not a LivingEntityRenderer: only where the model ends up matters, measured against a living mob facing the same way
            out.inner = this.still(d.ops);
            return out;
        }
        for (const o of d.ops.slice(0, at)) {
            const s = step(o, 16);
            if (!s) continue;
            if (s.t === 'scale' && s.v[0] === s.v[1] && s.v[1] === s.v[2]) out.scale = S.mul(out.scale, S.ite(s.when, s.v[0], 1));
            else if (s.t === 'translate' && s.v[1] !== 0) out.feet.push({ t: 'translate', v: [0, S.neg(s.v[1]), 0], when: s.when, op: o });
        }
        const inFeet = d.ops.slice(at + 1, model < 0 ? undefined : model);
        for (const o of inFeet) {
            const s = step(o, 16);
            if (!s) continue;
            if (s.t === 'scale' && s.v[0] === s.v[1] && s.v[1] === s.v[2] && !out.feet.some(q => q.t === 'rotate')) {
                const k = S.ite(s.when, s.v[0], 1);
                out.scale = S.mul(out.scale, k);
                // moves made before this scale have to be measured in the scaled mob
                for (const q of out.feet) if (q.t === 'translate') q.v = q.v.map(x => S.div(x, k));
            } else out.feet.push(s);
        }
        if (model >= 0) for (const o of d.ops.slice(model + 1)) { const s = step(o, 16); if (s) out.inner.push(s); }
        return out;
    }

    /** Fixed placement of a model drawn without the living-mob transform, as rotate/translate steps. */
    still(ops) {
        const { S } = this;
        const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        const mul = (a, b) => { const o = new Array(16).fill(0); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[r * 4 + c] += a[r * 4 + k] * b[k * 4 + c]; return o; };
        const T = (x, y, z) => { const m = I(); m[3] = x; m[7] = y; m[11] = z; return m; };
        const SC = (x, y, z) => { const m = I(); m[0] = x; m[5] = y; m[10] = z; return m; };
        const R = ([x, y, z], a) => {
            const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
            const c = Math.cos(a), s = Math.sin(a), t = 1 - c, m = I();
            m[0] = t * x * x + c; m[1] = t * x * y - s * z; m[2] = t * x * z + s * y; m[4] = t * x * y + s * z; m[5] = t * y * y + c; m[6] = t * y * z - s * x; m[8] = t * x * z - s * y; m[9] = t * y * z + s * x; m[10] = t * z * z + c;
            return m;
        };
        const zero = x => (typeof x === 'number' ? x : S.evaluate(x, n => (/scale|size/i.test(n.name) ? 1 : 0)));
        let m = I();
        for (const o of ops) {
            if (o.path && o.path !== S.T && !S.evaluate(o.path, () => 0)) continue;
            if (o.t === 'translate') m = mul(m, T(...o.v.slice(0, 3).map(zero)));
            else if (o.t === 'scale') { const v = o.v.map(zero); m = mul(m, SC(v[0], v[1] === undefined ? v[0] : v[1], v[2] === undefined ? v[0] : v[2])); }
            else if (o.t === 'rotate') m = mul(m, R(o.v[0].map(zero), zero(o.v[1])));
        }
        // inverse of RotY(180) * scale(-1,-1,1) * translate(0,-1.501,0)
        const back = mul(mul(T(0, 1.501, 0), SC(-1, -1, 1)), R([0, 1, 0], -Math.PI));
        m = mul(back, m);
        const k = Math.cbrt(Math.abs(m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]))) || 1;
        const r = i => m[i] / k;
        const y = Math.asin(Math.max(-1, Math.min(1, -r(8)))), x = Math.atan2(r(9), r(10)), z = Math.atan2(r(4), r(0));
        const near = a => (Math.abs(a) < 1e-4 ? 0 : a);
        const out = [];
        const move = [m[3] * 16, m[7] * 16, m[11] * 16].map(v => (Math.abs(v) < 0.02 ? 0 : v));
        if (move.some(Boolean)) out.push({ t: 'translate', v: move, when: S.T });
        for (const [axis, a] of [[[0, 0, 1], near(z)], [[0, 1, 0], near(y)], [[1, 0, 0], near(x)]]) if (a) out.push({ t: 'rotate', v: [axis, a], when: S.T });
        if (Math.abs(k - 1) > 1e-3) out.push({ t: 'scale', v: [k, k, k], when: S.T });
        return out;
    }

    /** One size for the whole mob. Draws that differ from it keep the difference in a helper bone. */
    entityScale(draws) {
        const { S } = this;
        let k = draws[0].scale;
        for (const d of draws.slice(1)) if (d.scale !== k && S.and(d.path, S.not(draws[0].path)) !== S.F) k = S.ite(S.and(d.path, S.not(draws[0].path)), d.scale, k);
        for (const d of draws) {
            const own = S.restrict(k, d.path);
            if (own !== S.restrict(d.scale, d.path)) { const q = S.div(d.scale, own); d.feet.unshift({ t: 'scale', v: [q, q, q], when: S.T }); }
        }
        return k;
    }

    // ------------------------------------------------------------------ models and looks
    groupModels(draws) {
        const { S } = this, groups = new Map();
        for (const d of draws) {
            const id = d.model || d.part;
            let g = groups.get(id);
            if (!g) groups.set(id, g = { model: d.model, draws: [], when: S.F });
            g.draws.push(d);
            g.when = S.or(g.when, d.path);
        }
        const list = [...groups.values()];
        // the grown-up, everyday model first
        const usual = g => this.usual(g.when);
        list.sort((a, b) => usual(b) - usual(a));
        const used = new Set();
        list.forEach((g, i) => {
            let key = 'default';
            if (i) {
                const cls = g.model ? snake(g.model.cls.split('/').pop().split('$').pop()).replace(/^model_|_model$/g, '') : '';
                key = S.and(g.when, S.not(S.atom(S.v('query.is_baby', { bool: true })))) === S.F ? 'baby' : cls || 'model_' + (i + 1);
            }
            for (let n = 2, k = key; used.has(key); n++) key = k + '_' + n;
            used.add(key);
            g.key = key;
        });
        return list;
    }

    /** Does a condition hold for a grown-up mob standing on the ground? */
    usual(c) { return this.S.evaluate(c, v => (/^query\.(is_on_ground|is_alive)$/.test(v.name) || v.name === 'query.variant' ? (v.name === 'query.variant' ? 0 : 1) : 0)); }

    /** Tries every combination of VARIANT, GENDER, ... and keeps the ones that look different. */
    findVariants(textures, models, traits = []) {
        const { S, bridge, conv } = this;
        const vars = [...bridge.variants.values()];
        const conds = [...textures.map(t => t.when), ...models.map(m => m.when)];
        const live = new Map();       // atoms that depend on the mob's current state
        const consts = new Map(vars.map(v => [v, new Set([0])]));
        const scan = c => {
            const seen = new Set(), stack = [c];
            while (stack.length) {
                const n = stack.pop();
                if (n === S.T || n === S.F || seen.has(n.id)) continue;
                seen.add(n.id);
                stack.push(n.hi, n.lo);
                const atom = S.atoms[n.v], used = S.vars(atom), mine = vars.filter(v => used.has(v));
                if (!mine.length) live.set(n.v, atom);
                const numbers = [];
                if (atom.k === 'cmp') for (const q of [atom.a, atom.b]) { if (typeof q === 'number') numbers.push(q); else if (q.k === 'sum') numbers.push(q.c); }
                for (const v of mine) if (!(v.meta && v.meta.bool)) for (const k of numbers) if (Number.isInteger(k) && Math.abs(k) < 64) for (const j of [k - 1, k, k + 1]) if (j >= 0) consts.get(v).add(j);
            }
        };
        conds.forEach(scan);
        for (const x of traits) for (const v of S.vars(x)) if (bridge.variants.has(v.name)) traitConsts(x, S, vars, consts);
        const pathVars = new Set();
        for (const t of textures) if (t.value instanceof JC.JObj && t.value.path instanceof JC.JObj && t.value.path.parts) for (const p of t.value.path.parts) if (S.isNode(p)) for (const v of S.vars(p)) { pathVars.add(v); if (!vars.includes(v)) { vars.push(v); consts.set(v, new Set([0])); } }
        for (const v of pathVars) if (!(v.meta && v.meta.bool)) for (let i = 0; i < 24; i++) consts.get(v).add(i);
        for (const v of vars) if (v.meta && v.meta.bool) consts.set(v, new Set([0, 1]));
        const order = [...live].sort((a, b) => (/is_baby/.test(S.toMolang(b[1], n => n.name)) ? 1 : 0) - (/is_baby/.test(S.toMolang(a[1], n => n.name)) ? 1 : 0));
        this.liveAtoms = order.slice(0, 5).map(([i]) => i);
        const situations = [];
        for (let bits = 0; bits < 1 << this.liveAtoms.length; bits++) situations.push(new Map(this.liveAtoms.map((a, i) => [a, bits >> i & 1])));
        this.situations = situations;

        const combos = [];
        const walk = (i, env) => {
            if (combos.length >= 3000) return;
            if (i === vars.length) { combos.push(new Map(env)); return; }
            for (const k of [...consts.get(vars[i])].sort((a, b) => a - b)) { env.set(vars[i], k); walk(i + 1, env); }
            env.delete(vars[i]);
        };
        walk(0, new Map());
        const decide = (c, env, sit) => {
            while (c !== S.T && c !== S.F) {
                const a = sit.has(c.v) ? sit.get(c.v) : live.has(c.v) ? 0 : S.evaluate(S.atoms[c.v], v => env.get(v) || 0);
                c = a ? c.hi : c.lo;
            }
            return c === S.T;
        };
        const pathsOf = new Map();
        const paths = (t, env) => {
            if (t.value && t.value.asset) return [{ path: t.value.asset, key: '' }];
            const fixed = typeof (t.value && t.value.path) === 'string';
            if (fixed && pathsOf.has(t)) return pathsOf.get(t);
            const e = Object.assign(v => env.get(v) || 0, { has: v => env.has(v) });
            const r = conv.texturePaths(t.value, e);
            if (fixed) pathsOf.set(t, r);
            return r;
        };
        const looks = new Map(), traitMemo = new Map();
        const traitsOf = env => {
            if (!traits.length) return '';
            const used = vars.filter(v => traits.some(x => S.vars(x).has(v))), key = used.map(v => env.get(v)).join();
            if (!traitMemo.has(key)) {
                const memo = new Map();
                traitMemo.set(key, traits.map(x => { const q = S.substitute(x, n => (bridge.variants.has(n.name) ? env.get(n) || 0 : undefined), memo); return typeof q === 'number' ? round(q, 3) : 'n' + q.id; }).join());
            }
            return traitMemo.get(key);
        };
        for (const env of combos) {
            const tex = situations.map(sit => { const t = textures.find(q => decide(q.when, env, sit)); return t ? paths(t, env) : []; });
            const mod = situations.map(sit => { const i = models.findIndex(m => decide(m.when, env, sit)); return i; });
            if (textures.length && !tex.some(t => t.length)) continue;
            const keys = [...new Set(tex.flatMap(t => t.map(q => q.key)))].filter(Boolean);
            for (const key of keys.length ? keys : ['']) {
                const pick = tex.map(t => { const q = t.find(p => p.key === key) || t.find(p => !p.key) || t[0]; return q ? q.path : null; });
                const sig = pick.join('|') + '#' + mod.join(',') + '#' + traitsOf(env);
                if (!looks.has(sig)) looks.set(sig, { env, textures: pick, models: mod });
            }
            if (looks.size >= 64) break;
        }
        this.variants = [...looks.values()];
        if (!this.variants.length) this.variants = [{ env: new Map(vars.map(v => [v, 0])), textures: situations.map(() => null), models: situations.map(sit => models.findIndex(m => decide(m.when, new Map(), sit))) }];
        if (!this.guessed && this.variants.every(v => v.textures.every(t => !t))) {
            // the code doesn't say which file is used (it asks a server, a config, ...): look for files named after the mob
            this.guessed = true;
            const guess = this.guessTextures();
            if (guess.length) { this.findVariants(guess, models, traits); return; }
            this.guessed = false;
        }
        for (const v of this.variants) v.textures = v.textures.map((t, i) => t || v.textures[0] || v.textures.find(Boolean) || null);
        this.nameVariants();
    }

    /** Texture files that belong to the mob by name, as choices on a made-up "look" number and the mob's state. */
    guessTextures() {
        const { S, info, bridge } = this;
        const written = this.conv.assets.looks && this.conv.assets.looks.get(info.id);
        if (written && written.length) {
            const look = S.v('e.$look'), out = [];
            bridge.variants.set(look.name, look);
            written.slice(0, 32).forEach((w, i) => {
                const mine = written.length === 1 ? S.T : S.cmp('==', look, i);
                if (w.baby) out.push({ when: S.and(mine, S.atom(S.v('query.is_baby', { bool: true }))), value: { asset: w.baby } });
                out.push({ when: mine, value: { asset: w.texture } });
            });
            return out;
        }
        // MCreator: setTexture("prairie_rattlesnake") somewhere in the code
        const named = this.mod.textureNames(info.cls).map(n => this.conv.assets.textures.find(p => p.startsWith('assets/' + info.ns + '/textures/entit') && p.endsWith('/' + n + '.png'))).filter(Boolean);
        if (named.length) {
            const look = S.v('e.$look');
            bridge.variants.set(look.name, look);
            return named.slice(0, 32).map((p, i) => ({ when: named.length === 1 ? S.T : S.cmp('==', look, i), value: { asset: p } }));
        }
        // files of another mob stay with it: whale_shark.png is no whale, whale/blue.png no whale shark
        const words = p => p.split('/').slice(3).map(w => w.replace(/\.png$/, '')), ids = [...(this.conv.assets.ids || [])].filter(n => n !== info.id), called = (w, n) => w === n || w.startsWith(n + '_');
        const longer = ids.filter(n => n.includes(info.id)), free = this.conv.assets.textures.filter(p => !longer.some(n => words(p).some(w => w.startsWith(n))));
        const names = [info.id, ...(info.cls ? [camelWords(info.cls.split(/[/$]/).pop()).filter(w => w !== 'entity').join('_')] : [])];
        const mine = texturesNamed(free.filter(p => words(p).some(w => called(w, info.id)) || !ids.some(n => words(p).some(w => called(w, n)))), info.ns, names), files = mine.plain.length ? mine : texturesNamed(free, info.ns, names);
        // nothing is called like the mob: like its family (umvuthana_crane -> umvuthana) or its model file
        const family = info.id.split('_').map((w, i, all) => all.slice(0, all.length - i).join('_')).slice(1).concat(this.modelList.map(m => m.path ? snake(m.path.split('/').pop().replace(/\.geo\.json$|\.json$/, '')) : ''));
        for (const name of family) if (!files.plain.length && name.length > 3) files.plain.push(...texturesNamed(this.conv.assets.textures, info.ns, [name]).plain.slice(0, 1));
        if (!files.plain.length) return [];
        const look = S.v('e.$look');
        bridge.variants.set(look.name, look);
        const out = [];
        files.plain.slice(0, 32).forEach((f, i) => {
            const mine = files.plain.length === 1 ? S.T : S.cmp('==', look, i);
            for (const [query, list] of Object.entries(files.states)) { const own = list.find(q => q.rest === f.rest) || list[0]; if (own) out.push({ when: S.and(mine, S.atom(S.v(query, { bool: true }))), value: { asset: own.path } }); }
            out.push({ when: mine, value: { asset: f.path } });
        });
        return out;
    }

    nameVariants() {
        const files = this.variants.map(v => (v.textures[0] || '').split('/').pop().replace(/\.png$/, ''));
        const parts = files.map(f => f.split('_'));
        const common = new Set(parts[0].filter(w => parts.every(p => p.includes(w))));
        this.variants.forEach((v, i) => {
            const own = parts[i].filter(w => !common.has(w)).join(' ');
            v.name = own ? own[0].toUpperCase() + own.slice(1) : this.variants.length > 1 ? 'Look ' + (i + 1) : 'Default';
        });
        const seen = new Map();
        for (const v of this.variants) { const n = (seen.get(v.name) || 0) + 1; seen.set(v.name, n); if (n > 1) v.name += ' ' + n; }
    }

    /** Replaces VARIANT, GENDER, ... by a choice on query.variant. */
    special(x) {
        const { S, bridge } = this;
        if (!bridge.variants.size || (typeof x !== 'object')) return x;
        const used = [...S.vars(x)].filter(v => bridge.variants.has(v.name));
        if (!used.length) return x;
        this.specialMemo = this.specialMemo || this.variants.map(() => new Map());
        const all = this.variants.map((v, i) => S.substitute(x, n => (bridge.variants.has(n.name) ? v.env.get(n) || 0 : undefined), this.specialMemo[i]));
        let out = all[0];
        const groups = new Map();
        all.forEach((a, i) => { if (a !== all[0]) { if (!groups.has(a)) groups.set(a, []); groups.get(a).push(i); } });
        for (const [a, list] of groups) {
            const when = list.reduce((c, i) => S.or(c, S.cmp('==', S.v('query.variant'), i)), S.F);
            out = x.k === undefined ? S.bite(when, a, out) : S.ite(when, a, out);
        }
        return out;
    }

    // ------------------------------------------------------------------ bones
    buildModel(group) {
        const { S } = this;
        const names = this.partNames(group.model);
        const used = new Set();
        const unique = n => { let name = String(n || 'part').replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+/, '') || 'part'; if (/^\d/.test(name)) name = 'part' + name; for (let i = 2, base = name; used.has(name.toLowerCase()); i++) name = base + '_' + i; used.add(name.toLowerCase()); return name; };
        const roots = [], helpers = new Map();
        const byPart = new Map();
        for (const d of group.draws) { if (!byPart.has(d.part)) byPart.set(d.part, []); byPart.get(d.part).push(d); }
        let instances = 0;
        const place = draws => {
            const union = draws.reduce((c, d) => S.or(c, d.path), S.F);
            const steps = this.mergeSteps(draws);
            let parent = null, key = '';
            for (const v of this.virtualParts(steps, union)) {
                key += '/' + v.key;
                let bone = helpers.get(key);
                if (!bone) { bone = new RigBone(unique(v.feet ? 'root' : 'body_root'), parent, v.values, S.T); bone.helper = true; bone.feet = v.feet; helpers.set(key, bone); if (!parent) roots.push(bone); }
                parent = bone;
            }
            const inFeet = parent && parent.feet;
            const add = (part, up, first) => {
                const channel = i => {
                    let v = null;
                    for (let k = draws.length - 1; k >= 0; k--) {
                        const own = draws[k].values.get(part);
                        const q = this.bridge.value(own ? own[i] : part.f[['x', 'y', 'z', 'xRot', 'yRot', 'zRot', 'xScale', 'yScale', 'zScale', 'visible'][i]]);
                        v = v === null ? q : S.ite(draws[k].path, q, v);
                    }
                    return this.special(S.restrict(v, group.when));
                };
                const values = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(channel);
                const seen = S.and(S.truth(channel(9)), first ? S.assume(this.special(union), group.when) : S.T);
                if (seen === S.F) return;
                if (first && inFeet) values[1] = S.add(values[1], -24);
                const bone = new RigBone(unique(names.get(part) || part.name), up, values, seen);
                bone.part = part;
                bone.cubes = part.cubes || [];
                if (/Advanced(Model|Entity)?(Box|Renderer|RendererModel)/.test(part.cls || '')) bone.scaleChildren = !!part.scaleChildren;
                if (part.f.skipDraw === 1 || part.f.isHidden === 1) bone.cubes = [];
                if (!up) roots.push(bone);
                for (const c of part.children) add(c, bone, false);
            };
            add(draws[0].part, parent, true);
        };
        for (const draws of byPart.values()) {
            // the same part under conditions that exclude each other is one bone; drawn twice at once it is two
            const sets = [];
            for (const d of draws) {
                const s = sets.find(q => q.every(o => S.and(o.path, d.path) === S.F));
                if (s) s.push(d); else sets.push([d]);
            }
            for (const s of sets) if (instances++ < 60) place(s);
        }
        group.roots = roots;
        group.names = names;
        this.geometry(group);
        this.motion(group);
    }

    /** Names for parts: what layer definitions call them, else the model's field names. */
    partNames(model) {
        const out = new Map();
        if (!model) return out;
        const { mc, mod } = this;
        const later = [];
        for (const field of Object.keys(model.f)) {
            const v = model.f[field], name = mod.names.field(field);
            if (v instanceof JC.JObj && v.items) { later.push([name, v.items]); continue; }
            for (const p of mc.options(v)) if (p.kind === 'part' && !out.has(p)) out.set(p, name);
        }
        for (const [name, items] of later) items.forEach((q, i) => { for (const p of mc.options(q)) if (p.kind === 'part' && !out.has(p)) out.set(p, name.replace(/s$/, '') + (i + 1)); });
        // names from a layer definition win: keyframe animations use them
        for (const p of mc.allParts(model)) if (p.name && p.def && !/^\d+$/.test(p.name) && !/^(func_|field_|f_\d)/.test(p.name)) out.set(p, p.name);
        for (const [p, n] of out) if (/^(field_\d|f_\d)/.test(n)) out.set(p, 'part');
        return out;
    }

    /** Transform steps of draws that never happen together, joined into one list. */
    mergeSteps(draws) {
        const { S } = this;
        const lists = draws.map(d => [...d.feet.map(s => Object.assign({ feet: true }, s)), ...d.inner.map(s => Object.assign({ feet: false }, s))]);
        if (lists.length === 1) return lists[0];
        const out = [];
        let i = 0;
        while (lists.every(l => l[i] && l[i].op && l[i].op === lists[0][i].op)) {
            const when = draws.reduce((c, d, k) => S.or(c, S.and(d.path, lists[k][i].when)), S.F);
            out.push(Object.assign({}, lists[0][i], { when }));
            i++;
        }
        lists.forEach((l, k) => l.slice(i).forEach(s => out.push(Object.assign({}, s, { when: S.and(draws[k].path, s.when) }))));
        return out.sort((a, b) => (b.feet ? 1 : 0) - (a.feet ? 1 : 0));
    }

    /** Folds steps into as few part-like transforms (move, turn z, y, x, scale) as possible. */
    virtualParts(steps, union) {
        const { S } = this, out = [];
        let cur = null, stage = 0;
        const fresh = feet => { cur = { feet, values: [0, 0, 0, 0, 0, 0, 1, 1, 1], key: feet ? 'f' : 'm' }; stage = 0; out.push(cur); };
        for (const s of steps) {
            const when = this.special(S.assume(s.when, union));
            if (when === S.F) continue;
            const on = (x, off) => S.restrict(this.special(S.ite(when, x, off)), union);
            if (!cur || cur.feet !== s.feet) { const wasFeet = cur && cur.feet; fresh(s.feet); if (wasFeet && !s.feet) cur.values[1] = -24; }
            const id = x => (typeof x === 'number' ? round(x, 4) : 'n' + x.id);
            if (s.t === 'translate') {
                if (stage > 0) fresh(s.feet);
                for (let i = 0; i < 3; i++) cur.values[i] = S.add(cur.values[i], on(s.v[i], 0));
            } else if (s.t === 'rotate') {
                const [axis, angle] = s.v, i = axis.findIndex(a => Math.abs(Math.abs(a) - 1) < 1e-6);
                if (i < 0 || axis.filter(a => Math.abs(a) > 1e-6).length !== 1) continue;
                const order = 3 - i;
                if (stage > order) fresh(s.feet);
                stage = order;
                cur.values[3 + i] = S.add(cur.values[3 + i], on(axis[i] < 0 ? S.neg(angle) : angle, 0));
            } else if (s.t === 'scale') {
                stage = 4;
                for (let i = 0; i < 3; i++) cur.values[6 + i] = S.mul(cur.values[6 + i], on(s.v[i], 1));
            } else if (s.t === 'part' && s.part && s.part.f) {
                if (stage > 0) fresh(s.feet);
                for (let i = 0; i < 9; i++) { const v = this.bridge.value(s.part.f[['x', 'y', 'z', 'xRot', 'yRot', 'zRot', 'xScale', 'yScale', 'zScale'][i]]); cur.values[i] = i < 6 ? S.add(cur.values[i], on(v, 0)) : S.mul(cur.values[i], on(v, 1)); }
                stage = 4;
            }
            cur.key += s.t + (s.part ? [s.part.id] : s.v || []).flat().map(id).join(',') + '@' + when.id;
        }
        return out.filter(v => v.values.some((q, i) => q !== (i < 6 ? 0 : 1)));
    }

    /** What a value is while the mob stands still: the part of a formula that never moves. */
    rest(x) {
        const { S } = this;
        if (typeof x === 'number') return x;
        this.restMemo = this.restMemo || new Map();
        if (this.restMemo.has(x.id)) return this.restMemo.get(x.id);
        let r = 0;
        if (x.k === 'sum') { r = x.c; for (const [n, k] of x.t) r += k * this.rest(n); }
        else if (x.k === 'cond') r = this.rest(this.usual(x.c) ? x.a : x.b);
        else if (![...S.vars(x)].some(v => /^variable\.(age|limb_swing|limb_amount|attack_time)$|^query\.(target_|life_time|position|body_y|vertical_speed|ground_speed)/.test(v.name))) {
            r = S.evaluate(x, v => (/^query\.(is_on_ground|is_alive)$/.test(v.name) ? 1 : /health/.test(v.name) ? 20 : 0));
        }
        if (!Number.isFinite(r) || Math.abs(r) > 1e4) r = 0;
        this.restMemo.set(x.id, r);
        return r;
    }

    /** Bones with absolute pivots. Bedrock measures y up from the feet, Java down from 24 pixels above them. */
    geometry(group) {
        const { S } = this;
        const sizes = new Map();
        const visit = (b, f) => { f(b); b.children.forEach(c => visit(c, f)); };
        group.roots.forEach(r => visit(r, b => { if (b.part && b.cubes.length) { const k = b.part.texW + 'x' + b.part.texH; sizes.set(k, (sizes.get(k) || 0) + b.cubes.length); } }));
        const main = [...sizes].sort((a, b) => b[1] - a[1])[0];
        const [tw, th] = (main ? main[0] : '64x64').split('x').map(Number);
        const keep = b => { b.children = b.children.filter(keep); return b.cubes.length > 0 || b.children.length > 0; };
        group.roots = group.roots.filter(keep);
        // a plain "root" that does nothing would only add noise
        const flat = [];
        for (const r of group.roots) {
            if (r.part && r.part.isRoot && !r.cubes.length && r.values.every((v, i) => v === (i < 6 ? 0 : 1)) && r.visible === S.T) { r.children.forEach(c => { c.parent = null; flat.push(c); }); } else flat.push(r);
        }
        group.roots = flat;
        group.bones = [];
        const bones = [];
        const add = (b, at) => {
            b.rest = b.values.map((v, i) => round(i < 6 ? this.rest(v) : 1, 6));
            b.abs = [at[0] + b.rest[0], at[1] + b.rest[1], at[2] + b.rest[2]];
            const bone = { name: b.name, pivot: [round(b.abs[0], 4), round(24 - b.abs[1], 4), round(b.abs[2], 4)] };
            if (b.parent) bone.parent = b.parent.name;
            const rot = b.rest.slice(3, 6).map(a => round(a * TO_DEG, 4));
            if (rot.some(Boolean)) bone.rotation = rot;
            const cubes = b.cubes.map(c => this.cube(c, b, tw, th)).filter(Boolean);
            bones.push(bone);
            group.bones.push(b);
            b.out = bone;
            const scales = b.values.slice(6).some(v => v !== 1);
            if (cubes.length && scales && !b.scaleChildren && b.children.length) {
                // Citadel: a part's scale is not passed on to its children, so its boxes get a bone of their own
                b.box = b.name + '_box';
                bones.push({ name: b.box, parent: b.name, pivot: bone.pivot.slice(), cubes });
            } else if (cubes.length) bone.cubes = cubes;
            for (const c of b.children) add(c, b.abs);
        };
        for (const r of group.roots) add(r, r.feet ? [0, 24, 0] : [0, 0, 0]);
        group.geometry = Object.assign({ texture_width: tw, texture_height: th }, boundsOf(bones), { bones });
    }

    cube(c, bone, tw, th) {
        const [ax, ay, az] = bone.abs;
        const { x, y, z, w, h, d } = c;
        if (![x, y, z, w, h, d].every(Number.isFinite)) return null;
        const inf = c.inflate || [0, 0, 0];
        const even = Math.abs(inf[0] - inf[1]) < 1e-6 && Math.abs(inf[1] - inf[2]) < 1e-6;
        const out = { origin: [ax + x, 24 - (ay + y + h), az + z].map(n => round(n, 4)), size: [w, h, d].map(n => round(n, 4)) };
        const grow = even ? inf[0] : 0;
        if (!even) { out.origin = [ax + x - inf[0], 24 - (ay + y + h) - inf[1], az + z - inf[2]].map(n => round(n, 4)); out.size = [w + 2 * inf[0], h + 2 * inf[1], d + 2 * inf[2]].map(n => round(n, 4)); }
        const whole = [w, h, d].every(n => Math.abs(n - Math.round(n)) < 1e-4);
        const sx = (c.texScale ? 1 / c.texScale[0] : 1) * (bone.part ? tw / (bone.part.texW || tw) : 1), sy = (c.texScale ? 1 / c.texScale[1] : 1) * (bone.part ? th / (bone.part.texH || th) : 1);
        if (whole && even && !(c.faces && c.faces.length) && sx === 1 && sy === 1 && Number.isInteger(c.u) && Number.isInteger(c.v)) {
            out.uv = [c.u, c.v];
            if (c.mirror) out.mirror = true;
        } else {
            const { u, v } = c;
            const faces = { north: [u + d, v + d, w, h], east: [u, v + d, d, h], south: [u + 2 * d + w, v + d, w, h], west: [u + d + w, v + d, d, h], up: [u + d, v, w, d], down: [u + d + w, v + d, w, -d] };
            if (c.mirror) { [faces.east, faces.west] = [faces.west, faces.east]; for (const k in faces) { const f = faces[k]; faces[k] = [f[0] + f[2], f[1], -f[2], f[3]]; } }
            out.uv = {};
            for (const k in faces) if (!(c.faces && c.faces.length) || c.faces.includes(k)) { const f = faces[k]; if (f[2] && f[3]) out.uv[k] = { uv: [round(f[0] * sx, 4), round(f[1] * sy, 4)], uv_size: [round(f[2] * sx, 4), round(f[3] * sy, 4)] }; }
            if (!Object.keys(out.uv).length) return null;
        }
        if (grow) out.inflate = round(grow, 4);
        return out;
    }

    // ------------------------------------------------------------------ motion
    /** Which part of the animation a product belongs to, by what drives it. */
    roleOf(x) {
        let walk = false, look = false, attack = false, idle = false, state = null, moves = false;
        for (const v of this.S.vars(x)) {
            const n = v.name;
            if (n === 'variable.limb_swing' || n === 'variable.limb_amount') walk = true;
            else if (/^query\.target_[xy]_rotation$/.test(n)) look = true;
            else if (n === 'variable.attack_time' || n === 'variable.act_attack') attack = true;
            else if (n === 'variable.age') idle = true;
            else if (/^query\.(vertical_speed|ground_speed|position|body_y)/.test(n)) moves = true;
            const r = this.bridge.roles.get(n);
            if (r === 'attack') attack = true; else if (r && !state && r !== 'baby') state = r;
        }
        if (look) return 'look';
        if (attack) return 'attack';
        return state || (walk ? 'walk' : idle ? 'idle' : moves ? 'walk' : 'pose');
    }

    /** The state a yes/no input or a "progress > 0" stands for, and whether that state is on when the atom is false. */
    modeOf(index) {
        this.modes = this.modes || new Map();
        if (this.modes.has(index)) return this.modes.get(index);
        const { S, bridge } = this, atom = S.atoms[index], vars = [...S.vars(atom)];
        let mode = null;
        if (vars.length && vars.length < 4) {
            const roles = new Set(vars.map(v => (/^variable\.(limb_amount|is_moving)$/.test(v.name) ? 'walk' : v.name === 'query.is_on_ground' ? 'fly' : bridge.roles.get(v.name) || null)));
            const [role] = roles;
            if (roles.size === 1 && role && role !== 'baby') mode = { role, flip: !!this.usual(S.atom(atom)), order: MODE_ORDER.indexOf(role) };
        }
        this.modes.set(index, mode);
        return mode;
    }

    /** Atoms (single conditions) anywhere inside a formula. */
    atomsOf(x) {
        const { S } = this;
        this.atomMemo = this.atomMemo || new Map();
        const cond = c => {
            if (c === S.T || c === S.F) return EMPTY;
            const k = 'b' + c.id;
            if (this.atomMemo.has(k)) return this.atomMemo.get(k);
            const out = new Set([c.v, ...cond(c.hi), ...cond(c.lo), ...value(S.atoms[c.v])]);
            this.atomMemo.set(k, out);
            return out;
        };
        const value = q => {
            if (typeof q !== 'object' || q.k === 'var' || q.k === 'ref') return EMPTY;
            if (this.atomMemo.has(q.id)) return this.atomMemo.get(q.id);
            const parts = q.k === 'sum' ? q.t.map(([n]) => value(n)) : q.k === 'mul' ? q.f.map(value) : q.k === 'fn' ? q.a.map(value) : q.k === 'cmp' ? [value(q.a), value(q.b)] : [cond(q.c), value(q.a), value(q.b)];
            let out = EMPTY;
            for (const p of parts) if (p.size) out = out.size ? new Set([...out, ...p]) : p;
            this.atomMemo.set(q.id, out);
            return out;
        };
        return typeof x !== 'object' ? EMPTY : x.k === undefined ? cond(x) : value(x);
    }

    /**
     * Cuts a formula into parts per role that add up to exactly the same value. What a mob does while it sleeps, sits,
     * swims, flies, runs or walks is separated first; what is left is sorted by its inputs.
     */
    split(x, rest) {
        const { S } = this, out = new Map();
        const put = (role, path, v) => { if (v !== 0) out.set(role, S.add(out.get(role) || 0, S.ite(path, v, 0))); };
        const own = n => { const r = this.roleOf(n); return r === 'look' || r === 'attack' ? r : null; };
        const terms = (v, path, role, depth) => {
            const [c, t] = S.parts(v);
            let left = c;
            for (const [n, k] of t) {
                if (!role && n.k === 'cond' && depth < 6) {
                    terms(S.scale(n.a, k), S.and(path, n.c), null, depth + 1);
                    terms(S.scale(n.b, k), S.and(path, S.not(n.c)), null, depth + 1);
                } else put(own(n) || role || this.roleOf(n), path, S.scale(n, k));
            }
            if (Math.abs(left) > 1e-6) put(role || 'pose', path, left);
        };
        const work = (v, path, depth) => {
            for (let guard = 0; guard < 10; guard++) {
                if (typeof v !== 'object' || depth > 7) break;
                let best = null, at = -1;
                for (const a of this.atomsOf(v)) { const m = this.modeOf(a); if (m && (!best || m.order < best.order)) { best = m; at = a; } }
                if (!best) break;
                const atom = S.atom(S.atoms[at]), on = best.flip ? S.not(atom) : atom;
                let yes = S.restrict(v, on);
                // whoever runs is moving
                if (best.role === 'run') for (const a of this.atomsOf(yes)) { const m = this.modeOf(a); if (m && m.role === 'walk') yes = S.restrict(yes, m.flip ? S.not(S.atom(S.atoms[a])) : S.atom(S.atoms[a])); }
                const no = S.restrict(v, S.not(on));
                // what both have in common doesn't belong to the state
                const [a, b, both] = common(S, yes, no);
                if (a !== 0) terms(a, S.and(path, on), best.role, 0);
                if (b !== 0) work(b, S.and(path, S.not(on)), depth + 1);
                v = both;
            }
            if (v !== 0) terms(v, path, null, 0);
        };
        work(S.add(x, -rest), S.T, 0);
        return out;
    }

    /** When a formula can be anything but zero. */
    support(x) {
        const { S } = this;
        if (typeof x === 'number') return x === 0 ? S.F : S.T;
        this.supportMemo = this.supportMemo || new Map();
        if (this.supportMemo.has(x.id)) return this.supportMemo.get(x.id);
        let r = S.T;
        if (x.k === 'cond') r = S.bite(x.c, this.support(x.a), this.support(x.b));
        else if (x.k === 'sum') r = x.c !== 0 ? S.T : x.t.reduce((c, [n]) => S.or(c, this.support(n)), S.F);
        else if (x.k === 'mul') r = x.f.reduce((c, n) => S.and(c, this.support(n)), S.T);
        this.supportMemo.set(x.id, r);
        return r;
    }

    /** x * k with the factor worked into the branches of a choice, which is shorter to read and to run. */
    times(x, k) {
        const { S } = this;
        if (typeof x !== 'object' || k === 1) return S.scale(x, k);
        const [c, t] = S.parts(x);
        let out = c * k;
        for (const [n, q] of t) out = S.add(out, n.k === 'cond' ? S.ite(n.c, this.times(n.a, q * k), this.times(n.b, q * k)) : S.scale(n, q * k));
        return out;
    }

    motion(group) {
        const { S } = this, roles = new Map();
        const slot = (role, bone, channel) => { if (!roles.has(role)) roles.set(role, new Map()); const m = roles.get(role); if (!m.has(bone)) m.set(bone, {}); const b = m.get(bone); return b[channel] || (b[channel] = channel === 'scale' ? [1, 1, 1] : [0, 0, 0]); };
        for (const b of group.bones) {
            for (let i = 0; i < 6; i++) {
                const parts = this.split(b.values[i], b.rest[i]);
                const channel = i < 3 ? 'position' : 'rotation', at = i % 3;
                for (const [role, v] of parts) {
                    const k = i >= 3 ? TO_DEG : i === 1 ? -1 : 1;
                    slot(role, b.name, channel)[at] = this.times(v, k);
                }
            }
            const scale = b.values.slice(6);
            // a Citadel part without boxes whose scale isn't passed on: nothing to scale
            if (scale.some(v => v !== 1) && (b.scaleChildren || b.cubes.length)) {
                const moving = scale.find(v => typeof v === 'object');
                const role = moving === undefined ? 'setup' : (r => (r === 'pose' ? 'setup' : r))(this.roleOf(moving));
                scale.forEach((v, at) => { slot(role, b.box || b.name, 'scale')[at] = v; });
            }
        }
        // a condition that holds for a whole animation is checked once, when it is played
        group.whenOf = new Map();
        for (const [role, bones] of roles) {
            let when = S.F;
            for (const b of bones.values()) for (const ch of ['rotation', 'position']) if (b[ch]) for (const v of b[ch]) when = S.or(when, this.support(v));
            for (const b of bones.values()) if (b.scale && b.scale.some(v => v !== 1)) when = S.T;
            if (when === S.T || when === S.F || S.vars(when).size > 6) continue;
            group.whenOf.set(role, when);
            for (const b of bones.values()) for (const ch of ['rotation', 'position']) if (b[ch]) b[ch] = b[ch].map(v => S.restrict(v, when));
        }
        group.roles = roles;
    }

    // ------------------------------------------------------------------ choices as render-controller expressions
    /** Molang text of a condition on the mob's state. */
    text(x) { const s = this.S.toMolang(this.special(x), n => { if (n.name.startsWith('variable.')) this.bridge.need(n.name.slice(9)); return n.name; }); return typeof s === 'number' ? s : s.replace(/^\((.*)\)$/, (m, q) => (balanced(q) ? q : m)); }

    /**
     * values[situation] is a list with one entry per variant. Returns nested "condition ? a : b" text, using an array
     * wherever the variants differ. name(entry) -> "Texture.x"; arrays collects the arrays.
     */
    select(values, name, arrays, arrayName) {
        const { S } = this, groups = [];
        values.forEach((list, i) => {
            const key = list.join('|');
            let g = groups.find(q => q.key === key);
            if (!g) groups.push(g = { key, list, when: S.F, first: i });
            const sit = this.situations[i];
            g.when = S.or(g.when, this.liveAtoms.reduce((c, a) => S.and(c, sit.get(a) ? S.atom(S.atoms[a]) : S.not(S.atom(S.atoms[a]))), S.T));
        });
        groups.sort((a, b) => b.first - a.first);
        const texts = groups.map((g, i) => {
            if (g.list.every(v => v === g.list[0])) return name(g.list[0]);
            const id = arrayName + (groups.length > 1 ? '_' + (i === groups.length - 1 ? 'default' : i) : 's');
            arrays[id] = g.list.map(name);
            return id + '[query.variant]';
        });
        let out = texts[groups.length - 1];
        for (let i = groups.length - 2; i >= 0; i--) {
            // conditions already excluded by earlier choices don't have to be repeated
            const earlier = groups.slice(0, i).reduce((c, g) => S.or(c, g.when), S.F);
            const rest = groups.slice(i + 1).reduce((c, g) => S.or(c, g.when), S.F);
            const when = S.assume(groups[i].when, S.or(groups[i].when, rest) === S.F ? S.T : S.and(S.not(earlier), S.or(groups[i].when, rest)));
            groups[i].text = this.text(when);
        }
        for (let i = groups.length - 2; i >= 0; i--) out = wrapCond(groups[i].text) + ' ? ' + texts[i] + ' : ' + (out.includes('?') ? '(' + out + ')' : out);
        return out;
    }

    texture(path) {
        for (const k in this.textures) if (this.textures[k] === path) return 'Texture.' + k;
        let key = Object.keys(this.textures).length ? snake(path.split('/').pop().replace(/\.png$/, '')) : 'default';
        for (let i = 2, base = key; key in this.textures; i++) key = base + '_' + i;
        this.textures[key] = path;
        return 'Texture.' + key;
    }

    basePass(models) {
        const { S } = this;
        const arrays = { textures: {}, geometries: {} };
        const list = this.variants;
        const n = this.situations.length;
        const has = i => (i >= 0 && this.usableIndex.has(i) ? i : -1);
        this.usableIndex = new Set(models.map(m => this.allModels(m)));
        const perSituation = f => Array.from({ length: n }, (_, s) => list.map(v => f(v, s)));
        const fallback = this.allModels(models[0]);
        const geometry = this.select(perSituation((v, s) => (has(v.models[s]) < 0 ? fallback : v.models[s])), i => 'Geometry.' + this.modelKey(i), arrays.geometries, 'Array.geo');
        const anyTexture = list.some(v => v.textures.some(Boolean));
        const texture = anyTexture ? this.select(perSituation((v, s) => v.textures[s]), p => this.texture(p), arrays.textures, 'Array.skin') : 'Texture.default';
        const pass = { id: 'base', kind: 'base', geometry, texture, arrays, when: null, visibility: this.visibility(models) };
        this.passes.push(pass);
        // models drawn in addition to the main one
        for (const m of models) for (const o of models) if (m !== o && models.indexOf(o) > models.indexOf(m)) {
            const both = S.and(m.when, o.when);
            if (both !== S.F && S.and(o.when, S.not(m.when)) === S.F) this.passes.push({ id: o.key, kind: 'base', geometry: 'Geometry.' + o.key, texture, arrays: { textures: arrays.textures, geometries: {} }, when: this.text(o.when), visibility: this.visibility([o]) });
        }
    }

    allModels(m) { return this.modelList.indexOf(m); }
    modelKey(i) { return this.modelList[i].key; }

    /** Bones that are only shown sometimes. Children of a hidden bone are listed too: hiding isn't passed on. */
    visibility(models) {
        const { S } = this, out = [], seen = new Set();
        for (const m of models) {
            const walk = (b, when) => {
                const now = S.and(when, b.visible);
                if (now !== S.T && b.out && (b.out.cubes || b.box)) {
                    const cond = this.text(now), name = b.out.cubes ? b.name : b.box;
                    const key = name + cond;
                    if (!seen.has(key)) { seen.add(key); out.push({ bone: name, when: cond }); }
                }
                b.children.forEach(c => walk(c, now));
            };
            m.roots.forEach(r => walk(r, S.T));
        }
        return out;
    }

    /** Saddles, eyes, fur overlays: the same model drawn again with another texture, or an extra model. */
    layerPasses(draws, models) {
        const { S, bridge, conv } = this, groups = new Map();
        for (const d of draws) {
            if (!d.rt || !d.rt.texture) continue;
            const t = d.rt.texture;
            const name = textureKey(t);
            const key = (d.layer ? d.layer.id : 'x') + '|' + (d.model ? d.model.id : d.part.id) + '|' + name + '|' + (d.rt.type || '');
            if (!groups.has(key)) groups.set(key, { draws: [], rt: d.rt, layer: d.layer, model: d.model });
            groups.get(key).draws.push(d);
        }
        const vanilla = /ItemInHand|Elytra|Armor|CustomHead|Arrow|BeeStinger|SpinAttack|Cape|Parrot|HeldItem|Bee/;
        for (const g of groups.values()) {
            const cls = g.layer ? this.mod.names.cls(this.mod.program.externalSuper(g.layer.cls)) + ' ' + g.layer.cls.split(/[/$]/).pop() : '';
            if (vanilla.test(cls) || /armor|glint|enchant/i.test(g.rt.type || '')) continue;
            let when = S.F;
            for (const d of g.draws) when = S.or(when, bridge.value(d.path));
            when = this.special(when);
            if (when === S.F || this.S.vars(when).size > 12) continue;
            const base = models.find(m => m.model === g.model);
            const list = this.mod.choices(g.rt.texture).map(c => ({ when: bridge.value(c.when), value: c.value })).filter(c => c.when !== S.F);
            const env = i => { const v = this.variants[i].env; return Object.assign(q => v.get(q) || 0, { has: q => v.has(q) }); };
            const flat = this.situations.map(sit => this.variants.map((_, i) => {
                const c = list.find(q => { let n = this.S.substitute(q.when, z => (bridge.variants.has(z.name) ? this.variants[i].env.get(z) || 0 : undefined)); while (n !== S.T && n !== S.F) n = (sit.has(n.v) ? sit.get(n.v) : 0) ? n.hi : n.lo; return n === S.T; });
                const p = c && conv.texturePaths(c.value, env(i));
                return p && p.length ? p[0].path : null;
            }));
            const some = flat.flat().find(Boolean);
            if (!some) continue;
            const filled = flat.map(l => l.map(p => p || some));
            const glow = /eyes|emissive|glow|flicker|bright/i.test((g.rt.type || '') + ' ' + cls);
            const label = (g.layer ? g.layer.cls.split(/[/$]/).pop() : 'layer').replace(/^Layer|Layer$/g, '');
            const pass = { id: /^[A-Za-z]/.test(label) ? snake(label) : glow ? 'glow' : 'overlay', kind: glow ? 'glow' : /translucent|ghost/i.test(g.rt.type || '') ? 'translucent' : 'overlay', arrays: { textures: {}, geometries: {} }, when: when === S.T ? null : this.text(when) };
            for (let i = 2, id = pass.id; this.passes.some(p => p.id === pass.id); i++) pass.id = id + '_' + i;
            pass.texture = this.select(filled, p => this.texture(p), pass.arrays.textures, 'Array.' + pass.id);
            if (base) { pass.geometry = this.passes[0].geometry; pass.arrays.geometries = this.passes[0].arrays.geometries; pass.visibility = this.passes[0].visibility; } else {
                const extra = this.layerModel(g, models);
                if (!extra) continue;
                pass.geometry = 'Geometry.' + extra.key;
                pass.visibility = this.visibility([extra]);
            }
            this.passes.push(pass);
        }
    }

    /** A layer with a model of its own (saddle, armour): bones that would clash with the mob's are renamed. */
    layerModel(g, models) {
        const { S } = this;
        const draws = g.draws.slice(0, 60).map(d => this.prepare(d)).filter(d => d.path !== S.F);
        if (!draws.length) return null;
        const extra = { model: g.model, draws, when: draws.reduce((c, d) => S.or(c, d.path), S.F) };
        extra.key = snake((g.model ? g.model.cls.split(/[/$]/).pop() : 'layer').replace(/^Model|Model$/g, '')) || 'layer';
        for (let i = 2, k = extra.key; this.modelList.some(m => m.key === extra.key); i++) extra.key = k + '_' + i;
        for (const d of draws) { const own = S.restrict(this.scale, d.path); if (own !== S.restrict(d.scale, d.path)) { const q = S.div(d.scale, own); d.feet.unshift({ t: 'scale', v: [q, q, q], when: S.T }); } }
        this.buildModel(extra);
        if (!extra.geometry.bones.some(b => b.cubes)) return null;
        const print = (m, name) => { const o = []; for (const [role, bones] of m.roles) if (bones.has(name)) o.push(role + JSON.stringify(bones.get(name), (k, v) => (v && typeof v === 'object' && v.k ? v.id : v))); return o.sort().join(); };
        const clash = new Map();
        for (const b of extra.geometry.bones) for (const m of models) if (m.geometry.bones.some(o => o.name.toLowerCase() === b.name.toLowerCase()) && print(m, b.name) !== print(extra, b.name)) clash.set(b.name, extra.key + '_' + b.name);
        if (clash.size) {
            const re = n => clash.get(n) || n;
            for (const b of extra.geometry.bones) { b.name = re(b.name); if (b.parent) b.parent = re(b.parent); }
            for (const b of extra.bones) { b.name = re(b.name); if (b.box) b.box = re(b.box); }
            for (const [role, bones] of extra.roles) extra.roles.set(role, new Map([...bones].map(([n, v]) => [re(n), v])));
        }
        extra.layer = true;
        this.modelList.push(extra);
        return extra;
    }

    // ------------------------------------------------------------------ keyframe clips
    addClips(models) {
        const { S, look, bridge } = this;
        this.clips = [];
        const cache = new Map();
        for (const c of look.clips || []) {
            const path = this.special(bridge.value(c.path));
            // "if (getAnimation() == BITE)" is never true at rest, yet the clip is wanted
            if (path === S.F && (c.kind !== 'citadel' || c.path === S.F)) continue;
            let model = models[0];
            const roots = new Set();
            if (c.kind === 'citadel') {
                const parts = c.frames.flatMap(f => (f.parts ? [...f.parts.keys()] : []));
                model = models.find(m => m.bones.some(b => parts.includes(b.part)));
                if (!model) continue;
                const clip = this.citadelClip(c, model);
                // the same clip again for another look: one is enough
                if (clip && !this.clips.some(k => k.name === clip.name && k.model === clip.model)) this.clips.push(clip);
                continue;
            }
            if (!c.def || !c.def.channels) continue;
            for (const m of models) {
                const def = cache.get(c.def.id + m.key) || this.keyframes(c.def, m);
                cache.set(c.def.id + m.key, def);
                if (!def || roots.has(m)) continue;
                const fits = S.and(path, m.when) !== S.F;
                if (!fits) continue;
                roots.add(m);
                const name = this.clipName(c);
                const when = S.assume(path, m.when);
                const base = { name, model: m.key, def, loop: !!c.def.loop, length: c.def.length, when: when === S.T ? null : this.text(when), role: clipRole(name) };
                if (c.kind === 'walk') {
                    const weight = S.fn('min', S.mul(bridge.value(c.amount), bridge.value(c.scale)), 1);
                    Object.assign(base, { role: base.role === 'idle' || base.role === 'other' ? 'walk' : base.role, loop: true, time: this.text(S.scale(S.mul(bridge.value(c.time), bridge.value(c.speed)), 0.05)), weight: this.text(weight), always: true });
                } else if (c.kind === 'timed') Object.assign(base, { time: this.text(bridge.value(c.time)), weight: c.amount === undefined ? null : this.text(bridge.value(c.amount)), always: true });
                else if (c.kind === 'static') base.always = true;
                else Object.assign(base, this.clipStart(c));
                if (typeof c.speed === 'number' && c.speed !== 1 && c.kind === 'state') base.speed = c.speed;
                this.clips.push(base);
            }
        }
    }

    clipName(c) {
        const label = c.state && (c.state.name || c.state.label) || c.def.label || '';
        const n = snake(String(label).split('.').pop().replace(/Animation(State)?|State$/g, ''));
        return n && n !== 'x' ? n : c.kind === 'walk' ? 'walk' : 'clip';
    }

    /** When the mob's tick() starts a clip, as a condition Bedrock can check. */
    clipStart(c) {
        const { S, bridge } = this;
        const name = c.state && c.state.name;
        const starts = (this.info.animStarts || []).filter(a => a.state && a.state.name === name && a.how !== 'stop');
        let when = S.F;
        for (const a of starts) when = S.or(when, bridge.value(a.path));
        if (when === S.F || when === S.T) return {};
        const drivers = [...S.vars(when)].filter(v => /^(query|variable)\./.test(v.name));
        return drivers.length ? { start: this.text(when) } : {};
    }

    keyframes(def, model) {
        const byName = new Map();
        for (const b of model.bones) { if (b.part && b.part.name) byName.set(b.part.name, b.name); if (!byName.has(b.name)) byName.set(b.name, b.name); }
        const bones = {};
        let any = false;
        const vec = v => ['x', 'y', 'z'].map(k => round(typeof v.f[k] === 'number' ? v.f[k] : this.S.evaluate(v.f[k], () => 0), 4));
        for (const ch of def.channels) {
            const bone = byName.get(ch.bone);
            const kind = /ROT/i.test(ch.target) ? 'rotation' : /POS/i.test(ch.target) ? 'position' : /SCALE/i.test(ch.target) ? 'scale' : null;
            if (!bone || !kind) continue;
            const frames = {};
            for (const f of ch.frames) {
                const pre = vec(f.pre), post = vec(f.post), t = round(f.time, 4).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0');
                const same = pre.every((q, i) => q === post[i]);
                frames[t] = f.curve === 'catmullrom' ? Object.assign(same ? {} : { pre }, { post, lerp_mode: 'catmullrom' }) : same ? post : { pre, post };
            }
            (bones[bone] = bones[bone] || {})[kind] = frames;
            any = true;
        }
        return any ? bones : null;
    }

    /** Citadel / LLibrary ModelAnimator: ticks, eased with a quarter sine wave towards each keyframe. */
    citadelClip(c, model) {
        const { S, bridge } = this;
        const label = c.anim && (c.anim.name || c.anim.label) || '';
        if (/^NO_ANIMATION$/i.test(label)) return null;
        const bones = {}, nameOf = new Map(model.bones.filter(b => b.part).map(b => [b.part, b.name]));
        const parts = new Set(c.frames.flatMap(f => (f.parts ? [...f.parts.keys()] : [])));
        const val = x => { const v = typeof x === 'number' ? x : S.evaluate(this.special(bridge.value(x)), n => (n.name === 'variable.age' ? 0 : /is_on_ground|is_alive/.test(n.name) ? 1 : 0)); return Number.isFinite(v) ? v : 0; };
        let length = 0;
        for (const p of parts) {
            const bone = nameOf.get(p);
            if (!bone) continue;
            for (const [kind, at] of [['rotation', 0], ['position', 3]]) {
                let prev = [0, 0, 0], any = false;
                const frames = { '0.0': [0, 0, 0] };
                for (const f of c.frames) {
                    const from = f.start / 20, to = f.end / 20;
                    length = Math.max(length, to);
                    if (f.hold) { frames[key(to)] = prev.slice(); continue; }
                    const raw = f.parts && f.parts.get(p);
                    const next = raw ? raw.slice(at, at + 3).map((q, i) => round(val(q) * (kind === 'rotation' ? TO_DEG : i === 1 ? -1 : 1), 3)) : [0, 0, 0];
                    if (next.some(Boolean) || prev.some(Boolean)) {
                        any = true;
                        const steps = Math.min(6, Math.max(2, Math.round((to - from) * 10)));
                        for (let i = 1; i <= steps; i++) { const e = Math.sin(i / steps * Math.PI / 2); frames[key(from + (to - from) * i / steps)] = prev.map((q, j) => round(q + (next[j] - q) * e, 3)); }
                        if (from > 0 && !frames[key(from)]) frames[key(from)] = prev.slice();
                    } else frames[key(to)] = next;
                    prev = next;
                }
                if (any) (bones[bone] = bones[bone] || {})[kind] = tidyFrames(frames);
            }
        }
        if (!Object.keys(bones).length) return null;
        const name = snake(label.replace(/^ANIMATION_|_ANIMATION$|Animation$/i, '')) || 'action';
        return { name, model: model.key, def: bones, loop: false, length: round(length, 3), when: null, role: clipRole(name) };
    }

    // ------------------------------------------------------------------ result
    finish(models) {
        const { S, bridge, info, look } = this;
        const everyModel = this.modelList.filter(m => m.geometry && (m.layer || models.includes(m)));
        const names = n => { if (n.name.startsWith('variable.')) bridge.need(n.name.slice(9)); return n.name; };
        // formulas shared by several bones become variables when there is a lot of maths
        const all = [];
        for (const m of everyModel) for (const bones of m.roles.values()) for (const b of bones.values()) for (const ch of Object.values(b)) for (const v of ch) if (typeof v === 'object') all.push(v);
        const { alias, hoisted } = this.share(all);
        const print = v => (typeof v === 'number' ? round(v, 4) : S.toMolang(v, names, alias));
        for (const m of everyModel) {
            this.geometries[m.key] = m.geometry;
            for (const [role, bones] of m.roles) {
                const def = {};
                for (const [name, b] of bones) {
                    const o = {};
                    for (const ch of ['rotation', 'position', 'scale']) if (b[ch]) { const v = b[ch].map(print); if (ch === 'scale' && v.every(q => q === v[0])) o.scale = v[0]; else o[ch] = v; }
                    def[name] = o;
                }
                const state = m.whenOf && m.whenOf.get(role) || S.T;
                const text = JSON.stringify(def) + state.id;
                const same = Object.values(this.animations).find(a => a.role === role && a.text === text);
                if (same) { same.models.push(m.key); continue; }
                const id = role + (m.key === 'default' ? '' : '_' + m.key);
                this.animations[id] = { role, models: [m.key], bones: def, loop: true, text, state };
            }
        }
        for (const a of Object.values(this.animations)) {
            delete a.text;
            // only needed while one of its models is shown
            const shown = this.modelList.filter(m => a.models.includes(m.key)).reduce((c, m) => S.or(c, m.when), S.F);
            const others = this.modelList.some(m => m.geometry && !a.models.includes(m.key) && Object.keys(a.bones).some(n => m.geometry.bones.some(b => b.name === n)));
            const model = others && shown !== S.T ? shown : S.T, state = S.assume(a.state, shown);
            a.when = model === S.T ? null : this.text(model);
            a.never = state === S.F;
            a.state = state === S.T ? null : this.text(state);
        }
        for (const id in this.animations) { if (this.animations[id].never) delete this.animations[id]; else delete this.animations[id].never; }
        const scale = k => { const v = this.special(k); return typeof v === 'number' ? (v > 0.01 ? round(v, 4) : 1) : S.evaluate(v, n => (/is_on_ground|is_alive/.test(n.name) ? 1 : 0)) > 0.01 ? S.toMolang(v, names) : 1; };
        const baby = S.v('query.is_baby', { bool: true });
        const depends = this.modelList.some(m => [m.when, ...(m.bones || []).flatMap(b => [...b.values, b.visible])].some(x => typeof x === 'object' && S.vars(x).has(baby))) || S.vars(this.scale).has(baby);
        const variables = this.orderVariables();
        for (const h of hoisted) variables.push({ name: h.name, init: null, pre: S.toMolang(h.node, names, new Map([...alias].filter(([id]) => id !== h.node.id && hoisted.findIndex(q => q.node.id === id) < hoisted.indexOf(h)))) });
        // clips: unique names
        const taken = new Set(Object.keys(this.animations));
        const clips = (this.clips || []).map(c => { let id = c.name + (c.model === 'default' ? '' : '_' + c.model); for (let i = 2, b = id; taken.has(id); i++) id = b + '_' + i; taken.add(id); return Object.assign({}, c, { id }); });
        const vanillaLayers = look.vanillaLayers || [];
        return {
            source: 'code', kind: info.kind, living: this.living, blend: this.blend, texture_size: null,
            models: everyModel.map(m => ({ key: m.key, name: m.model ? m.model.cls.split('/').pop() : '', layer: !!m.layer, when: m.when === S.T ? null : this.text(m.when) })),
            geometries: this.geometries, textures: this.textures, passes: this.passes.map(p => Object.assign({}, p, { arrays: { textures: Object.assign({}, p.arrays.textures), geometries: Object.assign({}, p.arrays.geometries) } })),
            variants: this.variants.map(v => ({ name: v.name, texture: v.textures[0] })), guessedTextures: !!this.guessed,
            scale: { adult: scale(S.substitute(this.scale, n => (n === baby ? 0 : undefined))), baby: scale(S.substitute(this.scale, n => (n === baby ? 1 : undefined))), depends },
            variables, animations: this.animations, clips, actions: [...bridge.actions.values()], runSpeed: bridge.run,
            held: vanillaLayers.some(l => /ItemInHand|HeldItem/.test(l)), armor: vanillaLayers.some(l => /Armor/.test(l)), shadow: round(look.shadow || 0.5, 3), notes: this.notes
        };
    }

    /** pre_animation lines in an order in which everything is set before it is read. */
    orderVariables() {
        const defs = this.bridge.defs, out = [], done = new Set();
        const add = name => {
            if (done.has(name) || !defs.has(name)) return;
            done.add(name);
            const d = defs.get(name);
            for (const m of String(d.pre || '').matchAll(/variable\.(\w+)/g)) if (m[1] !== name) { this.bridge.need(m[1]); add(m[1]); }
            out.push({ name, init: d.init === undefined ? null : d.init, pre: d.pre });
        };
        for (const n of [...defs.keys()]) add(n);
        return out;
    }

    /** Finds sub-formulas worth a variable of their own. */
    share(list) {
        const { S } = this, sizes = new Map(), uses = new Map(), nodes = new Map();
        const total = list.reduce((n, x) => n + Math.min(S.size(x, sizes), 1e5), 0);
        const alias = new Map(), hoisted = [];
        if (total < 700) return { alias, hoisted };
        const seen = new Set();
        const cond = c => { if (c === S.T || c === S.F || seen.has('b' + c.id)) return; seen.add('b' + c.id); value(S.atoms[c.v]); cond(c.hi); cond(c.lo); };
        const value = x => {
            if (typeof x !== 'object') return;
            uses.set(x.id, (uses.get(x.id) || 0) + 1);
            if (seen.has(x.id)) return;
            seen.add(x.id);
            nodes.set(x.id, x);
            if (x.k === 'sum') x.t.forEach(([n]) => value(n));
            else if (x.k === 'mul') x.f.forEach(value);
            else if (x.k === 'fn' || x.k === 'cmp') (x.a.forEach ? x.a : [x.a, x.b]).forEach(value);
            else if (x.k === 'cond') { cond(x.c); value(x.a); value(x.b); }
        };
        list.forEach(value);
        const good = [...nodes.values()].filter(n => n.k !== 'var' && n.k !== 'cmp' && uses.get(n.id) >= 3 && S.size(n, sizes) >= 7).sort((a, b) => S.size(a, sizes) - S.size(b, sizes));
        for (const n of good.slice(-60)) { const name = 't' + hoisted.length; hoisted.push({ name, node: n }); alias.set(n.id, 'variable.' + name); }
        return { alias, hoisted };
    }
}

// ------------------------------------------------------------------ small helpers
const STATE_TEXTURES = { 'query.is_baby': /^(baby|child|cub|calf|kid|young|juvenile|chick|foal|lamb|piglet|puppy|kitten)$/, 'query.is_sleeping': /^(sleep|sleeping|asleep|blink|blinking|closed)$/, 'query.has_target': /^(angry|aggro|aggressive|hostile|rage|enraged|mad)$/, 'query.is_tamed': /^(tame|tamed)$/ };
const EXTRA_TEXTURE = /^(glow|glowing|glowmask|eyes|eye|emissive|overlay|layer|saddle|saddled|armou?r|harness|collar|chest|pack|decor|outline|egg|mask|blanket|carpet|snow|snowy|moss|honey|e|n|s|normal|specular|mer|shadow|beam|trail|particle|icon|item)$/;

/** Files whose name or folder is the mob's name: { plain: [{path, rest}], states: { query: [{path, rest}] } }. */
function texturesNamed(paths, ns, names) {
    const plain = [], states = {}, extra = [];
    const own = [...new Set(names)].filter(Boolean);
    for (const path of paths) {
        const m = /^assets\/([^/]+)\/textures\/((?:entity|entities|mob|mobs|models?)\/.+)\.png$/.exec(path);
        if (!m || (ns && m[1] !== ns)) continue;
        const dirs = m[2].split('/'), file = dirs.pop().toLowerCase();
        const inFolder = own.some(n => dirs.includes(n));
        const name = own.find(n => file === n || file.startsWith(n + '_') || file.endsWith('_' + n));
        if (!inFolder && !name) continue;
        const words = (name ? file.replace(name, '') : file).split(/[_\-.]+/).filter(Boolean);
        if (words.some(w => EXTRA_TEXTURE.test(w))) { extra.push({ path, rest: '' }); continue; }
        const state = Object.keys(STATE_TEXTURES).find(q => words.some(w => STATE_TEXTURES[q].test(w)));
        const rest = words.filter(w => !state || !STATE_TEXTURES[state].test(w)).join('_');
        if (state) (states[state] = states[state] || []).push({ path, rest }); else plain.push({ path, rest });
    }
    if (!plain.length) { const first = Object.values(states)[0]; if (first) return { plain: first, states: {}, extra }; return { plain: extra.slice(0, 1), states: {}, extra }; }
    plain.sort((a, b) => a.rest.length - b.rest.length || (a.path < b.path ? -1 : 1));
    return { plain, states, extra };
}

const key = t => { const s = String(round(t, 4)); return s.includes('.') ? s : s + '.0'; };
const balanced = s => { let d = 0; for (const c of s) { if (c === '(') d++; else if (c === ')' && --d < 0) return false; } return d === 0; };
const wrapCond = s => (/[?]|&&|\|\|/.test(String(s)) ? '(' + s + ')' : String(s));

/** Splits two formulas into what is only in the first, only in the second, and in both. */
function common(S, a, b) {
    if (a === b) return [0, 0, a];
    const ta = S.parts(a)[1], other = new Map(S.parts(b)[1].map(([n, k]) => [n, k]));
    let both = 0;
    for (const [n, k] of ta) if (other.get(n) === k) both = S.add(both, S.scale(n, k));
    return both === 0 ? [a, b, 0] : [S.sub(a, both), S.sub(b, both), both];
}

/** The same text for textures that are chosen the same way. */
function textureKey(t) {
    if (t instanceof JC.Sel) return '(' + t.c.id + '?' + textureKey(t.a) + ':' + textureKey(t.b) + ')';
    if (!(t instanceof JC.JObj)) return String(t);
    if (t.kind === 'id' && typeof t.path === 'string') return t.ns + ':' + t.path;
    return (t.label || t.name || 'o' + t.id) + (t.path && t.path.parts ? t.path.parts.map(p => (p && p.id !== undefined ? p.id : String(p))).join('') : '');
}

/** Numbers a formula compares its variant inputs with. */
function traitConsts(x, S, vars, consts) {
    const seen = new Set();
    const cond = c => {
        if (c === S.T || c === S.F || seen.has('b' + c.id)) return;
        seen.add('b' + c.id);
        const atom = S.atoms[c.v];
        if (atom.k === 'cmp') for (const v of S.vars(atom)) if (vars.includes(v) && !(v.meta && v.meta.bool)) for (const q of [atom.a, atom.b]) { const k = typeof q === 'number' ? q : q.k === 'sum' ? q.c : NaN; if (Number.isInteger(k) && Math.abs(k) < 64) for (const j of [k - 1, k, k + 1]) if (j >= 0) consts.get(v).add(j); }
        value(atom); cond(c.hi); cond(c.lo);
    };
    const value = q => {
        if (typeof q !== 'object' || seen.has(q.id)) return;
        seen.add(q.id);
        if (q.k === 'sum') q.t.forEach(([n]) => value(n));
        else if (q.k === 'mul') q.f.forEach(value);
        else if (q.k === 'fn') q.a.forEach(value);
        else if (q.k === 'cmp') { value(q.a); value(q.b); }
        else if (q.k === 'cond') { cond(q.c); value(q.a); value(q.b); }
    };
    value(x);
}

/** Drops keyframes in the middle of a straight stretch where nothing changes. */
function tidyFrames(frames) {
    const list = Object.entries(frames).sort((a, b) => a[0] - b[0]), out = {};
    const same = (a, b) => a.every((v, i) => v === b[i]);
    list.forEach(([t, v], i) => { if (i > 0 && i < list.length - 1 && same(v, list[i - 1][1]) && same(v, list[i + 1][1])) return; out[t] = v; });
    return out;
}

/** What a clip is for, by its name. "action" is something a mob does now and then while it stands around. */
function clipRole(name) {
    const words = camelWords(name), all = words.join('');
    const has = re => words.some(w => re.test(w.replace(/\d+$/, '')));
    if (has(/^(death|die|dying|dead)$/) && !/roll/.test(all)) return 'death';
    if (has(/^(hurt|damage|damaged|flinch|hit)$/) && !has(/^attack$/)) return 'hurt';
    if (has(/^(attack|bite|slash|claw|strike|swipe|slam|stomp|punch|kick|ram|sting|spit|shoot|cast|lunge|pounce|headbutt|swing|smash|swat|maul|grab|tackle|gore|throw|breath|beam|fire|impale|stab|peck|chomp|uppercut|fling|launch|shove|buck|rut|thrash|whip|spin|melee|combo|slice|snap|hammer|throwing|shooting|casting|biting|charge|charging|barrage|suck|skewer|sweep|jab|crush|ranged|deathroll|tailswing|tailwhip)$/) || /deathroll|tail_?(swing|whip)/.test(all)) return /prepare|windup|start/.test(all) ? 'other' : 'attack';
    if (has(/^(spawn|emerge|emerging|appear|summoned)$/)) return 'spawn';
    if (has(/^(sleep|sleeping|nap)$/)) return 'sleep';
    if (has(/^(sit|sitting)$/)) return 'sit';
    if (has(/^(swim|swimming)$/)) return 'swim';
    if (has(/^(fly|flying|flight|glide|hover|flap)$/)) return 'fly';
    if (has(/^(run|running|sprint|gallop|chase)$/)) return 'run';
    if (has(/^(walk|walking|move|moving|crawl|crawling|trot)$/)) return 'walk';
    if (has(/^(sniff|flick|flicking|eat|eating|graze|grass|scratch|scratching|headtilt|tilt|beakshake|shake|shaking|trumpet|howl|roar|call|sing|croak|paw|speak|groom|preen|puzzled|look|looking|watch|talk|tongue|stretch|yawn|yawning|dig|digging|fish|poundchest|chest|belly|point|threat|threaten|drink|wag|rear|bark|meow|purr|sneeze|cough|wave|cheer|laugh|nod|play|clean|lick|chew|blink|ears|twitch|wash|idle\d+)$/)) return 'action';
    if (has(/^(idle|breathe|breathing|ambient|living|tail|ear|stand|standing|static|default|loop|main|misc)$/)) return 'idle';
    if (has(/^(jump|leap|hop|jumpup|jumping|fall|falling|land|landing|dodge)$/)) return 'jump';
    if (has(/^(dance|dancing|party)$/)) return 'dance';
    return 'other';
}

/** Render bounds that hold the model in any pose. */
function boundsOf(bones) {
    let lo = Infinity, hi = -Infinity, side = 0;
    for (const b of bones) for (const c of b.cubes || []) {
        lo = Math.min(lo, c.origin[1]); hi = Math.max(hi, c.origin[1] + c.size[1]);
        for (const i of [0, 2]) side = Math.max(side, Math.abs(c.origin[i]), Math.abs(c.origin[i] + c.size[i]));
    }
    if (!Number.isFinite(lo)) return { visible_bounds_width: 2, visible_bounds_height: 2, visible_bounds_offset: [0, 1, 0] };
    const width = Math.min(Math.max(Math.ceil(side / 8 + 1), 2), 32), height = Math.min(Math.max(Math.ceil((hi - Math.min(lo, 0)) / 16 + 1.5), 2), 32);
    return { visible_bounds_width: width, visible_bounds_height: height, visible_bounds_offset: [0, round(Math.max((hi + Math.min(lo, 0)) / 32, 0.5), 2), 0] };
}

// the list of models is filled while a rig is built; a getter keeps the class above readable
Object.defineProperty(EntityRig.prototype, 'modelList', { get() { return this._models || (this._models = []); } });
const groupModels = EntityRig.prototype.groupModels;
EntityRig.prototype.groupModels = function (draws) { const list = groupModels.call(this, draws); this.modelList.push(...list); return list; };

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { JavaConverter, EntityRig, StateBridge, clipRole, boundsOf, camelWords, texturesNamed };
} else if (typeof self !== 'undefined') {
    self.JavaConverter = JavaConverter;
    self.clipRole = clipRole;
    self.boundsOf = boundsOf;
    self.texturesNamed = texturesNamed;
}
