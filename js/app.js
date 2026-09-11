/**
 * Application Controller
 * Handles UI interactions, file drag & drop, tab switching, entity conversion, 3D thumbnails, and multi-entity export.
 */

let viewport = null;
let currentMod = null;
let selectedEntity = null;
let currentNamespace = 'rpc';
let selectedEntityIds = new Set();
let namespaceUserModified = false;

document.addEventListener('DOMContentLoaded', () => {
    initNamespaceInput();
    initDropzone();
    initTabs();
    initEntitiesToolbar();
    initModal();
    initCodeEditor();
});

/**
 * Toast Notification Helper
 */
function showToast(msg) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 3000);
}

/**
 * Project Namespace Handling
 */
function initNamespaceInput() {
    const nsInput = document.getElementById('projectNamespace');
    if (!nsInput) return;

    nsInput.value = currentNamespace;

    nsInput.addEventListener('input', () => {
        const raw = nsInput.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
        currentNamespace = raw || 'custom';
        namespaceUserModified = true;
        updateEntityIdentifiers();
    });
}

function updateEntityIdentifiers() {
    if (!currentMod || !currentMod.entities) return;
    currentMod.entities.forEach(ent => {
        const el = document.getElementById(`ent-id-${ent.id}`);
        if (el) el.textContent = `${currentNamespace}:${ent.id}`;
    });
    if (selectedEntity) {
        const titleEl = document.getElementById('modalTitle');
        if (titleEl) titleEl.textContent = `${selectedEntity.name} (${currentNamespace}:${selectedEntity.id}) - Bedrock Model & Behavior`;
    }
}

/**
 * File Dropzone Handling
 */
function initDropzone() {
    const dropzone = document.getElementById('dropzone');
    const fileInput = document.getElementById('fileInput');

    if (!dropzone || !fileInput) return;

    dropzone.addEventListener('click', () => fileInput.click());

    dropzone.addEventListener('dragover', e => {
        e.preventDefault();
        dropzone.classList.add('dragover');
    });

    dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('dragover');
    });

    dropzone.addEventListener('drop', async e => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const files = e.dataTransfer.files;
        if (files.length > 0) {
            handleUploadedFiles(files);
        }
    });

    fileInput.addEventListener('change', e => {
        if (e.target.files.length > 0) {
            handleUploadedFiles(e.target.files);
        }
    });
}

/**
 * Process Uploaded Files (JAR, ZIP, Class, Java, Geo JSON)
 */
async function handleUploadedFiles(fileList) {
    const file = fileList[0];
    const ext = file.name.split('.').pop().toLowerCase();

    if (ext === 'jar' || ext === 'zip') {
        showToast(`Inspecting ${file.name}...`);
        try {
            currentMod = await ModParser.parseJar(file, status => {
                const desc = document.querySelector('.dropzone-desc');
                if (desc) desc.textContent = status.message;
            });

            if (!namespaceUserModified && currentMod.modId) {
                currentNamespace = currentMod.modId.toLowerCase().replace(/[^a-z0-9_]/g, '_');
                const nsInput = document.getElementById('projectNamespace');
                if (nsInput) nsInput.value = currentNamespace;
            }

            renderModData();
            showToast(`Loaded mod: ${currentMod.displayName}`);
        } catch (err) {
            console.error(err);
            alert(`Error reading mod archive: ${err.message}`);
        }
    } else if (ext === 'class') {
        const buffer = await file.arrayBuffer();
        const cleanName = file.name.replace(/\.class$/i, '');
        const geo = ModelConverter.parseJavaClass(new Uint8Array(buffer), cleanName);
        if (geo) {
            openStandaloneEntity({
                id: cleanName.toLowerCase(),
                name: cleanName,
                modid: currentNamespace,
                geometry: geo,
                textureUrl: null,
                textureData: null
            });
            showToast(`Loaded model: ${cleanName}`);
        } else {
            alert('Could not parse model from .class file (no createBodyLayer method found)');
        }
    } else if (ext === 'java') {
        const text = await file.text();
        const cleanName = file.name.replace(/\.java$/i, '');
        const geo = ModelConverter.parseJava(text, cleanName);
        openStandaloneEntity({
            id: cleanName.toLowerCase(),
            name: cleanName,
            modid: currentNamespace,
            geometry: geo,
            textureUrl: null,
            textureData: null
        });
    } else if (ext === 'json') {
        const text = await file.text();
        try {
            const geo = ModelConverter.parseBedrockOrGecko(text);
            const cleanName = (geo.identifier || file.name).replace(/^geometry\./, '');
            openStandaloneEntity({
                id: cleanName.toLowerCase(),
                name: cleanName,
                modid: currentNamespace,
                geometry: geo,
                textureUrl: null,
                textureData: null
            });
        } catch (e) {
            alert('Invalid Bedrock or GeckoLib geometry JSON');
        }
    }
}

