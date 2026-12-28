/**
 * Symbolic math for the Java interpreter (js/java-vm.js).
 *
 * A number is either a plain JS number (known value) or a node (depends on game state, for example limbSwing).
 * Sums are kept as "constant + coefficient x term", so default poses cancel out exactly and every additive part of an
 * animation can be told apart. Conditions are decision diagrams (BDDs) over atoms such as "limbSwingAmount < 0.05",
 * which makes "is this branch still possible here?" an exact question.
 *
 * Trigonometry uses radians, like Java. toMolang() converts to the degrees Molang expects.
 */

const RAD = 180 / Math.PI;

/** Removes float noise: 0.6661999821 -> 0.6662. */
const tidy = x => (Number.isFinite(x) ? (Math.abs(x) < 1e-9 ? 0 : +x.toPrecision(10)) : 0);

class Sym {
    constructor() {
        this.table = new Map();
        this.nextId = 1;
        this.atoms = [];             // atom index -> node
        this.atomIndex = new Map();  // node id -> atom index
        this.T = { id: 1, v: Infinity, hi: null, lo: null };
        this.F = { id: 0, v: Infinity, hi: null, lo: null };
        this.bddTable = new Map();
        this.nextBdd = 2;
        this.iteMemo = new Map();
        this.restrictMemo = new Map();
        this.assumeMemo = new Map();
        this.maxBdd = 400000;        // moved up by budget(), so one runaway formula can't starve the next one
        this.work = 0;               // condition steps taken, a time limit that is the same on every computer
        this.maxWork = 4000000;
    }

    /** Counts one step of condition work. */
    tick() { if (++this.work > this.maxWork) throw new Error('Conditions too complex'); }

    /** Allows `extra` more condition nodes from here on. Returns a function that restores the old limit. */
    budget(extra) {
        const old = this.maxBdd, oldWork = this.maxWork;
        this.maxBdd = this.nextBdd + extra;
        this.maxWork = this.work + extra * 12;
        return () => { this.maxBdd = Math.max(old, this.nextBdd + 1000); this.maxWork = Math.max(oldWork, this.work + 10000); };
    }

    /** Frees everything remembered about conditions made after node `mark` (used after a runaway formula). */
    forget(mark) {
        for (const [k, n] of this.bddTable) if (n.id >= mark) this.bddTable.delete(k);
        this.iteMemo.clear();
        this.restrictMemo.clear();
        this.assumeMemo.clear();
    }

    // ------------------------------------------------------------------ conditions (BDD)
    mk(v, hi, lo) {
        if (hi === lo) return hi;
        const key = v + ',' + hi.id + ',' + lo.id;
        let n = this.bddTable.get(key);
        if (!n) {
            if (this.nextBdd > this.maxBdd) throw new Error('Conditions too complex');
            n = { id: this.nextBdd++, v, hi, lo };
            this.bddTable.set(key, n);
        }
        return n;
    }

    bite(f, g, h) {
        if (f === this.T) return g;
        if (f === this.F) return h;
        if (g === h) return g;
        if (g === this.T && h === this.F) return f;
        const key = f.id + ',' + g.id + ',' + h.id;
        let r = this.iteMemo.get(key);
        if (r) return r;
        this.tick();
        const v = Math.min(f.v, g.v, h.v);
        const at = (n, side) => (n.v === v ? n[side] : n);
        r = this.mk(v, this.bite(at(f, 'hi'), at(g, 'hi'), at(h, 'hi')), this.bite(at(f, 'lo'), at(g, 'lo'), at(h, 'lo')));
        this.iteMemo.set(key, r);
        return r;
    }

    and(a, b) { return a === this.F || b === this.F ? this.F : this.bite(a, b, this.F); }
    or(a, b) { return a === this.T || b === this.T ? this.T : this.bite(a, this.T, b); }
    not(a) { return this.bite(a, this.F, this.T); }

