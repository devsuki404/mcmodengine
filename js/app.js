/**
 * Mod Converter UI controller.
 * Flow: pick a mod -> parse it (Web Worker when possible) -> choose mobs/items/blocks -> build one .mcaddon.
 */
(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const state = {
        mod: null,
        tab: 'entities',
        query: '',
        selected: { entities: new Set(), items: new Set(), blocks: new Set() },
        pkg: null,
        busy: false
    };
    let viewport = null;
    let toastTimer = null;
    let followTimer = null;
    const FOLLOW_URL = 'https://x.com/devsuki404';

    const LISTS = {
        entities: () => (state.mod && state.mod.entities) || [],
        items: () => (state.mod && state.mod.items) || [],
        blocks: () => (state.mod && state.mod.blocks) || []
    };
    const nameOf = (o, tab) => tab === 'entities' ? (o.name || o.id) : (o.displayName || o.name || o.id);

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

    // "Building your add-on" overlay while the packs are written and zipped
    function busyOverlay(on) {
        const o = $('building');
        if (!o) return;
        o.hidden = !on;
        document.body.classList.toggle('noscroll', on);
    }

    function showError(msg) {
        const box = $('errorBox');
        box.textContent = msg;
        box.hidden = !msg;
    }

    function setProgress(p) {
        if (!p) return;
        const order = ['loading', 'assets', 'lang', 'items', 'blocks', 'entities', 'behaviors', 'complete'];
        const i = Math.max(0, order.indexOf(p.phase));
        const pct = typeof p.percent === 'number' ? p.percent : Math.round((i / (order.length - 1)) * 100);
        $('progressText').textContent = p.message || 'Working…';
        $('progressPct').textContent = pct ? `${Math.min(100, pct)}%` : '';
        $('progressBar').style.width = `${Math.min(100, Math.max(4, pct))}%`;
    }

    // ---------------------------------------------------------------- upload
    function bindUpload() {
        const drop = $('drop');
        const input = $('fileInput');
        input.addEventListener('change', () => { if (input.files[0]) handleFile(input.files[0]); input.value = ''; });
        ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
        ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
        drop.addEventListener('drop', e => {
            const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (f) handleFile(f);
        });
        // dropping outside the zone should not open the jar in the browser
        window.addEventListener('dragover', e => e.preventDefault());
        window.addEventListener('drop', e => e.preventDefault());
    }

    async function handleFile(file) {
        if (state.busy) return;
        if (!/\.(jar|zip)$/i.test(file.name)) {
            showError('Please choose a mod file ending in .jar (or a .zip of one).');
            return;
        }
        state.busy = true;
        showError('');
        $('drop').classList.add('busy');
        $('dropTitle').textContent = file.name;
        $('dropSub').textContent = `${(file.size / 1048576).toFixed(1)} MB`;
        $('progress').hidden = false;
        setProgress({ phase: 'loading', message: 'Opening mod…' });

        try {
            const parse = ModParser.parseJarWorker ? ModParser.parseJarWorker.bind(ModParser) : ModParser.parseJar.bind(ModParser);
            const mod = await parse(file, setProgress);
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

    // ---------------------------------------------------------------- results
    function loadMod(mod) {
        state.mod = mod;
        state.pkg = null;
        state.query = '';
        $('search').value = '';
        for (const tab of Object.keys(LISTS)) {
            state.selected[tab] = new Set(LISTS[tab]().map(o => o.id));
        }

        $('uploadCard').hidden = true;
        $('results').hidden = false;

        const name = mod.displayName || mod.modId || mod.fileName;
        $('modName').textContent = name;
        const meta = [mod.version && `v${mod.version}`, mod.loader, mod.authors && `by ${mod.authors}`].filter(Boolean).join(' · ');
        $('modMeta').textContent = meta || mod.fileName;
        const icon = $('modIcon');
        icon.style.backgroundImage = mod.iconUrl ? `url("${mod.iconUrl}")` : '';

        const ents = LISTS.entities(), items = LISTS.items(), blocks = LISTS.blocks();
        const recipes = (mod.recipes || []).length;
        $('modStats').innerHTML = [
            [ents.length, 'mobs'], [items.length, 'items'], [blocks.length, 'blocks'], [recipes, 'recipes']
        ].map(([n, l]) => `<div><b>${n}</b><span>${l}</span></div>`).join('');
        $('cntEntities').textContent = ents.length;
        $('cntItems').textContent = items.length;
        $('cntBlocks').textContent = blocks.length;

        $('optName').value = name;
        $('optNs').value = BedrockGenerator.cleanNs(mod.modId || name);

        const empty = ents.length + items.length + blocks.length === 0;
        $('emptyCard').hidden = !empty;
        $('browser').hidden = empty;
        $('savebar').hidden = empty;

        resetDownloads();
        renderReport();
        const first = ents.length ? 'entities' : items.length ? 'items' : blocks.length ? 'blocks' : 'entities';
        setTab(first);
        window.scrollTo({ top: $('results').offsetTop - 16, behavior: 'smooth' });
    }

    function resetDownloads() {
        state.pkg = null;
        $('dlRp').hidden = true;
        $('dlBp').hidden = true;
        $('convertBtn').textContent = 'Convert to .mcaddon';
    }

    function setTab(tab) {
        state.tab = tab;
        for (const a of $('tabs').querySelectorAll('a')) a.classList.toggle('on', a.dataset.tab === tab);
        const isReport = tab === 'report';
        $('report').hidden = !isReport;
        $('grid').hidden = isReport;
        $('listTools').style.visibility = isReport ? 'hidden' : '';
        if (isReport) $('gridEmpty').hidden = true;
        else renderGrid();
    }

    function chipsFor(o, tab) {
        const c = [];
        if (tab === 'entities') {
            c.push(o.hasModel ? '<span class="pill">3D model</span>' : '<span class="pill amber">Placeholder model</span>');
            if (o.texturePlaceholder) c.push('<span class="pill amber">No texture</span>');
            if (o.hasAnimation) c.push('<span class="pill">Animated</span>');
            if (o.isProjectile) c.push('<span class="pill gray">Projectile</span>');
            else if (o.archetype) c.push(`<span class="pill gray">${esc(o.archetype)}</span>`);
            if (o.variants && o.variants.length > 1) c.push(`<span class="pill gray">${o.variants.length} skins</span>`);
        } else if (tab === 'items') {
            if (o.is3D) c.push('<span class="pill">3D</span>');
            if (o.tool) c.push('<span class="pill gray">Tool</span>');
            else if (o.armor) c.push('<span class="pill gray">Armor</span>');
            else if (o.isFood) c.push('<span class="pill gray">Food</span>');
            if (o.hasRecipe) c.push('<span class="pill gray">Recipe</span>');
            if (!o.textureData) c.push('<span class="pill amber">No texture</span>');
        } else {
            c.push(o.is3D ? '<span class="pill">Custom shape</span>' : '<span class="pill gray">Full block</span>');
            if (!o.textureData && !o.faceTextures) c.push('<span class="pill amber">No texture</span>');
        }
        return c.join('');
    }

    function canPreview(o, tab) {
        return !!thumbGeometry(o, tab);
    }

    function renderGrid() {
        const tab = state.tab;
        const q = state.query.trim().toLowerCase();
        const list = LISTS[tab]().filter(o => !q || o.id.toLowerCase().includes(q) || String(nameOf(o, tab)).toLowerCase().includes(q));
        const sel = state.selected[tab];
        const small = tab !== 'entities';
        $('grid').innerHTML = list.map(o => {
            const has3D = !!thumbGeometry(o, tab);
            const cached = thumbCache.get(o);
            const src = cached || o.textureUrl;
            const img = src
                ? `<img src="${esc(src)}" alt="" decoding="async"${has3D && !cached ? ' class="flat"' : ''}>`
                : `<span class="noimg">?</span>`;
            return `<div class="tcard${sel.has(o.id) ? ' on' : ''}" data-id="${esc(o.id)}" tabindex="0" role="checkbox" aria-checked="${sel.has(o.id)}">
                <span class="check"></span>
                ${canPreview(o, tab) ? '<button class="btn pv" type="button" data-pv="1">3D</button>' : ''}
                <div class="thumb${small && !has3D ? ' small' : ''}${cached ? ' r3d' : ''}"${has3D && !cached ? ' data-thumb="1"' : ''}>${img}</div>
                <div><div class="name">${esc(nameOf(o, tab))}</div><div class="id">${esc(o.id)}</div></div>
                <div class="chips">${chipsFor(o, tab)}</div>
            </div>`;
        }).join('');
        $('gridEmpty').hidden = list.length > 0;
        observeThumbs();
        updateSummary();
    }

    // ---------------------------------------------------------------- 3D thumbnails
    // Every card with a model gets a rendered 3D picture (mobs, custom-shape blocks, full blocks as a cube).
    // Rendering is lazy (only cards on screen) and spread over frames so big mods stay smooth.
    const thumbCache = new WeakMap();
    let thumbObserver = null;
    const thumbQueue = [];
    let thumbBusy = false;

    function cubeGeometry(o) {
        // full block: one 16 px texture on every face, or the up/down/side textures packed in an atlas
        const g = { identifier: 'geometry.thumb_cube', texture_width: 16, texture_height: 16, bones: [{ name: 'block', pivot: [0, 0, 0], cubes: [] }] };
        const faces = {};
        for (const f of ['north', 'south', 'east', 'west', 'up', 'down']) faces[f] = { uv: [0, 0], uv_size: [16, 16] };
        g.bones[0].cubes.push({ origin: [-8, 0, -8], size: [16, 16, 16], uv: faces });
        return g;
    }

    function thumbGeometry(o, tab) {
        if (tab === 'entities') return o.geometry && o.geometry.bones && o.geometry.bones.length ? o.geometry : null;
        if (tab === 'blocks') {
            if (o.is3D && o.geometry && o.geometry.bones && o.geometry.bones.length) return o.geometry;
            return (o.textureUrl || o.faceTextures) ? cubeGeometry(o) : null;
        }
        if (tab === 'items') return o.is3D && o.geometry && o.geometry.bones && o.geometry.bones.length ? o.geometry : null;
        return null;
    }

    /** Full blocks with different faces: draw up / side / down into one atlas so the cube shows all three. */
    async function blockAtlas(o) {
        const ft = o.faceTextures;
        const urlOf = t => t && (t.url || t.textureUrl);
        if (!ft || !(urlOf(ft.up) || urlOf(ft.north) || urlOf(ft.east))) return null;
        const load = u => u ? Viewport3D.loadImage(u).catch(() => null) : Promise.resolve(null);
        const [up, down, side, front] = await Promise.all([load(urlOf(ft.up)), load(urlOf(ft.down)), load(urlOf(ft.east) || urlOf(ft.south)), load(urlOf(ft.north))]);
        const c = document.createElement('canvas');
        c.width = 64; c.height = 16;
        const ctx = c.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        [up, down, side, front || side].forEach((img, i) => { if (img) ctx.drawImage(img, i * 16, 0, 16, 16); });
        const g = cubeGeometry(o);
        g.texture_width = 64;
        const cube = g.bones[0].cubes[0];
        cube.uv.up.uv = [0, 0]; cube.uv.down.uv = [16, 0];
        cube.uv.south.uv = cube.uv.east.uv = cube.uv.west.uv = [32, 0];
        cube.uv.north.uv = [48, 0];
        return { geo: g, img: c };
    }

    async function renderThumb(o, tab) {
        if (thumbCache.has(o)) return thumbCache.get(o);
        let url = null;
        if (tab === 'blocks' && !(o.is3D && o.geometry)) {
            const atlas = await blockAtlas(o);
            if (atlas) url = Viewport3D.renderThumbnail(atlas.geo, atlas.img, 132, 132);
        }
        if (!url) url = await Viewport3D.thumbnail(thumbGeometry(o, tab), o.textureUrl, 132, 132);
        if (url) thumbCache.set(o, url);
        return url;
    }

    function pumpThumbs() {
        if (thumbBusy) return;
        const job = thumbQueue.shift();
        if (!job) return;
        thumbBusy = true;
        const { el, o, tab } = job;
        renderThumb(o, tab).then(url => {
            if (url && el.isConnected) {
                const img = el.querySelector('img') || el.appendChild(document.createElement('img'));
                img.src = url;
                img.classList.remove('flat');
                el.classList.remove('small');
                el.classList.add('r3d');
                const q = el.querySelector('.noimg');
                if (q) q.remove();
            }
        }).catch(() => {}).finally(() => {
            thumbBusy = false;
            (window.requestAnimationFrame || setTimeout)(pumpThumbs);
        });
    }

    function observeThumbs() {
        if (typeof Viewport3D === 'undefined') return;
        if (thumbObserver) thumbObserver.disconnect();
        thumbQueue.length = 0;
        const tab = state.tab;
        const byId = new Map(LISTS[tab]().map(o => [o.id, o]));
        const enqueue = el => {
            const card = el.closest('.tcard');
            const o = card && byId.get(card.dataset.id);
            if (o && !el.dataset.queued) { el.dataset.queued = '1'; thumbQueue.push({ el, o, tab }); pumpThumbs(); }
        };
        const els = $('grid').querySelectorAll('.thumb[data-thumb]');
        if (typeof IntersectionObserver === 'undefined') { els.forEach(enqueue); return; }
        thumbObserver = new IntersectionObserver(entries => {
            for (const en of entries) if (en.isIntersecting) { thumbObserver.unobserve(en.target); enqueue(en.target); }
        }, { rootMargin: '300px' });
        els.forEach(el => thumbObserver.observe(el));
    }

    function toggle(id) {
        const sel = state.selected[state.tab];
        if (sel.has(id)) sel.delete(id); else sel.add(id);
        const card = $('grid').querySelector(`.tcard[data-id="${CSS.escape(id)}"]`);
        if (card) {
            card.classList.toggle('on', sel.has(id));
            card.setAttribute('aria-checked', sel.has(id));
        }
        resetDownloads();
        updateSummary();
    }

    function updateSummary() {
        const parts = [];
        const s = state.selected;
        if (LISTS.entities().length) parts.push(`${s.entities.size} mobs`);
        if (LISTS.items().length) parts.push(`${s.items.size} items`);
        if (LISTS.blocks().length) parts.push(`${s.blocks.size} blocks`);
        const total = s.entities.size + s.items.size + s.blocks.size;
        $('selSummary').textContent = total ? `${parts.join(', ')} selected` : 'Nothing selected';
        $('convertBtn').disabled = total === 0 || state.busy;
    }

    function bindResults() {
        $('tabs').addEventListener('click', e => {
            const a = e.target.closest('a[data-tab]');
            if (a) setTab(a.dataset.tab);
        });
        $('search').addEventListener('input', e => { state.query = e.target.value; renderGrid(); });
        $('grid').addEventListener('click', e => {
            const card = e.target.closest('.tcard');
            if (!card) return;
            if (e.target.closest('[data-pv]')) { openPreview(card.dataset.id); return; }
            toggle(card.dataset.id);
        });
        $('grid').addEventListener('keydown', e => {
            const card = e.target.closest('.tcard');
            if (card && (e.key === ' ' || e.key === 'Enter') && e.target === card) { e.preventDefault(); toggle(card.dataset.id); }
        });
        const setAll = on => {
            const tab = state.tab;
            const q = state.query.trim().toLowerCase();
            for (const o of LISTS[tab]()) {
                if (q && !o.id.toLowerCase().includes(q) && !String(nameOf(o, tab)).toLowerCase().includes(q)) continue;
                if (on) state.selected[tab].add(o.id); else state.selected[tab].delete(o.id);
            }
            resetDownloads();
            renderGrid();
        };
        $('selAll').addEventListener('click', () => setAll(true));
        $('selNone').addEventListener('click', () => setAll(false));
        $('resetBtn').addEventListener('click', () => {
            state.mod = null;
            $('results').hidden = true;
            $('uploadCard').hidden = false;
            resetDrop();
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
        $('optName').addEventListener('input', resetDownloads);
        $('optNs').addEventListener('input', resetDownloads);
        $('optNs').addEventListener('change', e => { e.target.value = BedrockGenerator.cleanNs(e.target.value || (state.mod && state.mod.modId)); });
        $('convertBtn').addEventListener('click', convert);
        $('dlRp').addEventListener('click', () => state.pkg && save(state.pkg, 'rp'));
        $('dlBp').addEventListener('click', () => state.pkg && save(state.pkg, 'bp'));
    }

    // ---------------------------------------------------------------- convert
    async function convert() {
        if (!state.mod || state.busy) return;
        if (state.pkg) { saveAddon(state.pkg); return; }
        const pick = tab => LISTS[tab]().filter(o => state.selected[tab].has(o.id));
        const entities = pick('entities'), items = pick('items'), blocks = pick('blocks');
        if (!entities.length && !items.length && !blocks.length) { toast('Select something to convert first.'); return; }

        state.busy = true;
        const btn = $('convertBtn');
        btn.disabled = true;
        btn.textContent = 'Converting…';
        busyOverlay(true);
        try {
            const ns = BedrockGenerator.cleanNs($('optNs').value || state.mod.modId);
            const pkg = await BedrockGenerator.generateAddon(state.mod, {
                namespace: ns,
                packName: $('optName').value.trim() || state.mod.displayName || ns,
                entities, items, blocks
            });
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
        const body = $('reportBody');
        if (err) {
            $('reportIntro').textContent = 'The conversion stopped with an error.';
            body.innerHTML = `<p class="error">${esc(err.message || err)}</p>`;
            return;
        }
        if (!pkg) {
            $('reportIntro').textContent = 'Convert the mod to see what was written and what needs your attention.';
            body.innerHTML = '';
            return;
        }
        const r = pkg.report || { warnings: [], skipped: [], counts: {} };
        const counts = [
            [pkg.entityCount, 'mobs'], [pkg.itemCount, 'items'], [pkg.blockCount, 'blocks'],
            [(r.counts && r.counts.recipes) || 0, 'recipes'], [Object.keys(pkg.rpFiles || {}).length + Object.keys(pkg.bpFiles || {}).length, 'files written']
        ];
        $('reportIntro').textContent = `Built ${pkg.filenames.mcaddon} with namespace "${pkg.namespace}".`;
        const list = (title, items, cls) => items.length
            ? `<div class="rsec"><h3>${title} <span class="pill ${cls}">${items.length}</span></h3><ul class="rlist">${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>`
            : '';
        body.innerHTML = `
            <div class="rgrid">${counts.map(([n, l]) => `<div><b>${n}</b><span>${l}</span></div>`).join('')}</div>
            ${list('Needs attention', r.warnings, 'amber')}
            ${list('Left out', r.skipped, 'gray')}
            <div class="rsec"><h3>Install</h3>
              <ol class="steps">
                <li>Open the .mcaddon file. Minecraft imports both packs.</li>
                <li>Create or edit a world and turn on the behavior pack (the resource pack follows).</li>
                <li>Find the mobs as spawn eggs in the creative inventory, or summon them with <b>/summon ${esc(pkg.namespace)}:&lt;id&gt;</b>.</li>
              </ol>
            </div>`;
    }

    // ---------------------------------------------------------------- 3D preview
    async function openPreview(id) {
        const tab = state.tab;
        const o = LISTS[tab]().find(x => x.id === id);
        const geo = o && thumbGeometry(o, tab);
        if (!geo) return;
        $('modal').hidden = false;
        $('pvName').textContent = nameOf(o, tab);
        $('pvMeta').textContent = [o.id, o.modelSource || (tab === 'blocks' && !o.is3D ? 'Full block' : '')].filter(Boolean).join(' · ');
        if (!viewport) viewport = new Viewport3D('viewportCanvas');
        viewport.resize();
        viewport.useTexture = true;
        viewport.animate = tab === 'entities';
        viewport.rotX = 0.42;
        viewport.rotY = Math.PI - 0.62;
        $('pvTex').textContent = 'Hide texture';
        $('pvAnim').textContent = 'Pause';
        $('pvAnim').hidden = tab !== 'entities';
        let tex = o.textureUrl || null, model = geo;
        if (tab === 'blocks' && !(o.is3D && o.geometry)) {
            const atlas = await blockAtlas(o);
            if (atlas) { model = atlas.geo; tex = atlas.img; }
        }
        viewport.setModel(model, tex, tab === 'entities' ? o.animations : null);
    }

    function closePreview() {
        $('modal').hidden = true;
        if (viewport) viewport.setModel(null, null, null);
    }

    function bindPreview() {
        $('pvClose').addEventListener('click', closePreview);
        $('modal').addEventListener('click', e => { if (e.target === $('modal')) closePreview(); });
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('modal').hidden) closePreview(); });
        $('pvTex').addEventListener('click', () => {
            if (!viewport) return;
            const on = viewport.toggleTexture();
            $('pvTex').textContent = on ? 'Hide texture' : 'Show texture';
        });
        $('pvAnim').addEventListener('click', () => {
            if (!viewport) return;
            viewport.animate = !viewport.animate;
            $('pvAnim').textContent = viewport.animate ? 'Pause' : 'Play';
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        bindUpload();
        bindResults();
        bindPreview();
        offerReady();
    });
})();