/**
 * Renders Mod Overview, Badges, and Asset Explorer Tabs
 */
function renderModData() {
    if (!currentMod) return;

    // Show Meta Card
    const metaCard = document.getElementById('modMetaCard');
    metaCard.style.display = 'flex';

    // Update Avatar Icon if present
    const avatar = document.getElementById('modAvatar');
    if (avatar) {
        if (currentMod.iconUrl) {
            avatar.innerHTML = `<img src="${currentMod.iconUrl}" alt="${currentMod.displayName}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px;">`;
        } else {
            avatar.textContent = (currentMod.displayName || 'MC').slice(0, 2).toUpperCase();
        }
    }

    document.getElementById('metaModName').textContent = currentMod.displayName || 'Minecraft Mod';
    document.getElementById('metaLoader').textContent = currentMod.loader || 'Forge / NeoForge';
    document.getElementById('metaVersion').textContent = `v${currentMod.version || '1.0.0'}`;
    document.getElementById('metaEntityCount').textContent = `${currentMod.entities.length} Entities`;

    // Render Entity Grid & select all by default
    selectedEntityIds.clear();
    currentMod.entities.forEach(e => selectedEntityIds.add(e.id));

    renderEntitiesTab();
    renderTexturesTab();
    renderBlocksTab();
    renderRawFilesTab();

    switchTab('entities');
}

/**
 * Multi-Select Toolbar & Batch Export Handlers
 */
function initEntitiesToolbar() {
    const cbAll = document.getElementById('cbSelectAll');
    if (cbAll) {
        cbAll.addEventListener('change', () => {
            if (!currentMod || !currentMod.entities) return;
            if (cbAll.checked) {
                currentMod.entities.forEach(e => selectedEntityIds.add(e.id));
            } else {
                selectedEntityIds.clear();
            }
            updateSelectionUI();
        });
    }

    const btnAddon = document.getElementById('btnExportSelectedAddon');
    if (btnAddon) btnAddon.addEventListener('click', () => exportSelectedAddon('mcaddon'));

    const btnRP = document.getElementById('btnExportSelectedRP');
    if (btnRP) btnRP.addEventListener('click', () => exportSelectedAddon('rp'));

    const btnBP = document.getElementById('btnExportSelectedBP');
    if (btnBP) btnBP.addEventListener('click', () => exportSelectedAddon('bp'));
}

function updateSelectionUI() {
    const total = currentMod && currentMod.entities ? currentMod.entities.length : 0;
    const count = selectedEntityIds.size;

    const badge = document.getElementById('selectedCountBadge');
    if (badge) badge.textContent = `${count} / ${total} Selected`;

    const cbAll = document.getElementById('cbSelectAll');
    if (cbAll) {
        cbAll.checked = count === total && total > 0;
        cbAll.indeterminate = count > 0 && count < total;
    }

    // Update individual cards
    if (currentMod && currentMod.entities) {
        currentMod.entities.forEach(e => {
            const card = document.getElementById(`card-${e.id}`);
            const cb = card ? card.querySelector('.entity-checkbox') : null;
            const isSelected = selectedEntityIds.has(e.id);
            if (card) card.classList.toggle('selected', isSelected);
            if (cb) cb.checked = isSelected;
        });
    }
}

/**
 * Render Entities Tab with 3D Isometric Thumbnails & Selection Checkboxes
 */
