/**
 * The page: pick a mod -> read it (js/mod-loader.js, in the background) -> choose, change and preview -> build one .mcaddon.
 * The window for a single mob, item or block is js/editor.js.
 */

/* global ModLoader, BedrockGenerator, BedrockEntity, Actor, Editor */
(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const KINDS = ['entities', 'items', 'blocks'];

    /** Everything that can be changed; the very object js/bedrock-generator.js gets as options.settings. */
    const settings = { global: {}, entities: {}, items: {}, blocks: {} };
    const state = { mod: null, project: null, tab: 'entities', query: '', filter: 'all', selected: { entities: new Set(), items: new Set(), blocks: new Set() }, pkg: null, busy: false, icon: null };
    let toastTimer = null;
    let followTimer = null;
    let editor = null;
    const FOLLOW_URL = 'https://x.com/devsuki404';

    const all = tab => (state.mod && state.mod[tab]) || [];
    const nameOf = (o, tab) => (settings[tab][o.id] && settings[tab][o.id].name) || (tab === 'entities' ? o.name : o.displayName) || o.id;

    // ---------------------------------------------------------------- helpers
    function toast(msg) {
        const t = $('toast');
        t.textContent = msg;
        t.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
    }

    const track = (e, x) => window.MCTrack && window.MCTrack.send(e, x);

    function download(blob, filename) {
        if (window.MCTrack) window.MCTrack.downloaded(); // every saved .mcaddon / pack counts toward the public total
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        // then send the visitor to the author's X page (the short wait lets the browser start saving the file first)
        clearTimeout(followTimer);
        followTimer = setTimeout(() => window.location.assign(FOLLOW_URL), 1500);
    }

    // Downloads need an mcaddon.net account. The mcaddon Worker adds the sign-in popup (window.Gate) to the page;
    // local copies have no accounts, so there the file is saved right away. -> true when the download started
    let asking = false;
    async function save(pkg, kind) {
        if (asking) return false;
        asking = true;
        try {
            if (window.Gate) {
                if (!await window.Gate.need(window.location.pathname, { onLeave: () => stash.put(pkg) })) return false;
            } else if (window.MCA_HOST) {
                toast('Sign-in could not load. Check your connection and any ad blocker.');
                return false;
            }
        } finally { asking = false; }
        download(pkg[`${kind}Blob`], pkg.filenames[kind]);
        return true;
    }

    // Google and the login page leave this page: the finished add-on waits in the browser (IndexedDB) for up to a day.
    const stash = {
        run(mode, fn) {
            return new Promise((ok, no) => {
                const open = indexedDB.open('mod-converter', 1);
                open.onupgradeneeded = () => open.result.createObjectStore('ready');
                open.onerror = () => no(open.error);
                open.onsuccess = () => {
                    const db = open.result, tx = db.transaction('ready', mode), req = fn(tx.objectStore('ready'));
                    tx.oncomplete = () => { db.close(); ok(req.result); };
                    tx.onerror = tx.onabort = () => { db.close(); no(tx.error); };
                };
            });
        },
        put: p => stash.run('readwrite', s => s.put({ at: Date.now(), mcaddonBlob: p.mcaddonBlob, rpBlob: p.rpBlob, bpBlob: p.bpBlob, filenames: p.filenames }, 'last')),
        get: () => stash.run('readonly', s => s.get('last')),
        clear: () => stash.run('readwrite', s => s.delete('last')).catch(() => {})
    };

    // Back from signing in: offer the add-on that was converted before
    async function offerReady() {
        if (!window.Gate) return;
        const pkg = await stash.get().catch(() => null);
        if (!pkg) return;
        if (Date.now() - pkg.at > 86400000) { stash.clear(); return; }
        if (!await window.Gate.signedIn()) return;
        $('readyName').textContent = pkg.filenames.mcaddon;
        const get = kind => async () => { if (await save(pkg, kind)) stash.clear(); };
        $('readyMain').onclick = get('mcaddon');
        $('readyRp').onclick = get('rp');
        $('readyBp').onclick = get('bp');
        $('readyClose').onclick = () => { $('ready').hidden = true; stash.clear(); };
        $('ready').hidden = false;
        $('readyMain').focus();
    }

    /** Saves a small file (picture, video, settings) without the steps of an add-on download. */
    function keep(blob, filename) {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }

    function busyOverlay(on) {
        $('building').hidden = !on;
        document.body.classList.toggle('noscroll', on);
        if (on) building({ done: 0, total: 1, message: 'Writing the resource and behavior packs…' });
    }
    function building(p) {
        $('buildBar').style.width = `${Math.round((p.done / Math.max(1, p.total)) * 100)}%`;
        $('buildText').textContent = p.message;
    }

    function showError(msg) {
        const box = $('errorBox');
        box.textContent = msg;
        box.hidden = !msg;
    }

    /** Where each step of reading lies on the bar, in percent. The mod's code takes most of the time. */
    const STEPS = { loading: 4, lang: 10, assets: 14, entities: 22, behaviors: 27, blocks: 31, items: 35, data: 39, code: 42, complete: 100 };
    let furthest = 0;
    function setProgress(p) {
        if (!p) return;
        const pct = p.phase === 'code' ? 42 + 56 * (p.part || 0) : STEPS[p.phase] || 0;
        furthest = Math.max(furthest, Math.round(pct));
        $('progressText').textContent = p.message || 'Working…';
        $('progressPct').textContent = `${furthest}%`;
        $('progressBar').style.width = `${furthest}%`;
    }

    // ---------------------------------------------------------------- upload
    function bindUpload() {
        const drop = $('drop'), input = $('fileInput');
        input.addEventListener('change', () => { if (input.files[0]) handleFile(input.files[0]); input.value = ''; });
        ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
        ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
        drop.addEventListener('drop', e => { const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) handleFile(f); });
        // dropping outside the zone should not open the jar in the browser
        window.addEventListener('dragover', e => e.preventDefault());
        window.addEventListener('drop', e => e.preventDefault());
    }

    async function handleFile(file) {
        if (state.busy) return;
        if (!/\.(jar|zip)$/i.test(file.name)) { showError('Please choose a mod file ending in .jar (or a .zip of one).'); return; }
        state.busy = true;
        showError('');
        furthest = 0;
        $('drop').classList.add('busy');
        $('dropTitle').textContent = file.name;
        $('dropSub').textContent = `${(file.size / 1048576).toFixed(1)} MB`;
        $('progress').hidden = false;
        setProgress({ phase: 'loading', message: 'Opening mod…' });
        try {
            const mod = await ModLoader.load(file, setProgress);
            if (!mod) throw new Error('The file could not be read.');
            mod.fileName = file.name;
            loadMod(mod);
            track('read');
        } catch (err) {
            console.error(err);
            track('error');
            showError(`Could not read this mod: ${err && err.message ? err.message : err}. Make sure it is a Java Edition mod .jar.`);
            resetDrop();
        } finally {
            state.busy = false;
            $('drop').classList.remove('busy');
            $('progress').hidden = true;
            if (state.mod) updateSummary();
        }
    }
    function resetDrop() {
        $('dropTitle').textContent = 'Drop your mod .jar here';
        $('dropSub').textContent = 'or click to choose a file';
    }

    // ---------------------------------------------------------------- choices that are remembered on this device
    const memory = () => 'mod-converter:' + (state.mod.modId || state.mod.fileName);
    const snapshot = () => ({ tool: 'mod-converter', mod: state.mod.modId, settings, options: Object.fromEntries([...document.querySelectorAll('[data-option]')].map(el => [el.id, el.type === 'checkbox' ? el.checked : el.value])), off: Object.fromEntries(KINDS.map(k => [k, all(k).filter(o => !state.selected[k].has(o.id)).map(o => o.id)])) });
    const store = () => { try { localStorage.setItem(memory(), JSON.stringify(snapshot())); } catch (e) { /* private window or full */ } };
    const forget = () => { try { localStorage.removeItem(memory()); } catch (e) { /* nothing stored */ } };
    function apply(saved) {
        const plain = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
        for (const k of ['global', ...KINDS]) { for (const id of Object.keys(settings[k])) delete settings[k][id]; const from = plain(plain(saved.settings)[k]); for (const [id, v] of Object.entries(from)) if (id !== '__proto__') settings[k][id] = v; }
        for (const [id, v] of Object.entries(plain(saved.options))) { const el = document.getElementById(id); if (!el || !('option' in el.dataset)) continue; if (el.type === 'checkbox') el.checked = !!v; else el.value = v; }
        for (const k of KINDS) if (Array.isArray(plain(saved.off)[k])) { const off = new Set(saved.off[k]); state.selected[k] = new Set(all(k).filter(o => !off.has(o.id)).map(o => o.id)); }
        showOptions();
    }

    // ---------------------------------------------------------------- the whole add-on
    /** Fields of the options panel -> settings.global. A field at its standard value stores nothing. */
    function readOptions() {
        const g = settings.global, n = (id, key) => { const v = parseFloat($(id).value); if (v === 1 || !isFinite(v)) delete g[key]; else g[key] = v; }, t = (id, key, standard) => { const v = $(id).type === 'checkbox' ? $(id).checked : $(id).value; if (v === standard) delete g[key]; else g[key] = v; };
        n('gHealth', 'healthScale'); n('gDamage', 'damageScale'); n('gSpeed', 'speedScale'); n('gSpawnRate', 'spawnScale'); n('gAnim', 'animationSpeed');
        t('gSpawn', 'spawn', true); t('gLoot', 'loot', true); t('gRecipes', 'recipes', true); t('gSmooth', 'smooth', true); t('gFill', 'fill', 'all'); t('gSounds', 'sounds', 'used');
        showOptions();
    }
    function showOptions() {
        for (const el of document.querySelectorAll('#options input[type=range]')) { const b = el.parentElement.querySelector('b'); if (b) b.textContent = `${el.value}×`; }
        $('optIconPic').style.backgroundImage = state.icon ? `url("${state.icon.url}")` : state.mod && state.mod.iconUrl ? `url("${state.mod.iconUrl}")` : '';
        $('optIconClear').hidden = !state.icon;
    }
    function options() {
        const mod = state.mod, version = ($('optVersion').value.match(/\d+/g) || [1, 0, 0]).map(Number).slice(0, 3);
        while (version.length < 3) version.push(0);
        return {
            namespace: BedrockGenerator.cleanNs($('optNs').value || mod.modId), packName: $('optName').value.trim() || mod.displayName || mod.modId, description: $('optText').value.trim() || undefined, authors: $('optAuthors').value.trim() || undefined,
            packIcon: state.icon ? state.icon.bytes : undefined, version, target: $('optTarget').value, scripting: $('optScript').checked, settings
        };
    }
    /** What the preview is built with; made again when something changes that concerns every part. */
    const project = () => (state.project = state.project || BedrockGenerator.project(state.mod, options()));
    function optionsChanged(e) {
        readOptions();
        state.project = null;
        if (!e || /^g(Smooth|Fill|Anim)$/.test(e.target.id)) { pictures.clear(); if (state.tab !== 'report') renderGrid(); }
        resetDownloads();
        store();
    }

    // ---------------------------------------------------------------- results
    function loadMod(mod) {
        Object.assign(state, { mod, project: null, pkg: null, query: '', filter: 'all', icon: null });
        pictures.clear();
        for (const k of ['global', ...KINDS]) for (const id of Object.keys(settings[k])) delete settings[k][id];
        $('options').reset();
        $('search').value = '';
        // helper objects of the mod's code are listed, but left out unless somebody wants them
        for (const k of KINDS) state.selected[k] = new Set(all(k).filter(o => !o.extra).map(o => o.id));

        $('uploadCard').hidden = true;
        $('results').hidden = false;
        const name = mod.displayName || mod.modId || mod.fileName;
        $('modName').textContent = name;
        $('modMeta').textContent = [mod.version && `v${mod.version}`, mod.loader, mod.authors && `by ${mod.authors}`].filter(Boolean).join(' · ') || mod.fileName;
        $('modIcon').style.backgroundImage = mod.iconUrl ? `url("${mod.iconUrl}")` : '';
        const n = Object.fromEntries(KINDS.map(k => [k, all(k).length])), total = n.entities + n.items + n.blocks;
        $('modStats').innerHTML = [[all('entities').filter(e => e.kind === 'mob').length, 'mobs'], [n.items, 'items'], [n.blocks, 'blocks'], [(mod.recipes || []).length, 'recipes'], [Object.keys((mod.data && mod.data.sounds) || {}).length, 'sounds'], [Object.keys((mod.data && mod.data.lang) || {}).length, 'languages']].map(([v, l]) => `<div><b>${v}</b><span>${v === 1 ? l.slice(0, -1) : l}</span></div>`).join('');
        $('cntEntities').textContent = n.entities; $('cntItems').textContent = n.items; $('cntBlocks').textContent = n.blocks;
        $('optName').value = name;
        $('optNs').value = BedrockGenerator.cleanNs(mod.modId || name);
        $('optText').placeholder = mod.description || 'A short text about the add-on';
        $('optAuthors').placeholder = mod.authors || 'Original mod authors';
        try { const saved = JSON.parse(localStorage.getItem(memory())); if (saved) { apply(saved); if (KINDS.some(k => Object.keys(settings[k]).length) || Object.keys(settings.global).length) toast('Your earlier changes for this mod are back.'); } } catch (e) { /* nothing stored */ }
        readOptions();

        $('emptyCard').hidden = !!total;
        $('browser').hidden = !total;
        $('savebar').hidden = !total;
        $('customCard').hidden = !total;
        resetDownloads();
        renderReport();
        setTab(KINDS.find(k => n[k]) || 'entities');
        window.scrollTo({ top: $('results').offsetTop - 16, behavior: 'smooth' });
    }

    function resetDownloads() {
        state.pkg = null;
        $('dlRp').hidden = true;
        $('dlBp').hidden = true;
        $('convertBtn').textContent = 'Convert to .mcaddon';
    }

    const FILTERS = {
        entities: [['all', 'Everything'], ['mob', 'Mobs'], ['projectile', 'Projectiles'], ['other', 'Vehicles and others'], ['changed', 'Changed by you'], ['issue', 'Needs a look']],
        items: [['all', 'Everything'], ['tool', 'Tools and weapons'], ['armor', 'Armor'], ['food', 'Food'], ['changed', 'Changed by you']], blocks: [['all', 'Everything'], ['changed', 'Changed by you']]
    };
    const passes = (o, tab) => {
        const f = state.filter;
        if (f === 'all') return true;
        if (f === 'changed') return !!settings[tab][o.id];
        if (f === 'issue') return !o.hasModel || !o.hasTexture;
        if (tab === 'entities') return f === 'other' ? o.kind !== 'mob' && o.kind !== 'projectile' : o.kind === f;
        return o.rec.type === f || (f === 'tool' && !!o.rec.tool);
    };
    const visible = () => { const { tab } = state, q = state.query.trim().toLowerCase(); return all(tab).filter(o => passes(o, tab) && (!q || o.id.toLowerCase().includes(q) || String(nameOf(o, tab)).toLowerCase().includes(q))); };

    function setTab(tab) {
        state.tab = tab;
        state.filter = 'all';
        for (const a of $('tabs').querySelectorAll('[data-tab]')) { a.classList.toggle('on', a.dataset.tab === tab); a.setAttribute('aria-selected', a.dataset.tab === tab); }
        const report = tab === 'report';
        $('report').hidden = !report;
        $('grid').hidden = report;
        $('listTools').hidden = report;
        if (report) { $('gridEmpty').hidden = true; return; }
        $('filter').innerHTML = FILTERS[tab].map(([id, n]) => `<option value="${id}">${n}</option>`).join('');
        renderGrid();
    }

    const pill = (text, kind = '') => `<span class="pill ${kind}">${esc(text)}</span>`;
    function chipsFor(o, tab) {
        const c = [];
        if (settings[tab][o.id]) c.push(pill('Changed', 'ink'));
        if (tab === 'entities') {
            if (!o.hasModel) c.push(pill('No model', 'amber'));
            if (o.hasModel && !o.hasTexture) c.push(pill('No texture', 'amber'));
            if (o.hasAnimation) c.push(pill('Animated'));
            if (o.kind !== 'mob') c.push(pill(o.kind === 'other' ? 'Object' : o.kind, 'gray'));
            else if (o.rec.brain) c.push(pill(o.rec.brain.temper, 'gray')); else if (o.rec.archetype) c.push(pill(o.rec.archetype, 'gray'));
            const skins = (o.rec.rig && o.rec.rig.variants || []).length;
            if (skins > 1) c.push(pill(`${skins} skins`, 'gray'));
        } else if (tab === 'items') { if (o.rec.type && o.rec.type !== 'item') c.push(pill(o.rec.tool ? o.rec.tool.kind || 'tool' : o.rec.type, 'gray')); } else if (o.rec && o.rec.light) c.push(pill(`Light ${o.rec.light}`, 'gray'));
        return c.join('');
    }
    function card(o, tab) {
        const on = state.selected[tab].has(o.id), name = nameOf(o, tab);
        return `<div class="tcard${on ? ' on' : ''}" data-id="${esc(o.id)}">
            <label class="check"><input type="checkbox"${on ? ' checked' : ''} aria-label="Include ${esc(name)}"><span></span></label>
            <button class="thumb" type="button" data-open aria-label="Preview and edit ${esc(name)}"><i class="wait"></i><em>Preview and edit</em></button>
            <div class="grow"><div class="name">${esc(name)}</div><div class="id">${esc(o.id)}</div></div>
            <div class="chips">${chipsFor(o, tab)}</div>
        </div>`;
    }
    function renderGrid() {
        const { tab } = state, list = visible();
        $('grid').innerHTML = list.map(o => card(o, tab)).join('');
        $('gridEmpty').hidden = list.length > 0;
        observe();
        updateSummary();
    }
    /** One card again, after its settings changed. */
    function refresh(tab, id) {
        pictures.delete(tab + ':' + id);
        if (tab !== state.tab) return;
        const el = $('grid').querySelector(`.tcard[data-id="${CSS.escape(id)}"]`), o = all(tab).find(q => q.id === id);
        if (!el || !o) return;
        el.outerHTML = card(o, tab);
        observe();
    }

    // ---------------------------------------------------------------- pictures on the cards
    // drawn from the converted files, only for cards on screen, one after another so that the page stays smooth
    const pictures = new Map(), queue = [];
    let watcher = null, drawing = false;
    async function picture(o, tab) {
        const key = tab + ':' + o.id;
        if (pictures.has(key)) return pictures.get(key);
        const actor = await Actor[{ entities: 'entity', items: 'item', blocks: 'block' }[tab]](project(), o);
        let img = actor.icon && !actor.result.is3D ? actor.icon : Actor.picture(actor, { width: 168, height: 168 });
        if (tab === 'entities' && actor.plan.move === 'swim') { actor.set('swim'); img = Actor.picture(actor, { width: 168, height: 168 }); }
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
        const url = c.toDataURL('image/png');
        pictures.set(key, url);
        return url;
    }
    function pump() {
        if (drawing) return;
        const job = queue.shift();
        if (!job) return;
        if (!job.el.isConnected) { pump(); return; }
        drawing = true;
        picture(job.o, job.tab).then(url => { if (job.el.isConnected) job.el.querySelector('i').outerHTML = `<img src="${url}" alt="" class="${job.tab === 'items' ? 'small' : ''}">`; }, err => { console.warn(job.o.id, err); if (job.el.isConnected) job.el.querySelector('i').outerHTML = '<span class="noimg">?</span>'; }).finally(() => { drawing = false; (window.requestAnimationFrame || setTimeout)(pump); });
    }
    function observe() {
        if (watcher) watcher.disconnect();
        queue.length = 0;
        const { tab } = state, byId = new Map(all(tab).map(o => [o.id, o]));
        const add = el => { queue.push({ el, tab, o: byId.get(el.closest('.tcard').dataset.id) }); pump(); };
        const list = [...$('grid').querySelectorAll('.thumb')].filter(el => el.querySelector('.wait'));
        if (typeof IntersectionObserver === 'undefined') { list.forEach(add); return; }
        watcher = new IntersectionObserver(seen => { for (const s of seen) if (s.isIntersecting) { watcher.unobserve(s.target); add(s.target); } }, { rootMargin: '300px' });
        list.forEach(el => watcher.observe(el));
    }

    function include(tab, id, on) {
        if (on) state.selected[tab].add(id); else state.selected[tab].delete(id);
        const el = tab === state.tab && $('grid').querySelector(`.tcard[data-id="${CSS.escape(id)}"]`);
        if (el) { el.classList.toggle('on', on); el.querySelector('input').checked = on; }
        resetDownloads();
        updateSummary();
        store();
    }
    const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    function updateSummary() {
        const s = state.selected, parts = [];
        if (all('entities').length) parts.push(count(s.entities.size, 'mob'));
        if (all('items').length) parts.push(count(s.items.size, 'item'));
        if (all('blocks').length) parts.push(count(s.blocks.size, 'block'));
        const total = s.entities.size + s.items.size + s.blocks.size, changed = KINDS.reduce((n, k) => n + Object.keys(settings[k]).length, 0);
        $('selSummary').textContent = total ? `${parts.join(', ')}${changed ? ` · ${changed} changed` : ''}` : 'Nothing selected';
        $('convertBtn').disabled = total === 0 || state.busy;
    }

    // ---------------------------------------------------------------- the editor
    function openEditor(id) {
        const { tab } = state, list = visible(), i = list.findIndex(o => o.id === id), thing = list[i] || all(tab).find(o => o.id === id);
        if (!thing) return;
        editor = editor || Editor({
            settings, project, keep, toast,
            changed(kind, key) { resetDownloads(); refresh(kind, key); updateSummary(); store(); },
            copyStyles
        });
        editor.open({ tab, thing, name: nameOf(thing, tab), place: list.length > 1 && i >= 0 ? `${i + 1} of ${list.length}` : '', included: state.selected[tab].has(id), include: on => include(tab, id, on), step: d => { if (list.length > 1) openEditor(list[(i + d + list.length) % list.length].id); } });
    }
    /** Gives every other mob the same animation styles, as far as its body can do them. */
    async function copyStyles(from) {
        const styles = (settings.entities[from.id] || {}).animations;
        if (!styles) { toast('Pick a style first, then use it for every mob.'); return; }
        let n = 0;
        for (const e of all('entities')) {
            if (e === from || e.kind !== 'mob' || !e.rec.rig) continue;
            const can = new Map(BedrockEntity.options({ ns: 'x', id: e.id, rig: e.rec.rig, settings: {}, hint: { kind: 'mob' } }).map(o => [o.role, o])), take = {};
            for (const [role, s] of Object.entries(styles)) { const o = can.get(role); if (o && (!s.style || s.style === 'off' || (s.style === 'original' ? o.own : s.style.split('+').every(q => o.presets.some(p => p.id === q))))) take[role] = Object.assign({}, s); }
            if (!Object.keys(take).length) continue;
            const own = (settings.entities[e.id] = settings.entities[e.id] || {});
            own.animations = Object.assign({}, own.animations, take);
            pictures.delete('entities:' + e.id);
            n++;
        }
        resetDownloads(); renderGrid(); store();
        toast(n ? `Used for ${n} more mob${n > 1 ? 's' : ''}.` : 'No other mob can do these.');
    }

    function bindResults() {
        $('tabs').addEventListener('click', e => { const a = e.target.closest('[data-tab]'); if (a) setTab(a.dataset.tab); });
        $('search').addEventListener('input', e => { state.query = e.target.value; renderGrid(); });
        $('filter').addEventListener('change', e => { state.filter = e.target.value; renderGrid(); });
        $('grid').addEventListener('click', e => { const el = e.target.closest('.tcard'); if (el && e.target.closest('[data-open]')) openEditor(el.dataset.id); });
        $('grid').addEventListener('change', e => { const el = e.target.closest('.tcard'); if (el) include(state.tab, el.dataset.id, e.target.checked); });
        const setAll = on => { const s = state.selected[state.tab]; for (const o of visible()) if (on) s.add(o.id); else s.delete(o.id); resetDownloads(); renderGrid(); store(); };
        $('selAll').addEventListener('click', () => setAll(true));
        $('selNone').addEventListener('click', () => setAll(false));
        $('resetBtn').addEventListener('click', () => { state.mod = state.project = null; $('results').hidden = true; $('uploadCard').hidden = false; resetDrop(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
        $('convertBtn').addEventListener('click', convert);
        $('dlRp').addEventListener('click', () => state.pkg && save(state.pkg, 'rp'));
        $('dlBp').addEventListener('click', () => state.pkg && save(state.pkg, 'bp'));

        const form = $('options');
        form.addEventListener('submit', e => e.preventDefault());
        form.addEventListener('input', e => { if (e.target.type === 'range') showOptions(); });
        form.addEventListener('change', e => {
            if (!('option' in e.target.dataset)) return;
            if (e.target.id === 'optNs') e.target.value = BedrockGenerator.cleanNs(e.target.value || state.mod.modId);
            optionsChanged(e);
        });
        $('optIcon').addEventListener('change', async e => {
            const f = e.target.files[0];
            e.target.value = '';
            if (!f) return;
            try {
                // any picture the browser can read becomes a square PNG
                const img = await createImageBitmap(f), side = Math.min(256, Math.max(img.width, img.height)), k = side / Math.max(img.width, img.height), c = document.createElement('canvas');
                c.width = c.height = side;
                const ctx = c.getContext('2d');
                ctx.imageSmoothingEnabled = k < 1;
                ctx.drawImage(img, (side - img.width * k) / 2, (side - img.height * k) / 2, img.width * k, img.height * k);
                const blob = await new Promise(r => c.toBlob(r, 'image/png'));
                state.icon = { bytes: new Uint8Array(await blob.arrayBuffer()), url: URL.createObjectURL(blob) };
                showOptions(); resetDownloads();
            } catch (err) { toast('That picture could not be read.'); }
        });
        $('optIconClear').addEventListener('click', () => { state.icon = null; showOptions(); resetDownloads(); });
        $('setSave').addEventListener('click', () => keep(new Blob([JSON.stringify(snapshot(), null, 2)], { type: 'application/json' }), `${state.mod.modId || 'mod'}-converter-settings.json`));
        $('setLoad').addEventListener('change', async e => {
            const f = e.target.files[0];
            e.target.value = '';
            if (!f) return;
            try { const saved = JSON.parse(await f.text()); if (!saved || saved.tool !== 'mod-converter') throw new Error('not a settings file'); apply(saved); optionsChanged(); toast(saved.mod && saved.mod !== state.mod.modId ? 'Loaded. These settings were made for another mod.' : 'Settings loaded.'); } catch (err) { toast('This is not a settings file of Mod Converter.'); }
        });
        $('setReset').addEventListener('click', () => { forget(); loadMod(state.mod); toast('Everything is back to what the mod has.'); });
    }

    // ---------------------------------------------------------------- convert
    async function convert() {
        if (!state.mod || state.busy) return;
        if (state.pkg) { saveAddon(state.pkg); return; }
        const pick = tab => all(tab).filter(o => state.selected[tab].has(o.id));
        const chosen = { entities: pick('entities'), items: pick('items'), blocks: pick('blocks') };
        if (!chosen.entities.length && !chosen.items.length && !chosen.blocks.length) { toast('Select something to convert first.'); return; }
        state.busy = true;
        const btn = $('convertBtn');
        btn.disabled = true;
        btn.textContent = 'Converting…';
        busyOverlay(true);
        try {
            await new Promise(r => setTimeout(r, 30));
            const pkg = await BedrockGenerator.generateAddon(state.mod, Object.assign(options(), chosen, { onProgress: building }));
            state.pkg = pkg;
            track('convert');
            btn.textContent = 'Download .mcaddon';
            $('dlRp').hidden = false;
            $('dlBp').hidden = false;
            renderReport(pkg);
        } catch (err) {
            console.error(err);
            track('error');
            btn.textContent = 'Convert to .mcaddon';
            toast(`Conversion failed: ${err && err.message ? err.message : err}`);
            renderReport(null, err);
        } finally {
            busyOverlay(false);
            state.busy = false;
            updateSummary();
        }
        if (state.pkg) saveAddon(state.pkg);
    }

    async function saveAddon(pkg) {
        if (!await save(pkg, 'mcaddon')) return;
        if (state.pkg === pkg) $('convertBtn').textContent = 'Download .mcaddon again';
        const w = pkg.report.warnings.length + pkg.report.skipped.length;
        toast(w ? `Done. ${w} notes in the Report tab.` : 'Done. Open the .mcaddon to import it.');
    }

    function renderReport(pkg, err) {
        const body = $('reportBody'), code = state.mod && state.mod.code;
        if (err) {
            $('reportIntro').textContent = 'The conversion stopped with an error.';
            body.innerHTML = `<p class="error">${esc(err.message || err)}</p>`;
            return;
        }
        const list = (title, items, kind) => (items.length ? `<details class="rsec"${items.length < 13 ? ' open' : ''}><summary><h3>${title} ${pill(items.length, kind)}</h3></summary><ul class="rlist">${items.map(i => `<li>${i}</li>`).join('')}</ul></details>` : '');
        const reading = code ? list('While reading the mod', [...(code.ok ? [] : ['The code of this mod could not be run, so names, models and data files were used. Check the behavior of its mobs.']), ...code.notes, ...code.skipped.map(s => `${s.id}: ${s.why}`)].map(esc), 'gray') : '';
        if (!pkg) {
            $('reportIntro').textContent = 'Convert the mod to see what was written and what needs your attention.';
            body.innerHTML = reading;
            return;
        }
        const r = pkg.report, c = r.counts, counts = [[c.entities, 'mobs and entities'], [c.items, 'items'], [c.blocks, 'blocks'], [c.recipes, 'recipes'], [c.spawnRules, 'spawn rules'], [c.sounds, 'sound files'], [c.languages, 'languages'], [c.files, 'files written']];
        $('reportIntro').textContent = `Built ${pkg.filenames.mcaddon} with the namespace "${pkg.namespace}". It needs Minecraft Bedrock ${r.needs} or newer.`;
        const notes = Object.entries(r.notes).map(([k, l]) => `<b>${esc(k.split(':').slice(1).join(':'))}</b>: ${esc(l.join('; '))}`);
        body.innerHTML = `
            <div class="rgrid">${counts.map(([n, l]) => `<div><b>${n || 0}</b><span>${l}</span></div>`).join('')}</div>
            ${list('Needs attention', r.warnings.map(esc), 'amber')}
            ${list('Left out', r.skipped.map(esc), 'gray')}
            ${list('Good to know', notes, 'gray')}
            ${reading}
            <div class="rsec"><h3>Install</h3>
              <ol class="steps">
                <li>Open the .mcaddon file. Minecraft imports both packs.</li>
                <li>Create or edit a world and turn on the behavior pack (the resource pack follows).</li>
                <li>Find the mobs as spawn eggs in the creative inventory, or summon them with <b>/summon ${esc(pkg.namespace)}:&lt;id&gt;</b>.</li>
              </ol>
            </div>`;
    }

    document.addEventListener('DOMContentLoaded', () => { bindUpload(); bindResults(); offerReady(); });
})();
