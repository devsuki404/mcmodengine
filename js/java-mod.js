/**
 * Reads a whole mod by running its start-up code in the symbolic interpreter.
 *
 * boot()          runs registries, registration events and entry points, so ids, sizes, renderers and attributes are the
 *                 real ones instead of guesses from file names
 * readEntity()    builds the entity's renderer and draws one symbolic frame: that yields the model(s) and when each is
 *                 used, the texture choice, glow layers, scale, and a formula for every bone channel
 *
 * The result is plain data for js/java-convert.js. Everything runs under step limits and never throws.
 */

/* global JavaVM, JObj, Sel, JavaMinecraft, JavaClass */
const JM = (typeof module !== 'undefined' && module.exports)
    ? Object.assign({}, require('./java-vm.js'), require('./java-minecraft.js'), { JavaClass: require('./java-class.js').JavaClass })
    : { JavaVM, JObj, Sel, JavaMinecraft, JavaClass };

const CHANNELS = ['x', 'y', 'z', 'xRot', 'yRot', 'zRot', 'xScale', 'yScale', 'zScale', 'visible'];

/** External calls that register something, by class: running every method that makes one of them boots the mod. */
const REGISTRATION = {
    IEventBus: /^addListener$/,
    Registry: /^register/, IForgeRegistry: /^register/, RegisterEvent: /^register$/, EntityRegistry: /^register/,
    EntityRenderers: /^register/, EntityRendererRegistry: /^register/, RenderingRegistry: /^registerEntity/, 'EntityRenderersEvent$RegisterRenderers': /^registerEntity/, EntityRendererRegistryImpl: /^register/,
    'EntityRenderersEvent$RegisterLayerDefinitions': /^register/, EntityModelLayerRegistry: /^register/, ModelLayerRegistry: /^register/,
    EntityAttributeCreationEvent: /^put/, FabricDefaultAttributeRegistry: /^register/, GlobalEntityTypeAttributes: /^put/, DefaultAttributes: /^put/, EntityAttributeRegistry: /^register/,
    SpawnPlacements: /^register/, SpawnPlacementRegisterEvent: /^register/, RegisterSpawnPlacementsEvent: /^register/, EntitySpawnPlacementRegistry: /^register/, SpawnRestriction: /^register/,
    BiomeModifications: /^addSpawn/, 'MobSpawnSettings$SpawnerData': /^<init>$/, 'MobSpawnInfo$Spawners': /^<init>$/, 'Biome$SpawnListEntry': /^<init>$/
};
const REGISTRY_FIELD = /^(EntityType|RegistryObject|DeferredRegister|DeferredHolder|DeferredItem|DeferredBlock|SoundEvent|Item|Block|RegistryEntry|RegistrySupplier|RegistryHolder|ModelLayerLocation|Holder|Supplier|\w*Regist(ry|rar|er|ries)|\w*RegistryHelper)$/;

/** Calls of other libraries' registration helpers, recognised by what they take (objects are found through the holders). */
const libraryCall = (r, names) => { const w = r.desc && r.desc[0] === '(' ? JM.JavaMinecraft.libraryCall(r.owner, names.method(r.name), r.desc) : null; return !!w && w !== 'object'; };

const PROJECTILE = /^(FireworkRocketEntity|AbstractArrow|Arrow|SpectralArrow|Projectile|ThrowableProjectile|ThrowableItemProjectile|AbstractHurtingProjectile|Fireball|LargeFireball|SmallFireball|DragonFireball|WitherSkull|ThrownTrident|ThrownPotion|Snowball|ThrownEgg|ThrownEnderpearl|ShulkerBullet|LlamaSpit|EvokerFangs|FishingHook|AbstractThrownPotion|ItemSupplier)$/;
const VEHICLE = /^(Boat|ChestBoat|AbstractBoat|AbstractChestBoat|AbstractMinecart|AbstractMinecartContainer|Minecart|VehicleEntity)$/;
const OTHER = /^(Entity|AreaEffectCloud|FallingBlockEntity|ItemEntity|HangingEntity|Painting|ItemFrame|LightningBolt|EndCrystal|PrimedTnt|Marker|Display|Interaction|ExperienceOrb|PartEntity|BlockAttachedEntity)$/;

class JavaMod {
    constructor(program, info = {}) {
        this.program = program;
        this.info = info;
        this.vm = new JM.JavaVM(program);
        JM.JavaMinecraft.install(this.vm);
        this.mc = this.vm.mc;
        this.S = this.vm.S;
        this.names = this.vm.names;
        this.mc.modid = info.modid || '';
        this.instances = new Map();
        this.ran = new Set();
        this.notes = [];
        JavaMod.installRendering(this.vm, this);
        JavaMod.installGeckoLib(this.vm, this);
    }

    // ------------------------------------------------------------------ small helpers
    /** First method with code along the mod part of a class chain, by official name. */
    find(cls, name, test) {
        for (const c of this.program.chain(cls)) {
            for (const m of c.methods) {
                if (m.codeAt && !(m.access & 0x1040) && (name === null || this.names.method(m.name) === name) && (!test || test(m))) return m;
            }
            // written against other names (Yarn): only the compiler's bridge carries the real one
            if (name !== null) for (const m of c.methods) if (m.codeAt && m.access & 0x1040 && this.names.method(m.name) === name && (!test || test(m))) return m;
        }
        return null;
    }

    invoke(m, self, args, path = this.S.T) {
        return this.vm.call(m.isStatic ? 'static' : 'virtual', { owner: self && self.cls && !m.isStatic ? self.cls : m.cls.name, name: m.name, desc: m.desc }, m.isStatic ? args : [self, ...args], path);
    }

    /** Runs f under a step limit; failures are remembered, never thrown. */
    quiet(f, limit = 600000) { return this.vm.attempt(f, limit).value; }

    unknownArgs(desc) {
        return JM.JavaClass.descriptor(desc).args.map((t, i) => {
            if ('ZBCSIJFD'.includes(t[0])) return 0;
            const cls = t[0] === 'L' ? t.slice(1, -1) : t;
            const simple = this.names.cls(cls);
            if (/^(IEventBus|BusGroup)$/.test(simple)) return this.mc.bus();
            if (/Event(\$\w+)?$/.test(simple)) return this.mc.newEvent(cls);
            return this.vm.unknown(t, 'arg' + i + '.' + simple);
        });
    }

    /** The mod's own object of a class when a static field holds one, otherwise a new one. */
    instance(cls) {
        if (this.instances.has(cls)) return this.instances.get(cls);
        const c = this.program.get(cls);
        let o = null;
        for (const s of this.vm.statics.values()) for (const k in s) if (s[k] instanceof JM.JObj && s[k].cls === cls) { this.instances.set(cls, s[k]); return s[k]; }
        if (c && !c.isAbstract) {
            const ctor = c.methods.filter(m => m.name === '<init>').sort((a, b) => JM.JavaClass.descriptor(a.desc).args.length - JM.JavaClass.descriptor(b.desc).args.length)[0];
            o = this.vm.alloc(cls);
            this.instances.set(cls, o);
            if (ctor) this.quiet(() => { this.vm.ensureInit(cls); this.vm.call('special', { owner: cls, name: '<init>', desc: ctor.desc }, [o, ...this.unknownArgs(ctor.desc)], this.S.T); }, 300000);
        }
        this.instances.set(cls, o);
        return o;
    }