function renderEntitiesTab() {
    const grid = document.getElementById('entityGrid');
    const toolbar = document.getElementById('entitiesToolbar');
    grid.innerHTML = '';

    if (!currentMod.entities || currentMod.entities.length === 0) {
        if (toolbar) toolbar.style.display = 'none';
        grid.innerHTML = '<div class="empty-state"><p>No entity textures or models detected in this archive.</p></div>';
        return;
    }

    if (toolbar) toolbar.style.display = 'flex';
    updateSelectionUI();

    currentMod.entities.forEach(ent => {
        const isSelected = selectedEntityIds.has(ent.id);
        const card = document.createElement('div');
        card.className = `entity-card ${isSelected ? 'selected' : ''}`;
        card.id = `card-${ent.id}`;

        // Initial 3D thumbnail render
        let initialThumb = ent.thumbnailUrl;
        if (!initialThumb && ent.geometry) {
            initialThumb = Viewport3D.renderThumbnail(ent.geometry, ent.textureImg, 80, 80);
            ent.thumbnailUrl = initialThumb;
        }

        // Asynchronously load texture for high-fidelity textured 3D thumbnail
        if (!ent.textureImg && ent.textureUrl) {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                ent.textureImg = img;
                const newThumb = Viewport3D.renderThumbnail(ent.geometry, img, 80, 80);
                if (newThumb) {
                    ent.thumbnailUrl = newThumb;
                    const thumbImg = document.getElementById(`thumb-${ent.id}`);
                    if (thumbImg) thumbImg.src = newThumb;
                }
            };
            img.src = ent.textureUrl;
        }

        const archetype = ent.archetype || (typeof BedrockGenerator !== 'undefined' ? BedrockGenerator.detectMobArchetype(ent.id, ent.name) : 'passive');
        ent.archetype = archetype;

        card.innerHTML = `
            <div class="entity-card-select">
                <input type="checkbox" class="entity-checkbox" data-id="${ent.id}" ${isSelected ? 'checked' : ''}>
            </div>
            <div class="entity-card-top">
                <img class="entity-thumb" id="thumb-${ent.id}" src="${initialThumb || ent.textureUrl || 'data:image/svg+xml;utf8,<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"50\" height=\"50\" fill=\"%23cbd5e1\"><rect width=\"50\" height=\"50\"/></svg>'}" alt="${ent.name}">
                <div class="entity-info">
                    <div class="entity-title">${ent.name}</div>
                    <div class="entity-id" id="ent-id-${ent.id}">${currentNamespace}:${ent.id}</div>
                    <div style="display: flex; gap: 4px; align-items: center; flex-wrap: wrap; margin-top: 4px;">
                        <span class="badge badge-version">${ent.modelSource}</span>
                        <span class="badge badge-${archetype}" style="text-transform: capitalize;">${archetype}</span>
                        ${ent.rank ? `<span class="badge badge-loader" style="background: linear-gradient(135deg, #7b2cbf, #b5179e); color: white;">${ent.rank}</span>` : ''}
                        ${ent.hasAnimation ? '<span class="badge badge-animated">Animated</span>' : ''}
                    </div>
                </div>
            </div>
            <div class="entity-card-footer">
                <button class="btn btn-secondary btn-sm btn-inspect" style="flex: 1;">Inspect 3D</button>
                <button class="btn btn-primary btn-sm btn-quick-convert" style="flex: 1;">Export .mcaddon</button>
            </div>
        `;

        const cb = card.querySelector('.entity-checkbox');
        cb.addEventListener('click', e => e.stopPropagation());
        cb.addEventListener('change', () => {
            if (cb.checked) selectedEntityIds.add(ent.id);
            else selectedEntityIds.delete(ent.id);
            updateSelectionUI();
        });

        // Click card to toggle checkbox (unless clicking inspect or convert)
        card.addEventListener('click', e => {
            if (e.target.closest('.btn') || e.target.closest('.entity-checkbox')) return;
            cb.checked = !cb.checked;
            if (cb.checked) selectedEntityIds.add(ent.id);
            else selectedEntityIds.delete(ent.id);
            updateSelectionUI();
        });

        card.querySelector('.btn-inspect').addEventListener('click', e => {
            e.stopPropagation();
            openEntityModal(ent);
        });

        card.querySelector('.btn-quick-convert').addEventListener('click', async e => {
            e.stopPropagation();
            openEntityModal(ent);
            exportCurrentAddon('mcaddon');
        });

        grid.appendChild(card);
    });
}

/**
 * Batch Export Selected Entities to .mcaddon or .mcpack
 */
