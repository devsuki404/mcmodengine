/**
 * Builds tests/fixtures/modern-mod.jar: a tiny NeoForge 1.21-style mod with
 *   tiger   GeckoLib 4 model, controllers, custom head turning, glow layer, three skins, renderer that shrinks babies
 *   wisp    DefaultedEntityGeoModel and ready-made controllers
 *   robot   vanilla LayerDefinition + AnimationDefinition (walk, idle, attack, a looping dance)
 * plus items, armour, a block with states, sounds, recipes in the 1.21.2 format, spawns and tags.
 *
 * The Minecraft and GeckoLib classes it compiles against are empty stand-ins written below; they are not in the jar.
 * Needs a JDK (javac on the PATH, or JAVA_HOME). The jar is committed, so the tests themselves need no Java.
 *
 *   node tests/fixtures/build-modern-mod.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const JSZip = require('../../lib/jszip.min.js');
const { ModParser } = require('../env.js');

// ---------------------------------------------------------------- stand-ins: "package.Name: declaration | members"
const STUBS = `
net.minecraft.resources.ResourceLocation: public final class ResourceLocation | public static ResourceLocation fromNamespaceAndPath(String a, String b) { return null; }
net.minecraft.resources.ResourceKey: public class ResourceKey<T> |
net.minecraft.core.Registry: public interface Registry<T> |
net.minecraft.core.Holder: public interface Holder<T> | T value();
net.minecraft.core.BlockPos: public class BlockPos |
net.minecraft.core.registries.Registries: public class Registries | public static final net.minecraft.resources.ResourceKey<net.minecraft.core.Registry<net.minecraft.world.entity.EntityType<?>>> ENTITY_TYPE = null; public static final net.minecraft.resources.ResourceKey<net.minecraft.core.Registry<net.minecraft.world.item.Item>> ITEM = null; public static final net.minecraft.resources.ResourceKey<net.minecraft.core.Registry<net.minecraft.world.level.block.Block>> BLOCK = null; public static final net.minecraft.resources.ResourceKey<net.minecraft.core.Registry<net.minecraft.sounds.SoundEvent>> SOUND_EVENT = null;
net.minecraft.sounds.SoundEvent: public class SoundEvent | public static SoundEvent createVariableRangeEvent(net.minecraft.resources.ResourceLocation l) { return null; }
net.minecraft.sounds.SoundEvents: public class SoundEvents | public static final SoundEvent WOLF_GROWL = null; public static final SoundEvent IRON_GOLEM_HURT = null;
net.minecraft.util.RandomSource: public interface RandomSource | int nextInt(int n); float nextFloat();
net.minecraft.util.Mth: public class Mth | public static float cos(float f) { return 0; } public static float sin(float f) { return 0; } public static float clamp(float a, float b, float c) { return a; } public static float lerp(float a, float b, float c) { return a; }
net.minecraft.world.damagesource.DamageSource: public class DamageSource |
net.minecraft.world.level.Level: public class Level | public boolean isClientSide() { return false; }
net.minecraft.server.level.ServerLevel: public class ServerLevel extends net.minecraft.world.level.Level |
net.minecraft.world.entity.MobCategory: public enum MobCategory | MONSTER, CREATURE, AMBIENT, WATER_CREATURE, MISC;
net.minecraft.world.entity.EntityType: public class EntityType<T extends Entity> | public interface EntityFactory<T extends Entity> { T create(EntityType<T> t, net.minecraft.world.level.Level l); } public static class Builder<T extends Entity> { public static <T extends Entity> Builder<T> of(EntityFactory<T> f, MobCategory c) { return null; } public Builder<T> sized(float w, float h) { return this; } public Builder<T> fireImmune() { return this; } public EntityType<T> build(String s) { return null; } } public static final EntityType<net.minecraft.world.entity.monster.Zombie> ZOMBIE = null;
net.minecraft.world.entity.AnimationState: public class AnimationState | public void start(int i) {} public void stop() {} public void startIfStopped(int i) {} public void animateWhen(boolean b, int i) {} public boolean isStarted() { return false; }
net.minecraft.world.entity.Entity: public abstract class Entity | public int tickCount; protected final net.minecraft.util.RandomSource random = null; protected final net.minecraft.network.syncher.SynchedEntityData entityData = null; public Entity(EntityType<?> t, net.minecraft.world.level.Level l) {} public void tick() {} public net.minecraft.world.level.Level level() { return null; } public boolean onGround() { return false; } public boolean isInWater() { return false; } protected void defineSynchedData(net.minecraft.network.syncher.SynchedEntityData.Builder b) {}
net.minecraft.world.entity.LivingEntity: public abstract class LivingEntity extends Entity | public boolean swinging; public LivingEntity(EntityType<? extends LivingEntity> t, net.minecraft.world.level.Level l) { super(t, l); } public boolean isBaby() { return false; } public boolean isSprinting() { return false; } public boolean isSleeping() { return false; } protected net.minecraft.sounds.SoundEvent getHurtSound(net.minecraft.world.damagesource.DamageSource s) { return null; } protected net.minecraft.sounds.SoundEvent getDeathSound() { return null; }
net.minecraft.world.entity.Mob: public abstract class Mob extends LivingEntity | protected final net.minecraft.world.entity.ai.goal.GoalSelector goalSelector = null; protected final net.minecraft.world.entity.ai.goal.GoalSelector targetSelector = null; public Mob(EntityType<? extends Mob> t, net.minecraft.world.level.Level l) { super(t, l); } protected void registerGoals() {} public static net.minecraft.world.entity.ai.attributes.AttributeSupplier.Builder createMobAttributes() { return null; } protected net.minecraft.sounds.SoundEvent getAmbientSound() { return null; } public boolean isAggressive() { return false; } public LivingEntity getTarget() { return null; }
net.minecraft.world.entity.PathfinderMob: public abstract class PathfinderMob extends Mob | public PathfinderMob(EntityType<? extends PathfinderMob> t, net.minecraft.world.level.Level l) { super(t, l); }
net.minecraft.world.entity.AgeableMob: public abstract class AgeableMob extends PathfinderMob | public AgeableMob(EntityType<? extends AgeableMob> t, net.minecraft.world.level.Level l) { super(t, l); } public abstract AgeableMob getBreedOffspring(net.minecraft.server.level.ServerLevel l, AgeableMob o);
net.minecraft.world.entity.TamableAnimal: public abstract class TamableAnimal extends net.minecraft.world.entity.animal.Animal | public TamableAnimal(EntityType<? extends TamableAnimal> t, net.minecraft.world.level.Level l) { super(t, l); } public boolean isTame() { return false; } public boolean isInSittingPose() { return false; }
net.minecraft.world.entity.animal.Animal: public abstract class Animal extends net.minecraft.world.entity.AgeableMob | public Animal(net.minecraft.world.entity.EntityType<? extends Animal> t, net.minecraft.world.level.Level l) { super(t, l); } public boolean isFood(net.minecraft.world.item.ItemStack s) { return false; }
net.minecraft.world.entity.monster.Monster: public abstract class Monster extends net.minecraft.world.entity.PathfinderMob | public Monster(net.minecraft.world.entity.EntityType<? extends Monster> t, net.minecraft.world.level.Level l) { super(t, l); } public static net.minecraft.world.entity.ai.attributes.AttributeSupplier.Builder createMonsterAttributes() { return null; }
net.minecraft.world.entity.monster.Zombie: public class Zombie extends Monster | public Zombie(net.minecraft.world.entity.EntityType<? extends Zombie> t, net.minecraft.world.level.Level l) { super(t, l); }
net.minecraft.world.entity.player.Player: public abstract class Player extends net.minecraft.world.entity.LivingEntity | public Player(net.minecraft.world.entity.EntityType<? extends Player> t, net.minecraft.world.level.Level l) { super(t, l); }
net.minecraft.world.entity.ai.goal.Goal: public abstract class Goal | public abstract boolean canUse();
net.minecraft.world.entity.ai.goal.GoalSelector: public class GoalSelector | public void addGoal(int i, Goal g) {}
net.minecraft.world.entity.ai.goal.FloatGoal: public class FloatGoal extends Goal | public FloatGoal(net.minecraft.world.entity.Mob m) {} public boolean canUse() { return false; }
net.minecraft.world.entity.ai.goal.MeleeAttackGoal: public class MeleeAttackGoal extends Goal | public MeleeAttackGoal(net.minecraft.world.entity.PathfinderMob m, double s, boolean b) {} public boolean canUse() { return false; }
net.minecraft.world.entity.ai.goal.BreedGoal: public class BreedGoal extends Goal | public BreedGoal(net.minecraft.world.entity.animal.Animal m, double s) {} public boolean canUse() { return false; }
net.minecraft.world.entity.ai.goal.TemptGoal: public class TemptGoal extends Goal | public TemptGoal(net.minecraft.world.entity.PathfinderMob m, double s, net.minecraft.world.item.crafting.Ingredient i, boolean b) {} public boolean canUse() { return false; }
net.minecraft.world.entity.ai.goal.WaterAvoidingRandomStrollGoal: public class WaterAvoidingRandomStrollGoal extends Goal | public WaterAvoidingRandomStrollGoal(net.minecraft.world.entity.PathfinderMob m, double s) {} public boolean canUse() { return false; }
net.minecraft.world.entity.ai.goal.LookAtPlayerGoal: public class LookAtPlayerGoal extends Goal | public LookAtPlayerGoal(net.minecraft.world.entity.Mob m, Class<? extends net.minecraft.world.entity.LivingEntity> c, float d) {} public boolean canUse() { return false; }
net.minecraft.world.entity.ai.goal.RandomLookAroundGoal: public class RandomLookAroundGoal extends Goal | public RandomLookAroundGoal(net.minecraft.world.entity.Mob m) {} public boolean canUse() { return false; }
net.minecraft.world.entity.ai.goal.target.HurtByTargetGoal: public class HurtByTargetGoal extends net.minecraft.world.entity.ai.goal.Goal | public HurtByTargetGoal(net.minecraft.world.entity.PathfinderMob m, Class<?>... c) {} public boolean canUse() { return false; }
net.minecraft.world.entity.ai.goal.target.NearestAttackableTargetGoal: public class NearestAttackableTargetGoal<T extends net.minecraft.world.entity.LivingEntity> extends net.minecraft.world.entity.ai.goal.Goal | public NearestAttackableTargetGoal(net.minecraft.world.entity.Mob m, Class<T> c, boolean b) {} public boolean canUse() { return false; }
net.minecraft.world.entity.ai.attributes.Attribute: public class Attribute |
net.minecraft.world.entity.ai.attributes.Attributes: public class Attributes | public static final net.minecraft.core.Holder<Attribute> MAX_HEALTH = null, MOVEMENT_SPEED = null, ATTACK_DAMAGE = null, FOLLOW_RANGE = null, KNOCKBACK_RESISTANCE = null, ARMOR = null;
net.minecraft.world.entity.ai.attributes.AttributeSupplier: public class AttributeSupplier | public static class Builder { public Builder add(net.minecraft.core.Holder<Attribute> a, double d) { return this; } public AttributeSupplier build() { return null; } }
net.minecraft.network.syncher.EntityDataSerializer: public interface EntityDataSerializer<T> |
net.minecraft.network.syncher.EntityDataSerializers: public class EntityDataSerializers | public static final EntityDataSerializer<Integer> INT = null; public static final EntityDataSerializer<Boolean> BOOLEAN = null;
net.minecraft.network.syncher.EntityDataAccessor: public class EntityDataAccessor<T> |
net.minecraft.network.syncher.SynchedEntityData: public class SynchedEntityData | public static <T> EntityDataAccessor<T> defineId(Class<? extends net.minecraft.world.entity.Entity> c, EntityDataSerializer<T> s) { return null; } public <T> T get(EntityDataAccessor<T> a) { return null; } public <T> void set(EntityDataAccessor<T> a, T v) {} public static class Builder { public <T> Builder define(EntityDataAccessor<T> a, T v) { return this; } }
net.minecraft.world.level.ItemLike: public interface ItemLike |
net.minecraft.world.item.ItemStack: public class ItemStack | public boolean is(Item i) { return false; }
net.minecraft.world.item.Item: public class Item implements net.minecraft.world.level.ItemLike | public Item(Properties p) {} public static class Properties { public Properties stacksTo(int i) { return this; } public Properties durability(int i) { return this; } public Properties food(net.minecraft.world.food.FoodProperties f) { return this; } public Properties fireResistant() { return this; } public Properties rarity(Rarity r) { return this; } }
net.minecraft.world.item.Rarity: public enum Rarity | COMMON, UNCOMMON, RARE, EPIC;
net.minecraft.world.item.Items: public class Items | public static final Item BEEF = null, IRON_INGOT = null, STICK = null;
net.minecraft.world.item.BlockItem: public class BlockItem extends Item | public BlockItem(net.minecraft.world.level.block.Block b, Properties p) { super(p); }
net.minecraft.world.item.crafting.Ingredient: public class Ingredient | public static Ingredient of(net.minecraft.world.level.ItemLike... i) { return null; }
net.minecraft.world.food.FoodProperties: public class FoodProperties | public static class Builder { public Builder nutrition(int i) { return this; } public Builder saturationModifier(float f) { return this; } public Builder alwaysEdible() { return this; } public FoodProperties build() { return null; } }
net.minecraft.world.level.block.SoundType: public class SoundType | public static final SoundType WOOD = null, STONE = null, GLASS = null;
net.minecraft.world.level.block.state.BlockState: public class BlockState |
net.minecraft.world.level.block.state.BlockBehaviour: public abstract class BlockBehaviour | public BlockBehaviour(Properties p) {} public static class Properties { public static Properties of() { return null; } public Properties strength(float a, float b) { return this; } public Properties sound(SoundTypeRef s) { return this; } public Properties sound(net.minecraft.world.level.block.SoundType s) { return this; } public Properties lightLevel(java.util.function.ToIntFunction<BlockState> f) { return this; } public Properties noOcclusion() { return this; } public Properties requiresCorrectToolForDrops() { return this; } } public interface SoundTypeRef {}
net.minecraft.world.level.block.Block: public class Block extends net.minecraft.world.level.block.state.BlockBehaviour implements net.minecraft.world.level.ItemLike | public Block(net.minecraft.world.level.block.state.BlockBehaviour.Properties p) { super(p); }
net.minecraft.world.level.block.HorizontalDirectionalBlock: public abstract class HorizontalDirectionalBlock extends Block | public HorizontalDirectionalBlock(net.minecraft.world.level.block.state.BlockBehaviour.Properties p) { super(p); }
com.mojang.blaze3d.vertex.PoseStack: public class PoseStack | public void scale(float a, float b, float c) {} public void translate(float a, float b, float c) {} public void pushPose() {} public void popPose() {}
net.minecraft.client.renderer.MultiBufferSource: public interface MultiBufferSource |
net.minecraft.client.renderer.entity.EntityRenderer: public abstract class EntityRenderer<T extends net.minecraft.world.entity.Entity> | protected float shadowRadius; protected EntityRenderer(EntityRendererProvider.Context c) {} public abstract net.minecraft.resources.ResourceLocation getTextureLocation(T e); public void render(T e, float a, float b, com.mojang.blaze3d.vertex.PoseStack p, net.minecraft.client.renderer.MultiBufferSource m, int l) {}
net.minecraft.client.renderer.entity.EntityRendererProvider: public interface EntityRendererProvider<T extends net.minecraft.world.entity.Entity> | EntityRenderer<T> create(Context c); public static class Context { public net.minecraft.client.model.geom.ModelPart bakeLayer(net.minecraft.client.model.geom.ModelLayerLocation l) { return null; } }
net.minecraft.client.renderer.entity.MobRenderer: public abstract class MobRenderer<T extends net.minecraft.world.entity.Mob, M extends net.minecraft.client.model.EntityModel<T>> extends EntityRenderer<T> | public MobRenderer(EntityRendererProvider.Context c, M m, float f) { super(c); }
net.minecraft.client.model.EntityModel: public abstract class EntityModel<T extends net.minecraft.world.entity.Entity> | public abstract void setupAnim(T e, float a, float b, float c, float d, float f);
net.minecraft.client.model.HierarchicalModel: public abstract class HierarchicalModel<T extends net.minecraft.world.entity.Entity> extends EntityModel<T> | public abstract net.minecraft.client.model.geom.ModelPart root(); protected void animate(net.minecraft.world.entity.AnimationState s, net.minecraft.client.animation.AnimationDefinition d, float a, float b) {} protected void animateWalk(net.minecraft.client.animation.AnimationDefinition d, float a, float b, float c, float e) {}
net.minecraft.client.model.geom.ModelLayerLocation: public final class ModelLayerLocation | public ModelLayerLocation(net.minecraft.resources.ResourceLocation r, String s) {}
net.minecraft.client.model.geom.ModelPart: public final class ModelPart | public float x, y, z, xRot, yRot, zRot; public boolean visible; public ModelPart getChild(String s) { return null; } public java.util.stream.Stream<ModelPart> getAllParts() { return null; } public void resetPose() {}
net.minecraft.client.model.geom.PartPose: public class PartPose | public static final PartPose ZERO = null; public static PartPose offset(float a, float b, float c) { return null; } public static PartPose offsetAndRotation(float a, float b, float c, float d, float e, float f) { return null; }
net.minecraft.client.model.geom.builders.MeshDefinition: public class MeshDefinition | public PartDefinition getRoot() { return null; }
net.minecraft.client.model.geom.builders.PartDefinition: public class PartDefinition | public PartDefinition addOrReplaceChild(String s, CubeListBuilder c, net.minecraft.client.model.geom.PartPose p) { return null; }
net.minecraft.client.model.geom.builders.CubeDeformation: public class CubeDeformation | public CubeDeformation(float f) {}
net.minecraft.client.model.geom.builders.CubeListBuilder: public class CubeListBuilder | public static CubeListBuilder create() { return null; } public CubeListBuilder texOffs(int a, int b) { return this; } public CubeListBuilder mirror() { return this; } public CubeListBuilder addBox(float a, float b, float c, float d, float e, float f) { return this; } public CubeListBuilder addBox(float a, float b, float c, float d, float e, float f, CubeDeformation g) { return this; }
net.minecraft.client.model.geom.builders.LayerDefinition: public class LayerDefinition | public static LayerDefinition create(MeshDefinition m, int w, int h) { return null; }
net.minecraft.client.animation.AnimationDefinition: public class AnimationDefinition | public static class Builder { public static Builder withLength(float f) { return null; } public Builder looping() { return this; } public Builder addAnimation(String s, AnimationChannel c) { return this; } public AnimationDefinition build() { return null; } }
net.minecraft.client.animation.AnimationChannel: public class AnimationChannel | public AnimationChannel(Target t, Keyframe... k) {} public interface Target {} public interface Interpolation {} public static class Targets { public static final Target POSITION = null, ROTATION = null, SCALE = null; } public static class Interpolations { public static final Interpolation LINEAR = null, CATMULLROM = null; }
net.minecraft.client.animation.Keyframe: public class Keyframe | public Keyframe(float t, org.joml.Vector3f v, AnimationChannel.Interpolation i) {}
net.minecraft.client.animation.KeyframeAnimations: public class KeyframeAnimations | public static org.joml.Vector3f posVec(float a, float b, float c) { return null; } public static org.joml.Vector3f degreeVec(float a, float b, float c) { return null; } public static org.joml.Vector3f scaleVec(double a, double b, double c) { return null; }
org.joml.Vector3f: public class Vector3f |
net.neoforged.fml.common.Mod: @java.lang.annotation.Retention(java.lang.annotation.RetentionPolicy.RUNTIME) public @interface Mod | String value();
net.neoforged.bus.api.IEventBus: public interface IEventBus | <T> void addListener(java.util.function.Consumer<T> c);
net.neoforged.neoforge.registries.DeferredHolder: public class DeferredHolder<R, T extends R> implements java.util.function.Supplier<T> | public T get() { return null; }
net.neoforged.neoforge.registries.DeferredItem: public class DeferredItem<T extends net.minecraft.world.item.Item> extends DeferredHolder<net.minecraft.world.item.Item, T> implements net.minecraft.world.level.ItemLike |
net.neoforged.neoforge.registries.DeferredBlock: public class DeferredBlock<T extends net.minecraft.world.level.block.Block> extends DeferredHolder<net.minecraft.world.level.block.Block, T> implements net.minecraft.world.level.ItemLike |
net.neoforged.neoforge.registries.DeferredRegister: public class DeferredRegister<T> | public static <T> DeferredRegister<T> create(net.minecraft.resources.ResourceKey<? extends net.minecraft.core.Registry<T>> k, String s) { return null; } public static Items createItems(String s) { return null; } public static Blocks createBlocks(String s) { return null; } public <I extends T> DeferredHolder<T, I> register(String n, java.util.function.Supplier<? extends I> s) { return null; } public void register(net.neoforged.bus.api.IEventBus b) {} public static class Items extends DeferredRegister<net.minecraft.world.item.Item> { public DeferredItem<net.minecraft.world.item.Item> registerSimpleItem(String n, net.minecraft.world.item.Item.Properties p) { return null; } public <I extends net.minecraft.world.item.Item> DeferredItem<I> registerItem(String n, java.util.function.Function<net.minecraft.world.item.Item.Properties, ? extends I> f, net.minecraft.world.item.Item.Properties p) { return null; } } public static class Blocks extends DeferredRegister<net.minecraft.world.level.block.Block> { public <B extends net.minecraft.world.level.block.Block> DeferredBlock<B> registerBlock(String n, java.util.function.Function<net.minecraft.world.level.block.state.BlockBehaviour.Properties, ? extends B> f, net.minecraft.world.level.block.state.BlockBehaviour.Properties p) { return null; } }
net.neoforged.neoforge.common.DeferredSpawnEggItem: public class DeferredSpawnEggItem extends net.minecraft.world.item.Item | public DeferredSpawnEggItem(java.util.function.Supplier<? extends net.minecraft.world.entity.EntityType<? extends net.minecraft.world.entity.Mob>> t, int a, int b, Properties p) { super(p); }
net.neoforged.neoforge.event.entity.EntityAttributeCreationEvent: public class EntityAttributeCreationEvent | public void put(net.minecraft.world.entity.EntityType<? extends net.minecraft.world.entity.LivingEntity> t, net.minecraft.world.entity.ai.attributes.AttributeSupplier a) {}
net.neoforged.neoforge.client.event.EntityRenderersEvent: public class EntityRenderersEvent | public static class RegisterRenderers { public <T extends net.minecraft.world.entity.Entity> void registerEntityRenderer(net.minecraft.world.entity.EntityType<? extends T> t, net.minecraft.client.renderer.entity.EntityRendererProvider<T> p) {} } public static class RegisterLayerDefinitions { public void registerLayerDefinition(net.minecraft.client.model.geom.ModelLayerLocation l, java.util.function.Supplier<net.minecraft.client.model.geom.builders.LayerDefinition> s) {} }
software.bernie.geckolib.animatable.GeoAnimatable: public interface GeoAnimatable | void registerControllers(software.bernie.geckolib.animation.AnimatableManager.ControllerRegistrar c); software.bernie.geckolib.animatable.instance.AnimatableInstanceCache getAnimatableInstanceCache();
software.bernie.geckolib.animatable.GeoEntity: public interface GeoEntity extends GeoAnimatable |
software.bernie.geckolib.animatable.instance.AnimatableInstanceCache: public interface AnimatableInstanceCache |
software.bernie.geckolib.util.GeckoLibUtil: public class GeckoLibUtil | public static software.bernie.geckolib.animatable.instance.AnimatableInstanceCache createInstanceCache(software.bernie.geckolib.animatable.GeoAnimatable a) { return null; }
software.bernie.geckolib.animation.AnimatableManager: public class AnimatableManager<T> | public static class ControllerRegistrar { public ControllerRegistrar add(AnimationController<?>... c) { return this; } }
software.bernie.geckolib.animation.PlayState: public enum PlayState | CONTINUE, STOP;
software.bernie.geckolib.animation.RawAnimation: public final class RawAnimation | public static RawAnimation begin() { return null; } public RawAnimation thenLoop(String s) { return this; } public RawAnimation thenPlay(String s) { return this; } public RawAnimation thenPlayAndHold(String s) { return this; }
software.bernie.geckolib.animation.AnimationState: public class AnimationState<T extends software.bernie.geckolib.animatable.GeoAnimatable> | public boolean isMoving() { return false; } public PlayState setAndContinue(RawAnimation r) { return null; } public AnimationController<T> getController() { return null; } public T getAnimatable() { return null; } public <D> D getData(software.bernie.geckolib.constant.dataticket.DataTicket<D> t) { return null; }
software.bernie.geckolib.animation.AnimationController: public class AnimationController<T extends software.bernie.geckolib.animatable.GeoAnimatable> | public interface AnimationStateHandler<A extends software.bernie.geckolib.animatable.GeoAnimatable> { PlayState handle(AnimationState<A> s); } public AnimationController(T a, String n, int t, AnimationStateHandler<T> h) {} public AnimationController<T> triggerableAnim(String s, RawAnimation r) { return this; }
software.bernie.geckolib.constant.dataticket.DataTicket: public class DataTicket<D> |
software.bernie.geckolib.constant.DataTickets: public class DataTickets | public static final software.bernie.geckolib.constant.dataticket.DataTicket<software.bernie.geckolib.model.data.EntityModelData> ENTITY_MODEL_DATA = null;
software.bernie.geckolib.constant.DefaultAnimations: public class DefaultAnimations | public static <T extends software.bernie.geckolib.animatable.GeoAnimatable> software.bernie.geckolib.animation.AnimationController<T> genericFlyIdleController(T a) { return null; }
software.bernie.geckolib.model.data.EntityModelData: public record EntityModelData(boolean isSitting, boolean isChild, float netHeadYaw, float headPitch) |
software.bernie.geckolib.cache.object.GeoBone: public class GeoBone | public void setRotX(float f) {} public void setRotY(float f) {} public float getRotX() { return 0; }
software.bernie.geckolib.animation.AnimationProcessor: public class AnimationProcessor<T> | public software.bernie.geckolib.cache.object.GeoBone getBone(String s) { return null; }
software.bernie.geckolib.model.GeoModel: public abstract class GeoModel<T extends software.bernie.geckolib.animatable.GeoAnimatable> | public abstract net.minecraft.resources.ResourceLocation getModelResource(T a); public abstract net.minecraft.resources.ResourceLocation getTextureResource(T a); public abstract net.minecraft.resources.ResourceLocation getAnimationResource(T a); public software.bernie.geckolib.animation.AnimationProcessor<T> getAnimationProcessor() { return null; } public void setCustomAnimations(T a, long l, software.bernie.geckolib.animation.AnimationState<T> s) {}
software.bernie.geckolib.model.DefaultedEntityGeoModel: public class DefaultedEntityGeoModel<T extends software.bernie.geckolib.animatable.GeoAnimatable> extends GeoModel<T> | public DefaultedEntityGeoModel(net.minecraft.resources.ResourceLocation r, boolean b) {} public net.minecraft.resources.ResourceLocation getModelResource(T a) { return null; } public net.minecraft.resources.ResourceLocation getTextureResource(T a) { return null; } public net.minecraft.resources.ResourceLocation getAnimationResource(T a) { return null; }
software.bernie.geckolib.renderer.layer.GeoRenderLayer: public abstract class GeoRenderLayer<T extends software.bernie.geckolib.animatable.GeoAnimatable> |
software.bernie.geckolib.renderer.layer.AutoGlowingGeoLayer: public class AutoGlowingGeoLayer<T extends net.minecraft.world.entity.Entity & software.bernie.geckolib.animatable.GeoAnimatable> extends GeoRenderLayer<T> | public AutoGlowingGeoLayer(software.bernie.geckolib.renderer.GeoEntityRenderer<T> r) {}
software.bernie.geckolib.renderer.GeoEntityRenderer: public class GeoEntityRenderer<T extends net.minecraft.world.entity.Entity & software.bernie.geckolib.animatable.GeoAnimatable> extends net.minecraft.client.renderer.entity.EntityRenderer<T> | public GeoEntityRenderer(net.minecraft.client.renderer.entity.EntityRendererProvider.Context c, software.bernie.geckolib.model.GeoModel<T> m) { super(c); } public GeoEntityRenderer<T> addRenderLayer(software.bernie.geckolib.renderer.layer.GeoRenderLayer<T> l) { return this; } public GeoEntityRenderer<T> withScale(float f) { return this; } public net.minecraft.resources.ResourceLocation getTextureLocation(T e) { return null; }
`.trim().split('\n');

// ---------------------------------------------------------------- the mod itself
const IMPORTS = `
import net.minecraft.client.animation.*; import net.minecraft.client.model.*; import net.minecraft.client.model.geom.*; import net.minecraft.client.model.geom.builders.*;
import net.minecraft.client.renderer.MultiBufferSource; import net.minecraft.client.renderer.entity.*; import net.minecraft.network.syncher.*; import net.minecraft.resources.ResourceLocation;
import net.minecraft.sounds.*; import net.minecraft.server.level.ServerLevel; import net.minecraft.util.Mth; import net.minecraft.world.damagesource.DamageSource; import net.minecraft.world.entity.*; import net.minecraft.world.entity.ai.attributes.*;
import net.minecraft.world.entity.ai.goal.*; import net.minecraft.world.entity.ai.goal.target.*; import net.minecraft.world.entity.animal.Animal; import net.minecraft.world.entity.monster.*; import net.minecraft.world.entity.player.Player;
import net.minecraft.world.food.FoodProperties; import net.minecraft.world.item.*; import net.minecraft.world.item.crafting.Ingredient; import net.minecraft.world.level.Level; import net.minecraft.world.level.block.*; import net.minecraft.world.level.block.state.*;
import net.minecraft.core.registries.Registries; import com.mojang.blaze3d.vertex.PoseStack; import net.neoforged.bus.api.IEventBus; import net.neoforged.fml.common.Mod; import net.neoforged.neoforge.registries.*; import net.neoforged.neoforge.common.DeferredSpawnEggItem;
import net.neoforged.neoforge.event.entity.EntityAttributeCreationEvent; import net.neoforged.neoforge.client.event.EntityRenderersEvent;
`;
const GECKO = `import software.bernie.geckolib.animatable.*; import software.bernie.geckolib.animatable.instance.*; import software.bernie.geckolib.util.GeckoLibUtil; import software.bernie.geckolib.constant.*; import software.bernie.geckolib.model.*; import software.bernie.geckolib.model.data.*; import software.bernie.geckolib.cache.object.GeoBone; import software.bernie.geckolib.renderer.*; import software.bernie.geckolib.renderer.layer.*;\n`;
const SOURCES = {
    ModernMod: IMPORTS + `
@Mod("modernmod") public class ModernMod {
    public static final String ID = "modernmod";
    public static final DeferredRegister<EntityType<?>> ENTITIES = DeferredRegister.create(Registries.ENTITY_TYPE, ID);
    public static final DeferredRegister.Items ITEMS = DeferredRegister.createItems(ID);
    public static final DeferredRegister.Blocks BLOCKS = DeferredRegister.createBlocks(ID);
    public static final DeferredRegister<SoundEvent> SOUNDS = DeferredRegister.create(Registries.SOUND_EVENT, ID);
    public static final DeferredHolder<SoundEvent, SoundEvent> TIGER_ROAR = SOUNDS.register("tiger_roar", () -> SoundEvent.createVariableRangeEvent(id("tiger_roar")));
    public static final DeferredHolder<EntityType<?>, EntityType<TigerEntity>> TIGER = ENTITIES.register("tiger", () -> EntityType.Builder.of(TigerEntity::new, MobCategory.CREATURE).sized(1.4f, 1.2f).build("tiger"));
    public static final DeferredHolder<EntityType<?>, EntityType<WispEntity>> WISP = ENTITIES.register("wisp", () -> EntityType.Builder.of(WispEntity::new, MobCategory.AMBIENT).sized(0.5f, 0.5f).fireImmune().build("wisp"));
    public static final DeferredHolder<EntityType<?>, EntityType<RobotEntity>> ROBOT = ENTITIES.register("robot", () -> EntityType.Builder.of(RobotEntity::new, MobCategory.MONSTER).sized(0.9f, 1.8f).build("robot"));
    public static final DeferredItem<Item> GEAR = ITEMS.registerSimpleItem("gear", new Item.Properties().stacksTo(16).rarity(Rarity.RARE));
    public static final DeferredItem<Item> STEAK = ITEMS.registerSimpleItem("tiger_treat", new Item.Properties().food(new FoodProperties.Builder().nutrition(7).saturationModifier(0.8f).alwaysEdible().build()));
    public static final DeferredItem<DeferredSpawnEggItem> TIGER_EGG = ITEMS.registerItem("tiger_spawn_egg", p -> new DeferredSpawnEggItem(TIGER, 0xE87D1E, 0x201510, p), new Item.Properties());
    public static final DeferredBlock<LampBlock> LAMP = BLOCKS.registerBlock("lamp", LampBlock::new, BlockBehaviour.Properties.of().strength(2.5f, 6f).sound(SoundType.WOOD).lightLevel(s -> 12).noOcclusion());
    public static final DeferredItem<BlockItem> LAMP_ITEM = ITEMS.registerItem("lamp", p -> new BlockItem(LAMP.get(), p), new Item.Properties());
    public static ResourceLocation id(String path) { return ResourceLocation.fromNamespaceAndPath(ID, path); }
    public ModernMod(IEventBus bus) {
        ENTITIES.register(bus); ITEMS.register(bus); BLOCKS.register(bus); SOUNDS.register(bus);
        bus.addListener(ModernMod::attributes); bus.addListener(ModernMod::renderers); bus.addListener(ModernMod::layers);
    }
    private static void attributes(EntityAttributeCreationEvent e) { e.put(TIGER.get(), TigerEntity.attributes().build()); e.put(WISP.get(), Mob.createMobAttributes().add(Attributes.MAX_HEALTH, 6).build()); e.put(ROBOT.get(), Monster.createMonsterAttributes().add(Attributes.MAX_HEALTH, 40).add(Attributes.MOVEMENT_SPEED, 0.22).add(Attributes.ATTACK_DAMAGE, 8).add(Attributes.KNOCKBACK_RESISTANCE, 0.5).build()); }
    private static void renderers(EntityRenderersEvent.RegisterRenderers e) { e.registerEntityRenderer(TIGER.get(), TigerRenderer::new); e.registerEntityRenderer(WISP.get(), c -> new GeoWispRenderer(c)); e.registerEntityRenderer(ROBOT.get(), RobotRenderer::new); }
    private static void layers(EntityRenderersEvent.RegisterLayerDefinitions e) { e.registerLayerDefinition(RobotModel.LAYER, RobotModel::createBodyLayer); }
}`,
    LampBlock: IMPORTS + `public class LampBlock extends HorizontalDirectionalBlock { public LampBlock(BlockBehaviour.Properties p) { super(p); } }`,
    TigerEntity: IMPORTS + GECKO + `
public class TigerEntity extends TamableAnimal implements GeoEntity {
    private static final EntityDataAccessor<Integer> VARIANT = SynchedEntityData.defineId(TigerEntity.class, EntityDataSerializers.INT);
    private static final EntityDataAccessor<Boolean> ROARING = SynchedEntityData.defineId(TigerEntity.class, EntityDataSerializers.BOOLEAN);
    static final software.bernie.geckolib.animation.RawAnimation IDLE = software.bernie.geckolib.animation.RawAnimation.begin().thenLoop("animation.tiger.idle"), WALK = software.bernie.geckolib.animation.RawAnimation.begin().thenLoop("animation.tiger.walk"), RUN = software.bernie.geckolib.animation.RawAnimation.begin().thenLoop("animation.tiger.run"), SIT = software.bernie.geckolib.animation.RawAnimation.begin().thenPlayAndHold("animation.tiger.sit"), BITE = software.bernie.geckolib.animation.RawAnimation.begin().thenPlay("animation.tiger.bite"), ROAR = software.bernie.geckolib.animation.RawAnimation.begin().thenPlay("animation.tiger.roar");
    private final AnimatableInstanceCache cache = GeckoLibUtil.createInstanceCache(this);
    public TigerEntity(EntityType<? extends TigerEntity> t, Level l) { super(t, l); }
    public static AttributeSupplier.Builder attributes() { return Mob.createMobAttributes().add(Attributes.MAX_HEALTH, 30).add(Attributes.MOVEMENT_SPEED, 0.3).add(Attributes.ATTACK_DAMAGE, 6).add(Attributes.FOLLOW_RANGE, 24); }
    @Override protected void defineSynchedData(SynchedEntityData.Builder b) { super.defineSynchedData(b); b.define(VARIANT, 0); b.define(ROARING, false); }
    public int getVariant() { return this.entityData.get(VARIANT); }
    public boolean isRoaring() { return this.entityData.get(ROARING); }
    @Override protected void registerGoals() {
        this.goalSelector.addGoal(0, new FloatGoal(this)); this.goalSelector.addGoal(2, new MeleeAttackGoal(this, 1.3, true)); this.goalSelector.addGoal(3, new BreedGoal(this, 1.0));
        this.goalSelector.addGoal(4, new TemptGoal(this, 1.1, Ingredient.of(Items.BEEF), false)); this.goalSelector.addGoal(6, new WaterAvoidingRandomStrollGoal(this, 0.9)); this.goalSelector.addGoal(7, new LookAtPlayerGoal(this, Player.class, 10f)); this.goalSelector.addGoal(8, new RandomLookAroundGoal(this));
        this.targetSelector.addGoal(1, new HurtByTargetGoal(this)); this.targetSelector.addGoal(2, new NearestAttackableTargetGoal<>(this, Zombie.class, true));
    }
    @Override public boolean isFood(ItemStack s) { return s.is(Items.BEEF); }
    @Override public AgeableMob getBreedOffspring(ServerLevel l, AgeableMob o) { return ModernMod.TIGER.get() == null ? null : new TigerEntity(ModernMod.TIGER.get(), l); }
    @Override protected SoundEvent getAmbientSound() { return ModernMod.TIGER_ROAR.get(); }
    @Override protected SoundEvent getHurtSound(DamageSource s) { return SoundEvents.WOLF_GROWL; }
    @Override public void registerControllers(software.bernie.geckolib.animation.AnimatableManager.ControllerRegistrar c) {
        c.add(new software.bernie.geckolib.animation.AnimationController<>(this, "move", 5, s -> {
            if (this.isInSittingPose()) return s.setAndContinue(SIT);
            if (s.isMoving()) return s.setAndContinue(this.isSprinting() ? RUN : WALK);
            return s.setAndContinue(IDLE);
        }), new software.bernie.geckolib.animation.AnimationController<>(this, "attack", 2, s -> {
            if (this.swinging) return s.setAndContinue(BITE);
            return software.bernie.geckolib.animation.PlayState.STOP;
        }), new software.bernie.geckolib.animation.AnimationController<>(this, "extra", 0, s -> software.bernie.geckolib.animation.PlayState.STOP).triggerableAnim("roar", ROAR));
    }
    @Override public AnimatableInstanceCache getAnimatableInstanceCache() { return cache; }
}`,
    TigerModel: IMPORTS + GECKO + `
public class TigerModel extends GeoModel<TigerEntity> {
    private static final ResourceLocation[] SKINS = { ModernMod.id("textures/entity/tiger/orange.png"), ModernMod.id("textures/entity/tiger/white.png"), ModernMod.id("textures/entity/tiger/shadow.png") };
    @Override public ResourceLocation getModelResource(TigerEntity a) { return a.isBaby() ? ModernMod.id("geo/tiger_cub.geo.json") : ModernMod.id("geo/tiger.geo.json"); }
    @Override public ResourceLocation getTextureResource(TigerEntity a) { return SKINS[a.getVariant()]; }
    @Override public ResourceLocation getAnimationResource(TigerEntity a) { return ModernMod.id("animations/tiger.animation.json"); }
    @Override public void setCustomAnimations(TigerEntity a, long id, software.bernie.geckolib.animation.AnimationState<TigerEntity> s) {
        GeoBone head = getAnimationProcessor().getBone("head");
        if (head != null) { EntityModelData d = s.getData(DataTickets.ENTITY_MODEL_DATA); head.setRotX(d.headPitch() * ((float) Math.PI / 180F)); head.setRotY(d.netHeadYaw() * ((float) Math.PI / 180F)); }
    }
}`,
    TigerRenderer: IMPORTS + GECKO + `
public class TigerRenderer extends GeoEntityRenderer<TigerEntity> {
    public TigerRenderer(EntityRendererProvider.Context c) { super(c, new TigerModel()); this.shadowRadius = 0.7f; addRenderLayer(new AutoGlowingGeoLayer<>(this)); withScale(1.1f); }
    @Override public void render(TigerEntity e, float a, float b, PoseStack p, MultiBufferSource m, int l) { if (e.isBaby()) p.scale(0.5f, 0.5f, 0.5f); super.render(e, a, b, p, m, l); }
}`,
    WispEntity: IMPORTS + GECKO + `
public class WispEntity extends PathfinderMob implements GeoEntity {
    private final AnimatableInstanceCache cache = GeckoLibUtil.createInstanceCache(this);
    public WispEntity(EntityType<? extends WispEntity> t, Level l) { super(t, l); }
    @Override public void registerControllers(software.bernie.geckolib.animation.AnimatableManager.ControllerRegistrar c) { c.add(DefaultAnimations.genericFlyIdleController(this)); }
    @Override public AnimatableInstanceCache getAnimatableInstanceCache() { return cache; }
}`,
    GeoWispRenderer: IMPORTS + GECKO + `public class GeoWispRenderer extends GeoEntityRenderer<WispEntity> { public GeoWispRenderer(EntityRendererProvider.Context c) { super(c, new DefaultedEntityGeoModel<>(ModernMod.id("wisp"), true)); } }`,
    RobotEntity: IMPORTS + `
public class RobotEntity extends Monster {
    private static final EntityDataAccessor<Boolean> ATTACKING = SynchedEntityData.defineId(RobotEntity.class, EntityDataSerializers.BOOLEAN);
    public final AnimationState idleAnimationState = new AnimationState(); private int idleAnimationTimeout = 0;
    public final AnimationState attackAnimationState = new AnimationState(); public int attackAnimationTimeout = 0;
    public final AnimationState danceAnimationState = new AnimationState();
    public RobotEntity(EntityType<? extends RobotEntity> t, Level l) { super(t, l); }
    @Override protected void defineSynchedData(SynchedEntityData.Builder b) { super.defineSynchedData(b); b.define(ATTACKING, false); }
    public boolean isAttacking() { return this.entityData.get(ATTACKING); }
    @Override public void tick() { super.tick(); if (this.level().isClientSide()) setupAnimationStates(); }
    private void setupAnimationStates() {
        if (this.idleAnimationTimeout <= 0) { this.idleAnimationTimeout = this.random.nextInt(40) + 80; this.idleAnimationState.start(this.tickCount); } else --this.idleAnimationTimeout;
        if (this.isAttacking() && attackAnimationTimeout <= 0) { attackAnimationTimeout = 20; attackAnimationState.start(this.tickCount); } else --this.attackAnimationTimeout;
        if (!this.isAttacking()) attackAnimationState.stop();
        this.danceAnimationState.animateWhen(this.isInWater(), this.tickCount);
    }
    @Override protected void registerGoals() { this.goalSelector.addGoal(1, new MeleeAttackGoal(this, 1.0, true)); this.goalSelector.addGoal(2, new WaterAvoidingRandomStrollGoal(this, 0.8)); this.targetSelector.addGoal(1, new NearestAttackableTargetGoal<>(this, Player.class, true)); }
    @Override protected SoundEvent getHurtSound(DamageSource s) { return SoundEvents.IRON_GOLEM_HURT; }
}`,
    RobotModel: IMPORTS + `
public class RobotModel extends HierarchicalModel<RobotEntity> {
    public static final ModelLayerLocation LAYER = new ModelLayerLocation(ModernMod.id("robot"), "main");
    private final ModelPart root, head;
    public RobotModel(ModelPart root) { this.root = root.getChild("robot"); this.head = this.root.getChild("body").getChild("head"); }
    public static LayerDefinition createBodyLayer() {
        MeshDefinition mesh = new MeshDefinition(); PartDefinition root = mesh.getRoot();
        PartDefinition robot = root.addOrReplaceChild("robot", CubeListBuilder.create(), PartPose.offset(0.0F, 24.0F, 0.0F));
        PartDefinition body = robot.addOrReplaceChild("body", CubeListBuilder.create().texOffs(0, 0).addBox(-5.0F, -12.0F, -3.0F, 10.0F, 12.0F, 6.0F, new CubeDeformation(0.0F)), PartPose.offset(0.0F, -10.0F, 0.0F));
        body.addOrReplaceChild("head", CubeListBuilder.create().texOffs(0, 18).addBox(-4.0F, -8.0F, -4.0F, 8.0F, 8.0F, 8.0F, new CubeDeformation(0.0F)).texOffs(32, 0).addBox(-1.0F, -11.0F, -1.0F, 2.0F, 3.0F, 2.0F, new CubeDeformation(0.1F)), PartPose.offsetAndRotation(0.0F, -12.0F, 0.0F, 0.1F, 0.0F, 0.0F));
        body.addOrReplaceChild("left_arm", CubeListBuilder.create().texOffs(32, 18).addBox(0.0F, -2.0F, -2.0F, 4.0F, 12.0F, 4.0F, new CubeDeformation(0.0F)), PartPose.offset(5.0F, -9.0F, 0.0F));
        body.addOrReplaceChild("right_arm", CubeListBuilder.create().texOffs(32, 18).mirror().addBox(-4.0F, -2.0F, -2.0F, 4.0F, 12.0F, 4.0F, new CubeDeformation(0.0F)), PartPose.offset(-5.0F, -9.0F, 0.0F));
        robot.addOrReplaceChild("left_leg", CubeListBuilder.create().texOffs(0, 34).addBox(-2.0F, 0.0F, -2.0F, 4.0F, 10.0F, 4.0F, new CubeDeformation(0.0F)), PartPose.offset(3.0F, -10.0F, 0.0F));
        robot.addOrReplaceChild("right_leg", CubeListBuilder.create().texOffs(16, 34).addBox(-2.0F, 0.0F, -2.0F, 4.0F, 10.0F, 4.0F, new CubeDeformation(0.0F)), PartPose.offset(-3.0F, -10.0F, 0.0F));
        return LayerDefinition.create(mesh, 64, 64);
    }
    @Override public void setupAnim(RobotEntity e, float limbSwing, float limbSwingAmount, float ageInTicks, float netHeadYaw, float headPitch) {
        this.root().getAllParts().forEach(ModelPart::resetPose);
        this.head.yRot = Mth.clamp(netHeadYaw, -30.0F, 30.0F) * ((float) Math.PI / 180F); this.head.xRot = Mth.clamp(headPitch, -25.0F, 45.0F) * ((float) Math.PI / 180F);
        this.animateWalk(RobotAnimations.WALK, limbSwing, limbSwingAmount, 2f, 2.5f);
        this.animate(e.idleAnimationState, RobotAnimations.IDLE, ageInTicks, 1f); this.animate(e.attackAnimationState, RobotAnimations.ATTACK, ageInTicks, 1f); this.animate(e.danceAnimationState, RobotAnimations.DANCE, ageInTicks, 1f);
    }
    @Override public ModelPart root() { return root; }
}`,
    RobotAnimations: IMPORTS + `
public class RobotAnimations {
    static AnimationChannel.Interpolation LIN = AnimationChannel.Interpolations.LINEAR, CAT = AnimationChannel.Interpolations.CATMULLROM;
    public static final AnimationDefinition WALK = AnimationDefinition.Builder.withLength(1f).looping()
        .addAnimation("left_leg", new AnimationChannel(AnimationChannel.Targets.ROTATION, new Keyframe(0f, KeyframeAnimations.degreeVec(30f, 0f, 0f), AnimationChannel.Interpolations.LINEAR), new Keyframe(0.5f, KeyframeAnimations.degreeVec(-30f, 0f, 0f), AnimationChannel.Interpolations.LINEAR), new Keyframe(1f, KeyframeAnimations.degreeVec(30f, 0f, 0f), AnimationChannel.Interpolations.LINEAR)))
        .addAnimation("right_leg", new AnimationChannel(AnimationChannel.Targets.ROTATION, new Keyframe(0f, KeyframeAnimations.degreeVec(-30f, 0f, 0f), AnimationChannel.Interpolations.LINEAR), new Keyframe(0.5f, KeyframeAnimations.degreeVec(30f, 0f, 0f), AnimationChannel.Interpolations.LINEAR), new Keyframe(1f, KeyframeAnimations.degreeVec(-30f, 0f, 0f), AnimationChannel.Interpolations.LINEAR))).build();
    public static final AnimationDefinition IDLE = AnimationDefinition.Builder.withLength(2f).looping()
        .addAnimation("body", new AnimationChannel(AnimationChannel.Targets.POSITION, new Keyframe(0f, KeyframeAnimations.posVec(0f, 0f, 0f), AnimationChannel.Interpolations.CATMULLROM), new Keyframe(1f, KeyframeAnimations.posVec(0f, 0.5f, 0f), AnimationChannel.Interpolations.CATMULLROM), new Keyframe(2f, KeyframeAnimations.posVec(0f, 0f, 0f), AnimationChannel.Interpolations.CATMULLROM))).build();
    public static final AnimationDefinition ATTACK = AnimationDefinition.Builder.withLength(0.75f)
        .addAnimation("right_arm", new AnimationChannel(AnimationChannel.Targets.ROTATION, new Keyframe(0f, KeyframeAnimations.degreeVec(0f, 0f, 0f), AnimationChannel.Interpolations.LINEAR), new Keyframe(0.25f, KeyframeAnimations.degreeVec(-140f, 0f, 10f), AnimationChannel.Interpolations.CATMULLROM), new Keyframe(0.75f, KeyframeAnimations.degreeVec(0f, 0f, 0f), AnimationChannel.Interpolations.LINEAR)))
        .addAnimation("head", new AnimationChannel(AnimationChannel.Targets.SCALE, new Keyframe(0f, KeyframeAnimations.scaleVec(1f, 1f, 1f), AnimationChannel.Interpolations.LINEAR), new Keyframe(0.25f, KeyframeAnimations.scaleVec(1.2f, 1.2f, 1.2f), AnimationChannel.Interpolations.LINEAR), new Keyframe(0.75f, KeyframeAnimations.scaleVec(1f, 1f, 1f), AnimationChannel.Interpolations.LINEAR))).build();
    public static final AnimationDefinition DANCE = AnimationDefinition.Builder.withLength(1f).looping()
        .addAnimation("robot", new AnimationChannel(AnimationChannel.Targets.ROTATION, new Keyframe(0f, KeyframeAnimations.degreeVec(0f, 0f, 0f), AnimationChannel.Interpolations.LINEAR), new Keyframe(1f, KeyframeAnimations.degreeVec(0f, 360f, 0f), AnimationChannel.Interpolations.LINEAR))).build();
}`,
    RobotRenderer: IMPORTS + `
public class RobotRenderer extends MobRenderer<RobotEntity, RobotModel> {
    public RobotRenderer(EntityRendererProvider.Context c) { super(c, new RobotModel(c.bakeLayer(RobotModel.LAYER)), 0.5f); }
    @Override public ResourceLocation getTextureLocation(RobotEntity e) { return ModernMod.id("textures/entity/robot.png"); }
}`
};

// ---------------------------------------------------------------- files
const box = (origin, size, uv, extra) => Object.assign({ origin, size, uv }, extra);
const tiger = (k, id) => ({
    format_version: '1.12.0', 'minecraft:geometry': [{
        description: { identifier: 'geometry.' + id, texture_width: 64, texture_height: 64, visible_bounds_width: 3, visible_bounds_height: 2.5, visible_bounds_offset: [0, 0.75, 0] },
        bones: [
            { name: 'root', pivot: [0, 0, 0] },
            { name: 'body', parent: 'root', pivot: [0, 11 * k, 0], cubes: [box([-4 * k, 7 * k, -8 * k], [8 * k, 7 * k, 16 * k], [0, 0]), box([-1 * k, 14 * k, -5 * k], [2 * k, 1 * k, 10 * k], { north: { uv: [0, 40], uv_size: [2, 1] }, south: { uv: [2, 40], uv_size: [2, 1] }, up: { uv: [4, 40], uv_size: [2, 10] } }, { pivot: [0, 14 * k, 0], rotation: [5, 0, 0], inflate: 0.1 })] },
            { name: 'head', parent: 'body', pivot: [0, 12 * k, -8 * k], cubes: [box([-3 * k, 9 * k, -14 * k], [6 * k, 6 * k, 6 * k], [32, 0])], locators: { mouth: [0, 10 * k, -14 * k] } },
            { name: 'jaw', parent: 'head', pivot: [0, 10 * k, -9 * k], cubes: [box([-2 * k, 9 * k, -16 * k], [4 * k, 1 * k, 4 * k], [32, 14])] },
            { name: 'tail', parent: 'body', pivot: [0, 12 * k, 8 * k], rotation: [-30, 0, 0], cubes: [box([-1 * k, 11 * k, 8 * k], [2 * k, 2 * k, 10 * k], [0, 24])] },
            ...[['leg_front_left', 2, -6], ['leg_front_right', -4, -6], ['leg_back_left', 2, 4], ['leg_back_right', -4, 4]].map(([name, x, z], i) => ({ name, parent: 'root', pivot: [(x + 1) * k, 8 * k, (z + 1) * k], cubes: [box([x * k, 0, z * k], [2 * k, 8 * k, 2 * k], [24, 24], { mirror: i % 2 === 1 })] }))
        ]
    }]
});
const FILES = {
    'META-INF/neoforge.mods.toml': `modLoader="javafml"\nloaderVersion="[4,)"\nlicense="MIT"\n[[mods]]\nmodId="modernmod"\nversion="2.3.1"\ndisplayName="Modern Mod"\nauthors="Test Author"\ndescription='''\nTigers, wisps\nand robots.\n'''\n`,
    'assets/modernmod/geo/tiger.geo.json': tiger(1, 'tiger'), 'assets/modernmod/geo/tiger_cub.geo.json': tiger(0.75, 'tiger_cub'),
    'assets/modernmod/animations/tiger.animation.json': {
        format_version: '1.8.0', animations: {
            'animation.tiger.idle': { loop: true, animation_length: 2, bones: { tail: { rotation: { '0.0': { vector: [0, -10, 0] }, '1.0': { vector: [0, 10, 0], easing: 'easeInOutSine' }, '2.0': { vector: [0, -10, 0], easing: 'easeInOutSine' } } }, body: { scale: { '0.0': [1, 1, 1], '1.0': { vector: [1, 1.02, 1], easing: 'easeOutBack', easingArgs: [2] }, '2.0': [1, 1, 1] } } } },
            'animation.tiger.walk': { loop: true, animation_length: 1, bones: { leg_front_left: { rotation: ['Math.cos(query.anim_time * 360) * 30', 0, 0] }, leg_front_right: { rotation: ['Math.cos(query.anim_time * 360) * -30', 0, 0] }, leg_back_left: { rotation: ['Math.cos(query.anim_time * 360) * -30', 0, 0] }, leg_back_right: { rotation: ['Math.cos(query.anim_time * 360) * 30', 0, 0] } } },
            'animation.tiger.run': { loop: true, animation_length: 0.5, bones: { body: { position: { '0.0': [0, 0, 0], '0.25': { pre: { vector: [0, 2, 0] }, post: { vector: [0, 2, 0] }, lerp_mode: 'catmullrom' }, '0.5': [0, 0, 0] } } } },
            'animation.tiger.sit': { animation_length: 0.5, loop: 'hold_on_last_frame', bones: { body: { rotation: { '0.0': [0, 0, 0], '0.5': { vector: [-20, 0, 0], easing: 'easeOutQuad' } } } } },
            'animation.tiger.bite': { animation_length: 0.6, bones: { jaw: { rotation: { '0.0': [0, 0, 0], '0.2': { vector: [35, 0, 0], easing: 'easeInExpo' }, '0.4': { vector: [0, 0, 0], easing: 'easeOutBounce' } } }, missing_bone: { rotation: [10, 0, 0] } } },
            'animation.tiger.roar': { animation_length: 1.5, bones: { head: { rotation: { '0.0': [0, 0, 0], '0.5': [-25, 0, 0], '1.5': [0, 0, 0] } }, jaw: { rotation: { '0.0': [0, 0, 0], '0.5': { vector: [40, 0, 0], easing: 'step', easingArgs: [3] }, '1.5': [0, 0, 0] } } }, sound_effects: { '0.1': { effect: 'tiger_roar' } } }
        }
    },
    'assets/modernmod/geo/entity/wisp.geo.json': { format_version: '1.8.0', 'geometry.wisp': { texturewidth: 32, textureheight: 32, bones: [{ name: 'body', pivot: [0, 8, 0], cubes: [{ origin: [-3, 5, -3], size: [6, 6, 6], uv: [0, 0] }] }, { name: 'head', parent: 'body', pivot: [0, 11, 0], cubes: [{ origin: [-2, 11, -2], size: [4, 4, 4], uv: [0, 12] }] }] } },
    'assets/modernmod/animations/entity/wisp.animation.json': { format_version: '1.8.0', animations: { 'move.fly': { loop: true, animation_length: 1, bones: { body: { position: { '0.0': [0, 0, 0], '0.5': [0, 1, 0], '1.0': [0, 0, 0] } } } }, 'misc.idle': { loop: true, animation_length: 2, bones: { body: { rotation: { '0.0': [0, 0, 0], '2.0': [0, 360, 0] } } } } } },
    'assets/modernmod/lang/en_us.json': { 'entity.modernmod.tiger': 'Tiger', 'entity.modernmod.wisp': 'Will-o-Wisp', 'entity.modernmod.robot': 'Rusty Robot', 'item.modernmod.gear': 'Gear', 'item.modernmod.tiger_treat': 'Tiger Treat', 'item.modernmod.tiger_spawn_egg': 'Tiger Spawn Egg', 'block.modernmod.lamp': 'Brass Lamp' },
    'assets/modernmod/lang/de_de.json': { 'entity.modernmod.tiger': 'Tiger', 'entity.modernmod.robot': 'Rostiger Roboter', 'block.modernmod.lamp': 'Messinglampe' },
    'assets/modernmod/sounds.json': { tiger_roar: { subtitle: 'subtitles.tiger_roar', sounds: ['modernmod:tiger/roar1', { name: 'modernmod:tiger/roar2', volume: 0.8 }] } },
    'assets/modernmod/models/item/gear.json': { parent: 'minecraft:item/generated', textures: { layer0: 'modernmod:item/gear' } },
    'assets/modernmod/models/item/tiger_treat.json': { parent: 'minecraft:item/generated', textures: { layer0: 'modernmod:item/tiger_treat' } },
    'assets/modernmod/models/item/tiger_spawn_egg.json': { parent: 'minecraft:item/template_spawn_egg' },
    'assets/modernmod/models/item/lamp.json': { parent: 'modernmod:block/lamp' },
    'assets/modernmod/models/block/lamp.json': { textures: { all: 'modernmod:block/lamp', particle: '#all' }, elements: [{ from: [5, 0, 5], to: [11, 9, 13], faces: { north: { uv: [0, 0, 6, 9], texture: '#all' }, south: { uv: [0, 0, 6, 9], texture: '#all' }, east: { uv: [0, 0, 8, 9], texture: '#all' }, west: { uv: [0, 0, 8, 9], texture: '#all' }, up: { uv: [0, 0, 6, 8], texture: '#all' }, down: { uv: [0, 0, 6, 8], texture: '#all', cullface: 'down' } } }, { from: [6, 9, 7], to: [10, 11, 11], rotation: { origin: [8, 9, 9], axis: 'y', angle: 22.5 }, faces: { up: { texture: '#all' }, north: { texture: '#all' }, south: { texture: '#all' }, east: { texture: '#all' }, west: { texture: '#all' } } }] },
    'assets/modernmod/blockstates/lamp.json': { variants: { 'facing=north': { model: 'modernmod:block/lamp' }, 'facing=east': { model: 'modernmod:block/lamp', y: 90 }, 'facing=south': { model: 'modernmod:block/lamp', y: 180 }, 'facing=west': { model: 'modernmod:block/lamp', y: 270 } } },
    'data/modernmod/loot_table/entities/tiger.json': { type: 'minecraft:entity', pools: [{ rolls: 1, entries: [{ type: 'minecraft:item', name: 'minecraft:leather', functions: [{ function: 'minecraft:set_count', count: { type: 'minecraft:uniform', min: 0, max: 2 } }, { function: 'minecraft:enchanted_count_increase', enchantment: 'minecraft:looting', count: { min: 0, max: 1 } }] }] }] },
    'data/modernmod/loot_table/blocks/lamp.json': { type: 'minecraft:block', pools: [{ rolls: 1, entries: [{ type: 'minecraft:item', name: 'modernmod:lamp' }], conditions: [{ condition: 'minecraft:survives_explosion' }] }] },
    'data/modernmod/recipe/gear.json': { type: 'minecraft:crafting_shaped', category: 'misc', key: { '#': 'minecraft:iron_ingot', S: '#minecraft:planks' }, pattern: [' # ', '#S#', ' # '], result: { id: 'modernmod:gear', count: 2 } },
    'data/modernmod/recipe/lamp.json': { type: 'minecraft:crafting_shapeless', ingredients: [{ item: 'minecraft:torch' }, ['modernmod:gear', 'minecraft:gold_ingot']], result: { id: 'modernmod:lamp' } },
    'data/modernmod/recipe/tiger_treat.json': { type: 'minecraft:smelting', ingredient: 'minecraft:beef', result: { id: 'modernmod:tiger_treat' }, experience: 0.35, cookingtime: 200 },
    'data/modernmod/neoforge/biome_modifier/tiger_spawn.json': { type: 'neoforge:add_spawns', biomes: '#minecraft:is_jungle', spawners: { type: 'modernmod:tiger', weight: 9, minCount: 1, maxCount: 3 } },
    'data/modernmod/neoforge/biome_modifier/robot_spawn.json': { type: 'neoforge:add_spawns', biomes: ['minecraft:badlands', 'minecraft:desert'], spawners: [{ type: 'modernmod:robot', weight: 25, minCount: 1, maxCount: 1 }] }
};
const paint = (w, h, f) => Buffer.from(ModParser.encodePng(w, h, f));
const PICTURES = {
    'assets/modernmod/textures/entity/tiger/orange.png': () => paint(64, 64, (x, y) => (x % 5 === 0 ? [32, 21, 16, 255] : [232, 125, 30, 255])),
    'assets/modernmod/textures/entity/tiger/white.png': () => paint(64, 64, (x, y) => (x % 5 === 0 ? [60, 60, 70, 255] : [236, 236, 230, 255])),
    'assets/modernmod/textures/entity/tiger/shadow.png': () => paint(64, 64, (x, y) => (x % 5 === 0 ? [0, 0, 0, 255] : [50, 40, 70, 255])),
    ...Object.fromEntries(['orange', 'white', 'shadow'].map((n, i) => ['assets/modernmod/textures/entity/tiger/' + n + '_glowmask.png', () => paint(64, 64, (x, y) => (y >= 8 && y < 9 && x >= 39 && x < 43 ? [255, 220 - i * 60, 60, 255] : [0, 0, 0, 0]))])),
    'assets/modernmod/textures/entity/wisp.png': () => paint(32, 32, () => [120, 220, 255, 255]),
    'assets/modernmod/textures/entity/robot.png': () => paint(64, 64, (x, y) => [150 + (x * y) % 40, 90, 60, 255]),
    'assets/modernmod/textures/item/gear.png': () => paint(16, 16, (x, y) => (Math.hypot(x - 7.5, y - 7.5) < 6 ? [180, 150, 90, 255] : [0, 0, 0, 0])),
    'assets/modernmod/textures/item/tiger_treat.png': () => paint(16, 16, (x, y) => (Math.hypot(x - 7.5, y - 7.5) < 5 ? [190, 80, 60, 255] : [0, 0, 0, 0])),
    'assets/modernmod/textures/block/lamp.png': () => paint(16, 16, (x, y) => [230, 180, 60 + y * 8, 255])
};

async function main() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modern-mod-'));
    const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
    const list = [];
    for (const line of STUBS) {
        const at = line.indexOf(': '), name = line.slice(0, at), rest = line.slice(at + 2), bar = rest.indexOf('|');
        const pack = name.split('.').slice(0, -1).join('.');
        list.push(write(path.join(dir, 'stubs', ...name.split('.')) + '.java', 'package ' + pack + ';\n' + rest.slice(0, bar) + '{ ' + rest.slice(bar + 1) + ' }\n'));
    }
    for (const [name, text] of Object.entries(SOURCES)) list.push(write(path.join(dir, 'src', 'com', 'example', 'modern', name + '.java'), 'package com.example.modern;\n' + text));
    const javac = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'javac') : 'javac';
    const args = write(path.join(dir, 'files.txt'), list.map(f => '"' + f.replace(/\\/g, '/') + '"').join('\n'));
    execFileSync(javac, ['-nowarn', '-Xlint:none', '-proc:none', '--release', '21', '-d', path.join(dir, 'out'), '@' + args], { stdio: 'inherit' });
    const zip = new JSZip(), date = new Date('2025-01-01T00:00:00Z');
    const classes = path.join(dir, 'out', 'com', 'example', 'modern');
    for (const f of fs.readdirSync(classes)) zip.file('com/example/modern/' + f, fs.readFileSync(path.join(classes, f)), { date });
    for (const [f, v] of Object.entries(FILES)) zip.file(f, typeof v === 'string' ? v : JSON.stringify(v), { date });
    for (const [f, v] of Object.entries(PICTURES)) zip.file(f, v(), { date });
    for (const n of ['roar1', 'roar2']) zip.file('assets/modernmod/sounds/tiger/' + n + '.ogg', Buffer.from('OggS' + n), { date });
    const out = path.join(__dirname, 'modern-mod.jar');
    fs.writeFileSync(out, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
    fs.rmSync(dir, { recursive: true, force: true });
    console.log('wrote ' + out + ' (' + fs.statSync(out).size + ' bytes)');
}
main().catch(e => { console.error(e.message); process.exit(1); });
