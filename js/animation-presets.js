/**
 * Ready-made animations that fit themselves to any model.
 *
 * RigProfile looks at a Bedrock geometry and finds the head, legs, arms, wings, tail, fins ... by bone name and, when
 * the names say nothing ("bone12"), by shape and place. AnimationPresets then writes walk, run, fly, attack ... animations
 * for exactly those bones.
 *
 * Signs (Bedrock): x+ turns a leg backwards and a head down, y+ turns right, z+ lowers the left side.
 * The mob looks towards -z, its left side is at x+.
 */

/* global BoneMath */
const AP_MATH = typeof BoneMath !== 'undefined' ? BoneMath : require('./bone-math.js').BoneMath;

const apWords = name => String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const apNum = n => { const r = Math.round(n * 1000) / 1000; return Object.is(r, -0) ? 0 : r; };

class RigProfile {
    /** hint: { archetype: 'aquatic' | 'flying' | ..., kind: 'mob' | 'projectile' | 'vehicle' } */
    constructor(geometry, hint = {}) {
        this.bones = (geometry && geometry.bones || []).filter(b => b && b.name);
        this.hint = hint;
        this.byName = new Map(this.bones.map(b => [b.name, b]));
        this.children = new Map(this.bones.map(b => [b.name, []]));
        for (const b of this.bones) if (b.parent && this.children.has(b.parent)) this.children.get(b.parent).push(b);
        this.mats = AP_MATH.matrices(this.bones);
        this.box = AP_MATH.bounds(this.bones, this.mats) || { min: [-4, 0, -4], max: [4, 8, 4] };
        this.size = [0, 1, 2].map(i => this.box.max[i] - this.box.min[i]);
        this.subBox = new Map();
        this.ownBox = new Map();
        for (const b of this.bones) this.ownBox.set(b.name, AP_MATH.bounds([b], this.mats));
        for (const b of this.bones) if (!b.parent || !this.byName.has(b.parent)) this.measure(b, 0);
        this.find();
        this.kind = this.decide();
    }

    measure(b, depth) {
        let box = this.ownBox.get(b.name);
        if (depth < 64) for (const c of this.children.get(b.name)) { const q = this.measure(c, depth + 1); if (q) box = box ? { min: box.min.map((v, i) => Math.min(v, q.min[i])), max: box.max.map((v, i) => Math.max(v, q.max[i])) } : q; }
        this.subBox.set(b.name, box);
        return box;
    }

    /** Where the bone's pivot is in the rest pose. */
    at(b) { const m = this.mats.get(b.name.toLowerCase()); return AP_MATH.apply(m, ...(b.pivot || [0, 0, 0])); }
    volume(b) { return (b.cubes || []).reduce((v, c) => v + Math.abs(c.size[0] * c.size[1] * c.size[2]), 0); }
    ancestors(b) { const out = []; for (let p = this.byName.get(b.parent), n = 0; p && n < 64; p = this.byName.get(p.parent), n++) out.push(p); return out; }

    /** Topmost bones of a list: children of a listed bone are left out. */
    tops(list) { const set = new Set(list); return list.filter(b => !this.ancestors(b).some(a => set.has(a))); }

    /** The bone and the parts of the same limb below it. */
    chain(b, test) {
        const out = [b];
        for (let n = 0; n < 12; n++) {
            const last = out[out.length - 1];
            const next = this.children.get(last.name).filter(c => this.subBox.get(c.name) && (!test || test(c))).sort((x, y) => span(this.subBox.get(y.name)) - span(this.subBox.get(x.name)))[0];
            if (!next) break;
            out.push(next);
        }
        return out;
    }

    side(b) {
        const w = apWords(b.name), n = b.name.toLowerCase();
        if (w.some(q => /^(left|l|lf|fl|bl|lb|hl|lh|izq)$/.test(q)) || /left/.test(n)) return 1;
        if (w.some(q => /^(right|r|rf|fr|br|rb|hr|rh|der)$/.test(q)) || /right/.test(n)) return -1;
        const box = this.subBox.get(b.name), x = box ? (box.min[0] + box.max[0]) / 2 : this.at(b)[0];
        return x > 0.3 ? 1 : x < -0.3 ? -1 : 0;
    }

    find() {
        const named = re => this.bones.filter(b => re.test(b.name) && this.subBox.get(b.name));
        const word = (re, not) => this.bones.filter(b => this.subBox.get(b.name) && apWords(b.name).some(w => re.test(w)) && !(not && not.test(b.name)));
        const floor = this.box.min[1], tall = Math.max(this.size[1], 1);
        const notLimb = /armou?r|head_?gear|fore_?head|swing|harness|charm|legend/i;

        this.wings = this.tops(word(/^(wings?|l?wing|r?wing|elytra|elytron|leftwing|rightwing|wingleft|wingright|winglower|wingupper)$/, /swing/i).concat(named(/wing/i).filter(b => !/swing/i.test(b.name))).filter(unique));
        const wingParts = new Set(this.wings.flatMap(b => this.below(b)));
        this.tails = this.tops(named(/tail|fluke/i).filter(b => !/ponytail|cocktail|detail/i.test(b.name) && !wingParts.has(b)));
        this.jaws = this.tops(named(/jaw|mandible|^mouth|lower_?(beak|bill)|(beak|bill)_?(lower|bottom)/i).filter(b => !/upper|top/i.test(b.name)));
        this.heads = this.tops(word(/^(head|heads|skull|face|bipedhead|headmain|mainhead)\d*$/, notLimb).concat(named(/head/i).filter(b => !notLimb.test(b.name) && !/headgear|headwear|headdress/i.test(b.name))).filter(unique));
        const plain = this.heads.filter(b => !/fin|jaw|horn|ear|eye|hair|hat|nose|crest|band|top|spike/i.test(b.name.replace(/head/ig, '')));
        if (plain.length) this.heads = plain;
        this.necks = this.tops(named(/neck/i).filter(b => !/necklace/i.test(b.name)));
        this.ears = this.tops(word(/^(ear|ears|earl|earr|leftear|rightear|earleft|earright)$/));
        this.antennae = this.tops(named(/antenna|feeler|whisker/i));
        this.fins = this.tops(named(/fin(?!g|al|ish)|flipper/i).filter(b => !/tail/i.test(b.name) && !this.tails.some(t => this.below(t).includes(b))));
        this.tentacles = this.tops(named(/tentacle|tentacl/i));
        let legs = this.tops(named(/leg|thigh|paw|foot|feet|hoof|shin|calf|knee|limb/i).filter(b => !notLimb.test(b.name) && !wingParts.has(b)));
        let arms = this.tops(word(/^(arm|arms|forearm|hand|hands|shoulder|leftarm|rightarm|armleft|armright|upperarm|bipedleftarm|bipedrightarm|claw|claws|pincer|pincers)$/, notLimb).concat(named(/arm/i).filter(b => !notLimb.test(b.name))).filter(unique).filter(b => !wingParts.has(b) && !/(^|_)legs?|thigh/i.test(b.name)));
        // "arm_left" next to a separate "arm_left_claw": the claw is not a second arm
        if (arms.some(b => !/claw|hand|pincer/i.test(b.name))) arms = arms.filter(b => !/claw|hand|pincer/i.test(b.name) || !arms.some(a => a !== b && !/claw|hand|pincer/i.test(a.name) && this.side(a) === this.side(b)));
        const armParts = new Set(arms.flatMap(b => this.below(b)));
        legs = legs.filter(b => !armParts.has(b));
        // a "legs" bone that holds all legs is not a leg itself
        legs = legs.flatMap(b => (/^legs$/i.test(b.name) && this.children.get(b.name).length > 1 ? this.children.get(b.name) : [b])).filter(b => this.subBox.get(b.name));

        const reachesGround = b => { const q = this.subBox.get(b.name); return q && q.min[1] - floor < Math.max(1.5, tall * 0.08); };
        if (!legs.length && !this.tentacles.length && !/aquatic/.test(this.hint.archetype || '')) legs = this.legsByShape(b => reachesGround(b) && !armParts.has(b) && !wingParts.has(b));
        // four-legged models often call their front legs "arms"
        if (arms.length >= 2 && legs.length >= 1 && legs.length <= 2 && this.size[2] > this.size[1] * 0.75 && arms.filter(reachesGround).length >= 2) { legs = legs.concat(arms.filter(reachesGround)); arms = arms.filter(b => !reachesGround(b)); }

        const mid = b => { const q = this.subBox.get(b.name); return q.min.map((v, i) => (v + q.max[i]) / 2); };
        this.legs = legs.map(b => {
            const pivot = this.at(b), q = this.subBox.get(b.name), out = Math.max(q.max[0] - pivot[0], pivot[0] - q.min[0]), down = pivot[1] - q.min[1];
            return { bone: b, side: this.side(b) || (mid(b)[0] >= 0 ? 1 : -1), z: pivot[2], length: Math.max(down, 1), sideways: out > down * 0.9 && out > 2, chain: this.chain(b, c => !/toe|claw|nail|talon/i.test(c.name)) };
        });
        // number the pairs from front to back
        for (const s of [1, -1]) this.legs.filter(l => l.side === s).sort((a, b) => a.z - b.z).forEach((l, i) => { l.row = i; });
        this.rows = Math.max(0, ...this.legs.map(l => l.row + 1));
        this.arms = arms.map(b => ({ bone: b, side: this.side(b) || (mid(b)[0] >= 0 ? 1 : -1), chain: this.chain(b, c => !/item|finger|claw/i.test(c.name)) }));
        this.wings = this.wings.flatMap(b => (this.side(b) === 0 && this.children.get(b.name).length > 1 ? this.children.get(b.name) : [b])).filter(b => this.subBox.get(b.name)).map(b => ({ bone: b, side: this.side(b) || (mid(b)[0] >= 0 ? 1 : -1), chain: this.chain(b) }));

        if (!this.heads.length && !this.necks.length) { const h = this.headByShape(); if (h) this.heads = [h]; }
        this.tailChains = this.tails.map(b => this.chain(b, c => /tail|fluke|tip|segment|\d/i.test(c.name)));
        const limbs = new Set([...this.legs, ...this.arms, ...this.wings].map(l => l.bone).concat(this.heads, this.tails, this.necks, this.jaws, this.ears));
        const rest = this.bones.filter(b => !limbs.has(b) && !this.ancestors(b).some(a => limbs.has(a)));
        this.torso = rest.filter(b => (b.cubes || []).length && !/hat|helmet|hair|wear|armou?r|overlay|sleeve|pants|jacket|outer/i.test(b.name)).sort((a, b) => this.volume(b) - this.volume(a) || (/body|torso|chest/i.test(b.name) ? 1 : 0) - (/body|torso|chest/i.test(a.name) ? 1 : 0))[0] || null;
        this.core = this.commonParent([...limbs].concat(this.torso || [])) || this.torso || this.bones.find(b => !b.parent) || null;
        this.top = this.bones.find(b => !b.parent) || null;
        this.legLength = this.legs.length ? this.legs.reduce((n, l) => n + l.length, 0) / this.legs.length : 0;
        this.spine = this.findSpine();
        // a hat on a head, a sleeve on an arm: separate bones in the same place have to move along
        this.mates = new Map();
        for (const a of this.bones) for (const b of this.bones) {
            if (a === b || a.parent !== b.parent || !(a.cubes || []).length || !(b.cubes || []).length) continue;
            const p = a.pivot || [0, 0, 0], q = b.pivot || [0, 0, 0], x = this.ownBox.get(a.name), y = this.ownBox.get(b.name);
            if (p.every((v, i) => Math.abs(v - q[i]) < 0.01) && x.min.every((v, i) => Math.abs(v - y.min[i]) < 1.5) && x.max.every((v, i) => Math.abs(v - y.max[i]) < 1.5)) this.mates.set(a.name, (this.mates.get(a.name) || []).concat(b.name));
        }
    }