async function exportSelectedAddon(type = 'mcaddon') {
    if (!currentMod || !currentMod.entities) return;

    const selectedList = currentMod.entities.filter(e => selectedEntityIds.has(e.id));
    if (selectedList.length === 0) {
        alert('Please select at least one entity using the checkboxes!');
        return;
    }

    showToast(`Packaging ${selectedList.length} entities into unified Bedrock addon...`);

    const options = {
        namespace: currentNamespace,
        packName: `${currentMod.displayName || currentNamespace} Addon`,
        walkSpeed: 0.25,
        health: 20
    };

    try {
        const pkg = await BedrockGenerator.generateMultiAddonPackage(selectedList, options);

        let blobToDownload, filename;
        if (type === 'mcaddon') {
            blobToDownload = pkg.mcaddonBlob;
            filename = pkg.filenames.mcaddon;
        } else if (type === 'rp') {
            blobToDownload = pkg.rpBlob;
            filename = pkg.filenames.rp;
        } else {
            blobToDownload = pkg.bpBlob;
            filename = pkg.filenames.bp;
        }

        downloadBlob(blobToDownload, filename);
        showToast(`Downloaded ${filename} (${selectedList.length} entities included)!`);
    } catch (err) {
        console.error(err);
        alert(`Export error: ${err.message}`);
    }
}

/**
 * Render Textures Tab
 */
function renderTexturesTab() {
    const container = document.getElementById('texturesContainer');
    container.innerHTML = '';

    const allTextures = [
        ...(currentMod.standaloneTextures || []),
        ...currentMod.entityTextures.map(t => ({ ...t, cat: 'Entity' })),
        ...currentMod.blockTextures.map(t => ({ ...t, cat: 'Block' })),
        ...currentMod.itemTextures.map(t => ({ ...t, cat: 'Item' }))
    ];

    if (allTextures.length === 0) {
        container.innerHTML = '<div class="empty-state"><p>No PNG textures found in mod assets.</p></div>';
        return;
    }

    const grid = document.createElement('div');
    grid.className = 'texture-grid';

    allTextures.forEach(t => {
        const div = document.createElement('div');
        div.className = 'texture-item';
        div.innerHTML = `
            <img src="${t.url}" alt="${t.name}">
            <span title="${t.name}">${t.name}</span>
            <span class="badge badge-version" style="font-size: 9px;">${t.cat || 'Texture'}</span>
        `;
        grid.appendChild(div);
    });

    container.appendChild(grid);
}

/**
 * Render Blocks & Items Tab
 */
function renderBlocksTab() {
    const container = document.getElementById('blocksContainer');
    container.innerHTML = '';

    const blocksAndItems = currentMod.blocksAndItems || [];
    const count = blocksAndItems.length + currentMod.blockModels.length + currentMod.itemModels.length;
    if (count === 0) {
        container.innerHTML = '<div class="empty-state"><p>No blocks, items, or recipes found in mod assets.</p></div>';
        return;
    }

    const list = document.createElement('div');
    list.style.display = 'grid';
    list.style.gridTemplateColumns = 'repeat(auto-fill, minmax(240px, 1fr))';
    list.style.gap = '12px';

    blocksAndItems.forEach(b => {
        const div = document.createElement('div');
        div.className = 'texture-item';
        div.style.flexDirection = 'column';
        div.style.alignItems = 'flex-start';
        div.style.padding = '12px';
        div.style.background = 'var(--bg-card)';
        div.style.border = '1px solid var(--border-color)';
        div.style.borderRadius = 'var(--radius-md)';
        div.innerHTML = `
            <div style="display: flex; justify-content: space-between; width: 100%; align-items: center; margin-bottom: 6px;">
                <span style="font-weight: 600; font-size: 14px; color: var(--text-main);">${b.name}</span>
                <span class="badge badge-loader" style="font-size: 9px;">${b.type}</span>
            </div>
            ${b.recipe ? `<div style="font-size: 11px; color: var(--text-muted); margin-bottom: 4px;"><strong>Recipe:</strong> ${b.recipe}</div>` : ''}
            ${b.lootTable ? `<div style="font-size: 11px; color: var(--text-muted);"><strong>Loot:</strong> ${b.lootTable.split('/').pop()}</div>` : ''}
        `;
        list.appendChild(div);
    });

    currentMod.blockModels.forEach(m => {
        const cleanId = m.name.replace(/\.json$/i, '').toLowerCase();
        if (blocksAndItems.some(b => b.id === cleanId)) return;
        const div = document.createElement('div');
        div.className = 'texture-item';
        div.innerHTML = `<span style="font-weight: 500;">${m.name}</span><span class="badge badge-loader" style="font-size: 9px;">Block Model</span>`;
        list.appendChild(div);
    });

    currentMod.itemModels.forEach(m => {
        const cleanId = m.name.replace(/\.json$/i, '').toLowerCase();
        if (blocksAndItems.some(b => b.id === cleanId)) return;
        const div = document.createElement('div');
        div.className = 'texture-item';
        div.innerHTML = `<span style="font-weight: 500;">${m.name}</span><span class="badge badge-version" style="font-size: 9px;">Item Model</span>`;
        list.appendChild(div);
    });

    container.appendChild(list);
}