    // ------------------------------------------------------------------ start-up
    boot() {
        const p = this.program, N = this.names;
        const direct = [], byRef = new Map();
        const holders = [], mains = [];
        for (const name of p.names()) {
            const c = p.get(name);
            if (!c) continue;
            if (c.annotations.some(a => /\/fml\/common\/Mod;$/.test(a.type))) mains.push(name);
            if (c.fields.some(f => f.access & 8 && f.desc[0] === 'L' && REGISTRY_FIELD.test(N.cls(f.desc.slice(1, -1))))) holders.push(name);
            let hit = false;
            for (const r of c.methodRefs()) {
                const t = REGISTRATION[N.cls(r.owner)];
                if (t && t.test(r.name === '<init>' ? r.name : N.method(r.name))) hit = true;
                else if (!hit && !p.has(r.owner) && libraryCall(r, N)) hit = true;
                if (p.has(r.owner)) { const k = r.name + r.desc; let l = byRef.get(k); if (!l) byRef.set(k, l = new Set()); l.add(name); }
            }
            if (hit) direct.push(name);
        }
        for (const n of holders) this.quiet(() => this.vm.ensureInit(n), 1500000);
        for (const n of mains) this.instance(n);
        for (const e of this.info.entrypoints || []) this.runEntrypoint(e);
        this.fireListeners();

        // methods that register things, and the methods that call them
        const queue = [], seen = new Set();
        const calls = (m, test) => { const code = m.cls.code(m); return !!code && code.ins.some(i => i.op >= 0xb6 && i.op <= 0xb9 && test(i.a)); };
        const add = m => { if (!seen.has(m)) { seen.add(m); queue.push(m); } };
        for (const n of direct) for (const m of p.get(n).methods) if (m.codeAt && m.name !== '<clinit>' && calls(m, r => { const t = REGISTRATION[N.cls(r.owner)]; return (t && t.test(r.name === '<init>' ? r.name : N.method(r.name))) || (!p.has(r.owner) && libraryCall(r, N)); })) add(m);
        for (let i = 0; i < queue.length && queue.length < 400; i++) {
            const m = queue[i];
            for (const n of byRef.get(m.name + m.desc) || []) for (const k of p.get(n).methods) if (k.codeAt && k.name !== '<clinit>' && k !== m && calls(k, r => r.name === m.name && r.desc === m.desc)) add(k);
        }
        // layer definitions and attributes first, renderers last
        const rank = m => (m.name === '<init>' ? 0 : /render|client/i.test(m.name + m.cls.name) ? 2 : 1);
        queue.sort((a, b) => rank(a) - rank(b));
        for (const m of queue) {
            if (m.name === '<init>') { this.instance(m.cls.name); continue; }
            if (this.ran.has(m)) continue;
            const self = m.isStatic ? null : this.instance(m.cls.name);
            if (!m.isStatic && !self) continue;
            this.quiet(() => this.invoke(m, self, this.unknownArgs(m.desc)), 1000000);
        }
        this.fireListeners();
        return this;
    }

    /** Fabric entry point: "com.example.MyMod" or "com.example.MyMod::method". */
    runEntrypoint(e) {
        const [cls, method] = String(e).split('::');
        const c = this.program.get(cls.replace(/\./g, '/'));
        if (!c) return;
        for (const m of c.methods) {
            if (!m.codeAt || m.name[0] === '<' || !(method ? m.name === method : /^onInitialize(Client)?$/.test(m.name))) continue;
            this.ran.add(m);
            const self = m.isStatic ? null : this.instance(c.name);
            if (m.isStatic || self) this.quiet(() => this.invoke(m, self, this.unknownArgs(m.desc)), 2500000);
        }
    }

    /** Sends each event-bus listener the event it was registered for: registration first, client set-up last. */
    fireListeners() {
        const list = this.mc.listeners.splice(0);
        const rank = d => (/Renderer|ClientSetup|Client/.test(d) ? 2 : /Setup|Color/.test(d) ? 1 : 0);
        const jobs = [];
        for (const l of list) {
            if (l.fn) {
                const h = l.fn.handle;
                const types = h ? JM.JavaClass.descriptor(h.desc).args : [];
                const type = types[types.length - 1];
                if (type && /Event/.test(type)) jobs.push({ rank: rank(type), run: () => this.vm.callFn(l.fn, [this.mc.newEvent(type.slice(1, -1))]) });
            } else if (l.target) {
                const cls = l.target.kind === 'class' ? l.target.name : l.target.cls;
                for (const c of this.program.chain(cls)) for (const m of c.methods) {
                    if (!m.codeAt || !m.annotations || !m.annotations.some(a => /SubscribeEvent;$/.test(a.type)) || (l.target.kind === 'class') !== m.isStatic) continue;
                    if (this.ran.has(m) || !/Register|Attribute|Setup|Renderer|Layer|Spawn/.test(m.desc)) continue;
                    this.ran.add(m);
                    jobs.push({ rank: rank(m.desc), run: () => this.invoke(m, l.target, this.unknownArgs(m.desc)) });
                }
            }
        }
        jobs.sort((a, b) => a.rank - b.rank);
        for (const j of jobs) this.quiet(j.run, 1500000);
        if (this.mc.listeners.length && this.mc.listeners.length < 200) this.fireListeners();
    }

    /** Registry entries of one kind: [{ ns, path, object }]. */
    entries(kind) {
        const out = [];
        for (const r of this.mc.registered) {
            if (r.registry !== kind) continue;
            const object = this.quiet(() => this.mc.resolve(r.holder || r.value), 400000);
            out.push({ ns: r.ns || this.info.modid || '', path: r.path, object: object instanceof JM.JObj ? object : null });
        }
        return out;
    }

    // ------------------------------------------------------------------ entities
    entityClass(type) {
        const f = type && type.factory;
        if (type && type.entityClass) return type.entityClass;
        if (!(f instanceof JM.JObj) || f.kind !== 'fn') return null;
        if (f.handle && f.handle.kind === 8) return f.handle.owner;
        const o = this.quiet(() => this.vm.callFn(f, [type, this.vm.constants.get('level') || null]), 300000);
        return o instanceof JM.JObj && this.program.has(o.cls) ? o.cls : null;
    }

    static entityKind(base) {
        return PROJECTILE.test(base) ? 'projectile' : VEHICLE.test(base) ? 'vehicle' : OTHER.test(base) ? 'other' : 'mob';
    }

    /** Fields that only constructors write keep their value; everything else about an entity is unknown. */
    constantFields(cls) {
        const mutable = new Set();
        for (const c of this.program.chain(cls)) {
            for (const m of c.methods) {
                if (m.name[0] === '<' || !m.codeAt) continue;
                for (const i of c.code(m).ins) if (i.op === 0xb5) mutable.add(i.a.name);
            }
        }
        return mutable;
    }

    makeEntity(cls, type) {
        const vm = this.vm, c = this.program.get(cls);
        const e = this.mc.newEntity(cls);
        e.type = type;
        const ctors = c.methods.filter(m => m.name === '<init>' && m.codeAt).sort((a, b) => JM.JavaClass.descriptor(a.desc).args.length - JM.JavaClass.descriptor(b.desc).args.length);
        const ctor = ctors.find(m => /EntityType|class_1299/.test(m.desc)) || ctors[0];
        if (ctor) {
            this.quiet(() => { vm.ensureInit(cls); vm.call('special', { owner: cls, name: '<init>', desc: ctor.desc }, [e, ...JM.JavaClass.descriptor(ctor.desc).args.map((t, i) => (/EntityType;|class_1299;/.test(t) ? type : 'ZBCSIJFD'.includes(t[0]) ? 0 : vm.unknown(t, 'arg' + i)))], this.S.T); }, 300000);
            const mutable = this.constantFields(cls);
            e.initial = Object.assign({}, e.f);
            for (const k of Object.keys(e.f)) if (vm.isNum(e.f[k]) || typeof e.f[k] === 'string' || e.f[k] === null || (e.f[k] instanceof JM.JObj && (e.f[k].kind === 'enum' || e.f[k].home))) if (mutable.has(k) || e.f[k] === null) delete e.f[k];
        }
        // default values of synched data (scale, variant, ...)
        const define = this.find(cls, 'defineSynchedData');
        if (define) this.quiet(() => this.invoke(define, e, JM.JavaClass.descriptor(define.desc).args.map(() => vm.call('virtual', { owner: cls, name: 'getEntityData', desc: '()Lnet/minecraft/network/syncher/SynchedEntityData;' }, [e], this.S.T))));
        const data = vm.constants.get('data.' + e.label + e.id);
        e.defaults = data ? data.defaults : new Map();
        return e;
    }