    /** Simplifies condition f, given that `care` is known to hold. */
    assume(f, care) {
        if (care === this.T || f === this.T || f === this.F || care === this.F) return f;
        if (f === care) return this.T;
        const key = f.id + ',' + care.id;
        let r = this.assumeMemo.get(key);
        if (r) return r;
        this.tick();
        const v = Math.min(f.v, care.v);
        if (care.v < f.v) r = this.assume(f, this.or(care.hi, care.lo));
        else {
            const fh = f.v === v ? f.hi : f, fl = f.v === v ? f.lo : f;
            const ch = care.v === v ? care.hi : care, cl = care.v === v ? care.lo : care;
            if (ch === this.F) r = this.assume(fl, cl);
            else if (cl === this.F) r = this.assume(fh, ch);
            else r = this.mk(v, this.assume(fh, ch), this.assume(fl, cl));
        }
        this.assumeMemo.set(key, r);
        return r;
    }

    /** Condition "node is not zero". */
    atom(node) {
        let i = this.atomIndex.get(node.id);
        if (i === undefined) {
            i = this.atoms.length;
            this.atoms.push(node);
            this.atomIndex.set(node.id, i);
        }
        return this.mk(i, this.T, this.F);
    }

    // ------------------------------------------------------------------ nodes
    node(key, make) {
        let n = this.table.get(key);
        if (!n) {
            if (this.nextId > 1500000) throw new Error('Expression too complex');
            n = make();
            n.id = this.nextId++;
            this.table.set(key, n);
        }
        return n;
    }

    /** Named input. meta is free-form (type, owner object...). */
    v(name, meta) { return this.node('v|' + name, () => ({ k: 'var', name, meta: meta || null, hc: false })); }

    /** Wraps an object so that comparisons can mention it. */
    ref(obj, label) {
        if (!obj._ref) obj._ref = this.node('r|' + this.nextId, () => ({ k: 'ref', obj, label: label || '', hc: false }));
        return obj._ref;
    }

    isNode(x) { return x !== null && typeof x === 'object' && x.k !== undefined && x.id !== undefined; }

    /** Breaks a value into [constant, [[term, coefficient]...]]. */
    parts(x) {
        if (typeof x === 'number') return [x, []];
        if (x.k === 'sum') return [x.c, x.t];
        return [0, [[x, 1]]];
    }

    sum(c, map) {
        const t = [];
        let gates = null;
        for (const [n, k] of map) {
            const kk = tidy(k);
            if (kk === 0) continue;
            if (Sym.isGate(n)) {
                gates = gates || new Map();
                const g = gates.get(n.c.id) || { c: n.c, a: 0, b: 0 };
                g.a += n.a * kk;
                g.b += n.b * kk;
                gates.set(n.c.id, g);
            } else t.push([n, kk]);
        }
        if (gates) {
            // "c ? 0.8 : 0.5" is stored as 0.5 + (c ? 0.3 : 0), and a constant that a gate cancels moves into the gate
            const list = [...gates.values()];
            for (const g of list) { c += g.b; g.a = tidy(g.a - g.b); g.b = 0; }
            c = tidy(c);
            const cancel = c !== 0 && list.find(g => g.a !== 0 && tidy(g.a + c) === 0);
            if (cancel) { cancel.b = c; cancel.a = 0; c = 0; }
            for (const g of list) if (g.a !== 0 || g.b !== 0) t.push([this.condNode(g.c, g.a, g.b), 1]);
        }
        c = tidy(c);
        if (!t.length) return c;
        if (t.length === 1 && c === 0 && t[0][1] === 1) return t[0][0];
        t.sort((a, b) => a[0].id - b[0].id);
        let key = 's|' + c, hc = false;
        for (const [n, k] of t) { key += '|' + n.id + '*' + k; hc = hc || n.hc; }
        return this.node(key, () => ({ k: 'sum', c, t, hc }));
    }

    add(a, b, scale = 1) {
        if (typeof a === 'number' && typeof b === 'number') return a + b * scale;
        const [ca, ta] = this.parts(a), [cb, tb] = this.parts(b);
        const map = new Map(ta);
        for (const [n, k] of tb) map.set(n, (map.get(n) || 0) + k * scale);
        return this.sum(ca + cb * scale, map);
    }