/**
 * Render Raw Files Tab
 */
function renderRawFilesTab() {
    const container = document.getElementById('rawFilesContainer');
    container.innerHTML = '';

    const count = currentMod.rawFiles.length;
    if (count === 0) {
        container.innerHTML = '<div class="empty-state"><p>No file tree available.</p></div>';
        return;
    }

    const box = document.createElement('div');
    box.style.background = 'var(--bg-main)';
    box.style.border = '1px solid var(--border-color)';
    box.style.borderRadius = 'var(--radius-md)';
    box.style.padding = '16px';
    box.style.fontFamily = 'var(--font-mono)';
    box.style.fontSize = '12px';
    box.style.maxHeight = '500px';
    box.style.overflowY = 'auto';

    box.innerHTML = currentMod.rawFiles.slice(0, 500).map(f => `<div>${f.path} <span style="color: var(--text-muted);">(${Math.round(f.size / 1024)} KB)</span></div>`).join('');
    container.appendChild(box);
}

/**
 * Tabs Navigation
 */
function initTabs() {
    const tabBtns = document.querySelectorAll('.tab-btn');
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const target = btn.getAttribute('data-tab');
            switchTab(target);
        });
    });
}

function switchTab(tabId) {
    document.querySelectorAll('.tab-btn').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-tab') === tabId);
    });
    document.querySelectorAll('.tab-pane').forEach(p => {
        p.classList.toggle('active', p.id === `tab-${tabId}`);
    });
}

/**
 * 3D Viewport & Conversion Modal
 */
function initModal() {
    const overlay = document.getElementById('modalOverlay');
    const closeBtn = document.getElementById('btnModalClose');

    closeBtn.addEventListener('click', () => {
        overlay.classList.remove('active');
    });

    overlay.addEventListener('click', e => {
        if (e.target === overlay) overlay.classList.remove('active');
    });

    viewport = new Viewport3D('viewportCanvas');

    // Controls
    document.getElementById('btnResetCam').addEventListener('click', () => {
        if (viewport) {
            viewport.rotX = 0.35;
            viewport.rotY = -0.65;
            viewport.panX = 0;
            viewport.panY = 0;
            viewport.zoom = 14;
        }
    });

    const btnToggleTex = document.getElementById('btnToggleTexture');
    if (btnToggleTex) {
        btnToggleTex.addEventListener('click', function() {
            if (viewport) {
                const on = viewport.toggleTexture();
                this.textContent = on ? 'Textures: ON' : 'Textures: OFF';
            }
        });
    }

    document.getElementById('btnToggleWire').addEventListener('click', function() {
        if (viewport) {
            viewport.wireframeOnly = !viewport.wireframeOnly;
            this.textContent = viewport.wireframeOnly ? 'Solid Mode' : 'Wireframe';
        }
    });

    document.getElementById('btnToggleAnim').addEventListener('click', function() {
        if (viewport) {
            viewport.animate = !viewport.animate;
            this.textContent = viewport.animate ? 'Pause Anim' : 'Play Walk';
        }
    });

    // Behavior archetype dropdown handler
    const selArch = document.getElementById('selectArchetype');
    if (selArch) {
        selArch.addEventListener('change', () => {
            const arch = selArch.value;
            const groupAttack = document.getElementById('groupAttackDmg');
            if (groupAttack) groupAttack.style.display = (arch === 'hostile' || arch === 'neutral') ? 'block' : 'none';
            if (selectedEntity) selectedEntity.archetype = arch;
        });
    }

    // Export Buttons inside Modal
    document.getElementById('btnExportAddon').addEventListener('click', () => exportCurrentAddon('mcaddon'));
    document.getElementById('btnExportRP').addEventListener('click', () => exportCurrentAddon('rp'));
    document.getElementById('btnExportBP').addEventListener('click', () => exportCurrentAddon('bp'));
    document.getElementById('btnDownloadGeo').addEventListener('click', () => exportCurrentGeo());
}