    below(b) { const out = [b]; for (let i = 0; i < out.length && out.length < 500; i++) out.push(...this.children.get(out[i].name)); return out; }

    commonParent(list) {
        if (!list.length) return null;
        let path = null;
        for (const b of list) { const own = [...this.ancestors(b)].reverse(); path = path ? path.filter((p, i) => own[i] === p) : own; }
        if (path && path.length) return path[path.length - 1];
        return null;
    }

    /** Legs without a telling name: parts that reach the ground, are taller than wide and come in pairs. */
    legsByShape(reachesGround) {
        const floor = this.box.min[1], tall = this.size[1];
        const c = this.bones.filter(b => {
            const q = this.subBox.get(b.name);
            if (!q || !reachesGround(b)) return false;
            const s = q.max.map((v, i) => v - q.min[i]);
            return s[1] >= 1.5 && s[1] > Math.max(s[0], s[2]) * 1.1 && s[0] < this.size[0] * 0.55 && this.at(b)[1] - floor > s[1] * 0.5 && s[1] < tall * 0.85;
        });
        const top = this.tops(c), paired = top.filter(b => { const p = this.at(b); return Math.abs(p[0]) > 0.4 && top.some(o => o !== b && Math.abs(this.at(o)[0] + p[0]) < 1 && Math.abs(this.at(o)[2] - p[2]) < 1.5); });
        return paired.length >= 2 && paired.length <= 10 ? paired : [];
    }

    /** The head without a name: the foremost part that is not a leg and not the largest box. */
    headByShape() {
        if (this.bones.length < 3) return null;
        const big = Math.max(...this.bones.map(b => this.volume(b))), legs = new Set(this.legs.flatMap(l => this.below(l.bone)));
        const c = this.bones.filter(b => !legs.has(b) && !/arm|leg|wing|tail|fin|whisker|tongue|horn|antenna|claw|spike/i.test(b.name) && this.volume(b) > big * 0.04 && this.volume(b) < big && b.parent !== undefined);
        const front = c.map(b => ({ b, z: this.ownBox.get(b.name).min[2], p: this.at(b)[2] })).filter(q => Math.abs(this.at(q.b)[0]) < 1.5 && q.p < 0).sort((a, b) => a.z - b.z)[0];
        return front ? front.b : null;
    }

    /** Body segments one behind the other: snakes, worms, eels. */
    findSpine() {
        let best = [];
        const walk = (b, chain) => {
            const next = this.children.get(b.name).filter(c => this.subBox.get(c.name) && !/leg|arm|wing|fin|ear|eye|jaw/i.test(c.name) && Math.abs(this.at(c)[0]) < 1);
            const now = (b.cubes || []).length ? [...chain, b] : chain;
            if (now.length > best.length) best = now;
            for (const c of next) if (now.length < 40) walk(c, now);
        };
        for (const b of this.bones) if (!b.parent) walk(b, []);
        return best.length >= 3 ? best : [];
    }

    decide() {
        const { legs, arms, wings, fins, tentacles, size, hint } = this;
        if (hint.kind && hint.kind !== 'mob') return 'object';
        if (tentacles.length >= 4) return 'squid';
        if (legs.length >= 6) return 'insect';
        if (legs.length >= 4 && legs.filter(l => l.sideways).length >= 4) return 'lizard';
        if (legs.length >= 3) return 'quadruped';
        if (legs.length === 1) return wings.length ? 'winged' : 'biped';
        if (legs.length === 2) return wings.length ? 'bird' : arms.length >= 2 || size[1] > size[2] * 1.2 ? 'biped' : 'bird';
        if (hint.archetype === 'aquatic' || fins.length >= 2) return 'fish';
        if (wings.length) return 'winged';
        if (this.spine.length >= 4 && size[2] > size[1] * 1.8) return 'snake';
        return 'blob';
    }
}

const span = q => Math.max(...q.max.map((v, i) => v - q.min[i]));
const unique = (b, i, list) => list.indexOf(b) === i;

// ---------------------------------------------------------------------- writing animations
const L = 'variable.limb_swing', A = 'variable.limb_amount', T = 'variable.age';
/** "math.cos(x * freq + phase) * amp" with an optional factor. */
const wave = (fn, x, freq, phase, amp, factor) => (Math.abs(amp) < 0.01 ? 0 : 'math.' + fn + '(' + x + ' * ' + apNum(freq) + (phase ? (phase < 0 ? ' - ' : ' + ') + apNum(Math.abs(phase)) : '') + ') * ' + apNum(amp) + (factor ? ' * ' + factor : ''));

/** Collects channels per bone. Values given twice are added. */
class Track {
    constructor(length = null, loop = true) { this.bones = {}; this.length = length; this.loop = loop; }
    add(bone, channel, value) {
        if (!bone) return this;
        const b = this.bones[bone.name] = this.bones[bone.name] || {}, old = b[channel];
        b[channel] = old ? old.map((v, i) => (value[i] === 0 ? v : v === 0 ? value[i] : typeof v === 'number' && typeof value[i] === 'number' ? v + value[i] : typeof value[i] === 'number' ? plus(v, value[i]) : v + (String(value[i])[0] === '-' ? ' - ' + String(value[i]).slice(1) : ' + ' + value[i]))) : value.slice();
        return this;
    }
    rot(bone, x = 0, y = 0, z = 0) { return this.add(bone, 'rotation', [x, y, z]); }
    pos(bone, x = 0, y = 0, z = 0) { return this.add(bone, 'position', [x, y, z]); }
    scale(bone, x, y = x, z = x) { if (bone) (this.bones[bone.name] = this.bones[bone.name] || {}).scale = x === y && y === z ? x : [x, y, z]; return this; }
    /** Keyframes: [[time, x, y, z], ...] */
    key(bone, channel, frames) {
        if (!bone) return this;
        const out = {};
        for (const [t, x = 0, y = 0, z = 0] of frames) out[apNum(t).toFixed(3).replace(/0+$/, '').replace(/\.$/, '.0')] = { post: [x, y, z].map(apNum), lerp_mode: 'catmullrom' };
        (this.bones[bone.name] = this.bones[bone.name] || {})[channel] = out;
        return this;
    }
    get empty() { return !Object.keys(this.bones).length; }
}

/** "text + n" or "text - n" */
const plus = (text, n) => (n ? text + (n < 0 ? ' - ' : ' + ') + apNum(Math.abs(n)) : text);
const pre = p => p.kind;
const legged = p => p.legs.length > 0;
const headed = p => p.heads.length > 0 || p.necks.length > 0;
const headOf = p => p.heads[0] || p.necks[0] || null;
const gaitSpeed = p => Math.min(Math.max(38.17 * Math.sqrt(9 / Math.max(p.legLength, 2)), 22), 95);
/** Phase of a leg in degrees for a walking style. */
const PHASE = {
    trot: l => ((l.side > 0) === (l.row % 2 === 0) ? 0 : 180),
    pace: l => (l.side > 0 ? 0 : 180) + l.row * 25,
    amble: (l, p) => (l.side > 0 ? 0 : 180) + (p.rows > 1 ? l.row * 90 : 0),
    gallop: (l, p) => (l.side > 0 ? 0 : 35) + (l.row >= p.rows / 2 ? 130 : 0),
    both: () => 0
};

