/**
 * Builds tests/fixtures/looks-mod.jar: a tiny NeoForge 1.21-style mod with the things that only show when a model is drawn:
 *   keeper       the game's own PlayerModel with a 64x64 skin
 *   lemur        a model for standing and one that sits already
 *   jelly        drawn see-through (RenderType::entityTranslucent): a solid core in a glassy bell
 *   raft         a hull, and an invisible part that keeps the water out (RenderType.waterMask)
 *   fruit_bowl   a block whose water only shows for some states, none of them the default one
 *   brick_wall   a wall
 *   lamp         a plain shape, and one of several boxes that needs a newer block format
 *
 * Works like build-modern-mod.js: the Minecraft classes are empty stand-ins and not in the jar. Needs a JDK (javac on the PATH, or
 * JAVA_HOME). The jar is committed, so the tests themselves need no Java.
 *
 *   node tests/fixtures/build-looks-mod.js
 */
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const JSZip = require('../../lib/jszip.min.js'), { ModParser } = require('../env.js');

// ---------------------------------------------------------------- stand-ins: "package.Name: declaration | members"
const E = 'net.minecraft.world.entity.', M = 'net.minecraft.client.model.', B = 'net.minecraft.world.level.block.', RT = 'net.minecraft.client.renderer.RenderType', RL = 'net.minecraft.resources.ResourceLocation', PART = M + 'geom.ModelPart';
const STUBS = `
${RL}: public final class ResourceLocation | public static ResourceLocation fromNamespaceAndPath(String a, String b) { return null; }
net.minecraft.resources.ResourceKey: public class ResourceKey<T> |
net.minecraft.core.Registry: public interface Registry<T> |
net.minecraft.core.Holder: public interface Holder<T> |
net.minecraft.core.registries.Registries: public class Registries | public static final net.minecraft.resources.ResourceKey<net.minecraft.core.Registry<${E}EntityType<?>>> ENTITY_TYPE = null;
net.minecraft.world.level.Level: public class Level |
${E}MobCategory: public enum MobCategory | CREATURE, MISC;
${E}EntityType: public class EntityType<T extends Entity> | public interface EntityFactory<T extends Entity> { T create(EntityType<T> t, net.minecraft.world.level.Level l); } public static class Builder<T extends Entity> { public static <T extends Entity> Builder<T> of(EntityFactory<T> f, MobCategory c) { return null; } public Builder<T> sized(float w, float h) { return this; } public EntityType<T> build(String s) { return null; } }
${E}Entity: public abstract class Entity | public Entity(EntityType<?> t, net.minecraft.world.level.Level l) {}
${E}LivingEntity: public abstract class LivingEntity extends Entity | public LivingEntity(EntityType<? extends LivingEntity> t, net.minecraft.world.level.Level l) { super(t, l); }
${E}Mob: public abstract class Mob extends LivingEntity | public Mob(EntityType<? extends Mob> t, net.minecraft.world.level.Level l) { super(t, l); } public static ${E}ai.attributes.AttributeSupplier.Builder createMobAttributes() { return null; }
${E}PathfinderMob: public abstract class PathfinderMob extends Mob | public PathfinderMob(EntityType<? extends PathfinderMob> t, net.minecraft.world.level.Level l) { super(t, l); }
${E}AgeableMob: public abstract class AgeableMob extends PathfinderMob | public AgeableMob(EntityType<? extends AgeableMob> t, net.minecraft.world.level.Level l) { super(t, l); }
${E}animal.Animal: public abstract class Animal extends ${E}AgeableMob | public Animal(${E}EntityType<? extends Animal> t, net.minecraft.world.level.Level l) { super(t, l); }
${E}TamableAnimal: public abstract class TamableAnimal extends ${E}animal.Animal | public TamableAnimal(EntityType<? extends TamableAnimal> t, net.minecraft.world.level.Level l) { super(t, l); } public boolean isInSittingPose() { return false; }
${E}ai.attributes.AttributeSupplier: public class AttributeSupplier | public static class Builder { public Builder add(net.minecraft.core.Holder<Attribute> a, double d) { return this; } public AttributeSupplier build() { return null; } }
${E}ai.attributes.Attribute: public class Attribute |
${E}ai.attributes.Attributes: public class Attributes | public static final net.minecraft.core.Holder<Attribute> MAX_HEALTH = null, MOVEMENT_SPEED = null;
${B}state.properties.Property: public abstract class Property<T extends Comparable<T>> |
${B}state.properties.IntegerProperty: public class IntegerProperty extends Property<Integer> | public static IntegerProperty create(String n, int a, int b) { return null; }
${B}state.properties.BooleanProperty: public class BooleanProperty extends Property<Boolean> | public static BooleanProperty create(String n) { return null; }
${B}state.StateDefinition: public class StateDefinition<O, S> | public S any() { return null; } public static class Builder<O, S> { public Builder<O, S> add(${B}state.properties.Property<?>... p) { return this; } }
${B}state.BlockState: public class BlockState | public <T extends Comparable<T>, V extends T> BlockState setValue(${B}state.properties.Property<T> p, V v) { return this; }
${B}state.BlockBehaviour: public abstract class BlockBehaviour | public BlockBehaviour(Properties p) {} public static class Properties { public static Properties of() { return null; } public Properties strength(float a, float b) { return this; } public Properties noOcclusion() { return this; } }
${B}Block: public class Block extends ${B}state.BlockBehaviour | protected final ${B}state.StateDefinition<Block, ${B}state.BlockState> stateDefinition = null; public Block(${B}state.BlockBehaviour.Properties p) { super(p); } protected void createBlockStateDefinition(${B}state.StateDefinition.Builder<Block, ${B}state.BlockState> b) {} protected final void registerDefaultState(${B}state.BlockState s) {}
${B}WallBlock: public class WallBlock extends Block | public WallBlock(${B}state.BlockBehaviour.Properties p) { super(p); }
com.mojang.blaze3d.vertex.PoseStack: public class PoseStack | public void scale(float a, float b, float c) {} public void translate(float a, float b, float c) {} public void pushPose() {} public void popPose() {}
com.mojang.blaze3d.vertex.VertexConsumer: public interface VertexConsumer |
${RT}: public abstract class RenderType | public static RenderType entityTranslucent(${RL} r) { return null; } public static RenderType waterMask() { return null; }
net.minecraft.client.renderer.MultiBufferSource: public interface MultiBufferSource | com.mojang.blaze3d.vertex.VertexConsumer getBuffer(RenderType t);
net.minecraft.client.renderer.entity.EntityRenderer: public abstract class EntityRenderer<T extends ${E}Entity> | protected EntityRenderer(EntityRendererProvider.Context c) {} public abstract ${RL} getTextureLocation(T e); public void render(T e, float a, float b, com.mojang.blaze3d.vertex.PoseStack p, net.minecraft.client.renderer.MultiBufferSource m, int l) {}
net.minecraft.client.renderer.entity.EntityRendererProvider: public interface EntityRendererProvider<T extends ${E}Entity> | EntityRenderer<T> create(Context c); public static class Context { public ${PART} bakeLayer(${M}geom.ModelLayerLocation l) { return null; } }
net.minecraft.client.renderer.entity.MobRenderer: public abstract class MobRenderer<T extends ${E}Mob, M extends ${M}EntityModel<T>> extends EntityRenderer<T> | protected M model; public MobRenderer(EntityRendererProvider.Context c, M m, float f) { super(c); }
${M}Model: public abstract class Model | public Model(java.util.function.Function<${RL}, ${RT}> f) {} public final ${RT} renderType(${RL} r) { return null; } public void renderToBuffer(com.mojang.blaze3d.vertex.PoseStack p, com.mojang.blaze3d.vertex.VertexConsumer v, int a, int b, int c) {}
${M}EntityModel: public abstract class EntityModel<T extends ${E}Entity> extends Model | protected EntityModel() { super(null); } protected EntityModel(java.util.function.Function<${RL}, ${RT}> f) { super(f); } public abstract void setupAnim(T e, float a, float b, float c, float d, float f);
${M}HierarchicalModel: public abstract class HierarchicalModel<T extends ${E}Entity> extends EntityModel<T> | public HierarchicalModel() {} public HierarchicalModel(java.util.function.Function<${RL}, ${RT}> f) { super(f); } public abstract ${PART} root();
${M}HumanoidModel: public class HumanoidModel<T extends ${E}LivingEntity> extends EntityModel<T> | public HumanoidModel(${PART} p) {} public void setupAnim(T e, float a, float b, float c, float d, float f) {}
${M}PlayerModel: public class PlayerModel<T extends ${E}LivingEntity> extends HumanoidModel<T> | public PlayerModel(${PART} p, boolean slim) { super(p); }
${M}geom.ModelLayerLocation: public final class ModelLayerLocation | public ModelLayerLocation(${RL} r, String s) {}
${M}geom.ModelLayers: public class ModelLayers | public static final ModelLayerLocation PLAYER = new ModelLayerLocation(null, "main");
${PART}: public final class ModelPart | public float x, y, z, xRot, yRot, zRot; public ModelPart getChild(String s) { return null; } public void render(com.mojang.blaze3d.vertex.PoseStack p, com.mojang.blaze3d.vertex.VertexConsumer v, int a, int b) {}
${M}geom.PartPose: public class PartPose | public static final PartPose ZERO = null; public static PartPose offset(float a, float b, float c) { return null; } public static PartPose offsetAndRotation(float a, float b, float c, float d, float e, float f) { return null; }
${M}geom.builders.MeshDefinition: public class MeshDefinition | public PartDefinition getRoot() { return null; }
${M}geom.builders.PartDefinition: public class PartDefinition | public PartDefinition addOrReplaceChild(String s, CubeListBuilder c, ${M}geom.PartPose p) { return null; }
${M}geom.builders.CubeListBuilder: public class CubeListBuilder | public static CubeListBuilder create() { return null; } public CubeListBuilder texOffs(int a, int b) { return this; } public CubeListBuilder addBox(float a, float b, float c, float d, float e, float f) { return this; }
${M}geom.builders.LayerDefinition: public class LayerDefinition | public static LayerDefinition create(MeshDefinition m, int w, int h) { return null; }
net.neoforged.fml.common.Mod: @java.lang.annotation.Retention(java.lang.annotation.RetentionPolicy.RUNTIME) public @interface Mod | String value();
net.neoforged.bus.api.IEventBus: public interface IEventBus | <T> void addListener(java.util.function.Consumer<T> c);
net.neoforged.neoforge.registries.DeferredHolder: public class DeferredHolder<R, T extends R> implements java.util.function.Supplier<T> | public T get() { return null; }
net.neoforged.neoforge.registries.DeferredBlock: public class DeferredBlock<T extends ${B}Block> extends DeferredHolder<${B}Block, T> |
net.neoforged.neoforge.registries.DeferredRegister: public class DeferredRegister<T> | public static <T> DeferredRegister<T> create(net.minecraft.resources.ResourceKey<? extends net.minecraft.core.Registry<T>> k, String s) { return null; } public static Blocks createBlocks(String s) { return null; } public <I extends T> DeferredHolder<T, I> register(String n, java.util.function.Supplier<? extends I> s) { return null; } public void register(net.neoforged.bus.api.IEventBus b) {} public static class Blocks extends DeferredRegister<${B}Block> { public <I extends ${B}Block> DeferredBlock<I> registerBlock(String n, java.util.function.Function<${B}state.BlockBehaviour.Properties, ? extends I> f, ${B}state.BlockBehaviour.Properties p) { return null; } }
net.neoforged.neoforge.event.entity.EntityAttributeCreationEvent: public class EntityAttributeCreationEvent | public void put(${E}EntityType<? extends ${E}LivingEntity> t, ${E}ai.attributes.AttributeSupplier a) {}
net.neoforged.neoforge.client.event.EntityRenderersEvent: public class EntityRenderersEvent | public static class RegisterRenderers { public <T extends ${E}Entity> void registerEntityRenderer(${E}EntityType<? extends T> t, net.minecraft.client.renderer.entity.EntityRendererProvider<T> p) {} } public static class RegisterLayerDefinitions { public void registerLayerDefinition(${M}geom.ModelLayerLocation l, java.util.function.Supplier<${M}geom.builders.LayerDefinition> s) {} }
`.trim().split('\n');

