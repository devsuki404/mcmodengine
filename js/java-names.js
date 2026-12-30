/**
 * Readable names for the obfuscated ones in released mods.
 *
 *   Forge 1.17 - 1.20.4   m_104227_ / f_104203_      (SRG)
 *   Forge 1.7 - 1.16      func_78793_a / field_78795_f (MCP-SRG), and MCP class names
 *   Fabric                class_630 / method_2851 / field_3654 (intermediary)
 *   NeoForge, 26.x        already readable
 *
 * Everything is mapped to the official (Mojang) names, so the rest of the converter only knows one vocabulary.
 * Names that are missing here stay as they are; the interpreter then treats the call as unknown.
 */
/* global JavaConstants */
const JavaNames = (() => {
    const CONSTANTS = () => (typeof module !== 'undefined' && module.exports ? require('./java-constants.js').JavaConstants : JavaConstants);
    const unpack = lines => {
        const out = new Map();
        for (const line of lines) for (const pair of line.trim().split(/\s+/)) { const i = pair.indexOf('='); if (i > 0) out.set(pair.slice(0, i), pair.slice(i + 1)); }
        return out;
    };

    // ------------------------------------------------------------------ Forge 1.17+ (number -> name)
    const SRG_METHODS = unpack([
        '123023=key 142225=getBaseClass',
        '137469=make 137537=make 143821=memoize 143827=memoize 137550=getMillis',
        '41053=byId 41057=byName 41060=getId 41065=getName 7912=getSerializedName',
        '6299=getBuffer 91290=getEntityRenderDispatcher 91291=getItemRenderer 234586=getItemInHandRenderer 269530=renderItem 269128=renderStatic 114382=getRenderer 110912=renderSingleBlock 173215=create 5752=endVertex 6922=render',
        '183503=level 142538=blockPosition 142469=getBoundingBox 21187=getRandom 142480=getOwner 142581=getLastHurtByMob 82507=get 43725=getLevel 8083=getClickedPos 8125=getHorizontalDirection 7898=canSurvive',
        '110470=entityTranslucentCull 110443=entityCutoutNoCull 184655=inverseLerp 184637=map 216283=randomBetween 110476=entitySmoothCutout 5940=getShape 7417=updateShape 5573=getStateForPlacement 43719=getClickedFace 7820=getNearestLookingDirection 6232=getNearestLookingDirections 7926=createBlockStateDefinition 7514=getRenderShape 6843=rotate 6943=mirror 5939=getCollisionShape 7455=randomTick 213898=randomTick 6724=isRandomlyTicking',
        '6037=createNavigation 6063=isPushedByFluid 7292=addEffect 6164=getUseAnimation 8105=getUseDuration 7203=use 6225=useOn',
        '14418=getA 14419=getB 5446=getDisplayName 5448=getTarget 5452=getHeightmapPos 5456=asItem 5478=getTextureLocation 5484=relative 5496=playSound 5523=shouldRender',
        '5552=spawnAtLocation 5592=getDeathSound 5594=playSound 5602=setOwner 5607=headParts 5608=bodyParts 5610=getWalkTargetValue 5616=setYHeadRot',
        '5618=setYBodyRot 5634=heal 5647=getTeam 5737=getMainArm 5776=isClientSide 5791=isSuppressingSlidingDownLadder 5792=getMaxSpawnClusterSize',
        '5803=isSleeping 5810=stopUsingItem 5829=canBeCollidedWith 5830=isInWall 5833=isSpectator 5834=markHurt 5842=isUnderWater 5907=dropEquipment',
        '5912=isAggressive 5922=finishUsingItem 5936=isShaking 5968=getOutputSignal 5993=awardKillScore 5997=push 6021=teleportTo 6034=setPos 6038=removeVehicle',
        '6040=canBreatheUnderwater 6047=isCrouching 6048=getPassengersRidingOffset 6056=getMaxFallDistance 6060=isOnFire 6062=getMaxAirSupply',
        '6067=isVisuallySwimming 6069=isSwimming 6071=mobInteract 6074=kill 6075=baseTick 6080=getYHeadRot 6082=getName 6083=rideTick 6084=isAlive',
        '6086=getBlockLightLevel 6094=isPushable 6095=getType 6096=interact 6100=getVoicePitch 6107=isImmobile 6109=isControlledByLocalInstance 6113=getSpeed',
        '6117=isUsingItem 6118=getJumpPower 6119=tickLeash 6121=getSoundVolume 6134=getScale 6135=jumpFromGround 6138=pushEntities 6144=isShiftKeyDown',
        '6147=onClimbable 6153=tickDeath 6162=isBaby 6167=getHandSlots 6195=parts 6210=refreshDimensions 6220=readyForShearing 6230=getRepairIngredient',
        '6240=playerDestroy 6254=isSaddled 6269=playSound 6282=getRepairIngredient 6336=getMobType 6342=isStableDestination 6374=getMotionDirection',
        '6425=getFluidState 6441=getFlipDegrees 6452=stopSeenByPlayer 6457=startSeenByPlayer 6469=hurt 6494=render 6512=shouldShowName 6518=finalizeSpawn',
        '6570=createPath 6593=setCustomName 6601=getEnchantmentValue 6604=getLevel 6609=getUses 6624=getSpeed 6625=below 6630=above 6631=getAttackDamageBonus',
        '6646=getEnchantmentValue 6649=getKnockbackResistance 6651=getToughness 6667=die 6672=startUsingItem 6673=isInvulnerableTo 6674=swing',
        '6677=playHurtSound 6686=shoot 6688=getControllingPassenger 6703=setLastHurtByMob 6710=setTarget 6749=giveExperienceLevels 6779=canAttack',
        '6784=getRemainingPersistentAngerTime 6785=removeWhenFarAway 6839=prepareMobModel 6842=setInvisible 6844=getItemBySlot 6853=setOnGround',
        '6858=setSprinting 6862=setJumping 6863=setBaby 6872=saveToBucketTag 6898=isFood 6930=getBob 6972=getDimensions 6973=setupAnim 7023=travel 7094=z',
        '7096=x 7098=y 7105=setTame 7132=canJump 7200=getModel 7225=getRenderType 7301=canBeAffected 7306=is 7307=isAlliedTo 7310=canAddPassenger 7324=doPush',
        '7327=doHurtTarget 7334=push 7337=canCollideWith 7344=getEquipSound 7350=onSyncedDataUpdated 7355=playStepSound 7366=getDefenseForType',
        '7378=readAdditionalSaveData 7380=addAdditionalSaveData 7392=render 7398=getRopeHoldPosition 7431=getDismountPoses 7472=dropCustomDeathLoot 7494=above',
        '7495=below 7500=isCreative 7505=getEquipmentSlot 7515=getAmbientSound 7523=setupRotations 7546=scale 7581=pickUpItem 7582=getDefaultLootTable',
        '7618=lookAt 7625=dropFromLootTable 7639=getEntity 7640=getDirectEntity 7654=getServer 7655=getUsedItemHand 7678=moveTo 7695=renderToBuffer',
        '7702=getBlockEntity 7731=setBlock 7755=getName 7770=getCustomName 7822=handleEntityEvent 7840=checkFallDamage 7864=createPath',
        '7870=setRemainingPersistentAngerTime 7880=onLeashDistance 7910=setSpeed 7918=offset 7966=mayInteract 7967=addFreshEntity 7975=getHurtSound',
        '7976=fillCrashReportCategory 7998=startRiding 8009=setAllVisible 8023=requiresCustomPersistence 8024=customServerAiStep 8032=playAmbientSound',
        '8055=getBlockState 8061=setItemSlot 8077=hasCustomName 8085=getMaxHeadYRot 8097=defineSynchedData 8099=registerGoals 8100=getAmbientSoundInterval',
        '8107=aiStep 8119=tick 8127=stopRiding 9236=level 14008=clamp 14031=sin 14033=equal 14036=clamp 14045=clamp 14068=nextFloat 14072=nextInt',
        '14085=clampedLerp 14089=cos 14091=positiveModulo 14100=positiveModulo 14107=floor 14109=positiveModulo 14112=inverseLerp 14116=sqrt',
        '14118=degreesDifference 14121=approach 14136=atan2 14139=lerp 14143=floor 14144=square 14145=degreesDifferenceAbs 14148=approachDegrees 14154=abs',
        '14156=triangleWave 14163=ceillog2 14165=ceil 14167=ceil 14175=wrapDegrees 14177=wrapDegrees 14179=lerp 14184=frac 14187=frac 14189=rotLerp',
        '14193=fastInvSqrt 14205=sign 14207=square 19385=getMsgId 19544=getEffect 19557=getDuration 19564=getAmplifier 19877=unRide 19879=getId 19890=absMoveTo',
        '19920=moveRelative 19956=positionRider 19970=doEnchantDamageEffects 19983=spawnAtLocation 19998=spawnAtLocation 20011=setBoundingBox 20067=isSilent',
        '20068=isNoGravity 20069=isInWater 20070=isInWaterOrRain 20071=isInWaterRainOrBubble 20072=isInWaterOrBubble 20075=getBlockStateOn',
        '20076=spawnSprintParticle 20077=isInLava 20078=getEncodeId 20086=saveAsPassenger 20088=getEntityData 20089=getPose 20090=reapplyPosition',
        '20091=setPortalCooldown 20094=getRemainingFireTicks 20095=clearFire 20096=onGround 20097=getOnPos 20098=getBlockJumpFactor 20101=checkInsideBlocks',
        '20124=setPose 20142=isSprinting 20145=isInvisible 20146=getAirSupply 20148=getUUID 20153=ejectPassengers 20154=getLookAngle 20159=isPassenger',
        '20160=isVehicle 20163=isDiscrete 20177=isInvisibleTo 20182=position 20183=blockPosition 20184=getDeltaMovement 20185=getX 20186=getY 20188=getEyeY',
        '20189=getZ 20191=getBoundingBox 20192=getEyeHeight 20197=getPassengers 20201=getRootVehicle 20202=getVehicle 20205=getBbWidth 20206=getBbHeight',
        '20223=save 20227=getY 20236=getEyeHeight 20238=distanceToSqr 20240=saveWithoutId 20242=setNoGravity 20252=getViewVector 20254=setSecondsOnFire',
        '20256=setDeltaMovement 20258=load 20270=distanceTo 20272=collide 20275=distanceToSqr 20280=distanceToSqr 20299=getEyePosition 20301=setAirSupply',
        '20310=hasPermissions 20324=teleportToWithTicket 20329=startRiding 20334=setDeltaMovement 20348=addPassenger 20351=removePassenger 20359=copyPosition',
        '20361=restoreFrom 20363=hasPassenger 20365=isPassengerOfSameVehicle 20388=scale 20395=scalable 20398=fixed 20592=spawn 20615=create',
        '20675=getDescriptionId 20680=getDimensions 20698=noSummon 20699=sized 20702=clientTrackingRange 20704=of 20710=createNothing 20712=build',
        '20714=immuneTo 20716=noSave 20717=updateInterval 20719=fireImmune 20720=canSpawnFarFromPlayer 20828=getOpposite 20968=getVisibilityPercent',
        '21008=setItemInHand 21023=hasEffect 21051=getAttribute 21053=onItemPickup 21120=getItemInHand 21133=getAttributeValue 21153=setHealth',
        '21166=broadcastBreakEvent 21172=getAttributeBaseValue 21183=createLivingAttributes 21185=removeSoulSpeed 21186=tryAddSoulSpeed 21188=getLastHurtByMob',
        '21190=broadcastBreakEvent 21195=removeEffect 21203=updateSwingTime 21204=getAttributes 21205=getMainHandItem 21206=getOffhandItem',
        '21209=isAutoSpinAttack 21211=getUseItem 21213=getLastHurtByMobTimestamp 21214=getLastHurtMob 21215=getLastHurtMobTimestamp 21216=getNoActionTime',
        '21220=getActiveEffects 21221=getActiveEffectsMap 21223=getHealth 21224=isDeadOrDying 21226=dropExperience 21229=playBlockFallSound 21230=getArmorValue',
        '21232=getKillCredit 21233=getMaxHealth 21252=getTicksUsingItem 21254=isBlocking 21255=isFallFlying 21256=getFallFlyingTicks 21259=getBedOrientation',
        '21270=getLocalBoundsForPose 21324=getAttackAnim 21335=setLastHurtMob 21373=spawnAnim 21376=rotlerp 21391=lookAt 21406=convertTo',
        '21439=getPathfindingMalus 21441=setPathfindingMalus 21444=isWithinRestriction 21446=restrictTo 21455=dropLeash 21515=isEffectiveAi',
        '21519=getEquipmentDropChance 21523=isLeashed 21524=getLeashHolder 21525=isNoAi 21526=isLeftHanded 21528=restoreLeashFromSave',
        '21530=setPersistenceRequired 21534=getRestrictCenter 21536=hasRestriction 21552=createMobAttributes 21561=setAggressive 21563=getLookControl',
        '21564=setZza 21566=getMoveControl 21567=setYya 21570=setXxa 21573=getNavigation 21660=isAngry 21662=stopBeingAngry 21692=getWalkTargetValue',
        '21805=getOwnerUUID 21816=setOwnerUUID 21824=isTame 21825=isInSittingPose 21827=isOrderedToSit 21828=tame 21830=isOwnedBy 21839=setOrderedToSit',
        '22244=builder 22265=build 22266=add 22268=add 24991=rotlerp 25352=addGoal 25355=disableControlFlag 25360=setControlFlag 25363=removeGoal',
        '25374=enableControlFlag 26070=setTarget 26150=canAttack 26529=setMaxVisitedNodesMultiplier 26536=moveTo 26566=resetMaxVisitedNodesMultiplier',
        '26570=getPath 26571=isDone 26572=isInProgress 26573=stop 26575=getNodeEvaluator 27487=fromBucket 27497=setFromBucket 27563=spawnChildFromBreeding',
        '27592=getLoveCause 27593=isInLove 27594=resetLove 27595=setInLove 27601=setInLoveTime 27635=createAnimalAttributes 28282=getBucketItemStack',
        '29443=isFlying 30232=ageBoundaryReached 33035=createMonsterAttributes 36157=interactOn 36176=drop 36321=stopFallFlying 36335=getCooldowns',
        '36341=isSecondaryUseActive 36356=addItem 36384=disableShield 36399=causeFoodExhaustion 36403=getAttackStrengthScale 36767=setPierceLevel 38757=meat',
        '38758=saturationMod 38760=nutrition 38762=effect 38765=alwaysEat 38766=fast 38767=build 40402=getEquipmentSlot 41465=canBeDepleted 41472=isEdible',
        '41473=getFoodProperties 41486=fireResistant 41487=stacksTo 41489=food 41491=tab 41495=craftRemainder 41497=rarity 41499=defaultDurability',
        '41503=durability 41613=getCount 41614=isEdible 41619=isEmpty 41622=hurtAndBreak 41638=getAttributeModifiers 41647=interactLivingEntity',
        '41656=isSameItem 41698=getOrCreateTagElement 41700=addTagElement 41712=of 41720=getItem 41721=setDamageValue 41728=matches 41737=getTagElement',
        '41739=save 41741=getMaxStackSize 41751=setTag 41763=isDamageableItem 41764=setCount 41773=getDamageValue 41774=shrink 41776=getMaxDamage 41777=copy',
        '5790=onHitEntity 6532=onHit 8060=onHitBlock 36781=setBaseDamage 36789=getBaseDamage 46511=explode 46518=explode 254849=explode 255391=explode 254951=explode 255278=explode',
        '7881=getDefaultItem 83144=block 83040=empty 83048=box 83064=create 83110=or 83124=or 83113=join 83148=joinUnoptimized 83216=move 83296=optimize 83281=isEmpty 83286=forAllBoxes 83299=toAabbs 83215=bounds 61143=getValue 61124=setValue 203565=is 203656=is 203439=unwrap 203543=unwrapKey 203334=value 203373=is 203425=is 203616=tags 203882=create 204117=is 220167=is 46468=getDayTime 46461=isDay 46462=isNight 5776=isClientSide',
        '41782=hasTag 41783=getTag 41784=getOrCreateTag 41790=hasFoil 43908=getItems 43927=of 43929=of 43947=isEmpty 45517=getBrightness 45756=noCollision',
        '45976=getEntitiesOfClass 46003=getPlayerByUUID 46467=getGameTime 46471=isRaining 46472=dimension 46597=setBlockAndUpdate 46672=updateNeighborsAt',
        '46717=updateNeighbourForOutputSignal 46749=isLoaded 46791=getDifficulty 46796=levelEvent 46801=isWaterAt 46859=isEmptyBlock 46942=getTimeOfDay',
        '46961=destroyBlock 49796=box 49966=defaultBlockState 52307=isMaxAge 56778=getHitSound 60647=isPathfindable 60710=canSurvive 60713=is 60734=getBlock',
        '60768=getOcclusionShape 60783=isFaceSturdy 60795=isAir 60815=canOcclude 60816=getBlockSupportShape 60819=getFluidState 60828=isSuffocating',
        '60838=isCollisionShapeFullBlock 60910=noCollission 60911=friction 60913=strength 60916=dropsLike 60918=sound 60922=isValidSpawn',
        '60924=isRedstoneConductor 60926=copy 60939=of 60941=of 60944=of 60953=lightLevel 60955=noOcclusion 60956=speedFactor 60960=isSuffocating',
        '60966=instabreak 60967=jumpFactor 60971=isViewBlocking 60977=randomTicks 60978=strength 60982=hasPostProcess 60988=dynamicShape',
        '110478=waterMask 49959=registerDefaultState 49965=getStateDefinition 61090=any 61104=add 61465=create 61631=create 61587=create',
        '60991=emissiveRendering 60993=noLootTable 60996=air 60999=requiresCorrectToolForDrops 61124=setValue 61143=getValue 82490=scale 82492=subtract',
        '82509=closerThan 82512=atCenterOf 82514=upFromBottomCenterOf 82520=add 82524=yRot 82526=dot 82528=atLowerCornerOf 82531=distanceToSqr',
        '82539=atBottomCenterOf 82541=normalize 82546=subtract 82549=add 82553=length 82554=distanceTo 82556=lengthSqr 82557=distanceToSqr 85836=pushPose',
        '85837=translate 85841=scale 85849=popPose 85850=last 91087=getInstance 91314=shouldEntityAppearGlowing 103119=renderType 104227=setPos',
        '104299=translateAndRotate 104301=render 104306=render 104315=copyFrom 110431=armorCutoutNoCull 110446=entitySolid 110452=entityCutout',
        '110454=entityTranslucent 110458=entityCutoutNoCull 110464=entityCutoutNoCullZOffset 110466=translucent 110467=itemEntityTranslucentCull',
        '110473=entityTranslucent 110488=eyes 110491=outline 110502=lightning 115326=addLayer 115338=getOverlayCoords 117386=getParentModel 121878=asLong',
        '121945=relative 121955=offset 121996=subtract 122012=north 122019=south 122022=of 122024=west 122029=east 122032=mutable 122366=getNearest',
        '122376=from3DDataValue 122382=orderedByNearest 122411=get3DDataValue 122424=getOpposite 122427=getClockWise 122428=getCounterClockWise 122429=getStepX',
        '122430=getStepY 122431=getStepZ 122434=getAxis 122435=toYRot 122436=getNormal 122780=withSize 122961=register 123331=distSqr 123341=getX 123342=getY',
        '123343=getZ 128342=getUUID 128344=putByte 128347=putDouble 128350=putFloat 128359=putString 128362=putUUID 128365=put 128379=putBoolean 128403=hasUUID',
        '128405=putInt 128425=contains 128437=getList 128441=contains 128445=getByte 128451=getInt 128456=isEmpty 128457=getFloat 128459=getDouble',
        '128461=getString 128469=getCompound 128471=getBoolean 128473=remove 135353=defineId 135370=get 135372=define 135381=set 135815=getPath 135820=tryParse',
        '135827=getNamespace 141937=getMinBuildHeight 141947=stepOn 142075=usePlayerItem 142109=root 142340=getPickResult 142346=gameEvent',
        '142582=hasLineOfSight 142606=getBreedOffspring 142687=remove 144851=clampedMap 144914=map 144920=clampedLerp 146762=setAge 146764=getAge',
        '146850=gameEvent 146870=discard 146884=setPos 146890=isFullyFrozen 146892=getEyePosition 146895=getFirstPassenger 146900=getFeetBlockState',
        '146908=getYRot 146909=getXRot 146917=setTicksFrozen 146922=setYRot 146926=setXRot 147240=knockback 150109=getInventory 150110=getAbilities 150930=is',
        '150942=isSameItemSameTags 151558=getMaxBuildHeight 155954=destroyTime 155956=explosionResistance 165924=horizontalDistance',
        '165925=horizontalDistanceSqr 170681=createMesh 170864=createBodyMesh 171103=bakeLayer 171308=storePose 171322=loadPose 171324=getChild',
        '171327=setRotation 171331=getAllParts 171419=offset 171423=offsetAndRotation 171430=rotation 171469=extend 171471=extend 171480=mirror 171481=addBox',
        '171488=addBox 171496=addBox 171506=addBox 171514=texOffs 171517=addBox 171525=addBox 171534=addBox 171544=addBox 171555=mirror 171558=create',
        '171564=bakeRoot 171565=create 171576=getRoot 171597=getChild 171599=addOrReplaceChild 174023=bakeLayer 174025=getItemRenderer',
        '174026=getResourceManager 174027=getModelSet 174036=register 184631=clampedMap 186209=isBrightEnoughToSpawn 188499=nextBoolean 188500=nextDouble',
        '188501=nextFloat 188503=nextInt 188583=nextGaussian 194579=register 204029=isEyeInFluid 204036=getFluidHeight 204117=is 204132=of 204336=is',
        '205999=register 213877=isRemoved 213945=populateDefaultEquipmentSlots 214293=tryBuild 216267=nextFloat 216271=nextInt 216327=create',
        '216339=nextInt 216971=updateTime 216973=stop 216974=updateTime 216977=start 216979=ifStarted 216981=getAccumulatedTime 216982=startIfStopped',
        '216984=isStarted 216990=playSound 217003=hasPose 217043=getRandom 217057=checkMobSpawnRules 219009=isDarkEnoughToSpawn 220157=hurt',
        '222967=spawnAfterBreak 222979=offsetType 231075=relative 232274=looping 232275=withLength 232279=addAnimation 232282=build 232298=scaleVec',
        '232302=posVec 232319=animate 232331=degreeVec 233381=animate 233385=animate 233393=getAnyDescendantWithName 233560=setInitialPose 233562=hasChild',
        '233564=offsetPos 233566=getInitialPose 233567=offsetRotation 233569=resetPose 233570=offsetScale 234335=entityTranslucentEmissive',
        '234338=entityTranslucentEmissive 235672=getRandom 245894=getLeashOffset 246184=animateWhen 246208=withPrefix 246721=noParticlesOnBreak',
        '246843=requiredFeatures 247087=canBeReplaced 252781=mulPose 252854=offsetPos 252880=translate 252899=offsetRotation 252961=rotation 252989=saveCollection',
        '253004=scaleVec 253072=offsetScale 253075=getRotation 253126=posVec 253186=degreeVec 262394=hasCustomSound 262824=createVariableRangeEvent',
        '262856=createFixedRangeEvent 266330=withSuffix 266425=getDurabilityForType 267566=update 267590=position 267651=calculateEntityAnimation 267711=speed',
        '267731=speed 267756=position 267799=animateWalk 269323=getOwner 269533=is 274367=setMaxUpStep 274498=tickRidden 276867=hasNeighborSignal',
        '278166=pushReaction 278183=ignitedByLava 280170=replaceable 280296=isSolid 280574=forceSolidOff 280606=forceSolidOn 284180=mapColor 284268=mapColor',
        '284310=of 284535=setLevel 288214=applyStatic'
    ]);
    const SRG_FIELDS = unpack([
        '19796=random 20890=dead 103374=leftSleeve 103375=rightSleeve 103376=leftPants 103377=rightPants 103378=jacket 171162=PLAYER 171166=PLAYER_SLIM 49792=stateDefinition 61372=FACING 61374=HORIZONTAL_FACING',
        '257033=ITEM 256975=BLOCK 256780=ENTITY_TYPE 256894=SOUND_EVENT',
        '11678=ARMOR_EQUIP_LEATHER 11680=ARMOR_EQUIP_TURTLE 11688=AXE_STRIP 11689=AMBIENT_CAVE 11695=BEEHIVE_ENTER 11696=BEEHIVE_EXIT 11752=CHICKEN_EGG',
        '11754=CHICKEN_STEP 11759=COD_DEATH 11760=COD_FLOP 11761=COD_HURT 11770=BOTTLE_FILL 11779=BUCKET_EMPTY_FISH 11782=BUCKET_FILL_FISH 11788=CAT_EAT',
        '11801=DOLPHIN_ATTACK 11803=DOLPHIN_EAT 11805=DOLPHIN_JUMP 11811=DONKEY_CHEST 11821=DROWNED_SHOOT 11834=COW_STEP 11839=CROP_PLANTED',
        '11841=CROSSBOW_LOADING_END 11842=CROSSBOW_LOADING_MIDDLE 11852=ENDERMAN_TELEPORT 11877=EGG_THROW 11897=ENDER_EYE_DEATH 11912=GENERIC_EAT',
        '11913=GENERIC_EXPLODE 11917=GENERIC_SPLASH 11918=GENERIC_SWIM 11928=FIREWORK_ROCKET_BLAST 11929=FIREWORK_ROCKET_BLAST_FAR 11938=FISH_SWIM',
        '11947=FOX_EAT 11970=HONEY_DRINK 11976=HORSE_EAT 11983=GLASS_BREAK 12018=ITEM_BREAK 12032=LAVA_POP 12098=LLAMA_SPIT 12100=LLAMA_SWAG 12132=FUNGUS_PLACE',
        '12181=PANDA_EAT 12190=PARROT_EAT 12201=NETHERITE_BLOCK_HIT 12321=PLAYER_BURP 12331=SAND_BREAK 12344=SHEEP_SHEAR 12347=SHIELD_BREAK',
        '12382=SKELETON_SHOOT 12383=SKELETON_STEP 12441=SQUID_SQUIRT 12465=STRIDER_EAT 12470=SLIME_SQUISH_SMALL 12474=SNOW_BREAK 12482=SNOW_PLACE',
        '12486=TURTLE_LAY_EGG 12533=TURTLE_EGG_BREAK 12534=TURTLE_EGG_CRACK 12535=TURTLE_EGG_HATCH 12553=WITCH_THROW 12604=ZOMBIE_DESTROY_EGG 13029=SAND',
        '13035=LEAVES 13039=FENCES 13047=ICE 13062=BASE_STONE_NETHER 13087=CAMPFIRES 13103=DOORS 13106=LOGS 13131=WATER 13132=LAVA 13137=SAND 13143=LEAVES',
        '13149=FLOWERS 13156=FISHES 13167=WOOL 13994=SQRT_OF_TWO 19591=SLOW_FALLING 19596=MOVEMENT_SPEED 19597=MOVEMENT_SLOWDOWN 19600=DAMAGE_BOOST',
        '36698=baseDamage 256913=ITEM 256939=ENTITY_TYPE 256747=BLOCK',
        '19604=CONFUSION 19605=REGENERATION 19607=FIRE_RESISTANCE 19608=WATER_BREATHING 19609=INVISIBILITY 19610=BLINDNESS 19613=WEAKNESS 19614=POISON',
        '19615=WITHER 19619=GLOWING 19620=LEVITATION 19787=walkDist 19789=fallDistance 19790=xOld 19791=yOld 19792=zOld 19794=noPhysics 19797=tickCount',
        '19804=entityData 19812=hasImpulse 19850=blocksBuilding 19851=boardingCooldown 19853=level 19854=xo 19855=yo 19856=zo 19859=yRotO 19860=xRotO',
        '19861=onGround 19862=horizontalCollision 19863=verticalCollision 20377=width 20378=height 20402=ENTITY_STILL_ALIVE 20406=NO_CREATIVE_OR_SPECTATOR',
        '20408=NO_SPECTATORS 20456=HOGLIN 20480=SQUID 20494=WANDERING_TRADER 20521=SHULKER 20532=PLAYER 20562=DROWNED 20565=ENDER_DRAGON 20883=yBodyRot',
        '20884=yBodyRotO 20885=yHeadRot 20886=yHeadRotO 20888=lastHurtByPlayer 20889=lastHurtByPlayerTime 20896=rotOffs 20899=jumping 20900=xxa 20901=yya',
        '20902=zza 20911=swinging 20913=swingTime 20916=hurtTime 20919=deathTime 20920=oAttackAnim 20921=attackAnim 20923=animationSpeedOld',
        '20924=animationSpeed 20925=animationPosition 21342=moveControl 21344=navigation 21345=goalSelector 21346=targetSelector 21359=leashInfoTag',
        '21363=ambientSoundTime 21364=xpReward 21365=lookControl 21641=UNDEAD 21642=ARTHROPOD 21644=WATER 22276=MAX_HEALTH 22277=FOLLOW_RANGE',
        '22278=KNOCKBACK_RESISTANCE 22279=MOVEMENT_SPEED 22280=FLYING_SPEED 22281=ATTACK_DAMAGE 22282=ATTACK_KNOCKBACK 22283=ATTACK_SPEED 22284=ARMOR',
        '22285=ARMOR_TOUGHNESS 24897=jump 24975=wantedX 24977=wantedZ 24978=speedModifier 25016=toAvoid 25113=animal 25114=level 25115=partner 25726=wantedX',
        '25727=wantedY 25728=wantedZ 25924=mob 26050=target 41583=EMPTY 41826=JUNGLE_SAPLING 41827=ACACIA_SAPLING 41828=DARK_OAK_SAPLING 41830=SAND 41852=AIR',
        '41867=SEAGRASS 41868=SEA_PICKLE 41899=JUNGLE_LEAVES 41902=SPONGE 41903=WET_SPONGE 41979=SNOW 42129=HAY_BLOCK 42130=WHITE_CARPET 42131=ORANGE_CARPET',
        '42132=MAGENTA_CARPET 42133=LIGHT_BLUE_CARPET 42134=YELLOW_CARPET 42135=LIME_CARPET 42136=PINK_CARPET 42137=GRAY_CARPET 42138=LIGHT_GRAY_CARPET',
        '42139=CYAN_CARPET 42140=PURPLE_CARPET 42141=BLUE_CARPET 42142=BROWN_CARPET 42143=GREEN_CARPET 42197=RED_CARPET 42198=BLACK_CARPET 42398=STICK',
        '42405=WHEAT 42410=APPLE 42411=BOW 42446=BUCKET 42447=WATER_BUCKET 42448=LAVA_BUCKET 42450=SADDLE 42451=REDSTONE 42454=LEATHER 42485=PORKCHOP',
        '42486=COOKED_PORKCHOP 42499=BONE_MEAL 42500=BONE 42518=SLIME_BALL 42525=GLOWSTONE_DUST 42527=SALMON 42533=COCOA_BEANS 42545=ENDER_EYE 42573=FILLED_MAP',
        '42581=CHICKEN 42582=COOKED_CHICKEN 42583=ROTTEN_FLESH 42589=POTION 42590=GLASS_BOTTLE 42594=COBBLESTONE 42616=EMERALD 42618=FLOWER_POT 42619=CARROT',
        '42656=NAME_TAG 42675=POISONOUS_POTATO 42676=MAP 42713=TRIDENT 42714=PHANTOM_MEMBRANE 42730=CHORUS_FRUIT 42736=SPLASH_POTION 42739=LINGERING_POTION',
        '42748=SHULKER_SHELL 42784=HONEYCOMB 42799=OAK_SAPLING 42800=SPRUCE_SAPLING 42801=BIRCH_SAPLING 43584=POISON 43590=STRENGTH 43599=WATER 43602=AWKWARD',
        '43614=STRONG_SWIFTNESS 43901=EMPTY 44962=MENDING 44974=FROST_WALKER 44985=SILK_TOUCH 44986=UNBREAKING 44987=BLOCK_FORTUNE 46427=RESOURCE_KEY_CODEC',
        '46428=OVERWORLD 46429=NETHER 46441=random 46443=isClientSide 48172=DEEP_FROZEN_OCEAN 48211=FROZEN_OCEAN 48215=MUSHROOM_FIELDS 49990=WATER 49991=LAVA',
        '49992=SAND 49993=RED_SAND 50016=AIR 50050=OAK_LEAVES 50051=SPRUCE_LEAVES 50052=BIRCH_LEAVES 50053=JUNGLE_LEAVES 50054=ACACIA_LEAVES',
        '50055=DARK_OAK_LEAVES 50072=BROWN_MUSHROOM 50073=RED_MUSHROOM 50087=CHEST 50125=SNOW 50126=ICE 50127=SNOW_BLOCK 50131=JUKEBOX 50191=VINE',
        '50195=MYCELIUM 50258=END_PORTAL_FRAME 50273=BEACON 50440=GRASS_BLOCK 50449=FROSTED_ICE 50450=MAGMA_BLOCK 50489=END_ROD 50493=DIRT 50546=COARSE_DIRT',
        '50567=SEA_PICKLE 50571=BAMBOO 50578=TURTLE_EGG 50628=BUBBLE_COLUMN 50690=WARPED_NYLIUM 50691=WARPED_FUNGUS 50699=CRIMSON_NYLIUM 50701=SHROOMLIGHT',
        '52588=FACING 54117=FACING 56726=ANCIENT_DEBRIS 56736=WOOD 56739=GRAVEL 56742=STONE 56743=METAL 56744=GLASS 56745=WOOL 56750=SLIME_BLOCK',
        '56752=WET_GRASS 56762=LANTERN 61360=TRIGGERED 61362=WATERLOGGED 61394=DOOR_HINGE 61407=AGE_3 61414=DISTANCE 61415=EGGS 61416=HATCH 61435=HANGING',
        '61447=PERSISTENT 61448=POWERED 76191=EMPTY 76193=WATER 76194=FLOWING_LAVA 76195=LAVA 82478=ZERO 82479=x 82480=y 82481=z 91063=gameRenderer',
        '91074=player 102608=attackTime 102609=riding 102610=young 102808=head 102809=hat 102810=body 102811=rightArm 102812=leftArm 102813=rightLeg',
        '102814=leftLeg 102815=leftArmPose 102816=rightArmPose 102817=crouching 102818=swimAmount 103492=head 103493=body 104200=x 104201=y 104202=z',
        '104203=xRot 104204=yRot 104205=zRot 104207=visible 110110=NO_CULL 110113=LEQUAL_DEPTH_TEST 110114=COLOR_DEPTH_WRITE 110136=LIGHTNING_TRANSPARENCY',
        '110139=TRANSLUCENT_TRANSPARENCY 110153=NO_LIGHTMAP 114477=shadowRadius 114478=shadowStrength 115290=model 118083=NO_OVERLAY 121853=ZERO',
        '123745=SOUL_FIRE_FLAME 123746=SOUL 123748=HAPPY_VILLAGER 123750=HEART 123752=ITEM 123757=MYCELIUM 123762=SMOKE 123763=SNEEZE 123765=SQUID_INK',
        '123769=SPLASH 123776=DOLPHIN 123777=CAMPFIRE_COSY_SMOKE 123782=FALLING_NECTAR 123792=ANGRY_VILLAGER 123794=BLOCK 123795=BUBBLE 123797=CRIT',
        '123798=DAMAGE_INDICATOR 123810=END_ROD 123811=ENTITY_EFFECT 123813=EXPLOSION 135027=BYTE 135028=INT 135029=FLOAT 135030=STRING 135033=ITEM_STACK',
        '135035=BOOLEAN 135039=OPTIONAL_BLOCK_POS 135040=DIRECTION 135041=OPTIONAL_UUID 135042=COMPOUND_TAG 135803=CODEC 144133=DYE_USE',
        '144272=OCCLUDES_VIBRATION_SIGNALS 144282=MINEABLE_WITH_PICKAXE 151079=GLOW_BERRIES 152470=AZALEA_LEAVES 152471=FLOWERING_AZALEA_LEAVES',
        '152499=POWDER_SNOW 152541=AZALEA 152542=FLOWERING_AZALEA 152588=POINTED_DRIPSTONE 154654=AMETHYST 170852=rightHindLeg 170853=leftHindLeg',
        '170854=rightFrontLeg 170855=leftFrontLeg 171196=LLAMA_SPIT 171261=ARMOR_STAND_OUTER_ARMOR 171404=ZERO 173074=RENDERTYPE_ENERGY_SWIRL_SHADER',
        '175821=SNOWFLAKE 215867=WOOL_CARPETS 217015=WARDEN 220175=MANGROVE_PROPAGULE 220834=MUDDY_MANGROVE_ROOTS 220838=MANGROVE_LEAVES 220855=SCULK',
        '220864=MUD 222466=FROGSPAWN 222472=SCULK_CATALYST 232229=LINEAR 232230=CATMULLROM 232250=POSITION 232251=ROTATION 232252=SCALE 233553=xScale',
        '233554=yScale 233555=zScale 233556=skipDraw 235900=SCULK_CHARGE_POP 252392=YN 252403=ZP 252436=YP 252529=XP 267362=walkAnimation 268515=MAGIC',
        '268546=LAVA 268565=EXPLOSION 268585=CACTUS 268612=IN_WALL 268618=OPTIONAL_BLOCK_STATE 268671=FALL 268722=DROWN 268724=FELL_OUT_OF_WORLD',
        '283743=COLOR_BLUE 283748=COLOR_BROWN 283750=COLOR_ORANGE 283761=SAND 283762=DIRT 283765=COLOR_PINK 283832=COLOR_YELLOW 283869=COLOR_LIGHT_BLUE',
        '283889=COLOR_PURPLE 283906=METAL 283916=COLOR_LIGHT_GREEN 283919=TERRACOTTA_WHITE 283927=COLOR_BLACK'
    ]);

    // ------------------------------------------------------------------ Forge 1.7 - 1.16
    const MCP = unpack([
        'func_225628_a_=render func_229140_a_=coloredCutoutModelCopyLayerRender func_225616_a_=render',
        // model parts
        'func_78793_a=setPos func_78792_a=addChild func_78784_a=texOffs func_78787_b=setTexSize func_78789_a=addBox func_78790_a=addBox func_78786_a=addBox func_217178_a=addBox',
        'func_228300_a_=addBox func_228301_a_=addBox func_228302_a_=addBox func_228303_a_=addBox func_228304_a_=addBox func_228305_a_=addBox func_217177_a=copyFrom func_178685_a=copyPropertiesFrom',
        'func_78785_a=render func_78791_b=render func_228308_a_=render func_228309_a_=render func_228307_a_=translateAndRotate func_78794_c=translateAndRotate',
        'field_78795_f=xRot field_78796_g=yRot field_78808_h=zRot field_78800_c=x field_78797_d=y field_78798_e=z field_82906_o=offsetX field_82908_p=offsetY field_82907_q=offsetZ',
        'field_78809_i=mirror field_78806_j=visible field_78807_k=isHidden field_78804_l=cubes field_78805_m=children field_78090_t=texWidth field_78089_u=texHeight field_78801_a=texWidth field_78799_b=texHeight',
        // models
        'field_217114_e=young field_217112_c=attackTime field_217113_d=riding field_78091_s=young field_78095_p=attackTime field_78093_q=riding',
        'func_225597_a_=setupAnim func_212843_a_=prepareMobModel func_78087_a=setupAnim func_212844_a_=setupAnim func_78088_a=renderModel func_78086_a=prepareMobModel func_225598_a_=renderToBuffer',
        'func_225601_a_=parts func_225602_a_=headParts func_225600_b_=bodyParts func_228282_a_=renderType',
        'field_78116_c=head field_178720_f=hat field_78115_e=body field_178723_h=rightArm field_178724_i=leftArm field_178721_j=rightLeg field_178722_k=leftLeg field_178726_a=leftArm',
        'field_78150_a=head field_78148_b=body field_78149_c=leg1 field_78146_d=leg2 field_78147_e=leg3 field_78144_f=leg4',
        // renderers
        'func_110775_a=getTextureLocation func_225620_a_=scale func_77041_b=scale func_225621_a_=setupRotations func_177094_a=addLayer func_225623_a_=render func_76986_a=render func_77032_a=setRenderPassModel',
        'field_77045_g=model field_76989_e=shadowRadius func_217764_d=getModel func_215332_c=getParentModel func_228638_b_=entityCutout func_228640_c_=entityCutoutNoCull func_228644_e_=entityTranslucent func_228652_i_=eyes func_228634_a_=entitySolid',
        'func_227862_a_=scale func_227861_a_=translate func_227860_a_=pushPose func_227865_b_=popPose func_227863_a_=mulPose func_227866_c_=last func_229187_a_=rotationDegrees func_229193_c_=rotation',
        'field_229178_a_=XN field_229179_b_=XP field_229180_c_=YN field_229181_d_=YP field_229182_e_=ZN field_229183_f_=ZP func_179152_a=scale func_179109_b=translate func_179114_b=rotate',
        // math
        'func_76134_b=cos func_76126_a=sin func_76131_a=clamp func_76125_a=clamp func_151237_a=clamp func_219799_g=lerp func_219803_d=lerp func_219805_h=rotLerp func_76129_c=sqrt func_76133_a=sqrt func_76135_e=abs func_76130_a=abs',
        'func_76141_d=floor func_76128_c=floor func_76123_f=ceil func_76143_f=ceil func_76142_g=wrapDegrees func_76138_g=wrapDegrees func_203301_d=approach func_181159_b=atan2 func_151238_b=clampedLerp',
        // entity state
        'field_70173_aa=tickCount func_70090_H=isInWater func_203005_aq=isInWaterOrBubble func_70026_G=isInWaterOrRain func_203008_ap=isInWaterRainOrBubble func_204231_K=isUnderWater func_180799_ab=isInLava',
        'field_70122_E=onGround func_233570_aj_=onGround func_70051_ag=isSprinting func_213453_ef=isCrouching func_225608_bj_=isShiftKeyDown func_70093_af=isShiftKeyDown func_203007_ba=isSwimming func_213314_bj=isVisuallySwimming',
        'func_70631_g_=isBaby func_70608_bn=isSleeping func_184218_aH=isPassenger func_184207_aI=isVehicle func_70089_S=isAlive func_233643_dh_=isDeadOrDying func_213398_dR=isAggressive func_233684_eK_=isInSittingPose func_70906_o=isInSittingPose',
        'func_233685_eM_=isOrderedToSit func_70909_n=isTame func_175446_cd=isNoAi func_70880_s=isInLove func_70027_ad=isOnFire func_82150_aj=isInvisible func_184613_cA=isFallFlying func_184587_cr=isUsingItem func_233678_J__=isAngry',
        'func_110257_ck=isSaddled func_213322_ci=getDeltaMovement func_110143_aJ=getHealth func_110138_aP=getMaxHealth func_70678_g=getAttackAnim field_82175_bq=swinging field_70733_aJ=attackAnim field_70732_aI=oAttackAnim field_110158_av=swingTime',
        'field_70737_aN=hurtTime field_70725_aQ=deathTime field_70761_aq=yBodyRot field_70760_ar=yBodyRotO field_70759_as=yHeadRot field_70758_at=yHeadRotO field_70177_z=yRot field_70125_A=xRot field_70127_C=xRotO field_70126_B=yRotO',
        'func_70638_az=getTarget func_184212_Q=getEntityData field_70180_af=entityData func_187225_a=get func_187226_a=defineId func_187214_a=define func_187227_b=set field_70170_p=level func_130014_f_=level field_72995_K=isClientSide func_201670_d=isClientSide',
        'field_70146_Z=random func_70681_au=getRandom func_184582_a=getItemBySlot func_184614_ca=getMainHandItem func_184592_cb=getOffhandItem field_184619_aG=animationPosition field_70721_aZ=animationSpeed field_184618_aE=animationSpeedOld',
        'func_213355_cm=getScale func_213302_cg=getBbHeight func_213311_cf=getBbWidth field_70130_N=bbWidth field_70131_O=bbHeight func_70047_e=getEyeHeight func_226277_ct_=getX func_226278_cu_=getY func_226281_cx_=getZ field_70165_t=xPos field_70163_u=yPos field_70161_v=zPos',
        'field_70159_w=motionX field_70181_x=motionY field_70179_y=motionZ field_70169_q=xo field_70167_r=yo field_70166_s=zo func_145782_y=getId func_110124_au=getUUID func_213283_Z=getPose func_184187_bx=getVehicle func_233580_cy_=blockPosition func_180425_c=blockPosition',
        'func_177977_b=below func_180495_p=getBlockState func_185904_a=getMaterial func_76224_d=isLiquid func_190926_b=isEmpty func_77973_b=getItem func_200600_R=getType func_200718_a=getKey func_213296_b=getHorizontalDistanceSqr func_175156_o=getMaxAir',
        // entity setup
        'func_220322_a=of func_220321_a=sized func_206830_a=build func_220320_c=fireImmune func_184651_r=registerGoals func_75776_a=addGoal func_70714_bg=goalSelector field_70714_bg=goalSelector field_70715_bh=targetSelector func_110147_ax=applyEntityAttributes',
        'func_110148_a=getAttribute func_111128_a=setBaseValue func_110140_aT=getAttributes func_111150_b=registerAttribute func_233815_a_=add func_233814_a_=add func_233813_a_=build func_233666_p_=createMobAttributes func_233639_cI_=createLivingAttributes func_234295_eP_=createMonsterAttributes',
        'func_184639_G=getAmbientSound func_70639_aQ=getAmbientSound func_184601_bQ=getHurtSound func_70621_aR=getHurtSound func_184615_bR=getDeathSound func_70673_aS=getDeathSound func_180429_a=playStepSound func_70877_b=isFood func_70599_aP=getSoundVolume',
        'field_233818_a_=MAX_HEALTH field_233819_b_=FOLLOW_RANGE field_233820_c_=KNOCKBACK_RESISTANCE field_233821_d_=MOVEMENT_SPEED field_233822_e_=FLYING_SPEED field_233823_f_=ATTACK_DAMAGE field_233824_g_=ATTACK_KNOCKBACK field_233825_h_=ATTACK_SPEED field_233826_i_=ARMOR field_233827_j_=ARMOR_TOUGHNESS field_233828_k_=LUCK',
        'field_111267_a=MAX_HEALTH field_111265_b=FOLLOW_RANGE field_111266_c=KNOCKBACK_RESISTANCE field_111263_d=MOVEMENT_SPEED field_193334_e=FLYING_SPEED field_111264_e=ATTACK_DAMAGE field_188790_f=ATTACK_SPEED field_188791_g=ARMOR field_189429_h=ARMOR_TOUGHNESS',
        // items and blocks
        'func_200916_a=tab func_200917_a=stacksTo func_200918_c=durability func_200915_b=defaultDurability func_208103_a=rarity func_234689_a_=fireResistant func_221540_a=food func_200919_a=craftRemainder func_221456_a=nutrition func_221454_a=saturationMod func_221451_a=meat func_221455_b=alwaysEat func_221457_c=fast func_221453_d=build func_221452_a=effect',
        'func_200945_a=of func_200949_a=of func_200950_a=copy func_200943_b=strength func_200948_a=strength func_200947_a=sound func_200951_a=lightLevel func_235838_a_=lightLevel func_200942_a=noCollission func_226896_b_=noOcclusion func_200944_c=randomTicks func_200941_a=friction func_235861_h_=requiresCorrectToolForDrops func_200946_b=instabreak func_222380_e=noLootTable',
        'func_77655_b=setTranslationKey func_149663_c=setTranslationKey func_77625_d=setMaxStackSize func_77656_e=setMaxDamage func_149711_c=setHardness func_149752_b=setResistance func_149672_a=setSoundType func_149715_a=setLightLevel func_77637_a=setCreativeTab',
        'func_200926_a=getUses func_200928_b=getSpeed func_200929_c=getAttackDamageBonus func_200925_d=getLevel func_200927_e=getEnchantmentValue func_200924_f=getRepairIngredient func_200896_a=getDurabilityForSlot func_200902_b=getDefenseForSlot func_200900_a=getEnchantmentValue func_200899_b=getEquipSound func_200898_c=getRepairIngredient func_200897_d=getName func_200901_e=getToughness func_230304_f_=getKnockbackResistance',
        'func_70071_h_=tick func_70636_d=aiStep func_70030_z=baseTick func_70088_a=defineSynchedData func_70619_bc=customServerAiStep func_70652_k=doHurtTarget func_70617_f_=onClimbable func_225503_b_=causeFallDamage func_70641_bl=getMaxSpawnClusterSize func_213317_d=setDeltaMovement',
        'func_174813_aQ=getBoundingBox func_70031_b=setSprinting func_184201_a=setItemSlot func_70661_as=getNavigation func_70605_aq=getMoveControl func_184185_a=playSound func_241840_a=getBreedOffspring func_175447_b=createNavigation func_213386_a=finalizeSpawn func_217376_c=addFreshEntity func_180501_a=setBlock func_204610_c=getFluidState func_175625_s=getBlockEntity',
        'func_213885_i=getDefaultItem func_197868_b=block func_196000_l=getClickedFace func_196010_d=getNearestLookingDirection func_196009_e=getNearestLookingDirections func_197880_a=empty func_197873_a=box func_197881_a=create func_197872_a=or func_216384_a=or func_197878_a=join func_197882_b=joinUnoptimized func_197751_a=move func_197753_c=optimize func_197766_b=isEmpty func_197755_b=forAllBoxes func_197756_d=toAabbs func_197752_a=bounds func_240903_a_=create func_240901_a_=location func_225533_a_=use func_196258_a=getStateForPlacement func_196271_a=updateShape func_220053_a=getShape func_206840_a=createBlockStateDefinition func_185499_a=rotate func_185471_a=mirror func_176223_P=defaultBlockState func_177230_c=getBlock func_203425_a=is func_235714_a_=is func_177229_b=getValue func_206870_a=setValue func_208617_a=box func_190903_i=getDefaultInstance',
        'func_200696_a=make func_199748_a=make func_211177_b=getMillis',
        // the player's model, the invisible water mask of boats
        'field_178734_a=leftSleeve field_178732_b=rightSleeve field_178733_c=leftPants field_178731_d=rightPants field_178730_v=jacket func_228651_i_=waterMask func_230496_a_=getRenderType func_230042_a_=getRenderType',
        // block states
        'func_180632_j=registerDefaultState func_176194_O=getStateDefinition field_176227_L=stateDefinition func_177621_b=any func_206894_a=add func_177716_a=create func_177719_a=create func_177709_a=create func_177706_a=create',
        'field_208130_ae=LEVEL_CAULDRON field_208155_H=FACING field_208157_J=HORIZONTAL_FACING field_208158_K=ATTACH_FACE field_208174_a=ATTACHED field_208196_w=SNOWY field_208198_y=WATERLOGGED field_185512_D=FACING field_176387_N=FACING',
        'func_196056_a=byId func_204271_a=byName func_196059_a=getId func_176762_d=getName func_176610_l=getSerializedName',
        'func_199804_a=of func_199805_a=of func_230235_a_=contains func_233606_a_=clientTrackingRange func_200721_a=create func_209343_a=register func_75640_a=hasWanted func_75499_g=stop func_176734_d=getOpposite func_176610_l=getSerializedName func_190916_E=getCount func_195991_k=getLevel func_195995_a=getClickedPos func_195992_f=getHorizontalDirection',
        'field_187191_a=BYTE field_187192_b=INT field_187193_c=FLOAT field_187194_d=STRING field_187196_f=ITEM_STACK field_187198_h=BOOLEAN field_187199_i=ROTATIONS field_187200_j=BLOCK_POS field_187202_l=DIRECTION',
        'field_72450_a=x field_72448_b=y field_72449_c=z field_186680_a=ZERO field_190927_a=EMPTY field_151042_j=IRON_INGOT field_191525_da=IRON_NUGGET field_151131_as=WATER_BUCKET',
        'field_185848_a=WOOD field_185849_b=GRAVEL field_185850_c=GRASS field_185851_d=STONE field_185852_e=METAL field_185853_f=GLASS field_185854_g=WOOL field_185855_h=SAND field_185856_i=SNOW field_185857_j=LADDER field_185858_k=ANVIL field_185859_l=SLIME_BLOCK field_211382_m=WET_GRASS field_211383_n=CORAL_BLOCK field_222468_o=BAMBOO field_222470_q=SCAFFOLDING field_222472_s=CROP field_222475_v=LANTERN',
        'func_76341_a=getA func_76340_b=getB func_200430_a=ticks func_218457_a=register func_110624_b=getNamespace func_110623_a=getPath func_71410_x=getInstance func_184121_ak=getFrameTime'
    ]);

    // ------------------------------------------------------------------ Fabric (from the Yarn 1.20.1 mapping files)
    const FABRIC = unpack([
        // the player's model, the invisible water mask of boats
        'field_3484=leftSleeve field_3486=rightSleeve field_3482=leftPants field_3479=rightPants field_3483=jacket field_27577=PLAYER field_27581=PLAYER_SLIM method_23589=waterMask method_24302=getRenderType',
        // block states
        'method_9590=registerDefaultState method_9564=defaultBlockState method_9595=getStateDefinition method_9515=createBlockStateDefinition field_10647=stateDefinition method_11664=any method_11667=add method_11657=setValue method_11654=getValue',
        'method_11825=create method_11867=create method_11850=create method_11848=create method_11849=create method_11847=create method_35305=create method_11844=create method_11845=create method_11843=create',
        // model parts
        'field_3654=xRot field_3675=yRot field_3674=zRot field_3657=x field_3656=y field_3655=z field_3665=visible field_38456=skipDraw field_37938=xScale field_37939=yScale field_37940=zScale field_3661=children field_3663=cubes field_3666=mirror',
        'method_2851=setPos method_33425=setRotation method_32086=getChild method_41919=hasChild method_17138=copyFrom method_22698=render method_22699=render method_22703=translateAndRotate method_41923=resetPose method_41920=offsetPos method_41922=offsetRotation method_41924=offsetScale',
        'method_32084=storePose method_32085=loadPose method_41918=setInitialPose method_41921=getInitialPose method_32088=getAllParts method_2845=addChild method_2850=texOffs method_2853=setTexSize',
        'method_32108=create method_32101=texOffs method_32096=mirror method_32106=mirror method_32097=addBox method_32098=addBox method_32099=addBox method_32100=addBox method_32102=addBox method_32103=addBox method_32104=addBox method_32105=addBox method_49304=addBox',
        'method_32117=addOrReplaceChild method_32116=getChild method_32111=getRoot method_32110=create method_32109=bakeRoot field_27701=ZERO method_32090=offset method_32091=offsetAndRotation method_32092=rotation field_27715=NONE method_32094=extend method_32095=extend',
        // models
        'field_3447=attackTime field_3448=young field_3449=riding method_2816=prepareMobModel method_2819=setupAnim method_2828=renderToBuffer method_32008=root method_41909=getAnyDescendantWithName method_43781=animate method_43782=animate method_48741=animateWalk method_52185=applyStatic',
        'field_27433=leftArm field_3391=body field_3392=rightLeg field_3394=hat field_3397=leftLeg field_3398=head field_3401=rightArm field_3395=rightArmPose field_3399=leftArmPose field_3400=crouching field_3396=swimAmount method_2805=setAllVisible method_32011=createMesh',
        'field_27476=rightHindLeg field_27477=leftHindLeg field_27478=rightFrontLeg field_27479=leftFrontLeg field_3535=head field_3538=body method_32033=createBodyMesh method_22946=headParts method_22948=bodyParts method_22960=parts',
        'method_41818=withLength method_41817=looping method_41820=addAnimation method_41821=build method_41822=scaleVec method_41823=posVec method_41829=degreeVec method_41827=animate field_37884=LINEAR field_37885=CATMULLROM field_37886=POSITION field_37887=ROTATION field_37888=SCALE',
        // renderers
        'field_4672=shadowStrength field_4673=shadowRadius method_3931=getTextureLocation method_3936=render field_4737=model method_4042=scale method_4046=addLayer method_4058=setupRotations method_4045=getBob method_4039=getFlipDegrees method_25450=isShaking method_4038=getModel method_17165=getParentModel method_32167=bakeLayer method_32170=getModelSet method_32072=bakeLayer method_24302=getRenderType',
        'method_22903=pushPose method_22904=translate method_46416=translate method_22905=scale method_22907=mulPose method_22909=popPose method_23760=last method_49278=mulPose method_23214=rotationDegrees method_20502=rotationDegrees method_23626=rotation',
        'field_40713=XN field_40714=XP field_40715=YN field_40716=YP field_40717=ZN field_40718=ZP field_20702=XN field_20703=XP field_20704=YN field_20705=YP field_20706=ZN field_20707=ZP',
        'method_23026=eyes method_23287=outline method_23572=entitySolid method_23576=entityCutout method_23578=entityCutoutNoCull method_23580=entityTranslucent method_23584=entitySmoothCutout method_23689=entityTranslucentCull method_24293=entityCutoutNoCull method_24294=entityTranslucent method_25448=armorCutoutNoCull method_42599=entityTranslucentEmissive method_42600=entityTranslucentEmissive',
        // math
        'method_15362=cos method_15374=sin method_15363=clamp method_15350=clamp method_15340=clamp method_16439=lerp method_16436=lerp method_48781=lerp method_17821=rotLerp method_15393=wrapDegrees method_15338=wrapDegrees method_15392=wrapDegrees method_15355=sqrt method_15379=abs method_15382=abs method_15375=floor method_15357=floor method_15386=ceil method_15384=ceil',
        'method_15349=atan2 method_15388=approachDegrees method_15348=approach method_37166=clampedLerp method_15390=clampedLerp method_15341=positiveModulo method_15387=positiveModulo method_15367=positiveModulo method_27285=square method_33723=square method_34954=square method_22450=frac method_15385=frac method_33722=map method_37959=map method_32854=clampedMap method_37958=clampedMap',
        'method_24504=triangleWave method_15381=degreesDifference method_15356=degreesDifferenceAbs method_17822=sign method_37960=inverseLerp method_15370=inverseLerp method_33825=length field_29844=PI field_29845=HALF_PI field_29846=TWO_PI field_29847=DEG_TO_RAD field_29848=RAD_TO_DEG',
        // entity state
        'field_6012=tickCount method_5799=isInWater method_5816=isInWaterOrBubble method_5721=isInWaterOrRain method_5637=isInWaterRainOrBubble method_5869=isUnderWater method_5771=isInLava field_5952=onGround method_24828=onGround method_5624=isSprinting method_18276=isCrouching method_5715=isShiftKeyDown method_5681=isSwimming method_20232=isVisuallySwimming',
        'method_6109=isBaby method_6113=isSleeping method_5765=isPassenger method_5782=isVehicle method_5805=isAlive method_29504=isDeadOrDying method_6510=isAggressive method_6172=isInSittingPose method_24345=isOrderedToSit field_21974=orderedToSit method_6181=isTame method_5987=isNoAi method_6479=isInLove method_5809=isOnFire method_5767=isInvisible method_6128=isFallFlying method_6115=isUsingItem',
        'method_29511=isAngry method_6725=isSaddled method_18798=getDeltaMovement field_18276=deltaMovement method_6032=getHealth method_6063=getMaxHealth method_6055=getAttackAnim field_6252=swinging field_6251=attackAnim field_6229=oAttackAnim field_6279=swingTime field_6235=hurtTime field_6213=deathTime field_6283=yBodyRot field_6220=yBodyRotO field_6241=yHeadRot field_6259=yHeadRotO',
        'method_654=make method_656=make method_658=getMillis method_7791=byId method_7793=byName method_7789=getId method_7792=getName method_15434=getSerializedName method_36454=getYRot method_36455=getXRot field_6031=yRot field_5965=xRot field_6004=xRotO field_5982=yRotO method_5705=getViewYRot method_5695=getViewXRot method_5968=getTarget field_6199=target method_5841=getEntityData field_6011=entityData method_12789=get method_12791=defineId method_12784=define method_12778=set method_37908=level method_5770=level field_6002=level field_9236=isClientSide method_8608=isClientSide',
        'field_5974=random method_6051=getRandom method_6118=getItemBySlot method_6047=getMainHandItem method_6079=getOffhandItem field_42108=walkAnimation method_48569=position method_48572=position method_48566=speed method_48570=speed method_48571=isMoving field_6249=animationPosition field_6225=animationSpeed field_6211=animationSpeedOld',
        'method_17825=getScale method_17682=getBbHeight method_17681=getBbWidth method_5751=getEyeHeight method_23317=getX method_23318=getY method_23321=getZ method_23320=getEyeY field_6014=xo field_6036=yo field_5969=zo field_6038=xOld field_5971=yOld field_5989=zOld method_5628=getId method_5667=getUUID method_18376=getPose method_5854=getVehicle method_24515=blockPosition field_1352=x field_1351=y field_1350=z method_1033=length method_1027=lengthSqr method_37267=horizontalDistance method_37268=horizontalDistanceSqr',
        'method_41322=start method_41323=ifStarted method_41324=startIfStopped method_41325=stop method_41327=isStarted method_43686=updateTime method_43687=getAccumulatedTime method_45317=animateWhen',
        // entity setup
        'method_5903=of method_5902=createNothing method_17687=sized method_19947=fireImmune method_5905=build method_27299=clientTrackingRange method_27300=updateInterval method_18384=scalable method_18385=fixed method_5959=registerGoals field_6201=goalSelector field_6185=targetSelector method_6277=addGoal',
        'method_26868=add method_26867=add method_26866=build method_26861=builder method_26828=createMobAttributes method_26918=createMonsterAttributes method_26827=createLivingAttributes method_61457=createAnimalAttributes method_5994=getAmbientSound method_6011=getHurtSound method_6002=getDeathSound method_5712=playStepSound method_6481=isFood method_6107=getSoundVolume',
        'field_23716=MAX_HEALTH field_23717=FOLLOW_RANGE field_23718=KNOCKBACK_RESISTANCE field_23719=MOVEMENT_SPEED field_23720=FLYING_SPEED field_23721=ATTACK_DAMAGE field_23722=ATTACK_KNOCKBACK field_23723=ATTACK_SPEED field_23724=ARMOR field_23725=ARMOR_TOUGHNESS field_23726=LUCK',
        'field_6302=MONSTER field_6294=CREATURE field_6303=AMBIENT field_6300=WATER_CREATURE field_24460=WATER_AMBIENT field_30092=UNDERGROUND_WATER_CREATURE field_34447=AXOLOTLS field_17715=MISC',
        'field_6173=MAINHAND field_6171=OFFHAND field_6166=FEET field_6172=LEGS field_6174=CHEST field_6169=HEAD field_41934=HELMET field_41935=CHESTPLATE field_41936=LEGGINGS field_41937=BOOTS',
        // items and blocks
        'method_19265=food method_24359=fireResistant method_7889=stacksTo method_7894=rarity method_7895=durability method_7896=craftRemainder method_7898=defaultDurability method_19236=meat method_19237=saturationMod method_19238=nutrition method_19239=effect method_19240=alwaysEat method_19241=fast method_19242=build',
        'field_8906=COMMON field_8907=UNCOMMON field_8903=RARE field_8904=EPIC field_8922=WOOD field_8927=STONE field_8923=IRON field_8930=DIAMOND field_8929=GOLD field_22033=NETHERITE',
        'method_8023=getRepairIngredient method_8024=getLevel method_8025=getUses method_8026=getEnchantmentValue method_8027=getSpeed method_8028=getAttackDamageBonus method_24355=getKnockbackResistance method_48402=getDurabilityForType method_48403=getDefenseForType method_7694=getName method_7695=getRepairIngredient method_7698=getEquipSound method_7699=getEnchantmentValue method_7700=getToughness method_7696=getDurabilityForSlot method_7697=getDefenseForSlot',
        'method_9637=of method_9630=copy method_9626=sound method_9629=strength method_9632=strength method_9631=lightLevel method_9634=noCollission method_22488=noOcclusion method_9640=randomTicks method_9628=friction method_29292=requiresCorrectToolForDrops method_9618=instabreak method_42327=noLootTable method_31710=mapColor method_51517=mapColor method_36557=destroyTime method_36558=explosionResistance method_26249=emissiveRendering method_23351=speedFactor method_23352=jumpFactor method_26250=air method_16228=dropsLike',
        'field_11526=SAND field_11529=GRAVEL field_11533=METAL field_11534=WET_GRASS field_11535=GRASS field_11537=GLASS field_11542=BAMBOO field_11543=WOOL field_11544=STONE field_11545=SLIME_BLOCK field_11547=WOOD field_11548=SNOW field_17580=CROP field_17734=LANTERN field_22143=BASALT field_22145=NETHERRACK field_22149=BONE_BLOCK field_22151=ANCIENT_DEBRIS field_27197=AMETHYST field_27204=COPPER field_28697=MOSS field_29033=DEEPSLATE field_42766=CHERRY_WOOD field_41178=ITEM field_41175=BLOCK field_41177=ENTITY_TYPE field_41172=SOUND_EVENT field_41190=ATTRIBUTE field_41181=BLOCK_ENTITY_TYPE field_44687=CREATIVE_MODE_TAB field_41180=PARTICLE_TYPE',
        // 1.21 names, entity hooks, goals, saving, the world
        'method_60655=fromNamespaceAndPath method_60654=parse method_60656=withDefaultNamespace method_29177=location method_29179=create method_10223=get method_10221=getKey method_6264=canUse method_6266=canContinueToUse method_6269=start',
        'method_6270=stop method_6265=setFlags method_38846=requiresUpdateEveryTick method_38847=adjustedTickDelay method_38848=reducedTickDelay method_5942=getNavigation method_5988=getLookControl method_5962=getMoveControl method_5980=setTarget',
        'method_6171=isOwnedBy method_6170=tame method_6173=setTame method_6174=setOwnerUUID method_6139=getOwnerUUID method_24346=setOrderedToSit method_6179=setInSittingPose method_18395=canAttack method_6476=setInLoveTime method_6480=setInLove',
        'method_6477=resetLove method_6474=canMate method_5618=getAge method_5614=setAge method_5615=ageUp method_5619=ageBoundaryReached method_7217=setBaby method_5773=tick method_6007=aiStep method_5958=customServerAiStep method_5670=baseTick',
        'method_5693=defineSynchedData method_5652=addAdditionalSaveData method_5749=readAdditionalSaveData method_5674=onSyncedDataUpdated method_5992=mobInteract method_5688=interact method_5943=finalizeSpawn method_5613=getBreedOffspring',
        'method_5643=hurt method_6121=doHurtTarget method_6091=travel method_6078=die method_5874=killedEntity method_5711=handleEntityEvent method_5964=populateDefaultEquipmentSlots method_5814=setPos method_5808=moveTo',
        'method_5684=setInvulnerable method_5875=setNoGravity method_5740=isNoGravity method_5803=setSilent method_5834=setGlowingTag method_5636=setYBodyRot method_5847=setYHeadRot method_5791=getYHeadRot method_36456=setYRot method_36457=setXRot',
        'method_5728=setSprinting method_6100=setJumping method_6043=jumpFromGround method_24830=setOnGround method_5762=push method_18800=setDeltaMovement method_18799=setDeltaMovement method_19538=position method_5829=getBoundingBox',
        'method_5864=getType method_5783=playSound method_5858=distanceToSqr method_5649=distanceToSqr method_5707=distanceToSqr method_5739=distanceTo method_6033=setHealth method_6025=heal method_5971=setPersistenceRequired',
        'method_5947=isPersistenceRequired method_17326=requiresCustomPersistence method_5952=setCanPickUpLoot method_5936=canPickUpLoot method_5673=setItemSlot method_5998=getItemInHand method_6122=setItemInHand method_6104=swing',
        'method_23667=swing method_6065=getLastHurtByMob method_6015=setLastHurtByMob method_45325=getAttributeValue method_5996=getAttribute method_6127=getAttributes method_5941=setPathfindingMalus method_5944=getPathfindingMalus',
        'method_5965=createNavigation method_60953=isLeashed method_5804=startRiding method_5873=startRiding method_5848=stopRiding method_31483=getFirstPassenger method_5642=getControllingPassenger method_5685=getPassengers',
        'method_5626=hasPassenger method_5865=positionRider method_18380=setPose method_18382=refreshDimensions method_55694=getDefaultDimensions method_18377=getDimensions method_6092=addEffect method_37222=addEffect method_6059=hasEffect',
        'method_6112=getEffect method_6016=removeEffect method_48923=damageSources method_5679=isInvulnerableTo method_5650=remove method_31472=discard method_31481=isRemoved method_6017=getVoicePitch method_5634=getSoundSource',
        'method_5966=playAmbientSound method_5970=getAmbientSoundInterval method_5978=getMaxHeadXRot method_5986=getMaxHeadYRot method_16914=hasCustomName method_5797=getCustomName method_5665=setCustomName method_7325=isSpectator',
        'method_7337=isCreative method_31549=getAbilities method_31548=getInventory method_21823=isSecondaryUseActive method_21751=isDiscrete method_5720=getLookAngle method_5828=getViewVector method_5669=getAirSupply method_5855=setAirSupply',
        'method_5748=getMaxAirSupply method_48824=handleAirSupply method_5701=isSilent method_5655=isInvulnerable method_5897=getName method_5890=getId method_5439=getContainerSize method_6125=setSpeed method_6029=getSpeed method_5930=setZza',
        'method_5938=setXxa method_5976=setYya method_19540=setAggressive method_5775=spawnAtLocation method_5706=spawnAtLocation method_5870=spawnAtLocation method_6005=knockback method_6153=canJump method_5977=setNoAi method_5810=isPushable',
        'method_5697=push method_33571=getEyePosition method_42150=isWithinMeleeAttackRange method_59922=getRandom method_52546=isPanicking method_6034=isEffectiveAi method_5787=isControlledByLocalInstance method_6062=isImmobile',
        'method_6101=onClimbable method_6094=canBreatheUnderwater method_5747=causeFallDamage method_5623=checkFallDamage method_5949=pickUpItem method_5939=wantsToPickUp method_20820=canHoldItem method_6369=hasLineOfSight',
        'method_6057=hasLineOfSight method_5985=getSensing method_29514=setRemainingPersistentAngerTime method_29507=getRemainingPersistentAngerTime method_29509=startPersistentAngerTimer method_29513=setPersistentAngerTarget',
        'method_29508=getPersistentAngerTarget method_29922=stopBeingAngry method_29515=isAngryAt method_29517=addPersistentAngerSaveData method_29512=readPersistentAngerSaveData method_29510=updatePersistentAnger method_6454=setFromBucket',
        'method_6453=fromBucket method_6455=saveToBucketTag method_35170=loadFromBucketTag method_6452=getBucketItemStack method_35171=getPickupSound method_35169=bucketMobPickup method_27072=readyForShearing method_6340=stop method_6337=moveTo',
        'method_6335=moveTo method_6357=isDone method_23966=isInProgress method_6354=setCanFloat method_6349=createPath method_6348=createPath method_6352=createPath method_6345=getPath method_6332=setCanOpenDoors method_6331=setCanPassDoors',
        'method_6226=setLookAt method_20248=setLookAt method_6230=setLookAt method_6241=hasWanted method_6242=getSpeedModifier method_6239=setWantedPosition method_6318=setAlertOthers method_43048=nextInt method_39332=nextInt',
        'method_43057=nextFloat method_43058=nextDouble method_43056=nextBoolean method_43059=nextGaussian method_43055=nextLong method_32751=nextInt method_10263=getX method_10264=getY method_10260=getZ method_10074=below method_10084=above',
        'method_10086=above method_10087=below method_10093=relative method_10079=relative method_10069=offset method_10062=immutable method_10103=set method_10098=move method_19769=closerThan method_10262=distSqr method_49637=containing',
        'method_49638=containing method_25503=mutable method_1031=add method_1019=add method_1020=subtract method_1021=scale method_1029=normalize method_18805=multiply method_1022=distanceTo method_1025=distanceToSqr method_24953=atCenterOf',
        'method_24955=atBottomCenterOf method_1024=yRot method_1037=xRot method_1026=dot method_1036=cross method_1030=directionFromRotation method_1014=inflate method_1009=inflate method_1011=inflate method_989=move method_996=move',
        'method_997=move method_994=intersects method_1005=getCenter method_1012=expandTowards method_56912=define method_10550=getInt method_10569=putInt method_10577=getBoolean method_10556=putBoolean method_10583=getFloat method_10548=putFloat',
        'method_10574=getDouble method_10549=putDouble method_10558=getString method_10582=putString method_10537=getLong method_10544=putLong method_10545=contains method_10573=contains method_10562=getCompound method_10566=put method_10580=get',
        'method_25926=getUUID method_25927=putUUID method_25928=hasUUID method_10554=getList method_10551=remove method_8320=getBlockState method_8652=setBlock method_8501=setBlockAndUpdate method_8316=getFluidState method_8321=getBlockEntity',
        'method_8649=addFreshEntity method_8390=getEntitiesOfClass method_18467=getEntitiesOfClass method_8335=getEntities method_8333=getEntities method_8396=playSound method_43128=playSound method_43129=playSound method_8486=playLocalSound',
        'method_8421=broadcastEntityEvent method_8406=addParticle method_14199=sendParticles method_8409=getRandom method_8532=getDayTime method_8510=getGameTime method_8530=isDay method_23886=isNight method_8450=getGameRules',
        'method_8355=getBoolean method_8407=getDifficulty method_18460=getNearestPlayer method_18462=getNearestPlayer method_8651=destroyBlock method_22352=destroyBlock method_8650=removeBlock method_22347=isEmptyBlock method_22351=isWaterAt',
        'method_8615=getSeaLevel method_8520=isRaining method_8546=isThundering method_8311=canSeeSky method_8314=getBrightness method_8404=getCurrentDifficultyAt method_23753=getBiome method_30349=registryAccess method_56673=registryAccess',
        'method_8503=getServer method_20290=levelEvent method_32875=gameEvent method_33596=gameEvent method_8469=getEntity method_14190=getEntity method_5883=create method_20210=is method_5894=spawn method_47821=spawn method_9564=defaultBlockState',
        'method_9590=registerDefaultState method_11654=getValue method_11657=setValue method_26204=getBlock method_27852=is method_26164=is method_26215=isAir method_26206=isFaceSturdy method_26220=getCollisionShape method_26218=getShape',
        'method_26231=getSoundType method_45474=canBeReplaced method_11664=any method_11667=add method_9515=createBlockStateDefinition method_8045=getLevel method_8037=getClickedPos method_8036=getPlayer method_8041=getItemInHand method_15767=is',
        'method_7934=shrink method_7933=grow method_7972=copy method_7947=getCount method_7939=setCount method_46651=copyWithCount method_7971=split method_57008=consume method_7970=hurtAndBreak method_57824=get method_57825=getOrDefault',
        'method_57379=set method_57826=has method_7854=getDefaultInstance method_8389=asItem method_8093=test method_7914=getMaxStackSize method_6983=getItem method_6979=setItem method_5438=getItem method_5447=setItem method_7270=addItem',
        'method_7353=displayClientMessage method_7357=getCooldowns method_7906=addCooldown method_7904=isOnCooldown method_6475=usePlayerItem method_29236=sidedSuccess method_29237=sidedSuccess method_43471=translatable method_43469=translatable',
        'method_43470=literal method_48812=mobAttack method_48802=playerAttack method_48811=thrown method_5529=getEntity method_5526=getDirectEntity method_36626=forNonCombat method_36625=forCombat method_18418=range method_18420=selector',
        'method_36627=ignoreLineOfSight method_24505=rangeOfSeconds method_35008=sample method_7454=onHitEntity method_7488=onHit method_24920=onHitBlock method_16940=setItem method_7485=shoot method_24919=shootFromRotation',
        'method_6192=setBaseValue method_26835=addTransientModifier method_26837=addPersistentModifier method_6200=removeModifier method_5431=setChanged method_11007=saveAdditional method_11014=loadAdditional method_10997=getLevel',
        'method_11016=getBlockPos method_11010=getBlockState method_2380=renderTooltip method_6982=setPickUpDelay method_6988=setDefaultPickUpDelay method_7836=use method_7259=awardStat method_7281=awardStat method_855=trigger method_27661=copy',
        'method_6238=wrapDegrees method_35590=lerp',
        'method_30517=key method_31796=getBaseClass field_41197=ITEM field_41254=BLOCK field_41266=ENTITY_TYPE field_41225=SOUND_EVENT',
        'field_11142=ITEM field_11146=BLOCK field_11145=ENTITY_TYPE field_11156=SOUND_EVENT field_23781=ATTRIBUTE field_11137=BLOCK_ENTITY_TYPE field_11141=PARTICLE_TYPE method_10226=register method_10230=register method_39197=register method_12832=getPath method_12836=getNamespace method_12829=tryParse method_43902=fromNamespaceAndPath method_45136=withPath method_45138=withPrefix method_48331=withSuffix method_47908=createVariableRangeEvent method_1551=getInstance method_1488=getFrameTime',
        'method_16942=getDefaultItem method_1073=empty method_1077=block method_9605=getStateForPlacement method_8038=getClickedFace method_7715=getNearestLookingDirection method_7718=getNearestLookingDirections method_8042=getHorizontalDirection method_10153=getOpposite method_1081=box method_1078=create method_1084=or method_17786=or method_1072=join method_1082=joinUnoptimized method_1096=move method_1097=optimize method_1110=isEmpty method_1089=forAllBoxes method_1090=toAabbs method_1107=bounds method_9541=box method_9530=getShape method_9549=getCollisionShape method_40220=is method_40225=is method_40226=is method_40224=is method_40228=tags method_40229=unwrap method_40230=unwrapKey method_15442=getA method_15441=getB method_7969=getTag method_7909=getItem method_7960=isEmpty method_31573=is method_31574=is method_8091=of method_8101=of method_8106=of'
    ]);

    // ------------------------------------------------------------------ classes
    const CLASSES = unpack([
        'class_2689=StateDefinition class_2689$class_2690=StateDefinition$Builder class_2680=BlockState class_2688=StateHolder class_2741=BlockStateProperties class_2746=BooleanProperty class_2758=IntegerProperty class_2754=EnumProperty class_2753=DirectionProperty',
        'class_5602=ModelLayers EntityModelLayers=ModelLayers StateContainer=StateDefinition StateContainer$Builder=StateDefinition$Builder',
        // Fabric
        'class_630=ModelPart class_5606=CubeListBuilder class_5610=PartDefinition class_5609=MeshDefinition class_5607=LayerDefinition class_5603=PartPose class_5605=CubeDeformation class_3879=Model class_583=EntityModel class_5597=HierarchicalModel class_4595=ListModel class_4592=AgeableListModel',
        'class_572=HumanoidModel class_597=QuadrupedModel class_591=PlayerModel class_5601=ModelLayerLocation class_5599=EntityModelSet class_7184=AnimationDefinition class_7184$class_7185=AnimationDefinition$Builder class_7187=KeyframeAnimations class_7186=Keyframe class_7179=AnimationChannel class_7179$class_7181=AnimationChannel$Interpolations class_7179$class_7183=AnimationChannel$Targets',
        'class_897=EntityRenderer class_922=LivingEntityRenderer class_927=MobRenderer class_909=HumanoidMobRenderer class_5617=EntityRendererProvider class_5617$class_5618=EntityRendererProvider$Context class_3887=RenderLayer class_4607=EyesLayer class_4587=PoseStack class_1921=RenderType class_7833=Axis class_1160=Vector3f class_1158=Quaternion class_4588=VertexConsumer class_4597=MultiBufferSource',
        'class_1299=EntityType class_1299$class_1300=EntityType$Builder class_1311=MobCategory class_4048=EntityDimensions class_7094=AnimationState class_8080=WalkAnimationState class_5134=Attributes class_5132=AttributeSupplier class_5132$class_5133=AttributeSupplier$Builder class_1297=Entity class_1309=LivingEntity class_1308=Mob class_1314=PathfinderMob class_1296=AgeableMob class_1429=Animal class_1321=TamableAnimal class_1588=Monster class_1307=FlyingMob class_1480=WaterAnimal class_1422=AbstractFish class_1425=AbstractSchoolingFish class_1427=AbstractGolem class_1657=Player class_1676=Projectile class_1665=AbstractArrow class_3857=ThrowableItemProjectile class_3856=ThrowableProjectile',
        'class_1498=Horse class_1496=AbstractHorse class_1493=Wolf class_1451=Cat class_1428=Chicken class_1430=Cow class_1452=Pig class_1472=Sheep class_1642=Zombie class_1628=Spider class_1548=Creeper class_1547=AbstractSkeleton class_1613=Skeleton class_1621=Slime class_1571=Ghast class_1593=Phantom class_1545=Blaze class_1560=EnderMan class_1439=IronGolem class_1477=Squid class_1433=Dolphin class_4466=Bee class_1453=Parrot class_1420=Bat class_4019=Fox class_1646=Villager class_1543=Raider class_3763=Raider class_1564=Vindicator',
        'class_2945=SynchedEntityData class_2940=EntityDataAccessor class_2943=EntityDataSerializers class_5819=RandomSource class_243=Vec3 class_3532=Mth class_2350=Direction class_1304=EquipmentSlot class_1306=HumanoidArm class_1268=InteractionHand class_4050=Pose class_1937=Level class_2338=BlockPos class_310=Minecraft',
        'class_1792=Item class_1792$class_1793=Item$Properties class_4174=FoodProperties class_4174$class_4175=FoodProperties$Builder class_1826=SpawnEggItem class_1829=SwordItem class_1810=PickaxeItem class_1743=AxeItem class_1821=ShovelItem class_1794=HoeItem class_1766=DiggerItem class_1738=ArmorItem class_1738$class_8051=ArmorItem$Type class_1747=BlockItem class_1753=BowItem class_1764=CrossbowItem class_1819=ShieldItem class_1785=MobBucketItem class_1755=BucketItem class_1832=Tier class_1834=Tiers class_1741=ArmorMaterial class_1740=ArmorMaterials class_1799=ItemStack class_1802=Items class_1856=Ingredient class_1814=Rarity class_1813=RecordItem class_1835=TridentItem class_1820=ShearsItem class_1787=FishingRodItem class_1761=CreativeModeTab',
        'class_2248=Block class_2246=Blocks class_4970=BlockBehaviour class_4970$class_2251=BlockBehaviour$Properties class_2498=SoundType class_3620=MapColor class_3614=Material class_2510=StairBlock class_2482=SlabBlock class_2354=FenceBlock class_2349=FenceGateBlock class_2544=WallBlock class_2323=DoorBlock class_2533=TrapDoorBlock class_2269=ButtonBlock class_2440=PressurePlateBlock class_2465=RotatedPillarBlock class_2383=HorizontalDirectionalBlock class_2318=DirectionalBlock class_2302=CropBlock class_2261=BushBlock class_2356=FlowerBlock class_2473=SaplingBlock class_2397=LeavesBlock class_2527=TorchBlock class_2555=WallTorchBlock class_3749=LanternBlock class_2577=CarpetBlock class_2237=BaseEntityBlock class_2346=FallingBlock',
        'class_1366=MeleeAttackGoal class_1361=LookAtPlayerGoal class_1391=TemptGoal class_1376=RandomLookAroundGoal class_1341=BreedGoal class_1400=NearestAttackableTargetGoal class_1394=WaterAvoidingRandomStrollGoal class_1347=FloatGoal',
        'class_1353=FollowParentGoal class_1367=MoveToBlockGoal class_1338=AvoidEntityGoal class_1374=PanicGoal class_1399=HurtByTargetGoal class_1379=RandomStrollGoal class_1386=SitWhenOrderedToGoal class_1378=RandomSwimmingGoal',
        'class_5398=ResetUniversalAngerTargetGoal class_1404=NonTameRandomTargetGoal class_1405=TargetGoal class_1368=MoveThroughVillageGoal class_1358=InteractGoal class_1397=DefendVillageTargetGoal class_1360=LandOnOwnersShoulderGoal',
        'class_1369=MoveTowardsTargetGoal class_1395=WaterAvoidingRandomFlyingGoal class_1346=FollowBoatGoal class_1357=DolphinJumpGoal class_1344=FleeSunGoal class_1359=LeapAtTargetGoal class_1339=BreakDoorGoal class_4135=WrappedGoal',
        'class_1349=FollowFlockLeaderGoal class_6868=ClimbOnTopOfPowderSnowGoal class_1384=RestrictSunGoal class_1380=RangedBowAttackGoal class_1342=BreathAirGoal class_1362=LlamaFollowCaravanGoal class_7688=RandomStandGoal',
        'class_1372=OfferFlowerGoal class_1337=BegGoal class_4291=StrollThroughVillageGoal class_4017=JumpGoal class_1348=FollowMobGoal class_1370=MoveTowardsRestrictionGoal class_1381=RangedAttackGoal class_1371=OcelotAttackGoal',
        'class_1383=RangedCrossbowAttackGoal class_1350=FollowOwnerGoal class_1389=SwellGoal class_1403=OwnerHurtByTargetGoal class_1406=OwnerHurtTargetGoal class_1382=RemoveBlockGoal class_1393=TryFindWaterGoal class_1387=RunAroundLikeCrazyGoal',
        'class_1343=DoorInteractGoal class_1373=CatSitOnBlockGoal class_3697=CatLieOnBedGoal class_1396=ZombieAttackGoal class_1345=EatBlockGoal class_9788=TamableAnimal$TamableAnimalPanicGoal class_2487=CompoundTag class_2680=BlockState',
        'class_1408=PathNavigation class_3218=ServerLevel class_238=AABB class_1542=ItemEntity class_2338$class_2339=BlockPos$MutableBlockPos class_1333=LookControl class_1335=MoveControl class_1334=JumpControl class_1331=FlyingMoveControl',
        'class_5757=SmoothSwimmingMoveControl class_1332=SmoothSwimmingLookControl class_1409=GroundPathNavigation class_1407=FlyingPathNavigation class_1410=WallClimberNavigation class_1412=WaterBoundPathNavigation',
        'class_5766=AmphibiousPathNavigation class_2945$class_9222=SynchedEntityData$Builder class_9279=CustomData class_2371=NonNullList class_2561=Component class_5250=MutableComponent class_1269=InteractionResult',
        'class_1271=InteractionResultHolder class_5425=ServerLevelAccessor class_4538=LevelReader class_1936=LevelAccessor class_3610=FluidState class_8109=DamageSources class_4051=TargetingConditions class_1767=DyeColor',
        'class_7922=DefaultedRegistry class_3222=ServerPlayer class_2586=BlockEntity class_2400=SimpleParticleType class_1324=AttributeInstance class_1750=BlockPlaceContext class_1838=UseOnContext class_1277=SimpleContainer class_1263=Container',
        'class_259=Shapes class_265=VoxelShape class_1928=GameRules class_2689=StateDefinition class_2690=StateDefinition$Builder',
        'class_1492=AbstractChestedHorse',
        'class_2960=ResourceLocation class_2378=Registry class_7923=BuiltInRegistries class_7924=Registries class_5321=ResourceKey class_6880=Holder class_6862=TagKey class_3414=SoundEvent class_3417=SoundEvents class_1293=MobEffectInstance class_1294=MobEffects class_1352=Goal class_1355=GoalSelector class_1282=DamageSource',
        // Forge 1.7 - 1.16 (MCP class names) and other readable aliases
        'ModelRenderer=ModelPart RendererModel=ModelPart ModelBase=EntityModel SegmentedModel=ListModel AgeableModel=AgeableListModel BipedModel=HumanoidModel ModelBiped=HumanoidModel ModelQuadruped=QuadrupedModel ModelPlayer=PlayerModel MathHelper=Mth LivingRenderer=LivingEntityRenderer RenderLiving=MobRenderer RenderLivingBase=LivingEntityRenderer RenderBiped=HumanoidMobRenderer BipedRenderer=HumanoidMobRenderer Render=EntityRenderer LayerRenderer=RenderLayer EntityRendererManager=EntityRenderDispatcher RenderManager=EntityRenderDispatcher MatrixStack=PoseStack IRenderTypeBuffer=MultiBufferSource IVertexBuilder=VertexConsumer AbstractEyesLayer=EyesLayer',
        'EntityClassification=MobCategory EntityType$IFactory=EntityType$EntityFactory EntitySize=EntityDimensions AttributeModifierMap=AttributeSupplier AttributeModifierMap$MutableAttribute=AttributeSupplier$Builder SharedMonsterAttributes=Attributes MobEntity=Mob EntityLiving=Mob EntityLivingBase=LivingEntity CreatureEntity=PathfinderMob EntityCreature=PathfinderMob AgeableEntity=AgeableMob EntityAgeable=AgeableMob AnimalEntity=Animal EntityAnimal=Animal TameableEntity=TamableAnimal EntityTameable=TamableAnimal MonsterEntity=Monster EntityMob=Monster BoatEntity=Boat EntityBoat=Boat AbstractVillagerEntity=AbstractVillager AbstractMinecartEntity=AbstractMinecart EntityMinecart=AbstractMinecart FlyingEntity=FlyingMob WaterMobEntity=WaterAnimal EntityWaterMob=WaterAnimal AbstractFishEntity=AbstractFish PlayerEntity=Player EntityPlayer=Player ProjectileEntity=Projectile AbstractArrowEntity=AbstractArrow EntityArrow=AbstractArrow EntityThrowable=ThrowableProjectile',
        'RegistryKey=ResourceKey EntityDataManager=SynchedEntityData DataParameter=EntityDataAccessor DataSerializers=EntityDataSerializers EquipmentSlotType=EquipmentSlot EntityEquipmentSlot=EquipmentSlot HandSide=HumanoidArm EnumHandSide=HumanoidArm Hand=InteractionHand Vector3d=Vec3 Vec3d=Vec3 World=Level EnumFacing=Direction Random=RandomSource',
        'Food=FoodProperties Food$Builder=FoodProperties$Builder IItemTier=Tier ItemTier=Tiers IArmorMaterial=ArmorMaterial ArmorMaterial=ArmorMaterial ToolItem=DiggerItem ItemSword=SwordItem ItemPickaxe=PickaxeItem ItemAxe=AxeItem ItemSpade=ShovelItem ItemHoe=HoeItem ItemArmor=ArmorItem ItemFood=FoodItem ItemMonsterPlacer=SpawnEggItem ItemGroup=CreativeModeTab AbstractBlock=BlockBehaviour AbstractBlock$Properties=BlockBehaviour$Properties Block$Properties=BlockBehaviour$Properties MusicDiscItem=RecordItem FishBucketItem=MobBucketItem EffectInstance=MobEffectInstance Effects=MobEffects',
        'StairsBlock=StairBlock TrapDoorBlock=TrapDoorBlock RotatedPillarBlock=RotatedPillarBlock HorizontalBlock=HorizontalDirectionalBlock BlockHorizontal=HorizontalDirectionalBlock CropsBlock=CropBlock AbstractButtonBlock=ButtonBlock ContainerBlock=BaseEntityBlock Identifier=ResourceLocation Registry=Registry ForgeSpawnEggItem=SpawnEggItem DeferredSpawnEggItem=SpawnEggItem',
        // Yarn names (mods built against a development jar)
        'ModelPartBuilder=CubeListBuilder ModelPartData=PartDefinition ModelData=MeshDefinition TexturedModelData=LayerDefinition ModelTransform=PartPose Dilation=CubeDeformation SinglePartEntityModel=HierarchicalModel BipedEntityModel=HumanoidModel QuadrupedEntityModel=QuadrupedModel EntityModelLayer=ModelLayerLocation MobEntityRenderer=MobRenderer SpawnGroup=MobCategory EntityAttributes=Attributes DefaultAttributeContainer$Builder=AttributeSupplier$Builder PathAwareEntity=PathfinderMob PassiveEntity=AgeableMob HostileEntity=Monster'
    ]);

    // readable names that differ between tool chains; only consulted for the kind of object they belong to
    const PART_ALIASES = unpack([
        'rotateAngleX=xRot rotateAngleY=yRot rotateAngleZ=zRot rotationPointX=x rotationPointY=y rotationPointZ=z pitch=xRot yaw=yRot roll=zRot pivotX=x pivotY=y pivotZ=z scaleX=xScale scaleY=yScale scaleZ=zScale showModel=visible isHidden=isHidden hidden=skipDraw',
        'offsetX=offsetX offsetY=offsetY offsetZ=offsetZ positionX=x positionY=y positionZ=z rotationX=xRot rotationY=yRot rotationZ=zRot textureWidth=texWidth textureHeight=texHeight childModels=children cubeList=cubes'
    ]);
    const PART_METHODS = unpack(['setRotationPoint=setPos setPivot=setPos setTextureOffset=texOffs setTextureSize=setTexSize addCuboid=addBox uv=texOffs mirrored=mirror cuboid=addBox setAngles=setRotation rotate=translateAndRotate func_78793_a=setPos resetTransform=resetPose setTexture=setTexSize postRender=translateAndRotate']);

    const classCache = new Map();
    const lookup = name => {
        const srg = /^([mf])_(\d+)_$/.exec(name);
        if (srg) return srg[1] === 'm' ? SRG_METHODS.get(srg[2]) : SRG_FIELDS.get(srg[2]) || CONSTANTS().forge(srg[2]);
        if (/^(func|field)_\d+/.test(name)) { const known = MCP.get(name) || FABRIC.get(name), n = known ? null : /^field_(\d+)$/.exec(name); return known || (n ? CONSTANTS().fabric(n[1]) : undefined); }
        if (/^method_\d+$/.test(name)) return FABRIC.get(name);
        return undefined;
    };

    return {
        /** Simple official class name: "net/minecraft/class_630" -> "ModelPart", "net/x/EntityType$Builder" -> "EntityType$Builder". */
        cls(internal) {
            if (!internal) return '';
            let c = classCache.get(internal);
            if (c === undefined) {
                const simple = internal.slice(internal.lastIndexOf('/') + 1);
                c = /^net\/minecraft\/|^com\/mojang\//.test(internal) || CLASSES.has(simple) ? (CLASSES.get(simple) || simple) : simple;
                classCache.set(internal, c);
            }
            return c;
        },
        method(name) { return lookup(name) || name; },
        field(name) { return lookup(name) || name; },
        partField(name) { const n = lookup(name) || name; return PART_ALIASES.get(n) || n; },
        partMethod(name) { const n = lookup(name) || name; return PART_METHODS.get(n) || n; },
        /** True when the name is obfuscated and unknown. */
        unknown(name) { return /^(?:[mf]_\d+_|(?:func|field)_\d+\w*|method_\d+|class_\d+)$/.test(name) && !lookup(name); },
        isMinecraft(internal) { return /^(?:net\/minecraft|com\/mojang)\//.test(internal || ''); }
    };
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { JavaNames };
} else if (typeof self !== 'undefined') {
    self.JavaNames = JavaNames;
}
