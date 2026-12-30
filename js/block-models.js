/**
 * Java blockstates and block models -> Bedrock geometry, states, permutations and material instances.
 *
 *   BlockModels.library(files)                files = Map(jar path -> parsed JSON) of all block and item models
 *   BlockModels.block({ ns, id, state, lib, code, wide, scripting, fallback })
 *        -> { kind, format, states, traits, scripts, geometry (file) | null, full, main, perms: [{ when, comps }], box, textures: Map(instance -> { texture, tint }), notes, ... }
 *   BlockModels.item(lib, 'mod:item/x')       -> { flat: [textures], handheld } | { elements, model, display } | { special } | null
 *   BlockModels.cubes(elements, lib, model, use)   the shared part: Java elements -> Bedrock cubes
 *
 * "code" is the record made by js/java-items.js; everything also works without it. js/bedrock-blocks.js writes the files.
 * Axis rules (the same ones Blockbench uses): x is mirrored around the middle of the block, up and down textures are turned by 180 degrees,
 * and a blockstate's { x, y } becomes a rotation of [-x, -y, 0].
 */

/* global BoneMath */
const BlockModels = (() => {
    'use strict';
    const Bones = typeof BoneMath !== 'undefined' ? BoneMath : require('./bone-math.js').BoneMath;

    // ------------------------------------------------------------------ standard shapes
    // name<parent|texture=other|boxes     box: x0 y0 z0 x1 y1 z1 [axis angle @ origin (s = stretched back to full size)];sides:texture[uv]^turn
    const TEMPLATES = new Map(`
cube<||0 0 0 16 16 16;d:down,u:up,n:north,s:south,w:west,e:east
cube_all<cube|down=all,up=all,north=all,east=all,south=all,west=all|
cube_mirrored<||0 0 0 16 16 16;d:down[16 0 0 16],u:up[16 0 0 16],n:north[16 0 0 16],s:south[16 0 0 16],w:west[16 0 0 16],e:east[16 0 0 16]
cube_mirrored_all<cube_mirrored|down=all,up=all,north=all,east=all,south=all,west=all|
cube_bottom_top<cube|down=bottom,up=top,north=side,east=side,south=side,west=side|
cube_column<cube|down=end,up=end,north=side,east=side,south=side,west=side|
cube_column_horizontal<|down=end,up=end,north=side,east=side,south=side,west=side|0 0 0 16 16 16;d:down,u:up^180,n:north,s:south,w:west,e:east
cube_column_mirrored<cube_mirrored|down=end,up=end,north=side,east=side,south=side,west=side|
cube_directional<||0 0 0 16 16 16;d:down^180,u:up,n:north,s:south,w:west^270,e:east^90
cube_top<cube|down=side,up=top,north=side,east=side,south=side,west=side|
cross<||0.8 0 8 15.2 16 8 y45@8 8 8s;ns:cross[0 0 16 16]/8 0 0.8 8 16 15.2 y45@8 8 8s;we:cross[0 0 16 16]|flat
tinted_cross<||0.8 0 8 15.2 16 8 y45@8 8 8s;ns:cross[0 0 16 16]!/8 0 0.8 8 16 15.2 y45@8 8 8s;we:cross[0 0 16 16]!|flat
crop<||4 -1 0 4 15 16;w:crop[0 0 16 16],e:crop[16 0 0 16]/12 -1 0 12 15 16;w:crop[16 0 0 16],e:crop[0 0 16 16]/0 -1 4 16 15 4;n:crop[0 0 16 16],s:crop[16 0 0 16]/0 -1 12 16 15 12;n:crop[16 0 0 16],s:crop[0 0 16 16]|flat
carpet<||0 0 0 16 1 16;dunswe:wool
coral_fan<||8 0 0 24 0 16 z22.5@8 0 0;u:fan[0 0 16 16]^90,d:fan[0 16 16 0]^270/-8 0 0 8 0 16 z-22.5@8 0 0;u:fan[0 0 16 16]^270,d:fan[0 16 16 0]^90/0 0 8 16 0 24 x-22.5@0 0 8;u:fan[16 16 0 0],d:fan[16 0 0 16]/0 0 -8 16 0 8 x22.5@0 0 8;u:fan[0 0 16 16],d:fan[0 16 16 0]|flat
coral_wall_fan<||0 8 0 16 8 16 x22.5@8 8 14s;u:fan,d:fan[16 16 0 0]/0 8 0 16 8 16 x-22.5@8 8 14s;u:fan,d:fan[16 16 0 0]|flat
button<||5 0 6 11 2 10;dunswe:texture
button_inventory<||5 6 6 11 10 10;d:texture,u:texture[5 10 11 6],ns:texture[5 12 11 16],we:texture[6 12 10 16]
button_pressed<||5 0 6 11 1.02 10;du:texture,ns:texture[5 14 11 15],we:texture[6 14 10 15]
custom_fence_inventory<||6 0 0 10 16 4;nes:texture[0 0 4 16],w:texture,ud:texture[4 0 8 4]/6 0 12 10 16 16;nsw:texture[0 0 4 16],e:texture,ud:texture[4 0 8 4]/7 12 4 9 15 12;ew:texture[8 0 16 3],u:texture[11 7 13 15],d:texture[11 15 13 7]/7 12 -2 9 15 0;n:texture[13 4 15 7],ew:texture[8 0 10 3],ud:texture[11 7 13 9]/7 12 16 9 15 18;ew:texture[14 0 16 3],s:texture[13 4 15 7],ud:texture[11 13 13 15]/7 6 4 9 9 12;ew:texture[8 0 16 3],u:texture[11 7 13 15],d:texture[11 15 13 7]/7 6 -2 9 9 0;n:texture[13 4 15 7],ew:texture[8 0 10 3],ud:texture[11 13 13 15]/7 6 16 9 9 18;ew:texture[14 0 16 3],s:texture[13 4 15 7],ud:texture[11 13 13 15]
custom_fence_post<||6 0 6 10 16 10;ud:texture[4 0 8 4],nesw:texture[0 0 4 16]
custom_fence_side_east<||7 12 7 16 15 9;ns:texture[4 4 13 7],e:texture[13 4 15 7],u:texture[13 7 15 16]^270,d:texture[13 7 15 16]^90/7 6 7 16 9 9;ns:texture[4 4 13 7],e:texture[13 4 15 7],u:texture[13 7 15 16]^270,d:texture[13 7 15 16]^90
custom_fence_side_north<||7 12 0 9 15 9;n:texture[13 4 15 7]^180,ew:texture[4 4 13 7],ud:texture[13 7 15 16]/7 6 0 9 9 9;n:texture[13 4 15 7]^180,ew:texture[4 4 13 7],ud:texture[13 7 15 16]
custom_fence_side_south<||7 12 7 9 15 16;ew:texture[4 4 13 7],s:texture[13 4 15 7],ud:texture[13 7 15 16]/7 6 7 9 9 16;ew:texture[4 4 13 7],s:texture[13 4 15 7],ud:texture[13 7 15 16]
custom_fence_side_west<||0 12 7 9 15 9;ns:texture[4 4 13 7],w:texture[15 4 13 7],u:texture[13 7 15 16]^270,d:texture[13 7 15 16]^90/0 6 7 9 9 9;ns:texture[4 4 13 7],w:texture[15 4 13 7],u:texture[13 7 15 16]^270,d:texture[13 7 15 16]^90
door_bottom_left<||0 0 0 3 16 16;d:bottom[16 13 0 16]^90,n:bottom[3 0 0 16],sw:bottom,e:bottom[16 0 0 16]|flat
door_bottom_left_open<||0 0 0 3 16 16;d:bottom[0 16 16 13]^90,n:bottom[0 0 3 16],se:bottom,w:bottom[16 0 0 16]|flat
door_bottom_right<||0 0 0 3 16 16;d:bottom[0 13 16 16]^90,n:bottom[3 0 0 16],se:bottom,w:bottom[16 0 0 16]|flat
door_bottom_right_open<||0 0 0 3 16 16;d:bottom[16 16 0 13]^90,ns:bottom[3 0 0 16],w:bottom,e:bottom[16 0 0 16]|flat
door_top_left<||0 0 0 3 16 16;u:top[0 3 16 0]^90,n:top[3 0 0 16],sw:top,e:top[16 0 0 16]|flat
door_top_left_open<||0 0 0 3 16 16;u:top[0 3 16 0]^270,n:top[0 0 3 16],se:top,w:top[16 0 0 16]|flat
door_top_right<||0 0 0 3 16 16;u:top[0 0 16 3]^270,n:top[3 0 0 16],se:top,w:top[16 0 0 16]|flat
door_top_right_open<||0 0 0 3 16 16;u:top[0 0 16 3]^90,ns:top[3 0 0 16],w:top,e:top[16 0 0 16]|flat
fence_inventory<||6 0 0 10 16 4;d:texture[6 0 10 4],unsw:texture,e:texture[0 0 4 16]/6 0 12 10 16 16;d:texture[6 12 10 16],unsw:texture,e:texture[12 0 16 16]/7 12 0 9 15 16;duwe:texture/7 12 -2 9 15 0;d:texture[7 0 9 2],u:texture[7 14 9 16],n:texture,w:texture[14 1 16 4],e:texture[0 1 2 4]/7 12 16 9 15 18;d:texture[7 14 9 16],u:texture[7 0 9 2],s:texture,w:texture[0 1 2 4],e:texture[14 1 16 4]/7 6 0 9 9 16;duwe:texture/7 6 -2 9 9 0;d:texture[7 0 9 2],u:texture[7 14 9 16],n:texture,w:texture[14 7 16 10],e:texture[0 7 2 10]/7 6 16 9 9 18;d:texture[7 14 9 16],u:texture[7 0 9 2],s:texture,w:texture[0 7 2 10],e:texture[14 7 16 10]
fence_post<||6 0 6 10 16 10;dunswe:texture
fence_side<||7 12 0 9 15 9;d:texture[7 0 9 9],unw:texture,e:texture[0 1 9 4]/7 6 0 9 9 9;d:texture[7 0 9 9],unw:texture,e:texture[0 7 9 10]
flower_pot_cross<|flowerpot=block/flower_pot,dirt=block/dirt|5 0 5 6 6 11;dunswe:flowerpot/10 0 5 11 6 11;dunswe:flowerpot/6 0 5 10 6 6;duns:flowerpot/6 0 10 10 6 11;duns:flowerpot/6 0 6 10 4 10;d:flowerpot[6 12 10 16],u:dirt/2.6 4 8 13.4 16 8 y45@8 8 8s;ns:plant[0 0 16 16]/8 4 2.6 8 16 13.4 y45@8 8 8s;we:plant[0 0 16 16]|flat
tinted_flower_pot_cross<|flowerpot=block/flower_pot,dirt=block/dirt|5 0 5 6 6 11;dunswe:flowerpot/10 0 5 11 6 11;dunswe:flowerpot/6 0 5 10 6 6;duns:flowerpot/6 0 10 10 6 11;duns:flowerpot/6 0 6 10 4 10;d:flowerpot[6 12 10 16],u:dirt/2.6 4 8 13.4 16 8 y45@8 8 8s;ns:plant[0 0 16 16]!/8 4 2.6 8 16 13.4 y45@8 8 8s;we:plant[0 0 16 16]!|flat
stairs<||0 0 0 16 8 16;d:bottom,u:top,nswe:side/8 8 0 16 16 16;u:top,nswe:side
inner_stairs<||0 0 0 16 8 16;d:bottom,u:top,nswe:side/8 8 0 16 16 16;u:top,nswe:side/0 8 8 8 16 16;u:top,nsw:side
outer_stairs<||0 0 0 16 8 16;d:bottom,u:top,nswe:side/8 8 8 16 16 16;u:top,nswe:side
leaves<||0 0 0 16 16 16;dunswe:all!
orientable<orientable_with_bottom|bottom=top|
orientable_vertical<cube|down=side,up=front,north=side,east=side,south=side,west=side|
orientable_with_bottom<cube|down=bottom,up=top,north=front,east=side,south=side,west=side|
pressure_plate_down<||1 0 1 15 0.5 15;du:texture,nswe:texture[1 15 15 15.5]
pressure_plate_up<||1 0 1 15 1 15;dunswe:texture
rail_flat<||0 1 0 16 1 16;d:rail[0 16 16 0],u:rail|flat
rail_curved<||0 1 0 16 1 16;d:rail[0 16 16 0],u:rail|flat
template_rail_raised_ne<||0 9 0 16 9 16 x45@8 9 8s;d:rail[0 16 16 0],u:rail|flat
template_rail_raised_sw<||0 9 0 16 9 16 x-45@8 9 8s;d:rail[0 16 16 0],u:rail|flat
slab<||0 0 0 16 8 16;d:bottom,u:top,nswe:side
slab_top<||0 8 0 16 16 16;d:bottom,u:top,nswe:side
template_anvil<|body=block/anvil|2 0 2 14 4 14;du:body^180,ns:body,w:body[0 2 4 14]^90,e:body[4 2 0 14]^270/4 4 3 12 5 13;u:body^180,ns:body,w:body[4 3 5 13]^90,e:body[5 3 4 13]^270/6 5 4 10 10 12;ns:body,w:body[5 4 10 12]^90,e:body[10 4 5 12]^270/3 10 0 13 16 16;d:body^180,u:top^180,ns:body,w:body[10 0 16 16]^90,e:body[16 0 10 16]^270
template_azalea<|plant=block/azalea_plant|0 16 0 16 16 16;d:top[0 16 16 0],u:top/0 5 0 16 16 0.01;n:side,s:side[16 0 0 11]/0 5 15.99 16 16 16;n:side[16 0 0 11],s:side/0 5 0 0.01 16 16;w:side,e:side[16 0 0 11]/15.99 5 0 16 16 16;w:side[16 0 0 11],e:side/0.1 0 8 15.9 15.9 8 y45@8 8 8s;ns:plant[0 0 16 16]/8 0 0.1 8 15.9 15.9 y45@8 8 8s;we:plant[0 0 16 16]
template_campfire<|log=block/campfire_log|1 0 0 5 4 16;ns:log[0 4 4 8],e:lit_log[0 1 16 5],w:log[16 0 0 4],ud:log[0 0 16 4]^90/0 3 11 16 7 15;n:lit_log[16 0 0 4],ew:log[0 4 4 8],s:lit_log[0 0 16 4],u:log[0 0 16 4]^180,d:lit_log[0 4 16 8]/11 0 0 15 4 16;ns:log[0 4 4 8],e:log[0 0 16 4],w:lit_log[16 1 0 5],ud:log[0 0 16 4]^90/0 3 1 16 7 5;n:lit_log[0 0 16 4],ew:log[0 4 4 8],s:lit_log[16 0 0 4],u:log[0 0 16 4]^180,d:lit_log[0 4 16 8]/5 0 0 11 1 16;n:log[0 15 6 16],s:log[10 15 16 16],u:lit_log[0 8 16 14]^90,d:log[0 8 16 14]^90/0.8 1 8 15.2 17 8 y45@8 8 8s;ns:fire[0 0 16 16]/8 1 0.8 8 17 15.2 y45@8 8 8s;we:fire[0 0 16 16]
template_candle<||7 0 7 9 6 9;nesw:all[0 8 2 14],u:all[0 6 2 8],d:all[0 14 2 16]/7.5 6 8 8.5 7 8 y45@8 6 8;ns:all[0 5 1 6]/7.5 6 8 8.5 7 8 y-45@8 6 8;ns:all[0 5 1 6]
template_two_candles<||5 0 7 7 5 9;nesw:all[0 8 2 13],u:all[0 6 2 8],d:all[0 14 2 16]/5.5 5 8 6.5 6 8 y45@6 5 8;n:all[0 5 1 6],s:all[1 5 0 6]/5.5 5 8 6.5 6 8 y-45@6 5 8;n:all[0 5 1 6],s:all[1 5 0 6]/9 0 6 11 6 8;nesw:all[0 8 2 14],u:all[0 6 2 8],d:all[0 14 2 16]/9.5 6 7 10.5 7 7 y45@10 6 7;ns:all[0 5 1 6]/9.5 6 7 10.5 7 7 y-45@10 6 7;ns:all[0 5 1 6]
template_three_candles<||7 0 9 9 3 11;nesw:all[0 8 2 11],u:all[0 6 2 8],d:all[0 14 2 16]/7.5 3 10 8.5 4 10 y45@8 3 10;n:all[0 5 1 6],s:all[1 5 0 6]/7.5 3 10 8.5 4 10 y-45@8 3 10;n:all[0 5 1 6],s:all[1 5 0 6]/5 0 7 7 5 9;nesw:all[0 8 2 13],u:all[0 6 2 8],d:all[0 14 2 16]/5.5 5 8 6.5 6 8 y45@6 5 8;n:all[0 5 1 6],s:all[1 5 0 6]/5.5 5 8 6.5 6 8 y-45@6 5 8;n:all[0 5 1 6],s:all[1 5 0 6]/8 0 6 10 6 8;nesw:all[0 8 2 14],u:all[0 6 2 8],d:all[0 14 2 16]/8.5 6 7 9.5 7 7 y45@9 6 7;ns:all[0 5 1 6]/8.5 6 7 9.5 7 7 y-45@9 6 7;ns:all[0 5 1 6]
template_four_candles<||6 0 8 8 3 10;nesw:all[0 8 2 11],u:all[0 6 2 8],d:all[0 14 2 16]/6.5 3 9 7.5 4 9 y45@7 3 9;n:all[0 5 1 6],s:all[1 5 0 6]/6.5 3 9 7.5 4 9 y-45@7 3 9;n:all[0 5 1 6],s:all[1 5 0 6]/9 0 8 11 5 10;nesw:all[0 8 2 13],u:all[0 6 2 8],d:all[0 14 2 16]/9.5 5 9 10.5 6 9 y45@10 5 9;n:all[0 5 1 6],s:all[1 5 0 6]/9.5 5 9 10.5 6 9 y-45@10 5 9;n:all[0 5 1 6],s:all[1 5 0 6]/5 0 5 7 5 7;nesw:all[0 8 2 13],u:all[0 6 2 8],d:all[0 14 2 16]/5.5 5 6 6.5 6 6 y45@6 5 6;n:all[0 5 1 6],s:all[1 5 0 6]/5.5 5 6 6.5 6 6 y-45@6 5 6;n:all[0 5 1 6],s:all[1 5 0 6]/8 0 5 10 6 7;nesw:all[0 8 2 14],u:all[0 6 2 8],d:all[0 14 2 16]/8.5 6 6 9.5 7 6 y45@9 6 6;ns:all[0 5 1 6]/8.5 6 6 9.5 7 6 y-45@9 6 6;ns:all[0 5 1 6]
template_command_block<cube_directional|down=side,up=side,north=front,east=side,south=back,west=side|
template_farmland<||0 0 0 16 15 16;dnswe:dirt,u:top
template_fence_gate<||0 5 7 2 16 9;duswe:texture,n:texture[0 0 2 11]/14 5 7 16 16 9;duswe:texture,n:texture[14 0 16 11]/6 6 7 8 15 9;duswe:texture,n:texture[6 1 8 10]/8 6 7 10 15 9;duswe:texture,n:texture[8 1 10 10]/2 6 7 6 9 9;dus:texture,n:texture[2 7 6 10]/2 12 7 6 15 9;dus:texture,n:texture[2 1 6 4]/10 6 7 14 9 9;dus:texture,n:texture[10 7 14 10]/10 12 7 14 15 9;dus:texture,n:texture[10 1 14 4]
template_fence_gate_open<||0 5 7 2 16 9;duswe:texture,n:texture[0 0 2 11]/14 5 7 16 16 9;duswe:texture,n:texture[14 0 16 11]/0 6 13 2 15 15;d:texture[0 13 2 15],usw:texture,n:texture[0 1 2 10],e:texture[13 1 15 10]/14 6 13 16 15 15;d:texture[14 13 16 15],usw:texture,n:texture[14 1 16 10],e:texture[13 1 15 10]/0 6 9 2 9 13;d:texture[0 9 2 13],u:texture,we:texture[13 7 15 10]/0 12 9 2 15 13;d:texture[0 9 2 13],u:texture,we:texture[13 1 15 4]/14 6 9 16 9 13;d:texture[14 9 16 13],u:texture,we:texture[13 7 15 10]/14 12 9 16 15 13;d:texture[14 9 16 13],u:texture,we:texture[13 1 15 4]
template_fence_gate_wall<||0 2 7 2 13 9;du:texture,ns:texture[0 0 2 11],we:texture[7 0 9 11]/14 2 7 16 13 9;du:texture,ns:texture[14 0 16 11],we:texture[7 0 9 11]/6 3 7 8 12 9;du:texture,ns:texture[6 1 8 10],we:texture[7 1 9 10]/8 3 7 10 12 9;du:texture,ns:texture[8 1 10 10],we:texture[7 1 9 10]/2 3 7 6 6 9;du:texture,ns:texture[2 7 6 10]/2 9 7 6 12 9;du:texture,ns:texture[2 1 6 4]/10 3 7 14 6 9;du:texture,ns:texture[10 7 14 10]/10 9 7 14 12 9;du:texture,ns:texture[10 1 14 4]
template_fence_gate_wall_open<||0 2 7 2 13 9;du:texture,ns:texture[0 0 2 11],we:texture[7 0 9 11]/14 2 7 16 13 9;du:texture,ns:texture[14 0 16 11],we:texture[7 0 9 11]/0 3 13 2 12 15;d:texture[0 13 2 15],u:texture,ns:texture[0 1 2 10],we:texture[13 1 15 10]/14 3 13 16 12 15;d:texture[14 13 16 15],u:texture,ns:texture[14 1 16 10],we:texture[13 1 15 10]/0 3 9 2 6 13;d:texture[0 9 2 13],u:texture,we:texture[13 7 15 10]/0 9 9 2 12 13;d:texture[0 9 2 13],u:texture,we:texture[13 1 15 4]/14 3 9 16 6 13;d:texture[14 9 16 13],u:texture,we:texture[13 7 15 10]/14 9 9 16 12 13;d:texture[14 9 16 13],u:texture,we:texture[13 1 15 4]
template_glass_pane_noside<||7 0 7 9 16 9;n:pane[9 0 7 16]|flat
template_glass_pane_noside_alt<||7 0 7 9 16 9;e:pane|flat
template_glass_pane_post<||7 0 7 9 16 9;du:edge|flat
template_glass_pane_side<||7 0 0 9 16 7;d:edge[7 0 9 7],un:edge,w:pane[16 0 9 16],e:pane|flat
template_glass_pane_side_alt<||7 0 9 9 16 16;ds:edge,u:edge[7 0 9 7],w:pane[7 0 0 16],e:pane|flat
template_glazed_terracotta<cube||0 0 0 16 16 16;duw:pattern,n:pattern^90,s:pattern^270,e:pattern^180
template_hanging_lantern<||5 1 5 11 8 11;du:lantern[0 9 6 15],nswe:lantern[0 2 6 9]/6 8 6 10 10 10;du:lantern[1 10 5 14],nswe:lantern[1 0 5 2]/6.5 11 8 9.5 15 8 y45@8 8 8;n:lantern[14 1 11 5],s:lantern[11 1 14 5]/8 10 6.5 8 16 9.5 y45@8 8 8;w:lantern[14 6 11 12],e:lantern[11 6 14 12]
template_lantern<||5 0 5 11 7 11;du:lantern[0 9 6 15],nswe:lantern[0 2 6 9]/6 7 6 10 9 10;u:lantern[1 10 5 14],nswe:lantern[1 0 5 2]/6.5 9 8 9.5 11 8 y45@8 8 8;n:lantern[14 1 11 3],s:lantern[11 1 14 3]/8 9 6.5 8 11 9.5 y45@8 8 8;w:lantern[14 10 11 12],e:lantern[11 10 14 12]
template_orientable_trapdoor_bottom<||0 0 0 16 3 16;d:texture,u:texture[0 16 16 0],nswe:texture[0 0 16 3]
template_orientable_trapdoor_open<||0 0 13 16 16 16;d:texture,u:texture[0 3 16 0],ns:texture[0 16 16 0],w:texture[0 0 16 3]^90,e:texture[0 3 16 0]^90
template_orientable_trapdoor_top<||0 13 0 16 16 16;dnswe:texture,u:texture[0 16 16 0]
template_trapdoor_bottom<||0 0 0 16 3 16;du:texture,nswe:texture[0 16 16 13]
template_trapdoor_open<||0 0 13 16 16 16;d:texture[0 13 16 16],u:texture[0 16 16 13],ns:texture,w:texture[16 0 13 16],e:texture[13 0 16 16]
template_trapdoor_top<||0 13 0 16 16 16;du:texture,nswe:texture[0 16 16 13]
template_single_face<||0 0 0 16 16 0;n:texture
template_torch<||7 0 7 9 10 9;d:torch[7 13 9 15],u:torch[7 6 9 8]/7 0 0 9 16 16;we:torch/0 0 7 16 16 9;ns:torch|flat
template_torch_wall<||-1 3.5 7 1 13.5 9 z-22.5@0 3.5 8;d:torch[7 13 9 15],u:torch[7 6 9 8]/-1 3.5 0 1 19.5 16 z-22.5@0 3.5 8;we:torch[0 0 16 16]/-8 3.5 7 8 19.5 9 z-22.5@0 3.5 8;ns:torch[0 0 16 16]|flat
template_wall_post<||4 0 4 12 16 12;dunswe:wall
template_wall_side<||5 0 0 11 14 8;dunwe:wall
template_wall_side_tall<||5 0 0 11 16 8;dunwe:wall
wall_inventory<||4 0 4 12 16 12;dunswe:wall/5 0 0 11 13 16;dunswe:wall
template_seagrass<||0 0 4 16 16 4;ns:texture/12 0 0 12 16 16;we:texture/4 0 0 4 16 16;we:texture/0 0 12 16 16 12;ns:texture
template_turtle_egg<||5 0 4 9 7 8;du:all[0 0 4 4],nswe:all[1 4 5 11]
stem_fruit<||0 -1 8 16 7 8 y45@8 8 8s;n:stem[0 0 16 8]!,s:stem[16 0 0 8]!/8 -1 0 8 7 16 y45@8 8 8s;w:stem[0 0 16 8]!,e:stem[16 0 0 8]!/0 0 8 9 16 8;n:upperstem[9 0 0 16]!,s:upperstem!|flat
pointed_dripstone<||0.8 0 8 15.2 16 8 y45@8 8 8s;ns:cross[0 0 16 16]/8 0 0.8 8 16 15.2 y45@8 8 8s;we:cross[0 0 16 16]
template_daylight_detector<||0 0 0 16 6 16;dnswe:side,u:top
template_chain<|all=texture|6.5 0 8 9.5 16 8 y45@8 8 8;n:all[3 0 0 16],s:all[0 0 3 16]/8 0 6.5 8 16 9.5 y45@8 8 8;w:all[6 0 3 16],e:all[3 0 6 16]
door_bottom<door_bottom_left||
door_bottom_rh<door_bottom_right||
door_top<door_top_left||
door_top_rh<door_top_right||`.trim().split('\n').map(line => [line.slice(0, line.indexOf('<')), line.slice(line.indexOf('<') + 1)]));
    const FACES = { d: 'down', u: 'up', n: 'north', s: 'south', w: 'west', e: 'east' };

    function template(name) {
        const text = TEMPLATES.get(name);
        if (text === undefined) return null;
        const [parent, textures, boxes, flat] = text.split('|'), m = { textures: {} };
        if (parent) m.parent = 'minecraft:block/' + parent;
        for (const t of textures ? textures.split(',') : []) { const [k, v] = t.split('='); m.textures[k] = v.includes('/') ? 'minecraft:' + v : '#' + v; }
        if (boxes) m.elements = boxes.split('/').map(box => {
            const [place, sides] = box.split(';'), [numbers, turn] = place.split(/ (?=[xyz]-?\d)/), n = numbers.split(' ').map(Number), e = { from: n.slice(0, 3), to: n.slice(3), faces: {} };
            if (turn) { const q = /^([xyz])(-?[\d.]+)@([-\d. ]+)(s?)$/.exec(turn); e.rotation = { axis: q[1], angle: +q[2], origin: q[3].split(' ').map(Number), rescale: !!q[4] }; }
            for (const side of sides.split(/,(?=[dunswe]+:)/)) {
                const q = /^([dunswe]+):([\w]+)(?:\[([-\d. ]+)\])?(?:\^(\d+))?(!?)$/.exec(side);
                for (const c of q[1]) { const f = e.faces[FACES[c]] = { texture: '#' + q[2] }; if (q[3]) f.uv = q[3].split(' ').map(Number); if (q[4]) f.rotation = +q[4]; if (q[5]) f.tintindex = 0; }
            }
            return e;
        });
        if (flat) m.ambientocclusion = false;
        return m;
    }

    // ------------------------------------------------------------------ standard textures
    const pairs = t => new Map(t.trim().split(/\s+/).map(p => p.split('=')));
    const DYES = 'light_blue light_gray white orange magenta yellow lime pink gray cyan purple blue brown green red black'.split(' ');
    const RENAMED = pairs(`bricks=brick cobweb=web andesite=stone_andesite diorite=stone_diorite granite=stone_granite polished_andesite=stone_andesite_smooth polished_diorite=stone_diorite_smooth polished_granite=stone_granite_smooth
        stone_bricks=stonebrick mossy_stone_bricks=stonebrick_mossy cracked_stone_bricks=stonebrick_cracked chiseled_stone_bricks=stonebrick_carved mossy_cobblestone=cobblestone_mossy smooth_stone=stone_slab_top smooth_stone_slab_side=stone_slab_side
        sandstone=sandstone_normal chiseled_sandstone=sandstone_carved cut_sandstone=sandstone_smooth red_sandstone=red_sandstone_normal chiseled_red_sandstone=red_sandstone_carved cut_red_sandstone=red_sandstone_smooth
        nether_bricks=nether_brick red_nether_bricks=red_nether_brick end_stone_bricks=end_bricks terracotta=hardened_clay grass_block_side=grass_side_carried grass_block_top=grass_carried podzol_top=dirt_podzol_top podzol_side=dirt_podzol_side farmland=farmland_dry farmland_moist=farmland_wet dirt_path_top=grass_path_top dirt_path_side=grass_path_side rooted_dirt=dirt_with_roots
        quartz_pillar=quartz_block_lines quartz_pillar_top=quartz_block_lines_top chiseled_quartz_block=quartz_block_chiseled chiseled_quartz_block_top=quartz_block_chiseled_top nether_quartz_ore=quartz_ore prismarine=prismarine_rough dark_prismarine=prismarine_dark packed_ice=ice_packed slime_block=slime wet_sponge=sponge_wet
        honey_block_top=honey_top honey_block_side=honey_side honey_block_bottom=honey_bottom honeycomb_block=honeycomb red_mushroom_block=mushroom_block_skin_red brown_mushroom_block=mushroom_block_skin_brown mushroom_stem=mushroom_block_skin_stem red_mushroom=mushroom_red brown_mushroom=mushroom_brown
        poppy=flower_rose dandelion=flower_dandelion blue_orchid=flower_blue_orchid allium=flower_allium azure_bluet=flower_houstonia red_tulip=flower_tulip_red orange_tulip=flower_tulip_orange white_tulip=flower_tulip_white pink_tulip=flower_tulip_pink oxeye_daisy=flower_oxeye_daisy cornflower=flower_cornflower lily_of_the_valley=flower_lily_of_the_valley wither_rose=flower_wither_rose
        sunflower_bottom=double_plant_sunflower_bottom sunflower_top=double_plant_sunflower_top sunflower_front=double_plant_sunflower_front sunflower_back=double_plant_sunflower_back lilac_bottom=double_plant_syringa_bottom lilac_top=double_plant_syringa_top rose_bush_bottom=double_plant_rose_bottom rose_bush_top=double_plant_rose_top peony_bottom=double_plant_paeonia_bottom peony_top=double_plant_paeonia_top
        tall_grass_bottom=double_plant_grass_bottom tall_grass_top=double_plant_grass_top large_fern_bottom=double_plant_fern_bottom large_fern_top=double_plant_fern_top short_grass=tallgrass grass=tallgrass dead_bush=deadbush sugar_cane=reeds lily_pad=carried_waterlily bamboo_stalk=bamboo_stem bamboo_large_leaves=bamboo_leaf bamboo_small_leaves=bamboo_small_leaf bamboo_stage0=bamboo_sapling kelp=kelp_top kelp_plant=kelp_a tall_seagrass_bottom=seagrass_doubletall_bottom_a tall_seagrass_top=seagrass_doubletall_top_a
        redstone_lamp=redstone_lamp_off redstone_torch=redstone_torch_on torch=torch_on jack_o_lantern=pumpkin_face_on carved_pumpkin=pumpkin_face_off note_block=noteblock spawner=mob_spawner rail=rail_normal rail_corner=rail_normal_turned powered_rail=rail_golden powered_rail_on=rail_golden_powered detector_rail=rail_detector detector_rail_on=rail_detector_powered activator_rail=rail_activator activator_rail_on=rail_activator_powered
        furnace_front=furnace_front_off blast_furnace_front=blast_furnace_front_off smoker_front=smoker_front_off dispenser_front=dispenser_front_horizontal dropper_front=dropper_front_horizontal anvil=anvil_base anvil_top=anvil_top_damaged_0 chipped_anvil_top=anvil_top_damaged_1 damaged_anvil_top=anvil_top_damaged_2 piston_top=piston_top_normal end_portal_frame_top=endframe_top end_portal_frame_side=endframe_side end_portal_frame_eye=endframe_eye
        fletching_table_front=fletcher_table_side1 fletching_table_side=fletcher_table_side2 fletching_table_top=fletcher_table_top dried_kelp_side=dried_kelp_side_a dried_kelp_bottom=dried_kelp_top stonecutter_saw=stonecutter2_saw composter_compost=compost composter_ready=compost_ready beehive_end=beehive_top shulker_box=shulker_top_undyed iron_door_bottom=door_iron_lower iron_door_top=door_iron_upper oak_trapdoor=trapdoor item_frame=itemframe_background tripwire=trip_wire tripwire_hook=trip_wire_source nether_portal=portal water_overlay=water_still water_still=water_still_grey
        crimson_nylium=crimson_nylium_top warped_nylium=warped_nylium_top crimson_nylium_side=crimson_nylium_side chain=chain1 iron_chain=chain1 cracked_deepslate_bricks=deepslate/cracked_deepslate_bricks cracked_deepslate_tiles=deepslate/cracked_deepslate_tiles crimson_planks=huge_fungus/crimson_planks warped_planks=huge_fungus/warped_planks crimson_stem=huge_fungus/crimson_log_side crimson_stem_top=huge_fungus/crimson_log_top warped_stem=huge_fungus/warped_stem_side warped_stem_top=huge_fungus/warped_stem_top stripped_crimson_stem=huge_fungus/stripped_crimson_stem_side stripped_crimson_stem_top=huge_fungus/stripped_crimson_stem_top stripped_warped_stem=huge_fungus/stripped_warped_stem_side stripped_warped_stem_top=huge_fungus/stripped_warped_stem_top crimson_door_bottom=huge_fungus/crimson_door_lower crimson_door_top=huge_fungus/crimson_door_top warped_door_bottom=huge_fungus/warped_door_lower warped_door_top=huge_fungus/warped_door_top crimson_trapdoor=huge_fungus/crimson_trapdoor warped_trapdoor=huge_fungus/warped_trapdoor
        deepslate=deepslate/deepslate deepslate_top=deepslate/deepslate_top cobbled_deepslate=deepslate/cobbled_deepslate polished_deepslate=deepslate/polished_deepslate deepslate_bricks=deepslate/deepslate_bricks deepslate_tiles=deepslate/deepslate_tiles chiseled_deepslate=deepslate/chiseled_deepslate cherry_log=cherry_log_side mangrove_log=mangrove_log_side stripped_cherry_log=stripped_cherry_log_side stripped_mangrove_log=stripped_mangrove_log_side flowering_azalea_leaves=azalea_leaves_flowers candle=candles/candle candle_lit=candles/candle_lit
        tube_coral_block=coral_blue brain_coral_block=coral_pink bubble_coral_block=coral_purple fire_coral_block=coral_red horn_coral_block=coral_yellow tube_coral=coral_plant_blue brain_coral=coral_plant_pink bubble_coral=coral_plant_purple fire_coral=coral_plant_red horn_coral=coral_plant_yellow melon_stem=melon_stem_disconnected pumpkin_stem=pumpkin_stem_disconnected attached_melon_stem=melon_stem_connected attached_pumpkin_stem=pumpkin_stem_connected
        repeater=repeater_off comparator=comparator_off redstone_dust_dot=redstone_dust_cross redstone_dust_line0=redstone_dust_line turtle_egg=turtle_egg_not_cracked`);
    /** A standard Java texture (block/oak_planks) -> the file in Bedrock's own resource pack. */
    function standardTexture(path) {
        const m = /^(blocks?|items?)\/(.+)$/.exec(path);
        if (!m) return 'textures/' + path;
        if (m[1][0] === 'i') return 'textures/items/' + m[2];
        return 'textures/blocks/' + blockTexture(m[2]);
    }
    function blockTexture(n) {
        let m;
        if (RENAMED.has(n)) return RENAMED.get(n);
        if ((m = /^(carrots|potatoes|beetroots|nether_wart|wheat|cocoa)_stage(\d)$/.exec(n))) return m[1] + '_stage_' + m[2];
        const dye = DYES.find(c => n.startsWith(c + '_'));
        if (dye) {
            const c = dye === 'light_gray' ? 'silver' : dye;
            const t = { concrete: 'concrete_' + c, concrete_powder: 'concrete_powder_' + c, glazed_terracotta: 'glazed_terracotta_' + c, shulker_box: 'shulker_top_' + c, stained_glass: 'glass_' + c, stained_glass_pane_top: 'glass_pane_top_' + c, terracotta: 'hardened_clay_stained_' + c, wool: 'wool_colored_' + c, candle: 'candles/' + dye + '_candle', candle_lit: 'candles/' + dye + '_candle_lit' }[n.slice(dye.length + 1)];
            if (t) return t;
        }
        if ((m = /^(oak|spruce|birch|jungle|acacia|dark_oak)_(planks|log|log_top|leaves|sapling|door_bottom|door_top)$/.exec(n))) {
            const w = m[1] === 'dark_oak' ? 'big_oak' : m[1], d = 'door_' + (m[1] === 'oak' ? 'wood' : m[1]);
            return { planks: 'planks_' + w, log: 'log_' + w, log_top: 'log_' + w + '_top', leaves: 'leaves_' + w, sapling: 'sapling_' + (w === 'big_oak' ? 'roofed_oak' : w), door_bottom: d + '_lower', door_top: d + '_upper' }[m[2]];
        }
        if ((m = /^deepslate_(\w+)_ore$/.exec(n))) return 'deepslate/deepslate_' + m[1] + '_ore';
        return n;
    }

    // ------------------------------------------------------------------ models
    const clean = ref => String(ref || '').replace(/^minecraft:/, '');
    const withNs = ref => (String(ref).includes(':') ? String(ref) : 'minecraft:' + ref);
    const round = n => { const r = Math.round(n * 1e4) / 1e4; return Object.is(r, -0) ? 0 : r; };

    class Library {
        constructor(files) { this.files = files; this.cache = new Map(); }

        raw(ref) {
            const [ns, path] = withNs(ref).split(':');
            const own = this.files.get('assets/' + ns + '/models/' + path + '.json');
            if (own) return own;
            return ns === 'minecraft' ? template(path.replace(/^block\//, '')) : null;
        }

        /** Follows the parents: { elements, textures, display, flat, missing, special } */
        model(ref) {
            const key = withNs(ref);
            if (this.cache.has(key)) return this.cache.get(key);
            const out = { ref: key, elements: null, textures: {}, display: {}, parents: [], missing: null, special: null, renderType: null, flat: false };
            this.cache.set(key, out);
            for (let cur = key, i = 0; cur && i < 12; i++) {
                const m = this.raw(cur), name = clean(cur);
                out.parents.push(name);
                if (/^(item\/generated|builtin\/generated|item\/handheld|item\/handheld_rod|item\/template_spawn_egg)$/.test(name)) { out.flat = true; out.handheld = /handheld/.test(name); if (!m) break; }
                if (name === 'builtin/entity') { out.special = 'entity'; break; }
                if (!m) { if (!/^(block\/block|block\/thin_block|item\/.*)$/.test(name) && !out.flat) out.missing = name; break; }
                for (const [k, v] of Object.entries(m.textures || {})) if (out.textures[k] === undefined) out.textures[k] = typeof v === 'string' ? v : v && v.sprite;
                for (const [k, v] of Object.entries(m.display || {})) if (!out.display[k]) out.display[k] = v;
                if (!out.elements && Array.isArray(m.elements) && m.elements.length) out.elements = m.elements;
                if (!out.renderType && m.render_type) out.renderType = clean(m.render_type);
                if (m.loader && !out.elements) { const inner = this.loader(m); if (inner) out.elements = inner.elements, Object.assign(out.textures, inner.textures); else out.special = clean(m.loader); }
                cur = m.parent;
            }
            return out;
        }

        /** Models made of several models (composite, separate transforms). */
        loader(m) {
            const parts = m.children ? Object.values(m.children) : m.parts ? Object.values(m.parts) : m.base ? [m.base] : [];
            const out = { elements: [], textures: {} };
            parts.forEach((p, i) => {
                const q = p.parent || typeof p === 'string' ? this.model(typeof p === 'string' ? p : p.parent) : { elements: null, textures: {} };
                const textures = Object.assign({}, q.textures, p.textures), elements = p.elements || q.elements || [];
                for (const [k, v] of Object.entries(textures)) out.textures['p' + i + '_' + k] = typeof v === 'string' && v[0] === '#' ? '#p' + i + '_' + v.slice(1) : v;
                for (const e of elements) out.elements.push(Object.assign({}, e, { faces: Object.fromEntries(Object.entries(e.faces || {}).map(([k, f]) => [k, Object.assign({}, f, { texture: '#p' + i + '_' + String(f.texture).replace(/^#/, '') })])) }));
            });
            return out.elements.length ? out : null;
        }

        texture(model, ref) {
            let v = ref;
            for (let i = 0; i < 12 && typeof v === 'string' && v[0] === '#'; i++) v = model.textures[v.slice(1)];
            return typeof v === 'string' && v && v[0] !== '#' ? withNs(v) : null;
        }
    }

    const standardUv = (face, a, b) => ({
        north: [16 - b[0], 16 - b[1], 16 - a[0], 16 - a[1]], south: [a[0], 16 - b[1], b[0], 16 - a[1]], west: [a[2], 16 - b[1], b[2], 16 - a[1]],
        east: [16 - b[2], 16 - b[1], 16 - a[2], 16 - a[1]], up: [a[0], a[2], b[0], b[2]], down: [a[0], 16 - b[2], b[0], 16 - a[2]]
    }[face]);

    /** Turns a box and its faces by quarter turns; textures keep pointing the same way ("uvlock"). */
    function turned(e, x, y) {
        const spin = ([px, py, pz]) => {
            let v = [px - 8, py - 8, pz - 8];
            for (let i = 0; i < ((x / 90) % 4 + 4) % 4; i++) v = [v[0], v[2], -v[1]];
            for (let i = 0; i < ((y / 90) % 4 + 4) % 4; i++) v = [-v[2], v[1], v[0]];
            return v.map(n => n + 8);
        };
        const a = spin(e.from), b = spin(e.to), o = { from: a.map((v, i) => Math.min(v, b[i])), to: a.map((v, i) => Math.max(v, b[i])), faces: {} };
        const NORMAL = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };
        for (const [k, f] of Object.entries(e.faces || {})) {
            const n = spin(NORMAL[k].map(v => v * 8 + 8)).map(v => Math.round((v - 8) / 8)), to = Object.keys(NORMAL).find(q => NORMAL[q].every((v, i) => v === n[i]));
            o.faces[to] = { texture: f.texture, tintindex: f.tintindex };
        }
        return o;
    }

    /**
     * Java elements -> Bedrock cubes. use(texture) returns the material instance of a texture (or null to leave the face out).
     */
    function cubes(elements, lib, model, use) {
        const out = [];
        for (const e of elements || []) {
            if (!Array.isArray(e.from) || !Array.isArray(e.to)) continue;
            let from = e.from.map(Number), to = e.to.map(Number);
            const uvFrom = from, uvTo = to, r = e.rotation;
            const angles = r ? (r.axis ? { x: 0, y: 0, z: 0, [r.axis]: +r.angle || 0 } : { x: +r.x || 0, y: +r.y || 0, z: +r.z || 0 }) : null;
            const turning = angles && (angles.x || angles.y || angles.z), pivot = r && r.origin ? r.origin.map(Number) : [8, 8, 8];
            if (turning && r.rescale && r.axis) {
                // the box is stretched so that a turned face still spans the whole block
                const k = 1 / Math.cos(Math.abs(r.angle) * Math.PI / 180), at = 'xyz'.indexOf(r.axis);
                const wide = v => v.map((n, i) => (i === at ? n : pivot[i] + (n - pivot[i]) * k));
                from = wide(from); to = wide(to);
            }
            const cube = { origin: [round(8 - to[0]), round(from[1]), round(from[2] - 8)], size: [round(to[0] - from[0]), round(to[1] - from[1]), round(to[2] - from[2])], uv: {} };
            for (const [face, f] of Object.entries(e.faces || {})) {
                if (!NORMALS.has(face) || !f) continue;
                const texture = lib.texture(model, f.texture), name = texture && use(texture, f);
                if (!name) continue;
                const uv = (f.uv || standardUv(face, uvFrom, uvTo)).map(Number);
                let u = [uv[0], uv[1]], s = [uv[2] - uv[0], uv[3] - uv[1]];
                if (face === 'up' || face === 'down') { u = [u[0] + s[0], u[1] + s[1]]; s = [-s[0], -s[1]]; }
                cube.uv[face] = Object.assign({ uv: u.map(round), uv_size: s.map(round), material_instance: name }, f.rotation ? { uv_rotation: ((+f.rotation % 360) + 360) % 360 } : {});
            }
            if (!Object.keys(cube.uv).length) continue;
            if (turning) { cube.pivot = [round(8 - pivot[0]), round(pivot[1]), round(pivot[2] - 8)]; cube.rotation = [round(-angles.x), round(-angles.y), round(angles.z)]; }
            out.push(cube);
        }
        return out;
    }
    const NORMALS = new Set(['down', 'up', 'north', 'south', 'west', 'east']);

    // ------------------------------------------------------------------ size limits
    /** Corners of a cube after its own and its bone's rotation (geometry pixels). */
    function corners(c, bone) {
        const m = bone && bone.rotation && bone.rotation.some(Boolean) ? Bones.bone(null, bone.pivot || [0, 0, 0], bone.rotation) : null;
        return m ? Bones.corners(c).map(p => Bones.apply(m, p[0], p[1], p[2])) : Bones.corners(c);
    }
    const spanOf = bones => { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const b of bones) for (const c of b.cubes || []) for (const p of corners(c, b)) p.forEach((v, i) => { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v); }); return lo[0] > hi[0] ? null : { lo, hi }; };
    /** The game rejects models longer than 30 px on an axis or reaching more than 14 px out of the block. */
    function fit(bones) {
        const s = spanOf(bones);
        if (!s) return 1;
        const LO = [-22, -14, -22], HI = [22, 30, 22], most = 29.9;
        const k = Math.min(1, ...[0, 1, 2].map(i => most / Math.max(most, s.hi[i] - s.lo[i])));
        const move = [0, 1, 2].map(i => { const lo = s.lo[i] * k, hi = s.hi[i] * k; return hi > HI[i] ? HI[i] - hi : lo < LO[i] ? LO[i] - lo : 0; });
        if (k === 1 && !move.some(Boolean)) return 1;
        const at = p => p.map((v, i) => round(v * k + move[i]));
        for (const b of bones) {
            if (b.pivot) b.pivot = at(b.pivot);
            for (const c of b.cubes || []) { c.origin = at(c.origin); c.size = c.size.map(v => round(v * k)); if (c.pivot) c.pivot = at(c.pivot); }
        }
        return k;
    }

    // ------------------------------------------------------------------ block states
    const DIRS = ['north', 'south', 'east', 'west'], SIX = [...DIRS, 'up', 'down'];
    const AGAINST = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };
    const Q = (state, value) => `q.block_state('${state}') == ` + (typeof value === 'string' ? `'${value}'` : value);
    const isTrue = state => `q.block_state('${state}')`;

    const splitKey = key => Object.fromEntries(String(key).split(',').filter(Boolean).map(p => { const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1).trim()]; }));
    const first = v => (Array.isArray(v) ? v[0] : v);
    function conditions(when) {
        if (!when) return [];
        if (when.OR) return when.OR.flatMap(conditions);
        if (when.AND) return when.AND.flatMap(conditions);
        return Object.entries(when).map(([k, v]) => [k, String(v).replace(/^!/, '').split('|')]);
    }
    const holds = (when, props) => !when || (when.OR ? when.OR.some(w => holds(w, props)) : when.AND ? when.AND.every(w => holds(w, props)) : Object.entries(when).every(([k, v]) => { const t = String(v), not = t[0] === '!', list = t.replace(/^!/, '').split('|'); return props[k] === undefined || list.includes(String(props[k])) !== not; }));

    /** Numbers that never start at 0 in the game. */
    const FROM_ONE = /^(candles|eggs|pickles|layers|delay|distance|flower_amount|segment_amount)$/;
    /**
     * The value a property has in a freshly placed block, when the mod's code does not tell (js/java-items.js "start").
     * partly: the values come from the conditions of a multipart blockstate, which only name those that show something.
     */
    function usual(name, values, chain, partly) {
        const has = v => values.includes(v);
        if (partly) {
            if (values.length && values.every(v => /^\d+$/.test(v)) && !has('0') && !FROM_ONE.test(name)) return '0';
            if (name === 'leaves' && (has('small') || has('large')) || DIRS.includes(name) && has('side')) return 'none';
        }
        if (has('true') || has('false')) {
            if (name === 'up' && /Wall/.test(chain)) return 'true';
            if (SIX.includes(name) && /Mushroom/.test(chain)) return 'true';
            return 'false';
        }
        if (values.every(v => /^\d+$/.test(v))) return String(Math.min(...values.map(Number)));
        for (const v of ['north', 'straight', 'lower', 'bottom', 'single', 'floor', 'left', 'none', 'empty', 'default', 'normal', 'north_south', 'y', 'x', 'foot', 'inactive', 'uncracked', 'closed']) if (has(v)) return v;
        return values[0];
    }

    // ------------------------------------------------------------------ the block
    const FORMAT = '1.21.90', NEWEST = [1, 26, 70];
    const later = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? a : b; return a; };

    class Block {
        constructor(o) {
            Object.assign(this, { code: {}, settings: {}, info: () => null, wide: false }, o);
            this.code = this.code || {};
            this.chain = [this.code.base, ...(this.code.chain || [])].join(' ');
            this.format = FORMAT;
            this.notes = [];
            this.states = {}; this.traits = {}; this.perms = [];
            this.textures = new Map();      // material instance -> texture (ns:path)
            this.geometries = new Map();    // name -> bones
            this.scripts = {};
        }

        needs(version) { this.format = later(this.format, version); }

        // -------------------------------------------------------------- which properties there are and what they mean
        properties() {
            const { state } = this, props = new Map(), add = (k, v) => { if (!props.has(k)) props.set(k, []); if (!props.get(k).includes(v)) props.get(k).push(v); };
            if (state.variants) for (const key of Object.keys(state.variants)) for (const [k, v] of Object.entries(splitKey(key))) if (k !== 'normal' && v !== undefined && k) add(k, v);
            if (state.multipart) for (const p of state.multipart) for (const [k, list] of conditions(p.when)) for (const v of list) add(k, v);
            for (const [k, list] of props) if (list.length === 1 && /^(true|false)$/.test(list[0])) list.push(list[0] === 'true' ? 'false' : 'true');
            if (props.delete('waterlogged')) this.water = true;
            return props;
        }

        applied(selection) {
            const { state } = this;
            if (state.multipart) return state.multipart.filter(p => holds(p.when, selection)).map(p => first(p.apply)).filter(a => a && a.model);
            const entries = Object.entries(state.variants || {});
            const match = entries.find(([key]) => Object.entries(splitKey(key)).every(([k, v]) => selection[k] === undefined || String(selection[k]) === v)) || entries[0];
            const a = match && first(match[1]);
            return a && a.model ? [a] : [];
        }

        /** Chooses the Bedrock state behind every Java property. */
        plan() {
            const { chain, wide } = this, props = this.props = this.properties(), axes = this.axes = [], fixed = this.fixed = {};
            const has = n => props.has(n), values = n => props.get(n) || [], place = this.code.place || {}, start = this.code.start || {};
            // the state a new block has: what the mod's code sets, else a guess from the name
            const initial = (name, list) => {
                const v = start[name];
                if (v === undefined) return usual(name, list, chain, !!this.state.multipart);
                return typeof v === 'number' && list.includes('true') ? String(v !== 0) : String(v);
            };
            const trait = (name, state, extra) => { const t = this.traits['minecraft:' + name] = this.traits['minecraft:' + name] || { enabled_states: [] }; if (!t.enabled_states.includes('minecraft:' + state)) t.enabled_states.push('minecraft:' + state); if (extra) Object.assign(t, extra); };
            const parent = this.applied({}).map(a => this.lib.model(a.model).parents.join(' ')).join(' ');
            const isStairs = has('shape') && values('shape').includes('straight') && has('half'), isDoor = has('hinge') || /DoorBlock/.test(chain) && !/Trap/.test(chain), isGate = /FenceGate/.test(chain) || (has('in_wall') && has('open'));
            const tall = has('half') && values('half').includes('lower');
            this.kind = isStairs ? 'stairs' : isDoor ? 'door' : isGate ? 'gate' : has('type') && values('type').includes('double') && values('type').includes('top') ? 'slab' : has('half') && has('open') && !tall ? 'trapdoor'
                : /FenceBlock/.test(chain) || (DIRS.every(has) && /fence_side|fence_post/.test(parent)) ? 'fence' : /WallBlock/.test(chain) && DIRS.every(has) || (DIRS.every(has) && has('up') && values('north').includes('low')) ? 'wall' : /IronBars|PaneBlock|CrossCollision/.test(chain) || (DIRS.every(has) && !has('up') && /glass_pane|bars/.test(parent)) ? 'pane'
                    : tall ? 'tall' : /CropBlock|StemBlock/.test(chain) || (has('age') && /block\/crop\b/.test(parent)) ? 'crop' : /BushBlock|FlowerBlock|SaplingBlock|TallGrass|SeagrassBlock|VegetationBlock/.test(chain) || (/block\/(tinted_)?cross\b/.test(parent) && !has('facing')) ? 'plant' : '';

            // ropes, vines and other blocks that show one part for every side they touch
            const sided = () => SIX.filter(d => has(d) && values(d).includes('true'));
            if (this.state.multipart && !this.kind && sided().length >= 4 && !this.applied(Object.fromEntries([...props].map(([k, l]) => [k, initial(k, l)]))).length) this.sides = this.panel(sided()[0]) ? 'panel' : 'strand';

            for (const [name, list] of props) {
                if (this.sides && SIX.includes(name) && list.includes('true')) {
                    trait('placement_position', 'block_face');
                    const on = this.sides === 'panel' ? [AGAINST[name]] : [name, AGAINST[name]], when = on.map(f => Q('minecraft:block_face', f)).join(' || ');
                    axes.push({ name, link: true, options: [{ value: 'false', when: '!(' + when + ')' }, { value: 'true', when }] });
                    continue;
                }
                const horizontal = list.every(v => DIRS.includes(v)) && list.length > 1, six = list.every(v => SIX.includes(v)) && list.some(v => v === 'up' || v === 'down');
                if (name === 'facing' || name === 'horizontal_facing' || (/facing|direction/.test(name) && (horizontal || six))) {
                    if (horizontal) {
                        // stairs, doors and gates look away from the player, nearly everything else looks at them
                        const away = place.horizontal ? !place.opposite : /StairBlock|DoorBlock|FenceGate|BedBlock/.test(chain) && !/TrapDoor/.test(chain) || isStairs || isDoor || isGate;
                        if (isStairs && !wide) { this.needs('1.26.70'); this.traits['minecraft:placement_direction'] = { enabled_states: ['minecraft:corner_and_cardinal_direction'] }; } else trait('placement_direction', 'cardinal_direction', away ? {} : { y_rotation_offset: 180 });
                        axes.push({ name, options: DIRS.filter(d => list.includes(d)).map(d => ({ value: d, when: Q('minecraft:cardinal_direction', d) })) });
                    } else if (six) {
                        if (place.look && !place.face) { trait('placement_direction', 'facing_direction', { y_rotation_offset: 180 }); const flip = { up: 'down', down: 'up' }; axes.push({ name, options: list.map(d => ({ value: d, when: Q('minecraft:facing_direction', flip[d] || d) })) }); } else { trait('placement_position', 'block_face'); axes.push({ name, options: list.map(d => ({ value: d, when: Q('minecraft:block_face', d) })) }); }
                    } else fixed[name] = initial(name, list);
                    continue;
                }
                if (name === 'axis') {
                    if (list.includes('y')) { trait('placement_position', 'block_face'); const F = { x: ['west', 'east'], y: ['down', 'up'], z: ['north', 'south'] }; axes.push({ name, options: list.map(a => ({ value: a, when: F[a].map(f => Q('minecraft:block_face', f)).join(' || ') })) }); } else { trait('placement_direction', 'cardinal_direction'); const F = { x: ['west', 'east'], z: ['north', 'south'] }; axes.push({ name, options: list.filter(a => F[a]).map(a => ({ value: a, when: F[a].map(f => Q('minecraft:cardinal_direction', f)).join(' || ') })) }); }
                    continue;
                }
                if (name === 'face' && list.includes('wall') && list.includes('floor')) {
                    trait('placement_position', 'block_face');
                    axes.push({ name, options: list.map(v => ({ value: v, when: v === 'floor' ? Q('minecraft:block_face', 'up') : v === 'ceiling' ? Q('minecraft:block_face', 'down') : DIRS.map(f => Q('minecraft:block_face', f)).join(' || ') })) });
                    continue;
                }
                if ((name === 'half' || (name === 'type' && this.kind === 'slab')) && list.includes('top') && list.includes('bottom')) {
                    trait('placement_position', 'vertical_half');
                    axes.push({ name, options: ['bottom', 'top'].map(v => ({ value: v, when: Q('minecraft:vertical_half', v) })) });
                    if (list.includes('double')) { this.custom('double', name, 'double'); }
                    continue;
                }
                if (name === 'hanging' && list.length === 2) { trait('placement_position', 'vertical_half'); axes.push({ name, options: [{ value: 'false', when: Q('minecraft:vertical_half', 'bottom') }, { value: 'true', when: Q('minecraft:vertical_half', 'top') }] }); continue; }
                if (name === 'half' && tall) {
                    if (wide) { fixed.half = 'lower'; this.stack = true; continue; }
                    this.needs('1.26.40');
                    this.traits['minecraft:multi_block'] = { enabled_states: ['minecraft:multi_block_part'], direction: 'up', parts: 2 };
                    axes.push({ name, options: [{ value: 'lower', when: Q('minecraft:multi_block_part', 0) }, { value: 'upper', when: Q('minecraft:multi_block_part', 1) }] });
                    continue;
                }
                if (name === 'shape' && isStairs) {
                    if (wide) { fixed.shape = 'straight'; continue; }
                    axes.push({ name, options: ['straight', 'inner_left', 'inner_right', 'outer_left', 'outer_right'].filter(v => list.includes(v)).map(v => ({ value: v, when: Q('minecraft:corner', v === 'straight' ? 'none' : v) })) });
                    continue;
                }
                if (DIRS.includes(name) && ['fence', 'wall', 'pane'].includes(this.kind)) {
                    const on = list.includes('low') ? 'low' : 'true', off = list.includes('low') ? 'none' : 'false';
                    if (wide) { fixed[name] = name === 'east' || name === 'west' ? on : off; continue; }
                    this.needs('1.26.70');
                    this.traits['minecraft:connection'] = { enabled_states: ['minecraft:cardinal_connections'] };
                    axes.push({ name, link: true, options: [{ value: off, when: '!' + isTrue('minecraft:connection_' + name) }, { value: on, when: isTrue('minecraft:connection_' + name) }] });
                    continue;
                }
                if (name === 'up' && this.kind === 'wall' && list.includes('true')) {
                    // the thick post: at the end of a wall, in a corner and where three walls meet, but not in a straight run or a full crossing
                    if (wide) { fixed.up = 'false'; continue; }
                    const on = d => isTrue('minecraft:connection_' + d), post = `(${on('north')} != ${on('south')}) || (${on('east')} != ${on('west')}) || (!${on('north')} && !${on('east')})`;
                    axes.push({ name, link: true, options: [{ value: 'true', when: post }, { value: 'false', when: '!(' + post + ')' }] });
                    continue;
                }
                if (name === 'open' && ['door', 'gate', 'trapdoor'].includes(this.kind) && this.scripting) { this.custom('open', name, 'true'); this.scripts.open = true; continue; }
                if (name === 'age' && this.kind === 'crop' && this.scripting) {
                    const ages = list.map(Number).filter(n => !isNaN(n)).sort((a, b) => a - b);
                    if (ages.length > 1 && ages.length <= 16) { this.states[this.ns + ':age'] = ages; axes.push({ name, options: ages.map(a => ({ value: String(a), when: Q(this.ns + ':age', a) })) }); this.scripts.crop = ages[ages.length - 1]; continue; }
                }
                fixed[name] = initial(name, list);
            }
            // a multi-block may not use any other trait than the direction
            if (this.traits['minecraft:multi_block'] && this.traits['minecraft:placement_position']) { delete this.traits['minecraft:placement_position']; for (let i = axes.length - 1; i >= 0; i--) if (axes[i].options.some(o => /block_face|vertical_half/.test(o.when))) { fixed[axes[i].name] = axes[i].options[0].value; axes.splice(i, 1); } }
        }

        /** Is the part for one side a flat picture on the wall (vines) or a piece that reaches the middle (ropes)? */
        panel(side) {
            const part = this.state.multipart.find(p => p.when && !p.when.OR && !p.when.AND && String(p.when[side]) === 'true'), a = part && first(part.apply), m = a && this.lib.model(a.model);
            return !!(m && m.elements) && m.elements.every(e => [0, 1, 2].some(i => Math.abs(e.to[i] - e.from[i]) < 1.5 && (e.from[i] < 2.5 || e.to[i] > 13.5)));
        }

        /** A state of our own that a script switches (open doors, double slabs). */
        custom(id, prop, on) {
            const state = this.ns + ':' + id, axis = this.axes.find(a => a.name === prop);
            this.states[state] = [false, true];
            if (axis) { for (const o of axis.options) o.when = '!' + isTrue(state) + ' && ' + o.when; axis.options.push({ value: on, when: isTrue(state) }); } else this.axes.push({ name: prop, options: [{ value: 'false', when: '!' + isTrue(state) }, { value: on, when: isTrue(state) }] });
            if (id === 'double') this.scripts.slab = true;
        }

        // -------------------------------------------------------------- pictures
        /** Material instance of a texture. */
        instance(texture, face) {
            const name = texture.replace(/[^a-z0-9]+/gi, '_').replace(/^_+/, '').toLowerCase() + (face && face.tintindex !== undefined && face.tintindex >= 0 && this.tint ? '_tinted' : '');
            if (!this.textures.has(name)) this.textures.set(name, { texture, tint: /_tinted$/.test(name) ? this.tint : null });
            return name;
        }

        bonesOf(model, name) { return [{ name: name || 'block', pivot: [0, 0, 0], cubes: cubes(model.elements, this.lib, model, (t, f) => this.instance(t, f)) }]; }

        build() {
            const { lib, chain, ns, id } = this;
            this.tint = this.wide ? null : /LeavesBlock/.test(chain) ? 'default_foliage' : /Grass|Fern|Vine|Stem|SugarCane/.test(chain) ? 'grass' : null;
            this.plan();
            const combos = this.axes.reduce((list, axis) => list.flatMap(c => axis.options.map(o => ({ values: Object.assign({}, c.values, { [axis.name]: o.value }), when: [...c.when, o.when], link: c.link || axis.link }))), [{ values: Object.assign({}, this.fixed), when: [] }]);
            this.models = new Map();
            const usable = a => { const m = lib.model(a.model); if (!m.elements && m.missing) this.missing = m.missing; return !!m.elements; };
            const main = combos[0] ? this.applied(combos[0].values).filter(usable) : [];
            if (!main.length && !combos.some(c => this.applied(c.values).some(usable))) return this.unknown();
            if (this.state.multipart) this.parts(combos); else this.variants(combos.length > 400 ? combos.slice(0, 400) : combos);
            void ns; void id;
            return this.result();
        }

        /** One model at a time: the rotation goes into a permutation. */
        variants(combos) {
            const list = combos.map(c => { const a = this.applied(c.values)[0], up = this.stack ? this.applied(Object.assign({}, c.values, { half: 'upper' }))[0] : null; return Object.assign({}, c, { a, key: a ? a.model + (up ? '+' + up.model : '') : null, up }); }).filter(c => c.a);
            const names = new Map();
            for (const c of list) {
                if (names.has(c.key)) continue;
                const model = this.lib.model(c.a.model);
                if (!model.elements) { names.set(c.key, null); continue; }
                const bones = this.bonesOf(model);
                if (c.up) { const top = this.bonesOf(this.lib.model(c.up.model), 'upper'); for (const b of top) for (const q of b.cubes) { q.origin[1] = round(q.origin[1] + 16); if (q.pivot) q.pivot[1] = round(q.pivot[1] + 16); } bones.push(...top); }
                if (!bones.some(b => b.cubes.length)) { names.set(c.key, null); continue; }
                const plain = this.fullCube(model) && !c.up;
                const short = names.size === 0 || ![...names.values()].some(n => n && n.name === '') ? '' : clean(c.a.model.split(':').pop()).split('/').pop().replace(/[^a-z0-9_]/gi, '_');
                names.set(c.key, { name: short, bones, model, plain });
            }
            const shapes = [...names.values()].filter(Boolean);
            if (!shapes.length) { this.unknown(); return; }
            this.particle = this.lib.texture(shapes[0].model, '#particle');
            // two models with the same file name in different folders
            const taken = new Set(); for (const s of shapes) { while (taken.has(s.name)) s.name += '_'; taken.add(s.name); this.geometries.set(s.name, s); }
            this.main = shapes[0];
            const spin = a => [((-(a.x || 0)) % 360 + 360) % 360, ((-(a.y || 0)) % 360 + 360) % 360, 0];
            const sized = this.allBoxes(shapes), boxes = new Map(shapes.map((s, i) => [s, sized[i]]));
            this.locked = list.some(c => c.a.uvlock && (c.a.x || c.a.y));
            for (const c of list) {
                const s = names.get(c.key);
                if (!s) continue;
                const comps = {}, r = spin(c.a);
                if (s !== this.main) { comps['minecraft:geometry'] = s; Object.assign(comps, boxes.get(s)); }
                if (r[0] || r[1]) comps['minecraft:transformation'] = { rotation: r };
                if (c.when.length) this.perms.push({ when: c.when, comps });
            }
            this.box = boxes.get(this.main);
        }

        /** Several models at once: one bone for each, shown or hidden by the block's states. */
        parts(combos) {
            const bones = [], visible = {}, taken = new Set(), axisOf = new Map(this.axes.map(a => [a.name, a]));
            const expression = when => {
                if (!when) return true;
                if (when.OR) { const l = when.OR.map(expression); return l.includes(true) ? true : l.filter(q => q !== false).map(q => '(' + q + ')').join(' || ') || false; }
                if (when.AND) return and(when.AND.map(expression));
                return and(Object.entries(when).map(([k, v]) => {
                    const t = String(v), not = t[0] === '!', list = t.replace(/^!/, '').split('|'), axis = axisOf.get(k);
                    if (!axis) return (list.includes(String(this.fixed[k])) !== not);
                    const hit = axis.options.filter(o => list.includes(o.value) !== not);
                    if (hit.length === axis.options.length) return true;
                    return hit.length ? hit.map(o => (hit.length > 1 ? '(' + o.when + ')' : o.when)).join(' || ') : false;
                }));
            };
            const and = l => (l.includes(false) ? false : l.filter(q => q !== true).map(q => (/\|\|/.test(q) ? '(' + q + ')' : q)).join(' && ') || true);
            for (const part of this.state.multipart) {
                const show = expression(part.when), a = first(part.apply);
                if (show === false || !a || !a.model) continue;
                const model = this.lib.model(a.model);
                if (!model.elements) continue;
                if (!this.particle) this.particle = this.lib.texture(model, '#particle');
                const quarter = a.uvlock && (a.x || a.y) && model.elements.every(e => !(e.rotation && e.rotation.angle));
                const list = quarter ? model.elements.map(e => turned(e, a.x || 0, a.y || 0)) : model.elements;
                let name = clean(a.model.split(':').pop()).split('/').pop().replace(/[^a-z0-9_]/gi, '_').slice(-40);
                for (let i = 2, b = name; taken.has(name); i++) name = b + '_' + i;
                taken.add(name);
                const bone = { name, pivot: [0, 8, 0], cubes: cubes(list, this.lib, model, (t, f) => this.instance(t, f)) };
                if (!quarter && (a.x || a.y)) bone.rotation = [round(a.x || 0), round(a.y || 0), 0];
                if (!bone.cubes.length) continue;
                bones.push(bone);
                if (show !== true) visible[name] = show;
            }
            if (!bones.length) { this.unknown(); return; }
            this.main = { name: '', bones, model: { elements: [] }, plain: false, visible };
            this.geometries.set('', this.main);
            const always = bones.filter(b => !visible[b.name]);
            const linked = !!this.traits['minecraft:connection'], sides = [];
            if (!linked && this.sides) {
                for (const f of SIX) {
                    const seen = bones.filter(b => !visible[b.name] || String(visible[b.name]).split(' || ').some(q => q.includes(`'${f}'`) && !q.startsWith('!')));
                    if (seen.length) sides.push({ face: f, bones: seen });
                }
            }
            const [box, ...sized] = this.allBoxes([Object.assign({}, this.main, { bones: always.length ? always : bones }), ...sides]);
            this.box = box;
            sides.forEach((s, i) => this.perms.push({ when: [Q('minecraft:block_face', s.face)], comps: sized[i] }));
            if (linked) this.linkBoxes(combos);
            else if (!this.sides && combos.length > 1) this.unlinked = true;
        }

        /** Fences, walls and panes: the box grows towards every neighbour it is joined to. */
        linkBoxes() {
            const tall = this.kind === 'pane' ? 16 : 24, h = this.kind === 'wall' ? 5 : this.kind === 'pane' ? 7 : 6, high = this.kind === 'pane' ? 16 : 16;
            const make = dirs => {
                // a wall is wider in the middle only where its post stands
                const on = d => dirs.includes(d), post = on('north') !== on('south') || on('east') !== on('west') || (!on('north') && !on('east')), w = this.kind === 'wall' && post ? 4 : h;
                const core = [w, 0, w, 16 - w, tall, 16 - w], arm = { north: [h, 0, 0, 16 - h, tall, w], south: [h, 0, 16 - w, 16 - h, tall, 16], east: [16 - w, 0, h, 16, tall, 16 - h], west: [0, 0, h, w, tall, 16 - h] };
                const list = [core, ...dirs.map(d => arm[d])], b = hull(list);
                return { 'minecraft:collision_box': this.collision(list), 'minecraft:selection_box': this.selection([b[0], 0, b[2], b[3], high, b[5]]) };
            };
            Object.assign(this.box, make([]));
            for (let mask = 1; mask < 16; mask++) this.perms.push({ when: DIRS.map((d, i) => ((mask >> i) & 1 ? '' : '!') + isTrue('minecraft:connection_' + d)), comps: make(DIRS.filter((d, i) => (mask >> i) & 1)) });
        }

        // -------------------------------------------------------------- shapes
        solidCube(model) { const e = model.elements; return e.length === 1 && e[0].from.every(v => v === 0) && e[0].to.every(v => v === 16) && !(e[0].rotation && e[0].rotation.angle) && Object.keys(e[0].faces || {}).length === 6; }
        /** A cube the game's own full-block model can stand in for: every side shows its whole picture. */
        fullCube(model) { return this.solidCube(model) && Object.values(model.elements[0].faces).every(f => !f.rotation && (!f.uv || f.uv.every((v, i) => v === (i < 2 ? 0 : 16)))); }
        /** Java pixels -> the two ways Bedrock writes a box. */
        selection(b) { const c = b.map((v, i) => Math.min(16, Math.max(0, v)) + (i ? 0 : 0)); const s = [c[3] - c[0], c[4] - c[1], c[5] - c[2]].map(v => Math.max(0.5, v)); return { origin: [round(Math.max(-8, 8 - c[3])), round(Math.min(c[1], 15.5)), round(Math.min(c[2] - 8, 7.5))], size: s.map(round) }; }
        collision(list) {
            const ok = list.map(b => [...b.slice(0, 3).map(v => Math.min(16, Math.max(0, v))), Math.min(16, b[3]), Math.min(24, b[4]), Math.min(16, b[5])].map(round)).filter(b => b[3] > b[0] && b[4] > b[1] && b[5] > b[2]);
            if (!ok.length) return false;
            const newest = this.format === '1.26.70';
            if (newest) return ok.slice(0, 32).map(b => ({ min: b.slice(0, 3), max: b.slice(3) }));
            const h = hull(ok); h[4] = Math.min(16, h[4]);
            return this.selection(h);
        }

        /** Boxes of every shape of a block. Any of them can raise the block's format, which decides how all of them are written. */
        allBoxes(shapes) { for (const s of shapes) this.boxes(s); return shapes.map(s => this.boxes(s)); }

        /** Boxes of one model: from the mod's code for the usual shape, else from the model's own boxes. */
        boxes(s) {
            const { code } = this, out = {};
            const model = s.bones.flatMap(b => (b.cubes || []).map(c => { const p = corners(c, b), lo = [0, 1, 2].map(i => Math.min(...p.map(q => q[i]))), hi = [0, 1, 2].map(i => Math.max(...p.map(q => q[i]))); return [8 - hi[0], lo[1], lo[2] + 8, 8 - lo[0], hi[1], hi[2] + 8]; }));
            const fromModel = model.length ? model : [[0, 0, 0, 16, 16, 16]], thin = b => b[3] - b[0] < 0.2 || b[4] - b[1] < 0.2 || b[5] - b[2] < 0.2;
            const plant = ['plant', 'crop', 'tall'].includes(this.kind);
            const usualShape = s === this.main || !this.main;
            let shape = usualShape && code.shape && code.shape.length ? code.shape : null, solid = usualShape && code.collision ? code.collision : null;
            if (this.kind === 'stairs' || this.kind === 'slab') { shape = null; solid = null; }
            const look = shape || (plant ? [[2, 0, 2, 14, Math.min(16, Math.max(4, hull(fromModel)[4])), 14]] : [hull(fromModel)]);
            const h = hull(look), full = h.every((v, i) => v === (i < 3 ? 0 : 16)) && !plant;
            if (!full) out['minecraft:selection_box'] = this.selection(h);
            if (code.noCollision || (plant && !solid) || (solid && !solid.length)) out['minecraft:collision_box'] = false;
            else {
                const bodies = solid || shape || (fromModel.length <= 24 ? fromModel.filter(b => !thin(b)) : [hull(fromModel)]);
                const list = bodies.length ? bodies : [hull(fromModel)], one = hull(list);
                const fills = one.every((v, i) => (i < 3 ? v <= 0 : v >= 16)) && list.length === 1;
                if (list.length > 1 && !this.wide && !fills && this.worth(list)) this.needs('1.26.70');
                if (!fills) out['minecraft:collision_box'] = this.collision(this.kind === 'stairs' && this.wide ? [[0, 0, 0, 16, 8, 16]] : list);
            }
            return out;
        }
        /** Is a group of boxes really different from the one box around them? */
        worth(list) { const h = hull(list), v = b => Math.max(0, b[3] - b[0]) * Math.max(0, b[4] - b[1]) * Math.max(0, b[5] - b[2]), all = v(h); return this.kind === 'stairs' || (all > 0 && list.reduce((s, b) => s + v(b), 0) < all * 0.6 && h[4] - h[1] > 4 && list.length <= 12); }

        /** No model could be read: a plain cube with the best picture there is. */
        unknown() {
            this.failed = true;
            this.axes = this.axes.filter(() => false); this.perms = []; this.states = {}; this.traits = {}; this.scripts = {}; this.format = FORMAT;
            const applied = Object.values(this.state.variants || {}).map(first)[0], model = applied && applied.model ? this.lib.model(applied.model) : null;
            const texture = this.fallback || (model && (this.lib.texture(model, '#particle') || Object.values(model.textures).map(t => this.lib.texture(model, t)).find(Boolean)));
            this.notes.push(model && model.special === 'entity' ? 'drawn by the mod\'s own code: shown as a plain block' : 'its model could not be read: shown as a plain block');
            this.textures.clear(); this.geometries.clear();
            const name = texture ? this.instance(texture) : null;
            const faces = Object.fromEntries([...NORMALS].map(f => [f, { texture: '#all' }]));
            const sprite = texture && /^[^:]*:items?\//.test(texture) ? this.lib.model('minecraft:block/cross') : null;
            const m = sprite && sprite.elements ? { elements: sprite.elements, textures: { cross: texture }, parents: [], flat: true } : { elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces }], textures: { all: texture || 'minecraft:block/stone' }, parents: [] };
            this.main = { name: '', bones: this.bonesOf(m), model: m, plain: !m.flat };
            this.geometries.set('', this.main);
            this.box = m.flat ? this.boxes(this.main) : {};
            if (!name) this.notes.push('no texture found');
            return this.result();
        }

        // -------------------------------------------------------------- output
        result() {
            const { ns, id } = this, base = `geometry.${ns}.block.${id}`, list = [];
            for (const s of this.geometries.values()) {
                s.id = base + (s.name ? '.' + s.name : '');
                s.scaled = fit(s.bones);
                if (s.scaled < 0.999) this.notes.push('larger than a Bedrock block may be: shown at ' + Math.round(s.scaled * 100) + '%');
                list.push({ description: { identifier: s.id, texture_width: 16, texture_height: 16, visible_bounds_width: 3, visible_bounds_height: 3, visible_bounds_offset: [0, 0.75, 0] }, bones: s.bones });
            }
            const full = this.geometries.size === 1 && this.main.plain && !Object.keys(this.main.visible || {}).length;
            return {
                ns, id, kind: this.kind || '', format: this.format, states: this.states, traits: this.traits, scripts: this.scripts, failed: !!this.failed,
                geometry: full ? null : { format_version: '1.21.0', 'minecraft:geometry': list }, full, main: this.main, base,
                axes: this.axes, fixed: this.fixed || {}, shape: s => this.describe(s), locked: !!this.locked && !this.wide, box: this.box || {}, perms: this.perms, textures: this.textures, notes: this.notes, bones: this.main.bones, visible: this.main.visible || {},
                solid: !this.main.visible && this.main.model.elements.length > 0 && this.solidCube(this.main.model), particle: this.particle || null, water: !!this.water
            };
        }
        /** Value of minecraft:geometry for one of the shapes. */
        describe(s) {
            const o = { identifier: s.id };
            if (s.visible && Object.keys(s.visible).length) o.bone_visibility = s.visible;
            if (this.locked && !this.wide) o.uv_lock = true;
            return Object.keys(o).length > 1 ? o : s.id;
        }
    }

    const hull = boxes => boxes.reduce((h, b) => h.map((v, i) => (i < 3 ? Math.min(v, b[i]) : Math.max(v, b[i]))), [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]);

    // ------------------------------------------------------------------ items
    /** What an item looks like: flat pictures, or a small model of its own. */
    function item(lib, ref) {
        const m = lib.model(ref);
        if (m.elements && !m.flat) return { elements: m.elements, model: m, display: m.display };
        const flat = [];
        for (let i = 0; i < 5; i++) { const t = m.textures['layer' + i] && lib.texture(m, '#layer' + i); if (t) flat.push(t); }
        if (flat.length) return { flat, handheld: !!m.handheld };
        return m.special ? { special: m.special, display: m.display } : null;
    }

    return {
        library: files => new Library(files),
        block: o => new Block(o).build(),
        item, cubes, fit, spanOf, template, standardTexture, hull, FORMAT, later, NEWEST
    };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { BlockModels };
else if (typeof self !== 'undefined') self.BlockModels = BlockModels;
