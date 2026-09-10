# Minecraft Java to Bedrock Mod & Entity Converter

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Minecraft Versions](https://img.shields.io/badge/Minecraft-Java%20%26%20Bedrock-brightgreen.svg)]()
[![Platform](https://img.shields.io/badge/Platform-Web%20%7C%20Zero--Install-orange.svg)]()

A modern, minimalist, zero-install Web UI tool to convert **Minecraft Forge & NeoForge Java mods** directly into fully working **Minecraft Bedrock Edition Add-ons** (Resource Packs & Behavior Packs).

Compatible with [Blockbench](https://github.com/JannisX11/blockbench) and [Bridge](https://github.com/bridge-core/bridge.).

---

## Highlights

- **Minimalist White Theme UI**: Clean, high-contrast, distraction-free interface built with Vanilla HTML, CSS, and JavaScript.
- **Direct Forge & NeoForge Mod Loading**: Drag & drop `.jar` or `.zip` archives. The app automatically inspects mod metadata (`neoforge.mods.toml` / `mods.toml`), localizations (`en_us.json`), block/item models, and textures.
- **Mod Asset Browser**:
  - **Entities Tab**: Visual entity cards with auto-detected textures, names, and 1-click conversion.
  - **Textures Tab**: High-resolution gallery of entity, block, and item textures.
  - **Blocks & Items Tab**: Catalog of block and item model definitions.
  - **Raw Files Tab**: Interactive archive file explorer.
- **Interactive 3D Viewport**:
  - Orbit, pan, and zoom controls.
  - Solid & Wireframe modes.
  - Real-time procedural walk and idle animation preview.
- **Automated Animation Generator**:
  - Automatically identifies skeleton limbs (`head`, `body`, `legs`, `wings`, `tail`).
  - Generates opposing sinusoidal walk cycles (`query.modified_distance_moved`).
  - Generates head tracking for idle states (`query.target_x_rotation`, `query.target_y_rotation`).
- **Complete Bedrock Behavior Pack Generator**:
  - Generates natural wandering, random stroll, float on water, panic when attacked, and looking at players.
  - Dynamic collision boxes calculated from 3D geometry bounds.
- **1-Click Bedrock Addon Export**:
  - Export **`.mcaddon`** (double-click to install directly into Minecraft Bedrock).
  - Export **`.mcpack`** for Resource Pack and Behavior Pack separately.
  - Export **`.geo.json`** for direct editing in Blockbench.
- **Zero Installation**: Runs 100% in your browser using client-side in-memory extraction (JSZip). No Node.js, Python, or command-line tools required.

---

## Repository Structure

```
java-to-bedrock-mod-converter/
├── src/
│   └── ModelConverter.cs        # Standalone C# CLI Model & Bytecode Converter
├── build.bat                    # Compiles ModelConverter.cs via built-in Windows csc.exe
├── index.html                   # Main Web Application
├── css/
│   └── app.css                  # Minimalist white theme stylesheet
├── js/
│   ├── app.js                   # Application controller & UI events
│   ├── mod-parser.js            # Forge / NeoForge JAR inspector & asset extractor
│   ├── model-converter.js       # Java .class bytecode / .java / GeckoLib model converter
│   ├── bedrock-generator.js     # Resource Pack & Behavior Pack addon generator
│   └── viewport3d.js            # Interactive 3D Canvas visualizer with anim preview
├── lib/
│   └── jszip.min.js             # Bundled offline PKZIP / JAR library
├── LICENSE                      # MIT License
└── README.md                    # Documentation
```

---

## How to Use

### Web Application (Zero Install)
1. Double-click `index.html` to open the app in any modern web browser (Edge, Chrome, Firefox, Brave, Safari).
2. Drag and drop any **Forge** or **NeoForge** mod `.jar` file into the upload dropzone.
3. Browse the detected **Entities**, **Textures**, and **Blocks**.
4. Click **Inspect 3D** on an entity to view its model, inspect bones, and preview walk animations.
5. Configure behavior parameters (Movement Speed, Health, Collision Box).
6. Click **Download .mcaddon** to get a ready-to-play Minecraft Bedrock add-on!

### Command Line Tool (CLI)
Compile using built-in Windows compiler:
```cmd
build.bat
```
Convert any Java entity model (`.java` or `.class`):
```cmd
java2bedrock ModelNewSheep.class sheep.geo.json
```

---

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
