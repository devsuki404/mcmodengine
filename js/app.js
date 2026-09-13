/**
 * Application Controller
 * Handles UI interactions, file drag & drop, tab switching, entity conversion, 3D thumbnails, and multi-entity export.
 */

let viewport = null;
let currentMod = null;
let selectedEntity = null;
let currentNamespace = 'rpc';
let selectedEntityIds = new Set();
let selectedItemIds = new Set();
let selectedBlockIds = new Set();
let namespaceUserModified = false;

document.addEventListener('DOMContentLoaded', () => {
    initNamespaceInput();
    initDropzone();
    initTabs();
    initEntitiesToolbar();
    initItemsToolbar();
    initBlocksToolbar();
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
        if (titleEl) {
            const isBlock = selectedEntity.isBlock || selectedEntity.type === 'block';
            const isItem = selectedEntity.isItem || selectedEntity.type === 'item';
            const suffix = isBlock ? 'Bedrock 3D Block' : isItem ? 'Bedrock 3D Item' : 'Bedrock Model & Behavior';
            titleEl.textContent = `${selectedEntity.displayName || selectedEntity.name || selectedEntity.id} (${currentNamespace}:${selectedEntity.id}) - ${suffix}`;
        }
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
            const parseFn = (typeof ModParser !== 'undefined' && ModParser.parseJarWorker) ? ModParser.parseJarWorker.bind(ModParser) : ModParser.parseJar.bind(ModParser);
            currentMod = await parseFn(file, status => {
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

    const itemBadge = document.getElementById('metaItemCount');
    if (itemBadge) {
        if (currentMod.items && currentMod.items.length > 0) {
            itemBadge.textContent = `${currentMod.items.length} Items`;
            itemBadge.style.display = 'inline-block';
        } else {
            itemBadge.style.display = 'none';
        }
    }

    const blockBadge = document.getElementById('metaBlockCount');
    if (blockBadge) {
        if (currentMod.blocks && currentMod.blocks.length > 0) {
            blockBadge.textContent = `${currentMod.blocks.length} Blocks`;
            blockBadge.style.display = 'inline-block';
        } else {
            blockBadge.style.display = 'none';
        }
    }

    const recipeBadge = document.getElementById('metaRecipeCount');
    if (recipeBadge) {
        if (currentMod.recipes && currentMod.recipes.length > 0) {
            recipeBadge.textContent = `${currentMod.recipes.length} Recipes`;
            recipeBadge.style.display = 'inline-block';
        } else {
            recipeBadge.style.display = 'none';
        }
    }

    const lootBadge = document.getElementById('metaLootCount');
    if (lootBadge) {
        if (currentMod.entityLootTables && currentMod.entityLootTables.length > 0) {
            lootBadge.textContent = `${currentMod.entityLootTables.length} Loot Tables`;
            lootBadge.style.display = 'inline-block';
        } else {
            lootBadge.style.display = 'none';
        }
    }

    const descEl = document.getElementById('metaModDescription');
    if (descEl) {
        if (currentMod.description) {
            descEl.textContent = currentMod.description;
            descEl.style.display = 'block';
        } else {
            descEl.style.display = 'none';
        }
    }

    // Render Entity Grid & select all by default
    selectedEntityIds.clear();
    currentMod.entities.forEach(e => selectedEntityIds.add(e.id));

    // Select all items by default
    selectedItemIds.clear();
    if (currentMod.items) {
        currentMod.items.forEach(i => selectedItemIds.add(i.id));
    }

    // Select all blocks by default
    selectedBlockIds.clear();
    if (currentMod.blocks) {
        currentMod.blocks.forEach(b => selectedBlockIds.add(b.id));
    }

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

    // Setup lazy thumbnail IntersectionObserver for high-performance rendering
    if (!window._entityThumbObserver && typeof IntersectionObserver !== 'undefined') {
        window._entityThumbObserver = new IntersectionObserver((entries, observer) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    const img = entry.target;
                    observer.unobserve(img);
                    const entId = img.getAttribute('data-lazy-ent');
                    if (!entId || !currentMod || !currentMod.entities) return;
                    const ent = currentMod.entities.find(e => e.id === entId);
                    if (!ent || !ent.geometry) return;

                    if (!ent.thumbnailUrl) {
                        try {
                            ent.thumbnailUrl = Viewport3D.renderThumbnail(ent.geometry, ent.textureImg, 80, 80);
                            if (ent.thumbnailUrl) img.src = ent.thumbnailUrl;
                        } catch (e) {}
                    }
                    if (!ent.textureImg && ent.textureUrl) {
                        const tex = new Image();
                        tex.crossOrigin = 'anonymous';
                        tex.onload = () => {
                            ent.textureImg = tex;
                            try {
                                const newThumb = Viewport3D.renderThumbnail(ent.geometry, tex, 80, 80);
                                if (newThumb) {
                                    ent.thumbnailUrl = newThumb;
                                    img.src = newThumb;
                                }
                            } catch (e) {}
                        };
                        tex.src = ent.textureUrl;
                    }
                }
            });
        }, { rootMargin: '200px 0px' });
    }

    currentMod.entities.forEach((ent, idx) => {
        const isSelected = selectedEntityIds.has(ent.id);
        const card = document.createElement('div');
        card.className = `entity-card ${isSelected ? 'selected' : ''}`;
        card.id = `card-${ent.id}`;

        // Render initial 3D thumbnail immediately for first 12 cards, lazy-render the rest
        const isPriority = idx < 12;
        let initialThumb = ent.thumbnailUrl;
        if (!initialThumb && ent.geometry && isPriority) {
            try {
                initialThumb = Viewport3D.renderThumbnail(ent.geometry, ent.textureImg, 80, 80);
                ent.thumbnailUrl = initialThumb;
            } catch (e) {
                console.warn('Failed to render initial entity thumbnail:', e);
            }
        }

        // Asynchronously load texture for high-fidelity textured 3D thumbnail on priority cards
        if (isPriority && !ent.textureImg && ent.textureUrl) {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                ent.textureImg = img;
                try {
                    const newThumb = Viewport3D.renderThumbnail(ent.geometry, img, 80, 80);
                    if (newThumb) {
                        ent.thumbnailUrl = newThumb;
                        const thumbImg = document.getElementById(`thumb-${ent.id}`);
                        if (thumbImg) thumbImg.src = newThumb;
                    }
                } catch (e) {}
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
                <img class="entity-thumb" id="thumb-${ent.id}" data-lazy-ent="${ent.id}" src="${initialThumb || ent.textureUrl || 'data:image/svg+xml;utf8,<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"50\" height=\"50\" fill=\"%23cbd5e1\"><rect width=\"50\" height=\"50\"/></svg>'}" alt="${ent.name}">
                <div class="entity-info">
                    <div class="entity-title">${ent.name}</div>
                    <div class="entity-id" id="ent-id-${ent.id}">${currentNamespace}:${ent.id}</div>
                    <div style="display: flex; gap: 4px; align-items: center; flex-wrap: wrap; margin-top: 4px;">
                        <span class="badge badge-version">${ent.modelSource}</span>
                        <span class="badge badge-${archetype}" style="text-transform: capitalize;">${archetype}</span>
                        ${(ent.biomes && ent.biomes.length > 0) ? `<span class="badge" style="font-size: 9px; background: rgba(16, 185, 129, 0.15); color: #10b981;">🌍 ${ent.biomes[0]}</span>` : ''}
                        ${(ent.lootDrops && ent.lootDrops.length > 0) ? `<span class="badge" style="font-size: 9px; background: rgba(245, 158, 11, 0.15); color: #f59e0b;">🎁 ${ent.lootDrops.length} drops</span>` : ''}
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
        if (!isPriority && !initialThumb && window._entityThumbObserver) {
            const thumbImg = card.querySelector('.entity-thumb');
            if (thumbImg) window._entityThumbObserver.observe(thumbImg);
        }
    });
}

