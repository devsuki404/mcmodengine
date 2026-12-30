/**
 * Symbolic Java interpreter.
 *
 * Runs the methods of a compiled mod the way a JVM would, except that anything only known in game (limb swing, whether
 * an entity is sitting, ...) is a symbol. When a branch depends on a symbol both sides are executed, and the results are
 * merged into "condition ? a : b". The outcome is an exact formula for whatever the code computes: bone rotations,
 * texture choice, model scale, attributes.
 *
 * This file is the machine plus the parts of the Java library mods use while building models. Everything that knows
 * about Minecraft lives in js/java-minecraft.js.
 *
 * Nothing from the mod is ever executed natively: this is a plain interpreter with a step limit.
 */

/* global JavaClass, JavaNames, Sym */
const VM_DEPS = (typeof module !== 'undefined' && module.exports)
    ? { JavaClass: require('./java-class.js').JavaClass, JavaNames: require('./java-names.js').JavaNames, Sym: require('./sym-expr.js').Sym }
    : { JavaClass, JavaNames, Sym };

/** Second stack slot of a long or double. */
const FILL = { fill: true };
/** A stand-in's own method: "valueOf" and friends must not find JavaScript's. */
const own = (group, name) => (group[name] !== Object.prototype[name] ? group[name] : undefined);

class JObj {
    constructor(id, cls, kind) {
        this.id = id;
        this.cls = cls;            // internal class name
        this.kind = kind || '';    // what the native code knows it to be ("list", "part", "entity"...)
        this.f = Object.create(null);
        this.label = '';           // readable origin, used to name symbols
        this._ref = null;
    }
}

/** Object that depends on a condition. */
class Sel {
    constructor(c, a, b) { this.c = c; this.a = a; this.b = b; }
}

/** Raised when a method runs too long; whatever was computed so far stays valid. */
class VMStop extends Error {}

class JavaVM {
    constructor(program) {
        this.program = program;
        this.S = new VM_DEPS.Sym();
        this.names = VM_DEPS.JavaNames;
        this.nextObj = 1;
        this.statics = new Map();      // class -> field values
        this.initialised = new Set();  // classes whose <clinit> ran
        this.constants = new Map();    // interned external constants and unknown results
        this.classRefs = new Map();
        this.natives = { kind: {}, cls: {}, init: {}, statics: {} };
        this.intercept = null;         // (self, method, ref, args, path) -> value | undefined
        this.steps = 0;
        this.limit = 2000000;
        this.depth = 0;
        this.undo = null;
        this.unknownCalls = new Map();
        JavaVM.installLibrary(this.natives);
    }

    // ------------------------------------------------------------------ values
    alloc(cls, kind) { return new JObj(this.nextObj++, cls, kind); }
    make(kind, payload, cls) { return Object.assign(this.alloc(cls || '#' + kind, kind), payload); }
    list(items) { return this.make('list', { items: items || [] }, 'java/util/ArrayList'); }
    array(items, type) { return this.make('arr', { items, type: type || 'Ljava/lang/Object;' }, '[' + (type || 'Ljava/lang/Object;')); }
    classRef(name) {
        let c = this.classRefs.get(name);
        if (!c) { c = this.make('class', { name, label: name.split('/').pop() }, 'java/lang/Class'); this.classRefs.set(name, c); }
        return c;
    }

    isNum(x) { return typeof x === 'number' || (x !== null && typeof x === 'object' && x.k !== undefined); }

    zero(desc) { return 'ZBCSIJFD'.includes(desc[0]) ? 0 : null; }

    /** Value that is a when c holds, otherwise b: works for numbers, strings and objects. */
    merge(c, a, b) {
        const S = this.S;
        if (c === S.T || a === b) return a;
        if (c === S.F) return b;
        if (a === FILL || b === FILL) return FILL;
        if (a === undefined) return b;
        if (b === undefined) return a;
        if (a && a.cmp3) a = this.sign(a);
        if (b && b.cmp3) b = this.sign(b);
        const na = this.isNum(a), nb = this.isNum(b);
        if (na && nb) return S.ite(c, a, b);
        if (na !== nb && (na ? b === null : a === null)) return na ? a : b;
        if (a instanceof Sel) a = this.pick(a, c);
        if (b instanceof Sel) b = this.pick(b, S.not(c));
        if (a === b) return a;
        if (b instanceof Sel && b.a === a) return this.merge(S.or(c, b.c), a, b.b);
        if (b instanceof Sel && b.b === a) return this.merge(S.or(c, S.not(b.c)), a, b.a);
        return new Sel(c, a, b);
    }

    /** Simplifies a value under a path condition. */
    pick(x, path) {
        if (typeof x !== 'object' || x === null) return x;
        const S = this.S;
        if (x instanceof Sel) {
            if (path === S.T || path === S.F) return x;
            if (S.and(path, x.c) === S.F) return this.pick(x.b, path);
            if (S.and(path, S.not(x.c)) === S.F) return this.pick(x.a, path);
            return x;
        }
        return x.k !== undefined && x.hc ? S.restrict(x, path) : x;
    }

    /** Applies f to every possible object behind a value: f(object, path) -> value. */
    each(x, path, f) {
        if (!(x instanceof Sel)) return f(x, path);
        const S = this.S;
        const pa = S.and(path, x.c), pb = S.and(path, S.not(x.c));
        if (pa === S.F) return this.each(x.b, pb, f);
        if (pb === S.F) return this.each(x.a, pa, f);
        const a = this.each(x.a, pa, f), b = this.each(x.b, pb, f);
        return this.merge(x.c, a, b);
    }

    sign(c) {
        const S = this.S;
        return S.ite(S.cmp('<', c.a, c.b), -1, S.ite(S.cmp('==', c.a, c.b), 0, 1));
    }

    /** Condition "int value op 0" for a stack value (also handles the result of fcmpl, lcmp...). */
    test(op, x) {
        if (x && x.cmp3) return this.S.cmp(op, x.a, x.b);
        if (x instanceof Sel || !this.isNum(x)) return this.S.F;
        if (op === '!=') return this.S.truth(x);
        if (op === '==') return this.S.not(this.S.truth(x));
        return this.S.cmp(op, x, 0);
    }

    label(x) {
        if (typeof x === 'number' || typeof x === 'string') return String(x);
        if (x === null || x === undefined) return 'null';
        if (x instanceof Sel) return this.label(x.a) + '|' + this.label(x.b);
        if (x.k !== undefined) return x.k === 'var' ? x.name : '#' + x.id;
        return x.label || (x.kind === 'str' ? x.parts.map(p => this.label(p)).join('') : x.kind + x.id);
    }

    /** Condition "a and b are the same reference". */
    same(a, b) {
        const S = this.S;
        if (a instanceof Sel) return S.bite(a.c, this.same(a.a, b), this.same(a.b, b));
        if (b instanceof Sel) return S.bite(b.c, this.same(a, b.a), this.same(a, b.b));
        if (this.isNum(a) && this.isNum(b)) return S.cmp('==', a, b);
        if (a === b) return S.T;
        if (a === undefined) a = null;
        if (b === undefined) b = null;
        if (a === null || b === null) {
            const o = a === null ? b : a;
            if (o === null) return S.T;
            if (o instanceof JObj && o.maybeNull) return S.not(S.atom(S.v(this.label(o) + ' exists', { bool: true, exists: o })));
            return S.F;
        }
        if (typeof a === 'string' && typeof b === 'string') return a === b ? S.T : S.F;
        // the item in the player's hand compared with a known one: remember which
        const stack = a instanceof JObj && a.kind === 'stackitem' ? b : b instanceof JObj && b.kind === 'stackitem' ? a : null;
        if (stack instanceof JObj) return S.truth(S.v('stack is ' + (stack.label || stack.kind + stack.id), { bool: true, item: stack }));
        const open = x => x instanceof JObj && (x.kind === 'opaque' || x.kind === 'str');
        if (!open(a) && !open(b)) return S.F;
        const ref = x => (typeof x === 'string' ? S.ref(this.constantObject('string', x)) : this.isNum(x) ? x : S.ref(x, this.label(x)));
        return S.cmp('==', ref(a), ref(b));
    }

    constantObject(owner, name, cls) {
        const key = owner + '.' + name;
        let o = this.constants.get(key);
        if (!o) { o = this.make('ext', { owner, name, label: key }, cls || owner); this.constants.set(key, o); }
        return o;
    }

    /** Result of something this interpreter knows nothing about. The same question always gets the same answer. */
    unknown(desc, label, cls) {
        const t = desc[0];
        if (t === 'V') return undefined;
        if (t === 'Z') return this.S.v(label, { bool: true });
        if ('BCSIJFD'.includes(t)) return this.S.v(label);
        if (desc === 'Ljava/lang/String;') return this.internObject('str:' + label, () => this.make('str', { parts: [this.S.v(label)], label }, 'java/lang/String'));
        const type = t === 'L' ? desc.slice(1, -1) : desc;
        return this.internObject('obj:' + label, () => {
            if (t === '[') return this.make('arr', { items: [], type: desc.slice(1), label }, desc);
            return this.make('opaque', { label, maybeNull: true, sym: true }, cls || type);
        });
    }

    internObject(key, create) {
        let o = this.constants.get(key);
        if (!o) { o = create(); this.constants.set(key, o); }
        return o;
    }

    str(...parts) {
        const flat = [];
        for (let p of parts) {
            if (p === undefined) p = null;
            if (p instanceof JObj && p.kind === 'str') flat.push(...p.parts);
            else flat.push(p);
        }
        const out = [];
        for (const p of flat) {
            const s = typeof p === 'string' ? p : typeof p === 'number' ? String(p) : p === null ? 'null'
                : p instanceof JObj && p.kind === 'enum' ? String(p.f.$name) : p instanceof JObj && p.kind === 'id' && typeof p.path === 'string' ? p.ns + ':' + p.path : null;
            if (s === null) out.push(p);
            else if (typeof out[out.length - 1] === 'string') out[out.length - 1] += s;
            else out.push(s);
        }
        if (!out.length) return '';
        if (out.length === 1 && typeof out[0] === 'string') return out[0];
        return this.make('str', { parts: out }, 'java/lang/String');
    }

    // ------------------------------------------------------------------ fields
    isModField(cls, name) { return !!this.program.fieldOwner(cls, name); }

    /** Name a field is stored under: official names for fields declared outside the mod. */
    fieldKey(obj, ref) {
        if (this.isModField(ref.owner, ref.name)) return ref.name;
        return obj && obj.kind === 'part' ? this.names.partField(ref.name) : this.names.field(ref.name);
    }

