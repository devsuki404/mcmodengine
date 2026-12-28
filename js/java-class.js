/**
 * Java class-file reader.
 *
 * JavaClass   - one parsed .class file (constant pool, fields, methods, decoded instructions)
 * JavaProgram - every class of a mod by internal name, with superclass-aware method and field lookup
 *
 * Nothing is executed here; js/java-vm.js interprets the decoded instructions.
 */

const JC_ACC = { STATIC: 0x0008, INTERFACE: 0x0200, ABSTRACT: 0x0400, SYNTHETIC: 0x1000, BRIDGE: 0x0040, ENUM: 0x4000 };

class JavaClass {
    /** Returns a JavaClass, or null when the bytes are not a class file. */
    static parse(bytes) {
        try {
            const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
            if (u8.byteLength < 24) return null;
            const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
            if (view.getUint32(0) !== 0xCAFEBABE) return null;
            return new JavaClass(u8, view);
        } catch (e) {
            return null;
        }
    }

    constructor(u8, view) {
        this.u8 = u8;
        this.view = view;
        this.major = view.getUint16(6);
        this.readConstantPool();

        let o = this.end;
        this.access = view.getUint16(o);
        this.name = this.className(view.getUint16(o + 2));
        const superIdx = view.getUint16(o + 4);
        this.superName = superIdx ? this.className(superIdx) : null;
        o += 6;
        this.interfaces = [];
        for (let n = view.getUint16(o), i = 0; i < n; i++) this.interfaces.push(this.className(view.getUint16(o + 2 + i * 2)));
        o += 2 + this.interfaces.length * 2;

        this.fields = [];
        for (let n = view.getUint16(o), i = 0, p = o + 2; ; i++) {
            if (i >= n) { o = p; break; }
            const f = { access: view.getUint16(p), name: this.utf(view.getUint16(p + 2)), desc: this.utf(view.getUint16(p + 4)), constant: undefined };
            p = this.readAttributes(p + 6, (name, at) => {
                if (name === 'ConstantValue') f.constant = this.constant(view.getUint16(at)).value;
            });
            this.fields.push(f);
        }

        this.methods = [];
        for (let n = view.getUint16(o), i = 0, p = o + 2; ; i++) {
            if (i >= n) { o = p; break; }
            const m = {
                cls: this, access: view.getUint16(p), name: this.utf(view.getUint16(p + 2)), desc: this.utf(view.getUint16(p + 4)),
                codeAt: 0, codeLength: 0, maxLocals: 0, isStatic: false, annotations: null, linesAt: 0, _code: null
            };
            m.isStatic = !!(m.access & JC_ACC.STATIC);
            p = this.readAttributes(p + 6, (name, at) => {
                if (name === 'Code') {
                    m.maxLocals = view.getUint16(at + 2);
                    m.codeLength = view.getUint32(at + 4);
                    m.codeAt = at + 8;
                    const ex = m.codeAt + m.codeLength;
                    this.readAttributes(ex + 2 + view.getUint16(ex) * 8, (sub, sat) => {
                        if (sub === 'LineNumberTable') m.linesAt = sat;
                    });
                } else if (name === 'RuntimeVisibleAnnotations') m.annotations = this.readAnnotations(at);
            });
            this.methods.push(m);
        }

        this.bootstraps = [];
        this.annotations = [];
        this.sourceFile = '';
        this.readAttributes(o, (name, at) => {
            if (name === 'BootstrapMethods') {
                let p = at + 2;
                for (let n = view.getUint16(at), i = 0; i < n; i++) {
                    const argc = view.getUint16(p + 2);
                    const args = [];
                    for (let a = 0; a < argc; a++) args.push(view.getUint16(p + 4 + a * 2));
                    this.bootstraps.push({ ref: view.getUint16(p), args });
                    p += 4 + argc * 2;
                }
            } else if (name === 'RuntimeVisibleAnnotations' || name === 'RuntimeInvisibleAnnotations') this.annotations.push(...this.readAnnotations(at));
            else if (name === 'SourceFile') this.sourceFile = this.utf(view.getUint16(at));
        });
        this._methodMap = null;
        this._fieldMap = null;
    }

    // ------------------------------------------------------------------ constant pool
    readConstantPool() {
        const v = this.view;
        const count = v.getUint16(8);
        const tag = this.tag = new Uint8Array(count);
        const at = this.at = new Uint32Array(count);
        this.cache = new Array(count);
        let o = 10;
        for (let i = 1; i < count; i++) {
            const t = tag[i] = v.getUint8(o);
            at[i] = ++o;
            switch (t) {
                case 1: o += 2 + v.getUint16(o); break;
                case 3: case 4: case 9: case 10: case 11: case 12: case 17: case 18: o += 4; break;
                case 5: case 6: o += 8; i++; break;
                case 7: case 8: case 16: case 19: case 20: o += 2; break;
                case 15: o += 3; break;
                default: throw new Error('Unknown constant tag ' + t);
            }
        }
        this.end = o;
    }