    /** Everything about one registered entity. */
    readEntity(entry) {
        const { vm, mc, names } = this;
        const type = entry.object;
        const info = { ns: entry.ns, id: entry.path, cls: null, base: '', kind: 'mob', category: '', width: 0.6, height: 1.8, fireImmune: false, attributes: null, goals: [], sounds: {}, look: null, geo: null, states: new Map(), placement: null, foods: [] };
        if (!type || type.kind !== 'entitytype') return info;
        const num = (v, d) => (typeof v === 'number' ? v : vm.isNum(v) ? this.S.evaluate(v, () => 0) || d : d);
        Object.assign(info, { category: type.category || '', width: num(type.width, 0.6), height: num(type.height, 1.8), fireImmune: !!type.fire, placement: mc.placements.get(type) || null });
        const attrs = mc.attributes.get(type);
        if (attrs && attrs.map) info.attributes = Object.fromEntries([...attrs.map].filter(([, v]) => vm.isNum(v)).map(([k, v]) => [k, num(v, 0)]));
        const cls = info.cls = this.entityClass(type);
        if (!cls || !this.program.has(cls)) return info;
        info.chain = this.program.chain(cls).map(c => c.name);
        info.base = names.cls(this.program.externalSuper(cls));
        info.kind = JavaMod.entityKind(info.base);
        // home-made projectiles extend Entity itself, but they still have a "what did I hit" method
        if (info.kind === 'other' && this.find(cls, null, m => /L[\w/$]*(HitResult|RayTraceResult|class_239|class_3966);\)V$/.test(m.desc))) info.kind = 'projectile';
        const e = info.entity = this.makeEntity(cls, type);
        // attributes set in the old applyEntityAttributes()
        if (!info.attributes) {
            const m = this.find(cls, 'registerAttributes') || this.find(cls, 'applyEntityAttributes');
            if (m) { this.quiet(() => vm.sandbox(() => this.invoke(m, e, []))); if (e.attrs && e.attrs.size) info.attributes = Object.fromEntries([...e.attrs].filter(([, v]) => typeof v === 'number')); }
        }
        this.readGoals(info, e);
        this.readSounds(info, e);
        this.readTick(info, e);
        info.look = this.readRenderer(type, cls, e);
        return info;
    }

    readGoals(info, e) {
        const m = this.find(info.cls, 'registerGoals');
        if (m) this.quiet(() => this.invoke(m, e, []), 1500000);
        for (const key of ['goalSelector', 'targetSelector']) {
            const g = e.f[key];
            if (g && g.kind === 'goals') for (const x of g.list) for (const goal of this.mc.options(x.goal)) {
                if (goal.kind !== 'goal' && !this.program.has(goal.cls)) continue;
                info.goals.push({ priority: typeof x.priority === 'number' ? x.priority : 5, target: key === 'targetSelector', cls: goal.cls, base: goal.goalClass || this.names.cls(this.program.externalSuper(goal.cls)), args: goal.args || [], desc: goal.desc || '', goal });
            }
            if (g && g.list) g.list = [];
        }
        // "is this my food?" answered with the items it compares against
        const food = this.find(info.cls, 'isFood', q => JM.JavaClass.descriptor(q.desc).args.length === 1);
        if (food) {
            const v = this.quiet(() => this.vm.sandbox(() => this.invoke(food, e, [this.vm.make('stackitem', { label: 'stack' })])));
            if (this.vm.isNum(v)) for (const x of this.S.vars(v)) if (x.meta && x.meta.item) info.foods.push(x.meta.item);
        }
    }

    readSounds(info, e) {
        const { vm, mc } = this;
        const id = o => { for (const s of mc.options(o)) { const r = mc.resolve(s); if (r instanceof JM.JObj) { if (r.kind === 'sound') return mc.idText(r.sound); if (r.kind === 'ext' && r.owner === 'SoundEvents') return 'minecraft:' + r.name.toLowerCase(); } } return null; };
        for (const [key, name] of [['ambient', 'getAmbientSound'], ['hurt', 'getHurtSound'], ['death', 'getDeathSound']]) {
            const m = this.find(info.cls, name);
            if (!m) continue;
            const v = id(this.quiet(() => vm.sandbox(() => this.invoke(m, e, this.unknownArgs(m.desc))), 200000));
            if (v) info.sounds[key] = v;
        }
        const step = this.find(info.cls, 'playStepSound');
        if (step) {
            mc.played = [];
            this.quiet(() => vm.sandbox(() => this.invoke(step, e, this.unknownArgs(step.desc))), 200000);
            const v = mc.played.map(id).find(Boolean);
            if (v) info.sounds.step = v;
            mc.played = null;
        }
    }

    /** One symbolic tick: how sitProgress and friends move, and when vanilla AnimationStates start. */
    readTick(info, e) {
        const { vm, mc } = this;
        if (info.kind === 'other') return;
        const before = Object.assign({}, e.f);
        const updates = new Map();
        e.record = true;
        mc.animStarts = [];
        for (const name of ['tick', 'aiStep', 'baseTick']) {
            const m = this.find(info.cls, name, q => q.desc === '()V');
            if (!m) continue;
            this.quiet(() => vm.sandbox(() => {
                try { this.invoke(m, e, []); } finally {
                    for (const k of Object.keys(e.f)) if (e.f[k] !== before[k] && vm.isNum(e.f[k]) && !updates.has(k)) updates.set(k, e.f[k]);
                }
            }), 900000);
        }
        e.record = false;
        info.states = updates;
        info.animStarts = mc.animStarts;
        mc.animStarts = null;
    }

    // ------------------------------------------------------------------ renderers
    rendererFactory(type, cls) {
        const mc = this.mc;
        if (mc.renderers.has(type)) return mc.renderers.get(type);
        const chain = this.program.chain(cls).map(c => c.name);
        for (const [k, f] of mc.renderers) {
            if (k.kind === 'class' && k.name === cls) return f;
            if (k.kind === 'entitytype' && k.regId && k.regId === type.regId) return f;
        }
        for (const [k, f] of mc.renderers) if (k.kind === 'class' && chain.includes(k.name)) return f;
        return null;
    }

    readRenderer(type, cls, e) {
        const { vm, mc, S } = this;
        const factory = this.rendererFactory(type, cls);
        if (!factory) return null;
        const context = vm.make('opaque', { label: 'context', sym: true }, 'net/minecraft/client/renderer/entity/EntityRendererProvider$Context');
        let renderer = this.quiet(() => (factory.kind === 'renderer' ? factory : vm.callFn(factory, [context])), 2500000);
        renderer = mc.options(renderer)[0];
        if (!renderer) return null;
        const look = { renderer: renderer.cls, base: this.names.cls(this.program.externalSuper(renderer.cls)), shadow: vm.isNum(renderer.f.shadowRadius) ? S.evaluate(renderer.f.shadowRadius, () => 0) : 0.5, draws: [], clips: [], geo: null, itemSprite: /^(ThrownItemRenderer|SpriteRenderer|ItemEntityRenderer)$/.test(this.names.cls(this.program.externalSuper(renderer.cls))) };
        const model = mc.options(renderer.f.model).find(m => m.kind === 'geomodel');
        if (model) { look.geo = this.readGeckoLib(renderer, model, e); return look; }
        if (renderer.kind !== 'renderer') return look;
        this.drawFrame(renderer, e, look);
        return look;
    }

    /** Runs the renderer once with symbolic inputs and collects what it draws. */
    /** Texture names the code hands to an entity's setTexture(), as MCreator mods do. */
    textureNames(cls) {
        if (!this.textureCalls) {
            this.textureCalls = new Map();
            for (const name of this.program.names()) {
                const c = this.program.get(name);
                if (!c || !c.methodRefs().some(r => r.name === 'setTexture' && r.desc === '(Ljava/lang/String;)V')) continue;
                for (const m of c.methods) {
                    const code = m.codeAt && c.code(m);
                    if (code) code.ins.forEach((i, at) => {
                        const before = code.ins[at - 1];
                        if (i.op !== 0xb6 || i.a.name !== 'setTexture' || !before || !before.a || before.a.type !== 'string' || !/^[a-z0-9_]+$/.test(before.a.value)) return;
                        const list = this.textureCalls.get(i.a.owner) || [];
                        if (!list.includes(before.a.value)) list.push(before.a.value);
                        this.textureCalls.set(i.a.owner, list);
                    });
                }
            }
        }
        return this.textureCalls.get(cls) || [];
    }

    drawFrame(renderer, e, look) {
        const { vm, mc, S } = this;
        mc.draws = [];
        mc.clips.length = 0;
        mc.current = null;
        vm.sandbox(() => {
            const state = mc.renderState(renderer, e);
            const stack = mc.newStack();
            const m = this.find(renderer.cls, 'render', q => /PoseStack;|MatrixStack;|class_4587;|\(L[^;]+;DDDFF\)/.test(q.desc)) || this.find(renderer.cls, 'submit');
            const run = () => (m ? this.invoke(m, renderer, mc.fill(m.desc, { entity: e, state, stack, floats: [S.v('e.yBodyRot'), 1] })) : mc.livingRender(renderer, state || e, stack, S.T));
            const r = vm.attempt(run, 3500000);
            if (r.error) this.notes.push(renderer.cls + ': ' + r.error.message);
            // a renderer that draws nothing itself (it only delegates to something unknown) still has a model
            if (!mc.draws.length && renderer.f.model) this.quiet(() => mc.livingRender(renderer, state || e, mc.newStack(), S.T), 2500000);
            // motion too involved to follow: the model standing still is better than none
            if (!mc.draws.length && renderer.f.model) { mc.motionless = true; try { this.quiet(() => mc.livingRender(renderer, state || e, mc.newStack(), S.T), 2500000); } finally { mc.motionless = false; } if (mc.draws.length) this.notes.push(renderer.cls + ': shown without its own movement'); }
            look.texture = this.textureOf(renderer, state || e);
        });
        look.draws = mc.draws;
        look.clips = mc.clips.slice();
        look.layers = (renderer.layers || []).map(l => (l instanceof JM.JObj ? l.cls : '')).filter(Boolean);
        look.vanillaLayers = look.layers.map(l => this.names.cls(this.program.externalSuper(l)));
        mc.draws = null;
    }

    textureOf(renderer, e) {
        const m = this.find(renderer.cls, 'getTextureLocation') || this.find(renderer.cls, 'getEntityTexture');
        return m ? this.quiet(() => this.vm.sandbox(() => this.invoke(m, renderer, [e])), 300000) : null;
    }

    /** Flattens a value into [{ when, value }], one per possible result. */
    choices(v, path = this.S.T) {
        const out = [];
        const walk = (x, p) => {
            if (p === this.S.F) return;
            if (x instanceof JM.Sel) { walk(x.a, this.S.and(p, x.c)); walk(x.b, this.S.and(p, this.S.not(x.c))); } else out.push({ when: p, value: x });
        };
        walk(v, path);
        return out;
    }

    // ------------------------------------------------------------------ GeckoLib / AzureLib
    readGeckoLib(renderer, model, e) {
        const { vm, S, mc } = this;
        const geo = { model: [], texture: [], animation: [], controllers: [], bones: [], glow: false, scale: 1, defaulted: model.asset ? { id: mc.idText(model.asset), sub: model.sub, head: model.turnsHead } : null };
        const ask = (key, names) => {
            for (const n of names) {
                const m = this.find(model.cls, n);
                if (!m) continue;
                const v = this.quiet(() => vm.sandbox(() => this.invoke(m, model, JM.JavaClass.descriptor(m.desc).args.map((t, i) => (i === 0 ? e : vm.unknown(t, 'arg' + i))))), 300000);
                geo[key] = this.choices(v).filter(c => c.value instanceof JM.JObj);
                if (geo[key].length) return;
            }
        };
        ask('model', ['getModelResource', 'getModelLocation']);
        ask('texture', ['getTextureResource', 'getTextureLocation']);
        ask('animation', ['getAnimationResource', 'getAnimationFileLocation']);
        const own = this.find(renderer.cls, 'getTextureLocation');
        if (own && !geo.texture.length) geo.texture = this.choices(this.quiet(() => vm.sandbox(() => this.invoke(own, renderer, [e])), 300000)).filter(c => c.value instanceof JM.JObj);
        if (vm.isNum(renderer.f.scaleWidth)) geo.scale = S.evaluate(renderer.f.scaleWidth, () => 1) || 1;
        const draw = this.find(renderer.cls, 'render', q => /PoseStack;|class_4587;|MatrixStack;/.test(q.desc)), before = this.find(renderer.cls, 'preRender') || this.find(renderer.cls, 'scaleModelForRender');
        mc.geoOps = [];
        for (const m of [draw, before]) if (m) this.quiet(() => vm.sandbox(() => { const stack = mc.newStack(); this.invoke(m, renderer, mc.fill(m.desc, { entity: e, stack, floats: [1, 1, 1, 1, 1, 1] })); if (m === before) mc.geoOps.push(...stack.ops); }), 500000);
        geo.ops = mc.geoOps.filter(o => o.t === 'scale');
        mc.geoOps = null;
        geo.glow = (renderer.layers || []).some(l => l instanceof JM.JObj && /AutoGlowing|Glowing|Emissive/i.test(this.names.cls(l.cls)));
        // which animation plays when
        const reg = this.find(e.cls, 'registerControllers');
        if (reg) {
            const list = [];
            const registrar = vm.make('georegistrar', { list });
            this.quiet(() => vm.sandbox(() => this.invoke(reg, e, [registrar])), 800000);
            for (const c of list) {
                const plays = [];
                const state = vm.make('geostate', { entity: e, controller: c, plays });
                c.plays = plays;
                if (c.handler) this.quiet(() => vm.sandbox(() => vm.callFn(c.handler, [state])), 600000);
                geo.controllers.push({ name: c.cname, transition: c.transition, plays, triggers: c.triggers });
            }
        }
        // head turning and other hand-written bone motion
        const custom = this.find(model.cls, 'setCustomAnimations') || this.find(model.cls, 'setLivingAnimations');
        if (custom) {
            mc.geoBones = new Map();
            this.quiet(() => vm.sandbox(() => {
                const state = vm.make('geostate', { entity: e, controller: null, plays: [] });
                this.invoke(custom, model, JM.JavaClass.descriptor(custom.desc).args.map((t, i) => (i === 0 ? e : t[0] === 'L' ? state : 0)));
                for (const b of mc.geoBones.values()) geo.bones.push({ name: b.name, values: Object.assign({}, b.f), relative: b.relative || {} });
            }), 600000);
            mc.geoBones = null;
        }
        return geo;
    }
}

