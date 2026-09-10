/**
 * Application Controller
 * Handles UI interactions, file drag & drop, tab switching, entity conversion, and export.
 */

let viewport = null;
let currentMod = null;
let selectedEntity = null;

document.addEventListener('DOMContentLoaded', () => {
    initDropzone();
    initTabs();
    initModal();
    initCodeEditor();

    // Check if demo mod is requested
    const params = new URLSearchParams(window.location.search);
    if (params.get('demo') === 'true') {
        loadDemoMod();
    }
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

    // Demo Mod Button
    const btnDemo = document.getElementById('btnLoadDemo');
    if (btnDemo) {
        btnDemo.addEventListener('click', e => {
            e.stopPropagation();
            loadDemoMod();
        });
    }
}

/**
 * Process Uploaded Files (JAR, ZIP, Java, Geo JSON)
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
                modid: 'custom',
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
            modid: 'custom',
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
                modid: 'custom',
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

    document.getElementById('metaModName').textContent = currentMod.displayName || 'Minecraft Mod';
    document.getElementById('metaLoader').textContent = currentMod.loader || 'Forge / NeoForge';
    document.getElementById('metaVersion').textContent = `v${currentMod.version || '1.0.0'}`;
    document.getElementById('metaEntityCount').textContent = `${currentMod.entities.length} Entities`;

    // Render Entity Grid
    renderEntitiesTab();

    // Render Textures Grid
    renderTexturesTab();

    // Render Blocks / Items Tab
    renderBlocksTab();

    // Render Raw Files Tab
    renderRawFilesTab();

    // Switch to entities tab
    switchTab('entities');
}

/**
 * Render Entities Tab
 */
function renderEntitiesTab() {
    const grid = document.getElementById('entityGrid');
    grid.innerHTML = '';

    if (!currentMod.entities || currentMod.entities.length === 0) {
        grid.innerHTML = '<div class="empty-state"><p>No entity textures or models detected in this archive.</p></div>';
        return;
    }

    currentMod.entities.forEach(ent => {
        const card = document.createElement('div');
        card.className = 'entity-card';

        card.innerHTML = `
            <div class="entity-card-top">
                <img class="entity-thumb" src="${ent.textureUrl || 'data:image/svg+xml;utf8,<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"50\" height=\"50\" fill=\"%23cbd5e1\"><rect width=\"50\" height=\"50\"/></svg>'}" alt="${ent.name}">
                <div class="entity-info">
                    <div class="entity-title">${ent.name}</div>
                    <div class="entity-id">${ent.modid}:${ent.id}</div>
                    <span class="badge badge-version" style="margin-top: 4px;">${ent.modelSource}</span>
                </div>
            </div>
            <div class="entity-card-footer">
                <button class="btn btn-secondary btn-sm btn-inspect" style="flex: 1;">Inspect 3D</button>
                <button class="btn btn-primary btn-sm btn-quick-convert" style="flex: 1;">Convert to Bedrock</button>
            </div>
        `;

        card.querySelector('.btn-inspect').addEventListener('click', () => {
            openEntityModal(ent);
        });

        card.querySelector('.btn-quick-convert').addEventListener('click', async () => {
            openEntityModal(ent);
            exportCurrentAddon('mcaddon');
        });

        grid.appendChild(card);
    });
}

/**
 * Render Textures Tab
 */
function renderTexturesTab() {
    const container = document.getElementById('texturesContainer');
    container.innerHTML = '';

    const allTextures = [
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
            <span class="badge badge-version" style="font-size: 9px;">${t.cat}</span>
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

    const list = [...currentMod.blockModels, ...currentMod.itemModels];
    if (list.length === 0) {
        container.innerHTML = '<div class="empty-state"><p>No block or item JSON models found.</p></div>';
        return;
    }

    const table = document.createElement('div');
    table.className = 'code-box';
    table.innerHTML = list.map(m => `<div>${m.path}</div>`).join('');
    container.appendChild(table);
}

/**
 * Render Raw Files Tab
 */
function renderRawFilesTab() {
    const container = document.getElementById('rawFilesContainer');
    container.innerHTML = '';

    if (!currentMod.rawFiles || currentMod.rawFiles.length === 0) {
        container.innerHTML = '<div class="empty-state"><p>No files indexed.</p></div>';
        return;
    }

    const box = document.createElement('div');
    box.className = 'code-box';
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

    // Export Buttons inside Modal
    document.getElementById('btnExportAddon').addEventListener('click', () => exportCurrentAddon('mcaddon'));
    document.getElementById('btnExportRP').addEventListener('click', () => exportCurrentAddon('rp'));
    document.getElementById('btnExportBP').addEventListener('click', () => exportCurrentAddon('bp'));
    document.getElementById('btnDownloadGeo').addEventListener('click', () => exportCurrentGeo());
}

function openEntityModal(ent) {
    selectedEntity = ent;
    document.getElementById('modalTitle').textContent = `${ent.name} (${ent.id}) - Bedrock Model & Behavior`;
    document.getElementById('inputSpeed').value = '0.25';
    document.getElementById('inputHealth').value = '20';
    document.getElementById('inputCollisionW').value = ent.geometry.collision_width || '0.7';
    document.getElementById('inputCollisionH').value = ent.geometry.collision_height || '0.9';

    const overlay = document.getElementById('modalOverlay');
    overlay.classList.add('active');

    setTimeout(() => {
        if (viewport) {
            viewport.resize();
            viewport.setModel(ent.geometry, ent.textureUrl);
        }
    }, 50);
}

function openStandaloneEntity(ent) {
    selectedEntity = ent;
    openEntityModal(ent);
}

/**
 * Export Bedrock Addon / Resource Pack / Behavior Pack
 */
async function exportCurrentAddon(type = 'mcaddon') {
    if (!selectedEntity) return;

    showToast('Packaging Bedrock Add-on in memory...');
    const options = {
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
function initCodeEditor() {
    const inputArea = document.getElementById('codeEditorInput');
    const outputArea = document.getElementById('codeEditorOutput');
    const btnConvert = document.getElementById('btnRunCodeConvert');

    if (!btnConvert) return;

    btnConvert.addEventListener('click', () => {
        const code = inputArea.value.trim();
        if (!code) return;

        try {
            if (code.startsWith('{')) {
                // Bedrock JSON -> Java 1.17+
                const geo = ModelConverter.parseBedrockOrGecko(code);
                outputArea.value = ModelConverter.exportJava117(geo);
                showToast('Converted Bedrock JSON to Java EntityModel!');
            } else {
                // Java -> Bedrock JSON
                const geo = ModelConverter.parseJava(code);
                outputArea.value = ModelConverter.exportBedrock(geo);
                showToast('Converted Java EntityModel to Bedrock Geometry!');
            }
        } catch (e) {
            outputArea.value = `// Conversion error:\n${e.message}`;
        }
    });
}

/**
 * Load Demo NeoForge Mod (Realistic Animals with Models and Textures)
 */
function loadDemoMod() {
    currentMod = {
        displayName: 'More Animals (NeoForge Demo)',
        modId: 'moreanimals',
        version: '1.21.1-1.0.0',
        loader: 'NeoForge',
        filesCount: 42,
        translations: {
            'entity.moreanimals.lion': 'African Lion',
            'entity.moreanimals.grizzly_bear': 'Grizzly Bear',
            'entity.moreanimals.toucan': 'Toco Toucan'
        },
        rawFiles: [
            { path: 'META-INF/neoforge.mods.toml', size: 1240 },
            { path: 'assets/moreanimals/lang/en_us.json', size: 2840 },
            { path: 'assets/moreanimals/textures/entity/lion.png', size: 8420 },
            { path: 'assets/moreanimals/textures/entity/grizzly_bear.png', size: 9120 },
            { path: 'assets/moreanimals/textures/entity/toucan.png', size: 6240 }
        ],
        entityTextures: [
            { name: 'lion.png', path: 'assets/moreanimals/textures/entity/lion.png', url: createProceduralTexture('#d97706') },
            { name: 'grizzly_bear.png', path: 'assets/moreanimals/textures/entity/grizzly_bear.png', url: createProceduralTexture('#78350f') },
            { name: 'toucan.png', path: 'assets/moreanimals/textures/entity/toucan.png', url: createProceduralTexture('#1e293b') }
        ],
        blockTextures: [
            { name: 'hay_bale.png', path: 'assets/moreanimals/textures/block/hay_bale.png', url: createProceduralTexture('#eab308') }
        ],
        itemTextures: [
            { name: 'meat.png', path: 'assets/moreanimals/textures/item/meat.png', url: createProceduralTexture('#ef4444') }
        ],
        blockModels: [],
        itemModels: [],
        geoModels: [],
        javaModels: [],
        entities: []
    };

    // Synthesize demo entities with realistic animal skeletons
    currentMod.entities = [
        {
            id: 'lion',
            name: 'African Lion',
            modid: 'moreanimals',
            textureName: 'lion.png',
            textureUrl: currentMod.entityTextures[0].url,
            textureData: null,
            modelSource: 'NeoForge Java Model',
            geometry: ModParser.createProportionalAnimalModel('lion')
        },
        {
            id: 'grizzly_bear',
            name: 'Grizzly Bear',
            modid: 'moreanimals',
            textureName: 'grizzly_bear.png',
            textureUrl: currentMod.entityTextures[1].url,
            textureData: null,
            modelSource: 'NeoForge Java Model',
            geometry: ModParser.createProportionalAnimalModel('grizzly_bear')
        },
        {
            id: 'toucan',
            name: 'Toco Toucan',
            modid: 'moreanimals',
            textureName: 'toucan.png',
            textureUrl: currentMod.entityTextures[2].url,
            textureData: null,
            modelSource: 'GeckoLib (.geo.json)',
            geometry: {
                identifier: 'geometry.toucan',
                texture_width: 64,
                texture_height: 64,
                visible_bounds_width: 2,
                visible_bounds_height: 2,
                visible_bounds_offset: [0, 1, 0],
                collision_width: 0.4,
                collision_height: 0.5,
                bones: [
                    {
                        name: 'body',
                        pivot: [0, 6, 0],
                        rotation: [0, 0, 0],
                        cubes: [{ origin: [-2, 4, -3], size: [4, 5, 6], uv: [0, 0] }]
                    },
                    {
                        name: 'head',
                        parent: 'body',
                        pivot: [0, 9, -2],
                        rotation: [0, 0, 0],
                        cubes: [
                            { origin: [-1.5, 8, -4], size: [3, 4, 3], uv: [20, 0] },
                            { origin: [-1, 9, -8], size: [2, 3, 4], uv: [32, 0] } // beak
                        ]
                    },
                    {
                        name: 'wing_left',
                        parent: 'body',
                        pivot: [2, 8, -1],
                        rotation: [0, 0, 0],
                        cubes: [{ origin: [2, 5, -2], size: [1, 4, 5], uv: [0, 12] }]
                    },
                    {
                        name: 'wing_right',
                        parent: 'body',
                        pivot: [-2, 8, -1],
                        rotation: [0, 0, 0],
                        cubes: [{ origin: [-3, 5, -2], size: [1, 4, 5], uv: [12, 12] }]
                    },
                    {
                        name: 'leg_left',
                        pivot: [1, 4, 0],
                        rotation: [0, 0, 0],
                        cubes: [{ origin: [0.5, 0, -0.5], size: [1, 4, 1], uv: [24, 12] }]
                    },
                    {
                        name: 'leg_right',
                        pivot: [-1, 4, 0],
                        rotation: [0, 0, 0],
                        cubes: [{ origin: [-1.5, 0, -0.5], size: [1, 4, 1], uv: [28, 12] }]
                    }
                ]
            }
        }
    ];

    renderModData();
    showToast('Loaded More Animals Demo Mod!');
}

function createProceduralTexture(hexColor) {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const ctx = c.getContext('2d');
    ctx.fillStyle = hexColor;
    ctx.fillRect(0, 0, 64, 64);
    // Subtle pixel noise
    ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
    for (let x = 0; x < 64; x += 4) {
        for (let y = 0; y < 64; y += 4) {
            if ((x + y) % 8 === 0) ctx.fillRect(x, y, 4, 4);
        }
    }
    return c.toDataURL('image/png');
}