/**
 * Batch Export Selected Entities, Items, and Blocks to .mcaddon or .mcpack
 */
async function exportSelectedAddon(type = 'mcaddon') {
    if (!currentMod) return;

    const selectedEntities = (currentMod.entities || []).filter(e => selectedEntityIds.has(e.id));
    const selectedItems = (currentMod.items || []).filter(i => selectedItemIds.has(i.id));
    const selectedBlocks = (currentMod.blocks || []).filter(b => selectedBlockIds.has(b.id));

    if (selectedEntities.length === 0 && selectedItems.length === 0 && selectedBlocks.length === 0) {
        alert('Please select at least one entity, item, or block using the checkboxes!');
        return;
    }

    const countParts = [];
    if (selectedEntities.length > 0) countParts.push(`${selectedEntities.length} entities`);
    if (selectedItems.length > 0) countParts.push(`${selectedItems.length} items`);
    if (selectedBlocks.length > 0) countParts.push(`${selectedBlocks.length} blocks`);
    const countDesc = countParts.join(', ');

    showToast(`Packaging ${countDesc} into unified Bedrock addon...`);

    const options = {
        namespace: currentNamespace,
        packName: `${currentMod.displayName || currentNamespace} Addon`,
        packIcon: currentMod ? currentMod.customIcon : null,
        description: currentMod ? currentMod.description : '',
        authors: currentMod ? currentMod.authors : '',
        mod: currentMod,
        items: selectedItems,
        blocks: selectedBlocks,
        recipes: currentMod.recipes || [],
        entityLootTables: currentMod.entityLootTables || [],
        blockLootTables: currentMod.blockLootTables || []
    };

    try {
        const pkg = await BedrockGenerator.generateMultiAddonPackage(selectedEntities, options);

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
        showToast(`Downloaded ${filename} (${countDesc} included)! Ready for Bedrock.`);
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
 * Items Toolbar & Selection Handling
 */
function initItemsToolbar() {
    const cbAll = document.getElementById('cbSelectAllItems');
    if (cbAll) {
        cbAll.addEventListener('change', () => {
            if (!currentMod || !currentMod.items) return;
            if (cbAll.checked) {
                currentMod.items.forEach(i => selectedItemIds.add(i.id));
            } else {
                selectedItemIds.clear();
            }
            updateItemsSelectionUI();
        });
    }

    const searchInput = document.getElementById('itemSearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', () => renderFilteredItems());
    }

    const catFilter = document.getElementById('itemCategoryFilter');
    if (catFilter) {
        catFilter.addEventListener('change', () => renderFilteredItems());
    }

    const btnItemsAddon = document.getElementById('btnExportSelectedItemsAddon');
    if (btnItemsAddon) btnItemsAddon.addEventListener('click', () => exportSelectedItems('mcaddon'));

    const btnItemsRP = document.getElementById('btnExportSelectedItemsRP');
    if (btnItemsRP) btnItemsRP.addEventListener('click', () => exportSelectedItems('rp'));

    const btnItemsBP = document.getElementById('btnExportSelectedItemsBP');
    if (btnItemsBP) btnItemsBP.addEventListener('click', () => exportSelectedItems('bp'));
}

async function exportSelectedItems(type = 'mcaddon') {
    if (!currentMod || !currentMod.items) return;
    const selectedItems = currentMod.items.filter(i => selectedItemIds.has(i.id));
    if (selectedItems.length === 0) {
        alert('Please select at least one item using the checkboxes!');
        return;
    }

    showToast(`Packaging ${selectedItems.length} items into Bedrock Add-on...`);

    const options = {
        namespace: currentNamespace,
        packName: `${currentMod.displayName || currentNamespace} Items`,
        packIcon: currentMod ? currentMod.customIcon : null,
        description: currentMod ? currentMod.description : '',
        authors: currentMod ? currentMod.authors : '',
        mod: currentMod,
        items: selectedItems,
        recipes: allItemRecipes
    };

    try {
        const pkg = await BedrockGenerator.generateMultiItemPackage(selectedItems, options);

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
        showToast(`Downloaded ${filename} (${selectedItems.length} items)! Ready for Bedrock.`);
    } catch (err) {
        console.error(err);
        alert(`Item export error: ${err.message}`);
    }
}

function updateItemsSelectionUI() {
    const total = currentMod && currentMod.items ? currentMod.items.length : 0;
    const count = selectedItemIds.size;

    const badge = document.getElementById('selectedItemsCountBadge');
    if (badge) badge.textContent = `${count} / ${total} Selected`;

    const cbAll = document.getElementById('cbSelectAllItems');
    if (cbAll) {
        cbAll.checked = count === total && total > 0;
        cbAll.indeterminate = count > 0 && count < total;
    }

    // Update individual cards
    if (currentMod && currentMod.items) {
        currentMod.items.forEach(item => {
            const card = document.getElementById(`item-card-${item.id}`);
            const cb = card ? card.querySelector('.item-checkbox') : null;
            const isSelected = selectedItemIds.has(item.id);
            if (card) card.classList.toggle('selected', isSelected);
            if (cb) cb.checked = isSelected;
        });
    }
}

/**
 * Render Blocks & Items Tab
 */
function renderBlocksTab() {
    const itemsGrid = document.getElementById('itemsGrid');
    const itemsToolbar = document.getElementById('itemsToolbar');
    const itemsBadge = document.getElementById('itemsSectionBadge');

    const blocksSection = document.getElementById('blocksSection');
    const blocksToolbar = document.getElementById('blocksToolbar');
    const blocksGrid = document.getElementById('blocksGrid');
    const blocksBadge = document.getElementById('blocksSectionBadge');

    const blockSection = document.getElementById('blockModelsSection');
    const blocksContainer = document.getElementById('blocksContainer');

    // 1. Items Section
    const items = currentMod ? (currentMod.items || []) : [];
    if (itemsBadge) {
        itemsBadge.textContent = `${items.length} Items`;
        itemsBadge.style.display = items.length > 0 ? 'inline-block' : 'none';
    }

    if (itemsGrid) {
        if (items.length === 0) {
            if (itemsToolbar) itemsToolbar.style.display = 'none';
            itemsGrid.innerHTML = '<div class="empty-state"><p>No converted items loaded yet. Drop a mod archive above.</p></div>';
        } else {
            if (itemsToolbar) itemsToolbar.style.display = 'flex';
            updateItemsSelectionUI();
            renderFilteredItems();
        }
    }

    // 2. Blocks Section
    const blocks = currentMod ? (currentMod.blocks || []) : [];
    if (blocksBadge) blocksBadge.textContent = `${blocks.length} Blocks`;

    if (blocksSection) {
        if (blocks.length === 0) {
            blocksSection.style.display = 'none';
            if (blocksToolbar) blocksToolbar.style.display = 'none';
            if (blocksGrid) blocksGrid.innerHTML = '<div class="empty-state"><p>No converted blocks found in this mod.</p></div>';
        } else {
            blocksSection.style.display = 'block';
            if (blocksToolbar) blocksToolbar.style.display = 'flex';
            updateBlocksSelectionUI();
            renderFilteredBlocks();
        }
    }

    // 3. Raw Block Models & Recipes Collapsible Section
    if (blockSection && blocksContainer) {
        blocksContainer.innerHTML = '';
        const blocksAndItems = currentMod ? (currentMod.blocksAndItems || []) : [];
        const extraBlocks = blocksAndItems.concat(currentMod ? (currentMod.blockModels || []) : []);
        if (extraBlocks.length > 0) {
            blockSection.style.display = 'block';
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

            blocksContainer.appendChild(list);
        } else {
            blockSection.style.display = 'none';
        }
    }
}

/**
 * Filter and Render Item Cards
 */
function renderFilteredItems() {
    const grid = document.getElementById('itemsGrid');
    if (!grid || !currentMod || !currentMod.items) return;
    grid.innerHTML = '';

    const query = (document.getElementById('itemSearchInput')?.value || '').toLowerCase().trim();
    const cat = document.getElementById('itemCategoryFilter')?.value || 'all';

    const filtered = currentMod.items.filter(item => {
        if (query && !item.name.toLowerCase().includes(query) && !item.displayName.toLowerCase().includes(query) && !item.id.toLowerCase().includes(query)) {
            return false;
        }
        if (cat !== 'all') {
            if (cat === '3D Item' && !item.is3D) return false;
            if (cat === 'Food' && !item.isFood) return false;
            if (cat === 'Weapon' && item.category !== 'Weapon') return false;
            if (cat === 'Tool' && item.category !== 'Tool') return false;
            if (cat === 'Armor' && item.category !== 'Armor') return false;
            if (cat === 'Egg' && item.category !== 'Egg') return false;
            if (cat === 'Drink' && item.category !== 'Drink') return false;
            if (cat === 'Bucket' && item.category !== 'Bucket') return false;
            if (cat === 'Spawn Egg' && item.category !== 'Spawn Egg') return false;
            if (cat === 'Item' && item.category !== 'Item') return false;
        }
        return true;
    });

    if (filtered.length === 0) {
        grid.innerHTML = '<div class="empty-state" style="grid-column: 1 / -1;"><p>No items match the current filter.</p></div>';
        return;
    }

    filtered.forEach(item => {
        const isSelected = selectedItemIds.has(item.id);
        const card = document.createElement('div');
        card.className = `entity-card ${isSelected ? 'selected' : ''}`;
        card.id = `item-card-${item.id}`;

        // Generate isometric 3D thumbnail if 3D item with geometry
        let thumbContent = '';
        if (item.is3D && item.geometry && typeof Viewport3D !== 'undefined') {
            const thumbTex = item.textureUrl || item.textureData || null;
            let thumbUrl = null;
            try {
                thumbUrl = Viewport3D.renderThumbnail(item.geometry, thumbTex, 64, 64);
            } catch (e) {}
            if (thumbUrl) {
                thumbContent = `<img class="entity-thumb" src="${thumbUrl}" alt="${item.displayName}" style="object-fit: contain;">`;
            } else if (item.textureUrl) {
                thumbContent = `<img class="entity-thumb" src="${item.textureUrl}" alt="${item.displayName}">`;
            } else {
                thumbContent = `<div class="entity-thumb" style="display: flex; align-items: center; justify-content: center; font-size: 24px;">📦</div>`;
            }
        } else if (item.textureUrl) {
            thumbContent = `<img class="entity-thumb" src="${item.textureUrl}" alt="${item.displayName}">`;
        } else {
            thumbContent = `<div class="entity-thumb" style="display: flex; align-items: center; justify-content: center; font-size: 24px;">📦</div>`;
        }

        // Build feature badges
        const badges = [];
        const iType = item.itemType || '';

        // Specific Item Type Badges
        if (iType === 'sword') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(239, 68, 68, 0.15); color: #ef4444;">⚔️ Sword</span>');
        } else if (iType === 'bow') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(16, 185, 129, 0.15); color: #10b981;">🏹 Bow</span>');
        } else if (iType === 'crossbow') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(16, 185, 129, 0.15); color: #10b981;">🏹 Crossbow</span>');
        } else if (iType === 'shield') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(99, 102, 241, 0.15); color: #6366f1;">🛡️ Shield</span>');
        } else if (iType === 'helmet') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(168, 85, 247, 0.15); color: #a855f7;">🪖 Helmet</span>');
        } else if (iType === 'chestplate') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(168, 85, 247, 0.15); color: #a855f7;">🦺 Chestplate</span>');
        } else if (iType === 'leggings') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(168, 85, 247, 0.15); color: #a855f7;">👖 Leggings</span>');
        } else if (iType === 'boots') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(168, 85, 247, 0.15); color: #a855f7;">🥾 Boots</span>');
        } else if (iType === 'pickaxe') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(245, 158, 11, 0.15); color: #f59e0b;">⛏️ Pickaxe</span>');
        } else if (iType === 'axe') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(245, 158, 11, 0.15); color: #f59e0b;">🪓 Axe</span>');
        } else if (iType === 'shovel') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(245, 158, 11, 0.15); color: #f59e0b;">🥄 Shovel</span>');
        } else if (iType === 'hoe') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(245, 158, 11, 0.15); color: #f59e0b;">🌾 Hoe</span>');
        }

        if (item.is3D) {
            badges.push('<span class="badge badge-loader" style="font-size: 10px; background: rgba(59, 130, 246, 0.15); color: #3b82f6;">📦 3D Model</span>');
        }
        if (item.foil) {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(236, 72, 153, 0.15); color: #ec4899;">✨ Foil</span>');
        }
        if (item.isFood && item.food) {
            const satPct = Math.round((item.food.saturation_modifier || 0.6) * 100);
            badges.push(`<span class="badge badge-success" style="font-size: 10px; background: rgba(16, 185, 129, 0.15); color: #10b981;">🍽️ +${item.food.nutrition || 4} (${satPct}% Sat)</span>`);
            if (item.food.isMeat) {
                badges.push('<span class="badge" style="font-size: 10px; background: rgba(239, 68, 68, 0.12); color: #ef4444;">🥩 Meat</span>');
            }
        }
        if (item.tool) {
            badges.push(`<span class="badge" style="font-size: 10px; background: rgba(245, 158, 11, 0.15); color: #f59e0b;">⚔️ +${item.tool.damage || 4} Dmg (Dur: ${item.tool.durability || 250})</span>`);
        }
        if (item.armor) {
            badges.push(`<span class="badge" style="font-size: 10px; background: rgba(168, 85, 247, 0.15); color: #a855f7;">🛡️ Prot: ${item.armor.protection || 3} (Dur: ${item.armor.durability || 250})</span>`);
        }
        if (item.recipes && item.recipes.length > 0) {
            badges.push(`<span class="badge" style="font-size: 10px; background: rgba(14, 165, 233, 0.15); color: #0ea5e9;">📜 ${item.recipes.length} Recipe${item.recipes.length > 1 ? 's' : ''}</span>`);
        }
        if (item.category === 'Egg') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(234, 179, 8, 0.15); color: #eab308;">🥚 Throwable Egg</span>');
        }
        if (item.category === 'Drink') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(14, 165, 233, 0.15); color: #0ea5e9;">🍶 Drink</span>');
        }
        if (item.category === 'Bucket') {
            badges.push('<span class="badge" style="font-size: 10px; background: rgba(100, 116, 139, 0.15); color: #94a3b8;">🪣 Bucket</span>');
        }
        if (item.category === 'Spawn Egg') {
            badges.push('<span class="badge badge-version" style="font-size: 10px;">🥚 Spawn Egg</span>');
        }

        card.innerHTML = `
            <div class="entity-card-select">
                <input type="checkbox" class="item-checkbox" data-id="${item.id}" ${isSelected ? 'checked' : ''} aria-label="Select ${item.displayName}">
            </div>
            <div class="entity-card-top">
                ${thumbContent}
                <div class="entity-info">
                    <div class="entity-title" title="${item.displayName}">${item.displayName}</div>
                    <div class="entity-id" style="margin-top: 2px;">${currentNamespace}:${item.id}</div>
                    <div style="display: flex; gap: 4px; flex-wrap: wrap; margin-top: 6px;">
                        ${badges.join('')}
                    </div>
                </div>
            </div>
            <div class="entity-card-footer">
                <button class="btn btn-secondary btn-sm btn-inspect-item" data-id="${item.id}">${item.is3D && item.geometry ? 'Inspect 3D' : 'Inspect Item'}</button>
                <button class="btn btn-secondary btn-sm btn-view-item-json" data-id="${item.id}">View BP JSON</button>
                <button class="btn btn-success btn-sm btn-export-single-item" data-id="${item.id}" title="Export 1-Click .mcaddon">Export</button>
            </div>
        `;

        // Checkbox click
        const cb = card.querySelector('.item-checkbox');
        cb.addEventListener('change', e => {
            e.stopPropagation();
            if (cb.checked) selectedItemIds.add(item.id);
            else selectedItemIds.delete(item.id);
            card.classList.toggle('selected', cb.checked);
            updateItemsSelectionUI();
        });

        // Inspect Item / 3D Preview click
        const btnInspect = card.querySelector('.btn-inspect-item');
        if (btnInspect) {
            btnInspect.addEventListener('click', e => {
                e.stopPropagation();
                openStandaloneEntity(Object.assign({}, item, {
                    isItem: true,
                    type: 'item'
                }));
            });
        }

        // View JSON click
        const btnJson = card.querySelector('.btn-view-item-json');
        if (btnJson) {
            btnJson.addEventListener('click', e => {
                e.stopPropagation();
                const bpFiles = BedrockGenerator.buildItemBehaviorPack(item, { namespace: currentNamespace });
                const cleanId = (item.id || 'item').toLowerCase().replace(/[^a-z0-9_]/g, '_');
                const jsonText = bpFiles[`items/${cleanId}.json`] || bpFiles[`items/${item.id}.json`] || JSON.stringify(bpFiles, null, 2);
                
                // Show in code converter tab or modal
                const codeTabBtn = document.querySelector('[data-tab="code"]');
                const outputEl = document.getElementById('codeEditorOutput');
                if (codeTabBtn && outputEl) {
                    outputEl.value = jsonText;
                    codeTabBtn.click();
                    showToast(`Loaded ${item.displayName} Bedrock BP JSON in Code Converter!`);
                } else {
                    alert(jsonText);
                }
            });
        }

        // Export single item click
        const btnExportItem = card.querySelector('.btn-export-single-item');
        if (btnExportItem) {
            btnExportItem.addEventListener('click', async e => {
                e.stopPropagation();
                showToast(`Packaging ${item.displayName} item addon...`);
                try {
                    const pkg = await BedrockGenerator.generateItemPackage(item, {
                        namespace: currentNamespace,
                        packName: `${currentNamespace.toUpperCase()} ${item.displayName}`,
                        packIcon: currentMod ? currentMod.customIcon : null,
                        description: currentMod ? currentMod.description : '',
                        authors: currentMod ? currentMod.authors : '',
                        mod: currentMod
                    });
                    downloadBlob(pkg.mcaddonBlob, `${currentNamespace}_${item.id}.mcaddon`);
                    showToast(`Downloaded ${currentNamespace}_${item.id}.mcaddon! Ready for Bedrock.`);
                } catch (err) {
                    console.error(err);
                    alert(`Item export error: ${err.message}`);
                }
            });
        }

        grid.appendChild(card);
    });
}