// ---------------------------------------------------------------- the mod itself
const IMPORTS = `
import net.minecraft.client.model.*; import net.minecraft.client.model.geom.*; import net.minecraft.client.model.geom.builders.*; import net.minecraft.client.renderer.*; import net.minecraft.client.renderer.entity.*;
import net.minecraft.core.registries.Registries; import net.minecraft.resources.ResourceLocation; import net.minecraft.world.entity.*; import net.minecraft.world.entity.ai.attributes.*; import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.*; import net.minecraft.world.level.block.state.*; import net.minecraft.world.level.block.state.properties.*; import com.mojang.blaze3d.vertex.*;
import net.neoforged.bus.api.IEventBus; import net.neoforged.fml.common.Mod; import net.neoforged.neoforge.registries.*; import net.neoforged.neoforge.event.entity.EntityAttributeCreationEvent; import net.neoforged.neoforge.client.event.EntityRenderersEvent;
`;
const mob = (name, base) => IMPORTS + `public class ${name} extends ${base} { public ${name}(EntityType<? extends ${name}> t, Level l) { super(t, l); } }`;
/** A model with a body of its own: [part, u, v, x, y, z, w, h, d, pose] */
const model = (name, entity, type, parts, pose = '') => IMPORTS + `
public class ${name} extends HierarchicalModel<${entity}> {
    public static final ModelLayerLocation LAYER = new ModelLayerLocation(LooksMod.id("${name.toLowerCase()}"), "main");
    public final ModelPart root;
    public ${name}(ModelPart root) { super(${type}); this.root = root; }
    public static LayerDefinition create() {
        MeshDefinition mesh = new MeshDefinition(); PartDefinition root = mesh.getRoot();
        ${parts.map(([n, u, v, x, y, z, w, h, d, at]) => `root.addOrReplaceChild("${n}", CubeListBuilder.create().texOffs(${u}, ${v}).addBox(${x}F, ${y}F, ${z}F, ${w}F, ${h}F, ${d}F), ${at});`).join('\n        ')}
        return LayerDefinition.create(mesh, 64, 64);
    }
    public ModelPart root() { return this.root; }
    public void setupAnim(${entity} e, float swing, float amount, float age, float yaw, float pitch) { ${pose} }
}`;
const renderer = (name, entity, m, body = '') => IMPORTS + `
public class ${name} extends MobRenderer<${entity}, ${m}> {
    public ${name}(EntityRendererProvider.Context c) { super(c, new ${m}(c.bakeLayer(${m}.LAYER)), 0.5f); }
    public ResourceLocation getTextureLocation(${entity} e) { return LooksMod.id("textures/entity/${entity.toLowerCase()}.png"); } ${body}
}`;
const LEGS = (y, pose) => [['front_left_leg', 0, 32, -1, 0, -1, 2, 8, 2, pose(2, y, -4)], ['front_right_leg', 0, 32, -1, 0, -1, 2, 8, 2, pose(-2, y, -4)], ['back_left_leg', 8, 32, -1, 0, -1, 2, 8, 2, pose(2, y, 4)], ['back_right_leg', 8, 32, -1, 0, -1, 2, 8, 2, pose(-2, y, 4)]];
const at = (x, y, z) => `PartPose.offset(${x}F, ${y}F, ${z}F)`;
const WALK = 'float s = (float) Math.sin(swing * 0.6662F) * amount; this.root.getChild("front_left_leg").xRot = s; this.root.getChild("back_right_leg").xRot = s; this.root.getChild("front_right_leg").xRot = -s; this.root.getChild("back_left_leg").xRot = -s;';
const SOURCES = {
    LooksMod: IMPORTS + `
@Mod("looksmod") public class LooksMod {
    public static final String ID = "looksmod";
    public static final DeferredRegister<EntityType<?>> ENTITIES = DeferredRegister.create(Registries.ENTITY_TYPE, ID);
    public static final DeferredRegister.Blocks BLOCKS = DeferredRegister.createBlocks(ID);
    public static final DeferredHolder<EntityType<?>, EntityType<Keeper>> KEEPER = ENTITIES.register("keeper", () -> EntityType.Builder.of(Keeper::new, MobCategory.CREATURE).sized(0.6f, 1.8f).build("keeper"));
    public static final DeferredHolder<EntityType<?>, EntityType<Lemur>> LEMUR = ENTITIES.register("lemur", () -> EntityType.Builder.of(Lemur::new, MobCategory.CREATURE).sized(0.6f, 0.9f).build("lemur"));
    public static final DeferredHolder<EntityType<?>, EntityType<Jelly>> JELLY = ENTITIES.register("jelly", () -> EntityType.Builder.of(Jelly::new, MobCategory.CREATURE).sized(0.8f, 0.8f).build("jelly"));
    public static final DeferredHolder<EntityType<?>, EntityType<Raft>> RAFT = ENTITIES.register("raft", () -> EntityType.Builder.of(Raft::new, MobCategory.MISC).sized(1.4f, 0.6f).build("raft"));
    public static final DeferredBlock<FruitBowl> BOWL = BLOCKS.registerBlock("fruit_bowl", FruitBowl::new, BlockBehaviour.Properties.of().strength(1.5f, 6f).noOcclusion());
    public static final DeferredBlock<Lamp> LAMP = BLOCKS.registerBlock("lamp", Lamp::new, BlockBehaviour.Properties.of().strength(1f, 1f).noOcclusion());
    public static final DeferredBlock<WallBlock> WALL = BLOCKS.registerBlock("brick_wall", WallBlock::new, BlockBehaviour.Properties.of().strength(2f, 6f));
    public static ResourceLocation id(String path) { return ResourceLocation.fromNamespaceAndPath(ID, path); }
    public LooksMod(IEventBus bus) { ENTITIES.register(bus); BLOCKS.register(bus); bus.addListener(LooksMod::attributes); bus.addListener(LooksMod::renderers); bus.addListener(LooksMod::layers); }
    private static void attributes(EntityAttributeCreationEvent e) {
        AttributeSupplier.Builder b = Mob.createMobAttributes().add(Attributes.MAX_HEALTH, 12.0).add(Attributes.MOVEMENT_SPEED, 0.25);
        e.put(KEEPER.get(), b.build()); e.put(LEMUR.get(), b.build()); e.put(JELLY.get(), b.build());
    }
    private static void renderers(EntityRenderersEvent.RegisterRenderers e) { e.registerEntityRenderer(KEEPER.get(), KeeperRenderer::new); e.registerEntityRenderer(LEMUR.get(), LemurRenderer::new); e.registerEntityRenderer(JELLY.get(), JellyRenderer::new); e.registerEntityRenderer(RAFT.get(), RaftRenderer::new); }
    private static void layers(EntityRenderersEvent.RegisterLayerDefinitions e) { e.registerLayerDefinition(LemurModel.LAYER, LemurModel::create); e.registerLayerDefinition(SittingLemurModel.LAYER, SittingLemurModel::create); e.registerLayerDefinition(JellyModel.LAYER, JellyModel::create); e.registerLayerDefinition(RaftModel.LAYER, RaftModel::create); }
}`,
    Keeper: mob('Keeper', 'PathfinderMob'), Lemur: mob('Lemur', 'TamableAnimal'), Jelly: mob('Jelly', 'PathfinderMob'), Raft: mob('Raft', 'Entity'),
    KeeperRenderer: IMPORTS + `
public class KeeperRenderer extends MobRenderer<Keeper, PlayerModel<Keeper>> {
    public KeeperRenderer(EntityRendererProvider.Context c) { super(c, new PlayerModel<>(c.bakeLayer(ModelLayers.PLAYER), false), 0.5f); }
    public ResourceLocation getTextureLocation(Keeper e) { return LooksMod.id("textures/entity/keeper.png"); }
}`,
    LemurModel: model('LemurModel', 'Lemur', '', [['body', 0, 16, -3, -3, -6, 6, 6, 12, at(0, 14, 0)], ['head', 0, 0, -3, -3, -5, 6, 6, 5, at(0, 11, -6)], ...LEGS(16, at)], WALK),
    SittingLemurModel: model('SittingLemurModel', 'Lemur', '', [['body', 0, 16, -3, -3, -6, 6, 6, 12, 'PartPose.offsetAndRotation(0F, 17F, 0F, -0.9F, 0F, 0F)'], ['head', 0, 0, -3, -3, -5, 6, 6, 5, at(0, 9, -3)], ...LEGS(20, (x, y, z) => `PartPose.offsetAndRotation(${x}F, ${y}F, ${z}F, -1.4F, 0F, 0F)`)],
        'this.root.getChild("body").yRot = (float) Math.sin(age * 0.1F) * 0.05F;'),
    LemurRenderer: renderer('LemurRenderer', 'Lemur', 'HierarchicalModel<Lemur>', `
    private final LemurModel standing; private final SittingLemurModel sitting;
    public void render(Lemur e, float a, float b, PoseStack p, MultiBufferSource m, int l) { this.model = e.isInSittingPose() ? this.sitting : this.standing; super.render(e, a, b, p, m, l); }`)
        .replace(/super\(c.*?0\.5f\);/, 'super(c, new LemurModel(c.bakeLayer(LemurModel.LAYER)), 0.5f); this.standing = (LemurModel) this.model; this.sitting = new SittingLemurModel(c.bakeLayer(SittingLemurModel.LAYER));'),
    JellyModel: model('JellyModel', 'Jelly', 'RenderType::entityTranslucent', [['core', 0, 40, -2, -2, -2, 4, 4, 4, at(0, 14, 0)], ['bell', 0, 0, -5, -5, -5, 10, 10, 10, at(0, 14, 0)]]),
    JellyRenderer: renderer('JellyRenderer', 'Jelly', 'JellyModel'),
    RaftModel: model('RaftModel', 'Raft', '', [['hull', 0, 0, -8, 0, -12, 16, 4, 24, at(0, 18, 0)], ['water', 0, 40, -7, -4, -11, 14, 1, 22, at(0, 18, 0)]]),
    RaftRenderer: IMPORTS + `
public class RaftRenderer extends EntityRenderer<Raft> {
    private final RaftModel model;
    public RaftRenderer(EntityRendererProvider.Context c) { super(c); this.model = new RaftModel(c.bakeLayer(RaftModel.LAYER)); }
    public ResourceLocation getTextureLocation(Raft e) { return LooksMod.id("textures/entity/raft.png"); }
    public void render(Raft e, float a, float b, PoseStack p, MultiBufferSource m, int l) {
        p.pushPose(); p.translate(0F, 1.5F, 0F); p.scale(-1F, -1F, 1F);
        this.model.root.getChild("hull").render(p, m.getBuffer(this.model.renderType(this.getTextureLocation(e))), l, 0);
        this.model.root.getChild("water").render(p, m.getBuffer(RenderType.waterMask()), l, 0);
        p.popPose();
    }
}`,
    FruitBowl: IMPORTS + `
public class FruitBowl extends Block {
    public static final IntegerProperty FILL = IntegerProperty.create("fill", 0, 2);
    public FruitBowl(BlockBehaviour.Properties p) { super(p); this.registerDefaultState(this.stateDefinition.any().setValue(FILL, 0)); }
    protected void createBlockStateDefinition(StateDefinition.Builder<Block, BlockState> b) { b.add(FILL); }
}`,
    Lamp: IMPORTS + `
public class Lamp extends Block {
    public static final BooleanProperty HANGING = BooleanProperty.create("hanging");
    public Lamp(BlockBehaviour.Properties p) { super(p); this.registerDefaultState(this.stateDefinition.any().setValue(HANGING, false)); }
    protected void createBlockStateDefinition(StateDefinition.Builder<Block, BlockState> b) { b.add(HANGING); }
}`
};