    getField(obj, ref, path) {
        if (obj instanceof Sel) return this.each(obj, path, (o, p) => this.getField(o, ref, p));
        if (!(obj instanceof JObj)) return this.unknown(ref.desc, 'null.' + ref.name);
        const key = this.fieldKey(obj, ref);
        let v = obj.f[key];
        if (v === undefined) v = this.missingField(obj, key, ref.desc);
        return this.pick(v, path);
    }

    missingField(obj, key, desc) {
        if (obj.readField) { const v = obj.readField(key, desc); if (v !== undefined) return v; }
        if (obj.sym) {
            const v = this.unknown(desc, (obj.label || obj.kind) + '.' + key);
            if (v instanceof JObj) obj.f[key] = v;
            return v;
        }
        return this.zero(desc);
    }

    putField(obj, ref, value, path) {
        // an AnimationState is known by the field it lives in
        if (value instanceof JObj && value.kind === 'animstate' && !value.name) value.name = ref.name;
        if (obj instanceof Sel) return this.each(obj, path, (o, p) => { this.putField(o, ref, value, p); return undefined; });
        if (!(obj instanceof JObj)) return undefined;
        const key = this.fieldKey(obj, ref);
        this.setKey(obj, key, value, path, ref.desc);
        return undefined;
    }

    setKey(obj, key, value, path, desc) {
        const had = key in obj.f, old = obj.f[key];
        if (this.undo) this.undo.push(() => { if (had) obj.f[key] = old; else delete obj.f[key]; });
        if (path === this.S.T) { obj.f[key] = value; return; }
        obj.f[key] = this.merge(path, value, old === undefined ? this.missingField(obj, key, desc || 'F') : old);
    }

    staticsOf(cls) {
        let s = this.statics.get(cls);
        if (!s) { s = Object.create(null); this.statics.set(cls, s); }
        return s;
    }

    /** Runs a class initialiser once. */
    ensureInit(cls) {
        if (this.initialised.has(cls)) return;
        this.initialised.add(cls);
        const c = this.program.get(cls);
        if (!c) return;
        if (c.superName && this.program.has(c.superName)) this.ensureInit(c.superName);
        const s = this.staticsOf(cls);
        for (const f of c.fields) if (f.access & 8 && f.constant !== undefined) s[f.name] = typeof f.constant === 'number' && f.desc === 'F' ? JavaVM.float(f.constant) : f.constant;
        const m = c.method('<clinit>', '()V');
        if (!m) return;
        const undo = this.undo;
        this.undo = null;
        try { this.run(m, [], this.S.T); } catch (e) { if (!(e instanceof VMStop)) this.fail(e, cls + '.<clinit>'); else throw e; } finally { this.undo = undo; }
    }