function openEntityModal(ent) {
    selectedEntity = ent;
    const arch = ent.archetype || (typeof BedrockGenerator !== 'undefined' ? BedrockGenerator.detectMobArchetype(ent.id, ent.name) : 'passive');
    ent.archetype = arch;

    document.getElementById('modalTitle').textContent = `${ent.name} (${currentNamespace}:${ent.id}) - Bedrock Model & Behavior`;

    const selArch = document.getElementById('selectArchetype');
    if (selArch) selArch.value = arch;

    const groupAttack = document.getElementById('groupAttackDmg');
    if (groupAttack) groupAttack.style.display = (arch === 'hostile' || arch === 'neutral') ? 'block' : 'none';

    const attackDmgInput = document.getElementById('inputAttackDmg');
    if (attackDmgInput) attackDmgInput.value = (ent.attackDamage !== undefined) ? ent.attackDamage : (arch === 'hostile' ? 5 : (arch === 'neutral' ? 4 : 3));

    document.getElementById('inputSpeed').value = (ent.walkSpeed !== undefined) ? ent.walkSpeed : (arch === 'hostile' ? '0.28' : '0.25');
    document.getElementById('inputHealth').value = (ent.health !== undefined) ? ent.health : (arch === 'hostile' ? '30' : (arch === 'neutral' ? '25' : '20'));
    document.getElementById('inputCollisionW').value = (ent.geometry && ent.geometry.collision_width) ? ent.geometry.collision_width : '0.7';
    document.getElementById('inputCollisionH').value = (ent.geometry && ent.geometry.collision_height) ? ent.geometry.collision_height : '0.9';

    // Show analyzed AI behaviors if available
    const behaviorSec = document.getElementById('aiBehaviorSection');
    const behaviorList = document.getElementById('aiBehaviorList');
    const badgeCount = document.getElementById('badgeBehaviorCount');
    if (behaviorSec && behaviorList) {
        if (ent.forgeGoals && ent.forgeGoals.length > 0) {
            behaviorSec.style.display = 'block';
            if (badgeCount) badgeCount.textContent = `${ent.forgeGoals.length} Goals`;
            behaviorList.innerHTML = ent.forgeGoals.map(g => {
                const comp = g.bedrockComponent ? g.bedrockComponent.replace('minecraft:behavior.', '') : 'custom';
                return `<div style="padding: 3px 0; border-bottom: 1px dotted var(--border-color); display: flex; justify-content: space-between; align-items: center;">
                    <span style="font-weight: 600; color: var(--primary);">${g.goalClass}</span>
                    <span style="color: var(--text-secondary);">P:${g.priority} &rarr; ${comp}</span>
                </div>`;
            }).join('');
        } else {
            behaviorSec.style.display = 'none';
            behaviorList.innerHTML = '';
        }
    }

    const overlay = document.getElementById('modalOverlay');
    overlay.classList.add('active');

    setTimeout(() => {
        if (viewport) {
            viewport.resize();
            viewport.setModel(ent.geometry, ent.textureImg || ent.textureUrl, ent.animations);
        }
    }, 50);
}

function openStandaloneEntity(ent) {
    selectedEntity = ent;
    openEntityModal(ent);
}

/**
 * Export Selected Entities as Multi-Entity Add-on Package
 */
async function exportSelectedAddon(type = 'mcaddon') {
    if (!currentMod || !currentMod.entities || currentMod.entities.length === 0) return;

    const entitiesToExport = currentMod.entities.filter(e => selectedEntityIds.has(e.id));
    if (entitiesToExport.length === 0) {
        showToast('Please select at least one entity to export');
        return;
    }

    showToast(`Packaging ${entitiesToExport.length} entities into Bedrock Add-on...`);

    const options = {
        namespace: currentNamespace,
        packName: currentMod.displayName || 'Converted Addon',
        description: currentMod.description || `Converted ${entitiesToExport.length} entities from Java mod`
    };

    try {
        const pkg = await BedrockGenerator.generateMultiAddonPackage(entitiesToExport, options);

        let blobToDownload, filename;
        if (type === 'mcaddon') {
            blobToDownload = pkg.mcaddonBlob;
            filename = pkg.filenames.mcaddon;
        } else if (type === 'rp') {
            blobToDownload = pkg.rpBlob;
            filename = pkg.filenames.rp;
        } else {
            blobToDownload = pkg.bpBlob;
            filename = pkg.filenames.bp;
        }

        downloadBlob(blobToDownload, filename);
        showToast(`Downloaded ${filename} (${entitiesToExport.length} entities)! Ready for Bedrock.`);
    } catch (err) {
        console.error(err);
        alert(`Batch export error: ${err.message}`);
    }
}