const box = (from, to, texture) => ({ from, to, faces: Object.fromEntries(['north', 'south', 'east', 'west', 'up', 'down'].map(f => [f, { texture }])) });
const blockModel = (texture, ...boxes) => ({ textures: { all: 'looksmod:block/' + texture, particle: '#all' }, elements: boxes.map(b => box(b[0], b[1], '#all')) });
const side = (dir, y) => ['low', 'tall'].map(k => ({ when: { [dir]: k }, apply: Object.assign({ model: 'looksmod:block/brick_wall_side' + (k === 'tall' ? '_tall' : ''), uvlock: true }, y ? { y } : {}) }));
const FILES = {
    'META-INF/neoforge.mods.toml': 'modLoader="javafml"\nloaderVersion="[4,)"\nlicense="MIT"\n[[mods]]\nmodId="looksmod"\nversion="1.0.0"\ndisplayName="Looks Mod"\nauthors="Tests"\ndescription="A small mod for the tests"\n',
    'assets/looksmod/lang/en_us.json': { 'entity.looksmod.keeper': 'Keeper', 'entity.looksmod.lemur': 'Lemur', 'entity.looksmod.jelly': 'Jelly', 'entity.looksmod.raft': 'Raft', 'block.looksmod.fruit_bowl': 'Fruit Bowl', 'block.looksmod.brick_wall': 'Brick Wall', 'block.looksmod.lamp': 'Lamp' },
    'assets/looksmod/blockstates/fruit_bowl.json': { multipart: [{ apply: { model: 'looksmod:block/fruit_bowl' } }, { when: { fill: '1' }, apply: { model: 'looksmod:block/fruit_bowl_half' } }, { when: { fill: '2' }, apply: { model: 'looksmod:block/fruit_bowl_full' } }] },
    'assets/looksmod/models/block/fruit_bowl.json': blockModel('bowl', [[2, 0, 2], [14, 2, 14]]),
    'assets/looksmod/models/block/fruit_bowl_half.json': blockModel('water', [[3, 2, 3], [13, 4, 13]]),
    'assets/looksmod/models/block/fruit_bowl_full.json': blockModel('water', [[3, 2, 3], [13, 7, 13]]),
    'assets/looksmod/blockstates/lamp.json': { variants: { 'hanging=false': { model: 'looksmod:block/lamp' }, 'hanging=true': { model: 'looksmod:block/lamp_hanging' } } },
    'assets/looksmod/models/block/lamp.json': blockModel('bowl', [[4, 0, 4], [12, 6, 12]]),
    'assets/looksmod/models/block/lamp_hanging.json': blockModel('bowl', [[4, 0, 4], [12, 2, 12]], [[7, 2, 7], [9, 16, 9]]),
    'assets/looksmod/blockstates/brick_wall.json': { multipart: [{ when: { up: 'true' }, apply: { model: 'looksmod:block/brick_wall_post' } }, ...side('north', 0), ...side('east', 90), ...side('south', 180), ...side('west', 270)] },
    'assets/looksmod/models/block/brick_wall_post.json': blockModel('bricks', [[4, 0, 4], [12, 16, 12]]),
    'assets/looksmod/models/block/brick_wall_side.json': blockModel('bricks', [[5, 0, 0], [11, 14, 8]]),
    'assets/looksmod/models/block/brick_wall_side_tall.json': blockModel('bricks', [[5, 0, 0], [11, 16, 8]])
};
const paint = (w, h, f) => Buffer.from(ModParser.encodePng(w, h, f)), plain = (...c) => () => paint(16, 16, (x, y) => [c[0] + ((x + y) % 4) * 4, c[1], c[2], c[3]]);
const PICTURES = {
    // the solid skin has some pixels Java still shows (20 %) and some it does not (5 %)
    'assets/looksmod/textures/entity/keeper.png': () => paint(64, 64, (x, y) => [200, 150 + (x % 8) * 4, 120, x < 20 && x > 16 && y > 20 && y < 23 ? (y === 21 ? 51 : 13) : 255]),
    'assets/looksmod/textures/entity/lemur.png': () => paint(64, 64, (x, y) => [140, 140 + (y % 8) * 4, 150, 255]),
    'assets/looksmod/textures/entity/jelly.png': () => paint(64, 64, (x, y) => (y >= 40 ? [240, 90, 140, 255] : [150, 200, 255, 110])),
    'assets/looksmod/textures/entity/raft.png': () => paint(64, 64, (x, y) => [130 + (x % 6) * 5, 90, 50, 255]),
    'assets/looksmod/textures/block/bowl.png': plain(120, 80, 50, 255), 'assets/looksmod/textures/block/water.png': plain(40, 90, 200, 255), 'assets/looksmod/textures/block/bricks.png': plain(150, 70, 60, 255)
};