    sub(a, b) { return this.add(a, b, -1); }
    neg(a) { return typeof a === 'number' ? -a : this.scale(a, -1); }

    scale(a, k) {
        if (typeof a === 'number') return a * k;
        if (k === 0) return 0;
        if (k === 1) return a;
        const [c, t] = this.parts(a);
        return this.sum(c * k, new Map(t.map(([n, kk]) => [n, kk * k])));
    }

    /** Product of two terms without coefficients. */
    product(a, b) {
        // gate * x  ->  gate ? x : 0, so that a switched-off part reads as switched off
        for (const [g, x] of [[a, b], [b, a]]) {
            if (g.k === 'cond' && typeof g.a === 'number' && typeof g.b === 'number' && (g.a === 0 || g.b === 0)) {
                return this.ite(g.c, this.scale(x, g.a), this.scale(x, g.b));
            }
        }
        const f = [...(a.k === 'mul' ? a.f : [a]), ...(b.k === 'mul' ? b.f : [b])].sort((x, y) => x.id - y.id);
        return this.node('m|' + f.map(n => n.id).join(','), () => ({ k: 'mul', f, hc: f.some(n => n.hc) }));
    }

    mul(a, b) {
        if (typeof a === 'number') return this.scale(b, a);
        if (typeof b === 'number') return this.scale(a, b);
        const [ca, ta] = this.parts(a), [cb, tb] = this.parts(b);
        const sizeA = ta.length + (ca ? 1 : 0), sizeB = tb.length + (cb ? 1 : 0);
        if (sizeA * sizeB <= 9) {
            let out = ca * cb;
            for (const [n, k] of ta) if (cb) out = this.add(out, n, k * cb);
            for (const [n, k] of tb) if (ca) out = this.add(out, n, k * ca);
            for (const [n, k] of ta) for (const [m, j] of tb) out = this.add(out, this.product(n, m), k * j);
            return out;
        }
        const wrap = x => (x.k === 'sum' ? this.node('g|' + x.id, () => ({ k: 'fn', n: 'id', a: [x], hc: x.hc })) : x);
        return this.product(wrap(a), wrap(b));
    }

    div(a, b) {
        if (typeof b === 'number') return b === 0 ? 0 : this.scale(a, 1 / b);
        if (typeof a === 'number' && a === 0) return 0;
        if (a === b) return 1;
        return this.mul(a, this.fn('inv', b));
    }

