# Minecraft Java ⟷ Bedrock & OptiFine Model Converter

[![CI & Build](https://github.com/cristoparker/java-to-bedrock-mod-converter/actions/workflows/ci.yml/badge.svg)](https://github.com/cristoparker/java-to-bedrock-mod-converter/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Minecraft Versions](https://img.shields.io/badge/Minecraft-Java%20%26%20Bedrock-brightgreen.svg)]()
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Web-orange.svg)]()

A high-performance, standalone tool for converting 3D models between **Minecraft Java Edition** (Mojang mappings, Fabric/Yarn, Forge), **OptiFine Custom Entity Models (CEM)**, and **Minecraft Bedrock Edition Geometry** with 100% mathematical fidelity to [Blockbench](https://github.com/JannisX11/blockbench).

---

## Highlights

- **Exact Blockbench Conversion**: Reverse-engineered directly from Blockbench's source code (`modded_entity.js`, `bedrock.js`, `optifine_jem.js`).
- **Scale, Rotation & UV Preservation**: Every cube origin, dimension, inflation/dilation, and UV offset matches Blockbench down to the coordinate.
- **Zero-Dependency Native CLI**: Native Windows CLI executable (`java2bedrock.exe`) and batch wrapper (`java2bedrock.bat`) with no Node.js or Python runtime required.
- **Interactive Web GUI (`index.html`)**:
  - Drag-and-drop file upload.
  - Real-time side-by-side syntax viewer.
  - Interactive 3D Canvas visualizer with orbit, pan, and zoom controls.
  - One-click copy and download.
- **Bidirectional**: Convert Java Entity / Java Block / OptiFine $\longrightarrow$ Bedrock Geometry, and Bedrock Geometry $\longrightarrow$ Java Entity.

---

## Repository Structure

```
java-to-bedrock-mod-converter/
├── .github/
│   └── workflows/
│       └── ci.yml               # Automated CI, testing & GitHub Pages deployment
├── src/
│   └── ModelConverter.cs        # Core converter engine (C# 5 / .NET 4.0+)
├── build.bat                    # 1-click build script using built-in Windows csc.exe
├── java2bedrock.bat             # Command line launcher (auto-compiles if needed)
├── index.html                   # Standalone Web GUI & 3D visualizer
├── .gitignore                   # Git ignore rules
├── .gitattributes               # Line ending normalization
├── LICENSE                      # MIT License
└── README.md                    # Documentation
```

---

## Quick Start: Command Line (CLI)

### 1. Basic Conversion

Convert a Java entity class into a Bedrock geometry model:

```cmd
java2bedrock custom_model.java custom_model.geo.json
```

Convert a Bedrock geometry model back into a Java entity class:

```cmd
java2bedrock custom_model.geo.json custom_model.java
```

### 2. Auto-extension Mode

If you omit the output filename, the tool will automatically output to the matching extension:

```cmd
# Outputs my_mob.geo.json
java2bedrock my_mob.java

# Outputs custom_entity.geo.json
java2bedrock custom_entity.jem

# Outputs block.geo.json
java2bedrock block.json

# Outputs geometry.my_mob.java
java2bedrock my_mob.geo.json
```

---

## Quick Start: Interactive Web GUI

Open [`index.html`](index.html) directly in any modern browser (Brave, Chrome, Edge, Firefox):

1. **Click "Load Example Model"** in the top bar to inspect a sample model.
2. **Switch to "Interactive 3D Preview"** to orbit, pan, and inspect bones and cubes in 3D.
3. **Drag & Drop** your own `.java`, `.geo.json`, `.jem`, or `.json` file.
4. **Click "Download Converted Model"** or "Copy Output" to save your file.

*(You can also host `index.html` via GitHub Pages with zero configuration!)*

---

## Mathematical Transformations (Blockbench Mapping)

Blockbench models use internal scene coordinates that are transformed during format import and export:

### 1. Bone Pivot Transformation

| Dimension | Java 1.17+ Entity | Bedrock Geometry |
| :--- | :--- | :--- |
| **Root Pivot X** | $X_{\text{java}}$ | $\text{Pivot}_x = X_{\text{java}}$ |
| **Root Pivot Y** | $Y_{\text{java}}$ (Ground is $Y = 24$) | $\text{Pivot}_y = 24 - Y_{\text{java}}$ (Ground is $Y = 0$) |
| **Root Pivot Z** | $Z_{\text{java}}$ | $\text{Pivot}_z = Z_{\text{java}}$ |
| **Child Pivot X** | $X_{\text{child}}$ (relative) | $\text{Pivot}_{\text{parent}, x} + X_{\text{child}}$ (global) |
| **Child Pivot Y** | $Y_{\text{child}}$ (relative) | $\text{Pivot}_{\text{parent}, y} - Y_{\text{child}}$ (global) |
| **Child Pivot Z** | $Z_{\text{child}}$ (relative) | $\text{Pivot}_{\text{parent}, z} + Z_{\text{child}}$ (global) |

### 2. Cube Coordinates & Dimensions

Given a bone with Bedrock pivot $[B_x, B_y, B_z]$ and Java box `addBox(x, y, z, dx, dy, dz)`:

$$\begin{aligned}
\text{Origin}_x &= B_x + x \\
\text{Origin}_y &= B_y - y - dy \\
\text{Origin}_z &= B_z + z \\
\text{Size} &= [dx, dy, dz]
\end{aligned}$$

Conversely, from Bedrock to Java:

$$\begin{aligned}
x &= \text{Origin}_x - B_x \\
y &= B_y - \text{Origin}_y - dy \\
z &= \text{Origin}_z - B_z
\end{aligned}$$

### 3. UV Offset & Dilation

- Java `.texOffs(u, v)` maps directly to Bedrock `"uv": [u, v]`.
- Java `new CubeDeformation(f)` maps directly to Bedrock `"inflate": f`.

---

## Building from Source

To compile the native Windows executable from source:

```cmd
# Runs built-in .NET Framework csc.exe (no SDK installation required)
build.bat
```

This will produce `java2bedrock.exe` in the root folder.

---

## License

This project is licensed under the [MIT License](LICENSE).
