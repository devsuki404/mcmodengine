/**
 * What the symbolic Java interpreter (js/java-vm.js) knows about Minecraft and the common mod libraries.
 *
 * Each entry stands in for a class that is not inside the mod's jar: model parts, layer definitions, keyframe
 * animations, renderers, registries, item and block properties, and Citadel/LLibrary's model helpers. Calls that are not
 * listed return an "unknown" value and are otherwise harmless.
 *
 * Results are collected in vm.mc:
 *   registered  [{ registry, ns, path, holder|value }]     renderers  Map entity type -> renderer factory
 *   layers      Map layer key -> LayerDefinition supplier   attributes Map entity type -> attribute map
 *   clips       keyframe animations played by the model code that is currently running
 */

/* global JavaVM, JObj, Sel, JavaClass, JavaNames */
const MC_DEPS = (typeof module !== 'undefined' && module.exports)
    ? Object.assign({}, require('./java-vm.js'), { JavaClass: require('./java-class.js').JavaClass, JavaNames: require('./java-names.js').JavaNames })
    : { JavaVM, JObj, Sel, JavaClass, JavaNames };

const JavaMinecraft = {
    install(vm) {
        const { JavaVM, JObj, Sel, JavaClass } = MC_DEPS;
        const S = vm.S, T = S.T, PASS = JavaVM.PASS;
        const N = vm.natives, K = N.kind, C = N.cls, INIT = N.init, ST = N.statics;
        const mc = vm.mc = { registered: [], byValue: new Map(), renderers: new Map(), layers: new Map(), attributes: new Map(), clips: [], spawns: [], placements: new Map(), pose: null, rendered: null };
        const num = v => vm.num(v);
        const isStr = v => typeof v === 'string' || (v instanceof JObj && v.kind === 'str');
        const kindOf = v => (v instanceof JObj ? v.kind : v instanceof Sel ? kindOf(v.a) || kindOf(v.b) : '');
        /** Every object a value may be. */
        const options = v => (v instanceof Sel ? [...options(v.a), ...options(v.b)] : v instanceof JObj ? [v] : []);
        mc.options = options;
        const args = desc => JavaClass.descriptor(desc).args;
        const vec = (x, y, z) => vm.make('vec3', { f: Object.assign(Object.create(null), { x, y, z }) });

        // ================================================================== identifiers
        const id = (ns, path) => vm.make('id', { ns, path, label: '' }, 'net/minecraft/resources/ResourceLocation');
        const parseId = s => {
            if (typeof s === 'string') { const i = s.indexOf(':'); return i < 0 ? id('minecraft', s) : id(s.slice(0, i), s.slice(i + 1)); }
            if (s instanceof JObj && s.kind === 'str') {
                const parts = [...s.parts];
                if (typeof parts[0] === 'string' && parts[0].includes(':')) { const i = parts[0].indexOf(':'), ns = parts[0].slice(0, i); parts[0] = parts[0].slice(i + 1); return id(ns, vm.str(...parts.filter(p => p !== ''))); }
                return id('', s);
            }
            return id('', '');
        };
        mc.id = id;
        mc.parseId = parseId;
        const makeId = (vm2, _, a) => {
            if (a.length >= 2 && isStr(a[0]) && isStr(a[1])) return id(a[0], a[1]);
            if (a.length === 2 && typeof a[1] === 'number' && isStr(a[0])) return parseId(a[0]);
            if (a[0] instanceof JObj && a[0].kind === 'arr') return id(a[0].items[0], a[0].items[1]);
            return parseId(a[0]);
        };
        INIT.ResourceLocation = (vm2, self, a) => { const i = makeId(vm2, null, a); self.kind = 'id'; self.ns = i.ns; self.path = i.path; };
        C.ResourceLocation = { fromNamespaceAndPath: makeId, tryBuild: makeId, parse: (v, _, a) => parseId(a[0]), tryParse: (v, _, a) => parseId(a[0]), withDefaultNamespace: (v, _, a) => id('minecraft', a[0]), of: makeId, bySeparator: (v, _, a) => parseId(a[0]) };
        K.id = {
            getPath: (v, s) => s.path, getNamespace: (v, s) => s.ns, toString: (v, s) => vm.str(s.ns, ':', s.path), toLanguageKey: (v, s) => vm.str(s.ns, '.', s.path),
            withPath: (v, s, a, x) => id(s.ns, kindOf(a[0]) === 'fn' ? vm.callFn(a[0], [s.path], x.path) : a[0]), withPrefix: (v, s, a) => id(s.ns, vm.str(a[0], s.path)), withSuffix: (v, s, a) => id(s.ns, vm.str(s.path, a[0])),
            equals: (v, s, a) => { const o = a[0]; if (o instanceof JObj && o.kind === 'id' && typeof o.path === 'string' && typeof s.path === 'string') return o.ns === s.ns && o.path === s.path ? 1 : 0; return S.bool(vm.same(s, o)); }, hashCode: (v, s) => s.id
        };
        mc.idText = o => (o instanceof JObj && o.kind === 'id' && typeof o.path === 'string' && typeof o.ns === 'string' ? o.ns + ':' + o.path : null);

        // ================================================================== math
        const one = n => (v, _, a) => S.fn(n, num(a[0]));
        const lerp = (v, _, a) => S.add(a[1], S.mul(a[0], S.sub(a[2], a[1])));
        const clampedLerp = (v, _, a) => S.add(a[0], S.mul(S.fn('clamp', a[2], 0, 1), S.sub(a[1], a[0])));
        const posMod = (v, _, a) => { const [x, y] = [num(a[0]), num(a[1])]; return typeof x === 'number' && typeof y === 'number' && y ? ((x % y) + y) % y : S.fn('mod', S.add(S.fn('mod', x, y), y), y); };
        C.Mth = {
            cos: one('cos'), sin: one('sin'), sqrt: one('sqrt'), abs: one('abs'), floor: one('floor'), ceil: one('ceil'), square: (v, _, a) => S.mul(a[0], a[0]), sign: one('signum'), invSqrt: (v, _, a) => S.div(1, S.fn('sqrt', a[0])), fastInvSqrt: (v, _, a) => S.div(1, S.fn('sqrt', a[0])),
            clamp: (v, _, a) => S.fn('clamp', num(a[0]), num(a[1]), num(a[2])), lerp, lerpInt: lerp, lerpDiscrete: lerp, rotLerp: lerp, rotLerpRad: lerp, rotlerp: lerp, clampedLerp, atan2: (v, _, a) => S.fn('atan2', a[0], a[1]),
            wrapDegrees: (v, _, a) => { const x = num(a[0]); if (typeof x !== 'number') return x; let r = x % 360; if (r >= 180) r -= 360; if (r < -180) r += 360; return r; },
            positiveModulo: posMod, frac: (v, _, a) => S.sub(a[0], S.fn('floor', a[0])), degreesDifference: (v, _, a) => S.sub(a[1], a[0]), degreesDifferenceAbs: (v, _, a) => S.fn('abs', S.sub(a[1], a[0])), approach: (v, _, a) => a[1], approachDegrees: (v, _, a) => a[1], rotateIfNecessary: (v, _, a) => a[0],
            inverseLerp: (v, _, a) => S.div(S.sub(a[0], a[1]), S.sub(a[2], a[1])), map: (v, _, a) => S.add(a[3], S.mul(S.div(S.sub(a[0], a[1]), S.sub(a[2], a[1])), S.sub(a[4], a[3]))), clampedMap: (v, _, a) => S.add(a[3], S.mul(S.fn('clamp', S.div(S.sub(a[0], a[1]), S.sub(a[2], a[1])), 0, 1), S.sub(a[4], a[3]))),
            triangleWave: (v, _, a) => S.div(S.sub(S.fn('abs', S.sub(S.fn('mod', a[0], a[1]), S.scale(a[1], 0.5))), S.scale(a[1], 0.25)), S.scale(a[1], 0.25)), length: (v, _, a) => S.fn('sqrt', a.reduce((t, q) => S.add(t, S.mul(q, q)), 0)), smoothstep: (v, _, a) => a[0], easeInOutSine: (v, _, a) => S.scale(S.sub(1, S.fn('cos', S.scale(a[0], Math.PI))), 0.5),
            hsvToRgb: () => 0xffffff, equal: (v, _, a) => S.bool(S.cmp('==', a[0], a[1])), nextInt: () => S.v('random.nextInt'), nextFloat: () => S.v('random.nextFloat'), randomBetween: () => S.v('random.nextFloat'), nextDouble: () => S.v('random.nextFloat')
        };
        ST.Mth = { PI: Math.PI, HALF_PI: Math.PI / 2, TWO_PI: Math.PI * 2, DEG_TO_RAD: Math.PI / 180, RAD_TO_DEG: 180 / Math.PI, SQRT_OF_TWO: Math.SQRT2, EPSILON: 1e-5 };
        C.RandomSource = { create: () => vm.internObject('random', () => vm.make('random', { label: 'random' })) };
        INIT.RandomSource = (v, self) => { self.kind = 'random'; self.label = 'random'; };
        K.random = { nextBoolean: () => S.v('random.nextBoolean', { bool: true }), '*': (v, s, a, x) => (args(x.ref.desc).length <= 2 ? S.v('random.' + x.method) : PASS) };
        const vecArgs = a => (a[0] instanceof JObj && a[0].kind === 'vec3' ? [a[0].f.x, a[0].f.y, a[0].f.z] : a.slice(0, 3).map(num));
        INIT.Vec3 = (v, self, a) => { self.kind = 'vec3'; const [x, y, z] = a.length ? vecArgs(a) : [0, 0, 0]; Object.assign(self.f, { x, y, z }); };
        INIT.Vector3f = INIT.Vector3d = INIT.Vec3;
        ST.Vec3 = { ZERO: () => vec(0, 0, 0) };
        const lengthOf = (...p) => S.fn('sqrt', p.reduce((t, q) => S.add(t, S.mul(q, q)), 0));
        K.vec3 = {
            x: (v, s) => s.f.x, y: (v, s) => s.f.y, z: (v, s) => s.f.z, length: (v, s) => lengthOf(s.f.x, s.f.y, s.f.z), lengthSqr: (v, s) => S.add(S.add(S.mul(s.f.x, s.f.x), S.mul(s.f.y, s.f.y)), S.mul(s.f.z, s.f.z)), horizontalDistance: (v, s) => lengthOf(s.f.x, s.f.z), horizontalDistanceSqr: (v, s) => S.add(S.mul(s.f.x, s.f.x), S.mul(s.f.z, s.f.z)),
            add: (v, s, a) => { const b = vecArgs(a); return vec(S.add(s.f.x, b[0]), S.add(s.f.y, b[1]), S.add(s.f.z, b[2])); }, subtract: (v, s, a) => { const b = vecArgs(a); return vec(S.sub(s.f.x, b[0]), S.sub(s.f.y, b[1]), S.sub(s.f.z, b[2])); },
            scale: (v, s, a) => vec(S.mul(s.f.x, a[0]), S.mul(s.f.y, a[0]), S.mul(s.f.z, a[0])), multiply: (v, s, a) => { const b = a.length === 1 && vm.isNum(a[0]) ? [a[0], a[0], a[0]] : vecArgs(a); return vec(S.mul(s.f.x, b[0]), S.mul(s.f.y, b[1]), S.mul(s.f.z, b[2])); },
            mul: (v, s, a) => { const b = a.length === 1 && vm.isNum(a[0]) ? [a[0], a[0], a[0]] : vecArgs(a); Object.assign(s.f, { x: S.mul(s.f.x, b[0]), y: S.mul(s.f.y, b[1]), z: S.mul(s.f.z, b[2]) }); return s; }, set: (v, s, a) => { const b = vecArgs(a); Object.assign(s.f, { x: b[0], y: b[1], z: b[2] }); return s; }, normalize: (v, s) => s, reverse: (v, s) => vec(S.neg(s.f.x), S.neg(s.f.y), S.neg(s.f.z)),
            rotationDegrees: (v, s, a) => vm.make('quat', { axis: [s.f.x, s.f.y, s.f.z], angle: S.scale(a[0], Math.PI / 180) }), rotation: (v, s, a) => vm.make('quat', { axis: [s.f.x, s.f.y, s.f.z], angle: a[0] })
        };
        const AXES = { XP: [1, 0, 0], YP: [0, 1, 0], ZP: [0, 0, 1], XN: [-1, 0, 0], YN: [0, -1, 0], ZN: [0, 0, -1] };
        const axis = (vm2, name) => (AXES[name] ? vm.internObject('axis.' + name, () => vec(...AXES[name])) : undefined);
        ST.Axis = axis;
        ST.Vector3f = axis;
        INIT.Quaternion = (v, self, a) => { self.kind = 'quat'; if (a[0] instanceof JObj && a[0].kind === 'vec3') { self.axis = vecArgs(a); self.angle = a[2] ? S.scale(a[1], Math.PI / 180) : a[1]; } else { self.axis = [0, 0, 0]; self.angle = 0; } };

        // ================================================================== model parts
        const POSE = ['x', 'y', 'z', 'xRot', 'yRot', 'zRot'];
        const initPart = (self, name, u, v, texW, texH) => {
            self.kind = 'part';
            self.cubes = [];
            self.children = [];
            self.parent = null;
            self.name = name || '';
            self.texW = texW || 64;
            self.texH = texH || 32;
            Object.assign(self.f, { x: 0, y: 0, z: 0, xRot: 0, yRot: 0, zRot: 0, xScale: 1, yScale: 1, zScale: 1, visible: 1, skipDraw: 0, isHidden: 0, mirror: 0, texU: u || 0, texV: v || 0, offsetX: 0, offsetY: 0, offsetZ: 0 });
            return self;
        };
        mc.newPart = (name, u, v, w, h) => initPart(vm.alloc('net/minecraft/client/model/geom/ModelPart'), name, u, v, w, h);
        INIT.ModelPart = (v, self, a) => {
            const owner = a.find(x => x instanceof JObj && (x.kind === 'model' || (x.kind !== 'list' && x.kind !== 'map' && x.f && ('texWidth' in x.f || 'textureWidth' in x.f))));
            const name = a.find(x => typeof x === 'string');
            const n = a.filter(x => typeof x === 'number');
            const w = owner ? num(owner.f.textureWidth || owner.f.texWidth) : 0, h = owner ? num(owner.f.textureHeight || owner.f.texHeight) : 0;
            if (!owner && n.length >= 4) initPart(self, name, n[2], n[3], n[0], n[1]);
            else initPart(self, name, n[0], n[1], typeof w === 'number' ? w : 64, typeof h === 'number' ? h : 32);
            if (a[0] instanceof JObj && a[0].kind === 'list' && a[1] instanceof JObj && a[1].kind === 'map') { for (const [k, c] of a[1].entries.values()) if (kindOf(c) === 'part') { c.name = String(k); c.parent = self; self.children.push(c); } }
            if (owner) (owner.partList = owner.partList || []).push(self);
        };
        /** Reads the many addBox overloads by their descriptor. */
        const readBox = (desc, a, base) => {
            const types = args(desc);
            let i = 0;
            const box = { u: base.u, v: base.v, mirror: base.mirror, inflate: [0, 0, 0], faces: null, texScale: null };
            if (types[0] === 'Ljava/lang/String;') i++;
            const n = [];
            while (n.length < 6 && i < types.length && 'FID'.includes(types[i])) { n.push(num(a[i])); i++; }
            if (n.length < 6) return null;
            const rest = [];
            for (; i < types.length; i++) {
                const t = types[i], val = a[i];
                if (t === 'Z') box.mirror = num(val);
                else if (t === 'F' || t === 'D') rest.push(num(val));
                else if (t === 'I') { box.u = num(val); box.v = num(a[++i]); }
                else if (kindOf(val) === 'deform') box.inflate = [val.gx, val.gy, val.gz];
                else if (kindOf(val) === 'list') box.faces = val.items.map(q => String(q && q.name || '').toLowerCase());
            }
            if (rest.length === 1) box.inflate = [rest[0], rest[0], rest[0]];
            else if (rest.length === 3) box.inflate = rest;
            else if (rest.length === 2) box.texScale = rest;
            const c = q => (typeof q === 'number' ? q : S.evaluate(q, () => 0));
            Object.assign(box, { x: c(n[0]), y: c(n[1]), z: c(n[2]), w: c(n[3]), h: c(n[4]), d: c(n[5]), u: c(box.u), v: c(box.v), mirror: !!c(box.mirror), inflate: box.inflate.map(c) });
            return box;
        };
        const each = (x, path, f) => vm.each(x, path, f);
        const adjust = (s, key, delta, path) => vm.setKey(s, key, S.add(vm.pick(num(s.f[key]), path), delta), path, 'F');
        const set = (s, key, value, path) => vm.setKey(s, key, num(value), path, 'F');
        const snapshot = s => POSE.concat('xScale', 'yScale', 'zScale').map(k => s.f[k]);
        const DEFAULTS = [['defaultRotationX', 'xRot'], ['defaultRotationY', 'yRot'], ['defaultRotationZ', 'zRot'], ['defaultPositionX', 'x'], ['defaultPositionY', 'y'], ['defaultPositionZ', 'z']];
        const saveDefault = s => { s.def = snapshot(s); for (const [d, k] of DEFAULTS) s.f[d] = s.f[k]; };
        const wave = (s, key, a, path) => { // speed, degree, invert, offset, weight, limbSwing, limbSwingAmount
            const [speed, degree, invert, offset, weight, f, f1] = a.map(num);
            const v = S.add(S.mul(S.mul(S.fn('cos', S.add(S.mul(f, speed), offset)), degree), f1), S.mul(weight, f1));
            adjust(s, key, S.mul(v, S.ite(S.truth(invert), -1, 1)), path);
        };
        const bob = (speed, degree, bounce, f, f1) => {
            const w = S.mul(S.mul(S.fn('sin', S.mul(f, speed)), f1), degree);
            return S.ite(S.truth(bounce), S.neg(S.fn('abs', w)), S.sub(w, S.mul(f1, degree)));
        };
        const addChild = (s, child) => { if (child instanceof Sel) { options(child).forEach(c => addChild(s, c)); return; } if (kindOf(child) !== 'part' || child === s || s.children.includes(child)) return; if (child.parent) child.parent.children = child.parent.children.filter(c => c !== child); child.parent = s; s.children.push(child); };
        const childOf = (s, name) => s.children.find(c => c.name === name) || (s.worn && s.worn[name]) || null;
        const descend = (s, out = []) => { out.push(s); s.children.forEach(c => descend(c, out)); return out; };
        mc.descend = descend;
        K.part = {
            setPos: (v, s, a, x) => { set(s, 'x', a[0], x.path); set(s, 'y', a[1], x.path); set(s, 'z', a[2], x.path); return /V$/.test(x.ref.desc) ? undefined : s; },
            setRotation: (v, s, a, x) => { set(s, 'xRot', a[0], x.path); set(s, 'yRot', a[1], x.path); set(s, 'zRot', a[2], x.path); },
            addBox: (v, s, a, x) => { const b = readBox(x.ref.desc, a, { u: s.f.texU, v: s.f.texV, mirror: s.f.mirror }); if (b) s.cubes.push(b); return /V$/.test(x.ref.desc) ? undefined : s; },
            texOffs: (v, s, a) => { s.f.texU = a[0]; s.f.texV = a[1]; return s; }, setTexSize: (v, s, a) => { if (typeof a[0] === 'number') { s.texW = a[0]; s.texH = a[1]; } return s; }, mirror: (v, s, a) => { s.f.mirror = a.length ? a[0] : 1; return s; },
            addChild: (v, s, a) => { addChild(s, a[a.length - 1]); }, copyFrom: (v, s, a, x) => { each(a[0], x.path, (o, p) => { if (kindOf(o) === 'part' && !(s.wear && s.parent === o)) POSE.concat('xScale', 'yScale', 'zScale').forEach(k => vm.setKey(s, k, o.f[k], p, 'F')); return undefined; }); },
            getChild: (v, s, a) => { let c = childOf(s, a[0]); if (!c) { c = mc.newPart(typeof a[0] === 'string' ? a[0] : '', 0, 0, s.texW, s.texH); c.missing = true; c.parent = s; s.children.push(c); saveDefault(c); } return c; }, hasChild: (v, s, a) => (childOf(s, a[0]) ? 1 : 0), isEmpty: (v, s) => (s.cubes.length ? 0 : 1),
            createPartLookup: (v, s) => vm.make('fn', { native: a => { const p = descend(s).find(q => q.name === a[0]); return vm.make('optional', { value: p || null }); } }),
            resetPose: (v, s, a, x) => resetPart(s, x.path), storePose: (v, s) => vm.make('pose', { v: snapshot(s) }), getInitialPose: (v, s) => vm.make('pose', { v: s.def || snapshot(s) }), setInitialPose: (v, s, a) => { if (a[0] && a[0].v) s.def = [...a[0].v]; },
            loadPose: (v, s, a, x) => { if (a[0] && a[0].v) POSE.concat('xScale', 'yScale', 'zScale').forEach((k, i) => vm.setKey(s, k, a[0].v[i], x.path, 'F')); },
            offsetPos: (v, s, a, x) => { ['x', 'y', 'z'].forEach(k => adjust(s, k, num(a[0].f[k]), x.path)); }, offsetRotation: (v, s, a, x) => { [['xRot', 'x'], ['yRot', 'y'], ['zRot', 'z']].forEach(([k, q]) => adjust(s, k, num(a[0].f[q]), x.path)); }, offsetScale: (v, s, a, x) => { [['xScale', 'x'], ['yScale', 'y'], ['zScale', 'z']].forEach(([k, q]) => adjust(s, k, num(a[0].f[q]), x.path)); },
            getAllParts: (v, s) => vm.list(descend(s)), translateAndRotate: (v, s, a, x) => { const p = a[0]; if (p instanceof JObj && p.ops) p.ops.push({ t: 'part', part: s, path: x.path }); },
            render: (v, s, a, x) => { if (mc.rendered) mc.rendered.push({ part: s, ops: kindOf(a[0]) === 'stack' ? a[0].ops.slice() : [], path: x.path, scale: ['xScale', 'yScale', 'zScale'].map(k => s.f[k]) }); },
            // Citadel / LLibrary AdvancedModelBox
            updateDefaultPose: (v, s) => { saveDefault(s); }, setDefaultPose: (v, s) => { saveDefault(s); }, setInitToCurrentPose: (v, s) => { saveDefault(s); }, setCurrentPoseToInitValues: (v, s, a, x) => resetPart(s, x.path), resetToDefaultPose: (v, s, a, x) => resetPart(s, x.path),
            setScale: (v, s, a, x) => { ['xScale', 'yScale', 'zScale'].forEach((k, i) => set(s, k, a[a.length === 1 ? 0 : i], x.path)); }, setScaleX: (v, s, a, x) => set(s, 'xScale', a[0], x.path), setScaleY: (v, s, a, x) => set(s, 'yScale', a[0], x.path), setScaleZ: (v, s, a, x) => set(s, 'zScale', a[0], x.path), setShouldScaleChildren: (v, s, a) => { s.scaleChildren = !!a[0]; },
            walk: (v, s, a, x) => wave(s, 'xRot', a, x.path), flap: (v, s, a, x) => wave(s, 'zRot', a, x.path), swing: (v, s, a, x) => wave(s, 'yRot', a, x.path), bob: (v, s, a, x) => adjust(s, 'y', bob(...a.map(num)), x.path), getParent: (v, s) => s.parent,
            transitionTo: (v, s, a, x) => { if (kindOf(a[0]) === 'part') POSE.forEach(k => adjust(s, k, S.mul(S.sub(num(a[0].f[k]), num(s.f[k])), S.div(num(a[1]), num(a[2]))), x.path)); }, getChildModels: (v, s) => vm.list([...s.children]), copyModelAngles: (v, s, a, x) => K.part.copyFrom(v, s, a, x), getName: (v, s) => s.name
        };
        const resetPart = (s, path) => { if (s.def) POSE.forEach((k, i) => vm.setKey(s, k, s.def[i], path, 'F')); };

        // ================================================================== layer definitions (1.17+)
        INIT.CubeDeformation = (v, self, a) => { self.kind = 'deform'; const n = a.map(num).map(q => (typeof q === 'number' ? q : 0)); [self.gx, self.gy, self.gz] = n.length === 3 ? n : [n[0] || 0, n[0] || 0, n[0] || 0]; };
        const deform = (x, y, z) => vm.make('deform', { gx: x, gy: y, gz: z });
        ST.CubeDeformation = { NONE: () => deform(0, 0, 0) };
        K.deform = { extend: (v, s, a) => deform(s.gx + num(a[0]), s.gy + num(a.length === 3 ? a[1] : a[0]), s.gz + num(a.length === 3 ? a[2] : a[0])) };
        C.CubeListBuilder = { create: () => vm.make('cubes', { list: [], u: 0, v: 0, mirrored: 0 }) };
        INIT.CubeListBuilder = (v, self) => { self.kind = 'cubes'; Object.assign(self, { list: [], u: 0, v: 0, mirrored: 0 }); };
        K.cubes = {
            texOffs: (v, s, a) => { s.u = a[0]; s.v = a[1]; return s; }, mirror: (v, s, a) => { s.mirrored = a.length ? a[0] : 1; return s; },
            addBox: (v, s, a, x) => { const b = readBox(x.ref.desc, a, { u: s.u, v: s.v, mirror: s.mirrored }); if (b) s.list.push(b); return s; }, getCubes: (v, s) => vm.list([])
        };
        const pose = (...v) => vm.make('pose', { v: [...v, ...[0, 0, 0, 0, 0, 0, 1, 1, 1].slice(v.length)] });
        ST.PartPose = { ZERO: () => pose(0, 0, 0, 0, 0, 0) };
        C.PartPose = { offset: (v, _, a) => pose(num(a[0]), num(a[1]), num(a[2])), offsetAndRotation: (v, _, a) => pose(...a.map(num)), rotation: (v, _, a) => pose(0, 0, 0, ...a.map(num)) };
        K.pose = {
            translated: (v, s, a) => pose(S.add(s.v[0], a[0]), S.add(s.v[1], a[1]), S.add(s.v[2], a[2]), ...s.v.slice(3)), withScale: (v, s, a) => pose(...s.v.slice(0, 6), a[0], a[0], a[0]),
            scaled: (v, s, a) => { const k = a.length === 3 ? a : [a[0], a[0], a[0]]; return pose(S.mul(s.v[0], k[0]), S.mul(s.v[1], k[1]), S.mul(s.v[2], k[2]), ...s.v.slice(3, 6), S.mul(s.v[6], k[0]), S.mul(s.v[7], k[1]), S.mul(s.v[8], k[2])); },
            x: (v, s) => s.v[0], y: (v, s) => s.v[1], z: (v, s) => s.v[2], xRot: (v, s) => s.v[3], yRot: (v, s) => s.v[4], zRot: (v, s) => s.v[5]
        };
        const partdef = (cubes, p) => vm.make('partdef', { cubes: cubes || [], pose: p || [0, 0, 0, 0, 0, 0, 1, 1, 1], children: new Map() });
        const mesh = root => vm.make('mesh', { root: root || partdef() });
        INIT.MeshDefinition = (v, self) => { self.kind = 'mesh'; self.root = partdef(); };
        const transformMesh = (m, f) => mesh(Object.assign(partdef(m.root.cubes, f(m.root.pose)), { children: new Map(m.root.children) }));
        K.mesh = { getRoot: (v, s) => s.root, transformed: (v, s, a, x) => transformMesh(s, p => { const r = vm.callFn(a[0], [vm.make('pose', { v: [...p] })], x.path); return r && r.v ? r.v : p; }), apply: (v, s, a, x) => applyTransformer(s, a[0], x.path) };
        const applyTransformer = (m, t, path) => (kindOf(t) === 'babymesh' ? babyMesh(m, t) : kindOf(t) === 'meshscale' ? transformMesh(m, p => K.pose.translated(vm, K.pose.scaled(vm, { v: p }, [t.scale]), [0, 24.016 * (1 - t.scale), 0]).v) : kindOf(t) === 'fn' ? vm.callFn(t, [m], path) || m : m);
        INIT.BabyModelTransform = (v, self, a) => {
            self.kind = 'babymesh';
            const n = a.map(num).filter(q => typeof q === 'number'), names = a.find(q => q instanceof JObj && q.items);
            self.heads = new Set(names ? names.items : ['head']);
            const p = n.length >= 6 ? n : n.length >= 3 ? [n[0], n[1], n[2], 2, 2, 24] : [0, 5, 2, 2, 2, 24];
            self.head = { move: [0, p[1], p[2]], scale: p[0] ? 1.5 / p[3] : 1 };
            self.body = { move: [0, p[5], 0], scale: 1 / p[4] };
        };
        K.babymesh = { apply: (v, s, a, x) => applyTransformer(a[0], s, x.path) };
        const babyMesh = (m, t) => {
            const out = mesh();
            for (const [name, part] of m.root.children) {
                const how = t.heads.has(name) ? t.head : t.body;
                const p = K.pose.scaled(vm, K.pose.translated(vm, { v: part.pose }, how.move), [how.scale]).v;
                out.root.children.set(name, Object.assign(partdef(part.cubes, p), { children: part.children }));
            }
            return out;
        };
        C.MeshTransformer = { scaling: (v, _, a) => vm.make('meshscale', { scale: num(a[0]) }) };
        ST.MeshTransformer = { IDENTITY: () => vm.make('meshscale', { scale: 1 }) };
        K.partdef = {
            addOrReplaceChild: (v, s, a) => {
                const name = typeof a[0] === 'string' ? a[0] : vm.label(a[0]), old = s.children.get(name);
                const p = kindOf(a[1]) === 'partdef' ? a[1] : partdef(kindOf(a[1]) === 'cubes' ? a[1].list.slice() : [], a[2] && a[2].v ? a[2].v : undefined);
                if (old && old !== p) for (const [k, c] of old.children) if (!p.children.has(k)) p.children.set(k, c);
                s.children.set(name, p);
                return p;
            },
            getChild: (v, s, a) => s.children.get(a[0]) || null, hasChild: (v, s, a) => (s.children.has(a[0]) ? 1 : 0), getChildren: (v, s) => vm.list([...s.children].map(e => vm.make('entry', { pair: e }))), bake: (v, s, a) => bake(s, '', num(a[0]), num(a[1])),
            clearChild: (v, s, a) => { const old = s.children.get(a[0]); const p = partdef([], old ? old.pose : undefined); if (old) p.children = old.children; s.children.set(a[0], p); return p; }, clearRecursively: (v, s) => { const clear = q => { q.cubes = []; q.children.forEach(clear); }; clear(s); return s; }
        };
        C.LayerDefinition = { create: (v, _, a) => vm.make('layerdef', { mesh: a[0], texW: num(a[1]), texH: num(a[2]) }) };
        const bake = (def, name, w, h) => {
            const p = mc.newPart(name, 0, 0, w, h);
            p.cubes = def.cubes.slice();
            POSE.concat('xScale', 'yScale', 'zScale').forEach((k, i) => { p.f[k] = def.pose[i]; });
            saveDefault(p);
            for (const [k, c] of def.children) { const child = bake(c, k, w, h); child.parent = p; p.children.push(child); }
            return p;
        };
        K.layerdef = { bakeRoot: (v, s) => (kindOf(s.mesh) === 'mesh' ? Object.assign(bake(s.mesh.root, 'root', s.texW, s.texH), { isRoot: true }) : mc.newPart('root')), apply: (v, s, a, x) => vm.make('layerdef', { mesh: applyTransformer(s.mesh, a[0], x.path), texW: s.texW, texH: s.texH }) };
        INIT.ModelLayerLocation = (v, self, a) => { self.kind = 'layerloc'; self.id2 = a[0]; self.layer = a[1]; };
        K.layerloc = { model: (v, s) => s.id2, layer: (v, s) => s.layer };
        const layerKey = o => (o instanceof JObj ? (o.kind === 'layerloc' ? (mc.idText(o.id2) || vm.label(o.id2)) + '#' + vm.label(o.layer) : 'x' + o.id) : String(o));
        const addLayer = (v, _, a) => { mc.layers.set(layerKey(a[0]), a[1]); };
        mc.bakeLayer = (loc, path) => {
            const make = mc.layers.get(layerKey(loc));
            const def = make && (kindOf(make) === 'layerdef' ? make : vm.callFn(make, [], path || T));
            if (kindOf(def) === 'layerdef') return K.layerdef.bakeRoot(vm, def);
            const root = Object.assign(mc.newPart('root', 0, 0, 64, 64), { isRoot: true, unresolved: loc });
            if (loc instanceof JObj && loc.kind === 'ext' && loc.owner === 'ModelLayers') {
                root.vanilla = loc.name;
                if (/^PLAYER(_SLIM)?$/.test(loc.name)) return Object.assign(bake(vanillaMeshes.player(deform(0, 0, 0), loc.name !== 'PLAYER'), 'root', 64, 64), { isRoot: true, vanilla: loc.name });
            }
            return root;
        };
        const bakeCall = (v, _, a, x) => (a.length ? mc.bakeLayer(a[0], x.path) : PASS);
        C['EntityRendererProvider$Context'] = { bakeLayer: bakeCall, getModelSet: () => vm.internObject('modelset', () => vm.make('modelset', {})) };
        C.EntityModelSet = { bakeLayer: bakeCall };
        K.modelset = { bakeLayer: bakeCall };
        const vanillaMeshes = {
            humanoid: (g, y, slim) => {
                const root = partdef(), e = d => [g.gx + d, g.gy + d, g.gz + d];
                const add = (n, u, v, b, p, o = {}) => root.children.set(n, partdef([{ x: b[0], y: b[1], z: b[2], w: b[3], h: b[4], d: b[5], u, v, mirror: !!o.mirror, inflate: e(o.grow || 0), faces: null, texScale: null }], [...p, 0, 0, 0, 1, 1, 1]));
                add('head', 0, 0, [-4, -8, -4, 8, 8, 8], [0, y, 0]);
                add('hat', 32, 0, [-4, -8, -4, 8, 8, 8], [0, y, 0], { grow: 0.5 });
                add('body', 16, 16, [-4, 0, -2, 8, 12, 4], [0, y, 0]);
                const arm = slim ? 2.5 : 2;
                add('right_arm', 40, 16, slim ? [-2, -2, -2, 3, 12, 4] : [-3, -2, -2, 4, 12, 4], [-5, arm + y, 0]);
                add('left_arm', slim === undefined ? 40 : 32, slim === undefined ? 16 : 48, slim ? [-1, -2, -2, 3, 12, 4] : [-1, -2, -2, 4, 12, 4], [5, arm + y, 0], { mirror: slim === undefined });
                add('right_leg', 0, 16, [-2, 0, -2, 4, 12, 4], [-1.9, 12 + y, 0]);
                add('left_leg', slim === undefined ? 0 : 16, slim === undefined ? 16 : 48, [-2, 0, -2, 4, 12, 4], [1.9, 12 + y, 0], { mirror: slim === undefined });
                return root;
            },
            /** The 64x64 skin: a left arm and leg of their own, and a second layer around every limb. */
            player: (g, slim) => {
                const root = vanillaMeshes.humanoid(g, 0, !!slim), around = [['jacket', 'body', 16, 32], ['right_sleeve', 'right_arm', 40, 32], ['left_sleeve', 'left_arm', 48, 48], ['right_pants', 'right_leg', 0, 32], ['left_pants', 'left_leg', 0, 48]];
                for (const [name, limb, u, v] of around) { const p = root.children.get(limb); root.children.set(name, partdef(p.cubes.map(c => Object.assign({}, c, { u, v, inflate: c.inflate.map(n => n + 0.25) })), p.pose.slice())); }
                return root;
            },
            quadruped: (h, g) => {
                const root = partdef(), e = [g.gx, g.gy, g.gz];
                const add = (n, u, v, b, p) => root.children.set(n, partdef([{ x: b[0], y: b[1], z: b[2], w: b[3], h: b[4], d: b[5], u, v, mirror: false, inflate: e, faces: null, texScale: null }], [...p, ...[0, 0, 0].slice(p.length - 3), 1, 1, 1].slice(0, 9)));
                add('head', 0, 0, [-4, -4, -8, 8, 8, 8], [0, 18 - h, -6]);
                add('body', 28, 8, [-5, -10, -7, 10, 16, 8], [0, 17 - h, 2, Math.PI / 2, 0, 0]);
                add('right_hind_leg', 0, 16, [-2, 0, -2, 4, h, 4], [-3, 24 - h, 7]);
                add('left_hind_leg', 0, 16, [-2, 0, -2, 4, h, 4], [3, 24 - h, 7]);
                add('right_front_leg', 0, 16, [-2, 0, -2, 4, h, 4], [-3, 24 - h, -5]);
                add('left_front_leg', 0, 16, [-2, 0, -2, 4, h, 4], [3, 24 - h, -5]);
                return root;
            }
        };
        const deformArg = a => a.find(q => kindOf(q) === 'deform') || deform(0, 0, 0);
        C.HumanoidModel = { createMesh: (v, _, a) => mesh(vanillaMeshes.humanoid(deformArg(a), num(a.find(q => vm.isNum(q))) || 0)) };
        // ready-made bodies of vanilla mobs that mods reuse with a texture of their own
        const ready = (root, w, h) => vm.make('layerdef', { mesh: mesh(root), texW: w, texH: h });
        const bony = () => {
            const root = vanillaMeshes.humanoid(deform(0, 0, 0), 0);
            for (const [n, x, y, mirror, u] of [['right_arm', -5, 2, 0, 40], ['left_arm', 5, 2, 1, 40], ['right_leg', -2, 12, 0, 0], ['left_leg', 2, 12, 1, 0]]) root.children.set(n, partdef([{ x: -1, y: u ? -2 : 0, z: -1, w: 2, h: 12, d: 2, u, v: 16, mirror: !!mirror, inflate: [0, 0, 0], faces: null, texScale: null }], [x, y, 0, 0, 0, 0, 1, 1, 1]));
            return root;
        };
        C.SkeletonModel = { createBodyLayer: () => ready(bony(), 64, 32) };
        C.DrownedModel = { createBodyLayer: (v, _, a) => ready(vanillaMeshes.humanoid(deformArg(a), 0, false), 64, 64) };
        C.PlayerModel = { createMesh: (v, _, a) => mesh(vanillaMeshes.player(deformArg(a), !!a.find(q => vm.isNum(q)))) };
        C.QuadrupedModel = { createBodyMesh: (v, _, a) => mesh(vanillaMeshes.quadruped(num(a.find(q => vm.isNum(q))) || 6, deformArg(a))) };

        // ================================================================== model classes
        const MODEL_INPUTS = { young: ['model.young', true], attackTime: ['attackTime'], riding: ['model.riding', true], swimAmount: ['e.swimAmount'], crouching: ['model.crouching', true] };
        const initModel = (self, a) => {
            self.kind = 'model';
            if (self.f.texWidth === undefined) { self.f.texWidth = 64; self.f.texHeight = 32; }
            self.readField = (key, desc) => { const m = MODEL_INPUTS[key]; return m ? S.v(m[0], m[1] ? { bool: true } : null) : /ArmPose$/.test(desc) ? vm.unknown(desc, 'e.' + key) : undefined; };
            const root = a.find(q => kindOf(q) === 'part' && (q.isRoot || !q.parent)), skin = a.find(q => kindOf(q) === 'fn');
            if (root) self.root = root;
            // Function<ResourceLocation, RenderType>: how the model wants its skin drawn
            if (skin) self.skinType = skin;
        };
        INIT.Model = (v, self, a) => initModel(self, a);
        /** How vanilla shrinks babies that share the adult model: [scaleHead, headY, headZ, headScale, bodyScale, bodyY]. */
        const babyArgs = (a, desc) => {
            const t = args(desc), at = t.indexOf('Z');
            const n = at < 0 ? [] : a.slice(at, at + 6).map(num);
            return Object.assign([0, 5, 2, 2, 2, 24], n.filter(q => typeof q === 'number'));
        };
        INIT.AgeableListModel = (v, self, a, x) => { initModel(self, a); self.baby = babyArgs(a, x.ref.desc); };
        INIT.AgeableHierarchicalModel = (v, self, a) => { initModel(self, a); const n = a.map(num).filter(q => typeof q === 'number'); self.babyWhole = [n[0] || 0.5, n[1] === undefined ? 24 : n[1]]; };
        const HUMAN = [['head', 'head'], ['hat', 'hat'], ['body', 'body'], ['rightArm', 'right_arm'], ['leftArm', 'left_arm'], ['rightLeg', 'right_leg'], ['leftLeg', 'left_leg']];
        const QUAD = [['head', 'head'], ['body', 'body'], ['rightHindLeg', 'right_hind_leg'], ['leftHindLeg', 'left_hind_leg'], ['rightFrontLeg', 'right_front_leg'], ['leftFrontLeg', 'left_front_leg'], ['leg1', 'right_hind_leg'], ['leg2', 'left_hind_leg'], ['leg3', 'right_front_leg'], ['leg4', 'left_front_leg']];
        const fromRoot = (self, root, names) => { for (const [field, name] of names) { const c = childOf(root, name) || (name === 'hat' && childOf(root, 'head') && childOf(childOf(root, 'head'), 'hat')); self.f[field] = c || K.part.getChild(vm, root, [name]); } };
        const fromMesh = (self, def, names) => {
            const w = num(self.f.texWidth), h = num(self.f.texHeight), root = bake(def, 'root', w, h);
            self.partList = self.partList || [];
            for (const [field, name] of names) { const c = root.children.find(q => q.name === name); if (c) { c.parent = null; self.f[field] = c; if (!self.partList.includes(c)) self.partList.push(c); } }
        };
        INIT.HumanoidModel = (v, self, a) => {
            initModel(self, a);
            self.baby = [1, 16, 0, 2, 2, 24];
            if (self.root) {
                fromRoot(self, self.root, HUMAN);
                // the second layer of a player's mesh is only drawn by models that list it themselves
                const root = self.root, worn = root.children.filter(c => /^(jacket|(left|right)_(sleeve|pants))$/.test(c.name));
                if (worn.length) { root.worn = Object.assign({}, root.worn, Object.fromEntries(worn.map(c => [c.name, c]))); root.children = root.children.filter(c => !worn.includes(c)); worn.forEach(c => { c.parent = null; }); }
                return;
            }
            const n = a.filter(q => typeof q === 'number');
            if (n.length >= 4) { self.f.texWidth = n[2]; self.f.texHeight = n[3]; }
            fromMesh(self, vanillaMeshes.humanoid(deform(n[0] || 0, n[0] || 0, n[0] || 0), n[1] || 0), HUMAN);
        };
        /** field, part, the limb it lies around */
        const WEAR = [['leftSleeve', 'left_sleeve', 'leftArm'], ['rightSleeve', 'right_sleeve', 'rightArm'], ['leftPants', 'left_pants', 'leftLeg'], ['rightPants', 'right_pants', 'rightLeg'], ['jacket', 'jacket', 'body']];
        INIT.PlayerModel = (v, self, a) => {
            initModel(self, a);
            self.baby = [1, 16, 0, 2, 2, 24];
            self.translucentSkin = true;
            if (self.root) fromRoot(self, self.root, [...HUMAN, ...WEAR]); else {
                const n = a.filter(q => typeof q === 'number');
                self.f.texWidth = 64; self.f.texHeight = 64;
                fromMesh(self, vanillaMeshes.player(deform(n[0] || 0, n[0] || 0, n[0] || 0), !!n[1]), [...HUMAN, ...WEAR]);
            }
            // setupAnim copies the limb's pose to its second layer: the same as a child without a pose of its own
            for (const [field, name, limb] of WEAR) {
                const p = self.f[field], on = self.f[limb];
                if (kindOf(p) !== 'part' || kindOf(on) !== 'part' || p.missing || on.missing) continue;
                if (p.parent !== on) { if (p.parent) p.parent.worn = Object.assign({}, p.parent.worn, { [name]: p }); addChild(on, p); }
                POSE.concat('xScale', 'yScale', 'zScale').forEach((k, i) => { p.f[k] = i < 6 ? 0 : 1; });
                saveDefault(p);
                p.wear = true;
            }
        };
        INIT.QuadrupedModel = (v, self, a, x) => {
            initModel(self, a);
            self.baby = babyArgs(a, x.ref.desc);
            if (self.root) { fromRoot(self, self.root, QUAD); return; }
            const n = a.filter(q => typeof q === 'number');
            fromMesh(self, vanillaMeshes.quadruped(n[0] || 6, deform(n[1] || 0, n[1] || 0, n[1] || 0)), QUAD);
        };
        const DEG = Math.PI / 180;
        const limb = (f, phase, amount, scale) => S.mul(S.scale(S.fn('cos', S.add(S.scale(f, 0.6662), phase)), scale), amount);
        /** The arguments of any setupAnim signature, by meaning. */
        const animArgs = (a, desc) => {
            const t = args(desc), floats = a.filter((q, i) => t[i] === 'F').map(num);
            if (floats.length >= 5) return floats;
            return [S.v('limbSwing'), S.v('limbSwingAmount'), S.v('age'), S.v('headYaw'), S.v('headPitch')];
        };
        const allParts = self => { const out = new Set(self.partList || []); if (self.root) descend(self.root).forEach(p => out.add(p)); for (const k in self.f) for (const q of options(self.f[k])) if (q.kind === 'part') descend(q).forEach(p => out.add(p)); else if (q.items) q.items.forEach(i => { if (kindOf(i) === 'part') options(i).forEach(z => descend(z).forEach(p => out.add(p))); }); return [...out]; };
        mc.allParts = allParts;
        const humanoidAnim = (v, self, a, x) => {
            const [f, f1, age, yaw, pitch] = animArgs(a, x.ref.desc), p = x.path, q = k => self.f[k], riding = S.truth(S.v('model.riding', { bool: true }));
            if (!q('head')) return;
            set(q('head'), 'yRot', S.scale(yaw, DEG), p);
            set(q('head'), 'xRot', S.scale(pitch, DEG), p);
            const seat = (walk, ride) => S.ite(riding, ride, walk);
            set(q('rightArm'), 'xRot', S.add(limb(f, Math.PI, f1, 1), seat(0, -Math.PI / 5)), p);
            set(q('leftArm'), 'xRot', S.add(limb(f, 0, f1, 1), seat(0, -Math.PI / 5)), p);
            set(q('rightLeg'), 'xRot', seat(limb(f, 0, f1, 1.4), -1.4137167), p);
            set(q('leftLeg'), 'xRot', seat(limb(f, Math.PI, f1, 1.4), -1.4137167), p);
            set(q('rightLeg'), 'yRot', seat(0, Math.PI / 10), p); set(q('leftLeg'), 'yRot', seat(0, -Math.PI / 10), p);
            set(q('rightLeg'), 'zRot', seat(0, 0.0785398), p); set(q('leftLeg'), 'zRot', seat(0, -0.0785398), p);
            // up to 1.21.1 every pose starts by putting the parts back where a player has them
            if (/FFFFF\)V$/.test(x.ref.desc)) {
                for (const [k, axis, to] of [['head', 'y', 0], ['body', 'y', 0], ['rightArm', 'y', 2], ['leftArm', 'y', 2], ['rightArm', 'x', -5], ['leftArm', 'x', 5], ['rightArm', 'z', 0], ['leftArm', 'z', 0], ['rightLeg', 'y', 12], ['leftLeg', 'y', 12], ['rightLeg', 'z', 0], ['leftLeg', 'z', 0], ['body', 'xRot', 0]]) if (q(k) && !q(k).missing) set(q(k), axis, to, p);
            }
            const sway = S.add(S.scale(S.fn('cos', S.scale(age, 0.09)), 0.05), 0.05), nod = S.scale(S.fn('sin', S.scale(age, 0.067)), 0.05);
            set(q('rightArm'), 'zRot', sway, p); set(q('leftArm'), 'zRot', S.neg(sway), p);
            adjust(q('rightArm'), 'xRot', nod, p); adjust(q('leftArm'), 'xRot', S.neg(nod), p);
            const swing = S.v('attackTime'), hit = S.fn('sin', S.scale(swing, Math.PI));
            adjust(q('rightArm'), 'xRot', S.scale(hit, -1.2), p);
            if (q('hat') && !q('hat').parent) K.part.copyFrom(vm, q('hat'), [q('head')], x);
        };
        const quadrupedAnim = (v, self, a, x) => {
            const [f, f1, , yaw, pitch] = animArgs(a, x.ref.desc), p = x.path, q = self.f;
            if (!q.head) return;
            set(q.head, 'xRot', S.scale(pitch, DEG), p); set(q.head, 'yRot', S.scale(yaw, DEG), p);
            const legs = q.rightHindLeg && !q.rightHindLeg.missing ? [q.rightHindLeg, q.leftHindLeg, q.rightFrontLeg, q.leftFrontLeg] : [q.leg1, q.leg2, q.leg3, q.leg4];
            legs.forEach((leg, i) => { if (leg) set(leg, 'xRot', limb(f, i === 1 || i === 2 ? Math.PI : 0, f1, 1.4), p); });
        };
        Object.assign(C.HumanoidModel, { setupAnim: humanoidAnim, prepareMobModel: () => {}, setAllVisible: () => {}, translateToHand: () => {}, copyPropertiesTo: () => {} });
        Object.assign(C.QuadrupedModel, { setupAnim: quadrupedAnim });
        const clip = (kind, a, x, extra) => { mc.clips.push(Object.assign({ kind, path: x.path }, extra)); };
        const animDef = o => (kindOf(o) === 'baked' ? o.def : o);
        const playState = (v, self, a, x) => { clip('state', a, x, { state: a[0], def: animDef(a[1]), speed: a.length > 3 ? num(a[3]) : 1 }); };
        const playWalk = (def, a, x) => clip('walk', a, x, { def, time: num(a[0]), amount: num(a[1]), speed: num(a[2]), scale: num(a[3]) });
        C.EntityModel = {
            setupAnim: (v, self, a, x) => { const r = allParts(self); if (r.length && args(x.ref.desc).length === 1) r.forEach(p => resetPart(p, x.path)); }, prepareMobModel: () => {}, renderToBuffer: (v, self, a, x) => { if (mc.rendered) for (const p of mc.roots(self)) K.part.render(vm, p, a, x); }, resetPose: (v, self, a, x) => { allParts(self).forEach(p => resetPart(p, x.path)); },
            root: (v, self) => self.root || mc.newPart('root'), allParts: (v, self) => vm.list(allParts(self)), accept: () => {}, renderType: (v, self, a) => vm.make('rendertype', { type: 'entity', texture: a[0] }), copyPropertiesTo: () => {}, getAnyDescendantWithName: (v, self, a) => vm.make('optional', { value: allParts(self).find(p => p.name === a[0]) || null }),
            parts: (v, self) => vm.list(mc.roots(self)), headParts: () => vm.list([]), bodyParts: (v, self) => vm.list(mc.roots(self)), getAllParts: (v, self) => vm.list(allParts(self)),
            animate: playState, animateWalk: (v, self, a, x) => { playWalk(animDef(a[0]), a.slice(1), x); }, applyStatic: (v, self, a, x) => { clip('static', a, x, { def: animDef(a[0]) }); },
            // Citadel / LLibrary AdvancedEntityModel
            updateDefaultPose: (v, self) => { allParts(self).forEach(saveDefault); }, setInitPose: (v, self) => { allParts(self).forEach(saveDefault); }, resetToDefaultPose: (v, self, a, x) => { allParts(self).forEach(p => resetPart(p, x.path)); }, setToInitPose: (v, self, a, x) => { allParts(self).forEach(p => resetPart(p, x.path)); },
            setRotateAngle: (v, self, a, x) => K.part.setRotation(vm, a[0], a.slice(1), x), setRotationAngle: (v, self, a, x) => K.part.setRotation(vm, a[0], a.slice(1), x), setRotationAngles: () => {},
            walk: (v, self, a, x) => onPart(a[0], x, (b, y) => wave(b, 'xRot', a.slice(1), y)), flap: (v, self, a, x) => onPart(a[0], x, (b, y) => wave(b, 'zRot', a.slice(1), y)), swing: (v, self, a, x) => onPart(a[0], x, (b, y) => wave(b, 'yRot', a.slice(1), y)), bob: (v, self, a, x) => onPart(a[0], x, (b, y) => adjust(b, 'y', bob(...a.slice(1).map(num)), y)),
            moveBox: (v, self, a) => { const [speed, degree, bounce, f, f1] = a.map(num); const w = S.mul(S.mul(S.fn('sin', S.mul(f, speed)), f1), degree); return S.ite(S.truth(bounce), S.neg(S.fn('abs', w)), S.sub(w, S.mul(f1, degree))); }, rotateBox: (v, self, a) => { const [speed, degree, invert, offset, weight, f, f1] = a.map(num); return S.mul(S.add(S.mul(S.mul(S.fn('cos', S.add(S.mul(f, speed), offset)), degree), f1), S.mul(weight, f1)), S.ite(S.truth(invert), -1, 1)); },
            faceTarget: (v, self, a, x) => { const boxes = boxesOf(a[a.length - 1]), n = S.scale(num(a[2]), boxes.length); boxes.forEach(b => onPart(b, x, (q, y) => { adjust(q, 'yRot', S.div(S.scale(num(a[0]), DEG), n), y); adjust(q, 'xRot', S.div(S.scale(num(a[1]), DEG), n), y); })); },
            chainSwing: (v, self, a, x) => chain('yRot', a, x), chainWave: (v, self, a, x) => chain('xRot', a, x), chainFlap: (v, self, a, x) => chain('zRot', a, x),
            progressRotation: (v, self, a, x) => progress(a, x, ['xRot', 'yRot', 'zRot'], 3), progressRotationPrev: (v, self, a, x) => progress(a, x, ['xRot', 'yRot', 'zRot'], 0), progressPosition: (v, self, a, x) => progress(a, x, ['x', 'y', 'z'], 0, true), progressPositionPrev: (v, self, a, x) => progress(a, x, ['x', 'y', 'z'], 0),
            rotate: (v, self, a, x) => { if (kindOf(a[0]) === 'animator') K.animator.rotate(vm, a[0], [a[1], ...a.slice(2).map(q => S.scale(num(q), DEG))], x); }, rotateMinus: (v, self, a, x) => { if (kindOf(a[0]) === 'animator' && kindOf(a[1]) === 'part') K.animator.rotate(vm, a[0], [a[1], ...a.slice(2).map((q, i) => S.sub(S.scale(num(q), DEG), num(a[1].def ? a[1].def[3 + i] : 0)))], x); }
        };
        C.Model = C.EntityModel;
        const onPart = (b, x, f) => { each(b, x.path, (q, p) => { if (kindOf(q) === 'part') f(q, p); return undefined; }); };
        const boxesOf = v => (v instanceof JObj && v.items ? v.items : [v]).filter(q => q instanceof JObj || q instanceof Sel);
        const chain = (key, a, x) => {
            const boxes = boxesOf(a[0]), [speed, degree, root, swing, amount] = a.slice(1).map(num), offset = S.scale(root, Math.PI / (2 * boxes.length));
            boxes.forEach((b, i) => onPart(b, x, (q, y) => adjust(q, key, S.mul(S.mul(S.fn('cos', S.add(S.mul(swing, speed), S.scale(offset, i))), amount), degree), y)));
        };
        const progress = (a, x, keys, base, position) => {
            const [prog, ...rest] = a.slice(1).map(num), divisor = rest[3];
            onPart(a[0], x, (b, y) => keys.forEach((k, i) => {
                const from = base || position ? num(b.def ? b.def[(position ? 0 : 3) + i] : 0) : 0;
                adjust(b, k, S.div(S.mul(prog, S.sub(rest[i], from)), divisor), y);
            }));
        };
        /** Parts a model draws at the top level, in drawing order. */
        mc.roots = self => {
            const parts = allParts(self);
            if (self.root && !self.root.unresolved) return [self.root];
            return parts.filter(p => !p.parent || !parts.includes(p.parent));
        };

        // Citadel ModelAnimator: tick-based keyframes for entity.getAnimation()
        C.ModelAnimator = { create: () => vm.make('animator', { clip: null }) };
        INIT.ModelAnimator = (v, self) => { self.kind = 'animator'; self.clip = null; };
        K.animator = {
            update: () => 1, setAnimation: (v, s, a, x) => { s.clip = { kind: 'citadel', anim: a[0], path: x.path, tick: 0, frames: [], current: new Map() }; mc.clips.push(s.clip); return 1; },
            startKeyframe: (v, s, a) => { if (s.clip) { s.clip.start = s.clip.tick; s.clip.tick += num(a[0]) || 0; } },
            rotate: (v, s, a, x) => transform(s, a, 0, x), move: (v, s, a, x) => transform(s, a, 3, x), scale: () => {},
            endKeyframe: (v, s) => { const c = s.clip; if (c) { c.frames.push({ start: c.start || 0, end: c.tick, hold: false, parts: c.current }); c.current = new Map(); } },
            setStaticKeyframe: (v, s, a) => { K.animator.startKeyframe(v, s, a); if (s.clip) s.clip.frames.push({ start: s.clip.start, end: s.clip.tick, hold: true }); }, resetKeyframe: (v, s, a) => { K.animator.startKeyframe(v, s, a); if (s.clip) { s.clip.current = new Map(); K.animator.endKeyframe(v, s); } }
        };
        const transform = (s, a, at, x) => { if (!s.clip) return; onPart(a[0], x, (b, p) => { const t = s.clip.current.get(b) || [0, 0, 0, 0, 0, 0]; for (let i = 0; i < 3; i++) t[at + i] = S.add(t[at + i], S.ite(typeof s.clip.path === 'object' ? S.assume(p, s.clip.path) : p, num(a[1 + i]), 0)); s.clip.current.set(b, t); }); };
        C.Animation = { create: (v, _, a) => vm.make('citanim', { duration: num(a[a.length - 1]) }) };
        K.citanim = { getDuration: (v, s) => s.duration };

        // ================================================================== vanilla keyframe animations (1.19+)
        C['AnimationDefinition$Builder'] = { withLength: (v, _, a) => vm.make('animbuilder', { length: num(a[0]), loop: false, channels: [] }) };
        K.animbuilder = { looping: (v, s) => { s.loop = true; return s; }, addAnimation: (v, s, a) => { if (kindOf(a[1]) === 'channel') s.channels.push({ bone: vm.label(a[0]), target: a[1].target, frames: a[1].frames }); return s; }, build: (v, s) => vm.make('animdef', { length: s.length, loop: s.loop, channels: s.channels }) };
        INIT.AnimationDefinition = (v, self, a) => { self.kind = 'animdef'; self.length = num(a[0]); self.loop = !!a[1]; self.channels = []; if (a[2] && a[2].entries) for (const [bone, l] of a[2].entries.values()) for (const c of l.items || []) if (kindOf(c) === 'channel') self.channels.push({ bone: vm.label(bone), target: c.target, frames: c.frames }); };
        K.animdef = { bake: (v, s) => vm.make('baked', { def: s }), lengthInSeconds: (v, s) => s.length, looping: (v, s) => (s.loop ? 1 : 0) };
        K.baked = { apply: (v, s, a, x) => { if (kindOf(a[0]) !== '' && !vm.isNum(a[0])) clip('state', a, x, { state: a[0], def: s.def, speed: a.length > 2 ? num(a[2]) : 1 }); else clip('timed', a, x, { def: s.def, time: num(a[0]) }); }, applyWalk: (v, s, a, x) => { playWalk(s.def, a, x); }, applyStatic: (v, s, a, x) => { clip('static', a, x, { def: s.def }); } };
        INIT.AnimationChannel = (v, self, a) => { self.kind = 'channel'; const t = a[0]; self.target = t instanceof JObj ? String(t.name || t.label) : ''; self.frames = a.slice(1).flatMap(q => (q instanceof JObj && q.items ? q.items : [q])).filter(q => kindOf(q) === 'keyframe'); };
        INIT.Keyframe = (v, self, a) => { self.kind = 'keyframe'; self.time = num(a[0]); const vs = a.filter(q => kindOf(q) === 'vec3'); self.pre = vs[0] || vec(0, 0, 0); self.post = vs[1] || self.pre; const i = a[a.length - 1]; self.curve = /CATMULL|CUBIC/i.test(i instanceof JObj ? String(i.name || i.label) : '') ? 'catmullrom' : 'linear'; };
        const rawVec = (v, _, a, x) => { const r = vec(...a.map(num)); if (/^\(DDD\)/.test(x.ref.desc)) r.isScale = true; r.raw = true; return r; };
        C.KeyframeAnimations = { posVec: rawVec, degreeVec: rawVec, scaleVec: rawVec, animate: (v, _, a, x) => { const def = a.find(q => kindOf(q) === 'animdef'); const n = a.filter(q => vm.isNum(q)).map(num); const own = n[0] === undefined || typeof n[0] === 'number' ? null : [...S.vars(n[0])].find(q => q.meta && q.meta.clock); if (def && own) clip('state', a, x, { state: own.meta.clock, def, speed: 1 }); else if (def) clip('timed', a, x, { def, time: S.scale(n[0], 0.02), amount: n[1] }); }, '*': (v, _, a, x) => (/^\((FFF|DDD)\)/.test(x.ref.desc) ? rawVec(v, _, a, x) : PASS) };
        INIT.AnimationState = (v, self) => { self.kind = 'animstate'; };
        K.animstate = { isStarted: (v, s) => S.v('e.' + (s.name || s.label) + '.started', { bool: true, animState: s }), ifStarted: (v, s, a, x) => { vm.callFn(a[0], [s], x.path); }, getAccumulatedTime: (v, s) => S.v('clock.' + s.id, { clock: s }), '*': () => undefined };
        vm.natives.replaced = {
            animstate: (v, s, m, a, path) => {
                if (m.name === '<init>') return PASS;
                const name = vm.names.method(m.name), f = K.animstate[name];
                if (f && name !== '*') return f(vm, s, a, { ref: { owner: m.cls.name, name: m.name, desc: m.desc }, path, method: name, cls: 'AnimationState' });
                // how far a fading state is faded in: playing clips are fully there, Bedrock blends them itself
                return /\)F$/.test(m.desc) && /factor|weight|amount|blend|strength|progress|alpha/i.test(m.name) ? 1 : PASS;
            }
        };

        // ================================================================== drawing: pose stack, render types, renderers
        INIT.PoseStack = (v, self) => { self.kind = 'stack'; self.ops = []; self.saved = []; };
        mc.newStack = () => vm.make('stack', { ops: [], saved: [] }, 'com/mojang/blaze3d/vertex/PoseStack');
        const op = (s, t, v, path) => { s.ops.push({ t, v, path }); };
        K.stack = {
            pushPose: (v, s) => { s.saved.push(s.ops.length); }, popPose: (v, s) => { s.ops.length = s.saved.length ? s.saved.pop() : 0; }, scale: (v, s, a, x) => op(s, 'scale', a.map(num), x.path), translate: (v, s, a, x) => op(s, 'translate', a[0] instanceof JObj ? vecArgs(a) : a.map(num), x.path),
            mulPose: (v, s, a, x) => { if (kindOf(a[0]) === 'quat') op(s, 'rotate', [a[0].axis, a[0].angle], x.path); }, rotateDegrees: (v, s, a, x) => { if (kindOf(a[0]) === 'vec3') op(s, 'rotate', [vecArgs(a), S.scale(num(a[1]), DEG)], x.path); }, last: () => vm.internObject('pose.last', () => vm.make('opaque', { label: 'pose', sym: true }))
        };
        C.RenderType = { '*': (v, _, a, x) => { const t = a.find(q => kindOf(q) === 'id'); return t || a.some(q => q instanceof Sel) ? vm.make('rendertype', { type: x.method, texture: t || a.find(q => q instanceof Sel) }) : PASS; } };
        // render types a mod puts together itself: only the name and the texture matter
        INIT['RenderStateShard$TextureStateShard'] = INIT['RenderState$TextureState'] = (v, self, a) => { self.kind = 'texshard'; self.texture = a.find(q => kindOf(q) === 'id') || a.find(q => q instanceof Sel) || null; };
        const stateBuilder = () => vm.make('rtbuilder', { texture: null });
        C['RenderType$CompositeState'] = C['RenderType$State'] = { '*': (v, s, a, x) => (/Builder;$/.test(x.ref.desc) ? stateBuilder() : PASS) };
        K.rtbuilder = { '*': (v, s, a, x) => { const t = a.find(q => kindOf(q) === 'texshard'); if (t) s.texture = t.texture; return /Builder;$/.test(x.ref.desc) ? s : vm.make('rtstate', { texture: s.texture }); } };
        const plainType = C.RenderType['*'];
        C.RenderType['*'] = (v, s, a, x) => { const st = a.find(q => kindOf(q) === 'rtstate'), name = a.find(q => typeof q === 'string'); return st && /RenderType;$/.test(x.ref.desc) ? vm.make('rendertype', { type: name || x.method, texture: st.texture, custom: true }) : plainType(v, s, a, x); };
        // boats: keeps the water out of the hull and is never seen itself (js/java-mod.js leaves such draws out)
        C.RenderType.waterMask = () => vm.internObject('waterMask', () => vm.make('rendertype', { type: 'waterMask', texture: null }));
        C.RenderTypes = C.RenderType;
        const initRenderer = (self, a) => {
            self.kind = 'renderer';
            const model = a.find(q => kindOf(q) === 'model');
            if (model) self.f.model = model;
            const n = a.filter(q => vm.isNum(q));
            if (n.length) self.f.shadowRadius = n[n.length - 1];
            self.layers = [];
        };
        INIT.EntityRenderer = (v, self, a) => initRenderer(self, a);
        C.EntityRenderer = { addLayer: (v, s, a) => { if (s.layers) s.layers.push(a[0]); return 1; }, getModel: (v, s) => s.f.model || null, scale: () => {}, setupRotations: (v, s, a, x) => { const k = a.find(q => kindOf(q) === 'stack'); if (k && k.ops && !k.ops.some(o => o.t === 'living')) k.ops.push({ t: 'rotate', v: [[0, 1, 0], Math.PI], path: x.path }); }, extractRenderState: () => {}, render: () => {}, getBob: () => S.v('age'), getFlipDegrees: () => 90, isShaking: () => 0, getScale: () => 1, getShadowRadius: (v, s) => s.f.shadowRadius || 0 };
        INIT.RenderLayer = (v, self, a) => { self.kind = 'layer'; self.renderer = a.find(q => kindOf(q) === 'renderer') || null; };
        C.RenderLayer = { getParentModel: (v, s) => (s.renderer && s.renderer.f.model) || vm.unknown('Lnet/minecraft/client/model/EntityModel;', 'parentModel'), getTextureLocation: (v, s, a, x) => (s.renderer ? vm.call('virtual', { owner: s.renderer.cls, name: x.ref.name, desc: x.ref.desc }, [s.renderer, ...a], x.path) : null) };
        const register = (v, _, a) => { const type = resolveHolder(a[0]), f = a[1]; if (type instanceof JObj && f) mc.renderers.set(type, f); };
        for (const n of ['EntityRenderers', 'EntityRenderersEvent$RegisterRenderers', 'EntityRendererRegistry', 'RenderingRegistry', 'EntityRendererFactories', 'EntityRendererRegistryImpl', 'class_5616']) C[n] = { register, registerEntityRenderer: register, registerEntityRenderingHandler: register, registerBlockEntityRenderer: () => {}, '*': (v, s, a, x) => { if (a.length === 2 && /EntityRendererProvider|EntityRendererFactory|class_5617|IRenderFactory/.test(x.ref.desc)) register(v, s, a); return undefined; } };
        for (const n of ['EntityRenderersEvent$RegisterLayerDefinitions', 'EntityModelLayerRegistry', 'ModelLayerRegistry']) C[n] = { registerLayerDefinition: addLayer, registerModelLayer: addLayer, register: addLayer };

        // ================================================================== Minecraft client singletons
        C.Minecraft = { getInstance: () => vm.internObject('mc', () => vm.make('mcclient', { label: 'mc', sym: true }, 'net/minecraft/client/Minecraft')) };
        const TICK = /^(getFrameTime|getPartialTick|getPartialTicks|getDeltaFrameTime|getGameTimeDeltaPartialTick|getGameTimeDeltaTicks|getRealtimeDeltaTicks|getTickDelta)$/;
        K.mcclient = { getEntityModels: () => K.modelset && vm.internObject('modelset', () => vm.make('modelset', {})), '*': (v, s, a, x) => (TICK.test(x.method) || /\)F$/.test(x.ref.desc) ? 1 : PASS) };
        C.DeltaTracker = { '*': () => 1 };
        C['DeltaTracker$Timer'] = { '*': () => 1 };
        C.Timer = { '*': () => 1 };

        // ================================================================== entities
        /** Symbolic entity: every unknown field or getter becomes a symbol named after it. */
        mc.newEntity = (cls, label = 'e') => {
            const e = vm.alloc(cls, 'entity');
            e.sym = true;
            e.label = label;
            e.readField = (key, desc) => entityField(e, key, desc);
            return e;
        };
        const motion = e => vm.internObject('motion.' + e.label, () => vec(S.v(e.label + '.motion.x'), S.v(e.label + '.motion.y'), S.v(e.label + '.motion.z')));
        const BOOLS = new Set(['onGround', 'horizontalCollision', 'verticalCollision', 'noPhysics', 'swinging', 'wasTouchingWater', 'isInPowderSnow', 'orderedToSit', 'jumping', 'dead']);
        /** prevSitProgress, sitProgressO, PREV_COLOR... hold last tick's value; at a full tick they equal the current one. */
        const currentName = key => { const m = /^(?:prev|last|old|o)([A-Z]\w*)$/.exec(key) || /^PREV_(\w+)$/.exec(key); if (m) return /^[A-Z_\d]+$/.test(key) ? m[1] : m[1][0].toLowerCase() + m[1].slice(1); const n = /^(\w+?)(?:O|Old|Prev|0)$/.exec(key); return n ? n[1] : null; };
        const entityField = (e, key, desc) => {
            const now = currentName(key);
            if (now && vm.isModField(e.cls, now)) return vm.getField(e, { owner: e.cls, name: now, desc }, T);
            if (key === 'level') return levelOf();
            if (key === 'entityData') return dataOf(e);
            if (key === 'random') return C.RandomSource.create();
            if (key === 'walkAnimation') return vm.internObject('walk.' + e.label, () => vm.make('walkanim', { entity: e }));
            if (key === 'goalSelector' || key === 'targetSelector') { const g = vm.make('goals', { list: [], target: key === 'targetSelector', entity: e }); e.f[key] = g; return g; }
            if (key === 'xOld' || key === 'xo' || key === 'xPos') return S.v(e.label + '.x');
            if (key === 'yOld' || key === 'yo' || key === 'yPos') return S.v(e.label + '.y');
            if (key === 'zOld' || key === 'zo' || key === 'zPos') return S.v(e.label + '.z');
            if (/^motion[XYZ]$/.test(key)) return motion(e).f[key[6].toLowerCase()];
            if (key === 'animationPosition') return S.v('limbSwing');
            if (/^animationSpeed(Old)?$/.test(key)) return S.v('limbSwingAmount');
            if (key === 'tickCount') return S.v('age');
            if (key === 'deltaMovement') return motion(e);
            if (key === 'type') return vm.unknown(desc, e.label + '.type');
            return BOOLS.has(key) && desc[0] !== 'L' ? S.v(e.label + '.' + key, { bool: true }) : undefined;
        };
        const levelOf = () => vm.internObject('level', () => { const l = vm.make('level', { label: 'level', sym: true }, 'net/minecraft/world/level/Level'); l.readField = key => (key === 'isClientSide' ? 1 : key === 'random' ? C.RandomSource.create() : undefined); return l; });
        K.level = { isClientSide: () => 1, isClientSide$: () => 1, getGameTime: () => S.v('age'), getDayTime: () => S.v('level.dayTime'), isDay: () => S.v('level.isDay', { bool: true }), isNight: () => S.v('level.isNight', { bool: true }), isDaytime: () => S.v('level.isDay', { bool: true }), getRandom: () => C.RandomSource.create() };
        const dataOf = e => vm.internObject('data.' + e.label + e.id, () => vm.make('data', { entity: e, defaults: new Map() }));
        const accessorLabel = o => { const n = o instanceof JObj ? (o.name ? o.name : o.label || 'data' + o.id) : 'data'; return /^PREV_/.test(n) ? n.slice(5) : n; };
        C.SynchedEntityData = { defineId: (v, _, a) => vm.make('accessor', { type: vm.label(a[1]) }) };
        const readData = (v, s, a) => {
            const acc = a[0], name = 'd.' + accessorLabel(acc), type = acc instanceof JObj ? acc.type || '' : '';
            const e = s.entity;
            if (e && e.data && e.data.has(acc)) return e.data.get(acc);
            if (/BOOLEAN/.test(type)) return S.v(name, { bool: true, accessor: acc });
            if (/BYTE|INT|FLOAT|LONG|ROTATIONS/.test(type)) return S.v(name, { accessor: acc });
            if (/STRING/.test(type)) return vm.unknown('Ljava/lang/String;', name);
            return vm.internObject('acc.' + name, () => vm.make('opaque', { label: name, maybeNull: true, sym: true, accessor: acc }, 'java/lang/Object'));
        };
        K.data = { get: readData, define: (v, s, a) => { s.defaults.set(accessorLabel(a[0]), a[1]); return s; }, set: (v, s, a, x) => { const e = s.entity; if (!e || !e.record) return; if (!e.data) e.data = new Map(); const old = e.data.has(a[0]) ? e.data.get(a[0]) : readData(v, { entity: null }, a); if (vm.undo) vm.undo.push(() => { e.data.delete(a[0]); }); (e.written = e.written || new Set()).add(accessorLabel(a[0])); e.data.set(a[0], vm.merge(x.path, a[1], old)); }, build: (v, s) => s };
        const VARLIKE = { getAttackAnim: 'attackTime', getBob: 'age' };
        const STATE = desc => { const d = JavaClass.descriptor(desc); return /^[ZBSIFDJ]$/.test(d.ret) && (d.args.length === 0 || (d.args.length === 1 && d.args[0] === 'F')) ? d.ret : null; };
        K.entity = {
            level: levelOf, getEntityData: (v, s) => dataOf(s), getRandom: () => C.RandomSource.create(), getDeltaMovement: (v, s) => motion(s), position: (v, s) => vec(S.v(s.label + '.x'), S.v(s.label + '.y'), S.v(s.label + '.z')), getX: (v, s) => S.v(s.label + '.x'), getY: (v, s) => S.v(s.label + '.y'), getZ: (v, s) => S.v(s.label + '.z'), getEyeHeight: () => 1,
            getScale: () => 1, getAgeScale: () => 1, isEffectiveAi: () => 0, isControlledByLocalInstance: () => 0, isInvisible: () => 0, isAddedToWorld: () => 1, isAlive: () => 1, isRemoved: () => 0, isSpectator: () => 0, isSilent: () => 0,
            getAttribute: (v, s, a) => vm.make('attrinst', { entity: s, attr: a[0] }), getAttributes: (v, s) => vm.make('attrreg', { entity: s }), getHorizontalDistanceSqr: (v, s, a) => K.vec3.horizontalDistanceSqr(v, a[0]),
            // members that set the mob up; everything they do is recorded elsewhere
            '*': (v, s, a, x) => {
                const t = STATE(x.ref.desc);
                if (!t) return PASS;
                if (VARLIKE[x.method]) return S.v(VARLIKE[x.method]);
                return S.v(s.label + '.' + x.method, t === 'Z' ? { bool: true } : null);
            }
        };
        K.attrinst = { setBaseValue: (v, s, a, x) => { if (x.path !== S.F) (s.entity.attrs = s.entity.attrs || new Map()).set(attrName(s.attr), num(a[0])); }, getValue: (v, s) => S.v('attr.' + attrName(s.attr)) };
        K.attrreg = { registerAttribute: (v, s, a) => vm.make('attrinst', { entity: s.entity, attr: a[0] }) };
        K.walkanim = { position: () => S.v('limbSwing'), speed: () => S.v('limbSwingAmount'), isMoving: () => S.bool(S.cmp('>', S.v('limbSwingAmount'), 1e-5)) };
        const initEntity = self => { if (!self.kind) { self.kind = 'entity'; self.sym = true; self.label = 'e'; self.readField = (key, desc) => entityField(self, key, desc); } };
        INIT.Entity = (v, self) => initEntity(self);
        mc.initEntity = initEntity;
        // goals
        K.goals = { addGoal: (v, s, a, x) => { s.list.push({ priority: num(a[0]), goal: a[1], path: x.path }); }, removeGoal: () => {}, removeAllGoals: () => { }, '*': () => undefined };
        INIT['*goal'] = (v, self, a, x) => { self.kind = 'goal'; self.goalClass = x.cls; self.args = a; self.desc = x.ref.desc; };

        // item stacks: "is this one of my food items?"
        K.stackitem = {
            is: (v, s, a) => S.v('stack is ' + itemLabel(a[0]), { bool: true, item: a[0] }), getItem: (v, s) => s, isEmpty: () => 0, asItem: (v, s) => s, isEdible: () => S.v('stack is edible', { bool: true }), getFoodProperties: () => vm.unknown('Lnet/minecraft/world/food/FoodProperties;', 'food'), '*': (v, s, a, x) => PASS
        };
        const itemLabel = o => { const h = resolveHolder(o); return h instanceof JObj ? h.label || h.kind + h.id : vm.label(h); };
        INIT.ItemStack = (v, self, a) => { self.kind = 'itemstack'; self.item = resolveHolder(a[0]); };
        K.itemstack = { getItem: (v, s) => s.item, is: (v, s, a) => S.bool(vm.same(s.item, resolveHolder(a[0]))) };
        C.Ingredient = { of: (v, _, a) => vm.make('ingredient', { items: a.flatMap(q => (q instanceof JObj && q.items ? q.items : [q])).map(q => (kindOf(q) === 'itemstack' ? q.item : resolveHolder(q))) }) };
        K.ingredient = { test: (v, s, a) => S.bool(s.items.reduce((c, i) => S.or(c, S.truth(S.v('stack is ' + itemLabel(i), { bool: true, item: i }))), S.F)) };
        const tag = (registry, i) => { const t = mc.idText(i) || vm.label(i); return vm.internObject('tag.' + registry + '.' + t, () => vm.make('tag', { registry, tag: t, label: '#' + t })); };
        C.TagKey = { create: (v, _, a) => tag(registryType(a[0]), a[1]) };
        for (const n of ['ItemTags', 'BlockTags', 'EntityTypeTags', 'BiomeTags', 'FluidTags', 'Tags$Items', 'ConventionalItemTags']) C[n] = { create: (v, _, a) => tag(n, kindOf(a[0]) === 'id' ? a[0] : parseId(a[0])), bind: (v, _, a) => tag(n, parseId(a[0])), createWrapper: (v, _, a) => tag(n, parseId(a[0])), makeWrapperTag: (v, _, a) => tag(n, parseId(a[0])), tag: (v, _, a) => tag(n, id(a[0], a[1])) };

        // ================================================================== registries
        const REGISTRY_NAMES = { ENTITIES: 'entity_type', ENTITY_TYPE: 'entity_type', ENTITY_TYPES: 'entity_type', ITEMS: 'item', ITEM: 'item', BLOCKS: 'block', BLOCK: 'block', SOUND_EVENTS: 'sound_event', SOUND_EVENT: 'sound_event', ARMOR_MATERIAL: 'armor_material', CREATIVE_MODE_TAB: 'creative_tab', ENTITY_TYPE_REGISTRY: 'entity_type', ITEM_REGISTRY: 'item', BLOCK_REGISTRY: 'block', SOUND_EVENT_REGISTRY: 'sound_event', MOB_EFFECT: 'mob_effect', MOB_EFFECTS: 'mob_effect', BLOCK_ENTITY_TYPE: 'block_entity_type' };
        const registryType = o => {
            if (!(o instanceof JObj)) return '';
            if (o.kind === 'rkey') return registryType(o.registry) || o.path;
            if (o.kind === 'registry') return o.type;
            const n = String(o.name || '').toUpperCase();
            if (REGISTRY_NAMES[n]) return REGISTRY_NAMES[n];
            const m = String(o.cls || '') + String(o.label || '');
            return /EntityType|class_1299/.test(m) ? 'entity_type' : n.toLowerCase();
        };
        const resolveHolder = o => {
            if (!(o instanceof JObj) || o.kind !== 'holder') return o;
            if (!o.done) {
                o.done = true;
                const r = vm.sandboxFree ? null : null;
                if (o.make) { const v = vm.attempt(() => vm.callFn(o.make, o.args || [], T), 300000).value; o.value = v === undefined ? r : v; }
                if (o.value instanceof JObj && !o.value.regId) { o.value.regId = o.regId; if (!o.value.label || /^(\w+)\.\w+$/.test(o.value.label)) o.value.label = o.regId; }
            }
            return o.value || o;
        };
        mc.resolve = resolveHolder;
        const record = (registry, ns, path, extra) => {
            if (typeof path !== 'string') return null;
            const at = path.indexOf(':');
            if (at > 0) { ns = path.slice(0, at); path = path.slice(at + 1); }
            const e = Object.assign({ registry, ns: typeof ns === 'string' ? ns : '', path }, extra);
            if (!mc.registered.some(r => r.registry === registry && r.ns === e.ns && r.path === path)) mc.registered.push(e);
            return e;
        };
        const holder = (s, name, make, extraArgs) => {
            const path = typeof name === 'string' ? name : mc.idText(name) || vm.label(name);
            const h = vm.make('holder', { registry: s.type, make, args: extraArgs, regId: (path.includes(':') ? '' : (s.ns || '') + ':') + path, done: false, value: null, label: '' });
            record(s.type, s.ns, path, { holder: h });
            return h;
        };
        const newRegistry = (a, type) => vm.make('registry', { type: type || registryType(a.find(q => q instanceof JObj)), ns: a.find(q => typeof q === 'string') || '' });
        for (const n of ['DeferredRegister', 'DeferredRegister$Items', 'DeferredRegister$Blocks', 'DeferredRegister$Entities', 'RegistrationProvider', 'RegistryHelper', 'LazyRegistrar', 'ResourcefulRegistries', 'ResourcefulRegistry']) C[n] = { create: (v, _, a) => newRegistry(a), get: (v, _, a) => newRegistry(a), createItems: (v, _, a) => newRegistry(a, 'item'), createBlocks: (v, _, a) => newRegistry(a, 'block'), createEntities: (v, _, a) => newRegistry(a, 'entity_type') };
        const simple = (cls, base) => (props) => { const o = vm.alloc(cls); o.kind = base; o.base = cls.split('/').pop(); o.props = props; o.bases = [o.base]; return o; };
        const ITEM = 'net/minecraft/world/item/Item', BLOCK = 'net/minecraft/world/level/block/Block';
        const propsOf = (x, kind) => { const r = kindOf(x) === 'fn' ? vm.callFn(x, [], T) : x; return kindOf(r) === kind ? r : newProps(kind); };
        const native = f => vm.make('fn', { native: f });
        K.registry = {
            register: (v, s, a) => {
                if (kindOf(a[0]) === 'id' || isStr(a[0])) { const f = a.find((q, i) => i && (kindOf(q) === 'fn' || (q instanceof JObj && i === a.length - 1))); return holder(s, kindOf(a[0]) === 'id' ? mc.idText(a[0]) : a[0], f, f && f.kind === 'fn' && /Function$/.test(f.iface || '') ? [kindOf(a[0]) === 'id' ? a[0] : id(s.ns, a[0])] : []); }
                if (a.length === 1 && a[0] instanceof JObj) { const o = a[0]; if (o.regName) record(s.type || kindRegistry(o), s.ns, o.regName, { value: o }); return s; }
                return PASS;
            },
            registerAll: (v, s, a) => { for (const o of a.flatMap(q => (q instanceof JObj && q.items ? q.items : [q]))) if (o instanceof JObj && o.regName) record(kindRegistry(o), s.ns, o.regName, { value: o }); },
            registerItem: (v, s, a) => holder(s, a[0], native(() => vm.callFn(a[1], /Supplier$/.test((a[1] && a[1].iface) || '') ? [] : [propsOf(a[2], 'itemprops')], T))), registerSimpleItem: (v, s, a) => holder(s, a[0], native(() => simple(ITEM, 'item')(propsOf(a[1], 'itemprops')))),
            registerBlock: (v, s, a) => holder(s, a[0], native(() => vm.callFn(a[1], [propsOf(a[2], 'blockprops')], T))), registerSimpleBlock: (v, s, a) => holder(s, a[0], native(() => simple(BLOCK, 'block')(propsOf(a[1], 'blockprops')))),
            registerSimpleBlockItem: (v, s, a) => { const h = a.find(q => kindOf(q) === 'holder'), n = typeof a[0] === 'string' ? a[0] : h ? h.regId.split(':').pop() : ''; return holder(s, n, native(() => { const o = simple('net/minecraft/world/item/BlockItem', 'item')(newProps('itemprops')); o.block = h ? resolveHolder(h) : null; return o; })); },
            registerEntityType: (v, s, a) => holder(s, a[0], native(() => { let b = builder(a[1], a[2]); if (a[3]) b = vm.callFn(a[3], [b], T) || b; return K.etbuilder.build(vm, b, []); })),
            getRegistryName: (v, s) => id(s.ns, s.type), getEntries: (v, s) => vm.list(mc.registered.filter(r => r.registry === s.type && r.holder).map(r => r.holder)), '*': () => undefined
        };
        const kindRegistry = o => ({ item: 'item', block: 'block', entitytype: 'entity_type', sound: 'sound_event' }[o.kind] || '');
        K.holder = {
            get: (v, s) => resolveHolder(s), value: (v, s) => resolveHolder(s), asItem: (v, s) => resolveHolder(s), asBlock: (v, s) => resolveHolder(s), getId: (v, s) => parseId(s.regId), getKey: (v, s) => vm.make('rkey', { registry: s, path: parseId(s.regId) }), isPresent: () => 1, isBound: () => 1, toStack: (v, s) => vm.make('itemstack', { item: resolveHolder(s) }), getDelegate: (v, s) => s, asOptional: (v, s) => vm.make('optional', { value: resolveHolder(s) }), getHolder: (v, s) => vm.make('optional', { value: s }), builtInRegistryHolder: (v, s) => s, unwrapKey: (v, s) => vm.make('optional', { value: vm.make('rkey', { registry: s, path: parseId(s.regId) }) }), is: (v, s, a) => (s === a[0] ? 1 : 0),
            '*': (v, s, a, x) => { const o = resolveHolder(s); return o === s ? PASS : vm.call('virtual', x.ref, [o, ...a], x.path); }
        };
        const registerCall = (v, _, a) => {
            const type = registryType(a[0]), key = a[1], value = a[a.length - 1];
            const path = isStr(key) ? key : kindOf(key) === 'id' ? mc.idText(key) : kindOf(key) === 'rkey' ? mc.idText(key.path) : null;
            if (typeof path === 'string') { record(type, 'minecraft', path, { value }); if (value instanceof JObj) { value.regId = path.includes(':') ? path : 'minecraft:' + path; value.label = value.regId; } }
            return value;
        };
        C.Registry = { register: registerCall, registerForHolder: registerCall, registerMapping: registerCall };
        // the registry of registries, asked for one of them by its key
        const pickRegistry = (v, s, a) => { const k = a.find(q => q instanceof JObj); return k && ['ext', 'rkey', 'registry'].includes(kindOf(k)) && registryType(k) ? vm.make('registry', { type: registryType(k), ns: mc.modid || '' }) : k ? PASS : s; };
        const extGet = K.ext.get;
        K.ext.get = (v, s, a, x) => (a.length && s.owner && /Registries$/.test(vm.names.cls(s.owner)) ? pickRegistry(v, s, a) : extGet(v, s, a, x));
        K.ext.getValue = K.ext.getOrThrow = K.ext.getValueOrThrow = (v, s, a, x) => (a.length && s.owner && /Registries$/.test(vm.names.cls(s.owner)) ? pickRegistry(v, s, a) : PASS);
        K.ext.location = K.ext.identifier = (v, s) => (s.owner && /Registries$/.test(vm.names.cls(s.owner)) ? s : PASS);
        C.ResourceKey = { create: (v, _, a) => vm.make('rkey', { registry: a[0], path: a[1] }), createRegistryKey: (v, _, a) => vm.make('rkey', { registry: null, path: a[0] }) };
        K.rkey = { location: (v, s) => s.path, identifier: (v, s) => s.path, registry: (v, s) => (kindOf(s.registry) === 'rkey' ? s.registry.path : s.registry), equals: (v, s, a) => (s === a[0] ? 1 : 0) };
        C.Items = { registerItem: (v, _, a) => { const key = a.find(q => kindOf(q) === 'rkey'), f = a.find(q => kindOf(q) === 'fn'), p = a.find(q => kindOf(q) === 'itemprops') || newProps('itemprops'); const o = f ? vm.callFn(f, [p], T) : simple(ITEM, 'item')(p); if (key) registerCall(v, null, [vm.constantObject('Registries', 'ITEM'), key, o]); return o; } };
        C.Blocks = { register: (v, _, a) => { const key = a.find(q => kindOf(q) === 'rkey'), f = a.find(q => kindOf(q) === 'fn'), p = a.find(q => kindOf(q) === 'blockprops') || newProps('blockprops'); const o = f ? vm.callFn(f, [p], T) : simple(BLOCK, 'block')(p); if (key) registerCall(v, null, [vm.constantObject('Registries', 'BLOCK'), key, o]); return o; } };
        const event = { '*': (v, s, a, x) => PASS, getRegistry: () => vm.make('registry', { type: '', ns: mc.modid || '' }), enqueueWork: (v, s, a, x) => { vm.callFn(a[0], [], x.path); return null; }, register: (v, s, a, x) => {
            const own = JavaMinecraft.libraryCall(x.ref.owner, x.method, x.ref.desc);
            if (own && own !== 'object' && own !== 'events') return vm.natives.library(v, s, a, x);
            // RegisterEvent.register(key, helper -> ...) or (key, id, supplier)
            const type = registryType(a[0]);
            if (a.length === 3) { const i = a[1]; record(type, '', mc.idText(i) || '', { holder: vm.make('holder', { registry: type, make: a[2], args: [], regId: mc.idText(i) || '', done: false, value: null }) }); return undefined; }
            if (kindOf(a[1]) === 'fn') vm.callFn(a[1], [vm.make('registry', { type, ns: mc.modid || '', helper: true })], x.path);
            return undefined;
        } };
        K.event = event;

        // ---- registration helpers of other libraries (Blueprint, Platform, ...): told apart by what they are given
        const callValue = f => (kindOf(f) === 'fn' ? vm.callFn(f, [], T) : f);
        const newObject = (type, a, s) => {
            const f = a.filter(q => kindOf(q) === 'fn');
            if (type === 'entity_type') {
                let b = a.find(q => kindOf(q) === 'etbuilder');
                if (!b && f[0] && a.some(q => kindOf(q) === 'ext')) {
                    b = builder(f[0], a.find(q => kindOf(q) === 'ext'));
                    const n = a.filter(q => vm.isNum(q));
                    if (n.length > 1) { b.width = num(n[0]); b.height = num(n[1]); }
                    if (f[1] && /Consumer$|Operator$|Function$/.test(f[1].iface || '')) { const r = vm.callFn(f[1], [b], T); if (kindOf(r) === 'etbuilder') b = r; }
                }
                if (b) return K.etbuilder.build(vm, b, [s]);
            }
            if (/spawn_?egg/i.test(s)) { const o = simple('net/minecraft/world/item/SpawnEggItem', 'item')(a.find(q => kindOf(q) === 'itemprops') || newProps('itemprops')); const n = a.filter(q => typeof q === 'number'); o.egg = { type: a.find(q => ['fn', 'holder', 'entitytype'].includes(kindOf(q))), primary: n[0], secondary: n[1] }; o.args = a; return o; }
            const kind = type === 'block' ? 'blockprops' : 'itemprops', given = a.find(q => kindOf(q) === kind) || (f[1] && /Supplier$/.test(f[1].iface || '') ? callValue(f[1]) : null);
            if (f[0]) return vm.callFn(f[0], /Supplier$/.test(f[0].iface || '') ? [] : [propsOf(given, kind)], T);
            return given ? simple(type === 'block' ? BLOCK : ITEM, type === 'block' ? 'block' : 'item')(given) : a.find(q => kindRegistry(q || {})) || null;
        };
        vm.natives.library = (v, self, a, x) => {
            const what = JavaMinecraft.libraryCall(x.ref.owner, x.method, x.ref.desc);
            if (!what) return PASS;
            const isType = q => ['holder', 'entitytype'].includes(kindOf(q)) || (kindOf(q) === 'fn' && /Supplier$/.test(q.iface || ''));
            const typeOf = q => resolveHolder(kindOf(q) === 'fn' ? callValue(q) : q);
            if (what === 'layer') { const i = a.findIndex(q => kindOf(q) === 'fn'); if (i > 0) vm.natives.cls.EntityModelLayerRegistry.register(v, null, [a[i - 1], a[i]], x); return undefined; }
            if (what === 'renderer' && a.length > 1 && isType(a[0])) { const t = typeOf(a[0]); if (t instanceof JObj) mc.renderers.set(t, a[1]); return undefined; }
            if (what === 'attributes' && a.length > 1 && isType(a[0])) { putAttributes(v, null, [typeOf(a[0]), a[1]], x); return undefined; }
            if (what === 'placement' && isType(a[0])) { const t = typeOf(a[0]); if (t instanceof JObj) mc.placements.set(t, a.filter(q => kindOf(q) === 'ext').map(q => q.name)); return undefined; }
            if (what === 'events') { for (const f of a) { const t = kindOf(f) === 'fn' && f.handle && vm.descriptorOf(f.handle.desc).pop(); if (t && t[0] === 'L') vm.callFn(f, [mc.newEvent(t.slice(1, -1))], x.path); } return PASS; }
            const at = a.findIndex(q => isStr(q) || kindOf(q) === 'id');
            if (what !== 'object' || at < 0 || a.length < at + 2) return PASS;
            const into = a.slice(0, at).find(q => kindOf(q) === 'registry');
            if (at > 0 && !into) return PASS;
            const name = isStr(a[at]) ? a[at] : mc.idText(a[at]), args = a.slice(at + 1);
            const hints = [x.method, x.cls, vm.names.cls(vm.descriptorOf(x.ref.desc, true).slice(1, -1))];
            let type = into && into.type ? into.type : args.some(q => kindOf(q) === 'etbuilder') || /EntityType\$(EntityFactory|IFactory)|class_1299\$class_4049/.test(x.ref.desc) ? 'entity_type' : '';
            for (const h of hints) if (!type) type = /BlockEntit|TileEntit/.test(h) ? 'block_entity_type' : /Sound/.test(h) ? 'sound_event' : /Item|spawnEgg/i.test(h) ? 'item' : /Block/.test(h) ? 'block' : /Entit|Mob/.test(h) ? 'entity_type' : '';
            const make = native(() => newObject(type, args, /spawnEgg/i.test(x.method) ? 'spawn_egg' : name));
            let value;
            if (!type) { value = vm.attempt(() => vm.callFn(make, [], T), 300000).value; type = value instanceof JObj ? kindRegistry(value) : ''; if (!type) return PASS; }
            const ns = mc.modid || '';
            const h = holder({ type, ns }, name, value ? native(() => value) : make, []);
            if (type === 'block' && !/NoItem|WithoutItem/i.test(x.method) && (/^createBlock|WithItem/.test(x.method) || args.some(q => kindOf(q) === 'itemprops' || (kindOf(q) === 'fn' && /BiFunction$/.test(q.iface || ''))))) {
                const f = args.find(q => kindOf(q) === 'fn' && /BiFunction$/.test(q.iface || '')), p = args.find(q => kindOf(q) === 'itemprops');
                holder({ type: 'item', ns }, name, native(() => { const o = (f && vm.callFn(f, [resolveHolder(h), propsOf(p, 'itemprops')], T)) || simple('net/minecraft/world/item/BlockItem', 'item')(propsOf(p, 'itemprops')); if (o.kind === 'item' && !o.block) o.block = resolveHolder(h); return o; }), []);
            }
            return /^L(net\/minecraft\/world|net\/minecraft\/class_(1299|1792|2248);)/.test(vm.descriptorOf(x.ref.desc, true)) ? resolveHolder(h) : h;
        };
        mc.newEvent = cls => vm.make('event', { label: 'event', sym: true }, cls);

        // ---- entity types
        const builder = (factory, category) => vm.make('etbuilder', { factory, category: category instanceof JObj ? category.name : '', width: 0.6, height: 1.8, fire: false }, 'net/minecraft/world/entity/EntityType$Builder');
        const splitBuilder = a => builder(a.find(q => kindOf(q) === 'fn'), a.find(q => kindOf(q) === 'ext'));
        C['EntityType$Builder'] = { of: (v, _, a) => splitBuilder(a), createNothing: (v, _, a) => splitBuilder(a) };
        for (const n of ['FabricEntityTypeBuilder', 'FabricEntityTypeBuilder$Mob', 'FabricEntityTypeBuilder$Living']) C[n] = { create: (v, _, a) => splitBuilder(a), createMob: (v, _, a) => splitBuilder(a), createLiving: (v, _, a) => splitBuilder(a) };
        C['FabricEntityType$Builder'] = { createMob: (v, _, a, x) => { const b = splitBuilder(a); const f = a.filter(q => kindOf(q) === 'fn'); if (f[1]) vm.callFn(f[1], [b], x.path); return b; }, createLiving: (v, _, a) => splitBuilder(a) };
        K.etbuilder = {
            sized: (v, s, a) => { s.width = num(a[0]); s.height = num(a[1]); return s; }, dimensions: (v, s, a) => { if (kindOf(a[0]) === 'dims') { s.width = a[0].f.width; s.height = a[0].f.height; } return s; }, fireImmune: (v, s) => { s.fire = true; return s; }, entityFactory: (v, s, a) => { s.factory = a[0]; return s; }, spawnGroup: (v, s, a) => { s.category = a[0] && a[0].name; return s; },
            defaultAttributes: (v, s, a, x) => { s.attributes = vm.callFn(a[0], [], x.path); return s; }, spawnRestriction: (v, s, a) => { s.placement = a.filter(q => kindOf(q) === 'ext').map(q => q.name); return s; }, spawnPlacement: (v, s, a) => { s.placement = a.filter(q => kindOf(q) === 'ext').map(q => q.name); return s; },
            build: (v, s, a) => { const t = vm.make('entitytype', { factory: s.factory, category: s.category, width: s.width, height: s.height, fire: s.fire, label: '', buildName: typeof a[0] === 'string' ? a[0] : '' }, 'net/minecraft/world/entity/EntityType'); if (s.attributes) mc.attributes.set(t, s.attributes); if (s.placement) mc.placements.set(t, s.placement); return t; }, '*': (v, s) => s
        };
        K.entitytype = { getDescriptionId: (v, s) => 'entity.' + String(s.regId || '').replace(':', '.'), getDimensions: (v, s) => dims(s.width, s.height), create: (v, s) => vm.unknown('Lnet/minecraft/world/entity/Entity;', 'spawned'), setRegistryName: (v, s, a) => { s.regName = typeof a[0] === 'string' ? (a.length > 1 && typeof a[1] === 'string' ? a[0] + ':' + a[1] : a[0]) : mc.idText(a[0]); return s; }, getKey: (v, s) => (s.regId ? parseId(s.regId) : null), equals: (v, s, a) => (s === a[0] ? 1 : 0), hashCode: (v, s) => s.id };
        // mods with a type builder of their own call the constructor: factory, category, flags, sizes
        INIT.EntityType = (v, self, a, x) => {
            Object.assign(self, { kind: 'entitytype', factory: a.find(q => kindOf(q) === 'fn') || null, category: '', width: 0.6, height: 1.8, fire: false, label: '', buildName: '' });
            const cat = a.find(q => kindOf(q) === 'ext'), size = a.find(q => kindOf(q) === 'dims'), flags = vm.descriptorOf(x.ref.desc).map((t, i) => (t === 'Z' ? a[i] : null)).filter(q => q !== null);
            if (cat) self.category = cat.name;
            if (size) { self.width = size.f.width; self.height = size.f.height; }
            self.fire = flags[2] === 1;
        };
        C.EntityType = { getKey: (v, _, a) => (a[0] instanceof JObj && a[0].regId ? parseId(a[0].regId) : vm.unknown('Lnet/minecraft/resources/ResourceLocation;', 'type.key')) };
        const dims = (w, h) => vm.make('dims', { f: Object.assign(Object.create(null), { width: w, height: h }) });
        C.EntityDimensions = { scalable: (v, _, a) => dims(num(a[0]), num(a[1])), fixed: (v, _, a) => dims(num(a[0]), num(a[1])) };
        K.dims = { scale: (v, s, a) => dims(S.mul(s.f.width, a[0]), S.mul(s.f.height, a[a.length - 1])), width: (v, s) => s.f.width, height: (v, s) => s.f.height, '*': (v, s) => s };

        // ---- attributes
        const ATTR = { GENERIC_MAX_HEALTH: 'MAX_HEALTH', GENERIC_MOVEMENT_SPEED: 'MOVEMENT_SPEED', GENERIC_ATTACK_DAMAGE: 'ATTACK_DAMAGE', GENERIC_FOLLOW_RANGE: 'FOLLOW_RANGE', GENERIC_KNOCKBACK_RESISTANCE: 'KNOCKBACK_RESISTANCE', GENERIC_ARMOR: 'ARMOR', GENERIC_FLYING_SPEED: 'FLYING_SPEED' };
        const attrName = o => { const n = o instanceof JObj ? String(o.name || '') : ''; return ATTR[n] || n; };
        const attrs = base => vm.make('attrs', { map: new Map(Object.entries(base)) }, 'net/minecraft/world/entity/ai/attributes/AttributeSupplier$Builder');
        const LIVING = { MAX_HEALTH: 20, MOVEMENT_SPEED: 0.7 }, HORSE = { MAX_HEALTH: 22, MOVEMENT_SPEED: 0.225, FOLLOW_RANGE: 16 }; // every horse differs: the middle
        const supply = { createMobAttributes: () => attrs({ ...LIVING, FOLLOW_RANGE: 16 }), createLivingAttributes: () => attrs(LIVING), createMonsterAttributes: () => attrs({ ...LIVING, FOLLOW_RANGE: 16, ATTACK_DAMAGE: 2 }), createAnimalAttributes: () => attrs({ ...LIVING, FOLLOW_RANGE: 16 }), createAttributes: () => attrs({ ...LIVING, FOLLOW_RANGE: 16 }), builder: () => attrs({}) };
        C.Entity = Object.assign({ '*': (v, self, a, x) => (/AttributeSupplier\$Builder;$|class_5132\$class_5133;$|MutableAttribute;$/.test(x.ref.desc) && x.kind === 'static' ? attrs(/Horse/.test(x.ref.name) || /Horse$/.test(vm.names.cls(vm.program.externalSuper(x.ref.owner))) ? HORSE : { ...LIVING, FOLLOW_RANGE: 16 }) : PASS) }, supply);
        C.AttributeSupplier = { builder: () => attrs({}) };
        K.attrs = { add: (v, s, a) => { s.map.set(attrName(a[0]), a.length > 1 ? num(a[1]) : s.map.get(attrName(a[0]))); return s; }, build: (v, s) => s, '*': (v, s) => s };
        const putAttributes = (v, _, a, x) => { const type = resolveHolder(a[0]); let at = a[1]; if (kindOf(at) === 'fn') at = vm.callFn(at, [], x.path); if (type instanceof JObj && kindOf(at) === 'attrs') mc.attributes.set(type, at); };
        for (const n of ['EntityAttributeCreationEvent', 'FabricDefaultAttributeRegistry', 'GlobalEntityTypeAttributes', 'DefaultAttributes', 'EntityAttributeRegistry']) C[n] = { put: putAttributes, register: putAttributes };

        // ---- spawning declared in code
        const spawnOf = (type, list, biomes) => { const n = list.map(q => (typeof q === 'number' ? q : vm.isNum(q) ? S.evaluate(q, () => 0) || undefined : undefined)); while (n.length && n.length > 3) n.shift(); return { biomes, type: resolveHolder(type), weight: n[0], min: n[1], max: n[2] }; };
        INIT['MobSpawnSettings$SpawnerData'] = INIT['MobSpawnInfo$Spawners'] = INIT['Biome$SpawnListEntry'] = (v, self, a) => { mc.spawns.push(spawnOf(a[0], a.slice(1).filter(q => vm.isNum(q)))); };
        const biomeSelector = (v, _, a, x) => vm.make('selector', { how: x.method, items: a.flatMap(q => (q instanceof JObj && q.items ? q.items : [q])) });
        C.BiomeSelectors = { '*': biomeSelector };
        C.BiomeModifications = { addSpawn: (v, _, a) => { mc.spawns.push(spawnOf(a[2], a.slice(3).filter(q => vm.isNum(q)), a[0])); }, '*': () => undefined };
        for (const n of ['SpawnPlacements', 'SpawnPlacementRegisterEvent', 'RegisterSpawnPlacementsEvent', 'EntitySpawnPlacementRegistry', 'SpawnRestriction']) C[n] = { register: (v, _, a) => { const t = resolveHolder(a[0]); if (t instanceof JObj) mc.placements.set(t, a.filter(q => kindOf(q) === 'ext').map(q => q.name)); } };

        // ---- items
        const newProps = kind => vm.make(kind, { p: {} }, kind === 'itemprops' ? 'net/minecraft/world/item/Item$Properties' : 'net/minecraft/world/level/block/state/BlockBehaviour$Properties');
        mc.newProps = newProps;
        INIT['Item$Properties'] = (v, self) => { self.kind = 'itemprops'; self.p = {}; };
        const put = (k, f) => (v, s, a, x) => { s.p[k] = f ? f(a, x) : a[0]; return s; };
        const TOOL_PROPS = { sword: 'SwordItem', pickaxe: 'PickaxeItem', axe: 'AxeItem', shovel: 'ShovelItem', hoe: 'HoeItem', spear: 'SpearItem' };
        K.itemprops = {
            food: put('food'), stacksTo: put('stack', a => num(a[0])), durability: put('durability', a => num(a[0])), defaultDurability: put('durability', a => num(a[0])), rarity: put('rarity', a => (a[0] instanceof JObj ? a[0].name : '')), fireResistant: put('fireproof', () => true), craftRemainder: put('remainder'), attributes: put('attributes'), jukeboxPlayable: put('jukebox', () => true), spawnEgg: put('spawnEgg'),
            component: (v, s, a) => { (s.p.components = s.p.components || []).push([vm.label(a[0]), a[1]]); return s; }, humanoidArmor: (v, s, a) => { s.p.armor = { material: a[0], type: a[1] }; return s; }, '*': (v, s, a, x) => { if (TOOL_PROPS[x.method]) s.p.tool = { base: TOOL_PROPS[x.method], args: a }; return s; }
        };
        const initItem = (v, self, a, x) => { self.kind = 'item'; self.props = a.find(q => kindOf(q) === 'itemprops') || newProps('itemprops'); self.base = x.cls; self.args = a; self.block = a.map(q => resolveHolder(q)).find(q => kindOf(q) === 'block') || null; };
        for (const n of ['Item', 'SwordItem', 'PickaxeItem', 'AxeItem', 'ShovelItem', 'HoeItem', 'DiggerItem', 'TieredItem', 'ArmorItem', 'BlockItem', 'ItemNameBlockItem', 'BowItem', 'CrossbowItem', 'ShieldItem', 'MobBucketItem', 'BucketItem', 'RecordItem', 'TridentItem', 'ShearsItem', 'FishingRodItem', 'BowlFoodItem', 'SnowballItem', 'EggItem', 'ArrowItem', 'ElytraItem', 'BannerPatternItem', 'SignItem', 'BoatItem', 'StandingAndWallBlockItem', 'DoubleHighBlockItem', 'SmithingTemplateItem', 'DyeableArmorItem', 'AnimalArmorItem', 'HorseArmorItem', 'BoneMealItem', 'FlintAndSteelItem', 'SpyglassItem', 'FoodItem', 'DyeItem', 'EnderpearlItem', 'ProjectileWeaponItem', 'ProjectileItem', 'MaceItem', 'PotionItem', 'BottleItem', 'HoneyBottleItem', 'MilkBucketItem', 'LeadItem', 'NameTagItem', 'SaddleItem', 'SolidBucketItem', 'PlaceOnWaterBlockItem', 'SimpleFoiledItem', 'BookItem', 'BannerItem', 'BlockItemWithoutLevelRenderer', 'ItemStackBase', 'InstrumentItem', 'DiscFragmentItem', 'EmptyMapItem', 'MapItem', 'CompassItem', 'ExperienceBottleItem', 'FireChargeItem', 'FireworkRocketItem', 'FireworkStarItem', 'ThrowablePotionItem', 'WritableBookItem', 'WrittenBookItem', 'BundleItem', 'BrushItem', 'AirItem', 'GeoArmorItem', 'GeoItem', 'ItemArmor', 'TagItem']) INIT[n] = initItem;
        INIT.SpawnEggItem = (v, self, a, x) => { initItem(v, self, a, x); const n = a.filter(q => typeof q === 'number'); self.egg = { type: a.find(q => ['fn', 'holder', 'entitytype', 'ext'].includes(kindOf(q))), primary: n[0], secondary: n[1] }; };
        K.item = { asItem: (v, s) => s, getDefaultInstance: (v, s) => vm.make('itemstack', { item: s }), setRegistryName: K.entitytype.setRegistryName, getBlock: (v, s) => s.block, getDescriptionId: (v, s) => 'item.' + String(s.regId || '').replace(':', '.'), setTranslationKey: (v, s, a) => { s.oldName = a[0]; return s; }, setMaxStackSize: (v, s, a) => { s.props.p.stack = num(a[0]); return s; }, setMaxDamage: (v, s, a) => { s.props.p.durability = num(a[0]); return s; }, builtInRegistryHolder: (v, s) => s };
        INIT['FoodProperties$Builder'] = (v, self) => { self.kind = 'foodbuilder'; self.food = { effects: [] }; };
        K.foodbuilder = {
            nutrition: (v, s, a) => { s.food.nutrition = num(a[0]); return s; }, saturationMod: (v, s, a) => { s.food.saturation = num(a[0]); return s; }, saturationModifier: (v, s, a) => { s.food.saturation = num(a[0]); return s; }, alwaysEat: (v, s) => { s.food.always = true; return s; }, alwaysEdible: (v, s) => { s.food.always = true; return s; }, meat: (v, s) => { s.food.meat = true; return s; }, fast: (v, s) => { s.food.fast = true; return s; },
            effect: (v, s, a, x) => { let e = a[0]; if (kindOf(e) === 'fn') e = vm.callFn(e, [], x.path); if (kindOf(e) === 'effect') s.food.effects.push(Object.assign({ chance: num(a[1]) }, e.effect)); return s; }, usingConvertsTo: (v, s) => s, build: (v, s) => vm.make('food', { food: s.food }), '*': (v, s) => s
        };
        INIT.MobEffectInstance = (v, self, a) => { self.kind = 'effect'; const n = a.slice(1).map(q => (typeof q === 'number' ? q : 0)); const e = resolveHolder(a[0]); self.effect = { id: e instanceof JObj ? String(e.name || e.regId || '') : '', duration: n[0] || 0, amplifier: n[1] || 0 }; };
        K.food = {};
        // ---- blocks
        const newBlockProps = () => newProps('blockprops');
        const copyProps = (v, _, a) => { const p = newBlockProps(), o = resolveHolder(a[0]); if (o instanceof JObj) { if (o.kind === 'ext') p.p.like = o.name; else if (o.props) Object.assign(p.p, o.props.p); } return p; };
        C['BlockBehaviour$Properties'] = { of: (v, _, a) => { const p = newBlockProps(); const m = a.find(q => kindOf(q) === 'ext'); if (m) p.p.material = m.name; return p; }, copy: copyProps, ofFullCopy: copyProps, ofLegacyCopy: copyProps };
        for (const n of ['FabricBlockSettings', 'BlockSettings', 'QuiltBlockSettings']) C[n] = C['BlockBehaviour$Properties'];
        INIT['BlockBehaviour$Properties'] = (v, self) => { self.kind = 'blockprops'; self.p = {}; };
        K.blockprops = {
            strength: (v, s, a) => { s.p.hardness = num(a[0]); s.p.resistance = num(a.length > 1 ? a[1] : a[0]); return s; }, destroyTime: put('hardness', a => num(a[0])), explosionResistance: put('resistance', a => num(a[0])), instabreak: (v, s) => { s.p.hardness = 0; s.p.resistance = 0; return s; }, sound: put('sound', a => (a[0] instanceof JObj ? a[0].name || a[0].label : '')), sounds: put('sound', a => (a[0] instanceof JObj ? a[0].name : '')),
            lightLevel: put('light', (a, x) => { const r = kindOf(a[0]) === 'fn' ? vm.callFn(a[0], [vm.make('opaque', { label: 'state', sym: true })], x.path) : num(a[0]); return vm.isNum(r) ? (typeof r === 'number' ? r : Math.max(0, S.evaluate(r, () => 0), S.evaluate(r, () => 1))) : 0; }), luminance: put('light', a => num(a[0])), noCollission: put('noCollision', () => true), noCollision: put('noCollision', () => true), noOcclusion: put('noOcclusion', () => true), nonOpaque: put('noOcclusion', () => true), friction: put('friction', a => num(a[0])), slipperiness: put('friction', a => num(a[0])), requiresCorrectToolForDrops: put('needsTool', () => true), randomTicks: put('ticks', () => true), mapColor: put('mapColor', a => (a[0] instanceof JObj ? a[0].name || '' : '')), speedFactor: put('speedFactor', a => num(a[0])), jumpFactor: put('jumpFactor', a => num(a[0])), ignitedByLava: put('flammable', () => true), offsetType: put('offset', a => (a[0] instanceof JObj ? a[0].name : '')), noLootTable: put('noDrops', () => true), replaceable: put('replaceable', () => true), '*': (v, s) => s
        };
        const initBlock = (v, self, a, x) => { self.kind = 'block'; self.props = a.find(q => kindOf(q) === 'blockprops') || newBlockProps(); self.base = x.cls; self.args = a; self.f.stateDefinition = vm.make('statedefinition', { block: self }); };
        INIT.Block = INIT.BlockBehaviour = initBlock;
        mc.initBlock = initBlock;
        mc.initItem = initItem;
        // states: the values a mod sets itself are kept, so the one a block starts with is known (js/java-items.js reads it)
        const stateOf = (block, values) => vm.make('opaque', { label: 'state', sym: true, block, values }, 'net/minecraft/world/level/block/state/BlockState');
        const property = type => (v, _, a, x) => (typeof a[0] === 'string' ? vm.make('property', { name: a[0], type, from: a.slice(1) }, x.ref.owner) : PASS);
        for (const [n, type] of [['BooleanProperty', 'boolean'], ['IntegerProperty', 'integer'], ['EnumProperty', 'enum'], ['DirectionProperty', 'enum']]) C[n] = Object.assign({}, C[n], { create: property(type) });
        K.statedefinition = { any: (v, s) => stateOf(s.block, new Map()) };
        K.statebuilder = { add: (v, s, a) => { s.list.push(...a.flatMap(q => (q instanceof JObj && q.items ? q.items : [q]))); return s; } };
        C.BlockState = Object.assign({}, C.BlockState, { setValue: (v, s, a) => (s instanceof JObj && s.values && a[0] instanceof JObj ? stateOf(s.block, new Map(s.values).set(a[0], a[1])) : PASS) });
        K.block = { registerDefaultState: (v, s, a) => { s.initial = a[0] instanceof JObj && a[0].values ? a[0] : null; }, getStateDefinition: (v, s) => s.f.stateDefinition, asItem: (v, s) => vm.make('blockitem', { block: s }), defaultBlockState: (v, s) => s.initial || vm.internObject('state' + s.id, () => vm.make('opaque', { label: 'state', sym: true, block: s }, 'net/minecraft/world/level/block/state/BlockState')), setRegistryName: K.entitytype.setRegistryName, setHardness: (v, s, a) => { s.props.p.hardness = num(a[0]); return s; }, setResistance: (v, s, a) => { s.props.p.resistance = num(a[0]); return s; }, setLightLevel: (v, s, a) => { s.props.p.light = Math.round((num(a[0]) || 0) * 15); return s; }, setSoundType: (v, s, a) => { s.props.p.sound = a[0] && a[0].name; return s; }, setTranslationKey: (v, s, a) => { s.oldName = a[0]; return s; }, builtInRegistryHolder: (v, s) => s };

        // ---- sounds
        const sound = i => vm.make('sound', { sound: i instanceof JObj && i.kind === 'id' ? i : parseId(i) });
        INIT.SoundEvent = (v, self, a) => { self.kind = 'sound'; self.sound = kindOf(a[0]) === 'id' ? a[0] : parseId(a[0]); };
        C.SoundEvent = { createVariableRangeEvent: (v, _, a) => sound(a[0]), createFixedRangeEvent: (v, _, a) => sound(a[0]) };
        K.sound = { getLocation: (v, s) => s.sound, location: (v, s) => s.sound, setRegistryName: K.entitytype.setRegistryName };

        // ================================================================== small helpers of mod loaders
        C.Util = { make: (v, _, a, x) => { if (a.length === 1) return vm.callFn(a[0], [], x.path); vm.callFn(a[1], [a[0]], x.path); return a[0]; }, memoize: (v, _, a) => a[0], getMillis: () => S.v('time.millis') };
        INIT.Pair = INIT.Tuple = INIT.ImmutablePair = (v, self, a) => { self.kind = 'pairobj'; self.pair = a; };
        C.ImmutablePair = { of: (v, _, a, x) => vm.make('pairobj', { pair: a }, x.ref.owner.replace('ImmutablePair', 'Pair')) };
        C.Pair = { of: (v, _, a, x) => vm.make('pairobj', { pair: a }, x.ref.owner) };
        K.pairobj = { getFirst: (v, s) => s.pair[0], getSecond: (v, s) => s.pair[1], getA: (v, s) => s.pair[0], getB: (v, s) => s.pair[1], getLeft: (v, s) => s.pair[0], getRight: (v, s) => s.pair[1], left: (v, s) => s.pair[0], right: (v, s) => s.pair[1] };
        C.Suppliers = { memoize: (v, _, a) => a[0] };
        C.DistExecutor = { '*': () => undefined };
        // configuration values are read as their defaults
        const configured = (v, s, a) => { const d = a.find((q, i) => i && (vm.isNum(q) || typeof q === 'string')); return vm.make('config', { value: d === undefined ? 1 : d }); };
        for (const n of ['ForgeConfigSpec$Builder', 'ModConfigSpec$Builder']) C[n] = { configure: (v, s, a, x) => vm.make('pairobj', { pair: [vm.callFn(a[0], [s], x.path), vm.make('opaque', { label: 'configspec', sym: true })] }), define: configured, defineInRange: configured, defineEnum: (v, s, a) => vm.make('config', { value: a[1] }), defineList: (v, s, a) => vm.make('config', { value: a.find(q => kindOf(q) === 'list') || vm.list([]) }), '*': (v, s, a, x) => (/Builder;$/.test(x.ref.desc) ? s : PASS) };
        K.config = { get: (v, s) => s.value, '*': (v, s) => s.value };
    },

    /** Goal classes are recognised by name: any external class ending in "Goal" (or EntityAI...) */
    /** What a call of a library outside the mod, the game and its loaders registers, judged by its parameters; null if nothing. */
    libraryCall(owner, method, desc) {
        if (/^(\[|java|net\/minecraft|com\/mojang|net\/neoforged|net\/fabricmc|org\/)/.test(owner) || !owner.includes('/')) return null;
        const key = owner + '.' + method + desc, cache = this._library || (this._library = new Map());
        if (cache.has(key)) return cache.get(key);
        const args = desc.slice(1, desc.lastIndexOf(')')), ret = desc.slice(desc.lastIndexOf(')') + 1);
        let v = null;
        if (/ModelLayerLocation;|class_5601;/.test(args) && /Supplier;|Provider;|LayerDefinition|class_5607/.test(args)) v = 'layer';
        else if (/EntityRendererProvider;|EntityRendererFactory;|class_5617;/.test(args)) v = 'renderer';
        else if (/AttributeSupplier|class_5132|AttributeModifierMap/.test(args) || (/^register\w*Attributes?$/.test(method) && /Supplier;|EntityType;|class_1299;/.test(args))) v = 'attributes';
        else if (/SpawnPlacementType;|SpawnPlacements\$|class_9168;|class_1317\$/.test(args) && /Supplier;|EntityType;|class_1299;/.test(args)) v = 'placement';
        else if (/^Ljava\/util\/function\/Consumer;$/.test(args) && /^(register|on|add)/.test(method)) v = 'events';
        else if (/L(java\/lang\/String|net\/minecraft\/resources\/ResourceLocation|net\/minecraft\/class_2960);./.test(args) && ret !== 'V' && /Regist|Helper$/.test(owner.split('/').pop())) v = 'object';
        cache.set(key, v);
        return v;
    },
    isGoalClass(cls) { return /Goal$|^EntityAI[A-Z]/.test(cls); }
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { JavaMinecraft };
} else if (typeof self !== 'undefined') {
    self.JavaMinecraft = JavaMinecraft;
}