/**
 * Blocks Toolbar & Selection Handling
 */
function initBlocksToolbar() {
    const cbAll = document.getElementById('cbSelectAllBlocks');
    if (cbAll) {
        cbAll.addEventListener('change', () => {
            if (!currentMod || !currentMod.blocks) return;
            if (cbAll.checked) {
                currentMod.blocks.forEach(b => selectedBlockIds.add(b.id));
            } else {
                selectedBlockIds.clear();
            }
            updateBlocksSelectionUI();
        });
    }

    const searchInput = document.getElementById('blockSearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', () => renderFilteredBlocks());
    }

    const typeFilter = document.getElementById('blockTypeFilter');
    if (typeFilter) {
        typeFilter.addEventListener('change', () => renderFilteredBlocks());
    }

    const btnBlocksAddon = document.getElementById('btnExportSelectedBlocksAddon');
    if (btnBlocksAddon) btnBlocksAddon.addEventListener('click', () => exportSelectedBlocks('mcaddon'));

    const btnBlocksRP = document.getElementById('btnExportSelectedBlocksRP');
    if (btnBlocksRP) btnBlocksRP.addEventListener('click', () => exportSelectedBlocks('rp'));

    const btnBlocksBP = document.getElementById('btnExportSelectedBlocksBP');
    if (btnBlocksBP) btnBlocksBP.addEventListener('click', () => exportSelectedBlocks('bp'));
}