/** The render pipeline: what LivingEntityRenderer, layers, buffers and render states do. */
JavaMod.installRendering = function (vm, mod) {
    const S = vm.S, T = S.T, N = vm.natives, K = N.kind, C = N.cls, INIT = N.init, mc = vm.mc, names = vm.names;
    const kindOf = v => (v instanceof JM.JObj ? v.kind : '');
    const desc = d => JM.JavaClass.descriptor(d).args;
    mc.draws = null;
    mc.current = null;

    const INPUT = { limbSwing: () => S.v('limbSwing'), amount: () => S.v('limbSwingAmount'), age: () => S.v('age'), yaw: () => S.v('headYaw'), pitch: () => S.v('headPitch') };
    const floatsFor = {
        setupAnim: () => [INPUT.limbSwing(), INPUT.amount(), INPUT.age(), INPUT.yaw(), INPUT.pitch(), 0.0625], prepareMobModel: () => [INPUT.limbSwing(), INPUT.amount(), 1], scale: () => [1],
        layer: n => (n <= 2 ? [INPUT.yaw(), INPUT.pitch()] : [INPUT.limbSwing(), INPUT.amount(), 1, INPUT.age(), INPUT.yaw(), INPUT.pitch(), 0.0625]), render: () => [INPUT.limbSwing(), INPUT.amount(), INPUT.age(), INPUT.yaw(), INPUT.pitch(), 0.0625]
    };
    const buffers = () => vm.internObject('buffers', () => vm.make('buffers', { label: 'buffers' }));
    /** Chooses arguments by parameter type; floats are taken in order. */
    const fill = mc.fill = (d, { entity, state, stack, floats, vc }) => {
        let f = 0, seenEntity = false;
        return desc(d).map((t, i) => {
            if (t === 'F' || t === 'D') { const v = floats && floats[f]; f++; return v === undefined ? 1 : v; }
            if ('ZBCSIJ'.includes(t)) return 0;
            const cls = t[0] === 'L' ? t.slice(1, -1) : t, n = names.cls(cls);
            if (n === 'PoseStack') return stack;
            if (/^(MultiBufferSource|SubmitNodeCollector|OrderedSubmitNodeCollector|RenderTypeBuffer|IRenderTypeBuffer)/.test(n)) return buffers();
            if (n === 'VertexConsumer') return vc || vm.make('vc', { rt: null });
            if (/RenderState$/.test(n) && !/Camera|Block/.test(n)) return state || entity;
            if (!seenEntity && (mod.program.has(cls) || /Entity$|^(Mob|Animal|TamableAnimal|Monster|PathfinderMob|Object|AbstractFish|WaterAnimal|AbstractArrow|Projectile)$/.test(n))) { seenEntity = true; return state || entity; }
            return vm.unknown(t, 'arg' + i + '.' + n);
        });
    };
    /** Calls a method by official name: the mod's override when there is one, otherwise the native stand-in. */
    const send = mc.send = (self, name, context, path, test) => {
        const m = mod.find(self.cls, name, test);
        if (m) return mod.invoke(m, self, fill(m.desc, context), path);
        return undefined;
    };

    // ---- 1.21.2+ render states
    const STATE = { walkAnimationPos: ['limbSwing'], walkAnimationSpeed: ['limbSwingAmount'], ageInTicks: ['age'], yRot: ['headYaw'], xRot: ['headPitch'], isBaby: ['model.young', true], attackTime: ['attackTime'], attackAnim: ['attackTime'], swimAmount: ['e.swimAmount'], bodyRot: ['e.yBodyRot'], limbAngle: ['limbSwing'], limbDistance: ['limbSwingAmount'], age: ['age'], deathTime: ['e.deathTime'] };
    const makeState = (o, entity) => {
        o.kind = o.kind || 'state';
        o.sym = true;
        o.label = 'e';
        o.entity = entity;
        o.readField = (key, d) => { const m = STATE[key]; if (m) return S.v(m[0], m[1] ? { bool: true } : null); if (/^(scale|ageScale|boundingBoxHeight|boundingBoxWidth)$/.test(key)) return 1; if (/AnimationState;$/.test(d)) { const a = vm.make('animstate', { name: key }); o.f[key] = a; return a; } return undefined; };
        return o;
    };
    mc.renderState = (renderer, e) => {
        const create = mod.find(renderer.cls, 'createRenderState'), extract = mod.find(renderer.cls, 'extractRenderState');
        if (!create && !extract) return null;
        let st = create ? mod.quiet(() => mod.invoke(create, renderer, []), 200000) : null;
        if (!(st instanceof JM.JObj)) st = vm.alloc(desc(extract.desc)[1] ? desc(extract.desc)[1].slice(1, -1) : 'net/minecraft/client/renderer/entity/state/LivingEntityRenderState');
        makeState(st, e);
        for (const k of Object.keys(st.f)) if (vm.isNum(st.f[k]) || st.f[k] === null) delete st.f[k];
        if (extract) mod.quiet(() => mod.invoke(extract, renderer, desc(extract.desc).map((t, i) => (i === 0 ? e : i === 1 ? st : 1))), 600000);
        return st;
    };
    K.state = { getRenderData: () => null, '*': () => JM.JavaVM.PASS };
    K.animstate.copyFrom = (v, s, a) => { if (kindOf(a[0]) === 'animstate') s.source = a[0]; };
    const starts = (s, path, how) => { if (mc.animStarts) mc.animStarts.push({ state: s, path, how }); };
    Object.assign(K.animstate, { start: (v, s, a, x) => starts(s, x.path, 'start'), startIfStopped: (v, s, a, x) => starts(s, x.path, 'start'), animateWhen: (v, s, a, x) => starts(s, S.and(x.path, S.truth(vm.num(a[0]))), 'while'), stop: (v, s, a, x) => starts(s, x.path, 'stop') });

    // ---- drawing
    const snapshot = part => { const m = new Map(); for (const p of mc.descend(part)) m.set(p, CHANNELS.map(k => p.f[k])); return m; };
    K.part.render = (v, s, a, x) => {
        if (!mc.draws || x.path === S.F) return;
        const stack = a.find(q => kindOf(q) === 'stack') || mc.gl, vc = a.find(q => kindOf(q) === 'vc'), cur = mc.current || {};
        // an invisible mask is not a part of the mob; the second layer of a skin is drawn with its limb
        if ((vc && vc.rt && vc.rt.type === 'waterMask') || (s.wear && s.parent)) return;
        mc.draws.push({ part: s, path: x.path, ops: stack ? stack.ops.slice() : [], values: snapshot(s), rt: vc && vc.rt ? vc.rt : cur.rt || null, model: cur.model || null, layer: cur.layer || null, renderer: cur.renderer || null });
    };
    const during = (values, f) => { const old = mc.current; mc.current = Object.assign({}, old, values); try { return f(); } finally { mc.current = old; } };
    const drawModel = (model, context, path) => during({ model }, () => {
        const m = mod.find(model.cls, 'renderToBuffer') || mod.find(model.cls, 'render', q => desc(q.desc).filter(t => t === 'F').length >= 6);
        if (m) mod.invoke(m, model, fill(m.desc, Object.assign({}, context, { floats: names.method(m.name) === 'render' ? floatsFor.render() : [1, 1, 1, 1] })), path);
        else drawParts(model, context.stack, context.vc, path);
    });
    /** What a model without its own render method draws: the part lists it hands to its vanilla base class. */
    const drawParts = (model, stack, vc, path) => {
        const base = names.cls(mod.program.externalSuper(model.cls));
        const is = n => { for (let c = base; c; c = JM.JavaVM.PARENTS[c]) if (c === n) return true; return false; };
        const list = name => { const m = mod.find(model.cls, name, q => desc(q.desc).length === 0); const v = m && mod.invoke(m, model, [], path); return v instanceof JM.JObj && v.items ? v.items.filter(q => q instanceof JM.JObj || q instanceof JM.Sel) : null; };
        const draw = (parts, p) => { if (p !== S.F) for (const q of parts) vm.each(q, p, (part, pp) => { if (kindOf(part) === 'part') K.part.render(vm, part, [stack, vc].filter(Boolean), { path: pp }); return undefined; }); };
        const young = S.and(path, S.truth(S.v('model.young', { bool: true }))), adult = S.and(path, S.not(S.truth(S.v('model.young', { bool: true }))));
        const moved = (ops, f) => { if (!stack) { f(); return; } const depth = stack.ops.length; for (const o of ops) stack.ops.push(Object.assign(o, { path: young })); f(); stack.ops.length = depth; };
        if (is('AgeableListModel') && model.baby) {
            const HEADS = is('HumanoidModel') || is('QuadrupedModel') ? [model.f.head] : [];
            const heads = list('headParts') || HEADS.filter(q => q && !q.missing);
            // a baked root holds the head as well: the game draws the parts one by one, never the root
            const body = list('bodyParts') || mc.roots(model).flatMap(q => (heads.some(h => h.parent === q) ? q.children : [q])).filter(q => !heads.includes(q));
            const [scaleHead, y, z, headScale, bodyScale, bodyY] = model.baby;
            draw([...heads, ...body], adult);
            if (young === S.F) return;
            const k = scaleHead ? 1.5 / headScale : 1, b = 1 / bodyScale;
            moved([{ t: 'scale', v: [k, k, k] }, { t: 'translate', v: [0, y / 16, z / 16] }], () => draw(heads, young));
            moved([{ t: 'scale', v: [b, b, b] }, { t: 'translate', v: [0, bodyY / 16, 0] }], () => draw(body, young));
            return;
        }
        const parts = (is('ListModel') || is('AdvancedEntityModel') || is('BasicEntityModel')) && list('parts');
        // HierarchicalModel draws whatever its own root() returns
        const top = !(parts && parts.length) && !(model.root && !model.root.unresolved) && mod.find(model.cls, 'root', q => /^\(\)L/.test(q.desc)), own = top && mod.invoke(top, model, [], path);
        const roots = parts && parts.length ? parts : own instanceof JM.JObj && own.kind === 'part' ? [own] : mc.roots(model);
        if (model.babyWhole) {
            draw(roots, adult);
            const [k, y] = model.babyWhole;
            if (young !== S.F) moved([{ t: 'scale', v: [k, k, k] }, { t: 'translate', v: [0, y / 16, 0] }], () => draw(roots, young));
        } else draw(roots, path);
    };
    const native = (model, name, context, path) => { // setupAnim inherited from HumanoidModel and friends
        const ext = names.cls(mod.program.externalSuper(model.cls));
        for (let c = ext; c; c = JM.JavaVM.PARENTS[c]) if (C[c] && C[c][name]) { C[c][name](vm, model, [context.state || context.entity, ...floatsFor.setupAnim().slice(0, 5)], { path, ref: { owner: model.cls, name, desc: '(Lnet/minecraft/world/entity/Entity;FFFFF)V' }, cls: c, method: name }); return; }
    };
    const poseModel = (model, context, path) => {
        if (mc.motionless) return;
        send(model, 'prepareMobModel', Object.assign({}, context, { floats: floatsFor.prepareMobModel() }), path);
        const m = mod.find(model.cls, 'setupAnim');
        if (m) mod.invoke(m, model, fill(m.desc, Object.assign({}, context, { floats: floatsFor.setupAnim() })), path);
        else native(model, 'setupAnim', context, path);
    };
    /** Render type of the body: from the renderer's getRenderType(), else from its model. Only the name matters. */
    const bodyType = (self, model, context, path) => {
        let type = '';
        vm.attempt(() => vm.sandbox(() => {
            const own = mod.find(self.cls, 'getRenderType', q => desc(q.desc).includes('Z')), flags = [1, 0, 0];
            const rt = own ? mod.invoke(own, self, desc(own.desc).map(t => (t === 'Z' ? flags.shift() || 0 : context.state || context.entity)), path) : C.LivingEntityRenderer.getRenderType(vm, self, [], { path, model });
            type = mc.options(rt).filter(q => q.kind === 'rendertype').map(q => q.type || '').join('|');
        }), 60000);
        return type;
    };
    const LAYER_RENDER = /^\(L[^;]*(PoseStack|MatrixStack|class_4587);L[^;]*(MultiBufferSource|IRenderTypeBuffer|class_4597|SubmitNodeCollector);I/;
    mc.livingRender = (self, entity, stack, path) => {
        vm.each(self.f.model, path, (model, p) => {
            if (kindOf(model) !== 'model') return undefined;
            const context = { entity: entity.kind === 'state' ? entity.entity : entity, state: entity.kind === 'state' ? entity : null, stack, vc: null };
            K.stack.pushPose(vm, stack, []);
            const depth = stack.ops.length;
            stack.ops.push({ t: 'living', path: p });
            send(self, 'scale', Object.assign({}, context, { floats: floatsFor.scale() }), p, q => /PoseStack;|MatrixStack;|class_4587;|;F\)/.test(q.desc));
            stack.ops.push({ t: 'model', path: p });
            poseModel(model, context, p);
            {
            const rt = { kind: 'base', type: '' };
            during({ renderer: self, layer: null, rt }, () => drawModel(model, context, p));
            rt.type = bodyType(self, model, context, p);
        }
            for (const layer of self.layers || []) if (layer instanceof JM.JObj) {
                const m = mod.find(layer.cls, 'render') || mod.find(layer.cls, 'submit') || mod.find(layer.cls, null, q => LAYER_RENDER.test(q.desc));
                during({ renderer: self, model, layer, rt: null }, () => {
                    vm.attempt(() => {
                        if (m) mod.invoke(m, layer, fill(m.desc, Object.assign({}, context, { floats: floatsFor.layer(desc(m.desc).filter(t => t === 'F').length) })), p);
                        else if (names.cls(mod.program.externalSuper(layer.cls)) === 'EyesLayer') eyes(layer, [stack], { path: p });
                    }, 700000);
                });
            }
            stack.ops.length = depth;
            K.stack.popPose(vm, stack, []);
            return undefined;
        });
    };
    const livingCall = (v, self, a, x) => { const e = a[0]; const stack = a.find(q => kindOf(q) === 'stack') || mc.gl || mc.newStack(); if (e instanceof JM.JObj) mc.livingRender(self, e, stack, x.path); };
    const skin = () => vm.internObject('skin', () => vm.make('id', { ns: 'minecraft', path: 'textures/entity/skin.png' }, 'net/minecraft/resources/ResourceLocation'));
    const skinType = (v, s, a, x) => { const model = x.model || mc.options(s.f.model)[0]; return model ? C.EntityModel.renderType(vm, model, [skin()], x) : null; };
    C.LivingEntityRenderer = { render: livingCall, submit: livingCall, getRenderType: skinType, getAttackAnim: () => S.v('attackTime'), getWhiteOverlayProgress: () => 0, isBodyVisible: () => 1, getOverlayCoords: () => 0 };
    C.EntityRenderer.submit = () => {};
    const eyes = (layer, a, x) => {
        const rt = mod.find(layer.cls, 'renderType');
        const type = rt ? mod.invoke(rt, layer, [], x.path) : null;
        const model = layer.renderer ? (mc.current && mc.current.model) || mc.options(layer.renderer.f.model)[0] : null;
        if (model) during({ layer, rt: type }, () => drawModel(model, { stack: a.find(q => kindOf(q) === 'stack') || mc.newStack(), vc: vm.make('vc', { rt: type }) }, x.path));
    };
    C.EyesLayer = { render: (v, self, a, x) => eyes(self, a, x), submit: (v, self, a, x) => eyes(self, a, x) };
    C.RenderLayer.getParentModel = (v, s, a, x) => (mc.current && mc.current.renderer === s.renderer && mc.current.model && mc.current.layer === s ? mc.current.model : (s.renderer && s.renderer.f.model) || vm.unknown('Lnet/minecraft/client/model/EntityModel;', 'parentModel'));
    const overlay = (v, _, a, x) => { // renderColoredCutoutModel(model, texture, ...) and its copying variant
        const models = a.filter(q => kindOf(q) === 'model'), model = models[models.length - 1], tex = a.find(q => kindOf(q) === 'id' || q instanceof JM.Sel);
        const stack = a.find(q => kindOf(q) === 'stack') || mc.newStack();
        if (!model) return;
        const e = a.find(q => ['entity', 'state'].includes(kindOf(q)));
        const context = { entity: e && e.kind === 'state' ? e.entity : e, state: e && e.kind === 'state' ? e : null, stack };
        if (models.length > 1 && e) poseModel(model, context, x.path);
        const rt = vm.make('rendertype', { type: 'entityCutoutNoCull', texture: tex });
        during({ rt }, () => drawModel(model, Object.assign(context, { vc: vm.make('vc', { rt }) }), x.path));
    };
    Object.assign(C.RenderLayer, { renderColoredCutoutModel: overlay, coloredCutoutModelCopyLayerRender: overlay });
    C.RenderLayer['*'] = (v, s, a, x) => (/^\((L[^;]*(EntityModel|class_583);)+L[^;]*(ResourceLocation|Identifier|class_2960);/.test(x.ref.desc) ? overlay(v, s, a, x) : JM.JavaVM.PASS);
    const getBuffer = (v, s, a) => vm.make('vc', { rt: a.find(q => kindOf(q) === 'rendertype') || null });
    K.buffers = {
        getBuffer, submitModel: (v, s, a, x) => {
            const model = a.find(q => kindOf(q) === 'model'), state = a.find(q => ['state', 'entity'].includes(kindOf(q))), stack = a.find(q => kindOf(q) === 'stack') || mc.newStack();
            let rt = a.find(q => kindOf(q) === 'rendertype') || null;
            const tex = a.find(q => kindOf(q) === 'id' || q instanceof JM.Sel);
            if (!rt && tex) rt = vm.make('rendertype', { type: 'entityCutoutNoCull', texture: tex });
            if (!model) return undefined;
            const context = { entity: state && state.kind === 'state' ? state.entity : state, state, stack, vc: vm.make('vc', { rt }) };
            if (state) poseModel(model, context, x.path);
            during({ rt }, () => drawModel(model, context, x.path));
            return undefined;
        }, submitModelPart: (v, s, a, x) => { const part = a.find(q => kindOf(q) === 'part'), rt = a.find(q => kindOf(q) === 'rendertype') || null; if (part) K.part.render(vm, part, [a.find(q => kindOf(q) === 'stack'), vm.make('vc', { rt })].filter(Boolean), x); }, order: (v, s) => s, '*': (v, s, a, x) => (/RenderType;\)L[^;]*(VertexConsumer|IVertexBuilder|class_4588);$/.test(x.ref.desc) ? getBuffer(v, s, a) : undefined)
    };
    C.ItemRenderer = { getFoilBuffer: getBuffer, getFoilBufferDirect: getBuffer, getArmorFoilBuffer: getBuffer, getArmorCutoutBuffer: getBuffer, '*': (v, s, a, x) => (/VertexConsumer;$|class_4588;$|IVertexBuilder;$/.test(x.ref.desc) ? getBuffer(v, s, a) : JM.JavaVM.PASS) };
    C.EntityModel.renderToBuffer = (v, self, a, x) => { during({ model: self }, () => drawParts(self, a.find(q => kindOf(q) === 'stack') || mc.gl, a.find(q => kindOf(q) === 'vc'), x.path)); };
    C.EntityModel.renderType = (v, self, a, x) => {
        const own = self.skinType && a[0] ? vm.callFn(self.skinType, [a[0]], x.path) : null;
        return kindOf(own) === 'rendertype' ? own : vm.make('rendertype', { type: self.translucentSkin ? 'entityTranslucent' : 'entityCutoutNoCull', texture: a[0] });
    };
    // vanilla renderers that build their model themselves, from the layer the mod names
    const fromLayer = type => (v, self, a) => {
        INIT.EntityRenderer(v, self, a);
        if (a.some(q => kindOf(q) === 'model')) return;
        const loc = a.slice(1).find(q => q instanceof JM.JObj), root = loc && mc.bakeLayer(loc, S.T);
        if (kindOf(root) !== 'part' || !root.children.length) return;
        const model = vm.alloc('net/minecraft/client/model/' + type, 'model');
        INIT.HumanoidModel(v, model, [root]);
        self.f.model = model;
    };
    INIT.SkeletonRenderer = fromLayer('SkeletonModel');
    INIT.ZombieRenderer = fromLayer('ZombieModel');
    INIT.AgeableMobRenderer = (v, self, a) => { INIT.EntityRenderer(v, self, a); const models = a.filter(q => kindOf(q) === 'model'); if (models.length > 1) self.f.model = vm.merge(S.truth(S.v('model.young', { bool: true })), models[1], models[0]); };

    // ---- fixed-function drawing (1.14 and older)
    mc.gl = mc.newStack();
    const gl = name => (v, _, a, x) => { K.stack[name](vm, mc.gl, a, x); };
    C.GlStateManager = {
        pushMatrix: gl('pushPose'), popMatrix: gl('popPose'), scalef: gl('scale'), scaled: gl('scale'), scale: gl('scale'), translatef: gl('translate'), translated: gl('translate'), translate: gl('translate'),
        rotatef: (v, _, a, x) => { if (a.length >= 4) mc.gl.ops.push({ t: 'rotate', v: [[vm.num(a[1]), vm.num(a[2]), vm.num(a[3])], S.scale(vm.num(a[0]), Math.PI / 180)], path: x.path }); }, '*': () => undefined
    };
    C.GlStateManager.rotated = C.GlStateManager.rotate = C.GlStateManager.rotatef;
    C.GL11 = { glPushMatrix: gl('pushPose'), glPopMatrix: gl('popPose'), glScalef: gl('scale'), glScaled: gl('scale'), glTranslatef: gl('translate'), glTranslated: gl('translate'), glRotatef: C.GlStateManager.rotatef, '*': () => undefined };

    // ---- things entities do that matter here
    const played = (v, s, a) => { if (mc.played) mc.played.push(a.find(q => q instanceof JM.JObj && ['sound', 'holder', 'ext'].includes(q.kind)) || null); return JM.JavaVM.PASS; };
    K.entity.playSound = (v, s, a) => { played(v, s, a); return undefined; };
    K.entity.getType = (v, s) => s.type || vm.unknown('Lnet/minecraft/world/entity/EntityType;', 'e.type');
    Object.assign(K.entity, { hasCustomName: () => 0, isCustomNameVisible: () => 0, shouldShowName: () => 0, getCommandSenderWorld: K.entity.level, getCommandSenderWorld$: K.entity.level });

    // ---- event buses
    mc.listeners = [];
    mc.bus = () => vm.internObject('bus', () => vm.make('bus', { label: 'bus' }, 'net/minecraftforge/eventbus/api/IEventBus'));
    const listen = (v, s, a) => { const fn = a.filter(q => kindOf(q) === 'fn').pop(); if (fn) mc.listeners.push({ fn }); return undefined; };
    K.bus = { addListener: listen, addGenericListener: listen, register: (v, s, a) => { if (a[0] instanceof JM.JObj) mc.listeners.push({ target: a[0] }); return undefined; }, '*': () => undefined };
    K.entitytype.getBaseClass = (v, s) => { const c = mod.entityClass(s); return c ? vm.classRef(c) : JM.JavaVM.PASS; };
    C.IEventBus = K.bus;
    C.BusGroup = K.bus;
    C.FMLJavaModLoadingContext = { get: () => vm.internObject('modcontext', () => vm.make('opaque', { label: 'context', sym: true }, 'net/minecraftforge/fml/javafmlmod/FMLJavaModLoadingContext')), getModEventBus: () => mc.bus(), getModBusGroup: () => mc.bus() };
    C.ModContainer = { getEventBus: () => mc.bus() };
    C.ModLoadingContext = { get: C.FMLJavaModLoadingContext.get };

    // ---- names that end in a telling word, whatever version they come from
    const ENTITY = /^(Entity|LivingEntity|Mob|PathfinderMob|AgeableMob|Animal|TamableAnimal|ShoulderRidingEntity|Monster|FlyingMob|AbstractFish|AbstractSchoolingFish|WaterAnimal|AmbientCreature|AbstractGolem|AbstractHorse|AbstractChestedHorse|AbstractVillager|AbstractIllager|AbstractSkeleton|Creature\w*|\w*Entity)$/;
    N.initAny = (cls, self) => {
        if (ENTITY.test(cls) && !/BlockEntity$/.test(cls)) return (v, o) => mc.initEntity(o);
        if (JM.JavaMinecraft.isGoalClass(cls)) return INIT['*goal'];
        if (/Renderer$/.test(cls)) return INIT.EntityRenderer;
        if (/Layer$/.test(cls)) return INIT.RenderLayer;
        if (/Model(\$\w+)?$/.test(cls)) return INIT.Model;
        if (/Block$/.test(cls)) return mc.initBlock;
        if (/SpawnEggItem$/.test(cls)) return INIT.SpawnEggItem;
        if (/Item$/.test(cls)) return mc.initItem;
        return null;
    };
    const GROUPS = [[ENTITY, 'Entity'], [/Renderer$/, 'EntityRenderer'], [/Model$/, 'EntityModel'], [/Layer$/, 'RenderLayer']];
    const groupCache = new Map();
    N.groupAny = cls => { let g = groupCache.get(cls); if (g === undefined) { g = null; if (cls && !N.cls[cls]) for (const [re, name] of GROUPS) if (re.test(cls)) { g = name; break; } groupCache.set(cls, g); } return g; };
};