    utf(i) {
        if (!i || this.tag[i] !== 1) return '';
        if (this.cache[i] === undefined) {
            const o = this.at[i];
            const len = this.view.getUint16(o);
            const b = this.u8.subarray(o + 2, o + 2 + len);
            let ascii = true;
            for (let k = 0; k < len; k++) if (b[k] > 127) { ascii = false; break; }
            this.cache[i] = ascii && len < 4096 ? String.fromCharCode.apply(null, b) : JavaClass.decoder.decode(b);
        }
        return this.cache[i];
    }

    static get decoder() { return this._decoder || (this._decoder = new TextDecoder('utf-8')); }

    className(i) { return this.utf(this.view.getUint16(this.at[i])); }

    /** Field / method / interface-method reference: { owner, name, desc }. */
    ref(i) {
        if (this.cache[i] === undefined) {
            const o = this.at[i];
            const nat = this.at[this.view.getUint16(o + 2)];
            this.cache[i] = {
                owner: this.className(this.view.getUint16(o)),
                name: this.utf(this.view.getUint16(nat)),
                desc: this.utf(this.view.getUint16(nat + 2))
            };
        }
        return this.cache[i];
    }

    /** Loadable constant: { type: 'int'|'float'|'long'|'double'|'string'|'class'|'handle'|'type'|'dynamic', value }. */
    constant(i) {
        const v = this.view, o = this.at[i];
        switch (this.tag[i]) {
            case 3: return { type: 'int', value: v.getInt32(o) };
            case 4: return { type: 'float', value: v.getFloat32(o) };
            case 5: return { type: 'long', value: v.getInt32(o) * 4294967296 + v.getUint32(o + 4) };
            case 6: return { type: 'double', value: v.getFloat64(o) };
            case 7: return { type: 'class', value: this.className(i) };
            case 8: return { type: 'string', value: this.utf(v.getUint16(o)) };
            case 15: return { type: 'handle', value: Object.assign({ kind: v.getUint8(o) }, this.ref(v.getUint16(o + 1))) };
            case 16: return { type: 'type', value: this.utf(v.getUint16(o)) };
            case 17: return { type: 'dynamic', value: null };
        }
        return { type: 'unknown', value: null };
    }

    /** invokedynamic call site: { name, desc, bootstrap: {owner,name}, args: [constants] }. */
    dynamic(i) {
        const o = this.at[i], v = this.view;
        const bsm = this.bootstraps[v.getUint16(o)];
        const nat = this.at[v.getUint16(o + 2)];
        const site = { name: this.utf(v.getUint16(nat)), desc: this.utf(v.getUint16(nat + 2)), bootstrap: { owner: '', name: '' }, args: [] };
        if (bsm) {
            site.bootstrap = this.constant(bsm.ref).value || site.bootstrap;
            site.args = bsm.args.map(a => this.constant(a));
        }
        return site;
    }

    /** Every string constant of the class (cheap: no code is decoded). */
    strings() {
        const out = [];
        for (let i = 1; i < this.tag.length; i++) if (this.tag[i] === 8) out.push(this.utf(this.view.getUint16(this.at[i])));
        return out;
    }

    /** True when the constant pool mentions a class whose internal name matches the pattern. */
    mentions(pattern) {
        for (let i = 1; i < this.tag.length; i++) if (this.tag[i] === 7 && pattern.test(this.className(i))) return true;
        return false;
    }

    /** All method references of the class: [{owner,name,desc}]. */
    methodRefs() {
        const out = [];
        for (let i = 1; i < this.tag.length; i++) if (this.tag[i] === 10 || this.tag[i] === 11) out.push(this.ref(i));
        return out;
    }

    // ------------------------------------------------------------------ attributes
    readAttributes(o, onAttribute) {
        const v = this.view;
        const n = v.getUint16(o);
        o += 2;
        for (let i = 0; i < n; i++) {
            const name = this.utf(v.getUint16(o));
            const len = v.getUint32(o + 2);
            onAttribute(name, o + 6, len);
            o += 6 + len;
        }
        return o;
    }