    /** Function call with constant folding. Unknown names stay as opaque functions. */
    fn(name, ...args) {
        if (args.every(a => typeof a === 'number')) {
            const f = Sym.FUNCTIONS[name];
            if (f) return tidy(f(...args));
        }
        if (name === 'cos' || name === 'sin') {
            // a phase of half a turn is a sign: cos(x + PI) = -cos(x)
            const [c, t] = this.parts(args[0]);
            const half = Math.round(c / Math.PI);
            if (t.length && half !== 0 && Math.abs(c - half * Math.PI) < 2e-4) {
                const r = this.fn(name, this.sum(0, new Map(t)));
                return half % 2 ? this.neg(r) : r;
            }
        }
        if (name === 'sin') {
            const [c, t] = this.parts(args[0]);
            if (c === 0 && t.length && t.every(([, k]) => k < 0)) return this.neg(this.fn('sin', this.neg(args[0])));
        }
        if (name === 'cos' || name === 'abs') {
            const [c, t] = this.parts(args[0]);
            if (t.length && t.every(([, k]) => k < 0)) args[0] = this.neg(args[0]);
            else if (t.length && t[0][1] < 0 && c === 0) args[0] = this.neg(args[0]);
        }
        if ((name === 'min' || name === 'max') && args[0] === args[1]) return args[0];
        if (name === 'sqrt' && typeof args[0] === 'object') {
            // the length of a vector with one unknown side: sqrt(k * x * x) = sqrt(k) * |x|
            const [c, t] = this.parts(args[0]);
            if (c === 0 && t.length === 1 && t[0][1] > 0 && t[0][0].k === 'mul' && t[0][0].f.length === 2 && t[0][0].f[0] === t[0][0].f[1]) return this.scale(this.fn('abs', t[0][0].f[0]), Math.sqrt(t[0][1]));
        }
        if (name === 'abs' && args[0].k === 'var' && /^query\.(ground_speed|modified_move_speed)$/.test(args[0].name)) return args[0];
        if (name === 'clamp' && typeof args[1] === 'number' && args[1] === args[2]) return args[1];
        if (name === 'trunc' || name === 'floor' || name === 'ceil' || name === 'round') {
            if (args[0].k === 'fn' && ['trunc', 'floor', 'ceil', 'round'].includes(args[0].n)) return args[0];
            const choice = this.asChoice(args[0]);
            if (choice && typeof choice[1] === 'number' && typeof choice[2] === 'number') return this.ite(choice[0], this.fn(name, choice[1]), this.fn(name, choice[2]));
        }
        const key = 'f|' + name + '|' + args.map(a => (typeof a === 'number' ? '#' + a : a.id)).join(',');
        return this.node(key, () => ({ k: 'fn', n: name, a: args, hc: args.some(a => typeof a === 'object' && a.hc) }));
    }

    // ------------------------------------------------------------------ comparisons
    condNode(c, a, b) {
        const id = x => (typeof x === 'number' ? '#' + x : x.id);
        return this.node('?|' + c.id + '|' + id(a) + '|' + id(b), () => ({ k: 'cond', c, a, b, hc: true }));
    }

    /** Reads "condition ? number : number" (also with a constant added) as [condition, a, b]; null for anything else. */
    asChoice(x) {
        if (typeof x !== 'object') return null;
        if (x.k === 'cond') return [x.c, x.a, x.b];
        if (x.k === 'sum' && x.t.length === 1 && Sym.isGate(x.t[0][0])) return [x.t[0][0].c, x.c + x.t[0][0].a, x.c + x.t[0][0].b];
        return null;
    }

    /** Condition "a op b" for op in < <= > >= == != */
    cmp(op, a, b) {
        if (typeof a === 'number' && typeof b === 'number') {
            const r = op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : op === '>=' ? a >= b : op === '==' ? a === b : a !== b;
            return r ? this.T : this.F;
        }
        if (op === '>') return this.cmp('<', b, a);
        if (op === '>=') return this.not(this.cmp('<', a, b));
        if (op === '<=') return this.not(this.cmp('<', b, a));
        if (op === '!=') return this.not(this.cmp('==', a, b));
        // a choice between a few values is compared branch by branch
        for (const [x, y, flip] of [[a, b, false], [b, a, true]]) {
            const choice = this.asChoice(x);
            if (choice && (typeof y === 'number' || (typeof choice[1] === 'number' && typeof choice[2] === 'number'))) {
                const side = z => (flip ? this.cmp(op, y, z) : this.cmp(op, z, y));
                return this.bite(choice[0], side(choice[1]), side(choice[2]));
            }
        }
        if (a === b) return op === '==' ? this.T : this.F;
        if (op === '==') {
            if (b === 0 && a.k === 'var' && a.meta && a.meta.bool) return this.not(this.atom(a));
            if (b === 1 && a.k === 'var' && a.meta && a.meta.bool) return this.atom(a);
            if (typeof a === 'number' || (typeof b === 'object' && b.id < a.id)) [a, b] = [b, a];
        }
        const id = x => (typeof x === 'number' ? '#' + tidy(x) : x.id);
        return this.atom(this.node('c|' + op + '|' + id(a) + '|' + id(b), () => ({ k: 'cmp', op, a, b, hc: false })));
    }