async function main() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'looks-mod-')), list = [];
    const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
    for (const line of STUBS) {
        const colon = line.indexOf(': '), name = line.slice(0, colon), rest = line.slice(colon + 2), bar = rest.indexOf('|');
        list.push(write(path.join(dir, 'stubs', ...name.split('.')) + '.java', `package ${name.split('.').slice(0, -1).join('.')};\n${rest.slice(0, bar)}{ ${rest.slice(bar + 1)} }\n`));
    }
    for (const [name, text] of Object.entries(SOURCES)) list.push(write(path.join(dir, 'src/com/example/looks', name + '.java'), 'package com.example.looks;\n' + text));
    const args = write(path.join(dir, 'files.txt'), list.map(f => '"' + f.replace(/\\/g, '/') + '"').join('\n'));
    execFileSync(process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'javac') : 'javac', ['-nowarn', '-Xlint:none', '-proc:none', '--release', '21', '-d', path.join(dir, 'out'), '@' + args], { stdio: 'inherit' });
    const zip = new JSZip(), date = new Date('2025-01-01T00:00:00Z'), classes = path.join(dir, 'out/com/example/looks');
    for (const f of fs.readdirSync(classes)) zip.file('com/example/looks/' + f, fs.readFileSync(path.join(classes, f)), { date });
    for (const [f, v] of Object.entries(FILES)) zip.file(f, typeof v === 'string' ? v : JSON.stringify(v), { date });
    for (const [f, v] of Object.entries(PICTURES)) zip.file(f, v(), { date });
    const out = path.join(__dirname, 'looks-mod.jar');
    fs.writeFileSync(out, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`wrote ${out} (${fs.statSync(out).size} bytes)`);
}
main().catch(e => { console.error(e.message); process.exit(1); });
