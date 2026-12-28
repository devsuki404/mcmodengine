/**
 * The window that opens for one mob, item or block: the 3D preview on the left, everything that can be changed on the right.
 *
 *   const editor = Editor({ settings, project(), changed(tab, id), copyStyles(from) })
 *   editor.open({ tab, thing, name, place, step, included, include })
 *
 * What is changed goes into settings[tab][id], in the form js/bedrock-generator.js describes. A value that is the same
 * as the mod's own is not stored, so "changed" always means changed.
 */

/* global Viewer, Actor, BedrockEntity, BedrockIds, BedrockMob */
const Editor = hooks => {
    'use strict';
    const $ = id => document.getElementById(id), settings = hooks.settings;
    const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const words = s => String(s).replace(/^minecraft:/, '').replace(/[_:]/g, ' ').replace(/^\w/, l => l.toUpperCase());
    let viewer = null, now = null, actor = null, base = null, panel = 'motion', role = null, timer = 0, turn = 0;

    /** Situation shown for an animation role. */
    const SHOW = { look: 'idle' };
    const SITUATIONS = [['idle', 'Stand'], ['walk', 'Walk'], ['run', 'Run'], ['fly', 'Fly'], ['swim', 'Swim'], ['attack', 'Attack'], ['hurt', 'Hurt'], ['death', 'Death'], ['action', 'Idle moments'], ['sit', 'Sit'], ['sleep', 'Sleep'], ['jump', 'Jump'], ['spawn', 'Spawn'], ['dance', 'Dance']];
    const TEMPER = [['passive', 'Passive: never attacks'], ['neutral', 'Neutral: fights back'], ['hostile', 'Hostile: attacks players']];
    const MOVE = [['ground', 'Walks'], ['fly', 'Flies and lands'], ['hover', 'Always in the air'], ['swim', 'Swims'], ['amphibious', 'Land and water']];
    const ATTACK = [['none', 'No attack'], ['melee', 'Close combat'], ['ranged', 'Shoots'], ['explode', 'Explodes']];
    const EFFECTS = ['poison', 'wither', 'slowness', 'weakness', 'hunger', 'blindness', 'nausea', 'mining_fatigue', 'levitation', 'fatal_poison', 'darkness'].map(e => [e, words(e)]);
    const SOUNDS = ['stone', 'wood', 'metal', 'glass', 'grass', 'gravel', 'sand', 'snow', 'cloth', 'dirt', 'slime', 'honey_block', 'bamboo', 'coral', 'bone_block', 'amethyst_block', 'copper', 'deepslate', 'nether_brick', 'netherrack', 'mud', 'moss_block', 'sculk', 'chain', 'lantern'].map(s => [s, words(s)]);

    // ------------------------------------------------------------------ reading and writing settings
    const own = () => (settings[now.tab][now.thing.id] = settings[now.tab][now.thing.id] || {});
    const path = key => key.split('.');
    const read = key => path(key).reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), settings[now.tab][now.thing.id]);
    function write(key, value) {
        const keys = path(key), last = keys.pop();
        let o = own();
        for (const k of keys) o = o[k] = o[k] || {};
        if (value === undefined || value === '' || (Array.isArray(value) && !value.length)) delete o[last]; else o[last] = value;
        tidy(settings[now.tab], now.thing.id);
        changed();
    }
    /** Takes empty objects away again. */
    function tidy(parent, key) { const o = parent[key]; if (!o || typeof o !== 'object' || Array.isArray(o)) return; for (const k of Object.keys(o)) tidy(o, k); if (!Object.keys(o).length) delete parent[key]; }
    function changed() {
        $('edReset').hidden = !settings[now.tab][now.thing.id];
        clearTimeout(timer);
        timer = setTimeout(() => { hooks.changed(now.tab, now.thing.id); rebuild(true); }, 140);
    }

    // ------------------------------------------------------------------ fields
    const label = (text, hint) => `<span class="flabel">${esc(text)}${hint ? `<small>${esc(hint)}</small>` : ''}</span>`;
    const number = (key, text, standard, { min = 0, max = 100000, step = 1, hint } = {}) => `<label class="fld">${label(text, hint)}<input class="in" type="number" data-key="${key}" data-type="number" min="${min}" max="${max}" step="${step}" placeholder="${esc(standard)}" value="${esc(read(key))}"></label>`;
    const line = (key, text, standard, hint) => `<label class="fld wide">${label(text, hint)}<input class="in" data-key="${key}" data-type="text" placeholder="${esc(standard)}" value="${esc(read(key))}"></label>`;
    const names = (key, text, standard, hint) => `<label class="fld wide">${label(text, hint)}<input class="in" data-key="${key}" data-type="list" placeholder="${esc((standard || []).map(s => s.replace('minecraft:', '')).join(', ') || 'none')}" value="${esc((read(key) || []).join(', '))}"></label>`;
    const choice = (key, text, options, standard, hint) => {
        const v = read(key), known = options.find(o => o[0] === standard);
        return `<label class="fld">${label(text, hint)}<select class="in" data-key="${key}" data-type="choice"><option value="">${esc(standard ? 'Mod: ' + (known ? known[1].split(':')[0] : words(standard)) : 'As in the mod')}</option>${options.map(([id, n]) => `<option value="${esc(id)}"${v === id ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
    };
    const tick = (key, text, standard, hint) => { const v = read(key); return `<label class="tick"><input type="checkbox" data-key="${key}" data-type="tick" data-standard="${standard ? 1 : ''}"${(v === undefined ? standard : v) ? ' checked' : ''}><span>${esc(text)}${hint ? `<small>${esc(hint)}</small>` : ''}</span></label>`; };
    const slide = (key, text, standard, min, max, step) => { const v = read(key); return `<label class="slide"><span>${esc(text)}<b>${v === undefined ? standard : v}×</b></span><input type="range" data-key="${key}" data-type="slide" data-standard="${standard}" min="${min}" max="${max}" step="${step}" value="${v === undefined ? standard : v}"></label>`; };
    const group = (title, html, hint) => `<section class="fgroup"><h4>${esc(title)}</h4>${hint ? `<p class="hint">${esc(hint)}</p>` : ''}<div class="fields">${html}</div></section>`;

    function take(el) {
        const key = el.dataset.key, v = el.value;
        switch (el.dataset.type) {
            case 'number': { const n = parseFloat(v); write(key, v === '' || !isFinite(n) ? undefined : Math.min(+el.max, Math.max(+el.min, n))); break; }
            case 'text': write(key, v.trim()); break;
            case 'list': write(key, v.split(/[\s,;]+/).filter(Boolean)); break;
            case 'choice': write(key, v || undefined); break;
            case 'tick': write(key, el.checked === !!el.dataset.standard ? undefined : el.checked); break;
            case 'slide': el.previousElementSibling.querySelector('b').textContent = v + '×'; write(key, +v === +el.dataset.standard ? undefined : +v); break;
            case 'color': write('eggColors', [$('eggA').value, $('eggB').value]); break;
            default:
        }
    }

    // ------------------------------------------------------------------ panels of a mob
    const PANELS = {
        entities: () => (now.thing.kind === 'mob' ? [['motion', 'Animations'], ['mind', 'Behavior'], ['look', 'Look'], ['spawn', 'Spawning']] : [['motion', 'Animations'], ['look', 'Look']]),
        items: () => [['item', 'Item']], blocks: () => [['block', 'Block']]
    };
    function motion() {
        const list = BedrockEntity.options({ ns: 'x', id: now.thing.id, rig: base.rig, settings: actor.result.lookSettings, hint: actor.result.hint });
        const rows = list.filter(o => o.own || o.presets.length).map(o => {
            const set = (read('animations.' + o.role) || {}), auto = base.look.report[o.role] ? base.look.report[o.role].style : 'off', name = id => (id === 'original' ? 'mod' : id === 'off' ? 'none' : id === 'auto' ? 'picked for you' : (o.presets.find(p => p.id === id) || { name: id }).name), open = role === o.role;
            const used = set.style || auto, badge = used === 'original' ? '<span class="pill">Mod</span>' : used === 'off' ? '<span class="pill gray">None</span>' : '<span class="pill amber">Preset</span>';
            const options = [['', `Automatic (${name(auto)})`], ...(o.own ? [['original', 'The mod\'s own animation']] : []), ...o.presets.map(p => [p.id, p.name]), ['off', 'None']];
            const several = o.role === 'action' ? `<div class="picks">${o.presets.map(p => `<label class="chip"><input type="checkbox" data-moment="${p.id}"${String(set.style || '').split('+').includes(p.id) ? ' checked' : ''}><span>${esc(p.name)}</span></label>`).join('')}</div>` : '';
            return `<div class="role${open ? ' open' : ''}" data-role="${o.role}">
                <button class="play" type="button" data-play="${o.role}" aria-label="Show ${esc(o.name)}"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></button>
                <b>${esc(o.name)}</b>${badge}
                ${o.role === 'action' && String(set.style || '').includes('+') ? '<span class="faint">Your selection</span>' : `<select class="in" data-key="animations.${o.role}.style" data-type="choice" aria-label="${esc(o.name)} animation">${options.map(([id, n]) => `<option value="${id}"${(set.style || '') === id ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`}
                ${open ? `<div class="rolemore">${several}${o.role === 'look' ? '' : slide(`animations.${o.role}.speed`, 'Speed', 1, 0.25, 3, 0.05) + slide(`animations.${o.role}.strength`, 'Strength', 1, 0.1, 2.5, 0.05)}</div>` : ''}
            </div>`;
        }).join('');
        const clips = [...actor.clips.keys()];
        return `<div class="fgroup"><p class="hint">Press play to see an animation. "Automatic" keeps what the mod has and fills gaps with a preset that fits this ${esc(list[0] ? words(list[0].body).toLowerCase() : 'model')}.</p><div class="roles">${rows || '<p class="hint">This model has no parts that can move.</p>'}</div></div>`
            + (rows && now.thing.kind === 'mob' ? '<div class="row wrap"><button class="btn small" type="button" id="edCopy">Use these styles for every mob</button></div>' : '')
            + (clips.length ? `<section class="fgroup"><h4>All animations in the file</h4><div class="picks">${clips.map(c => `<button class="chip${actor.solo === c ? ' on' : ''}" type="button" data-clip="${esc(c)}">${esc(words(c))}</button>`).join('')}</div></section>` : '');
    }
    function mind() {
        const p = base.plan;
        return group('Character', choice('temper', 'Temper', TEMPER, p.temper) + choice('move', 'Movement', MOVE, p.move) + choice('attack', 'Attack', ATTACK, p.attack) + choice('effect', 'Its hits also cause', [['none', 'Nothing'], ...EFFECTS], p.effect || 'none'))
            + group('Numbers', number('health', 'Health', p.health, { min: 1, hint: '2 = one heart' }) + number('damage', 'Damage', p.damage || 3, { max: 10000, step: 0.5 }) + number('speed', 'Speed', p.speed, { max: 5, step: 0.01, hint: 'pig 0.25' }) + number('followRange', 'Sight in blocks', p.followRange, { min: 4, max: 128 }) + number('knockback', 'Knockback resistance', p.knockback, { max: 1, step: 0.1 }) + number('armor', 'Armor', p.armor, { max: 20 }) + number('xp', 'Experience', p.xp === undefined ? '1-3' : p.xp, { max: 1000 }))
            + group('Living with players', tick('tame', 'Can be tamed', p.tame.on) + tick('breed', 'Can be bred', p.breed.on) + tick('ride', 'Can be ridden', p.ride) + tick('leash', 'Can be leashed', p.leash) + names('tameItems', 'Tamed with', p.tame.items, 'Bedrock item names') + names('foods', 'Eats and follows', p.breed.items, 'Bedrock item names'))
            + group('Special', tick('boss', 'Boss bar', p.boss) + tick('fireImmune', 'Immune to fire', p.fireImmune) + tick('burnsInSun', 'Burns in daylight', p.burnsInSun) + tick('despawn', 'Disappears far from players', p.despawn) + tick('mute', 'No sounds', false));
    }
    function look() {
        const { rig, rec } = base, egg = now.thing.kind === 'mob', off = new Set(read('hiddenVariants') || []), layers = (rig.passes || []).filter(p => p.id !== 'base'), gone = new Set(read('hiddenLayers') || []), eggs = read('eggColors') || ['#9aa0a6', '#4d5157'];
        return group('Name and size', line('name', 'Name in the game', now.name) + slide('scale', 'Size', 1, 0.1, 5, 0.05))
            + ((rig.variants || []).length > 1 ? `<section class="fgroup"><h4>Skins</h4><p class="hint">Click a skin to see it. Unticked skins don't spawn by themselves.</p><div class="picks">${rig.variants.map((v, i) => `<span class="chip two${actor.variant === i ? ' on' : ''}"><input type="checkbox" data-skin="${i}" aria-label="${esc(v.name)} spawns"${off.has(i) ? '' : ' checked'}><button type="button" data-variant="${i}">${esc(words(v.name || 'Skin ' + (i + 1)))}</button></span>`).join('')}</div></section>` : '')
            + (layers.length ? `<section class="fgroup"><h4>Layers</h4><div class="picks">${layers.map(l => `<label class="chip"><input type="checkbox" data-layer="${esc(l.id)}"${gone.has(l.id) ? '' : ' checked'}><span>${esc(words(l.id))}${l.kind === 'glow' ? ' (glows)' : ''}</span></label>`).join('')}</div></section>` : '')
            + group('Material', tick('translucent', 'See-through texture', !!rig.translucent, 'for ghosts and slimes'))
            + (egg ? `<section class="fgroup"><h4>Spawn egg</h4><div class="row wrap"><label class="color">Shell <input type="color" id="eggA" data-type="color" value="${esc(eggs[0])}"></label><label class="color">Spots <input type="color" id="eggB" data-type="color" value="${esc(eggs[1])}"></label><span class="hint">${read('eggColors') ? '' : rec.egg ? 'Uses the mod\'s egg until you pick colors.' : 'Uses colors of the mob until you pick some.'}</span></div></section>` : '');
    }
    function spawn() {
        const s = BedrockMob.spawnPlan(base.rec, base.plan, {}), chosen = new Set(read('spawn.biomes') || []), standard = new Set(BedrockIds.biomes(s.biomes));
        const text = s.guessed ? 'The mod does not say where this mob lives, so a fitting place was chosen.' : 'Read from the mod.';
        return group('Natural spawning', tick('spawn.on', 'Spawns by itself in the world', s.on) + choice('spawn.placement', 'Where', [['surface', 'On the surface'], ['underground', 'Underground'], ['water', 'In water']], s.placement) + choice('spawn.light', 'Light', [['day', 'Bright places'], ['dark', 'Dark places'], ['any', 'Anywhere']], s.light) + number('spawn.weight', 'How common', s.weight, { min: 1, max: 200, hint: 'cow 8, zombie 100' }) + number('spawn.min', 'Smallest group', s.min, { min: 1, max: 20 }) + number('spawn.max', 'Largest group', s.max, { min: 1, max: 20 }), text)
            + `<section class="fgroup"><h4>Biomes</h4><p class="hint">${chosen.size ? 'Only in the biomes you picked.' : 'Now: ' + esc([...standard].map(k => (BedrockIds.BIOMES.find(b => b[0] === k) || [k, words(k.replace('+', ' '))])[1]).join(', ')) + '. Pick biomes to change that.'}</p><div class="picks">${BedrockIds.BIOMES.map(([id, n]) => `<label class="chip"><input type="checkbox" data-biome="${id}"${chosen.has(id) ? ' checked' : ''}><span>${esc(n)}</span></label>`).join('')}</div></section>`;
    }
    function block() {
        const c = base.block['minecraft:block'].components, r = now.thing.rec || {}, m = c['minecraft:destructible_by_mining'];
        return group('Block', line('name', 'Name in the game', now.name) + number('hardness', 'Hardness', typeof r.hardness === 'number' ? r.hardness : m && m.seconds_to_destroy !== undefined ? +(m.seconds_to_destroy / 1.5).toFixed(2) : 'unbreakable', { min: -1, max: 1000, step: 0.1, hint: '-1 = unbreakable' }) + number('light', 'Light', c['minecraft:light_emission'] || 0, { max: 15 }) + choice('sound', 'Sounds like', SOUNDS, base.sound) + choice('look', 'Texture', [['opaque', 'Solid'], ['alpha_test', 'With holes, both sides'], ['alpha_test_single_sided', 'With holes'], ['blend', 'See-through'], ['double_sided', 'Solid, both sides']], null, 'glass, leaves, ice')) + facts(base.notes);
    }
    function item() {
        const c = base.item['minecraft:item'].components, d = c['minecraft:durability'], w = c['minecraft:wearable'], r = now.thing.rec || {};
        return group('Item', line('name', 'Name in the game', now.name) + number('stack', 'Stack size', c['minecraft:max_stack_size'] || 64, { min: 1, max: 64 }) + (r.tool || r.type === 'item' ? number('damage', 'Damage', c['minecraft:damage'] === undefined ? 0 : c['minecraft:damage'].value || c['minecraft:damage'], { max: 1000 }) : '') + number('durability', 'Durability', d ? d.max_durability : 'none', { max: 32767 }) + (w && w.protection !== undefined ? number('protection', 'Protection', w.protection, { max: 100 }) : '') + tick('glint', 'Enchanted glow', !!r.foil)) + facts(base.notes);
    }
    const facts = notes => (notes && notes.length ? `<section class="fgroup"><h4>Good to know</h4><ul class="rlist">${notes.map(n => `<li>${esc(n.charAt(0).toUpperCase() + n.slice(1))}</li>`).join('')}</ul></section>` : '');

    function draw() {
        const tabs = PANELS[now.tab]();
        if (!tabs.some(t => t[0] === panel)) panel = tabs[0][0];
        $('edTabs').innerHTML = tabs.map(([id, n]) => `<button type="button" role="tab" data-panel="${id}" aria-selected="${id === panel}" class="${id === panel ? 'on' : ''}">${n}</button>`).join('');
        $('edTabs').hidden = tabs.length < 2;
        const body = $('edBody'), at = body.scrollTop, active = document.activeElement && body.contains(document.activeElement) ? document.activeElement : null, key = active && (active.dataset.key ? `[data-key="${active.dataset.key}"]` : active.dataset.biome ? `[data-biome="${active.dataset.biome}"]` : null);
        body.innerHTML = { motion, mind, look, spawn, block, item }[panel]() + (now.tab === 'entities' && panel === 'motion' ? facts(actor.result.notes) : '');
        body.scrollTop = at;
        if (key) { const el = body.querySelector(key); if (el) el.focus({ preventScroll: true }); }
        $('edReset').hidden = !settings[now.tab][now.thing.id];
    }

    // ------------------------------------------------------------------ the stage
    function bar() {
        const holder = $('edStates');
        if (now.tab === 'entities') {
            const swims = base.plan.move === 'swim', used = role => { const r = actor.result.look.report[role]; return r && r.style !== 'off'; };
            const list = SITUATIONS.filter(([id]) => id === 'idle' || id === 'walk' || used(id) || (id === 'swim' && swims) || id === 'hurt' || id === 'death').filter(() => now.thing.kind === 'mob');
            holder.innerHTML = list.map(([id, n]) => `<button type="button" data-situation="${id}" class="${!actor.solo && actor.situation === id ? 'on' : ''}">${n}</button>`).join('') + (base.hint.hasBaby ? `<button type="button" id="edBaby" aria-pressed="${actor.baby}" class="${actor.baby ? 'on' : ''}">Baby</button>` : '');
        } else if (now.tab === 'blocks' && actor.states && actor.states.size) {
            holder.innerHTML = [...actor.states].filter(([, l]) => l.length > 1).slice(0, 8).map(([name, values]) => `<label>${esc(words(name.split(':').pop()))}<select data-state="${esc(name)}">${values.map((v, i) => `<option value="${i}"${actor.state[name] === v ? ' selected' : ''}>${esc(typeof v === 'boolean' ? (v ? 'yes' : 'no') : v)}</option>`).join('')}</select></label>`).join('');
        } else holder.innerHTML = '';
        holder.hidden = !holder.innerHTML;
        for (const b of document.querySelectorAll('#edTools [data-tool]')) {
            const t = b.dataset.tool, on = { ground: viewer.ground, hitbox: viewer.hitbox, skeleton: viewer.skeleton, spin: viewer.spin, follow: viewer.follow, pause: viewer.paused }[t];
            if (on !== undefined) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
            if (/^(hitbox|skeleton|follow|pause|slow)$/.test(t)) b.hidden = now.tab !== 'entities';
        }
        $('edStage').dataset.background = viewer.background;
    }

    /** Builds the thing again from the settings; the preview shows the very files that go into the add-on. */
    async function rebuild(keep) {
        const mine = ++turn, project = hooks.project(), { tab, thing } = now;
        try {
            const next = tab === 'entities' ? await Actor.entity(project, thing) : tab === 'blocks' ? await Actor.block(project, thing) : await Actor.item(project, thing);
            const first = !keep ? (tab === 'entities' ? await project.entity(thing, {}) : next.result) : base;
            if (mine !== turn || !now) return;
            if (keep && actor) { for (const k of ['situation', 'baby', 'variant', 'speed', 'life', 'moved']) if (actor[k] !== undefined) next[k] = actor[k]; if (actor.solo && next.clips.has(actor.solo)) next.solo = actor.solo; if (actor.states) for (const [k, v] of Object.entries(actor.state)) if (next.states.has(k)) next.state[k] = v; }
            actor = next; base = first;
            if (!keep && tab === 'entities' && base.plan.move === 'swim') actor.situation = 'swim';
            viewer.show(actor, { keep });
            draw(); bar();
            $('edFail').hidden = true;
        } catch (err) {
            console.error(err);
            if (mine !== turn) return;
            viewer.show(null);
            $('edFail').textContent = 'This one could not be shown: ' + (err && err.message);
            $('edFail').hidden = false;
            if (!keep) { $('edBody').innerHTML = ''; $('edTabs').innerHTML = ''; $('edStates').hidden = true; }
        }
    }

    let before = null;
    function open(what) {
        if (!now) before = document.activeElement;
        clearTimeout(timer);
        now = what; role = null; actor = null;
        $('editor').hidden = false;
        document.body.classList.add('noscroll');
        $('edName').textContent = what.name;
        $('edId').textContent = what.thing.id + (what.place ? ' · ' + what.place : '');
        $('edUse').checked = what.included;
        if (!viewer) viewer = new Viewer($('edCanvas'));
        rebuild(false);
        if (!$('editor').contains(document.activeElement)) $('edClose').focus();
    }
    function close() {
        if (!now) return;
        turn++; now = null; actor = null;
        viewer.show(null);
        $('editor').hidden = true;
        document.body.classList.remove('noscroll');
        if (before && before.isConnected) before.focus();
    }

    // ------------------------------------------------------------------ events
    const body = $('edBody');
    body.addEventListener('change', e => {
        const el = e.target, d = el.dataset;
        const flip = (key, value, on) => { const s = new Set(read(key) || []); if (on) s.add(value); else s.delete(value); write(key, [...s]); };
        if (d.moment) { const s = new Set([...body.querySelectorAll('[data-moment]:checked')].map(q => q.dataset.moment)); write('animations.action.style', s.size ? [...s].join('+') : undefined); actor.set('action'); } else if (d.biome) flip('spawn.biomes', d.biome, el.checked);
        else if (d.skin !== undefined) flip('hiddenVariants', +d.skin, !el.checked);
        else if (d.layer) flip('hiddenLayers', d.layer, !el.checked);
        else if (d.type && d.type !== 'slide') { take(el); const r = el.closest('.role'); if (r) { role = r.dataset.role; show(role); } }
    });
    body.addEventListener('input', e => { if (e.target.dataset.type === 'slide') take(e.target); });
    body.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.play) { role = role === b.dataset.play && !actor.solo ? null : b.dataset.play; show(b.dataset.play); draw(); bar(); } else if (b.dataset.clip) { actor.solo = actor.solo === b.dataset.clip ? null : b.dataset.clip; draw(); bar(); } else if (b.dataset.variant) { actor.variant = +b.dataset.variant; draw(); } else if (b.id === 'edCopy') hooks.copyStyles(now.thing, base);
    });
    function show(id) { actor.solo = null; viewer.paused = false; const s = SHOW[id] || id; if (actor.situation === s && AGAIN.has(s)) actor.clock = 0; actor.set(s); }
    const AGAIN = new Set(['attack', 'hurt', 'death', 'spawn', 'jump']);
    $('edTabs').addEventListener('click', e => { const b = e.target.closest('[data-panel]'); if (b) { panel = b.dataset.panel; body.scrollTop = 0; draw(); } });
    $('edStates').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.id === 'edBaby') actor.baby = !actor.baby; else show(b.dataset.situation); bar(); });
    $('edStates').addEventListener('change', e => { const n = e.target.dataset.state; if (n) actor.state[n] = actor.states.get(n)[+e.target.value]; });
    $('edTools').addEventListener('click', async e => {
        const b = e.target.closest('[data-tool]'), t = b && b.dataset.tool;
        if (!t || !actor) return;
        if (t === 'ground' || t === 'hitbox' || t === 'skeleton' || t === 'spin' || t === 'follow') viewer[t] = !viewer[t];
        else if (t === 'pause') viewer.paused = !viewer.paused;
        else if (t === 'slow') { actor.speed = actor.speed === 1 ? 0.25 : actor.speed === 0.25 ? 2 : 1; b.textContent = actor.speed + '×'; } else if (t === 'background') { const l = ['light', 'sky', 'dark']; viewer.background = l[(l.indexOf(viewer.background) + 1) % 3]; } else if (t === 'home') viewer.home();
        else if (t === 'photo') hooks.keep(await viewer.photo(), now.thing.id + '.png');
        else if (t === 'film') { b.disabled = true; b.classList.add('on'); try { const f = await viewer.film(); if (f) hooks.keep(f, now.thing.id + (f.type.includes('mp4') ? '.mp4' : '.webm')); else hooks.toast('This browser can\'t record videos.'); } finally { b.disabled = false; b.classList.remove('on'); } }
        bar();
    });
    $('edReset').addEventListener('click', () => { clearTimeout(timer); delete settings[now.tab][now.thing.id]; hooks.changed(now.tab, now.thing.id); rebuild(true); });
    $('edClose').addEventListener('click', close);
    $('edPrev').addEventListener('click', () => now.step(-1));
    $('edNext').addEventListener('click', () => now.step(1));
    $('edUse').addEventListener('change', e => now.include(e.target.checked));
    $('editor').addEventListener('mousedown', e => { if (e.target === $('editor')) close(); });
    document.addEventListener('keydown', e => {
        if (!now) return;
        if (e.key === 'Escape') { close(); return; }
        if (e.key !== 'Tab') return;
        // the keyboard stays inside the window
        const list = [...$('editor').querySelectorAll('button,input,select,canvas[tabindex]')].filter(q => !q.disabled && q.offsetParent), first = list[0], last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) { last.focus(); e.preventDefault(); } else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault(); }
    });
    return { open, close, get viewer() { return viewer; }, get actor() { return actor; } };
};
if (typeof self !== 'undefined') self.Editor = Editor;
