# Mod Converter: Java mods to Bedrock add-ons

[![CI](https://github.com/devsuki404/mcmodengine/actions/workflows/ci.yml/badge.svg)](https://github.com/devsuki404/mcmodengine/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Convert Minecraft Java Edition mods (Forge, NeoForge, Fabric, Quilt) into Bedrock Edition add-ons, right in the browser. Drop a `.jar`, pick what to convert, and download one `.mcaddon` with a resource pack and a behavior pack. Nothing is uploaded; it is a static site with no server.

The page counts how it is used (page opened, mod opened, add-on built, file downloaded, error) for mcaddon.net, see `js/track.js`. Only the event name is sent: no cookies, nothing about the mod or the visitor. Locally nothing is sent.

## What gets converted

| Java | Bedrock |
| --- | --- |
| Entities from the mod's registry (lang keys, spawn eggs) | Client entity, geometry, animations, controllers, render controller, server entity, spawn egg, spawn rule |
| GeckoLib / Bedrock `.geo.json`, compiled Java models (`.class`), Java model sources | `geometry.<namespace>.<id>` (1.12.0 format) |
| GeckoLib and Java `AnimationDefinition` animations | Bedrock animations, plus generated walk/idle when there are none |
| Texture variants (`fox_1.png`, `fox_2.png`) | `minecraft:variant` with a per-entity render controller |
| AI goals from bytecode | The closest vanilla Bedrock behaviors (unsupported ones are dropped and reported) |
| Items (food, tools, armor, bows, shields, throwables) | 1.21 items with icons, attachables for 3D items |
| Blocks from blockstates (full cubes and custom shapes) | 1.21 blocks with per-face textures, geometry, loot |
| Shaped, shapeless, smelting, stonecutting and smithing recipes | Bedrock recipes (tags mapped, unknown items skipped) |
| Entity and block loot tables | Bedrock loot tables |

Every identifier, texture path and atlas key is namespaced so converted content never overwrites vanilla files.

Java code can't run on Bedrock. Custom abilities, GUIs, dimensions and world generation are not converted. Mobs without a model get a simple placeholder model, and mobs without a texture get a placeholder texture. The **Report** tab lists everything that needs attention.

## Use it

Use it on **[mcaddon.net/mod-converter](https://mcaddon.net/mod-converter/)** (the GitHub Pages address leads there; downloading needs a free account), or run it locally:

```powershell
python -m http.server 8765
```

Then open http://localhost:8765. Opening `index.html` straight from disk also works, but parsing then runs on the main thread instead of in a Web Worker.

1. Drop a mod `.jar` on the page.
2. Check the **Mobs**, **Items** and **Blocks** tabs. Everything is selected; click a card to leave it out, or **3D** to preview its model.
3. Set the add-on name and namespace if you want, then press **Convert to .mcaddon**.
4. Open the `.mcaddon` to import it into Minecraft and turn on the behavior pack in your world.

## Hosting

The site is plain static files: `index.html`, `css/`, `js/`, `lib/` and `assets/`. Copy them to any static host. The CI workflow can publish them to GitHub Pages after the tests pass: set Pages to source "GitHub Actions" in the repository settings (private repositories need a paid plan for Pages), then add the Actions variable `DEPLOY_PAGES` with the value `true`.

## Development

```
index.html               page markup
css/app.css              styles (same visual language as mcaddon.net)
js/app.js                UI controller
js/mod-parser.js         reads the jar: metadata, lang, textures, models, entity catalog, items, blocks
js/parser-worker.js      runs the parser in a Web Worker
js/model-converter.js    Java bytecode / source / GeckoLib models and animations to Bedrock
js/behavior-analyzer.js  maps Java AI goals to Bedrock behavior components
js/bedrock-generator.js  writes the resource pack, behavior pack and .mcaddon
js/viewport3d.js         canvas 3D preview
tests/                   Node tests: synthetic fixture mod, end-to-end generation, structural validator
src/ModelConverter.cs    older standalone C# model converter (not used by the web app)
```

Run the tests (Node 18 or newer):

```powershell
npm test
```

The tests build a small synthetic mod in memory, convert it and check the result with `tests/validate.js`, which looks for broken references between files (geometry, textures, animations, controllers, atlases, recipes, loot, spawn rules, lang). To also test real mods from your disk:

```powershell
$env:MOD_JARS="C:\mods\alexsmobs.jar;C:\mods\othermod.jar"; npm test
```

You can validate any unpacked add-on too: `node tests/validate.js <folder with *_RP and *_BP>`.

## License

MIT. Converting a mod does not change its license: check it before you share a converted pack.