function updateBlocksSelectionUI() {
    const total = currentMod && currentMod.blocks ? currentMod.blocks.length : 0;
    const count = selectedBlockIds.size;

    const badge = document.getElementById('selectedBlocksCountBadge');
    if (badge) badge.textContent = `${count} / ${total} Selected`;

    const cbAll = document.getElementById('cbSelectAllBlocks');
    if (cbAll) {
        cbAll.checked = count === total && total > 0;
        cbAll.indeterminate = count > 0 && count < total;
    }

    // Update individual cards
    if (currentMod && currentMod.blocks) {
        currentMod.blocks.forEach(block => {
            const card = document.getElementById(`block-card-${block.id}`);
            const cb = card ? card.querySelector('.block-checkbox') : null;
            const isSelected = selectedBlockIds.has(block.id);
            if (card) card.classList.toggle('selected', isSelected);
            if (cb) cb.checked = isSelected;
        });
    }
}

async function exportSelectedBlocks(type = 'mcaddon') {
    if (!currentMod || !currentMod.blocks) return;
    const selectedBlocks = currentMod.blocks.filter(b => selectedBlockIds.has(b.id));
    if (selectedBlocks.length === 0) {
        alert('Please select at least one block using the checkboxes!');
        return;
    }

    showToast(`Packaging ${selectedBlocks.length} blocks into Bedrock Add-on...`);

    const options = {
        namespace: currentNamespace,
        packName: `${currentMod.displayName || currentNamespace} Blocks`,
        packIcon: currentMod ? currentMod.customIcon : null,
        description: currentMod ? currentMod.description : '',
        authors: currentMod ? currentMod.authors : '',
        mod: currentMod,
        blocks: selectedBlocks
    };

    try {
        const pkg = await BedrockGenerator.generateMultiBlockPackage(selectedBlocks, options);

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
        showToast(`Downloaded ${filename} (${selectedBlocks.length} blocks)! Ready for Bedrock.`);
    } catch (err) {
        console.error(err);
        alert(`Block export error: ${err.message}`);
    }
}

/**
 * Filter and Render Block Cards
 */