/**
 * Export Bedrock Addon / Resource Pack / Behavior Pack (Single Entity)
 */
async function exportCurrentAddon(type = 'mcaddon') {
    if (!selectedEntity) return;

    showToast('Packaging Bedrock Add-on in memory...');
    const arch = document.getElementById('selectArchetype') ? document.getElementById('selectArchetype').value : (selectedEntity.archetype || 'passive');
    selectedEntity.archetype = arch;
    const attackDmg = document.getElementById('inputAttackDmg') ? (parseInt(document.getElementById('inputAttackDmg').value) || 5) : 5;

    const options = {
        namespace: currentNamespace,
        archetype: arch,
        attackDamage: attackDmg,
        walkSpeed: parseFloat(document.getElementById('inputSpeed').value) || 0.25,
        health: parseInt(document.getElementById('inputHealth').value) || 20,
        collisionWidth: parseFloat(document.getElementById('inputCollisionW').value) || 0.7,
        collisionHeight: parseFloat(document.getElementById('inputCollisionH').value) || 0.9
    };

    try {
        const pkg = await BedrockGenerator.generateAddonPackage(selectedEntity, options);

        let blobToDownload, filename;
        if (type === 'mcaddon') {
            blobToDownload = pkg.mcaddonBlob;
            filename = pkg.filenames.mcaddon;
        } else if (type === 'rp') {
            blobToDownload = pkg.rpBlob;
            filename = pkg.filenames.rp;
        } else {
            blobToDownload = pkg.bpBlob;
            filename = pkg.filenames.bp;
        }

        downloadBlob(blobToDownload, filename);
        showToast(`Downloaded ${filename}! Ready for Bedrock.`);
    } catch (err) {
        console.error(err);
        alert(`Export error: ${err.message}`);
    }
}

/**
 * Download Standalone .geo.json
 */
function exportCurrentGeo() {
    if (!selectedEntity) return;
    const jsonStr = ModelConverter.exportBedrock(selectedEntity.geometry);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    downloadBlob(blob, `${selectedEntity.id}.geo.json`);
    showToast(`Downloaded ${selectedEntity.id}.geo.json`);
}

function downloadBlob(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(a.href);
    }, 200);
}

/**
 * Standalone Manual Code Converter Tab
 */
/**
 * Standalone Manual Code Converter Tab (Entity Model & Entity Behavior AI)
 */