    readAnnotations(at) {
        const v = this.view;
        let p = at + 2;
        const value = () => {
            const t = String.fromCharCode(v.getUint8(p++));
            const u16 = () => { const x = v.getUint16(p); p += 2; return x; };
            if (t === 'e') { u16(); return this.utf(u16()); }
            if (t === 'c') return this.utf(u16());
            if (t === '@') return annotation();
            if (t === '[') { const n = u16(); const a = []; for (let i = 0; i < n; i++) a.push(value()); return a; }
            if (t === 's') return this.utf(u16());
            return this.constant(u16()).value;
        };
        const annotation = () => {
            const type = this.utf(v.getUint16(p));
            const n = v.getUint16(p + 2);
            p += 4;
            const values = {};
            for (let i = 0; i < n; i++) { const k = this.utf(v.getUint16(p)); p += 2; values[k] = value(); }
            return { type, values };
        };
        const out = [];
        try { for (let n = v.getUint16(at), i = 0; i < n; i++) out.push(annotation()); } catch (e) { /* malformed annotation: keep what was read */ }
        return out;
    }

    // ------------------------------------------------------------------ members
    method(name, desc) {
        if (!this._methodMap) {
            this._methodMap = new Map();
            for (const m of this.methods) {
                this._methodMap.set(m.name + m.desc, m);
                if (!this._methodMap.has(m.name)) this._methodMap.set(m.name, m);
            }
        }
        return this._methodMap.get(desc ? name + desc : name) || null;
    }

    field(name) {
        if (!this._fieldMap) this._fieldMap = new Map(this.fields.map(f => [f.name, f]));
        return this._fieldMap.get(name) || null;
    }

    get simpleName() { return this.name.split('/').pop(); }
    get isEnum() { return !!(this.access & JC_ACC.ENUM); }
    get isAbstract() { return !!(this.access & JC_ACC.ABSTRACT); }

    /** Source line of an instruction (0 when the class has no debug info). */
    lineOf(method, pc) {
        if (!method.linesAt) return 0;
        const v = this.view, n = v.getUint16(method.linesAt);
        let line = 0, best = -1;
        for (let i = 0; i < n; i++) {
            const start = v.getUint16(method.linesAt + 2 + i * 4);
            if (start <= pc && start > best) { best = start; line = v.getUint16(method.linesAt + 4 + i * 4); }
        }
        return line;
    }

    /**
     * Decodes a method once. Returns { ins: [...], at: Map(pc -> index) }.
     * Instruction: { pc, op, a, b } where a/b hold the decoded operand (constant, reference, jump target...).
     */
    code(method) {
        if (method._code) return method._code;
        if (!method.codeAt) return null;
        const v = this.view, base = method.codeAt, len = method.codeLength;
        const ins = [], at = new Map();
        const s8 = p => v.getInt8(base + p), u8 = p => v.getUint8(base + p), s16 = p => v.getInt16(base + p), u16 = p => v.getUint16(base + p), s32 = p => v.getInt32(base + p);
        let pc = 0;
        while (pc < len) {
            const op = u8(pc);
            const i = { pc, op, a: undefined, b: undefined };
            let size = 1;
            if (op === 0x10) { i.a = s8(pc + 1); size = 2; }                                   // bipush
            else if (op === 0x11) { i.a = s16(pc + 1); size = 3; }                             // sipush
            else if (op === 0x12) { i.a = this.constant(u8(pc + 1)); size = 2; }               // ldc
            else if (op === 0x13 || op === 0x14) { i.a = this.constant(u16(pc + 1)); size = 3; } // ldc_w, ldc2_w
            else if ((op >= 0x15 && op <= 0x19) || (op >= 0x36 && op <= 0x3a) || op === 0xa9) { i.a = u8(pc + 1); size = 2; }
            else if (op === 0x84) { i.a = u8(pc + 1); i.b = s8(pc + 2); size = 3; }            // iinc
            else if ((op >= 0x99 && op <= 0xa8) || op === 0xc6 || op === 0xc7) { i.a = pc + s16(pc + 1); size = 3; } // jumps
            else if (op === 0xaa || op === 0xab) {                                             // tableswitch, lookupswitch
                let p = pc + 1;
                while (p % 4) p++;
                i.a = pc + s32(p);
                i.b = new Map();
                if (op === 0xaa) {
                    const lo = s32(p + 4), hi = s32(p + 8);
                    for (let k = lo; k <= hi; k++) i.b.set(k, pc + s32(p + 12 + (k - lo) * 4));
                    size = p + 12 + (hi - lo + 1) * 4 - pc;
                } else {
                    const n = s32(p + 4);
                    for (let k = 0; k < n; k++) i.b.set(s32(p + 8 + k * 8), pc + s32(p + 12 + k * 8));
                    size = p + 8 + n * 8 - pc;
                }
            }
            else if (op >= 0xb2 && op <= 0xb8) { i.a = this.ref(u16(pc + 1)); size = 3; }      // field access, invoke*
            else if (op === 0xb9) { i.a = this.ref(u16(pc + 1)); size = 5; }                   // invokeinterface
            else if (op === 0xba) { i.a = this.dynamic(u16(pc + 1)); size = 5; }               // invokedynamic
            else if (op === 0xbb || op === 0xbd || op === 0xc0 || op === 0xc1) { i.a = this.className(u16(pc + 1)); size = 3; } // new, anewarray, checkcast, instanceof
            else if (op === 0xbc) { i.a = u8(pc + 1); size = 2; }                              // newarray
            else if (op === 0xc5) { i.a = this.className(u16(pc + 1)); i.b = u8(pc + 3); size = 4; } // multianewarray
            else if (op === 0xc8 || op === 0xc9) { i.a = pc + s32(pc + 1); size = 5; }         // goto_w, jsr_w
            else if (op === 0xc4) {                                                            // wide
                i.op = u8(pc + 1);
                i.a = u16(pc + 2);
                size = 4;
                if (i.op === 0x84) { i.b = s16(pc + 4); size = 6; }
            }
            at.set(pc, ins.length);
            ins.push(i);
            pc += size;
        }
        method._code = { ins, at };
        return method._code;
    }