function renderFilteredBlocks() {
    const grid = document.getElementById('blocksGrid');
    if (!grid || !currentMod || !currentMod.blocks) return;
    grid.innerHTML = '';

    const query = (document.getElementById('blockSearchInput')?.value || '').toLowerCase().trim();
    const typeFilter = document.getElementById('blockTypeFilter')?.value || 'all';

    const filtered = currentMod.blocks.filter(block => {
        if (query && !block.name.toLowerCase().includes(query) && !block.displayName.toLowerCase().includes(query) && !block.id.toLowerCase().includes(query)) {
            return false;
        }
        if (typeFilter === '3D' && !block.is3D) return false;
        if (typeFilter === 'cube' && block.is3D) return false;
        return true;
    });

    if (filtered.length === 0) {
        grid.innerHTML = '<div class="empty-state" style="grid-column: 1 / -1;"><p>No blocks match the current filter.</p></div>';
        return;
    }

    filtered.forEach(block => {
        const isSelected = selectedBlockIds.has(block.id);
        const card = document.createElement('div');
        card.className = `entity-card ${isSelected ? 'selected' : ''}`;
        card.id = `block-card-${block.id}`;

        // 3D or 2D thumbnail
        let thumbContent = '';
        if (block.geometry && typeof Viewport3D !== 'undefined') {
            const thumbTex = block.textureUrl || block.textureData || null;
            let thumbUrl = null;
            try {
                thumbUrl = Viewport3D.renderThumbnail(block.geometry, thumbTex, 64, 64);
            } catch (e) {}
            if (thumbUrl) {
                thumbContent = `<img class="entity-thumb" src="${thumbUrl}" alt="${block.displayName}" style="object-fit: contain;">`;
            } else if (block.textureUrl) {
                thumbContent = `<img class="entity-thumb" src="${block.textureUrl}" alt="${block.displayName}">`;
            } else {
                thumbContent = `<div class="entity-thumb" style="display: flex; align-items: center; justify-content: center; font-size: 24px;">🧱</div>`;
            }
        } else if (block.textureUrl) {
            thumbContent = `<img class="entity-thumb" src="${block.textureUrl}" alt="${block.displayName}">`;
        } else {
            thumbContent = `<div class="entity-thumb" style="display: flex; align-items: center; justify-content: center; font-size: 24px;">🧱</div>`;
        }

        // Badges
        const badges = [];
        if (block.is3D) {
            badges.push('<span class="badge badge-loader" style="font-size: 10px; background: rgba(59, 130, 246, 0.15); color: #3b82f6;">📦 3D Model</span>');
        } else {
            badges.push('<span class="badge badge-version" style="font-size: 10px;">Cube Block</span>');
        }
        if (block.soundType) {
            badges.push(`<span class="badge badge-loader" style="font-size: 10px;">🔊 ${block.soundType}</span>`);
        }
        if (block.hardness != null) {
            badges.push(`<span class="badge badge-count" style="font-size: 10px;">⛏️ ${block.hardness}s</span>`);
        }
        if (block.resistance != null) {
            badges.push(`<span class="badge badge-count" style="font-size: 10px;">💥 ${block.resistance}</span>`);
        }
        if (block.lightEmission > 0) {
            badges.push(`<span class="badge badge-loader" style="font-size: 10px; background: rgba(234, 179, 8, 0.15); color: #eab308;">💡 ${block.lightEmission}</span>`);
        }

        card.innerHTML = `
            <div class="entity-card-select">
                <input type="checkbox" class="block-checkbox" data-id="${block.id}" ${isSelected ? 'checked' : ''} aria-label="Select ${block.displayName}">
            </div>
            <div class="entity-card-top">
                ${thumbContent}
                <div class="entity-info">
                    <div class="entity-title" title="${block.displayName}">${block.displayName}</div>
                    <div class="entity-id" style="margin-top: 2px;">${currentNamespace}:${block.id}</div>
                    <div style="display: flex; gap: 4px; flex-wrap: wrap; margin-top: 6px;">
                        ${badges.join('')}
                    </div>
                </div>
            </div>
            <div class="entity-card-footer">
                <button class="btn btn-secondary btn-sm btn-preview-block-3d" data-id="${block.id}">Inspect 3D</button>
                <button class="btn btn-secondary btn-sm btn-view-block-json" data-id="${block.id}">View BP JSON</button>
                <button class="btn btn-success btn-sm btn-export-single-block" data-id="${block.id}" title="Export 1-Click .mcaddon">Export</button>
            </div>
        `;

        // Checkbox click
        const cb = card.querySelector('.block-checkbox');
        if (cb) {
            cb.addEventListener('change', e => {
                e.stopPropagation();
                if (cb.checked) selectedBlockIds.add(block.id);
                else selectedBlockIds.delete(block.id);
                card.classList.toggle('selected', cb.checked);
                updateBlocksSelectionUI();
            });
        }

        // 3D preview click
        const btn3d = card.querySelector('.btn-preview-block-3d');
        if (btn3d) {
            btn3d.addEventListener('click', e => {
                e.stopPropagation();
                openStandaloneEntity({
                    id: block.id,
                    name: block.displayName,
                    displayName: block.displayName,
                    modid: currentNamespace,
                    type: 'block',
                    isBlock: true,
                    geometry: block.geometry,
                    textureUrl: block.textureUrl,
                    textureData: block.textureData,
                    soundType: block.soundType,
                    hardness: block.hardness,
                    resistance: block.resistance,
                    lightEmission: block.lightEmission
                });
            });
        }

        // View JSON click
        const btnJson = card.querySelector('.btn-view-block-json');
        if (btnJson) {
            btnJson.addEventListener('click', e => {
                e.stopPropagation();
                const bpFiles = BedrockGenerator.buildBlockBehaviorPack(block, { namespace: currentNamespace });
                const jsonText = bpFiles[`blocks/${block.id}.json`] || JSON.stringify(bpFiles, null, 2);

                const codeTabBtn = document.querySelector('[data-tab="code"]');
                const outputEl = document.getElementById('codeEditorOutput');
                if (codeTabBtn && outputEl) {
                    outputEl.value = jsonText;
                    codeTabBtn.click();
                    showToast(`Loaded ${block.displayName} Bedrock BP JSON in Code Converter!`);
                } else {
                    alert(jsonText);
                }
            });
        }

        // Export single block click
        const btnExport = card.querySelector('.btn-export-single-block');
        if (btnExport) {
            btnExport.addEventListener('click', async e => {
                e.stopPropagation();
                showToast(`Packaging ${block.displayName} block addon...`);
                try {
                    const pkg = await BedrockGenerator.generateBlockPackage(block, {
                        namespace: currentNamespace,
                        packName: `${currentNamespace.toUpperCase()} ${block.displayName}`,
                        packIcon: currentMod ? currentMod.customIcon : null,
                        description: currentMod ? currentMod.description : '',
                        authors: currentMod ? currentMod.authors : '',
                        mod: currentMod
                    });
                    downloadBlob(pkg.mcaddonBlob, `${currentNamespace}_${block.id}.mcaddon`);
                    showToast(`Downloaded ${currentNamespace}_${block.id}.mcaddon! Ready for Bedrock.`);
                } catch (err) {
                    console.error(err);
                    alert(`Block export error: ${err.message}`);
                }
            });
        }

        grid.appendChild(card);
    });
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
    const isBlock = ent.isBlock || ent.type === 'block';
    const isItem = ent.isItem || ent.type === 'item';
    const isBlockOrItem = isBlock || isItem;

    const arch = ent.archetype || (typeof BedrockGenerator !== 'undefined' ? BedrockGenerator.detectMobArchetype(ent.id, ent.name) : 'passive');
    ent.archetype = arch;

    if (isBlock) {
        document.getElementById('modalTitle').textContent = `${ent.displayName || ent.name} (${currentNamespace}:${ent.id}) - Bedrock 3D Block`;
    } else if (isItem) {
        document.getElementById('modalTitle').textContent = `${ent.displayName || ent.name} (${currentNamespace}:${ent.id}) - Bedrock 3D Item`;
    } else {
        document.getElementById('modalTitle').textContent = `${ent.name} (${currentNamespace}:${ent.id}) - Bedrock Model & Behavior`;
    }

    const selArch = document.getElementById('selectArchetype');
    if (selArch && selArch.closest('.form-group')) {
        selArch.closest('.form-group').style.display = isBlockOrItem ? 'none' : 'block';
    }
    if (selArch) selArch.value = arch;

    const groupAttack = document.getElementById('groupAttackDmg');
    if (groupAttack) groupAttack.style.display = (!isBlockOrItem && (arch === 'hostile' || arch === 'neutral')) ? 'block' : 'none';

    const statInputs = document.querySelectorAll('#inputSpeed, #inputHealth, #inputAttackDmg, #inputCollisionW, #inputCollisionH');
    statInputs.forEach(inp => {
        if (inp.closest('.form-group')) {
            inp.closest('.form-group').style.display = isBlockOrItem ? 'none' : 'block';
        }
    });

    const attackDmgInput = document.getElementById('inputAttackDmg');
    if (attackDmgInput) attackDmgInput.value = (ent.attackDamage !== undefined) ? ent.attackDamage : (arch === 'hostile' ? 5 : (arch === 'neutral' ? 4 : 3));

    document.getElementById('inputSpeed').value = (ent.walkSpeed !== undefined) ? ent.walkSpeed : (arch === 'hostile' ? '0.28' : '0.25');
    document.getElementById('inputHealth').value = (ent.health !== undefined) ? ent.health : (arch === 'hostile' ? '30' : (arch === 'neutral' ? '25' : '20'));
    document.getElementById('inputCollisionW').value = (ent.collision_width !== undefined) ? ent.collision_width : ((ent.geometry && ent.geometry.collision_width) ? ent.geometry.collision_width : '0.7');
    document.getElementById('inputCollisionH').value = (ent.collision_height !== undefined) ? ent.collision_height : ((ent.geometry && ent.geometry.collision_height) ? ent.geometry.collision_height : '0.9');

    // Anim toggle button visibility
    const btnToggleAnim = document.getElementById('btnToggleAnim');
    if (btnToggleAnim) {
        btnToggleAnim.style.display = isBlockOrItem ? 'none' : 'inline-block';
    }

    // Toggle Entity, Block & Item Behavior Sections
    const entitySec = document.getElementById('entityBehaviorSection');
    const blockSec = document.getElementById('blockBehaviorSection');
    const itemSec = document.getElementById('itemBehaviorSection');
    if (entitySec) entitySec.style.display = isBlockOrItem ? 'none' : 'block';
    if (blockSec) blockSec.style.display = isBlock ? 'block' : 'none';
    if (itemSec) itemSec.style.display = isItem ? 'block' : 'none';

    if (isBlock) {
        if (document.getElementById('inputBlockHardness')) {
            document.getElementById('inputBlockHardness').value = (ent.hardness != null) ? ent.hardness : 1.5;
        }
        if (document.getElementById('inputBlockResistance')) {
            document.getElementById('inputBlockResistance').value = (ent.resistance != null) ? ent.resistance : 6.0;
        }
        if (document.getElementById('inputBlockLight')) {
            document.getElementById('inputBlockLight').value = (ent.lightEmission != null) ? ent.lightEmission : 0;
        }
        if (document.getElementById('selectBlockSound')) {
            document.getElementById('selectBlockSound').value = ent.soundType || 'stone';
        }
        if (document.getElementById('selectBlockRenderMethod')) {
            document.getElementById('selectBlockRenderMethod').value = ent.isTransparent ? 'alpha_test' : 'opaque';
        }
        if (document.getElementById('selectBlockCollision')) {
            document.getElementById('selectBlockCollision').value = ent.noCollision ? 'false' : 'true';
        }
    } else if (isItem) {
        if (document.getElementById('inputItemStack')) {
            document.getElementById('inputItemStack').value = ent.maxStackSize || 64;
        }
        if (document.getElementById('selectItemHandEquipped')) {
            document.getElementById('selectItemHandEquipped').value = ent.is3D ? 'true' : 'false';
        }
        const itemTypeInfo = document.getElementById('itemTypeInfo');
        if (itemTypeInfo) {
            const foilTag = ent.foil ? '<span class="badge" style="background: rgba(236, 72, 153, 0.15); color: #ec4899; font-size: 10px;">✨ Foil Glint</span>' : '';
            const typeLabel = (ent.itemType || ent.category || 'item').toUpperCase();
            itemTypeInfo.innerHTML = `<strong>${typeLabel}</strong> ${foilTag}`;
        }

        // Item combat / durability stats
        const combatStatsRow = document.getElementById('itemCombatStatsRow');
        const labelStat1 = document.getElementById('labelItemStat1');
        const labelStat2 = document.getElementById('labelItemStat2');
        const inputStat1 = document.getElementById('inputItemCombatStat');
        const inputDurability = document.getElementById('inputItemDurability');

        if (ent.tool) {
            if (combatStatsRow) combatStatsRow.style.display = 'grid';
            if (labelStat1) labelStat1.textContent = 'Attack Damage';
            if (labelStat2) labelStat2.textContent = 'Durability';
            if (inputStat1) inputStat1.value = ent.tool.damage || 4;
            if (inputDurability) {
                inputDurability.value = ent.tool.durability || 250;
                inputDurability.parentElement.style.display = 'block';
            }
        } else if (ent.armor) {
            if (combatStatsRow) combatStatsRow.style.display = 'grid';
            if (labelStat1) labelStat1.textContent = 'Protection';
            if (labelStat2) labelStat2.textContent = 'Durability';
            if (inputStat1) inputStat1.value = ent.armor.protection || 3;
            if (inputDurability) {
                inputDurability.value = ent.armor.durability || 250;
                inputDurability.parentElement.style.display = 'block';
            }
        } else if (ent.isFood && ent.food) {
            if (combatStatsRow) combatStatsRow.style.display = 'grid';
            if (labelStat1) labelStat1.textContent = 'Nutrition (Points)';
            if (labelStat2) labelStat2.textContent = 'Saturation (x10)';
            if (inputStat1) inputStat1.value = ent.food.nutrition || 4;
            if (inputDurability) {
                inputDurability.value = Math.round((ent.food.saturation_modifier || 0.6) * 10);
                inputDurability.parentElement.style.display = 'block';
            }
        } else {
            if (combatStatsRow) combatStatsRow.style.display = 'none';
        }

        const item3DInfo = document.getElementById('item3DInfo');
        if (item3DInfo) {
            item3DInfo.innerHTML = ent.is3D
                ? `<span style="color: #10b981; font-weight: 600;">&#10003; 3D Model Attached</span> &bull; <code>attachables/${ent.id}.json</code>`
                : `<span>Standard 2D Icon</span> &bull; <code>items/${ent.id}.json</code>`;
        }

        // Render recipe preview in modal
        renderRecipePreviewInModal(ent.recipes, ent);
    }

    // Show mob loot drops if available
    const lootSec = document.getElementById('entityLootSection');
    const lootList = document.getElementById('entityLootList');
    const badgeLoot = document.getElementById('badgeLootCount');
    if (lootSec && lootList) {
        if (!isBlockOrItem && ent.lootDrops && ent.lootDrops.length > 0) {
            lootSec.style.display = 'block';
            if (badgeLoot) badgeLoot.textContent = `${ent.lootDrops.length} Drops`;
            lootList.innerHTML = ent.lootDrops.map(d => {
                const countStr = (d.min != null && d.max != null)
                    ? (d.min === d.max ? `x${d.min}` : `x${d.min}-${d.max}`)
                    : (d.count ? (d.count.startsWith('x') ? d.count : `x${d.count}`) : 'x1');
                const chanceStr = (d.chance !== undefined && d.chance < 1.0) ? `<span class="badge" style="font-size: 9px; background: rgba(234, 179, 8, 0.15); color: #eab308;">${Math.round(d.chance * 100)}%</span>` : '';
                const lootStr = d.looting ? `<span class="badge" style="font-size: 9px; background: rgba(168, 85, 247, 0.15); color: #a855f7;">Looting +${d.lootingBonus || 1}</span>` : '';
                const playerStr = d.playerKillOnly ? `<span class="badge" style="font-size: 9px; background: rgba(239, 68, 68, 0.15); color: #ef4444;">Player Kill</span>` : '';
                return `<div class="loot-drop-item">
                    <span class="loot-drop-name">${d.cleanName || d.item}</span>
                    <div style="display: flex; gap: 4px; align-items: center;">
                        <span class="loot-drop-count">${countStr}</span>
                        ${chanceStr}
                        ${lootStr}
                        ${playerStr}
                    </div>
                </div>`;
            }).join('');
        } else {
            lootSec.style.display = 'none';
            lootList.innerHTML = '';
        }
    }

    // Show Spawn Rules & Biomes if available
    const spawnSec = document.getElementById('entitySpawnSection');
    const biomeBadges = document.getElementById('entityBiomeBadges');
    const badgePlacement = document.getElementById('badgeSpawnPlacement');
    const inputWeight = document.getElementById('inputSpawnWeight');
    const inputHerd = document.getElementById('inputSpawnHerd');
    const labelPop = document.getElementById('spawnPopControl');
    const labelRulePath = document.getElementById('spawnRulePath');

    if (spawnSec) {
        if (!isBlockOrItem) {
            spawnSec.style.display = 'block';
            const rule = ent.spawnRule || (typeof ModParser !== 'undefined' ? ModParser.determineEntitySpawnRule(ent) : null);
            const placement = (rule ? rule.placement : 'surface');
            if (badgePlacement) {
                badgePlacement.textContent = placement.toUpperCase();
                badgePlacement.style.background = placement === 'underwater' ? 'rgba(14, 165, 233, 0.2)' : (placement === 'underground' ? 'rgba(168, 85, 247, 0.2)' : 'rgba(16, 185, 129, 0.2)');
                badgePlacement.style.color = placement === 'underwater' ? '#0ea5e9' : (placement === 'underground' ? '#a855f7' : '#10b981');
            }
            if (inputWeight && rule) inputWeight.value = rule.weight || 40;
            if (inputHerd && rule) inputHerd.value = `${rule.herdMin || 1}-${rule.herdMax || 3}`;
            if (labelPop && rule) labelPop.textContent = rule.populationControl || (arch === 'hostile' ? 'monster' : 'animal');
            if (labelRulePath) labelRulePath.textContent = `spawn_rules/${ent.id}.json`;

            if (biomeBadges) {
                const biomes = (ent.biomes && ent.biomes.length > 0) ? ent.biomes : (rule ? rule.biomes : ['plains', 'forest']);
                const biomeIcons = {
                    ocean: '🌊', deep_ocean: '🌊', warm_ocean: '🏝️', frozen_ocean: '🧊', river: '💧',
                    frozen: '❄️', ice: '🧊', cold: '🌨️', taiga: '🌲',
                    desert: '🏜️', mesa: '🏜️', savanna: '🦒',
                    jungle: '🌴',
                    forest: '🌲', woodland: '🌳', plains: '🌾',
                    mountain: '🏔️', extreme_hills: '⛰️', hills: '⛰️',
                    swamp: '🐊',
                    nether: '🔥', the_end: '🌌', caves: '🕳️'
                };
                biomeBadges.innerHTML = biomes.map(b => {
                    const icon = biomeIcons[b] || '🌍';
                    return `<span class="badge" style="font-size: 10px; background: rgba(59, 130, 246, 0.15); color: var(--text-main);">${icon} ${b}</span>`;
                }).join('');
            }
        } else {
            spawnSec.style.display = 'none';
        }
    }

    // Show analyzed AI behaviors if available
    const behaviorSec = document.getElementById('aiBehaviorSection');
    const behaviorList = document.getElementById('aiBehaviorList');
    const badgeCount = document.getElementById('badgeBehaviorCount');
    if (behaviorSec && behaviorList) {
        if (!isBlockOrItem && ent.forgeGoals && ent.forgeGoals.length > 0) {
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
 * Render visual crafting / smelting recipe preview card in entity/item modal
 */
function renderRecipePreviewInModal(recipes, item) {
    const container = document.getElementById('itemRecipePreviewContainer');
    const grid = document.getElementById('itemRecipeGrid');
    const badge = document.getElementById('recipeTypeBadge');
    if (!container || !grid) return;

    if (!recipes || recipes.length === 0) {
        container.style.display = 'none';
        grid.innerHTML = '';
        return;
    }

    container.style.display = 'block';
    const rec = recipes[0];
    const j = rec.json || {};
    const rawType = (j.type || '').replace(/^minecraft:/, '');

    if (badge) {
        badge.textContent = rawType.replace(/_/g, ' ').toUpperCase();
    }

    let html = '';

    if (rawType === 'crafting_shaped') {
        const pattern = j.pattern || [];
        const keys = j.key || {};
        let slotsHtml = '';
        for (let r = 0; r < 3; r++) {
            for (let c = 0; c < 3; c++) {
                const char = (pattern[r] && pattern[r][c]) ? pattern[r][c] : ' ';
                let itemName = '';
                let shortName = '';
                if (char !== ' ' && keys[char]) {
                    const ing = keys[char];
                    const full = typeof ing === 'string' ? ing : (ing.item || ing.tag || '');
                    itemName = full.split(':').pop().replace(/_/g, ' ');
                    shortName = itemName.substring(0, 4);
                }
                slotsHtml += `<div class="crafting-slot ${itemName ? 'filled' : ''}" title="${itemName || 'Empty'}">${shortName}</div>`;
            }
        }

        const resCount = (j.result && typeof j.result.count === 'number') ? j.result.count : 1;
        html = `
            <div class="crafting-recipe-card">
                <div class="crafting-grid-container">
                    <div class="crafting-grid-3x3">
                        ${slotsHtml}
                    </div>
                    <div class="crafting-arrow">&rarr;</div>
                    <div class="crafting-result-slot" title="${item.displayName} (x${resCount})">
                        ${item.displayName.substring(0, 5)}
                        ${resCount > 1 ? `<span class="crafting-result-count">${resCount}</span>` : ''}
                    </div>
                </div>
                <div style="font-size: 10px; color: var(--text-secondary); margin-top: 6px; text-align: center;">
                    Crafting Table Recipe &bull; ${item.displayName}
                </div>
            </div>
        `;
    } else if (rawType === 'crafting_shapeless') {
        const ings = j.ingredients || [];
        let slotsHtml = '';
        for (let i = 0; i < 9; i++) {
            const ing = ings[i];
            let itemName = '';
            let shortName = '';
            if (ing) {
                const full = typeof ing === 'string' ? ing : (ing.item || ing.tag || '');
                itemName = full.split(':').pop().replace(/_/g, ' ');
                shortName = itemName.substring(0, 4);
            }
            slotsHtml += `<div class="crafting-slot ${itemName ? 'filled' : ''}" title="${itemName || 'Empty'}">${shortName}</div>`;
        }

        const resCount = (j.result && typeof j.result.count === 'number') ? j.result.count : 1;
        html = `
            <div class="crafting-recipe-card">
                <div class="crafting-grid-container">
                    <div class="crafting-grid-3x3">
                        ${slotsHtml}
                    </div>
                    <div class="crafting-arrow">&rarr;</div>
                    <div class="crafting-result-slot" title="${item.displayName} (x${resCount})">
                        ${item.displayName.substring(0, 5)}
                        ${resCount > 1 ? `<span class="crafting-result-count">${resCount}</span>` : ''}
                    </div>
                </div>
                <div style="font-size: 10px; color: var(--text-secondary); margin-top: 6px; text-align: center;">
                    Shapeless Recipe &bull; ${ings.length} Ingredients
                </div>
            </div>
        `;
    } else if (/^(?:smelting|blasting|smoking|campfire_cooking)$/.test(rawType)) {
        const ing = j.ingredient;
        const full = typeof ing === 'string' ? ing : (ing ? (ing.item || ing.tag || '') : '');
        const ingName = full.split(':').pop().replace(/_/g, ' ');
        const ingShort = ingName.substring(0, 5);
        const xp = j.experience || 0;
        const time = j.cookingtime ? (j.cookingtime / 20).toFixed(1) : '10.0';

        html = `
            <div class="crafting-recipe-card">
                <div class="furnace-preview-container">
                    <div class="crafting-slot filled" title="${ingName}">${ingShort}</div>
                    <div class="furnace-flame" title="Smelting (&plus;${xp} XP, ${time}s)">&#128293;</div>
                    <div class="crafting-result-slot" title="${item.displayName}">
                        ${item.displayName.substring(0, 5)}
                    </div>
                </div>
                <div style="font-size: 10px; color: var(--text-secondary); margin-top: 6px; text-align: center;">
                    Furnace / Blaster &bull; ${xp} XP &bull; ${time}s
                </div>
            </div>
        `;
    } else if (rawType === 'stonecutting') {
        const ing = j.ingredient;
        const full = typeof ing === 'string' ? ing : (ing ? (ing.item || ing.tag || '') : '');
        const ingName = full.split(':').pop().replace(/_/g, ' ');
        const ingShort = ingName.substring(0, 5);
        html = `
            <div class="crafting-recipe-card">
                <div class="furnace-preview-container">
                    <div class="crafting-slot filled" title="${ingName}">${ingShort}</div>
                    <div class="furnace-flame" title="Stonecutting">&#9881;</div>
                    <div class="crafting-result-slot" title="${item.displayName}">
                        ${item.displayName.substring(0, 5)}
                    </div>
                </div>
                <div style="font-size: 10px; color: var(--text-secondary); margin-top: 6px; text-align: center;">
                    Stonecutter Recipe &bull; ${item.displayName}
                </div>
            </div>
        `;
    } else if (rawType === 'smithing') {
        const base = typeof j.base === 'string' ? j.base : (j.base ? (j.base.item || j.base.tag || '') : '');
        const add = typeof j.addition === 'string' ? j.addition : (j.addition ? (j.addition.item || j.addition.tag || '') : '');
        html = `
            <div class="crafting-recipe-card">
                <div class="furnace-preview-container" style="gap: 6px;">
                    <div class="crafting-slot filled" title="${base}">${base.split(':').pop().substring(0, 4)}</div>
                    <div style="font-size: 14px; color: var(--text-muted);">&plus;</div>
                    <div class="crafting-slot filled" title="${add}">${add.split(':').pop().substring(0, 4)}</div>
                    <div class="crafting-arrow">&rarr;</div>
                    <div class="crafting-result-slot" title="${item.displayName}">
                        ${item.displayName.substring(0, 5)}
                    </div>
                </div>
                <div style="font-size: 10px; color: var(--text-secondary); margin-top: 6px; text-align: center;">
                    Smithing Table Recipe &bull; ${item.displayName}
                </div>
            </div>
        `;
    } else {
        html = `<div style="font-size: 11px; color: var(--text-secondary); padding: 6px;">Special Recipe Type: <code>${rawType}</code></div>`;
    }

    if (recipes.length > 1) {
        html += `<div style="font-size: 10px; color: var(--primary); margin-top: 4px; text-align: right;">+${recipes.length - 1} more recipe variation(s)</div>`;
    }

    grid.innerHTML = html;
}

/**
 * Export Bedrock Addon / Resource Pack / Behavior Pack (Single Entity, Item, or Block)
 */
async function exportCurrentAddon(type = 'mcaddon') {
    if (!selectedEntity) return;

    showToast('Packaging Bedrock Add-on in memory...');
    const arch = document.getElementById('selectArchetype') ? document.getElementById('selectArchetype').value : (selectedEntity.archetype || 'passive');
    selectedEntity.archetype = arch;
    const attackDmg = document.getElementById('inputAttackDmg') ? (parseInt(document.getElementById('inputAttackDmg').value) || 5) : 5;

    const options = {
        namespace: currentNamespace,
        packName: `${currentMod ? (currentMod.displayName || currentNamespace) : currentNamespace} - ${selectedEntity.name || selectedEntity.id}`,
        packIcon: currentMod ? currentMod.customIcon : null,
        description: currentMod ? currentMod.description : '',
        authors: currentMod ? currentMod.authors : '',
        mod: currentMod,
        archetype: arch,
        attackDamage: attackDmg,
        walkSpeed: parseFloat(document.getElementById('inputSpeed').value) || 0.25,
        health: parseInt(document.getElementById('inputHealth').value) || 20,
        collisionWidth: parseFloat(document.getElementById('inputCollisionW').value) || 0.7,
        collisionHeight: parseFloat(document.getElementById('inputCollisionH').value) || 0.9,
        spawnWeight: parseInt(document.getElementById('inputSpawnWeight')?.value) || 40,
        spawnHerd: document.getElementById('inputSpawnHerd')?.value || '1-3'
    };

    try {
        let pkg;
        if (selectedEntity.isBlock || selectedEntity.type === 'block') {
            if (document.getElementById('inputBlockHardness')) {
                selectedEntity.hardness = parseFloat(document.getElementById('inputBlockHardness').value) || 1.5;
            }
            if (document.getElementById('inputBlockResistance')) {
                selectedEntity.resistance = parseFloat(document.getElementById('inputBlockResistance').value) || 6.0;
            }
            if (document.getElementById('inputBlockLight')) {
                selectedEntity.lightEmission = parseInt(document.getElementById('inputBlockLight').value) || 0;
            }
            if (document.getElementById('selectBlockSound')) {
                selectedEntity.soundType = document.getElementById('selectBlockSound').value;
            }
            if (document.getElementById('selectBlockRenderMethod')) {
                selectedEntity.isTransparent = document.getElementById('selectBlockRenderMethod').value !== 'opaque';
            }
            if (document.getElementById('selectBlockCollision')) {
                selectedEntity.noCollision = document.getElementById('selectBlockCollision').value === 'false';
            }
            pkg = await BedrockGenerator.generateBlockPackage(selectedEntity, options);
        } else if (selectedEntity.isItem || selectedEntity.type === 'item') {
            if (document.getElementById('inputItemStack')) {
                selectedEntity.maxStackSize = parseInt(document.getElementById('inputItemStack').value) || 64;
            }
            if (document.getElementById('selectItemHandEquipped')) {
                selectedEntity.is3D = document.getElementById('selectItemHandEquipped').value === 'true';
            }
            const combatStat = document.getElementById('inputItemCombatStat');
            const durStat = document.getElementById('inputItemDurability');
            if (combatStat && durStat) {
                const statVal = parseFloat(combatStat.value) || 0;
                const durVal = parseInt(durStat.value) || 250;
                if (selectedEntity.tool) {
                    selectedEntity.tool.damage = statVal;
                    selectedEntity.tool.durability = durVal;
                } else if (selectedEntity.armor) {
                    selectedEntity.armor.protection = statVal;
                    selectedEntity.armor.durability = durVal;
                } else if (selectedEntity.food) {
                    selectedEntity.food.nutrition = statVal;
                }
            }
            pkg = await BedrockGenerator.generateItemPackage(selectedEntity, options);
        } else {
            pkg = await BedrockGenerator.generateAddonPackage(selectedEntity, options);
        }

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
    if (!selectedEntity || !selectedEntity.geometry) {
        showToast('No 3D geometry available for this model');
        return;
    }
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