/** Leg swing with bending knees. */
function swingLegs(t, p, { gait = 'trot', freq = gaitSpeed(p), amp = 38, knee = 30, factor = A, lift = 0 }) {
    for (const l of p.legs) {
        const phase = PHASE[gait](l, p);
        if (l.sideways) { insectLeg(t, p, l, freq, amp * 0.6, factor); continue; }
        t.rot(l.bone, wave('cos', L, freq, phase, amp, factor));
        const [, lower] = l.chain;
        // front knees and human knees fold back, hocks fold forward
        if (lower && knee) { const dir = p.legs.length > 2 && l.row >= p.rows / 2 ? -1 : 1; t.rot(lower, 'math.max(0, ' + wave('sin', L, freq, phase + 200, 1) + ') * ' + apNum(knee * dir) + ' * ' + factor); }
        if (lift) t.pos(l.bone, 0, 'math.max(0, ' + wave('sin', L, freq, phase + 180, 1) + ') * ' + apNum(lift) + ' * ' + factor, 0);
    }
}

function insectLeg(t, p, l, freq, amp, factor) {
    const phase = l.row * 90 + (l.side > 0 ? 0 : 180);
    t.rot(l.bone, 0, wave('cos', L, freq * 1.6, phase, amp * l.side, factor), '-math.abs(' + wave('sin', L, freq * 0.8, phase / 2, 1) + ') * ' + apNum(amp * 0.8 * l.side) + ' * ' + factor);
}

function swingArms(t, p, freq, amp, factor = A) {
    for (const a of p.arms) t.rot(a.bone, wave('cos', L, freq, a.side > 0 ? 180 : 0, amp, factor));
}

/** Tail follows with a delay that grows towards the tip. */
function swayTail(t, p, x, freq, amp, factor, lag = 35, vertical = false) {
    for (const chain of p.tailChains) chain.forEach((b, i) => { const v = wave('sin', x, freq, -i * lag, amp * (1 + i * 0.25) / Math.sqrt(chain.length), factor); t.rot(b, vertical ? v : 0, vertical ? 0 : v, 0); });
}

function flapWings(t, p, x, freq, up, down, factor, twist = 0) {
    const mid = (up - down) / 2, amp = (up + down) / 2;
    for (const w of p.wings) w.chain.slice(0, 3).forEach((b, i) => {
        const k = i ? 0.55 : 1;
        t.rot(b, 0, twist && !i ? wave('sin', x, freq, 90, twist * w.side, factor) : 0, wave('sin', x, freq, -i * 50, -amp * k * w.side, factor));
        if (!i && mid) t.rot(b, 0, 0, apNum(-mid * w.side));
    });
}