    /** Splits "(FF[Lx/Y;)V" into { args: ['F','F','[Lx/Y;'], ret: 'V' } (cached). */
    static descriptor(desc) {
        const cache = this._descCache || (this._descCache = new Map());
        let d = cache.get(desc);
        if (d) return d;
        const args = [];
        const end = desc.lastIndexOf(')');
        for (let i = 1; i < end;) {
            const start = i;
            while (desc[i] === '[') i++;
            i = desc[i] === 'L' ? desc.indexOf(';', i) + 1 : i + 1;
            args.push(desc.slice(start, i));
        }
        d = { args, ret: desc.slice(end + 1) };
        cache.set(desc, d);
        return d;
    }
}

class JavaProgram {
    constructor() {
        this.bytes = new Map();   // internal name -> class bytes
        this.parsed = new Map();  // internal name -> JavaClass | null
    }

    /** Registers a class by its path inside the archive ("com/x/Foo.class", also with a source-set prefix). */
    add(path, bytes) {
        this.bytes.set(path.replace(/\.class$/i, '').replace(/^(?:META-INF\/versions\/\d+|BOOT-INF\/classes)\//, ''), bytes);
    }

    has(name) { return this.bytes.has(name); }

    get size() { return this.bytes.size; }

    names() { return [...this.bytes.keys()]; }

    get(name) {
        if (!name) return null;
        let c = this.parsed.get(name);
        if (c === undefined) {
            const b = this.bytes.get(name);
            c = b ? JavaClass.parse(b) : null;
            this.parsed.set(name, c);
        }
        return c;
    }

    /** Class chain inside the mod, starting at name. */
    chain(name) {
        const out = [];
        for (let c = this.get(name), guard = 0; c && guard < 40; c = this.get(c.superName), guard++) out.push(c);
        return out;
    }

    /** First superclass that is not part of the mod ("net/minecraft/world/entity/animal/Animal"). */
    externalSuper(name) {
        let n = name;
        for (let guard = 0; guard < 40; guard++) {
            const c = this.get(n);
            if (!c) return n;
            n = c.superName;
        }
        return n;
    }

    /** All interfaces implemented along the mod part of the class chain (transitive). */
    interfacesOf(name) {
        const seen = new Set();
        const visit = n => { if (seen.has(n)) return; seen.add(n); const c = this.get(n); if (c) c.interfaces.forEach(visit); };
        for (const c of this.chain(name)) c.interfaces.forEach(visit);
        return [...seen];
    }

    /** Is `name` equal to, or a subclass / implementer of, a class matching the test? */
    extendsClass(name, test) {
        const ok = typeof test === 'function' ? test : n => test.test(n);
        for (let n = name, guard = 0; n && guard < 40; guard++) {
            if (ok(n)) return true;
            const c = this.get(n);
            if (!c) return false;
            n = c.superName;
        }
        return false;
    }

    /** Finds a method with code (or abstract) along superclasses, then default interface methods. */
    resolveMethod(owner, name, desc) {
        for (const c of this.chain(owner)) {
            const m = c.method(name, desc);
            if (m) return m;
        }
        for (const i of this.interfacesOf(owner)) {
            const c = this.get(i);
            const m = c && c.method(name, desc);
            if (m && m.codeAt) return m;
        }
        const own = this.get(owner);
        if (own && own.access & JC_ACC.INTERFACE) {
            const m = own.method(name, desc);
            if (m) return m;
        }
        return null;
    }

    /** Name of the mod class that declares a field, or null when it is declared outside the mod. */
    fieldOwner(owner, name) {
        for (const c of this.chain(owner)) if (c.field(name)) return c.name;
        for (const i of this.interfacesOf(owner)) { const c = this.get(i); if (c && c.field(name)) return c.name; }
        return null;
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { JavaClass, JavaProgram, JC_ACC };
} else if (typeof self !== 'undefined') {
    self.JavaClass = JavaClass;
    self.JavaProgram = JavaProgram;
}