    /** Condition "value is not zero" (Java booleans are ints). */
    truth(x) {
        if (typeof x === 'number') return x ? this.T : this.F;
        const choice = this.asChoice(x);
        if (choice) return this.bite(choice[0], this.truth(choice[1]), this.truth(choice[2]));
        if (x.k === 'var' && x.meta && x.meta.bool) return this.atom(x);
        return this.cmp('!=', x, 0);
    }

    bool(c) { return this.ite(c, 1, 0); }

    /** Value that is a when c holds, otherwise b. */
    ite(c, a, b) {
        if (c === this.T || a === b) return a;
        if (c === this.F) return b;
        a = this.restrict(a, c);
        b = this.restrict(b, this.not(c));
        if (a === b) return a;
        const [ca, ta] = this.parts(a), [cb, tb] = this.parts(b);
        if ((ca !== 0 && ca === cb) || (ta.length && tb.length)) {
            const other = new Map(tb), common = new Map(), ra = new Map(), rb = new Map(tb);
            for (const [n, k] of ta) {
                if (other.get(n) === k) { common.set(n, k); rb.delete(n); } else ra.set(n, k);
            }
            const sameC = ca !== 0 && ca === cb;
            if (common.size || sameC) {
                return this.add(this.sum(sameC ? ca : 0, common), this.ite(c, this.sum(sameC ? 0 : ca, ra), this.sum(sameC ? 0 : cb, rb)));
            }
        }
        if (typeof b === 'object' && b.k === 'cond') {
            if (b.a === a) return this.ite(this.or(c, b.c), a, b.b);
            if (b.b === a) return this.ite(this.or(c, this.not(b.c)), a, b.a);
        }
        if (typeof a === 'object' && a.k === 'cond') {
            if (a.b === b) return this.ite(this.and(c, a.c), a.a, b);
            if (a.a === b) return this.ite(this.and(c, this.not(a.c)), a.b, b);
        }
        const nc = this.not(c);
        if (nc.id < c.id) { c = nc; [a, b] = [b, a]; }
        const node = this.condNode(c, a, b);
        return Sym.isGate(node) ? this.sum(0, new Map([[node, 1]])) : node;
    }

    /** Simplifies a value, given that `path` is known to hold. */
    restrict(x, path) {
        if (typeof x !== 'object' || x === null || !x.hc || path === this.T || path === this.F) return x;
        const key = x.id + ',' + path.id;
        let r = this.restrictMemo.get(key);
        if (r !== undefined) return r;
        if (x.k === 'cond') {
            const pa = this.and(path, x.c), pb = this.and(path, this.not(x.c));
            if (pa === this.F) r = this.restrict(x.b, path);
            else if (pb === this.F) r = this.restrict(x.a, path);
            else {
                const a = this.restrict(x.a, pa), b = this.restrict(x.b, pb), c = this.assume(x.c, path);
                r = a === x.a && b === x.b && c === x.c ? x : this.rebuildCond(c, a, b);
            }
        } else r = this.mapChildren(x, y => this.restrict(y, path));
        this.restrictMemo.set(key, r);
        return r;
    }

    rebuildCond(c, a, b) { return c === this.T ? a : c === this.F ? b : a === b ? a : this.ite(c, a, b); }

    mapChildren(x, f) {
        if (x.k === 'sum') {
            let out = x.c;
            for (const [n, k] of x.t) out = this.add(out, f(n), k);
            return out;
        }
        if (x.k === 'mul') return x.f.map(f).reduce((a, b) => this.mul(a, b));
        if (x.k === 'fn') {
            if (x.n === 'id') return f(x.a[0]);
            return this.fn(x.n, ...x.a.map(y => (typeof y === 'number' ? y : f(y))));
        }
        return x;
    }