/** GeckoLib 3, 4, 5 and AzureLib: which file, which animation, when. */
JavaMod.installGeckoLib = function (vm, mod) {
    const S = vm.S, N = vm.natives, K = N.kind, C = N.cls, INIT = N.init, ST = N.statics, mc = vm.mc, PASS = JM.JavaVM.PASS;
    const kindOf = v => (v instanceof JM.JObj ? v.kind : '');
    const initModel = (v, self, a, x) => {
        self.kind = 'geomodel';
        if (/^Defaulted/.test(x.cls)) { self.asset = a.find(q => kindOf(q) === 'id') || null; self.sub = /Item/.test(x.cls) ? 'item' : /Block/.test(x.cls) ? 'block' : 'entity'; self.turnsHead = a.some(q => q === 1); }
    };
    for (const n of ['GeoModel', 'AnimatedGeoModel', 'AnimatedTickingGeoModel', 'HeadTurningAnimatedGeoModel', 'DefaultedGeoModel', 'DefaultedEntityGeoModel', 'DefaultedItemGeoModel', 'DefaultedBlockGeoModel', 'GeoModelProvider']) INIT[n] = initModel;
    const initRenderer = (v, self, a) => { INIT.EntityRenderer(v, self, []); self.f.model = a.find(q => kindOf(q) === 'geomodel') || null; self.layers = []; };
    for (const n of ['GeoEntityRenderer', 'GeoProjectilesRenderer', 'ExtendedGeoEntityRenderer', 'DynamicGeoEntityRenderer', 'GeoReplacedEntityRenderer', 'GeoItemRenderer', 'GeoArmorRenderer', 'GeoBlockRenderer', 'GeoNonLivingRenderer', 'GeoProjectileRenderer', 'AzEntityRenderer']) INIT[n] = initRenderer;
    C.GeoEntityRenderer = C.GeoProjectilesRenderer = C.ExtendedGeoEntityRenderer = C.DynamicGeoEntityRenderer = C.GeoItemRenderer = C.GeoArmorRenderer = {
        addRenderLayer: (v, s, a) => { s.layers.push(a[0]); return s; }, addLayer: (v, s, a) => { s.layers.push(a[0]); return 1; }, withScale: (v, s, a) => { s.f.scaleWidth = a[0]; s.f.scaleHeight = a[a.length - 1]; return s; }, withRenderLayer: (v, s, a, x) => { const l = kindOf(a[0]) === 'fn' ? vm.callFn(a[0], [s], x.path) : a[0]; s.layers.push(l); return s; }, getGeoModel: (v, s) => s.f.model, getGeoModelProvider: (v, s) => s.f.model,
        // what the renderer did to the pose stack before GeckoLib takes over: scaling babies, mostly
        render: (v, s, a, x) => { const stack = a.find(q => kindOf(q) === 'stack'); if (mc.geoOps && stack) mc.geoOps.push(...stack.ops.map(o => Object.assign({}, o, { path: S.and(o.path || S.T, x.path || S.T) }))); },
        preRender: () => undefined, scaleModelForRender: (v, s, a) => { const stack = a.find(q => kindOf(q) === 'stack'), n = a.filter(q => typeof q === 'number' || S.isNode(q)); if (mc.geoOps && stack && n.length >= 2) mc.geoOps.push({ t: 'scale', v: [n[0], n[1], n[0]], path: S.T }); }
    };

    // raw animations
    const raw = () => vm.make('rawanim', { steps: [] });
    const step = (loop, kind) => (v, s, a) => {
        const name = a.find(q => typeof q === 'string');
        let how = loop;
        const t = a.find(q => q instanceof JM.JObj && q.name);
        if (how === undefined) how = t ? (/LOOP/i.test(t.name) && !/ONCE/i.test(t.name) ? true : /HOLD/i.test(t.name) ? 'hold' : false) : a.some(q => q === 1);
        if (name) s.steps.push({ name, loop: how });
        return s;
    };
    C.RawAnimation = { begin: raw };
    INIT.AnimationBuilder = (v, self) => { self.kind = 'rawanim'; self.steps = []; };
    K.rawanim = { thenLoop: step(true), thenPlay: step(false), thenPlayAndHold: step('hold'), then: step(undefined), thenWait: (v, s) => s, thenPlayXTimes: step(false), addAnimation: step(undefined), loop: step(true), playOnce: step(false), playAndHold: step('hold'), addRepeatingAnimation: step(false), clearAnimations: (v, s) => { s.steps = []; return s; }, equals: (v, s, a) => (s === a[0] ? 1 : 0) };
    const DEFAULTS = { IDLE: ['misc.idle', true], LIVING: ['misc.living', true], SPAWN: ['misc.spawn', false], DIE: ['misc.die', 'hold'], INTERACT: ['misc.interact', false], DEPLOY: ['misc.deploy', false], REST: ['misc.rest', true], SIT: ['misc.sit', 'hold'], WALK: ['move.walk', true], SWIM: ['move.swim', true], RUN: ['move.run', true], DRIVE: ['move.drive', true], FLY: ['move.fly', true], CRAWL: ['move.crawl', true], JUMP: ['move.jump', false], SNEAK: ['move.sneak', true], ATTACK_CAST: ['attack.cast', false], ATTACK_SWING: ['attack.swing', false], ATTACK_THROW: ['attack.throw', false], ATTACK_BITE: ['attack.bite', false], ATTACK_SLAM: ['attack.slam', false], ATTACK_STOMP: ['attack.stomp', false], ATTACK_STRIKE: ['attack.strike', false], ATTACK_FLYING_ATTACK: ['attack.flying_attack', false], ATTACK_SHOOT: ['attack.shoot', false], ATTACK_BLOCK: ['attack.block', false], ATTACK_CHARGE: ['attack.charge', 'hold'], ATTACK_CHARGE_END: ['attack.charge_end', false], ATTACK_POWERUP: ['attack.powerup', false], ITEM_ON_USE: ['item.use', false] };
    const byDefault = n => (DEFAULTS[n] ? Object.assign(raw(), { steps: [{ name: DEFAULTS[n][0], loop: DEFAULTS[n][1] }] }) : undefined);
    ST.DefaultAnimations = (v, name) => byDefault(name);

    // controllers
    const controller = (name, plays) => vm.make('geocontroller', { cname: name, transition: 5, handler: vm.make('fn', { native: a => { const st = a[0]; plays(st); } }), triggers: {}, plays: [] });
    const play = (list, anim, path) => { for (const c of mod.choices(anim, path)) if (kindOf(c.value) === 'rawanim' && c.value.steps.length) list.push({ steps: c.value.steps.slice(), when: c.when }); };
    INIT.AnimationController = (v, self, a) => { self.kind = 'geocontroller'; self.cname = a.find(q => typeof q === 'string') || 'main'; const n = a.filter(q => typeof q === 'number'); self.transition = n.length ? n[0] : 0; self.handler = a.filter(q => kindOf(q) === 'fn' || (q instanceof JM.JObj && !['entity', 'ext'].includes(q.kind))).pop() || null; self.triggers = {}; self.plays = []; };
    K.geocontroller = {
        setAnimation: (v, s, a, x) => { play(s.plays, a[0], x.path); return s; }, tryTriggerAnimation: () => 0, triggerableAnim: (v, s, a) => { if (typeof a[0] === 'string' && kindOf(a[1]) === 'rawanim') s.triggers[a[0]] = a[1].steps; return s; }, setAnimationSpeed: (v, s, a) => { s.speed = a[0]; return s; }, getName: (v, s) => s.cname,
        getAnimationState: () => vm.constantObject('AnimationState', 'Stopped'), hasAnimationFinished: () => 1, isPlayingTriggeredAnimation: () => 0, getCurrentAnimation: () => null, getCurrentRawAnimation: () => null, '*': (v, s, a, x) => (/^\(.*\)V$/.test(x.ref.desc) ? undefined : /AnimationController;$/.test(x.ref.desc) ? s : PASS)
    };
    K.georegistrar = { add: (v, s, a) => { for (const c of a.flatMap(q => (q instanceof JM.JObj && q.items ? q.items : [q]))) if (kindOf(c) === 'geocontroller') s.list.push(c); return s; } };
    K.georegistrar.addAnimationController = K.georegistrar.add;
    const moving = () => S.v('moving', { bool: true });
    K.geostate = {
        isMoving: moving, setAnimation: (v, s, a, x) => { play(s.plays, a[0], x.path); }, setAndContinue: (v, s, a, x) => { play(s.plays, a[0], x.path); return vm.constantObject('PlayState', 'CONTINUE'); }, getController: (v, s) => s.controller, controller: (v, s) => s.controller, getAnimatable: (v, s) => s.entity, animatable: (v, s) => s.entity, getLimbSwing: () => S.v('limbSwing'), getLimbSwingAmount: () => S.v('limbSwingAmount'), getPartialTick: () => 1, getAnimationTick: () => S.v('age'), isCurrentAnimation: () => 0, isCurrentAnimationStage: () => 0,
        getData: (v, s) => vm.make('geodata', { entity: s.entity }), getExtraDataOfType: (v, s) => vm.list([vm.make('geodata', { entity: s.entity })]), getExtraData: (v, s) => vm.list([vm.make('geodata', { entity: s.entity })])
    };
    K.geodata = { netHeadYaw: () => S.neg(S.v('headYaw')), headPitch: () => S.neg(S.v('headPitch')), isChild: () => S.v('model.young', { bool: true }), isSitting: () => S.v('model.riding', { bool: true }) };
    const dataField = { netHeadYaw: K.geodata.netHeadYaw, headPitch: K.geodata.headPitch, isChild: K.geodata.isChild, isSitting: K.geodata.isSitting };
    const makeData = K.geostate.getData;
    K.geostate.getData = (v, s) => Object.assign(makeData(v, s), { readField: key => (dataField[key] ? dataField[key]() : undefined) });
    K.geostate.getExtraDataOfType = K.geostate.getExtraData = (v, s) => vm.list([K.geostate.getData(v, s)]);
    // ready-made controllers
    const walkIdle = (walk, idle) => st => { play(st.plays, byDefault(walk), S.truth(moving())); if (idle) play(st.plays, byDefault(idle), S.not(S.truth(moving()))); };
    C.DefaultAnimations = {
        genericIdleController: () => controller('Idle', st => play(st.plays, byDefault('IDLE'), S.T)), genericLivingController: () => controller('Living', st => play(st.plays, byDefault('LIVING'), S.T)), genericWalkController: () => controller('Walk', walkIdle('WALK', null)), genericWalkIdleController: () => controller('Walk/Idle', walkIdle('WALK', 'IDLE')), genericSwimController: () => controller('Swim', walkIdle('SWIM', null)), genericSwimIdleController: () => controller('Swim/Idle', walkIdle('SWIM', 'IDLE')), genericFlyController: () => controller('Fly', st => play(st.plays, byDefault('FLY'), S.T)), genericFlyIdleController: () => controller('Fly/Idle', walkIdle('FLY', 'IDLE')),
        genericWalkRunIdleController: () => controller('Walk/Run/Idle', st => { const m = S.truth(moving()), r = S.truth(S.v('e.isSprinting', { bool: true })); play(st.plays, byDefault('RUN'), S.and(m, r)); play(st.plays, byDefault('WALK'), S.and(m, S.not(r))); play(st.plays, byDefault('IDLE'), S.not(m)); }), genericAttackAnimation: (v, _, a) => controller('Attack', st => play(st.plays, a.find(q => kindOf(q) === 'rawanim'), S.truth(S.v('e.swinging', { bool: true }))))
    };

    // bones moved by hand in setCustomAnimations
    const bone = name => { if (!mc.geoBones) return null; if (typeof name !== 'string') return null; let b = mc.geoBones.get(name); if (!b) { b = vm.make('geobone', { name }); b.readField = () => undefined; mc.geoBones.set(name, b); } return b; };
    K.geobone = { '*': (v, s, a, x) => {
        const m = /^set(Rot(?:ation)?|Pos(?:ition)?|Scale)([XYZ])$/.exec(x.method);
        if (m) { vm.setKey(s, m[1].slice(0, 3).toLowerCase() + m[2], vm.num(a[0]), x.path, 'F'); return undefined; }
        const g = /^get(Rot(?:ation)?|Pos(?:ition)?|Scale)([XYZ])$/.exec(x.method);
        if (g) { const k = g[1].slice(0, 3).toLowerCase() + g[2]; (s.relative = s.relative || {})[k] = true; return s.f[k] === undefined ? (g[1] === 'Scale' ? 1 : 0) : s.f[k]; }
        if (/^set(Hidden|Visible)/.test(x.method)) { vm.setKey(s, 'hidden', x.method.startsWith('setHidden') ? vm.num(a[0]) : S.bool(S.not(S.truth(vm.num(a[0])))), x.path, 'Z'); return undefined; }
        return PASS;
    } };
    K.geoprocessor = { getBone: (v, s, a) => bone(a[0]) };
    K.geomodel = { getAnimationProcessor: () => vm.internObject('geoprocessor', () => vm.make('geoprocessor', {})), getBone: (v, s, a, x) => (/Optional;$/.test(x.ref.desc) ? vm.make('optional', { value: bone(a[0]) }) : bone(a[0])), setCustomAnimations: (v, s, a, x) => { if (s.turnsHead) turnHead(x.path); }, setLivingAnimations: () => undefined, getModelResource: () => null };
    const turnHead = path => { const b = bone('head'); if (b) { vm.setKey(b, 'rotX', S.scale(S.neg(S.v('headPitch')), Math.PI / 180), path, 'F'); vm.setKey(b, 'rotY', S.scale(S.neg(S.v('headYaw')), Math.PI / 180), path, 'F'); } };
    C.GeckoLibUtil = { createFactory: () => null, createInstanceCache: () => null, getEntityLivingData: () => null };
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { JavaMod, JAVA_CHANNELS: CHANNELS };
} else if (typeof self !== 'undefined') {
    self.JavaMod = JavaMod;
    self.JAVA_CHANNELS = CHANNELS;
}