function initCodeEditor() {
    const inputArea = document.getElementById('codeEditorInput');
    const outputArea = document.getElementById('codeEditorOutput');
    const btnConvert = document.getElementById('btnRunCodeConvert');
    const modeSelect = document.getElementById('codeConvertMode');
    const lblInput = document.getElementById('lblCodeInput');
    const lblOutput = document.getElementById('lblCodeOutput');
    const btnForgeEx = document.getElementById('btnLoadForgeExample');
    const btnFabricEx = document.getElementById('btnLoadFabricExample');
    const btnCopy = document.getElementById('btnCopyCode');
    const btnDownload = document.getElementById('btnDownloadCodeOutput');

    if (!btnConvert || !inputArea || !outputArea) return;

    // Mode switch handler
    if (modeSelect) {
        modeSelect.addEventListener('change', () => {
            const isBehavior = modeSelect.value === 'behavior';
            if (lblInput) {
                lblInput.textContent = isBehavior
                    ? 'Java Entity AI Behavior Code (Forge or Fabric):'
                    : 'Java EntityModel or Bedrock JSON Input:';
            }
            if (lblOutput) {
                lblOutput.textContent = isBehavior
                    ? 'Converted Bedrock Behavior Pack JSON:'
                    : 'Converted Output:';
            }
            inputArea.placeholder = isBehavior
                ? '// Paste Java registerGoals() or entity class code here...\nthis.goalSelector.addGoal(0, new FloatGoal(this));\nthis.goalSelector.addGoal(2, new MeleeAttackGoal(this, 1.2, false));'
                : '// Paste Java 1.17+ EntityModel class code or Bedrock geometry JSON here...';
        });
    }

    // Convert button handler
    btnConvert.addEventListener('click', () => {
        const src = inputArea.value.trim();
        if (!src) {
            showToast('Please paste code first');
            return;
        }

        const mode = modeSelect ? modeSelect.value : 'behavior';

        try {
            if (mode === 'behavior') {
                if (typeof BehaviorAnalyzer === 'undefined') {
                    throw new Error('BehaviorAnalyzer library not loaded');
                }
                const goals = BehaviorAnalyzer.parseJavaSource(src);
                if (goals.length === 0) {
                    outputArea.value = '// No entity AI goals detected.\n// Expected formats:\n//   this.goalSelector.addGoal(0, new FloatGoal(this));\n//   this.goalSelector.add(1, new AttackGoal(this, 1.2, true));';
                    showToast('No goals detected in input code');
                    return;
                }

                const bpJson = BehaviorAnalyzer.generateBehaviorPackJson('custom:converted_entity', goals);
                outputArea.value = bpJson;
                showToast(`Converted ${goals.length} AI behavior goals to Bedrock!`);
            } else {
                // Model conversion mode
                if (src.startsWith('{')) {
                    const geo = ModelConverter.parseBedrockOrGecko(src);
                    outputArea.value = ModelConverter.exportJava(geo);
                    showToast('Converted Bedrock Geometry to Java Class!');
                } else {
                    const geo = ModelConverter.parseJava(src, 'converted_model');
                    outputArea.value = ModelConverter.exportBedrock(geo);
                    showToast('Converted Java Model to Bedrock Geometry JSON!');
                }
            }
        } catch (err) {
            console.error(err);
            outputArea.value = `Conversion Error:\n${err.message}`;
        }
    });

    // Load Forge Example
    if (btnForgeEx) {
        btnForgeEx.addEventListener('click', () => {
            if (modeSelect) modeSelect.value = 'behavior';
            if (modeSelect) modeSelect.dispatchEvent(new Event('change'));
            inputArea.value = `@Override
protected void registerGoals() {
    super.registerGoals();
    this.goalSelector.addGoal(0, new FloatGoal(this));
    this.goalSelector.addGoal(1, new HurtByTargetGoal(this));
    this.goalSelector.addGoal(2, new MeleeAttackGoal(this, 1.2, false));
    this.goalSelector.addGoal(3, new AvoidEntityGoal<>(this, Player.class, 8.0F, 1.2, 1.4));
    this.goalSelector.addGoal(4, new TemptGoal(this, 1.25, Ingredient.of(Items.WHEAT), false));
    this.goalSelector.addGoal(5, new RandomStrollGoal(this, 1.0));
    this.goalSelector.addGoal(6, new LookAtPlayerGoal(this, Player.class, 8.0F));
    this.goalSelector.addGoal(6, new RandomLookAroundGoal(this));
    this.targetSelector.addGoal(1, new NearestAttackableTargetGoal<>(this, Player.class, true));
}`;
            btnConvert.click();
        });
    }

    // Load Fabric Example
    if (btnFabricEx) {
        btnFabricEx.addEventListener('click', () => {
            if (modeSelect) modeSelect.value = 'behavior';
            if (modeSelect) modeSelect.dispatchEvent(new Event('change'));
            inputArea.value = `@Override
protected void initGoals() {
    this.goalSelector.add(0, new SwimGoal(this));
    this.goalSelector.add(1, new EscapeDangerGoal(this, 1.35));
    this.goalSelector.add(2, new AttackGoal(this, 1.2, true));
    this.goalSelector.add(3, new TemptGoal(this, 1.0, Ingredient.of(Items.CARROT), false));
    this.goalSelector.add(4, new AnimalMateGoal(this, 1.0));
    this.goalSelector.add(5, new WanderAroundGoal(this, 0.8));
    this.goalSelector.add(6, new LookAtEntityGoal(this, PlayerEntity.class, 8.0F));
    this.goalSelector.add(7, new LookAroundGoal(this));
    this.targetSelector.add(1, new NearestAttackableTargetGoal<>(this, PlayerEntity.class, true));
}`;
            btnConvert.click();
        });
    }

    // Copy output
    if (btnCopy) {
        btnCopy.addEventListener('click', () => {
            if (!outputArea.value) return;
            navigator.clipboard.writeText(outputArea.value);
            showToast('Copied to clipboard!');
        });
    }

    // Download output
    if (btnDownload) {
        btnDownload.addEventListener('click', () => {
            if (!outputArea.value) return;
            const isJson = outputArea.value.trim().startsWith('{');
            const filename = isJson ? 'converted_behavior.json' : 'ConvertedModel.java';
            const blob = new Blob([outputArea.value], { type: isJson ? 'application/json' : 'text/plain' });
            downloadBlob(blob, filename);
        });
    }
}