    /**
     * Replaces inputs: f(varNode) returns a new value, or undefined to keep it. Conditions are rebuilt too.
     * f.objects(node), when given, answers comparisons between objects.
     */
    substitute(x, f, memo = new Map()) {
        const value = y => {
            if (typeof y === 'number') return y;
            if (memo.has(y.id)) return memo.get(y.id);
            let r;
            if (y.k === 'var') { r = f(y); if (r === undefined) r = y; }
            else if (y.k === 'cond') r = this.rebuildCond(cond(y.c), value(y.a), value(y.b));
            else if (y.k === 'cmp') r = this.bool(this.cmp(y.op, value(y.a), value(y.b)));
            else if (y.k === 'ref') r = y;
            else r = this.mapChildren(y, value);
            memo.set(y.id, r);
            return r;
        };
        const cmemo = memo.conditions || (memo.conditions = new Map());
        const cond = c => {
            if (c === this.T || c === this.F) return c;
            if (cmemo.has(c.id)) return cmemo.get(c.id);
            const atom = this.atoms[c.v];
            const objects = atom.k === 'cmp' && f.objects && (atom.a.k === 'ref' || atom.b.k === 'ref');
            const a = objects ? f.objects(atom) : atom.k === 'cmp' ? this.cmp(atom.op, value(atom.a), value(atom.b)) : this.truth(value(atom));
            const r = this.bite(a, cond(c.hi), cond(c.lo));
            cmemo.set(c.id, r);
            return r;
        };
        return typeof x === 'object' && x !== null && x.k === undefined ? cond(x) : value(x);
    }

    /** Set of variable nodes a value (or condition) depends on. */
    vars(x, out = new Set(), seen = new Set()) {
        const cond = c => {
            if (!c || c === this.T || c === this.F || seen.has('b' + c.id)) return;
            seen.add('b' + c.id);
            value(this.atoms[c.v]);
            cond(c.hi); cond(c.lo);
        };
        const value = y => {
            if (typeof y !== 'object' || y === null || seen.has(y.id)) return;
            seen.add(y.id);
            if (y.k === 'var') out.add(y);
            else if (y.k === 'sum') y.t.forEach(([n]) => value(n));
            else if (y.k === 'mul') y.f.forEach(value);
            else if (y.k === 'fn') y.a.forEach(value);
            else if (y.k === 'cond') { cond(y.c); value(y.a); value(y.b); }
            else if (y.k === 'cmp') { value(y.a); value(y.b); }
        };
        if (typeof x === 'object' && x !== null && x.k === undefined) cond(x); else value(x);
        return out;
    }

    /** Number of nodes, counting repeats: how long the printed formula gets. */
    size(x, memo = new Map()) {
        const cond = c => {
            if (c === this.T || c === this.F) return 0;
            const key = 'b' + c.id;
            if (!memo.has(key)) memo.set(key, value(this.atoms[c.v]) + cond(c.hi) + cond(c.lo));
            return memo.get(key);
        };
        const value = y => {
            if (typeof y !== 'object') return 1;
            if (memo.has(y.id)) return memo.get(y.id);
            let n = 1;
            if (y.k === 'sum') for (const [t] of y.t) n += 1 + value(t);
            else if (y.k === 'mul') for (const t of y.f) n += value(t);
            else if (y.k === 'fn') for (const t of y.a) n += value(t);
            else if (y.k === 'cond') n += cond(y.c) + value(y.a) + value(y.b);
            else if (y.k === 'cmp') n += value(y.a) + value(y.b);
            memo.set(y.id, n);
            return n;
        };
        return value(x);
    }

    // ------------------------------------------------------------------ numeric evaluation
    /** Numeric value with env(varNode) -> number. */
    evaluate(x, env) {
        const memo = new Map();
        const cond = c => {
            while (c !== this.T && c !== this.F) c = value(this.atoms[c.v]) ? c.hi : c.lo;
            return c === this.T;
        };
        const value = y => {
            if (typeof y === 'number') return y;
            let r = memo.get(y.id);
            if (r !== undefined) return r;
            if (y.k === 'var') r = +env(y) || 0;
            else if (y.k === 'sum') { r = y.c; for (const [n, k] of y.t) r += k * value(n); }
            else if (y.k === 'mul') { r = 1; for (const n of y.f) r *= value(n); }
            else if (y.k === 'cond') r = cond(y.c) ? value(y.a) : value(y.b);
            else if (y.k === 'cmp') { const a = value(y.a), b = value(y.b); r = (y.op === '<' ? a < b : a === b) ? 1 : 0; }
            else if (y.k === 'fn') { const f = Sym.FUNCTIONS[y.n]; r = f ? f(...y.a.map(value)) : 0; }
            else r = 0;
            if (!Number.isFinite(r)) r = 0;
            memo.set(y.id, r);
            return r;
        };
        return typeof x === 'object' && x !== null && x.k === undefined ? (cond(x) ? 1 : 0) : value(x);
    }