    getStatic(ref) {
        const owner = this.program.fieldOwner(ref.owner, ref.name);
        if (owner) {
            this.ensureInit(owner);
            const v = this.staticsOf(owner)[ref.name];
            if (v !== undefined) return v;
            return this.zero(ref.desc);
        }
        const cls = this.names.cls(this.program.externalSuper(ref.owner)), name = this.names.field(ref.name);
        const group = this.natives.statics[cls];
        if (group) {
            const v = typeof group === 'function' ? group(this, name, ref) : group[name];
            if (v !== undefined) return typeof v === 'function' ? v(this) : v;
        }
        if (!/^[L[]/.test(ref.desc)) return this.unknown(ref.desc, cls + '.' + name);
        return this.constantObject(cls, name, ref.desc[0] === 'L' ? ref.desc.slice(1, -1) : ref.desc);
    }

    putStatic(ref, value, path) {
        const owner = this.program.fieldOwner(ref.owner, ref.name);
        if (!owner) return;
        const s = this.staticsOf(owner);
        if (value instanceof JObj && !value.name && value.kind !== 'str') {
            value.name = ref.name;
            value.home = owner;
            if (!value.label) value.label = owner.split('/').pop() + '.' + ref.name;
        }
        s[ref.name] = path === this.S.T || s[ref.name] === undefined ? value : this.merge(path, value, s[ref.name]);
    }

    // ------------------------------------------------------------------ calls
    /** Calls a method by reference. args include the receiver for instance methods. */
    call(kind, ref, args, path) {
        const S = this.S;
        if (path === S.F) return undefined;
        const isStatic = kind === 'static';
        if (!isStatic && args[0] instanceof Sel) {
            return this.each(args[0], path, (o, p) => this.call(kind, ref, [o, ...args.slice(1)], p));
        }
        const self = isStatic ? null : args[0];
        let m = null;
        if (isStatic || kind === 'special') m = this.program.resolveMethod(ref.owner, ref.name, ref.desc);
        else if (self instanceof JObj && self.kind !== 'fn') {
            const start = self.cls && this.program.has(self.cls) ? self.cls : ref.owner;
            m = this.program.resolveMethod(start, ref.name, ref.desc);
            // an unknown object typed as a base class or interface: fall back to the declared owner
            if ((!m || !m.codeAt) && start !== ref.owner) { const n = this.program.resolveMethod(ref.owner, ref.name, ref.desc); if (n && n.codeAt) m = n; }
        }
        // a mod's own subclass of a class the converter plays itself (AnimationState with a fade, ...)
        if (m && m.codeAt && self instanceof JObj && this.natives.replaced && this.natives.replaced[self.kind]) {
            const v = this.natives.replaced[self.kind](this, self, m, args.slice(1), path, ref);
            if (v !== JavaVM.PASS) return v;
        }
        if (m && m.codeAt) {
            if (this.intercept) {
                const v = this.intercept(self, m, ref, args, path, kind);
                if (v !== undefined) return v === JavaVM.VOID ? undefined : v;
            }
            if (isStatic) this.ensureInit(m.cls.name);
            if (!isStatic && (self === null || self === undefined)) return this.unknownResult(ref, args);
            return this.run(m, args, path);
        }
        try {
            return this.callNative(kind, ref, self, args, path);
        } catch (e) {
            if (e instanceof VMStop) throw e;
            this.fail(e, ref.owner + '.' + ref.name);
            return this.unknownResult(ref, args);
        }
    }

    callNative(kind, ref, self, args, path) {
        const N = this.natives;
        const rest = self === null && kind === 'static' ? args : args.slice(1);
        const external = this.program.externalSuper(ref.owner);
        const cls = this.names.cls(external);
        const ctx = { ref, path, cls, external, kind };
        if (ref.name === '<init>') {
            for (let c = cls; c; c = JavaVM.PARENTS[c]) if (N.init[c]) { N.init[c](this, self, rest, ctx); return undefined; }
            const generic = N.initAny && N.initAny(cls, self);
            if (generic) { generic(this, self, rest, ctx); return undefined; }
            if (self instanceof JObj && !self.kind && self.cls && !this.program.has(self.cls)) { self.kind = 'opaque'; self.ctor = rest; self.label = self.label || cls + self.id; }
            return undefined;
        }
        if (self instanceof JObj && self.kind === 'fn') return this.callFn(self, rest, path);
        const method = this.names.method(ref.name);
        ctx.method = method;
        if (kind !== 'static') {
            if (self === null || self === undefined) return this.unknownResult(ref, args);
            const type = typeof self === 'string' ? 'string' : this.isNum(self) ? 'number' : self.kind;
            const group = N.kind[type];
            if (group) {
                const name = type === 'part' ? this.names.partMethod(ref.name) : method;
                const f = own(group, name) || group['*'];
                if (f) { const v = f(this, self, rest, ctx); if (v !== JavaVM.PASS) return v; }
            }
        }
        const generic = N.groupAny && N.groupAny(cls);
        for (let c = cls; c; c = JavaVM.PARENTS[c] || (c !== generic ? generic : null)) {
            const group = N.cls[c];
            const f = group && (own(group, method) || group['*']);
            if (f) { const v = f(this, self, rest, ctx); if (v !== JavaVM.PASS) return v; }
            if (c === generic) break;
        }
        const late = N.library && N.library(this, self, rest, ctx);
        if (late !== undefined && late !== JavaVM.PASS) return late;
        return this.unknownResult(ref, args, ctx);
    }

    unknownResult(ref, args) {
        const d = VM_DEPS.JavaClass.descriptor(ref.desc);
        if (d.ret === 'V') return undefined;
        const name = this.names.method(ref.name), cls = this.names.cls(ref.owner);
        const key = cls + '.' + name;
        this.unknownCalls.set(key, (this.unknownCalls.get(key) || 0) + 1);
        const self = args[0];
        if (d.ret === 'Z' && /^(hasNext|hasMoreElements|tryAdvance|hasPrevious)$/.test(name)) return 0;
        if (/^Ljava\/util\/(Iterator|ListIterator|Collection|List|Set|stream\/\w*Stream);$/.test(d.ret)) return /Iterator;$/.test(d.ret) ? this.make('iter', { items: [], i: 0 }) : this.list([]);
        // builders return themselves
        if (self instanceof JObj && d.args.length < args.length && d.ret === 'L' + ref.owner + ';' && self.kind !== 'entity' && !self.maybeNull) return self;
        const owner = d.args.length < args.length ? this.label(self) : cls;
        const rest = d.args.length < args.length ? args.slice(1) : args;
        return this.unknown(d.ret, owner + '.' + name + (rest.length ? '(' + rest.map(a => this.label(a)).join(',') + ')' : ''));
    }

    /** Creates an object and runs its constructor. */
    create(cls, desc, args, path = this.S.T) {
        const o = this.alloc(cls);
        this.ensureInit(cls);
        this.call('special', { owner: cls, name: '<init>', desc }, [o, ...args], path);
        return o;
    }

    /** Calls a lambda or method reference. */
    callFn(fn, args, path = this.S.T) {
        if (fn instanceof Sel) return this.each(fn, path, (f, p) => this.callFn(f, args, p));
        if (!(fn instanceof JObj)) return undefined;
        if (fn.native) return fn.native(args, path);
        if (fn.kind !== 'fn') {
            // an object implementing a functional interface: call its only public instance method that fits
            const c = this.program.get(fn.cls);
            const m = c && c.methods.find(x => !x.isStatic && x.codeAt && x.name[0] !== '<' && VM_DEPS.JavaClass.descriptor(x.desc).args.length === args.length && !(x.access & 0x1002));
            return m ? this.run(m, [fn, ...args], path) : undefined;
        }
        const h = fn.handle, all = [...fn.captured, ...args];
        const ref = { owner: h.owner, name: h.name, desc: h.desc };
        if (h.kind === 8) {
            const o = this.alloc(h.owner);
            this.ensureInit(h.owner);
            this.call('special', ref, [o, ...all], path);
            return o;
        }
        return this.call(h.kind === 6 ? 'static' : h.kind === 7 ? 'special' : 'virtual', ref, all, path);
    }

    dynamic(site, args, path) {
        const d = VM_DEPS.JavaClass.descriptor(site.desc);
        const bsm = site.bootstrap.name;
        if (bsm === 'metafactory' || bsm === 'altMetafactory') {
            const handle = site.args[1] && site.args[1].value;
            return this.make('fn', { handle, captured: args, iface: d.ret.slice(1, -1), method: site.name }, d.ret.slice(1, -1));
        }
        if (bsm === 'makeConcatWithConstants') {
            const recipe = String(site.args[0] ? site.args[0].value : ''), constants = site.args.slice(1).map(a => a.value);
            const parts = [];
            let text = '', next = 0, nextConst = 0;
            for (const ch of recipe) {
                if (ch === '\u0001') { parts.push(text, args[next++]); text = ''; }
                else if (ch === '\u0002') { text += String(constants[nextConst++]); }
                else text += ch;
            }
            parts.push(text);
            return this.str(...parts.filter(p => p !== ''));
        }
        if (bsm === 'makeConcat') return this.str(...args);
        return this.unknown(d.ret, site.name + '@' + bsm + this.nextObj);
    }

    fail(e, where) {
        if (!this.errors) this.errors = [];
        if (this.errors.length < 200) this.errors.push(where + ': ' + (e && e.message));
        if (JavaVM.debug) console.log('VM', where, e && e.stack);
    }

    /** Argument types of a method descriptor (a copy), or its return type. */
    descriptorOf(desc, ret) { const d = VM_DEPS.JavaClass.descriptor(desc); return ret ? d.ret : [...d.args]; }

    /** Runs f with its own step budget. Returns { value, error }. */
    attempt(f, limit = 400000) {
        const saved = [this.steps, this.limit, this.depth];
        const mark = this.S.nextBdd, restore = this.S.budget(150000);
        this.steps = 0;
        this.limit = limit;
        this.depth = 0;
        try {
            return { value: f(), error: null };
        } catch (e) {
            if (!(e instanceof VMStop)) this.fail(e, 'attempt'); else if (JavaVM.debug) console.log('VMSTOP', e.message, String(f).slice(0, 80));
            if (this.S.nextBdd - mark > 100000) this.S.forget(mark);
            return { value: undefined, error: e };
        } finally {
            restore();
            [this.steps, this.limit, this.depth] = saved;
        }
    }

    /** Runs f and takes back every field write it made. */
    sandbox(f) {
        const outer = this.undo;
        const log = this.undo = [];
        try { return f(); } finally {
            for (let i = log.length - 1; i >= 0; i--) log[i]();
            this.undo = outer;
        }
    }

    // ------------------------------------------------------------------ the interpreter loop
    /**
     * Executes one method. States that reach the same instruction are merged; the state with the lowest instruction runs
     * first, so both sides of an if are done before the code after it continues.
     */
    run(m, args, path) {
        const S = this.S;
        const code = m.cls.code(m);
        const d = VM_DEPS.JavaClass.descriptor(m.desc);
        if (!code) return this.unknown(d.ret, m.name);
        if (this.depth > 60) return this.unknown(d.ret, m.cls.simpleName + '.' + m.name);
        this.depth++;
        const locals = [];
        let next = 0;
        if (!m.isStatic) locals.push(args[next++]);
        for (const t of d.args) { locals.push(args[next++]); if (t === 'J' || t === 'D') locals.push(FILL); }

        const ins = code.ins, at = code.at;
        const waiting = [];
        const forks = new Map(), assumed = new Map();
        let ret, returned = S.F;
        let st = { i: 0, l: locals, s: [], p: path };

        const park = n => {
            const same = waiting.find(w => w.i === n.i);
            if (!same || same.s.length !== n.s.length) { waiting.push(n); return; }
            const all = S.or(same.p, n.p), c = S.assume(n.p, all);
            const len = Math.max(same.l.length, n.l.length);
            for (let i = 0; i < len; i++) if (same.l[i] !== n.l[i]) same.l[i] = same.l[i] === undefined || n.l[i] === undefined ? undefined : this.merge(c, n.l[i], same.l[i]);
            for (let i = 0; i < same.s.length; i++) if (same.s[i] !== n.s[i]) same.s[i] = this.merge(c, n.s[i], same.s[i]);
            same.p = all;
        };
        const take = () => {
            if (!waiting.length) return null;
            let best = 0;
            for (let i = 1; i < waiting.length; i++) if (waiting[i].i < waiting[best].i) best = i;
            return waiting.splice(best, 1)[0];
        };
        /** Splits the current state on a condition; the jump side is parked. */
        const branch = (c, target) => {
            const yes = S.and(st.p, c), no = S.and(st.p, S.not(c));
            const t = at.get(target);
            if (yes === S.F || no === S.F) {
                // decided by the path alone: a loop on the same unknown condition would never end
                if (c !== S.T && c !== S.F) { const k = (assumed.get(st.i) || 0) + 1; assumed.set(st.i, k); if (k > 300) { st = take(); return; } }
                if (yes === S.F) st.i++; else st.i = t;
                return;
            }
            const n = (forks.get(st.i) || 0) + 1;
            forks.set(st.i, n);
            if (n > 40) { st.i = Math.max(t, st.i + 1); return; }   // a loop only the game can end: leave it
            park({ i: t, l: st.l.slice(), s: st.s.slice(), p: yes });
            st.p = no;
            st.i++;
        };

        try {
            while (st) {
                if (waiting.length) {
                    let lowest = Infinity;
                    for (const w of waiting) if (w.i < lowest) lowest = w.i;
                    if (st.i >= lowest) { park(st); st = take(); continue; }
                }
                if (++this.steps > this.limit) throw new VMStop('Too many steps');
                const I = ins[st.i];
                if (!I) { st = take(); continue; }
                const s = st.s, l = st.l, op = I.op;

                if (op <= 0x14) { // constants
                    if (op === 0) { /* nop */ }
                    else if (op === 1) s.push(null);
                    else if (op <= 8) s.push(op - 3);
                    else if (op <= 0x0a) s.push(op - 9, FILL);
                    else if (op <= 0x0d) s.push(op - 0x0b);
                    else if (op <= 0x0f) s.push(op - 0x0e, FILL);
                    else if (op <= 0x11) s.push(I.a);
                    else {
                        const c = I.a;
                        if (c.type === 'float') s.push(JavaVM.float(c.value));
                        else if (c.type === 'double' || c.type === 'long') s.push(c.type === 'double' ? JavaVM.float(c.value) : c.value, FILL);
                        else if (c.type === 'class') s.push(this.classRef(c.value));
                        else s.push(c.value);
                    }
                    st.i++;
                } else if (op <= 0x2d) { // loads
                    let n, wide;
                    if (op <= 0x19) { n = I.a; wide = op === 0x16 || op === 0x18; }
                    else { n = (op - 0x1a) & 3; const t = (op - 0x1a) >> 2; wide = t === 1 || t === 3; }
                    s.push(this.pick(l[n], st.p));
                    if (wide) s.push(FILL);
                    st.i++;
                } else if (op <= 0x35) { // array loads
                    const i = s.pop(), a = s.pop();
                    s.push(this.arrayLoad(a, i, st.p));
                    if (op === 0x2f || op === 0x31) s.push(FILL);
                    st.i++;
                } else if (op <= 0x4e) { // stores
                    let n, wide;
                    if (op <= 0x3a) { n = I.a; wide = op === 0x37 || op === 0x39; }
                    else { n = (op - 0x3b) & 3; const t = (op - 0x3b) >> 2; wide = t === 1 || t === 3; }
                    if (wide) { s.pop(); l[n + 1] = FILL; }
                    l[n] = s.pop();
                    st.i++;
                } else if (op <= 0x56) { // array stores
                    if (op === 0x50 || op === 0x52) s.pop();
                    const v = s.pop(), i = s.pop(), a = s.pop();
                    this.arrayStore(a, i, v, st.p);
                    st.i++;
                } else if (op <= 0x5f) { // stack
                    const n = s.length;
                    switch (op) {
                        case 0x57: s.pop(); break;
                        case 0x58: s.length = n - 2; break;
                        case 0x59: s.push(s[n - 1]); break;
                        case 0x5a: s.splice(n - 2, 0, s[n - 1]); break;
                        case 0x5b: s.splice(n - 3, 0, s[n - 1]); break;
                        case 0x5c: s.push(s[n - 2], s[n - 1]); break;
                        case 0x5d: s.splice(n - 3, 0, s[n - 2], s[n - 1]); break;
                        case 0x5e: s.splice(n - 4, 0, s[n - 2], s[n - 1]); break;
                        case 0x5f: { const x = s[n - 1]; s[n - 1] = s[n - 2]; s[n - 2] = x; break; }
                    }
                    st.i++;
                } else if (op <= 0x83) { // arithmetic
                    this.arithmetic(op, s);
                    st.i++;
                } else if (op === 0x84) { // iinc
                    l[I.a] = this.isNum(l[I.a]) ? S.add(l[I.a], I.b) : undefined;
                    st.i++;
                } else if (op <= 0x93) { // conversions
                    this.convert(op, s);
                    st.i++;
                } else if (op <= 0x98) { // comparisons that push -1, 0 or 1
                    if (op === 0x94 || op >= 0x97) s.pop();
                    const b = s.pop();
                    if (op === 0x94 || op >= 0x97) s.pop();
                    const a = s.pop();
                    if (typeof a === 'number' && typeof b === 'number') s.push(a < b ? -1 : a > b ? 1 : 0);
                    else s.push({ cmp3: true, a: this.num(a), b: this.num(b) });
                    st.i++;
                } else if (op <= 0x9e) { // if<cond>
                    branch(this.test(['==', '!=', '<', '>=', '>', '<='][op - 0x99], s.pop()), I.a);
                } else if (op <= 0xa4) { // if_icmp<cond>
                    const b = this.num(s.pop()), a = this.num(s.pop());
                    branch(S.cmp(['==', '!=', '<', '>=', '>', '<='][op - 0x9f], a, b), I.a);
                } else if (op <= 0xa6) { // if_acmp<cond>
                    const b = s.pop(), a = s.pop(), c = this.same(a, b);
                    branch(op === 0xa5 ? c : S.not(c), I.a);
                } else if (op === 0xa7 || op === 0xc8) { // goto
                    st.i = at.get(I.a);
                } else if (op === 0xaa || op === 0xab) { // switch
                    const key = this.num(s.pop());
                    if (typeof key === 'number') st.i = at.get(I.b.has(key) ? I.b.get(key) : I.a);
                    else {
                        let rest = st.p;
                        const byTarget = new Map();
                        for (const [k, t] of I.b) if (t !== I.a) byTarget.set(t, S.or(byTarget.get(t) || S.F, S.cmp('==', key, k)));
                        for (const [t, c] of byTarget) {
                            const p = S.and(rest, c);
                            if (p === S.F) continue;
                            park({ i: at.get(t), l: l.slice(), s: s.slice(), p });
                            rest = S.and(rest, S.not(c));
                        }
                        if (rest === S.F) st = take();
                        else { st.p = rest; st.i = at.get(I.a); }
                    }
                } else if (op <= 0xb1) { // returns
                    if (op !== 0xb1) {
                        if (op === 0xad || op === 0xaf) s.pop();
                        let v = s.pop();
                        if (v && v.cmp3) v = this.sign(v);
                        ret = returned === S.F ? v : this.merge(S.assume(st.p, S.or(st.p, returned)), v, ret);
                    }
                    returned = S.or(returned, st.p);
                    st = take();
                } else if (op === 0xb2) { // getstatic
                    s.push(this.pick(this.getStatic(I.a), st.p));
                    if (I.a.desc === 'J' || I.a.desc === 'D') s.push(FILL);
                    st.i++;
                } else if (op === 0xb3) { // putstatic
                    if (I.a.desc === 'J' || I.a.desc === 'D') s.pop();
                    this.putStatic(I.a, s.pop(), st.p);
                    st.i++;
                } else if (op === 0xb4) { // getfield
                    const o = s.pop();
                    s.push(this.getField(o, I.a, st.p));
                    if (I.a.desc === 'J' || I.a.desc === 'D') s.push(FILL);
                    st.i++;
                } else if (op === 0xb5) { // putfield
                    if (I.a.desc === 'J' || I.a.desc === 'D') s.pop();
                    const v = s.pop(), o = s.pop();
                    this.putField(o, I.a, v && v.cmp3 ? this.sign(v) : v, st.p);
                    st.i++;
                } else if (op <= 0xba) { // invoke
                    const site = I.a, ds = VM_DEPS.JavaClass.descriptor(site.desc);
                    const argv = new Array(ds.args.length);
                    for (let k = ds.args.length - 1; k >= 0; k--) {
                        if (ds.args[k] === 'J' || ds.args[k] === 'D') s.pop();
                        const v = s.pop();
                        argv[k] = v && v.cmp3 ? this.sign(v) : v;
                    }
                    let v;
                    if (op === 0xba) v = this.dynamic(site, argv, st.p);
                    else if (op === 0xb8) v = this.call('static', site, argv, st.p);
                    else { argv.unshift(s.pop()); v = this.call(op === 0xb7 ? 'special' : 'virtual', site, argv, st.p); }
                    if (ds.ret !== 'V') {
                        if (v === undefined) v = this.zero(ds.ret);
                        s.push(v);
                        if (ds.ret === 'J' || ds.ret === 'D') s.push(FILL);
                    }
                    st.i++;
                } else if (op === 0xbb) { // new
                    this.ensureInit(I.a);
                    s.push(this.alloc(I.a));
                    st.i++;
                } else if (op === 0xbc || op === 0xbd) { // newarray
                    const n = s.pop();
                    const type = op === 0xbd ? (I.a[0] === '[' ? I.a : 'L' + I.a + ';') : 'ZCFDBSIJ'[I.a - 4];
                    s.push(this.array(new Array(typeof n === 'number' ? Math.min(n, 20000) : 0).fill(op === 0xbd ? null : 0), type));
                    st.i++;
                } else if (op === 0xc5) { // multianewarray
                    const dims = s.splice(s.length - I.b, I.b).map(n => (typeof n === 'number' ? Math.min(n, 512) : 0));
                    const build = (k, type) => this.array(Array.from({ length: dims[k] }, () => (k + 1 < dims.length ? build(k + 1, type.slice(1)) : this.zero(type))), type);
                    s.push(build(0, I.a.slice(1)));
                    st.i++;
                } else if (op === 0xbe) { // arraylength
                    const a = s.pop();
                    s.push(this.each(a, st.p, x => (x instanceof JObj && x.items ? x.items.length : 0)));
                    st.i++;
                } else if (op === 0xbf) { // athrow: this path never completes
                    st = take();
                } else if (op === 0xc0) { // checkcast
                    st.i++;
                } else if (op === 0xc1) { // instanceof
                    const o = s.pop();
                    s.push(this.each(o, st.p, x => S.bool(this.instanceOf(x, I.a))));
                    st.i++;
                } else if (op === 0xc2 || op === 0xc3) { // monitor
                    s.pop();
                    st.i++;
                } else if (op === 0xc6 || op === 0xc7) { // ifnull, ifnonnull
                    const c = this.same(s.pop(), null);
                    branch(op === 0xc6 ? c : S.not(c), I.a);
                } else throw new Error('Unsupported instruction 0x' + op.toString(16));
            }
        } finally {
            this.depth--;
        }
        return ret;
    }

    num(x) {
        if (x && x.cmp3) return this.sign(x);
        return this.isNum(x) ? x : 0;
    }

    arrayLoad(a, i, path) {
        if (a instanceof Sel) return this.each(a, path, (x, p) => this.arrayLoad(x, i, p));
        if (!(a instanceof JObj) || !a.items) return this.isNum(i) ? 0 : null;
        const zero = this.zero(a.type || 'L');
        if (typeof i === 'number') {
            const v = a.items[i];
            if (v === undefined) return a.label && a.kind === 'arr' && !a.items.length ? this.unknown(a.type, a.label + '[' + i + ']') : zero;
            return this.pick(v, path);
        }
        i = this.num(i);
        // a long number array indexed by something unknown is a history buffer (tail movement): one opaque value
        const history = a.items.length > 16 && 'ZBCSIJFD'.includes(a.type || 'L');
        if (!a.items.length || a.items.length > 256 || history) return this.unknown(a.type || 'Ljava/lang/Object;', this.label(a) + '[' + this.label(i) + ']');
        let out = a.items[a.items.length - 1];
        for (let k = a.items.length - 2; k >= 0; k--) out = this.merge(this.S.cmp('==', i, k), a.items[k], out);
        return this.pick(out, path);
    }

    arrayStore(a, i, v, path) {
        if (a instanceof Sel) { this.each(a, path, (x, p) => { this.arrayStore(x, i, v, p); return undefined; }); return; }
        if (!(a instanceof JObj) || !a.items) return;
        if (typeof i !== 'number') {
            // the slot is unknown: after this, nothing certain is left in the array
            if (a.items.length > 16 && 'ZBCSIJFD'.includes(a.type || 'L')) {
                const items = a.items;
                if (this.undo) this.undo.push(() => { a.items = items; });
                a.items = [];
                if (!a.label) a.label = 'array' + a.id;
            }
            return;
        }
        if (i < 0 || i > 20000) return;
        const old = a.items[i];
        if (this.undo) this.undo.push(() => { a.items[i] = old; });
        if (v && v.cmp3) v = this.sign(v);
        a.items[i] = path === this.S.T || old === undefined ? v : this.merge(path, v, old);
    }

    arithmetic(op, s) {
        const S = this.S;
        const type = (op - 0x60) & 3;               // 0 int, 1 long, 2 float, 3 double (for add..neg)
        const wide = op <= 0x77 ? type === 1 || type === 3 : [0x79, 0x7b, 0x7d, 0x7f, 0x81, 0x83].includes(op);
        const out = v => { s.push(v); if (wide) s.push(FILL); };
        const pop = w => { if (w) s.pop(); return this.num(s.pop()); };
        if (op >= 0x74 && op <= 0x77) { out(S.neg(pop(wide))); return; }
        const shift = op >= 0x78 && op <= 0x7d;
        const b = pop(shift ? false : wide), a = pop(wide);
        const known = typeof a === 'number' && typeof b === 'number';
        const int = type === 0, whole = type <= 1;
        const base = op & ~3;
        if (base === 0x60) out(known && int ? (a + b) | 0 : S.add(a, b));
        else if (base === 0x64) out(known && int ? (a - b) | 0 : S.sub(a, b));
        else if (base === 0x68) out(known && int ? Math.imul(a, b) : S.mul(a, b));
        else if (base === 0x6c) out(whole ? (b === 0 ? 0 : S.fn('trunc', S.div(a, b))) : S.div(a, b));
        else if (base === 0x70) out(b === 0 ? 0 : S.fn('mod', a, b));
        else if (op === 0x78 || op === 0x79) out(known ? (op === 0x78 ? a << b : a * Math.pow(2, b & 63)) : typeof b === 'number' ? S.scale(a, Math.pow(2, b & 31)) : 0);
        else if (op >= 0x7a && op <= 0x7d) out(known ? (op === 0x7a ? a >> b : op === 0x7c ? a >>> b : Math.floor(a / Math.pow(2, b & 63))) : typeof b === 'number' ? S.fn('floor', S.scale(a, 1 / Math.pow(2, b & 31))) : 0);
        else {
            const logic = op <= 0x7f ? 'and' : op <= 0x81 ? 'or' : 'xor';
            if (known) out(logic === 'and' ? a & b : logic === 'or' ? a | b : a ^ b);
            else if (this.isBool(a) && this.isBool(b)) {
                const x = S.truth(a), y = S.truth(b);
                out(S.bool(logic === 'and' ? S.and(x, y) : logic === 'or' ? S.or(x, y) : S.bite(x, S.not(y), y)));
            } else out(a === 0 || b === 0 ? (logic === 'and' ? 0 : S.add(a, b)) : S.fn('bit' + logic, a, b));
        }
    }

    isBool(x) {
        if (x === 0 || x === 1) return true;
        if (typeof x !== 'object') return false;
        if (x.k === 'var') return !!(x.meta && x.meta.bool);
        return x.k === 'cond' && this.isBool(x.a) && this.isBool(x.b);
    }

    convert(op, s) {
        const S = this.S;
        const from = 'IIILLLFFFDDDIII'[op - 0x85], to = 'LFDIFDILDILFBCS'[op - 0x85];
        if (from === 'L' || from === 'D') s.pop();
        let v = this.num(s.pop());
        if ('FD'.includes(from) && 'IL'.includes(to)) v = S.fn('trunc', v);
        else if (typeof v === 'number') {
            if (to === 'B') v = (v << 24) >> 24;
            else if (to === 'S') v = (v << 16) >> 16;
            else if (to === 'C') v &= 0xffff;
            else if (from === 'L' && to === 'I') v |= 0;
        }
        s.push(v);
        if (to === 'L' || to === 'D') s.push(FILL);
    }

    /** Condition "x instanceof type". */
    instanceOf(x, type) {
        const S = this.S;
        if (x === null || x === undefined) return S.F;
        const want = this.names.cls(type);
        if (typeof x === 'string') return want === 'String' ? S.T : S.F;
        if (this.isNum(x)) return /^(Integer|Float|Double|Long|Number|Boolean|Byte|Short)$/.test(want) ? S.T : S.F;
        for (let c = x.cls, guard = 0; c && guard < 40; guard++) {
            if (c === type) return S.T;
            const k = this.program.get(c);
            if (!k) {
                for (let p = this.names.cls(c); p; p = JavaVM.PARENTS[p]) if (p === want) return S.T;
                break;
            }
            c = k.superName;
        }
        if (x.cls && this.program.has(x.cls) && this.program.interfacesOf(x.cls).includes(type)) return S.T;
        if (x.kind === 'opaque' && !(this.program.has(x.cls) && this.program.has(type))) return S.atom(S.v(this.label(x) + ' is ' + want, { bool: true, is: x, type: want }));
        return S.F;
    }

    /** Float constants carry 7 digits: 0.6662F is stored as 0.66619998... */
    static float(x) {
        if (Number.isInteger(x) || !Number.isFinite(x)) return x;
        const short = +x.toPrecision(7);
        return Math.fround(short) === Math.fround(x) ? short : x;
    }
}

JavaVM.PASS = { pass: true };
JavaVM.VOID = { void: true };
JavaVM.debug = false;

/** Superclasses outside the mod, as far as the converter cares. */
JavaVM.PARENTS = {
    ListModel: 'EntityModel', AgeableListModel: 'EntityModel', HierarchicalModel: 'EntityModel', HumanoidModel: 'AgeableListModel', PlayerModel: 'HumanoidModel', QuadrupedModel: 'AgeableListModel',
    ColorableListModel: 'ListModel', ColorableHierarchicalModel: 'HierarchicalModel', ColorableAgeableListModel: 'AgeableListModel', AdvancedEntityModel: 'EntityModel', BasicEntityModel: 'EntityModel', EntityModel: 'Model',
    TabulaModel: 'AdvancedEntityModel', TabulaModelHandler: 'Object', AgeableHierarchicalModel: 'HierarchicalModel', CowModel: 'QuadrupedModel', PigModel: 'QuadrupedModel', SheepModel: 'QuadrupedModel',
    ZombieModel: 'HumanoidModel', AbstractZombieModel: 'HumanoidModel', SkeletonModel: 'HumanoidModel', DrownedModel: 'ZombieModel', HumanoidArmorModel: 'HumanoidModel',
    BasicModelRenderer: 'ModelPart', BasicModelBase: 'EntityModel', AdvancedModelBase: 'EntityModel', MMModelAnimator: 'ModelAnimator', LLibraryModelAnimator: 'ModelAnimator',
    AdvancedModelBox: 'ModelPart', BasicModelPart: 'ModelPart', AdvancedRendererModel: 'ModelPart', AdvancedModelRenderer: 'ModelPart', AdvancedModelPart: 'ModelPart',
    MobRenderer: 'LivingEntityRenderer', HumanoidMobRenderer: 'MobRenderer', AgeableMobRenderer: 'MobRenderer', LivingEntityRenderer: 'EntityRenderer', ArrowRenderer: 'EntityRenderer', ThrownItemRenderer: 'EntityRenderer',
    ZombieRenderer: 'HumanoidMobRenderer', AbstractZombieRenderer: 'HumanoidMobRenderer', SkeletonRenderer: 'HumanoidMobRenderer', CowRenderer: 'MobRenderer', WolfRenderer: 'MobRenderer', PigRenderer: 'MobRenderer',
    EyesLayer: 'RenderLayer', CustomHeadLayer: 'RenderLayer', ItemInHandLayer: 'RenderLayer', HumanoidArmorLayer: 'RenderLayer',
    ArrayList: 'List', LinkedList: 'List', ObjectArrayList: 'List', NonNullList: 'List', ImmutableList: 'List', CopyOnWriteArrayList: 'List', List: 'Collection', HashSet: 'Collection', LinkedHashSet: 'Collection', TreeSet: 'Collection', Set: 'Collection', ImmutableSet: 'Collection', ObjectOpenHashSet: 'Collection', ObjectList: 'List', Stack: 'List', ArrayDeque: 'List', Vector: 'List', Collection: 'Iterable', Queue: 'Collection', Deque: 'Collection',
    HashMap: 'Map', LinkedHashMap: 'Map', TreeMap: 'Map', EnumMap: 'Map', ImmutableMap: 'Map', ConcurrentHashMap: 'Map', Object2ObjectOpenHashMap: 'Map', Object2ObjectArrayMap: 'Map', Int2ObjectOpenHashMap: 'Map', Int2ObjectMap: 'Map', IdentityHashMap: 'Map', WeakHashMap: 'Map', HashBiMap: 'Map', BiMap: 'Map', ConcurrentMap: 'Map', Object2IntOpenHashMap: 'Map', Object2IntMap: 'Map', Object2FloatOpenHashMap: 'Map', SortedMap: 'Map'
};

/** The slice of java.* (plus Guava and fastutil collections) that model code relies on. */
JavaVM.installLibrary = function (N) {
    const K = N.kind, C = N.cls, INIT = N.init;
    const flat = (vm, a) => (a.length === 1 && a[0] instanceof JObj && (a[0].kind === 'arr' || a[0].kind === 'list') ? a[0].items : a);
    const iter = x => (x instanceof JObj ? (x.items || (x.kind === 'map' ? [...x.entries.values()].map(e => e[1]) : [])) : []);
    const key = (vm, x) => (typeof x === 'string' ? 's' + x : typeof x === 'number' ? 'n' + x : x === null || x === undefined ? 'null' : x instanceof JObj ? (x.kind === 'id' && typeof x.path === 'string' ? 'i' + x.ns + ':' + x.path : 'o' + x.id) : 'e' + x.id);
    const list = (vm, items) => vm.list([...items]);
    const listOf = (vm, _, a) => list(vm, flat(vm, a));

    // ---- objects
    C.Object = {
        equals: (vm, self, a) => vm.S.bool(vm.same(self, a[0])),
        hashCode: (vm, self) => (self instanceof JObj ? self.id : 0),
        toString: (vm, self) => vm.str(self),
        getClass: (vm, self) => vm.classRef(self instanceof JObj ? self.cls : 'java/lang/Object')
    };
    INIT.Object = () => {};
    C.Objects = {
        requireNonNull: (vm, _, a) => a[0], equals: (vm, _, a) => vm.S.bool(vm.same(a[0], a[1])),
        isNull: (vm, _, a) => vm.S.bool(vm.same(a[0], null)), nonNull: (vm, _, a) => vm.S.bool(vm.S.not(vm.same(a[0], null))),
        requireNonNullElse: (vm, _, a) => vm.merge(vm.same(a[0], null), a[1], a[0]), hash: () => 0, hashCode: () => 0, toString: (vm, _, a) => vm.str(a[0])
    };
    K.class = {
        getSimpleName: (vm, s) => s.name.split(/[/$]/).pop(), getName: (vm, s) => s.name.replace(/\//g, '.'), desiredAssertionStatus: () => 0,
        getEnumConstants: (vm, s) => { const c = vm.program.get(s.name); return c && c.isEnum ? vm.call('static', { owner: s.name, name: 'values', desc: '()[L' + s.name + ';' }, [], vm.S.T) : vm.array([]); },
        isInstance: (vm, s, a, x) => vm.each(a[0], x.path, o => vm.S.bool(vm.instanceOf(o, s.name))), cast: (vm, s, a) => a[0]
    };

    // ---- enums
    INIT.Enum = (vm, self, a) => { self.kind = 'enum'; self.f.$name = a[0]; self.f.$ordinal = a[1]; self.label = self.cls.split(/[/$]/).pop() + '.' + a[0]; };
    K.enum = { name: (vm, s) => s.f.$name, toString: (vm, s) => s.f.$name, ordinal: (vm, s) => s.f.$ordinal, getDeclaringClass: (vm, s) => vm.classRef(s.cls), compareTo: (vm, s, a) => vm.S.sub(s.f.$ordinal, a[0] instanceof JObj ? a[0].f.$ordinal || 0 : 0), hashCode: (vm, s) => s.id };
    C.Enum = {
        valueOf: (vm, _, a) => {
            const cls = a.length > 1 ? a[0].name : null, name = a[a.length - 1];
            if (!cls || typeof name !== 'string') return null;
            vm.ensureInit(cls);
            return vm.staticsOf(cls)[name] || (vm.program.has(cls) ? null : vm.constantObject(vm.names.cls(cls), name, cls));
        }
    };
    // constants of enums outside the mod: stable, distinct numbers
    const ORDER = {
        Direction: ['DOWN', 'UP', 'NORTH', 'SOUTH', 'WEST', 'EAST'], EquipmentSlot: ['MAINHAND', 'OFFHAND', 'FEET', 'LEGS', 'CHEST', 'HEAD', 'BODY', 'SADDLE'],
        'ArmorItem$Type': ['HELMET', 'CHESTPLATE', 'LEGGINGS', 'BOOTS', 'BODY'], ArmorType: ['HELMET', 'CHESTPLATE', 'LEGGINGS', 'BOOTS', 'BODY'], HumanoidArm: ['LEFT', 'RIGHT'], InteractionHand: ['MAIN_HAND', 'OFF_HAND'],
        Pose: ['STANDING', 'FALL_FLYING', 'SLEEPING', 'SWIMMING', 'SPIN_ATTACK', 'CROUCHING', 'LONG_JUMPING', 'DYING', 'CROAKING', 'USING_TONGUE', 'SITTING', 'ROARING', 'SNIFFING', 'EMERGING', 'DIGGING'],
        MobCategory: ['MONSTER', 'CREATURE', 'AMBIENT', 'AXOLOTLS', 'UNDERGROUND_WATER_CREATURE', 'WATER_CREATURE', 'WATER_AMBIENT', 'MISC'], Rarity: ['COMMON', 'UNCOMMON', 'RARE', 'EPIC'],
        DyeColor: ['WHITE', 'ORANGE', 'MAGENTA', 'LIGHT_BLUE', 'YELLOW', 'LIME', 'PINK', 'GRAY', 'LIGHT_GRAY', 'CYAN', 'PURPLE', 'BLUE', 'BROWN', 'GREEN', 'RED', 'BLACK'], Tiers: ['WOOD', 'STONE', 'IRON', 'DIAMOND', 'GOLD', 'NETHERITE']
    };
    N.enumOrder = ORDER;
    const ordinals = new Map();
    const ordinalOf = x => {
        const order = ORDER[x.owner];
        const i = order ? order.indexOf(x.name) : -1;
        if (i >= 0) return i;
        const m = ordinals.get(x.owner) || ordinals.set(x.owner, new Map()).get(x.owner);
        if (!m.has(x.name)) m.set(x.name, (order ? order.length : 0) + m.size);
        return m.get(x.name);
    };
    K.ext = {
        ordinal: (vm, s) => ordinalOf(s), name: (vm, s) => s.name, toString: (vm, s) => s.name.toLowerCase(), getName: (vm, s, a, x) => (ORDER[s.owner] ? s.name.toLowerCase() : JavaVM.PASS), getSerializedName: (vm, s) => s.name.toLowerCase(),
        equals: (vm, s, a) => vm.S.bool(vm.same(s, a[0])), hashCode: (vm, s) => s.id, getId: (vm, s) => (ORDER[s.owner] ? ordinalOf(s) : JavaVM.PASS),
        // Holder, RegistryObject and Supplier wrappers around a vanilla constant
        get: (vm, s) => s, value: (vm, s) => s, asItem: (vm, s) => s, asBlock: (vm, s) => s, defaultBlockState: (vm, s) => s,
        // a registry's key names the same registry
        key: (vm, s) => s
    };
    N.externalEnum = (vm, cls, type) => (ORDER[cls] ? vm.array(ORDER[cls].map(n => vm.constantObject(cls, n, type)), 'L' + type + ';') : null);
    C['*enum'] = {};
    // DyeColor.byId(3), Direction.byName("north") ... : every colour or side gets its own object
    const pick = (vm, _, a, x) => { const list = ORDER[x.cls], v = a[0], i = typeof v === 'number' ? v : typeof v === 'string' ? (list || []).indexOf(v.toUpperCase()) : -1; return list && list[i] ? vm.constantObject(x.cls, list[i], x.ref.owner) : typeof v === 'string' && a.length > 1 ? a[1] : JavaVM.PASS; };
    for (const n of ['DyeColor', 'Direction']) C[n] = Object.assign({}, C[n], { byId: pick, byName: pick, from3DDataValue: pick });
    for (const n of Object.keys(ORDER)) C[n] = Object.assign({ values: (vm, _, a, x) => (a.length ? JavaVM.PASS : N.externalEnum(vm, x.cls, x.ref.owner)) }, C[n]);

    // ---- numbers, boxes
    const same = (vm, _, a) => a[0];
    K.number = { '*': (vm, self, a, x) => {
        if (/Value$/.test(x.method)) return /^(int|long|short|byte)/.test(x.method) ? vm.S.fn('trunc', self) : self;
        if (x.method === 'equals') return vm.S.bool(vm.same(self, a[0]));
        if (x.method === 'compareTo') return vm.sign({ a: self, b: vm.num(a[0]) });
        if (x.method === 'toString') return vm.str(self);
        if (x.method === 'hashCode') return self;
        return JavaVM.PASS;
    } };
    const box = {
        valueOf: (vm, _, a) => (typeof a[0] === 'string' ? (a[0] === 'true' ? 1 : +a[0] || 0) : a[0]), parseInt: (vm, _, a) => parseInt(a[0], a[1] || 10) || 0, parseFloat: (vm, _, a) => parseFloat(a[0]) || 0, parseDouble: (vm, _, a) => parseFloat(a[0]) || 0, parseBoolean: (vm, _, a) => (a[0] === 'true' ? 1 : 0), decode: (vm, _, a) => Number(a[0]) || 0,
        toString: (vm, _, a) => vm.str(a[0]), compare: (vm, _, a) => vm.sign({ a: vm.num(a[0]), b: vm.num(a[1]) }), max: (vm, _, a) => vm.S.fn('max', a[0], a[1]), min: (vm, _, a) => vm.S.fn('min', a[0], a[1]), hashCode: () => 0, intBitsToFloat: () => 0, floatToIntBits: same, doubleToLongBits: same, isNaN: () => 0, toHexString: (vm, _, a) => (typeof a[0] === 'number' ? (a[0] >>> 0).toString(16) : '0'), signum: (vm, _, a) => vm.S.fn('signum', a[0])
    };
    for (const n of ['Integer', 'Float', 'Double', 'Long', 'Short', 'Byte', 'Boolean', 'Character']) C[n] = box;
    N.statics.Float = { MAX_VALUE: 3.4e38, MIN_VALUE: 1e-45, POSITIVE_INFINITY: 3.4e38 };
    N.statics.Double = { MAX_VALUE: 1e300, MIN_VALUE: 1e-300 };
    N.statics.Integer = { MAX_VALUE: 2147483647, MIN_VALUE: -2147483648, TYPE: vm => vm.classRef('int') };
    N.statics.Boolean = { TRUE: 1, FALSE: 0 };
    const math = {};
    for (const n of ['cos', 'sin', 'tan', 'asin', 'acos', 'atan', 'atan2', 'abs', 'min', 'max', 'sqrt', 'pow', 'exp', 'log', 'floor', 'ceil', 'round', 'signum']) math[n] = (vm, _, a) => vm.S.fn(n, ...a.map(v => vm.num(v)));
    Object.assign(math, {
        toRadians: (vm, _, a) => vm.S.scale(a[0], Math.PI / 180), toDegrees: (vm, _, a) => vm.S.scale(a[0], 180 / Math.PI), random: vm => vm.S.v('random'), hypot: (vm, _, a) => vm.S.fn('sqrt', vm.S.add(vm.S.mul(a[0], a[0]), vm.S.mul(a[1], a[1]))),
        clamp: (vm, _, a) => vm.S.fn('clamp', a[0], a[1], a[2]), floorMod: (vm, _, a) => vm.S.fn('mod', a[0], a[1]), floorDiv: (vm, _, a) => vm.S.fn('floor', vm.S.div(a[0], a[1])), cbrt: (vm, _, a) => vm.S.fn('pow', a[0], 1 / 3), fma: (vm, _, a) => vm.S.add(vm.S.mul(a[0], a[1]), a[2])
    });
    C.Math = C.StrictMath = math;
    N.statics.Math = { PI: Math.PI, E: Math.E };

    // ---- strings
    const text = f => (vm, self, a, x) => (a.every(v => typeof v === 'string' || typeof v === 'number') ? f(self, ...a) : JavaVM.PASS);
    K.string = {
        equals: (vm, s, a) => vm.S.bool(vm.same(s, a[0])), equalsIgnoreCase: text((s, b) => (String(b).toLowerCase() === s.toLowerCase() ? 1 : 0)), length: s => 0, isEmpty: (vm, s) => (s ? 0 : 1), isBlank: (vm, s) => (s.trim() ? 0 : 1),
        concat: (vm, s, a) => vm.str(s, a[0]), toLowerCase: (vm, s) => s.toLowerCase(), toUpperCase: (vm, s) => s.toUpperCase(), trim: (vm, s) => s.trim(), strip: (vm, s) => s.trim(), toString: (vm, s) => s, intern: (vm, s) => s, hashCode: (vm, s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0; return h; },
        substring: text((s, a, b) => s.slice(a, b)), charAt: text((s, i) => s.charCodeAt(i) || 0), contains: text((s, b) => (s.includes(b) ? 1 : 0)), startsWith: text((s, b) => (s.startsWith(b) ? 1 : 0)), endsWith: text((s, b) => (s.endsWith(b) ? 1 : 0)),
        indexOf: text((s, b) => s.indexOf(typeof b === 'number' ? String.fromCharCode(b) : b)), lastIndexOf: text((s, b) => s.lastIndexOf(typeof b === 'number' ? String.fromCharCode(b) : b)),
        replace: text((s, a, b) => s.split(typeof a === 'number' ? String.fromCharCode(a) : a).join(typeof b === 'number' ? String.fromCharCode(b) : b)), replaceAll: text((s, a, b) => { try { return s.replace(new RegExp(a, 'g'), b); } catch (e) { return s; } }), replaceFirst: text((s, a, b) => s.replace(a, b)),
        split: (vm, s, a) => vm.array(typeof a[0] === 'string' ? s.split(a[0].length === 1 ? a[0] : new RegExp(a[0])) : [s], 'Ljava/lang/String;'), formatted: (vm, s, a) => vm.str(s), compareTo: text((s, b) => (s < b ? -1 : s > b ? 1 : 0)), toCharArray: (vm, s) => vm.array([...s].map(c => c.charCodeAt(0)), 'C'), describeConstable: (vm, s) => s
    };
    K.string.length = (vm, s) => s.length;
    K.str = { equals: (vm, s, a) => vm.S.bool(vm.same(s, a[0])), concat: (vm, s, a) => vm.str(s, a[0]), toLowerCase: (vm, s) => vm.str(...s.parts.map(p => (typeof p === 'string' ? p.toLowerCase() : p))), toString: (vm, s) => s, isEmpty: () => 0 };
    C.String = {
        valueOf: (vm, _, a) => vm.str(a[0]), join: (vm, _, a) => { const items = a.slice(1).flatMap(x => (x instanceof JObj && x.items ? x.items : [x])); return vm.str(...items.flatMap((x, i) => (i ? [a[0], x] : [x]))); },
        format: (vm, _, a) => {
            const fmt = typeof a[0] === 'string' ? a[0] : '', args = [...iter(a[a.length - 1])];
            const parts = [];
            let last = 0, n = 0;
            fmt.replace(/%(?:\d+\$)?[-+0-9.]*([sdfxbc%n])/g, (m, t, i) => { parts.push(fmt.slice(last, i), t === '%' ? '%' : t === 'n' ? '\n' : args[n++]); last = i + m.length; return m; });
            parts.push(fmt.slice(last));
            return vm.str(...parts.filter(p => p !== ''));
        }
    };
    INIT.String = (vm, self) => { self.kind = 'str'; self.parts = ['']; };
    INIT.StringBuilder = INIT.StringBuffer = (vm, self, a) => { self.kind = 'sb'; self.parts = typeof a[0] === 'string' ? [a[0]] : a[0] instanceof JObj ? [a[0]] : []; };
    K.sb = { append: (vm, s, a, x) => { s.parts.push(/^\(C\)/.test(x.ref.desc) && typeof a[0] === 'number' ? String.fromCharCode(a[0]) : a[0]); return s; }, toString: (vm, s) => vm.str(...s.parts), length: (vm, s) => { const t = vm.str(...s.parts); return typeof t === 'string' ? t.length : 1; } };

    // ---- collections
    const initList = (vm, self, a) => { self.kind = 'list'; self.items = a[0] instanceof JObj && a[0].items ? [...a[0].items] : []; };
    for (const n of ['List', 'Collection']) INIT[n] = initList;
    const remember = (vm, self) => { if (vm.undo) { const old = [...self.items]; vm.undo.push(() => { self.items = old; }); } };
    const stream = {
        map: (vm, s, a, x) => list(vm, s.items.map(v => vm.callFn(a[0], [v], x.path))), filter: (vm, s, a, x) => list(vm, s.items.filter(v => vm.callFn(a[0], [v], x.path) !== 0)), forEach: (vm, s, a, x) => { for (const v of [...s.items]) vm.callFn(a[0], [v], x.path); },
        toList: (vm, s) => list(vm, s.items), collect: (vm, s) => list(vm, s.items), toArray: (vm, s, a) => vm.array([...s.items], a[0] instanceof JObj && a[0].type ? a[0].type : undefined), stream: (vm, s) => s, parallelStream: (vm, s) => s, iterator: (vm, s) => vm.make('iter', { items: [...s.items], i: 0 }), listIterator: (vm, s) => vm.make('iter', { items: [...s.items], i: 0 }),
        sorted: (vm, s) => s, distinct: (vm, s) => s, flatMap: (vm, s, a, x) => list(vm, s.items.flatMap(v => iter(vm.callFn(a[0], [v], x.path)))), mapToObj: (vm, s, a, x) => list(vm, s.items.map(v => vm.callFn(a[0], [v], x.path))), anyMatch: (vm, s, a, x) => vm.S.bool(s.items.reduce((c, v) => vm.S.or(c, vm.S.truth(vm.num(vm.callFn(a[0], [v], x.path)))), vm.S.F)),
        findFirst: (vm, s) => vm.make('optional', { value: s.items.length ? s.items[0] : null }), limit: (vm, s, a) => list(vm, s.items.slice(0, a[0])), skip: (vm, s, a) => list(vm, s.items.slice(a[0])), count: (vm, s) => s.items.length
    };
    K.list = Object.assign({
        add: (vm, s, a) => { remember(vm, s); if (a.length > 1 && typeof a[0] === 'number') { s.items.splice(a[0], 0, a[1]); return undefined; } if (!s.set || !s.items.includes(a[0])) s.items.push(a[0]); return 1; },
        addAll: (vm, s, a) => { remember(vm, s); s.items.push(...iter(a[a.length - 1])); return 1; }, addLast: (vm, s, a) => { remember(vm, s); s.items.push(a[0]); }, addFirst: (vm, s, a) => { remember(vm, s); s.items.unshift(a[0]); }, push: (vm, s, a) => { remember(vm, s); s.items.push(a[0]); return a[0]; },
        get: (vm, s, a, x) => vm.arrayLoad(s, a[0], x.path), getFirst: (vm, s) => s.items[0] || null, getLast: (vm, s) => s.items[s.items.length - 1] || null, peek: (vm, s) => s.items[s.items.length - 1] || null, size: (vm, s) => s.items.length, isEmpty: (vm, s) => (s.items.length ? 0 : 1),
        set: (vm, s, a) => { remember(vm, s); const old = s.items[a[0]]; if (typeof a[0] === 'number') s.items[a[0]] = a[1]; return old === undefined ? null : old; }, contains: (vm, s, a) => vm.S.bool(s.items.reduce((c, v) => vm.S.or(c, vm.same(v, a[0])), vm.S.F)), indexOf: (vm, s, a) => s.items.indexOf(a[0]),
        remove: (vm, s, a) => { remember(vm, s); const i = typeof a[0] === 'number' ? a[0] : s.items.indexOf(a[0]); if (i >= 0) s.items.splice(i, 1); return i >= 0 ? 1 : 0; }, clear: (vm, s) => { remember(vm, s); s.items = []; }, reverse: (vm, s) => list(vm, [...s.items].reverse()), subList: (vm, s, a) => list(vm, s.items.slice(a[0], a[1])),
        build: (vm, s) => s, of: listOf, asList: (vm, s) => s, addArray: () => {}, trim: () => {}, removeIf: () => 0, sort: () => {}, equals: (vm, s, a) => (s === a[0] ? 1 : 0), hashCode: (vm, s) => s.id
    }, stream);
    K.arr = { clone: (vm, s) => vm.array([...s.items], s.type), getClass: (vm, s) => vm.classRef(s.cls), equals: (vm, s, a) => (s === a[0] ? 1 : 0), hashCode: (vm, s) => s.id };
    K.iter = { hasNext: (vm, s) => (s.i < s.items.length ? 1 : 0), next: (vm, s) => { const v = s.items[s.i++]; return v === undefined ? null : v; } };
    const statics = { of: listOf, copyOf: (vm, _, a) => list(vm, iter(a[0])), builder: vm => list(vm, []), asList: listOf, newArrayList: (vm, _, a) => list(vm, a.length ? flat(vm, a) : []), newLinkedList: vm => list(vm, []), newHashSet: (vm, _, a) => list(vm, a.length ? flat(vm, a) : []), withSize: (vm, _, a) => list(vm, new Array(Math.min(+a[0] || 0, 256)).fill(a[1])), create: vm => list(vm, []) };
    for (const n of ['List', 'Collection']) C[n] = statics;
    C.Arrays = { asList: listOf, stream: (vm, _, a) => list(vm, iter(a[0])), fill: (vm, _, a) => { if (a[0] instanceof JObj && a[0].items && a.length === 2) a[0].items.fill(a[1]); }, copyOf: (vm, _, a) => vm.array(a[0] instanceof JObj ? a[0].items.slice(0, a[1]) : [], a[0] && a[0].type), sort: () => {}, toString: () => '' };
    C.Lists = Object.assign({ reverse: (vm, _, a) => list(vm, [...iter(a[0])].reverse()) }, statics);
    C.Sets = statics;
    C.Collections = { emptyList: vm => list(vm, []), emptySet: vm => list(vm, []), emptyMap: vm => vm.make('map', { entries: new Map() }), singletonList: (vm, _, a) => list(vm, [a[0]]), singleton: (vm, _, a) => list(vm, [a[0]]), unmodifiableList: same, unmodifiableMap: same, unmodifiableSet: same, unmodifiableCollection: same, synchronizedMap: same, synchronizedList: same, addAll: (vm, _, a) => { if (a[0].items) a[0].items.push(...iter(a[1])); return 1; }, shuffle: () => {} };
    C.Iterables = { concat: (vm, _, a) => list(vm, flat(vm, a).flatMap(iter)), addAll: (vm, _, a) => { if (a[0].items) a[0].items.push(...iter(a[1])); return 1; }, transform: (vm, _, a, x) => list(vm, iter(a[0]).map(v => vm.callFn(a[1], [v], x.path))) };
    C.Stream = Object.assign({ of: listOf, concat: (vm, _, a) => list(vm, a.flatMap(iter)), empty: vm => list(vm, []) });
    C.IntStream = { range: (vm, _, a) => list(vm, Array.from({ length: Math.max(0, Math.min(a[1] - a[0], 1000)) || 0 }, (v, i) => a[0] + i)), rangeClosed: (vm, _, a) => list(vm, Array.from({ length: Math.max(0, Math.min(a[1] - a[0] + 1, 1000)) || 0 }, (v, i) => a[0] + i)) };
    const initMap = (vm, self, a) => { self.kind = 'map'; self.entries = a[0] instanceof JObj && a[0].entries ? new Map(a[0].entries) : new Map(); };
    INIT.Map = initMap;
    const rememberMap = (vm, s) => { if (vm.undo) { const old = new Map(s.entries); vm.undo.push(() => { s.entries = old; }); } };
    const find = (vm, s, k) => { const e = s.entries.get(key(vm, k)); return e ? e[1] : undefined; };
    // a lookup with a symbolic key picks among all entries
    const lookup = (vm, s, k, x, missing) => {
        const exact = find(vm, s, k);
        if (exact !== undefined) return exact;
        const symbolic = k instanceof Sel || (vm.isNum(k) && typeof k !== 'number') || (k instanceof JObj && (k.kind === 'opaque' || k.kind === 'str'));
        if (!symbolic || !s.entries.size || s.entries.size > 64) return missing;
        let out = missing;
        for (const [kk, v] of [...s.entries.values()].reverse()) out = vm.merge(vm.same(k, kk), v, out);
        return out;
    };
    K.map = {
        put: (vm, s, a) => { rememberMap(vm, s); const old = find(vm, s, a[0]); s.entries.set(key(vm, a[0]), [a[0], a[1]]); return old === undefined ? null : old; },
        get: (vm, s, a, x) => lookup(vm, s, a[0], x, null), getOrDefault: (vm, s, a, x) => lookup(vm, s, a[0], x, a[1]), containsKey: (vm, s, a) => (s.entries.has(key(vm, a[0])) ? 1 : 0),
        computeIfAbsent: (vm, s, a, x) => { let v = find(vm, s, a[0]); if (v === undefined) { v = vm.callFn(a[1], [a[0]], x.path); rememberMap(vm, s); s.entries.set(key(vm, a[0]), [a[0], v]); } return v; }, putIfAbsent: (vm, s, a) => { const v = find(vm, s, a[0]); if (v !== undefined) return v; s.entries.set(key(vm, a[0]), [a[0], a[1]]); return null; },
        putAll: (vm, s, a) => { rememberMap(vm, s); if (a[0] instanceof JObj && a[0].entries) for (const [k, v] of a[0].entries) s.entries.set(k, v); return s; }, size: (vm, s) => s.entries.size, isEmpty: (vm, s) => (s.entries.size ? 0 : 1), values: (vm, s) => list(vm, [...s.entries.values()].map(e => e[1])), keySet: (vm, s) => list(vm, [...s.entries.values()].map(e => e[0])),
        entrySet: (vm, s) => list(vm, [...s.entries.values()].map(e => vm.make('entry', { pair: e }))), forEach: (vm, s, a, x) => { for (const e of [...s.entries.values()]) vm.callFn(a[0], [e[0], e[1]], x.path); }, build: (vm, s) => s, buildOrThrow: (vm, s) => s, clear: (vm, s) => { rememberMap(vm, s); s.entries = new Map(); }, remove: (vm, s, a) => { rememberMap(vm, s); const v = find(vm, s, a[0]); s.entries.delete(key(vm, a[0])); return v === undefined ? null : v; }, defaultReturnValue: () => undefined
    };
    K.entry = { getKey: (vm, s) => s.pair[0], getValue: (vm, s) => s.pair[1] };
    C.Map = {
        of: (vm, _, a) => { const m = vm.make('map', { entries: new Map() }); for (let i = 0; i + 1 < a.length; i += 2) m.entries.set(key(vm, a[i]), [a[i], a[i + 1]]); return m; }, builder: vm => vm.make('map', { entries: new Map() }), copyOf: same, entry: (vm, _, a) => vm.make('entry', { pair: [a[0], a[1]] }),
        ofEntries: (vm, _, a) => { const m = vm.make('map', { entries: new Map() }); for (const e of iter(a[0])) m.entries.set(key(vm, e.pair[0]), e.pair); return m; }
    };
    C.Maps = { newHashMap: vm => vm.make('map', { entries: new Map() }), newLinkedHashMap: vm => vm.make('map', { entries: new Map() }), newEnumMap: vm => vm.make('map', { entries: new Map() }), newConcurrentMap: vm => vm.make('map', { entries: new Map() }) };
    // ---- Gson: settings many mods keep as JSON text in their code
    const json = (vm, v) => (v === undefined ? null : vm.make('json', { json: v }, 'com/google/gson/' + (v === null ? 'JsonNull' : Array.isArray(v) ? 'JsonArray' : typeof v === 'object' ? 'JsonObject' : 'JsonPrimitive')));
    const parsed = text => { try { return typeof text === 'string' ? JSON.parse(text) : undefined; } catch (e) { return undefined; } };
    const plain = v => (v instanceof JObj ? (v.kind === 'json' ? v.json : null) : typeof v === 'string' || typeof v === 'number' ? v : null);
    /** No file exists here. A mod that finds none writes its own default first: the one big JSON text in its code. */
    const written = vm => {
        if (vm.defaultJson === undefined) {
            const found = [];
            for (const n of vm.program.names()) { const c = vm.program.get(n); for (const f of (c && c.fields) || []) { const v = f.desc === 'Ljava/lang/String;' && f.constant !== undefined && f.constant !== null ? (f.constant.value !== undefined ? f.constant.value : f.constant) : ''; if (typeof v === 'string' && /^\s*\{[^]{40,}\}\s*$/.test(v)) { const o = parsed(v); if (o) found.push(o); } } }
            vm.defaultJson = found.length === 1 ? found[0] : null;
        }
        return vm.defaultJson;
    };
    const readJson = (vm, a) => {
        const type = a[1] instanceof JObj && a[1].kind === 'class' ? a[1].name : '', text = typeof a[0] === 'string';
        if (type && vm.program.has(type)) { const c = vm.program.get(type), o = c.method && c.method('<init>', '()V') ? vm.create(type, '()V', []) : null, v = text ? parsed(a[0]) : null; if (o && v && o.f) for (const [k, x] of Object.entries(v)) if (typeof x === 'number' || typeof x === 'string') o.f[k] = x; else if (typeof x === 'boolean') o.f[k] = x ? 1 : 0; return o; }
        const v = text ? parsed(a[0]) : written(vm);
        return v === undefined || v === null ? null : json(vm, v);
    };
    C.JsonParser = { parseString: (vm, _, a) => readJson(vm, a), parseReader: (vm, _, a) => readJson(vm, [null]) };
    K.gson = { fromJson: (vm, s, a) => readJson(vm, a), toJson: () => '' };
    INIT.Gson = (vm, self) => { self.kind = 'gson'; };
    INIT.JsonObject = (vm, self) => { self.kind = 'json'; self.json = {}; };
    INIT.JsonArray = (vm, self) => { self.kind = 'json'; self.json = []; };
    INIT.JsonPrimitive = (vm, self, a, x) => { self.kind = 'json'; self.json = plain(a[0]); };
    const member = (s, k) => (s.json && typeof s.json === 'object' && Object.prototype.hasOwnProperty.call(s.json, k) ? s.json[k] : undefined), asNumber = s => { const n = Number(Array.isArray(s.json) ? s.json[0] : s.json); return isFinite(n) ? n : 0; }, asText = s => { const v = Array.isArray(s.json) ? s.json[0] : s.json; return v === null || typeof v === 'object' ? JSON.stringify(v) : String(v); };
    const inside = (vm, s, a) => (a.length ? json(vm, member(s, a[0])) : s), add = (vm, s, a) => { if (Array.isArray(s.json)) s.json.push(plain(a[0])); else s.json[a[0]] = plain(a[1]); };
    K.json = {
        get: (vm, s, a) => json(vm, member(s, a[0])), has: (vm, s, a) => (member(s, a[0]) === undefined ? 0 : 1), getAsJsonObject: inside, getAsJsonArray: inside, getAsJsonPrimitive: inside, add, addProperty: add, deepCopy: (vm, s) => json(vm, JSON.parse(JSON.stringify(s.json))),
        getAsBoolean: (vm, s) => (String(s.json) === 'true' ? 1 : 0), getAsString: (vm, s) => asText(s), toString: (vm, s) => asText(s),
        isJsonObject: (vm, s) => (s.json && typeof s.json === 'object' && !Array.isArray(s.json) ? 1 : 0), isJsonArray: (vm, s) => (Array.isArray(s.json) ? 1 : 0), isJsonPrimitive: (vm, s) => (s.json !== null && typeof s.json !== 'object' ? 1 : 0), isJsonNull: (vm, s) => (s.json === null ? 1 : 0),
        size: (vm, s) => Object.keys(s.json || {}).length, isEmpty: (vm, s) => (Object.keys(s.json || {}).length ? 0 : 1), keySet: (vm, s) => list(vm, Object.keys(s.json || {})),
        entrySet: (vm, s) => list(vm, Object.entries(s.json || {}).map(([k, v]) => vm.make('entry', { pair: [k, json(vm, v)] }))), iterator: (vm, s) => vm.make('iter', { items: Object.values(s.json || {}).map(v => json(vm, v)), i: 0 }), forEach: (vm, s, a, x) => { for (const v of Object.values(s.json || {})) vm.callFn(a[0], [json(vm, v)], x.path); }
    };
    for (const n of ['Double', 'Float', 'Number']) K.json['getAs' + n] = (vm, s) => asNumber(s);
    for (const n of ['Int', 'Long', 'Short', 'Byte']) K.json['getAs' + n] = (vm, s) => Math.trunc(asNumber(s));

    // multi-loader mods find their loader-specific half with a service loader: take the classes that implement the interface
    const services = (vm, type) => {
        const out = [];
        if (!type || !type.name) return out;
        for (const n of vm.program.names()) {
            const c = vm.program.get(n);
            if (!c || c.access & 0x600 || !vm.program.interfacesOf(n).includes(type.name)) continue;
            const m = c.method('<init>', '()V');
            if (m) out.push(n);
        }
        return out.map(n => vm.create(n, '()V', []));
    };
    C.ServiceLoader = { load: (vm, _, a) => { const t = a.find(q => q instanceof JObj && q.kind === 'class'); return vm.internObject('services.' + (t && t.name), () => vm.make('services', { items: services(vm, t) }, 'java/util/ServiceLoader')); } };
    C.ServiceLoader.loadInstalled = C.ServiceLoader.load;
    K.services = {
        findFirst: (vm, s) => vm.make('optional', { value: s.items[0] || null }), iterator: (vm, s) => vm.make('iter', { items: s.items, i: 0 }), forEach: (vm, s, a, x) => { for (const o of s.items) vm.callFn(a[0], [o], x.path); },
        stream: (vm, s) => vm.call('virtual', { owner: 'java/util/List', name: 'stream', desc: '()Ljava/util/stream/Stream;' }, [vm.list(s.items.map(o => vm.make('fn', { native: () => o })))]), reload: () => undefined
    };
    C.Optional = { of: (vm, _, a) => vm.make('optional', { value: a[0] }), ofNullable: (vm, _, a) => vm.make('optional', { value: a[0] }), empty: vm => vm.make('optional', { value: null }) };
    K.optional = {
        isPresent: (vm, s) => vm.S.bool(vm.S.not(vm.same(s.value, null))), isEmpty: (vm, s) => vm.S.bool(vm.same(s.value, null)), get: (vm, s) => s.value, orElse: (vm, s, a) => vm.merge(vm.same(s.value, null), a[0], s.value), orElseThrow: (vm, s) => s.value, orElseGet: (vm, s, a, x) => (s.value === null ? vm.callFn(a[0], [], x.path) : s.value),
        map: (vm, s, a, x) => vm.make('optional', { value: s.value === null ? null : vm.callFn(a[0], [s.value], x.path) }), ifPresent: (vm, s, a, x) => { if (s.value !== null) vm.callFn(a[0], [s.value], x.path); }, filter: (vm, s) => s
    };

    // ---- threads, loggers, reflection: never needed, always harmless
    C.System = { currentTimeMillis: vm => vm.S.v('time.millis'), nanoTime: vm => vm.S.v('time.nanos'), getProperty: () => null, arraycopy: (vm, _, a) => { if (a[0] && a[0].items && a[2] && a[2].items && typeof a[4] === 'number') for (let i = 0; i < a[4]; i++) a[2].items[a[3] + i] = a[0].items[a[1] + i]; }, identityHashCode: (vm, _, a) => (a[0] instanceof JObj ? a[0].id : 0) };
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { JavaVM, JObj, Sel, VMStop };
} else if (typeof self !== 'undefined') {
    self.JavaVM = JavaVM;
    self.JObj = JObj;
    self.Sel = Sel;
    self.VMStop = VMStop;
}
