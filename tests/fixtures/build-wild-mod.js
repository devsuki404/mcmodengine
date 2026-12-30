/**
 * Builds tests/fixtures/wild-mod.jar: the unusual things real animal mods do, in four small mobs.
 *   whale      looks listed in data files (texture, baby_texture), next to a whale_shark with files of its own
 *   snake      a skin the code sets by name: setTexture("copper")
 *   knight     a model made with LLibrary's own part classes, attack clip behind "if (getAnimation() == ATTACK)"
 *   drowner    a vanilla body (DrownedModel.createBodyLayer) that the vanilla pose puts back into place
 *   mole, limpet, cactus_beast   settings in a JSON text, a FLYING_SPEED nobody uses, a family that never moves, the default speed with small paces
 * Renderers and layers are registered through the mod's own helper, which adds one listener per call.
 *
 * The classes it compiles against are empty stand-ins written below; they are not in the jar. Needs a JDK.
 *
 *   node tests/fixtures/build-wild-mod.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const JSZip = require('../../lib/jszip.min.js');
const { ModParser } = require('../env.js');

// "package.Name: declaration | members"
const STUBS = `
net.minecraft.resources.ResourceLocation: public class ResourceLocation | public ResourceLocation(String a, String b) {}
net.minecraft.resources.ResourceKey: public class ResourceKey<T> |
net.minecraft.core.Registry: public interface Registry<T> |
net.minecraft.core.registries.Registries: public class Registries | public static final net.minecraft.resources.ResourceKey<net.minecraft.core.Registry<net.minecraft.world.entity.EntityType<?>>> ENTITY_TYPE = null;
net.minecraft.world.level.Level: public class Level |
net.minecraft.world.entity.MobCategory: public enum MobCategory | MONSTER, CREATURE;
net.minecraft.world.entity.EntityType: public class EntityType<T extends Entity> | public interface EntityFactory<T extends Entity> { T create(EntityType<T> t, net.minecraft.world.level.Level l); } public static class Builder<T extends Entity> { public static <T extends Entity> Builder<T> of(EntityFactory<T> f, MobCategory c) { return null; } public Builder<T> sized(float w, float h) { return this; } public EntityType<T> build(String s) { return null; } }
net.minecraft.world.entity.Entity: public abstract class Entity | public int tickCount; protected final net.minecraft.network.syncher.SynchedEntityData entityData = null; public Entity(EntityType<?> t, net.minecraft.world.level.Level l) {} protected void defineSynchedData() {}
net.minecraft.world.entity.LivingEntity: public abstract class LivingEntity extends Entity | public LivingEntity(EntityType<? extends LivingEntity> t, net.minecraft.world.level.Level l) { super(t, l); }
net.minecraft.world.entity.Mob: public abstract class Mob extends LivingEntity | protected final net.minecraft.world.entity.ai.goal.GoalSelector goalSelector = null; public Mob(EntityType<? extends Mob> t, net.minecraft.world.level.Level l) { super(t, l); } protected void registerGoals() {} public static net.minecraft.world.entity.ai.attributes.AttributeSupplier.Builder createMobAttributes() { return null; }
net.minecraft.world.entity.PathfinderMob: public abstract class PathfinderMob extends Mob | public PathfinderMob(EntityType<? extends PathfinderMob> t, net.minecraft.world.level.Level l) { super(t, l); }
net.minecraft.world.entity.ai.goal.Goal: public abstract class Goal |
net.minecraft.world.entity.ai.goal.GoalSelector: public class GoalSelector | public void addGoal(int i, Goal g) {}
net.minecraft.world.entity.ai.goal.RandomStrollGoal: public class RandomStrollGoal extends Goal | public RandomStrollGoal(net.minecraft.world.entity.PathfinderMob m, double s) {}
net.minecraft.world.entity.ai.goal.MeleeAttackGoal: public class MeleeAttackGoal extends Goal | public MeleeAttackGoal(net.minecraft.world.entity.PathfinderMob m, double s, boolean b) {}
net.minecraft.world.entity.ai.attributes.Attribute: public class Attribute |
net.minecraft.world.entity.ai.attributes.Attributes: public class Attributes | public static final Attribute MAX_HEALTH = null, MOVEMENT_SPEED = null, FLYING_SPEED = null;
net.minecraft.world.entity.ai.attributes.AttributeSupplier: public class AttributeSupplier | public static class Builder { public Builder add(Attribute a, double v) { return this; } public AttributeSupplier build() { return null; } }
net.minecraftforge.event.entity.EntityAttributeCreationEvent: public class EntityAttributeCreationEvent | public void put(net.minecraft.world.entity.EntityType<?> t, net.minecraft.world.entity.ai.attributes.AttributeSupplier s) {}
com.google.gson.JsonElement: public abstract class JsonElement | public double getAsDouble() { return 0; } public boolean getAsBoolean() { return false; }
com.google.gson.JsonObject: public class JsonObject extends JsonElement | public JsonElement get(String s) { return null; } public JsonObject getAsJsonObject(String s) { return null; }
com.google.gson.Gson: public class Gson | public <T> T fromJson(java.io.Reader r, Class<T> c) { return null; }
net.minecraft.world.entity.monster.Zombie: public class Zombie extends net.minecraft.world.entity.PathfinderMob | public Zombie(net.minecraft.world.entity.EntityType<? extends Zombie> t, net.minecraft.world.level.Level l) { super(t, l); }
net.minecraft.network.syncher.EntityDataAccessor: public class EntityDataAccessor<T> |
net.minecraft.network.syncher.EntityDataSerializer: public interface EntityDataSerializer<T> |
net.minecraft.network.syncher.EntityDataSerializers: public class EntityDataSerializers | public static final EntityDataSerializer<String> STRING = null;
net.minecraft.network.syncher.SynchedEntityData: public class SynchedEntityData | public static <T> EntityDataAccessor<T> defineId(Class<? extends net.minecraft.world.entity.Entity> c, EntityDataSerializer<T> s) { return null; } public <T> T get(EntityDataAccessor<T> a) { return null; } public <T> void set(EntityDataAccessor<T> a, T v) {} public <T> void define(EntityDataAccessor<T> a, T v) {}
net.minecraft.client.renderer.entity.EntityRendererProvider: public interface EntityRendererProvider<T extends net.minecraft.world.entity.Entity> | EntityRenderer<T> create(Context c); class Context { public net.minecraft.client.model.geom.ModelPart bakeLayer(net.minecraft.client.model.geom.ModelLayerLocation l) { return null; } }
net.minecraft.client.renderer.entity.EntityRenderer: public abstract class EntityRenderer<T extends net.minecraft.world.entity.Entity> | public abstract net.minecraft.resources.ResourceLocation getTextureLocation(T e);
net.minecraft.client.renderer.entity.MobRenderer: public abstract class MobRenderer<T extends net.minecraft.world.entity.Mob, M extends net.minecraft.client.model.EntityModel<T>> extends EntityRenderer<T> | public MobRenderer(EntityRendererProvider.Context c, M m, float s) {}
net.minecraft.client.model.EntityModel: public abstract class EntityModel<T extends net.minecraft.world.entity.Entity> | public abstract void setupAnim(T e, float a, float b, float c, float d, float f);
net.minecraft.client.model.HierarchicalModel: public abstract class HierarchicalModel<T extends net.minecraft.world.entity.Entity> extends EntityModel<T> | public abstract net.minecraft.client.model.geom.ModelPart root();
net.minecraft.client.model.HumanoidModel: public class HumanoidModel<T extends net.minecraft.world.entity.LivingEntity> extends EntityModel<T> | public final net.minecraft.client.model.geom.ModelPart head = null, body = null, rightArm = null; public HumanoidModel(net.minecraft.client.model.geom.ModelPart p) {} public void setupAnim(T e, float a, float b, float c, float d, float f) {}
net.minecraft.client.model.DrownedModel: public class DrownedModel<T extends net.minecraft.world.entity.monster.Zombie> extends HumanoidModel<T> | public DrownedModel(net.minecraft.client.model.geom.ModelPart p) { super(p); } public static net.minecraft.client.model.geom.builders.LayerDefinition createBodyLayer(net.minecraft.client.model.geom.builders.CubeDeformation d) { return null; }
net.minecraft.client.model.geom.ModelPart: public class ModelPart | public float x, y, z, xRot, yRot, zRot; public ModelPart getChild(String s) { return null; }
net.minecraft.client.model.geom.PartPose: public class PartPose | public static PartPose offset(float x, float y, float z) { return null; }
net.minecraft.client.model.geom.ModelLayerLocation: public class ModelLayerLocation | public ModelLayerLocation(net.minecraft.resources.ResourceLocation l, String s) {}
net.minecraft.client.model.geom.builders.CubeDeformation: public class CubeDeformation | public static final CubeDeformation NONE = null;
net.minecraft.client.model.geom.builders.CubeListBuilder: public class CubeListBuilder | public static CubeListBuilder create() { return null; } public CubeListBuilder texOffs(int u, int v) { return this; } public CubeListBuilder addBox(float x, float y, float z, float w, float h, float d) { return this; }
net.minecraft.client.model.geom.builders.PartDefinition: public class PartDefinition | public PartDefinition addOrReplaceChild(String s, CubeListBuilder b, net.minecraft.client.model.geom.PartPose p) { return null; }
net.minecraft.client.model.geom.builders.MeshDefinition: public class MeshDefinition | public PartDefinition getRoot() { return null; }
net.minecraft.client.model.geom.builders.LayerDefinition: public class LayerDefinition | public static LayerDefinition create(MeshDefinition m, int w, int h) { return null; }
net.minecraftforge.eventbus.api.IEventBus: public interface IEventBus | <T> void addListener(java.util.function.Consumer<T> c);
net.minecraftforge.fml.common.Mod: public @interface Mod | String value();
net.minecraftforge.fml.javafmlmod.FMLJavaModLoadingContext: public class FMLJavaModLoadingContext | public static FMLJavaModLoadingContext get() { return null; } public net.minecraftforge.eventbus.api.IEventBus getModEventBus() { return null; }
net.minecraftforge.registries.RegistryObject: public class RegistryObject<T> implements java.util.function.Supplier<T> | public T get() { return null; }
net.minecraftforge.registries.DeferredRegister: public class DeferredRegister<T> | public static <T> DeferredRegister<T> create(net.minecraft.resources.ResourceKey<? extends net.minecraft.core.Registry<T>> k, String s) { return null; } public <I extends T> RegistryObject<I> register(String s, java.util.function.Supplier<? extends I> f) { return null; } public void register(net.minecraftforge.eventbus.api.IEventBus b) {}
net.minecraftforge.client.event.EntityRenderersEvent: public class EntityRenderersEvent | public static class RegisterRenderers { public <T extends net.minecraft.world.entity.Entity> void registerEntityRenderer(net.minecraft.world.entity.EntityType<? extends T> t, net.minecraft.client.renderer.entity.EntityRendererProvider<T> p) {} } public static class RegisterLayerDefinitions { public void registerLayerDefinition(net.minecraft.client.model.geom.ModelLayerLocation l, java.util.function.Supplier<net.minecraft.client.model.geom.builders.LayerDefinition> s) {} }
com.ilexiconn.llibrary.server.animation.Animation: public class Animation | public static Animation create(int i) { return null; }
com.ilexiconn.llibrary.client.model.tools.BasicModelBase: public abstract class BasicModelBase<T extends net.minecraft.world.entity.Entity> extends net.minecraft.client.model.EntityModel<T> | public int textureWidth, textureHeight;
com.ilexiconn.llibrary.client.model.tools.AdvancedModelBase: public abstract class AdvancedModelBase<T extends net.minecraft.world.entity.Entity> extends BasicModelBase<T> | public void updateDefaultPose() {} public void resetToDefaultPose() {}
com.ilexiconn.llibrary.client.model.tools.AdvancedModelRenderer: public class AdvancedModelRenderer | public float rotateAngleX, rotateAngleY; public AdvancedModelRenderer(BasicModelBase<?> m, int u, int v) {} public void setRotationPoint(float x, float y, float z) {} public AdvancedModelRenderer addBox(float x, float y, float z, float w, float h, float d) { return this; } public void addChild(AdvancedModelRenderer r) {}
com.ilexiconn.llibrary.client.model.tools.ModelAnimator: public class ModelAnimator | public static ModelAnimator create() { return null; } public boolean setAnimation(com.ilexiconn.llibrary.server.animation.Animation a) { return true; } public void startKeyframe(int i) {} public void endKeyframe() {} public void resetKeyframe(int i) {} public void rotate(AdvancedModelRenderer r, float x, float y, float z) {}
`.trim().split('\n');

const IMPORTS = `import net.minecraft.client.model.*; import net.minecraft.client.model.geom.*; import net.minecraft.client.model.geom.builders.*; import net.minecraft.client.renderer.entity.*; import net.minecraft.core.registries.Registries;
import net.minecraft.network.syncher.*; import net.minecraft.resources.ResourceLocation; import net.minecraft.world.entity.*; import net.minecraft.world.entity.monster.Zombie; import net.minecraft.world.level.Level; import java.util.function.Supplier;
import net.minecraft.world.entity.ai.goal.*; import net.minecraft.world.entity.ai.attributes.*;
import com.ilexiconn.llibrary.client.model.tools.*; import com.ilexiconn.llibrary.server.animation.Animation; import net.minecraftforge.registries.*; import net.minecraftforge.client.event.EntityRenderersEvent;
`;
const SOURCES = {
    WildMod: `@net.minecraftforge.fml.common.Mod("wildmod") public class WildMod {
    public static final DeferredRegister<EntityType<?>> TYPES = DeferredRegister.create(Registries.ENTITY_TYPE, "wildmod");
    public static final RegistryObject<EntityType<Whale>> WHALE = TYPES.register("whale", () -> EntityType.Builder.<Whale>of(Whale::new, MobCategory.CREATURE).sized(3f, 2f).build("whale"));
    public static final RegistryObject<EntityType<Whale>> WHALE_SHARK = TYPES.register("whale_shark", () -> EntityType.Builder.<Whale>of(Whale::new, MobCategory.CREATURE).sized(3f, 2f).build("whale_shark"));
    public static final RegistryObject<EntityType<Snake>> SNAKE = TYPES.register("snake", () -> EntityType.Builder.<Snake>of(Snake::new, MobCategory.CREATURE).sized(1f, 0.5f).build("snake"));
    public static final RegistryObject<EntityType<Knight>> KNIGHT = TYPES.register("knight", () -> EntityType.Builder.<Knight>of(Knight::new, MobCategory.MONSTER).sized(1f, 2f).build("knight"));
    public static final RegistryObject<EntityType<Drowner>> DROWNER = TYPES.register("drowner", () -> EntityType.Builder.<Drowner>of(Drowner::new, MobCategory.MONSTER).sized(0.6f, 1.9f).build("drowner"));
    public static final RegistryObject<EntityType<Mole>> MOLE = TYPES.register("mole", () -> EntityType.Builder.<Mole>of(Mole::new, MobCategory.CREATURE).sized(1f, 1f).build("mole"));
    public static final RegistryObject<EntityType<Limpet>> LIMPET = TYPES.register("limpet", () -> EntityType.Builder.<Limpet>of(Limpet::new, MobCategory.CREATURE).sized(0.4f, 0.2f).build("limpet"));
    public static final RegistryObject<EntityType<CactusBeast>> CACTUS_BEAST = TYPES.register("cactus_beast", () -> EntityType.Builder.<CactusBeast>of(CactusBeast::new, MobCategory.MONSTER).sized(1f, 2f).build("cactus_beast"));
    public static final RegistryObject<EntityType<Knight>> EGG = TYPES.register("egg", () -> EntityType.Builder.<Knight>of(Knight::new, MobCategory.CREATURE).sized(0.4f, 0.4f).build("egg"));
    public WildMod() { Settings.load(); TYPES.register(net.minecraftforge.fml.javafmlmod.FMLJavaModLoadingContext.get().getModEventBus()); }
}`,
    Settings: `public class Settings {
    static final String DEFAULTS = "{ \\"version\\": 2, \\"mobs\\": { \\"mole\\": { \\"health\\": 13, \\"speed\\": 0.21, \\"angry\\": false }, \\"limpet\\": { \\"health\\": 4 } } }"; static com.google.gson.JsonObject mobs;
    static void load() { try { mobs = new com.google.gson.Gson().fromJson(new java.io.FileReader("config/wild.json"), com.google.gson.JsonObject.class).getAsJsonObject("mobs"); } catch (java.io.IOException e) { mobs = null; } }
    static double number(String mob, String key, double other) { com.google.gson.JsonElement v = mobs.getAsJsonObject(mob).get(key); return v == null ? other : v.getAsDouble(); }
    static boolean flag(String mob, String key) { com.google.gson.JsonElement v = mobs.getAsJsonObject(mob).get(key); return v != null && v.getAsBoolean(); }
}`,
    Mole: `public class Mole extends PathfinderMob { public Mole(EntityType<? extends Mole> t, Level l) { super(t, l); }
    protected void registerGoals() { goalSelector.addGoal(5, new RandomStrollGoal(this, 1.0)); if (Settings.flag("mole", "angry")) goalSelector.addGoal(2, new MeleeAttackGoal(this, 1.2, true)); }
    static AttributeSupplier.Builder stats() { return Mob.createMobAttributes().add(Attributes.MAX_HEALTH, Settings.number("mole", "health", 5)).add(Attributes.MOVEMENT_SPEED, Settings.number("mole", "speed", 0.5)).add(Attributes.FLYING_SPEED, 0.6); }
}`,
    AquaticStationaryMob: `public class AquaticStationaryMob extends PathfinderMob { public AquaticStationaryMob(EntityType<? extends AquaticStationaryMob> t, Level l) { super(t, l); } }`,
    Limpet: `public class Limpet extends AquaticStationaryMob { public Limpet(EntityType<? extends Limpet> t, Level l) { super(t, l); }
    static AttributeSupplier.Builder stats() { return Mob.createMobAttributes().add(Attributes.MAX_HEALTH, Settings.number("limpet", "health", 9)).add(Attributes.FLYING_SPEED, 0.6); } }`,
    CactusBeast: `public class CactusBeast extends PathfinderMob { public CactusBeast(EntityType<? extends CactusBeast> t, Level l) { super(t, l); }
    protected void registerGoals() { goalSelector.addGoal(2, new MeleeAttackGoal(this, 0.5, true)); goalSelector.addGoal(5, new RandomStrollGoal(this, 0.4)); }
    static AttributeSupplier.Builder stats() { return Mob.createMobAttributes().add(Attributes.MAX_HEALTH, 30); } }`,
    // nobody calls this from the mod's main class: found by what it registers
    WildClient: `public class WildClient { public static void setUp() {
    Looks.layer(BoxModel.LAYER, BoxModel::create); Looks.layer(DrownerRenderer.LAYER, () -> DrownedModel.createBodyLayer(CubeDeformation.NONE));
    Looks.bus().addListener((net.minecraftforge.event.entity.EntityAttributeCreationEvent e) -> { e.put(WildMod.MOLE.get(), Mole.stats().build()); e.put(WildMod.LIMPET.get(), Limpet.stats().build()); e.put(WildMod.CACTUS_BEAST.get(), CactusBeast.stats().build()); });
    Looks.renderer(WildMod.WHALE, WhaleRenderer::new); Looks.renderer(WildMod.WHALE_SHARK, WhaleRenderer::new); Looks.renderer(WildMod.SNAKE, SnakeRenderer::new); Looks.renderer(WildMod.KNIGHT, KnightRenderer::new); Looks.renderer(WildMod.DROWNER, DrownerRenderer::new);
} }`,
    Looks: `public class Looks {
    static net.minecraftforge.eventbus.api.IEventBus bus() { return net.minecraftforge.fml.javafmlmod.FMLJavaModLoadingContext.get().getModEventBus(); }
    public static <T extends Entity> void renderer(Supplier<EntityType<T>> t, EntityRendererProvider<T> p) { bus().addListener((EntityRenderersEvent.RegisterRenderers e) -> e.registerEntityRenderer(t.get(), p)); }
    public static void layer(ModelLayerLocation l, Supplier<LayerDefinition> s) { bus().addListener((EntityRenderersEvent.RegisterLayerDefinitions e) -> e.registerLayerDefinition(l, s)); }
}`,
    Whale: `public class Whale extends PathfinderMob { public Whale(EntityType<? extends Whale> t, Level l) { super(t, l); } }`,
    Drowner: `public class Drowner extends Zombie { public Drowner(EntityType<? extends Drowner> t, Level l) { super(t, l); } }`,
    Snake: `public class Snake extends PathfinderMob {
    static final EntityDataAccessor<String> TEXTURE = SynchedEntityData.defineId(Snake.class, EntityDataSerializers.STRING);
    public Snake(EntityType<? extends Snake> t, Level l) { super(t, l); }
    protected void defineSynchedData() { entityData.define(TEXTURE, "nothing"); }
    public void setTexture(String s) { entityData.set(TEXTURE, s); } public String getTexture() { return entityData.get(TEXTURE); }
}`,
    SnakeSkins: `public class SnakeSkins { public static void pick(Entity e, double d) { if (e instanceof Snake s) { if (d < 0.5) s.setTexture("copper"); else s.setTexture("emerald"); } } }`,
    Knight: `public class Knight extends PathfinderMob {
    public static final Animation NO_ANIMATION = Animation.create(0), ATTACK = Animation.create(20); private Animation animation = NO_ANIMATION;
    public Knight(EntityType<? extends Knight> t, Level l) { super(t, l); } public Animation getAnimation() { return animation; } public void setAnimation(Animation a) { animation = a; }
}`,
    BoxModel: `public class BoxModel<T extends Entity> extends HierarchicalModel<T> {
    public static final ModelLayerLocation LAYER = new ModelLayerLocation(new ResourceLocation("wildmod", "box"), "main"); private final ModelPart root;
    public BoxModel(ModelPart r) { root = r; } public ModelPart root() { return root; }
    public static LayerDefinition create() { MeshDefinition m = new MeshDefinition(); m.getRoot().addOrReplaceChild("body", CubeListBuilder.create().texOffs(0, 0).addBox(-4, -8, -8, 8, 8, 16), PartPose.offset(0, 24, 0)); return LayerDefinition.create(m, 64, 64); }
    public void setupAnim(T e, float a, float b, float c, float d, float f) {}
}`,
    WhaleRenderer: `public class WhaleRenderer extends MobRenderer<Whale, BoxModel<Whale>> { public WhaleRenderer(EntityRendererProvider.Context c) { super(c, new BoxModel<>(c.bakeLayer(BoxModel.LAYER)), 1f); } public native ResourceLocation getTextureLocation(Whale w); }`,
    SnakeRenderer: `public class SnakeRenderer extends MobRenderer<Snake, BoxModel<Snake>> { public SnakeRenderer(EntityRendererProvider.Context c) { super(c, new BoxModel<>(c.bakeLayer(BoxModel.LAYER)), 1f); } public ResourceLocation getTextureLocation(Snake s) { return new ResourceLocation("wildmod", "textures/entities/" + s.getTexture() + ".png"); } }`,
    DrownerRenderer: `public class DrownerRenderer extends MobRenderer<Drowner, DrownerRenderer.Model> {
    public static final ModelLayerLocation LAYER = new ModelLayerLocation(new ResourceLocation("wildmod", "drowner"), "main");
    public static class Model extends DrownedModel<Drowner> { public Model(ModelPart p) { super(p); body.y = 14; rightArm.y = -12; } }
    public DrownerRenderer(EntityRendererProvider.Context c) { super(c, new Model(c.bakeLayer(LAYER)), 0.5f); }
    public ResourceLocation getTextureLocation(Drowner d) { return new ResourceLocation("wildmod", "textures/entity/drowner.png"); }
}`,
    KnightRenderer: `public class KnightRenderer extends MobRenderer<Knight, KnightModel> { public KnightRenderer(EntityRendererProvider.Context c) { super(c, new KnightModel(), 0.5f); } public ResourceLocation getTextureLocation(Knight k) { return new ResourceLocation("wildmod", "textures/entity/knight.png"); } }`,
    KnightModel: `public class KnightModel extends AdvancedModelBase<Knight> {
    public AdvancedModelRenderer body, arm; private final ModelAnimator animator = ModelAnimator.create();
    public KnightModel() { textureWidth = 128; textureHeight = 128;
        body = new AdvancedModelRenderer(this, 0, 0); body.setRotationPoint(0, 12, 0); body.addBox(-4, -12, -2, 8, 24, 4);
        arm = new AdvancedModelRenderer(this, 64, 64); arm.setRotationPoint(6, -10, 0); arm.addBox(-1, 0, -1, 2, 12, 2); body.addChild(arm); updateDefaultPose(); }
    public void setupAnim(Knight k, float a, float b, float c, float d, float f) { resetToDefaultPose();
        if (k.getAnimation() == Knight.ATTACK) { animator.setAnimation(Knight.ATTACK); animator.startKeyframe(5); animator.rotate(arm, -1.5f, 0, 0); animator.endKeyframe(); animator.resetKeyframe(5); } }
}`
};
const FILES = {
    'META-INF/mods.toml': 'modLoader="javafml"\nloaderVersion="[47,)"\nlicense="MIT"\n[[mods]]\nmodId="wildmod"\nversion="1.0.0"\ndisplayName="Wild Mod"\n',
    'data/wildmod/wildmod/whale_variant/blue.json': { biomes: '#minecraft:is_ocean', texture: 'wildmod:entity/whale/whale_blue', baby_texture: 'wildmod:entity/whale/whale_baby' },
    'data/wildmod/wildmod/whale_variant/grey.json': { texture: 'wildmod:entity/whale/whale_grey', baby_texture: 'wildmod:entity/whale/whale_baby' }
};
const PICTURES = { 'entity/whale/whale_blue': 64, 'entity/whale/whale_grey': 64, 'entity/whale/whale_baby': 64, 'entity/whale_shark': 64, 'entities/copper': 64, 'entities/emerald': 64, 'entities/other': 64, 'entity/drowner': 64, 'entity/knight': 128 };

function main() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wild-mod-'));
    const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
    const list = [];
    for (const line of STUBS) {
        const at = line.indexOf(': '), name = line.slice(0, at), rest = line.slice(at + 2), bar = rest.indexOf('|');
        list.push(write(path.join(dir, 'stubs', ...name.split('.')) + '.java', 'package ' + name.split('.').slice(0, -1).join('.') + ';\n' + rest.slice(0, bar) + '{ ' + rest.slice(bar + 1) + ' }\n'));
    }
    for (const [name, text] of Object.entries(SOURCES)) list.push(write(path.join(dir, 'src', name + '.java'), 'package com.example.wild;\n' + IMPORTS + text));
    const javac = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'javac') : 'javac';
    const args = write(path.join(dir, 'files.txt'), list.map(f => '"' + f.replace(/\\/g, '/') + '"').join('\n'));
    execFileSync(javac, ['-nowarn', '-Xlint:none', '-proc:none', '--release', '17', '-d', path.join(dir, 'out'), '@' + args], { stdio: 'inherit' });
    const zip = new JSZip(), date = new Date('2025-01-01T00:00:00Z'), classes = path.join(dir, 'out', 'com', 'example', 'wild');
    for (const f of fs.readdirSync(classes)) zip.file('com/example/wild/' + f, fs.readFileSync(path.join(classes, f)), { date });
    for (const [f, v] of Object.entries(FILES)) zip.file(f, typeof v === 'string' ? v : JSON.stringify(v), { date });
    Object.entries(PICTURES).forEach(([f, n], i) => zip.file('assets/wildmod/textures/' + f + '.png', Buffer.from(ModParser.encodePng(n, n, (x, y) => [40 + i * 20, 90 + (x + y) % 60, 200 - i * 15, 255])), { date }));
    const out = path.join(__dirname, 'wild-mod.jar');
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }).then(b => { fs.writeFileSync(out, b); fs.rmSync(dir, { recursive: true, force: true }); console.log('wrote ' + out + ' (' + b.length + ' bytes)'); });
}
Promise.resolve().then(main).catch(e => { console.error(e.message); process.exit(1); });