    // ------------------------------------------------------------------ Molang output
    /**
     * Prints a value as Molang. name(varNode) -> Molang text for an input.
     * The result is a number when the value is constant. alias: node id -> variable that already holds that node.
     */
    toMolang(x, name, alias) {
        const num = n => Sym.format(n);
        const P = { cond: 0, or: 1, and: 2, cmp: 3, add: 4, mul: 5, unary: 6, atom: 7 };
        const wrap = ([s, p], min) => (p < min ? '(' + s + ')' : s);
        const cond = c => {
            if (c === this.T) return ['1', P.atom];
            if (c === this.F) return ['0', P.atom];
            const atom = this.atoms[c.v];
            const yes = () => (atom.k === 'cmp' ? compare(atom, false) : value(atom));
            const no = () => (atom.k === 'cmp' ? compare(atom, true) : ['!' + wrap(value(atom), P.unary), P.unary]);
            if (c.hi === this.T && c.lo === this.F) return yes();
            if (c.hi === this.F && c.lo === this.T) return no();
            const and = (a, b) => [wrap(a, P.and) + ' && ' + wrap(b, P.and), P.and];
            const or = (a, b) => [wrap(a, P.or) + ' || ' + wrap(b, P.or), P.or];
            if (c.lo === this.F) return and(yes(), cond(c.hi));
            if (c.hi === this.F) return and(no(), cond(c.lo));
            if (c.hi === this.T) return or(yes(), cond(c.lo));
            if (c.lo === this.T) return or(no(), cond(c.hi));
            return ['(' + wrap(yes(), P.or) + ' ? ' + wrap(cond(c.hi), P.or) + ' : ' + wrap(cond(c.lo), P.or) + ')', P.atom];
        };
        const compare = (a, negate) => {
            const op = a.op === '<' ? (negate ? '>=' : '<') : (negate ? '!=' : '==');
            // "0.05 < x" reads better as "x > 0.05"
            if (typeof a.a === 'number' && a.op === '<') return [wrap(value(a.b), P.add) + (negate ? ' <= ' : ' > ') + num(a.a), P.cmp];
            return [wrap(value(a.a), P.add) + ' ' + op + ' ' + wrap(value(a.b), P.add), P.cmp];
        };
        const degrees = y => this.scale(y, RAD);
        const FN = {
            cos: a => 'math.cos(' + value(degrees(a))[0] + ')',
            sin: a => 'math.sin(' + value(degrees(a))[0] + ')',
            tan: a => { const d = value(degrees(a))[0]; return '(math.sin(' + d + ') / math.cos(' + d + '))'; },
            asin: a => '(math.asin(' + value(a)[0] + ') * 0.0174533)',
            acos: a => '(math.acos(' + value(a)[0] + ') * 0.0174533)',
            atan: a => '(math.atan(' + value(a)[0] + ') * 0.0174533)',
            atan2: (a, b) => '(math.atan2(' + value(a)[0] + ', ' + value(b)[0] + ') * 0.0174533)',
            inv: a => '(1 / ' + wrap(value(a), P.unary) + ')',
            id: a => '(' + value(a)[0] + ')',
            clamp: (a, b, c) => 'math.clamp(' + value(a)[0] + ', ' + value(b)[0] + ', ' + value(c)[0] + ')',
            signum: a => { const s = wrap(value(a), P.add); return '(' + s + ' > 0 ? 1 : (' + s + ' < 0 ? -1 : 0))'; },
            log: a => 'math.ln(' + value(a)[0] + ')',
            mod: (a, b) => 'math.mod(' + value(a)[0] + ', ' + value(b)[0] + ')'
        };
        const value = y => {
            if (typeof y === 'number') return [num(y), y < 0 ? P.unary : P.atom];
            if (alias && alias.has(y.id)) return [alias.get(y.id), P.atom];
            switch (y.k) {
                case 'var': { const s = String(name(y)); return [s, /^[\w.]+(\([^()]*\))?$/.test(s) ? P.atom : P.cond]; }
                case 'sum': {
                    let s = '';
                    const terms = [...y.t];
                    for (const [n, k] of terms) {
                        const body = wrap(value(n), P.mul);
                        const mag = Math.abs(k), sign = k < 0 ? '-' : '+';
                        const text = num(mag) === '1' ? body : body + ' * ' + num(mag);
                        if (num(mag) === '0') continue;
                        s += s ? ' ' + sign + ' ' + text : (sign === '-' ? '-' + (num(mag) === '1' ? wrap(value(n), P.unary) : text) : text);
                    }
                    if (num(y.c) !== '0' || !s) s += s ? (y.c < 0 ? ' - ' : ' + ') + num(Math.abs(y.c)) : num(y.c);
                    return [s, y.t.length === 1 && num(y.c) === '0' ? P.mul : P.add];
                }
                case 'mul': return [y.f.map(n => wrap(value(n), P.mul)).join(' * '), P.mul];
                case 'cond': return ['(' + wrap(cond(y.c), P.or) + ' ? ' + wrap(value(y.a), P.or) + ' : ' + wrap(value(y.b), P.or) + ')', P.atom];
                case 'cmp': return ['(' + compare(y, false)[0] + ')', P.atom];
                case 'fn': {
                    if (FN[y.n]) return [FN[y.n](...y.a), P.atom];
                    if (Sym.MOLANG_FUNCTIONS.has(y.n)) return ['math.' + y.n + '(' + y.a.map(z => value(z)[0]).join(', ') + ')', P.atom];
                    return ['0', P.atom];
                }
            }
            return ['0', P.atom];
        };
        if (typeof x === 'number') return +Sym.format(x);
        const text = x.k === undefined ? cond(x)[0] : value(x)[0];
        return /^-?\d+(\.\d+)?$/.test(text) ? +text : text;
    }