const AnimationPresets = (() => {
    const R = {};
    const role = (id, name, list) => { R[id] = { id, name, list }; };

    // -------------------------------------------------------------------- idle
    role('idle', 'Idle', [
        { id: 'breathe', name: 'Calm breathing', fits: () => true, make(p, t) {
            const h = headOf(p);
            t.rot(h, wave('sin', T, 4.5, 0, 1.8)).pos(p.torso && !p.children.get(p.torso.name).length ? p.torso : null, 0, wave('sin', T, 4.5, 40, 0.2));
            for (const a of p.arms) t.rot(a.bone, wave('sin', T, 3.8, 0, 2 * a.side), 0, plus(wave('cos', T, 5.1, 0, -2 * a.side), -2 * a.side));
            for (const w of p.wings) t.rot(w.bone, 0, 0, wave('sin', T, 4.5, 0, -2.5 * w.side));
            swayTail(t, p, T, 3.2, 6, null);
        } },
        { id: 'lively', name: 'Lively', fits: () => true, make(p, t) {
            const h = headOf(p);
            t.rot(h, wave('sin', T, 9, 0, 3), wave('sin', T, 2.1, 0, 9), wave('sin', T, 3.7, 0, 4)).pos(p.core, 0, 'math.abs(' + wave('sin', T, 6, 0, 1) + ') * 0.4');
            for (const e of p.ears) t.rot(e, 'math.max(0, ' + wave('sin', T, 7.3, p.side(e) * 60, 1) + ' - 0.8) * 90');
            for (const a of p.arms) t.rot(a.bone, wave('sin', T, 7, 0, 5 * a.side), 0, apNum(-4 * a.side) + '');
            swayTail(t, p, T, 14, 14, null);
        } },
        { id: 'look_around', name: 'Looking around', fits: headed, make(p, t) {
            const h = headOf(p);
            t.rot(h, wave('sin', T, 1.7, 30, 5), 'math.clamp(' + wave('sin', T, 1.3, 0, 60) + ', -32, 32)', wave('sin', T, 2.3, 0, 3));
            for (const e of p.ears) t.rot(e, 0, wave('sin', T, 2.6, 0, 12), 0);
            swayTail(t, p, T, 2.6, 8, null);
        } },
        { id: 'sway', name: 'Gentle sway', fits: () => true, make(p, t) {
            t.rot(p.core, 0, 0, wave('sin', T, 2.4, 0, 2.5)).rot(headOf(p), wave('sin', T, 2.4, 60, 3), 0, wave('sin', T, 2.4, 180, 3));
            for (const w of p.wings) t.rot(w.bone, 0, 0, wave('sin', T, 2.4, 0, -4 * w.side));
            swayTail(t, p, T, 2.4, 12, null, 50);
        } },
        { id: 'alert', name: 'Alert', fits: headed, make(p, t) {
            const h = headOf(p);
            t.rot(h, '-6 + ' + wave('sin', T, 11, 0, 1), 'math.round(' + wave('sin', T, 2.2, 0, 1.6) + ') * 16');
            for (const e of p.ears) t.rot(e, 'math.max(0, ' + wave('sin', T, 13, p.side(e) * 80, 1) + ' - 0.6) * 60');
            swayTail(t, p, T, 9, 5, null);
        } },
        { id: 'menace', name: 'Menacing', fits: () => true, make(p, t) {
            const h = headOf(p);
            t.rot(h, '8 + ' + wave('sin', T, 5, 0, 3), wave('sin', T, 2.5, 0, 6), wave('sin', T, 45, 0, 0.8));
            t.pos(p.core, 0, '-0.6 + ' + wave('sin', T, 5, 0, 0.3));
            for (const j of p.jaws) t.rot(j, '8 + ' + wave('sin', T, 5, 90, 6));
            for (const a of p.arms) t.rot(a.bone, -12, 0, (8 * -a.side) + ' + ' + wave('sin', T, 5, 0, 2));
            swayTail(t, p, T, 6, 16, null);
        } },
        { id: 'sleepy', name: 'Sleepy', fits: headed, make(p, t) {
            t.rot(headOf(p), 'math.max(0, ' + wave('sin', T, 1.4, 0, 1) + ') * 24 + ' + wave('sin', T, 2.6, 0, 2), 0, wave('sin', T, 1.4, 0, 4)).pos(p.core, 0, wave('sin', T, 2.6, 0, 0.3));
            swayTail(t, p, T, 1.4, 4, null);
        } },
        { id: 'hover', name: 'Hovering', fits: () => true, make(p, t) {
            t.pos(p.top, 0, '2 + ' + wave('sin', T, 5, 0, 1.6)).rot(p.top, wave('sin', T, 5, 70, 2.5), 0, wave('sin', T, 3.1, 0, 2));
            for (const x of p.tentacles) t.rot(x, wave('sin', T, 6, p.at(x)[0] * 20 + p.at(x)[2] * 20, 10));
            for (const a of p.arms) t.rot(a.bone, wave('sin', T, 5, 0, 6), 0, apNum(-6 * a.side));
            swayTail(t, p, T, 5, 10, null, 40, true);
        } },
        { id: 'squish', name: 'Squishy', fits: p => pre(p) === 'blob', make(p, t) {
            const s = wave('sin', T, 6, 0, 0.05);
            t.scale(p.top, '1 - ' + s, '1 + ' + s, '1 - ' + s);
        } }
    ]);

    // -------------------------------------------------------------------- walk
    role('walk', 'Walk', [
        { id: 'natural', name: 'Natural', fits: p => legged(p) && !/insect|lizard/.test(pre(p)), make(p, t) {
            const f = gaitSpeed(p);
            swingLegs(t, p, { gait: 'trot', freq: f, amp: 38, knee: 26 });
            swingArms(t, p, f, 34);
            t.pos(p.core, 0, 'math.abs(' + wave('sin', L, f, 0, 1) + ') * ' + apNum(Math.min(p.legLength * 0.06, 0.9)) + ' * ' + A).rot(p.core, 0, 0, wave('sin', L, f, 0, 1.4, A));
            t.rot(headOf(p), wave('sin', L, f * 2, 60, 2.4, A), 0, 0);
            swayTail(t, p, L, f, 9, A);
        } },
        { id: 'heavy', name: 'Heavy', fits: p => legged(p) && pre(p) !== 'insect', make(p, t) {
            const f = gaitSpeed(p) * 0.85;
            swingLegs(t, p, { gait: 'amble', freq: f, amp: 26, knee: 22, lift: 0.4 });
            swingArms(t, p, f, 20);
            t.rot(p.core, wave('sin', L, f * 2, 0, 1.2, A), 0, wave('cos', L, f, 0, 3.4, A)).pos(p.core, 0, 'math.abs(' + wave('cos', L, f, 0, 1) + ') * -0.7 * ' + A);
            t.rot(headOf(p), wave('sin', L, f * 2, 0, 4, A), 0, wave('cos', L, f, 0, -3, A));
            swayTail(t, p, L, f, 12, A);
        } },
        { id: 'bouncy', name: 'Bouncy', fits: legged, make(p, t) {
            const f = gaitSpeed(p) * 1.05;
            swingLegs(t, p, { gait: 'trot', freq: f, amp: 44, knee: 36 });
            swingArms(t, p, f, 50);
            t.pos(p.core, 0, 'math.abs(' + wave('sin', L, f, 0, 1) + ') * ' + apNum(Math.min(1 + p.legLength * 0.16, 3.4)) + ' * ' + A).rot(p.core, wave('sin', L, f * 2, 0, 3, A));
            t.rot(headOf(p), wave('sin', L, f * 2, 90, 7, A));
            for (const e of p.ears) t.rot(e, wave('sin', L, f * 2, 150, 16, A));
            swayTail(t, p, L, f * 2, 14, A, 40, true);
        } },
        { id: 'pace', name: 'Pacing (same side)', fits: p => pre(p) === 'quadruped', make(p, t) {
            const f = gaitSpeed(p) * 0.9;
            swingLegs(t, p, { gait: 'pace', freq: f, amp: 32, knee: 24 });
            t.rot(p.core, 0, 0, wave('sin', L, f, 0, 3, A)).rot(headOf(p), wave('sin', L, f * 2, 40, 5, A));
            swayTail(t, p, L, f, 8, A);
        } },
        { id: 'sneak', name: 'Stalking', fits: legged, make(p, t) {
            const f = gaitSpeed(p) * 0.75;
            swingLegs(t, p, { gait: 'amble', freq: f, amp: 34, knee: 42 });
            t.pos(p.core, 0, apNum(-Math.min(p.legLength * 0.14, 2)) + ' * ' + A).rot(p.core, wave('sin', L, f, 0, 1.5, A));
            t.rot(headOf(p), '(10 + ' + wave('sin', L, f, 0, 2) + ') * ' + A, wave('sin', L, f, 0, 4, A));
            swingArms(t, p, f, 14);
            swayTail(t, p, L, f, 16, A);
        } },
        { id: 'strut', name: 'Strut', fits: p => p.legs.length === 2, make(p, t) {
            const f = gaitSpeed(p);
            swingLegs(t, p, { gait: 'trot', freq: f, amp: 42, knee: 40 });
            swingArms(t, p, f, 44);
            t.rot(p.core, apNum(-4) + ' * ' + A, wave('sin', L, f, 0, 7, A), wave('sin', L, f, 90, 4, A)).pos(p.core, 0, 'math.abs(' + wave('cos', L, f, 0, 1) + ') * 1.1 * ' + A);
            t.rot(headOf(p), wave('sin', L, f * 2, 0, 9, A), wave('sin', L, f, 0, -7, A));
            swayTail(t, p, L, f, 18, A);
        } },
        { id: 'waddle', name: 'Waddle', fits: p => p.legs.length === 2, make(p, t) {
            const f = gaitSpeed(p) * 1.1;
            swingLegs(t, p, { gait: 'trot', freq: f, amp: 24, knee: 0, lift: 0.8 });
            t.rot(p.core, 0, wave('sin', L, f, 90, 6, A), wave('sin', L, f, 0, 11, A));
            for (const w of p.wings) t.rot(w.bone, 0, 0, '(' + apNum(-14 * w.side) + ' + ' + wave('sin', L, f, 0, 6) + ') * ' + A);
            swayTail(t, p, L, f, 14, A);
        } },
        { id: 'shuffle', name: 'Zombie shuffle', fits: p => p.legs.length === 2 && p.arms.length >= 2, make(p, t) {
            const f = gaitSpeed(p) * 0.8;
            swingLegs(t, p, { gait: 'trot', freq: f, amp: 22, knee: 10 });
            for (const a of p.arms) t.rot(a.bone, '-80 + ' + wave('sin', T, 3.6, a.side * 40, 5), 0, wave('sin', T, 4.4, 0, 3 * a.side));
            t.rot(p.core, 0, 0, wave('sin', L, f, 0, 6, A)).rot(headOf(p), 6, 0, wave('sin', L, f, 60, 8, A));
        } },
        { id: 'hop', name: 'Hopping', fits: legged, make(p, t) {
            const f = gaitSpeed(p) * 0.9, up = 'math.max(0, ' + wave('sin', L, f, 0, 1) + ')';
            for (const l of p.legs) { const back = p.legs.length > 2 && l.row >= p.rows / 2; t.rot(l.bone, wave('sin', L, f, back ? 0 : 160, back ? 48 : -34, A)); if (l.chain[1]) t.rot(l.chain[1], wave('sin', L, f, 0, back ? -34 : 26, A)); }
            swingArms(t, p, f, 20);
            t.pos(p.core, 0, up + ' * ' + apNum(Math.min(2 + p.legLength * 0.35, 6)) + ' * ' + A).rot(p.core, wave('cos', L, f, 0, -11, A));
            t.rot(headOf(p), wave('cos', L, f, 0, 8, A));
            for (const e of p.ears) t.rot(e, wave('cos', L, f, 40, 22, A));
            swayTail(t, p, L, f, 16, A, 30, true);
        } },
        { id: 'scuttle', name: 'Scuttle', fits: p => p.legs.length >= 4, make(p, t) {
            const f = Math.max(gaitSpeed(p), 38);
            for (const l of p.legs) if (l.sideways) insectLeg(t, p, l, f, 26, A); else t.rot(l.bone, wave('cos', L, f * 1.5, l.row * 120 + (l.side > 0 ? 0 : 180), 26, A));
            t.pos(p.core, 0, 'math.abs(' + wave('sin', L, f * 2, 0, 1) + ') * 0.35 * ' + A);
            for (const x of p.antennae) t.rot(x, wave('sin', L, f * 2, p.side(x) * 60, 7, A));
            for (const a of p.arms) t.rot(a.bone, wave('sin', L, f, 0, 5, A), wave('sin', L, f, 0, 6 * a.side, A));
            swayTail(t, p, L, f, 7, A);
        } },
        { id: 'slither', name: 'Slither', fits: p => p.spine.length >= 3, make(p, t) {
            const n = p.spine.length;
            p.spine.forEach((b, i) => t.rot(b, 0, wave('sin', L, 28, -i * (320 / Math.max(n, 5)), (i ? 1 : 0.5) * Math.min(26, 150 / n), A)));
        } },
        { id: 'glide', name: 'Floating', fits: () => true, make(p, t) {
            t.pos(p.top, 0, wave('sin', T, 6, 0, 0.8, A)).rot(p.top, '7 * ' + A, 0, wave('sin', T, 4, 0, 2, A));
            for (const l of p.legs) t.rot(l.bone, '18 * ' + A + ' + ' + wave('sin', T, 7, l.row * 60 + l.side * 40, 6, A));
            swingArms(t, p, 20, 10);
            swayTail(t, p, T, 7, 12, A);
        } },
        { id: 'wobble', name: 'Wobble and squash', fits: p => !p.legs.length, make(p, t) {
            const s = wave('sin', L, 60, 0, 0.12, A);
            t.scale(p.top, '1 - ' + s, '1 + ' + s, '1 - ' + s).rot(p.top, 0, 0, wave('sin', L, 30, 0, 4, A));
        } }
    ]);

    // -------------------------------------------------------------------- run
    role('run', 'Run', [
        { id: 'gallop', name: 'Gallop', fits: p => pre(p) === 'quadruped', make(p, t) {
            const f = gaitSpeed(p) * 0.95;
            swingLegs(t, p, { gait: 'gallop', freq: f, amp: 52, knee: 46 });
            t.rot(p.core, wave('sin', L, f, 40, 7, A)).pos(p.core, 0, 'math.max(0, ' + wave('sin', L, f, 100, 1) + ') * ' + apNum(Math.min(1 + p.legLength * 0.18, 3.6)) + ' * ' + A);
            t.rot(headOf(p), wave('sin', L, f, 200, 9, A));
            for (const e of p.ears) t.rot(e, '14 * ' + A);
            for (const c of p.tailChains) t.rot(c[0], '22 * ' + A + ' + ' + wave('sin', L, f, 0, 10, A));
        } },
        { id: 'sprint', name: 'Sprint', fits: legged, make(p, t) {
            const f = gaitSpeed(p) * 1.1;
            swingLegs(t, p, { gait: 'trot', freq: f, amp: 56, knee: 58 });
            swingArms(t, p, f, 62);
            for (const a of p.arms) if (a.chain[1]) t.rot(a.chain[1], '-55 * ' + A);
            t.rot(p.core, '9 * ' + A, wave('sin', L, f, 0, 5, A)).pos(p.core, 0, 'math.abs(' + wave('sin', L, f, 0, 1) + ') * 1.3 * ' + A).rot(headOf(p), '-7 * ' + A);
            swayTail(t, p, L, f, 14, A);
        } },
        { id: 'bound', name: 'Bounding', fits: p => p.legs.length > 2, make(p, t) {
            const f = gaitSpeed(p) * 0.85;
            for (const l of p.legs) { const back = l.row >= p.rows / 2; t.rot(l.bone, wave('sin', L, f, back ? 0 : 180, 54, A)); if (l.chain[1]) t.rot(l.chain[1], 'math.max(0, ' + wave('sin', L, f, back ? 90 : 270, 1) + ') * ' + (back ? -40 : 40) + ' * ' + A); }
            t.rot(p.core, wave('cos', L, f, 0, -10, A)).pos(p.core, 0, 'math.max(0, ' + wave('sin', L, f, 60, 1) + ') * ' + apNum(Math.min(2 + p.legLength * 0.3, 5)) + ' * ' + A);
            t.rot(headOf(p), wave('cos', L, f, 0, 8, A));
            for (const c of p.tailChains) t.rot(c[0], wave('cos', L, f, 60, 16, A));
        } },
        { id: 'charge', name: 'Charge, head down', fits: p => legged(p) && headed(p), make(p, t) {
            const f = gaitSpeed(p);
            swingLegs(t, p, { gait: p.legs.length > 2 ? 'gallop' : 'trot', freq: f, amp: 46, knee: 36 });
            t.rot(headOf(p), '26 * ' + A + ' + ' + wave('sin', L, f * 2, 0, 4, A)).rot(p.core, '5 * ' + A + ' + ' + wave('sin', L, f, 0, 3, A));
            swingArms(t, p, f, 30);
            for (const c of p.tailChains) t.rot(c[0], '30 * ' + A);
        } },
        { id: 'scramble', name: 'Scramble', fits: p => p.legs.length >= 4, make(p, t) {
            const f = Math.max(gaitSpeed(p), 38) * 1.5;
            for (const l of p.legs) if (l.sideways) insectLeg(t, p, l, f, 34, A); else t.rot(l.bone, wave('cos', L, f, l.row * 100 + (l.side > 0 ? 0 : 180), 42, A));
            t.rot(p.core, 0, wave('sin', L, f, 0, 3, A), wave('sin', L, f, 60, 3, A));
            swayTail(t, p, L, f, 12, A);
        } }
    ]);

    // -------------------------------------------------------------------- fly
    role('fly', 'Fly', [
        { id: 'flap', name: 'Wing flaps', fits: p => p.wings.length > 0, make(p, t) {
            flapWings(t, p, T, 26, 55, 35, null, 8);
            t.pos(p.core, 0, wave('sin', T, 26, 180, 0.9)).rot(p.core, '6 + ' + wave('sin', T, 26, 90, 2.5));
            for (const l of p.legs) t.rot(l.bone, 35);
            swayTail(t, p, T, 13, 6, null, 30, true);
        } },
        { id: 'soar', name: 'Soaring', fits: p => p.wings.length > 0, make(p, t) {
            const beat = 'math.max(0, ' + wave('sin', T, 2.2, 0, 1) + ' - 0.35)';
            for (const w of p.wings) w.chain.slice(0, 3).forEach((b, i) => t.rot(b, 0, 0, apNum(-8 * w.side) + ' + ' + wave('sin', T, 24, -i * 45, -48 * (i ? 0.5 : 1) * w.side) + ' * ' + beat));
            t.rot(p.core, '4 + ' + wave('sin', T, 2.2, 0, 3), 0, wave('sin', T, 1.6, 0, 6)).pos(p.core, 0, wave('sin', T, 2.2, 90, 1.2));
            for (const l of p.legs) t.rot(l.bone, 40);
        } },
        { id: 'flutter', name: 'Fast flutter', fits: p => p.wings.length > 0, make(p, t) {
            flapWings(t, p, T, 95, 50, 30, null);
            t.pos(p.top, wave('sin', T, 5.3, 0, 0.7), wave('sin', T, 7.1, 0, 1), 0).rot(p.core, wave('sin', T, 7, 0, 3), 0, wave('sin', T, 5, 0, 4));
            for (const l of p.legs) t.rot(l.bone, wave('sin', T, 9, l.row * 50, 5) + ' + 12');
        } },
        { id: 'mighty', name: 'Slow and mighty', fits: p => p.wings.length > 0, make(p, t) {
            flapWings(t, p, T, 13, 45, 30, null, 12);
            t.pos(p.core, 0, wave('sin', T, 13, 180, 2.6)).rot(p.core, wave('sin', T, 13, 90, 5)).rot(headOf(p), wave('sin', T, 13, 270, 5));
            for (const l of p.legs) t.rot(l.bone, '28 + ' + wave('sin', T, 13, 60, 6));
            swayTail(t, p, T, 13, 10, null, 40, true);
        } },
        { id: 'float', name: 'Floating', fits: () => true, make(p, t) {
            t.pos(p.top, 0, wave('sin', T, 5, 0, 1.8)).rot(p.top, wave('sin', T, 5, 60, 4) + ' + ' + '10 * ' + A, 0, wave('sin', T, 3.3, 0, 3));
            for (const l of p.legs) t.rot(l.bone, '16 + ' + wave('sin', T, 5, l.side * 50 + l.row * 40, 7));
            for (const a of p.arms) t.rot(a.bone, wave('sin', T, 5, a.side * 30, 8), 0, apNum(-10 * a.side));
            for (const x of p.tentacles) t.rot(x, wave('sin', T, 6, p.at(x)[0] * 20 + p.at(x)[2] * 20, 12));
            swayTail(t, p, T, 5, 12, null);
        } },
        { id: 'superhero', name: 'Superhero', fits: p => p.arms.length >= 2, make(p, t) {
            t.rot(p.top, '70 * ' + A).pos(p.top, 0, wave('sin', T, 5, 0, 1));
            for (const a of p.arms) t.rot(a.bone, a.side < 0 ? '-170 * ' + A : '15 * ' + A);
            for (const l of p.legs) t.rot(l.bone, wave('sin', T, 6, l.side * 90, 6));
            t.rot(headOf(p), '-55 * ' + A);
        } }
    ]);

    // -------------------------------------------------------------------- swim
    role('swim', 'Swim', [
        { id: 'fish', name: 'Fish', fits: p => p.tails.length > 0 || p.spine.length > 0 || p.kind === 'fish', make(p, t) {
            const k = '(0.45 + ' + A + ' * 0.55)';
            t.rot(p.core, 0, wave('sin', T, 26, 0, 5, k));
            swayTail(t, p, T, 26, 30, k, 55);
            for (const f of p.fins) t.rot(f, 0, 0, wave('sin', T, 16, 0, -16 * (p.side(f) || 0), k)).rot(f, 0, p.side(f) ? wave('sin', T, 13, 0, 10 * p.side(f), k) : 0);
        } },
        { id: 'dolphin', name: 'Dolphin kick', fits: p => p.tails.length > 0 || p.spine.length > 0, make(p, t) {
            const k = '(0.4 + ' + A + ' * 0.6)';
            t.rot(p.core, wave('sin', T, 18, 0, 5, k)).pos(p.core, 0, wave('sin', T, 18, 90, 0.8, k)).rot(headOf(p), wave('sin', T, 18, 200, 5, k));
            swayTail(t, p, T, 18, 26, k, 45, true);
            for (const f of p.fins) t.rot(f, 0, 0, wave('sin', T, 9, 0, -14 * (p.side(f) || 0), k));
        } },
        { id: 'eel', name: 'Eel', fits: p => p.spine.length >= 3, make(p, t) {
            const n = p.spine.length;
            p.spine.forEach((b, i) => t.rot(b, 0, wave('sin', T, 20, -i * (400 / Math.max(n, 5)), (i ? 1 : 0.4) * Math.min(24, 130 / n), '(0.5 + ' + A + ' * 0.5)')));
        } },
        { id: 'paddle', name: 'Paddling', fits: legged, make(p, t) {
            for (const l of p.legs) if (l.sideways) insectLeg(t, p, l, 30, 24, '(0.4 + ' + A + ')'); else { t.rot(l.bone, '20 + ' + wave('sin', T, 17, PHASE.trot(l), 28)); if (l.chain[1]) t.rot(l.chain[1], 'math.max(0, ' + wave('sin', T, 17, PHASE.trot(l) + 90, 1) + ') * 35'); }
            for (const a of p.arms) t.rot(a.bone, '-60 + ' + wave('sin', T, 17, a.side * 90, 45), 0, wave('cos', T, 17, a.side * 90, -14 * a.side));
            t.pos(p.core, 0, wave('sin', T, 8, 0, 0.6)).rot(headOf(p), -10);
            swayTail(t, p, T, 12, 14, null);
        } },
        { id: 'jelly', name: 'Jellyfish pulse', fits: p => p.tentacles.length > 0 || p.kind === 'blob' || p.kind === 'squid', make(p, t) {
            const s = wave('sin', T, 9, 0, 0.09);
            t.scale(p.torso && !p.children.get(p.torso.name).length ? p.torso : p.top, '1 - ' + s, '1 + ' + s, '1 - ' + s).pos(p.top, 0, wave('sin', T, 9, 90, 1.4));
            for (const x of p.tentacles) { const q = p.at(x), a = Math.atan2(q[0], -q[2]); t.rot(x, apNum(-22 * Math.cos(a)) + ' * (0.6 + ' + wave('sin', T, 9, 0, 0.6) + ')', 0, apNum(-22 * Math.sin(a)) + ' * (0.6 + ' + wave('sin', T, 9, 0, 0.6) + ')'); }
        } },
        { id: 'crawl', name: 'Front crawl', fits: p => p.arms.length >= 2, make(p, t) {
            t.rot(p.top, '75 * ' + A);
            for (const a of p.arms) t.rot(a.bone, 'math.mod(' + T + ' * 11 + ' + (a.side > 0 ? 180 : 0) + ', 360) * -1');
            for (const l of p.legs) t.rot(l.bone, wave('sin', T, 34, l.side * 90, 20));
            t.rot(headOf(p), '-50 * ' + A);
        } }
    ]);

    // -------------------------------------------------------------------- poses
    role('sit', 'Sit', [
        { id: 'sit', name: 'Sitting', fits: legged, make(p, t) {
            const drop = apNum(-p.legLength * (p.legs.length > 2 ? 0.35 : 0.75));
            if (p.legs.length > 2) {
                t.rot(p.core, -18).pos(p.core, 0, drop, apNum(p.legLength * 0.15));
                for (const l of p.legs) if (l.row >= p.rows / 2) t.rot(l.bone, -62, 0, apNum(-8 * l.side)); else t.rot(l.bone, 18);
                t.rot(headOf(p), 16);
                for (const c of p.tailChains) t.rot(c[0], 26);
            } else {
                t.pos(p.top, 0, drop, 0);
                for (const l of p.legs) t.rot(l.bone, -84, apNum(-14 * l.side), 0);
                for (const a of p.arms) t.rot(a.bone, -28, 0, 0);
            }
            t.rot(headOf(p), wave('sin', T, 4, 0, 1.5));
        } },
        { id: 'lie', name: 'Lying down', fits: legged, make(p, t) {
            t.pos(p.core, 0, apNum(-p.legLength * 0.78), 0);
            for (const l of p.legs) t.rot(l.bone, l.row >= p.rows / 2 && p.legs.length > 2 ? 78 : -78, 0, apNum(-12 * l.side));
            t.rot(headOf(p), wave('sin', T, 3.4, 0, 2));
        } }
    ]);
    role('sleep', 'Sleep', [
        { id: 'curl', name: 'Curled up', fits: legged, make(p, t) {
            t.pos(p.core, 0, apNum(-p.legLength * 0.8), 0).rot(p.core, 0, 0, wave('sin', T, 2.4, 0, 0.8));
            for (const l of p.legs) t.rot(l.bone, l.row >= p.rows / 2 && p.legs.length > 2 ? 70 : -72, 0, apNum(-16 * l.side));
            t.rot(headOf(p), 24, 38, 14);
            for (const c of p.tailChains) c.forEach((b, i) => t.rot(b, i ? 0 : -12, 32));
            for (const w of p.wings) t.rot(w.bone, 0, 0, apNum(6 * w.side));
        } },
        { id: 'side', name: 'On its side', fits: () => true, make(p, t) {
            t.rot(p.top, 0, 0, 86).pos(p.top, 0, apNum(Math.max(p.size[0] / 2, 1)), 0).rot(headOf(p), 0, 0, wave('sin', T, 2.4, 0, 2));
            for (const l of p.legs) t.rot(l.bone, l.row % 2 ? 14 : -14);
        } },
        { id: 'standing', name: 'Standing, head down', fits: headed, make(p, t) {
            t.rot(headOf(p), '30 + ' + wave('sin', T, 2.4, 0, 3)).pos(p.core, 0, wave('sin', T, 2.4, 0, 0.25));
            for (const e of p.ears) t.rot(e, 22);
        } }
    ]);

    // -------------------------------------------------------------------- one-shot animations
    const clip = (length, make) => ({ clip: true, length, make });
    role('attack', 'Attack', [
        Object.assign({ id: 'bite', name: 'Bite', fits: headed }, clip(0.5, (p, t) => {
            const h = headOf(p);
            t.key(h, 'rotation', [[0], [0.12, -24], [0.24, 22], [0.32, 14], [0.5]]).key(h, 'position', [[0], [0.12, 0, 0.6, 1], [0.24, 0, -0.6, -2.6], [0.5]]);
            for (const j of p.jaws) t.key(j, 'rotation', [[0], [0.12, 40], [0.22, 44], [0.28, -4], [0.5]]);
            if (p.core) t.key(p.core, 'rotation', [[0], [0.12, -4], [0.24, 6], [0.5]]);
        })),
        Object.assign({ id: 'headbutt', name: 'Headbutt', fits: headed }, clip(0.55, (p, t) => {
            t.key(headOf(p), 'rotation', [[0], [0.15, 32], [0.27, -26], [0.36, -18], [0.55]]).key(p.core, 'position', [[0], [0.15, 0, 0, 2], [0.27, 0, 0.4, -4], [0.55]]).key(p.core, 'rotation', [[0], [0.15, 5], [0.27, -4], [0.55]]);
        })),
        Object.assign({ id: 'claw', name: 'Claw swipe', fits: p => p.arms.length > 0 || p.legs.length > 0 }, clip(0.6, (p, t) => {
            const list = p.arms.length ? p.arms : p.legs.filter(l => l.row === 0), one = list.find(l => l.side < 0) || list[0];
            t.key(one.bone, 'rotation', [[0], [0.18, -80, 0, 30], [0.3, -30, 0, -34], [0.4, -20, 0, -26], [0.6]]).key(p.core, 'rotation', [[0], [0.18, -6, -12], [0.3, 5, 14], [0.6]]).key(headOf(p), 'rotation', [[0], [0.18, 0, 10], [0.3, 0, -10], [0.6]]);
        })),
        Object.assign({ id: 'punch', name: 'Punch', fits: p => p.arms.length >= 2 }, clip(0.4, (p, t) => {
            const r = p.arms.find(a => a.side < 0) || p.arms[0], l = p.arms.find(a => a !== r);
            t.key(r.bone, 'rotation', [[0], [0.1, 25, 12], [0.2, -92, -10], [0.27, -84, -6], [0.4]]).key(l.bone, 'rotation', [[0], [0.2, 24], [0.4]]).key(p.torso && !p.legs.some(q => p.below(p.torso).includes(q.bone)) ? p.torso : null, 'rotation', [[0], [0.1, 0, -14], [0.2, 0, 20], [0.4]]);
        })),
        Object.assign({ id: 'smash', name: 'Two-handed smash', fits: p => p.arms.length >= 2 }, clip(0.8, (p, t) => {
            for (const a of p.arms) t.key(a.bone, 'rotation', [[0], [0.3, -165, 0, 6 * a.side], [0.45, -170, 0, 6 * a.side], [0.56, -45], [0.8]]);
            t.key(headOf(p), 'rotation', [[0], [0.4, -18], [0.56, 20], [0.8]]);
        })),
        Object.assign({ id: 'stomp', name: 'Rear up and stomp', fits: p => p.legs.length > 2 }, clip(0.9, (p, t) => {
            t.key(p.core, 'rotation', [[0], [0.35, -30], [0.5, -30], [0.62, 6], [0.9]]).key(p.core, 'position', [[0], [0.35, 0, 2.4], [0.5, 0, 2.4], [0.62, 0, -0.6], [0.9]]);
            for (const l of p.legs) if (l.row < p.rows / 2) t.key(l.bone, 'rotation', [[0], [0.35, -46], [0.5, -60], [0.62, 8], [0.9]]); else t.key(l.bone, 'rotation', [[0], [0.35, 28], [0.5, 28], [0.62, -4], [0.9]]);
            t.key(headOf(p), 'rotation', [[0], [0.4, 18], [0.62, 12], [0.9]]);
        })),
        Object.assign({ id: 'kick', name: 'Kick', fits: legged }, clip(0.5, (p, t) => {
            const back = p.legs.filter(l => l.row === p.rows - 1);
            if (p.legs.length > 2) { t.key(p.core, 'rotation', [[0], [0.18, 16], [0.3, 12], [0.5]]); for (const l of back) t.key(l.bone, 'rotation', [[0], [0.12, -40], [0.22, 74], [0.32, 60], [0.5]]); } else { const l = back.find(q => q.side < 0) || back[0]; t.key(l.bone, 'rotation', [[0], [0.12, 35], [0.22, -86], [0.3, -70], [0.5]]).key(p.core, 'rotation', [[0], [0.22, -10], [0.5]]); }
        })),
        Object.assign({ id: 'pounce', name: 'Pounce', fits: () => true }, clip(0.7, (p, t) => {
            t.key(p.top, 'position', [[0], [0.18, 0, -1.4, 1.5], [0.36, 0, 4, -6], [0.5, 0, 0, -4], [0.7]]).key(p.top, 'rotation', [[0], [0.18, 6], [0.32, -16], [0.5, 8], [0.7]]);
            for (const l of p.legs) t.key(l.bone, 'rotation', l.row < p.rows / 2 && p.legs.length > 2 ? [[0], [0.18, 14], [0.34, -62], [0.5, -10], [0.7]] : [[0], [0.18, -20], [0.34, 48], [0.5, 6], [0.7]]);
            for (const a of p.arms) t.key(a.bone, 'rotation', [[0], [0.18, 30], [0.34, -110], [0.5, -40], [0.7]]);
            for (const j of p.jaws) t.key(j, 'rotation', [[0], [0.3, 38], [0.46, 2], [0.7]]);
        })),
        Object.assign({ id: 'tail_whip', name: 'Tail whip', fits: p => p.tails.length > 0 }, clip(0.6, (p, t) => {
            t.key(p.core, 'rotation', [[0], [0.16, 0, 24], [0.34, 0, -38], [0.6]]);
            for (const c of p.tailChains) c.forEach((b, i) => t.key(b, 'rotation', [[0], [0.16 + i * 0.02, 0, 26], [Math.min(0.34 + i * 0.03, 0.55), 0, -48], [0.6]]));
        })),
        Object.assign({ id: 'spin', name: 'Spin', fits: () => true }, clip(0.6, (p, t) => { t.key(p.top, 'rotation', [[0], [0.12, 0, -20], [0.48, 0, 380], [0.6, 0, 360]]).key(p.top, 'position', [[0], [0.3, 0, 1.6], [0.6]]); for (const a of p.arms) t.key(a.bone, 'rotation', [[0], [0.15, 0, 0, -80 * a.side], [0.45, 0, 0, -80 * a.side], [0.6]]); })),
        Object.assign({ id: 'peck', name: 'Peck', fits: headed }, clip(0.35, (p, t) => { t.key(headOf(p), 'rotation', [[0], [0.08, -18], [0.17, 40], [0.22, 34], [0.35]]).key(headOf(p), 'position', [[0], [0.17, 0, -0.8, -1.8], [0.35]]).key(p.core, 'rotation', [[0], [0.17, 12], [0.35]]); })),
        Object.assign({ id: 'sting', name: 'Sting from above', fits: p => p.tails.length > 0 }, clip(0.6, (p, t) => { for (const c of p.tailChains) c.forEach((b, i) => t.key(b, 'rotation', [[0], [0.2, i ? 8 : 24], [0.32, i ? 26 : 34], [0.42, i ? 20 : 26], [0.6]])); t.key(p.core, 'rotation', [[0], [0.32, 8], [0.6]]); })),
        Object.assign({ id: 'cast', name: 'Cast a spell', fits: p => p.arms.length >= 2 }, clip(1, (p, t) => { for (const a of p.arms) t.key(a.bone, 'rotation', [[0], [0.25, -150, 0, -22 * a.side], [0.5, -160, 0, -10 * a.side], [0.62, -88], [0.8, -80], [1]]); t.key(headOf(p), 'rotation', [[0], [0.4, -20], [0.62, 6], [1]]).key(p.top, 'position', [[0], [0.4, 0, 1.6], [0.62], [1]]); })),
        Object.assign({ id: 'shoot', name: 'Aim and shoot', fits: p => p.arms.length >= 2 }, clip(0.8, (p, t) => { for (const a of p.arms) t.key(a.bone, 'rotation', a.side < 0 ? [[0], [0.2, -90, -5], [0.5, -90, -5], [0.55, -78, -5], [0.8]] : [[0], [0.2, -88, 32], [0.48, -88, 44], [0.55, -88, 20], [0.8]]); }))
    ]);
    role('hurt', 'Hurt', [
        Object.assign({ id: 'flinch', name: 'Flinch', fits: () => true }, clip(0.3, (p, t) => {
            t.key(headOf(p), 'rotation', [[0], [0.08, -18, 8], [0.3]]).key(p.core, 'rotation', [[0], [0.08, -5, 0, 4], [0.3]]);
            for (const c of p.tailChains) t.key(c[0], 'rotation', [[0], [0.1, -22], [0.3]]);
            for (const e of p.ears) t.key(e, 'rotation', [[0], [0.1, 30], [0.3]]);
            for (const w of p.wings) t.key(w.bone, 'rotation', [[0], [0.1, 0, 0, -32 * w.side], [0.3]]);
        })),
        Object.assign({ id: 'recoil', name: 'Knocked back', fits: () => true }, clip(0.45, (p, t) => { t.key(p.top, 'rotation', [[0], [0.1, -16], [0.24, 5], [0.45]]).key(p.top, 'position', [[0], [0.1, 0, 0.5, 2.5], [0.45]]).key(headOf(p), 'rotation', [[0], [0.12, 20], [0.45]]); for (const a of p.arms) t.key(a.bone, 'rotation', [[0], [0.1, -30, 0, -18 * a.side], [0.45]]); })),
        Object.assign({ id: 'shake', name: 'Shake', fits: () => true }, clip(0.4, (p, t) => { t.key(p.top, 'rotation', [[0], [0.05, 0, 0, 9], [0.12, 0, 0, -9], [0.2, 0, 0, 7], [0.28, 0, 0, -5], [0.4]]); }))
    ]);
    // the engine tips a dead mob over by itself; these play on top of that, or take its place when "tip" is false
    role('death', 'Death', [
        Object.assign({ id: 'collapse', name: 'Collapse', fits: p => p.legs.length > 0 || p.heads.length > 0 }, clip(0.8, (p, t) => {
            for (const l of p.legs) { const f = p.legs.length > 2 && l.row < p.rows / 2 ? -1 : 1; t.key(l.bone, 'rotation', [[0], [0.15, f * 20, 0, -l.side * 8], [0.45, f * 52, 0, -l.side * 22], [0.8, f * 48, 0, -l.side * 20]]); }
            for (const a of p.arms) t.key(a.bone, 'rotation', [[0], [0.15, -30, 0, -a.side * 20], [0.45, 24, 0, -a.side * 34], [0.8, 18, 0, -a.side * 30]]);
            t.key(headOf(p), 'rotation', [[0], [0.15, -16], [0.45, 28, 10], [0.8, 24, 12]]);
            for (const j of p.jaws) t.key(j, 'rotation', [[0], [0.2, 20], [0.8, 12]]);
            for (const c of p.tailChains) t.key(c[0], 'rotation', [[0], [0.15, 12, 14], [0.45, -18, -5], [0.8, -16, -4]]);
            for (const w of p.wings) t.key(w.bone, 'rotation', [[0], [0.15, 0, 0, -60 * w.side], [0.5, 0, 0, 12 * w.side], [0.8, 0, 0, 8 * w.side]]);
        })),
        Object.assign({ id: 'twitch', name: 'Struggle, then fall', fits: p => p.legs.length > 0 }, clip(0.9, (p, t) => {
            for (const l of p.legs) { const f = p.legs.length > 2 && l.row < p.rows / 2 ? -1 : 1; t.key(l.bone, 'rotation', [[0], [0.08, f * -30, 0, -l.side * 10], [0.16, f * 25], [0.24, f * -20, 0, -l.side * 14], [0.32, f * 20], [0.6, f * 45, 0, -l.side * 28], [0.9, f * 40, 0, -l.side * 26]]); }
            t.key(headOf(p), 'rotation', [[0], [0.1, -35], [0.3, -25, -10, 5], [0.6, 30, 15], [0.9, 28, 15]]).key(p.core, 'rotation', [[0], [0.1, -10, 0, -4], [0.2, 6, 0, 6], [0.3, -6, 0, -3], [0.6, 3, 0, 5], [0.9, 3, 0, 4]]);
            for (const c of p.tailChains) t.key(c[0], 'rotation', [[0], [0.1, 20, 25], [0.2, 10, -25], [0.3, 15, 20], [0.6, -20], [0.9, -18]]);
        })),
        Object.assign({ id: 'shrink', name: 'Shrink away', fits: () => true, tip: false }, clip(0.9, (p, t) => { t.key(p.top, 'rotation', [[0], [0.3, 0, 120], [0.9, 0, 540]]).key(p.top, 'scale', [[0, 1, 1, 1], [0.2, 1.12, 1.12, 1.12], [0.9, 0.02, 0.02, 0.02]]); })),
        Object.assign({ id: 'fall_back', name: 'Fall on its back', fits: () => true, tip: false }, clip(0.8, (p, t) => { t.key(p.top, 'rotation', [[0], [0.15, 8], [0.5, -92], [0.62, -84], [0.8, -90]]).key(p.top, 'position', [[0], [0.5, 0, Math.min(p.size[2] / 2, 6), 0], [0.8, 0, Math.min(p.size[2] / 2, 6), 0]]); for (const a of p.arms) t.key(a.bone, 'rotation', [[0], [0.3, -80, 0, -20 * a.side], [0.8, -20, 0, -70 * a.side]]); }))
    ]);
    role('jump', 'Jump and fall', [
        Object.assign({ id: 'leap', name: 'Leap', fits: legged }, clip(0.5, (p, t) => { for (const l of p.legs) t.key(l.bone, 'rotation', p.legs.length > 2 && l.row >= p.rows / 2 ? [[0], [0.15, 40], [0.5, 30]] : [[0], [0.15, -38], [0.5, -28]]); for (const a of p.arms) t.key(a.bone, 'rotation', [[0], [0.15, -70, 0, -16 * a.side], [0.5, -50, 0, -24 * a.side]]); t.key(p.core, 'rotation', [[0], [0.15, -9], [0.5, 3]]); }))
    ]);
    role('spawn', 'Spawn', [
        Object.assign({ id: 'grow', name: 'Grow', fits: () => true }, clip(0.6, (p, t) => { t.key(p.top, 'scale', [[0, 0.05, 0.05, 0.05], [0.35, 1.15, 1.15, 1.15], [0.48, 0.95, 0.95, 0.95], [0.6, 1, 1, 1]]); })),
        Object.assign({ id: 'rise', name: 'Rise from the ground', fits: () => true }, clip(1.4, (p, t) => { const h = -Math.min(p.size[1] + 4, 60); t.key(p.top, 'position', [[0, 0, h], [0.3, 0, h * 0.7], [0.9, 0, h * 0.15], [1.4]]).key(headOf(p), 'rotation', [[0, -30], [0.9, -20], [1.4]]); for (const a of p.arms) t.key(a.bone, 'rotation', [[0, -160], [0.7, -120], [1.4]]); })),
        Object.assign({ id: 'drop', name: 'Drop in', fits: () => true }, clip(0.8, (p, t) => { t.key(p.top, 'position', [[0, 0, 26], [0.35], [0.5, 0, 3], [0.65], [0.8]]).key(p.top, 'scale', [[0, 1, 1, 1], [0.36, 1.18, 0.75, 1.18], [0.5, 0.95, 1.08, 0.95], [0.65, 1.05, 0.95, 1.05], [0.8, 1, 1, 1]]); }))
    ]);
    role('dance', 'Dance', [
        { id: 'bop', name: 'Bop', fits: () => true, make(p, t) { t.pos(p.core, 0, 'math.abs(' + wave('sin', T, 18, 0, 1) + ') * 1.6').rot(p.core, 0, wave('sin', T, 9, 0, 12), wave('sin', T, 18, 0, 5)).rot(headOf(p), 'math.abs(' + wave('sin', T, 18, 0, 1) + ') * 18'); for (const a of p.arms) t.rot(a.bone, '-60 + ' + wave('sin', T, 18, a.side * 90, 40)); swayTail(t, p, T, 18, 20, null); } },
        { id: 'headbang', name: 'Headbang', fits: headed, make(p, t) { t.rot(headOf(p), wave('sin', T, 27, 0, 34)).rot(p.core, wave('sin', T, 27, 40, 6)); for (const a of p.arms) t.rot(a.bone, '-40 + ' + wave('sin', T, 27, 0, 14)); } },
        { id: 'twirl', name: 'Twirl', fits: () => true, make(p, t) { t.rot(p.top, 0, 'math.mod(' + T + ' * 9, 360)', wave('sin', T, 9, 0, 6)).pos(p.top, 0, 'math.abs(' + wave('sin', T, 18, 0, 1) + ') * 2'); for (const a of p.arms) t.rot(a.bone, 0, 0, apNum(-85 * a.side)); } }
    ]);
    // little things a mob does now and then while it stands around
    role('action', 'Little idle moments', [
        Object.assign({ id: 'glance', name: 'Look left and right', fits: headed }, clip(3, (p, t) => { t.key(headOf(p), 'rotation', [[0], [0.5, -5, 40], [1.3, -5, 40], [1.8, 0, -36, 5], [2.5, 0, -36, 5], [3]]); })),
        Object.assign({ id: 'sniff', name: 'Sniff the ground', fits: headed }, clip(2, (p, t) => { t.key(headOf(p), 'rotation', [[0], [0.4, 28], [0.6, 22], [0.8, 28], [1, 22], [1.2, 28], [1.6, 12], [2]]); for (const e of p.ears) t.key(e, 'rotation', [[0], [0.5, -15], [1.5, -15], [2]]); })),
        Object.assign({ id: 'shake_off', name: 'Shake', fits: () => true }, clip(0.8, (p, t) => { t.key(p.core, 'rotation', [[0], [0.1, 0, 0, 10], [0.2, 0, 0, -10], [0.3, 0, 0, 9], [0.4, 0, 0, -9], [0.5, 0, 0, 6], [0.6, 0, 0, -6], [0.8]]).key(headOf(p), 'rotation', [[0], [0.1, 0, 0, -14], [0.2, 0, 0, 14], [0.3, 0, 0, -12], [0.4, 0, 0, 12], [0.6, 0, 0, 8], [0.8]]); for (const c of p.tailChains) t.key(c[0], 'rotation', [[0], [0.15, 0, 25], [0.3, 0, -25], [0.45, 0, 20], [0.6, 0, -15], [0.8]]); })),
        Object.assign({ id: 'stretch', name: 'Stretch', fits: legged }, clip(2.2, (p, t) => { t.key(p.core, 'rotation', [[0], [0.6, p.legs.length > 2 ? 14 : -10], [1.5, p.legs.length > 2 ? 14 : -10], [2.2]]).key(headOf(p), 'rotation', [[0], [0.6, -28], [1.5, -30], [2.2]]); for (const l of p.legs) if (p.legs.length > 2 && l.row === 0) t.key(l.bone, 'rotation', [[0], [0.6, -44], [1.5, -44], [2.2]]); for (const a of p.arms) t.key(a.bone, 'rotation', [[0], [0.6, -165, 0, -8 * a.side], [1.5, -170, 0, -8 * a.side], [2.2]]); for (const j of p.jaws) t.key(j, 'rotation', [[0], [0.8, 34], [1.4, 34], [2.2]]); })),
        Object.assign({ id: 'wing_stretch', name: 'Stretch the wings', fits: p => p.wings.length > 0 }, clip(1.2, (p, t) => { for (const w of p.wings) t.key(w.bone, 'rotation', [[0], [0.3, 0, 0, -60 * w.side], [0.5, 0, 0, -54 * w.side], [0.7, 0, 0, -62 * w.side], [1.2]]); })),
        Object.assign({ id: 'tail_wag', name: 'Wag the tail', fits: p => p.tails.length > 0 }, clip(1.6, (p, t) => { for (const c of p.tailChains) c.forEach((b, i) => t.key(b, 'rotation', [[0], [0.2, 0, 24], [0.4, 0, -24], [0.6, 0, 22], [0.8, 0, -22], [1, 0, 18], [1.2, 0, -14], [1.6]].map(([q, x = 0, y = 0]) => [Math.min(q + (q && q < 1.6 ? i * 0.04 : 0), 1.6), x, y * (i ? 0.6 : 1)]))); })),
        Object.assign({ id: 'graze', name: 'Graze', fits: p => headed(p) && p.legs.length > 2 }, clip(3, (p, t) => { t.key(headOf(p), 'rotation', [[0], [0.5, 46], [0.8, 40], [1.1, 48], [1.4, 40], [1.7, 48], [2, 40], [2.4, 46], [3]]).key(headOf(p), 'position', [[0], [0.5, 0, -Math.min(p.legLength * 0.4, 5)], [2.4, 0, -Math.min(p.legLength * 0.4, 5)], [3]]); })),
        Object.assign({ id: 'scratch', name: 'Scratch', fits: p => p.legs.length > 2 && headed(p) }, clip(1.8, (p, t) => { const l = p.legs.find(q => q.row === p.rows - 1 && q.side > 0) || p.legs[p.legs.length - 1]; t.key(l.bone, 'rotation', [[0], [0.3, -70, 0, -14], [0.45, -84, 0, -14], [0.6, -66, 0, -14], [0.75, -84, 0, -14], [0.9, -66, 0, -14], [1.05, -84, 0, -14], [1.2, -66, 0, -14], [1.8]]).key(headOf(p), 'rotation', [[0], [0.3, 12, 0, -24], [1.3, 12, 0, -24], [1.8]]); }))
    ]);

    /** Styles used when a mod has no animation of its own for something. */
    const AUTO = {
        quadruped: { idle: 'breathe', walk: 'natural', run: 'gallop', swim: 'paddle', attack: 'bite', hurt: 'flinch', death: 'collapse', sit: 'sit', sleep: 'curl', fly: 'float' },
        biped: { idle: 'breathe', walk: 'natural', run: 'sprint', swim: 'crawl', attack: 'punch', hurt: 'flinch', death: 'collapse', sit: 'sit', sleep: 'side', fly: 'float' },
        bird: { idle: 'breathe', walk: 'natural', run: 'sprint', swim: 'paddle', attack: 'peck', hurt: 'flinch', death: 'collapse', sit: 'lie', sleep: 'curl', fly: 'flap' },
        insect: { idle: 'breathe', walk: 'scuttle', run: 'scramble', swim: 'paddle', attack: 'pounce', hurt: 'flinch', death: 'collapse', fly: 'flutter' },
        lizard: { idle: 'breathe', walk: 'scuttle', run: 'scramble', swim: 'fish', attack: 'bite', hurt: 'flinch', death: 'collapse', sleep: 'standing' },
        fish: { idle: 'breathe', swim: 'fish', walk: 'glide', attack: 'bite', hurt: 'flinch' },
        snake: { idle: 'breathe', walk: 'slither', swim: 'eel', attack: 'bite', hurt: 'flinch' },
        squid: { idle: 'hover', swim: 'jelly', walk: 'glide', hurt: 'shake', attack: 'spin' },
        winged: { idle: 'breathe', fly: 'flap', walk: 'glide', attack: 'bite', hurt: 'flinch', death: 'collapse' },
        blob: { idle: 'squish', walk: 'wobble', swim: 'jelly', attack: 'pounce', hurt: 'shake', fly: 'float' },
        object: {}
    };

    const find = (roleId, id) => R[roleId] && R[roleId].list.find(q => q.id === id);
    return {
        roles: R,
        profile: (geometry, hint) => new RigProfile(geometry, hint),
        /** Styles of a role that this body can do: [{ id, name }]. */
        list(roleId, profile) { return R[roleId] ? R[roleId].list.filter(q => q.fits(profile)).map(q => ({ id: q.id, name: q.name })) : []; },
        /** false for a death that replaces the game's own way of tipping a mob over. */
        falls(id) { const q = id && find('death', id); return !q || q.tip !== false; },
        /** The style used when nothing better is known, or null. */
        auto(roleId, profile) {
            const id = (AUTO[profile.kind] || {})[roleId], q = id && find(roleId, id);
            if (q && q.fits(profile)) return id;
            const other = profile.kind !== 'object' && R[roleId] && R[roleId].list.find(x => x.fits(profile));
            return other && id ? other.id : null;
        },
        /**
         * Builds a style for a body.
         * Returns { role, id, bones, loop, length, tip } or null. Loops hold Molang, one-shots hold keyframes.
         */
        build(roleId, id, profile, { speed = 1, strength = 1 } = {}) {
            const q = find(roleId, id);
            if (!q || !q.fits(profile)) return null;
            const t = new Track(q.length || null, !q.clip);
            q.make(profile, t);
            if (t.empty) return null;
            const bones = {};
            for (const name in t.bones) {
                const out = {};
                for (const ch in t.bones[name]) out[ch] = adjust(t.bones[name][ch], ch, q.clip ? speed : 1, strength);
                bones[name] = out;
            }
            for (const name of Object.keys(bones)) for (const m of profile.mates.get(name) || []) if (!bones[m]) bones[m] = bones[name];
            if (!q.clip && speed !== 1) for (const b of new Set(Object.values(bones))) for (const ch in b) b[ch] = faster(b[ch], speed);
            return { role: roleId, id, name: q.name, bones, loop: !q.clip, length: q.length ? apNum(q.length / speed) : null, tip: q.tip !== false, hold: roleId === 'death' };
        }
    };

    /** Applies strength, and for keyframes speed. */
    function adjust(value, channel, speed, strength) {
        const mul = v => {
            if (channel === 'scale') return typeof v === 'number' ? apNum(1 + (v - 1) * strength) : strength === 1 ? v : '1 + (' + v + ' - 1) * ' + apNum(strength);
            return typeof v === 'number' ? apNum(v * strength) : strength === 1 ? v : '(' + v + ') * ' + apNum(strength);
        };
        if (typeof value === 'object' && !Array.isArray(value)) {
            const out = {};
            for (const [t, f] of Object.entries(value)) out[String(apNum(t / speed)).replace(/^(-?\d+)$/, '$1.0')] = Object.assign({}, f, { post: f.post.map(mul) });
            return out;
        }
        return Array.isArray(value) ? value.map(mul) : mul(value);
    }

    /** Speeds up a looping formula by scaling the numbers its waves run on. */
    function faster(value, speed) {
        const f = v => (typeof v === 'string' ? v.replace(/(variable\.(?:age|limb_swing)) \* ([\d.]+)/g, (m, name, k) => name + ' * ' + apNum(k * speed)) : v);
        return Array.isArray(value) ? value.map(f) : f(value);
    }
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { AnimationPresets, RigProfile };
} else if (typeof self !== 'undefined') {
    self.AnimationPresets = AnimationPresets;
    self.RigProfile = RigProfile;
}