    static isGate(n) { return n.k === 'cond' && typeof n.a === 'number' && typeof n.b === 'number'; }

    /** Number formatting Molang accepts: no exponent, at most 5 decimals (more for tiny factors). */
    static format(n) {
        if (!Number.isFinite(n)) return '0';
        const a = Math.abs(n);
        let s = n.toFixed(a >= 100 ? 3 : a >= 1 ? 4 : a >= 0.01 ? 5 : 7);
        if (s.includes('.')) s = s.replace(/\.?0+$/, '');
        return s === '-0' || s === '' ? '0' : s;
    }
}

Sym.MOLANG_FUNCTIONS = new Set(['abs', 'min', 'max', 'sqrt', 'pow', 'exp', 'floor', 'ceil', 'round', 'trunc']);

Sym.FUNCTIONS = {
    cos: Math.cos, sin: Math.sin, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
    abs: Math.abs, min: Math.min, max: Math.max, sqrt: x => Math.sqrt(Math.max(0, x)), pow: Math.pow, exp: Math.exp, log: Math.log,
    floor: Math.floor, ceil: Math.ceil, round: Math.round, trunc: Math.trunc, signum: Math.sign,
    clamp: (x, a, b) => Math.min(Math.max(x, a), b),
    mod: (a, b) => (b ? a % b : 0),
    inv: x => (x ? 1 / x : 0),
    id: x => x
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { Sym, RAD };
} else if (typeof self !== 'undefined') {
    self.Sym = Sym;
}
