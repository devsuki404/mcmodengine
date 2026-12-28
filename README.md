# Mod Converter: Java mods to Bedrock add-ons

[![CI](https://github.com/devsuki404/mcmodengine/actions/workflows/ci.yml/badge.svg)](https://github.com/devsuki404/mcmodengine/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Convert Minecraft Java Edition mods (Forge, NeoForge, Fabric, Quilt) into Bedrock Edition add-ons, right in the browser. Drop a `.jar`, pick what to convert, and download one `.mcaddon` with a resource pack and a behavior pack. Nothing is uploaded; it is a static site with no server.

The page counts how it is used (page opened, mod opened, add-on built, file downloaded, error) for mcaddon.net, see `js/track.js`. Only the event name is sent: no cookies, nothing about the mod or the visitor. Locally nothing is sent.

## What gets converted

| Java | Bedrock |
| --- | --- |
| Mobs and other entities, read by running the mod's own registration code in a small sandbox (names and files are used when that fails) | Client entity, geometry, animations, controllers, render controller, server entity, spawn egg, spawn rule |
| GeckoLib, Citadel, Tabula and Java model classes (Minecraft 1.12 and newer) | `geometry.<namespace>.<id>` |
| GeckoLib files and controllers, `AnimationDefinition` keyframes, animations written in model code | Bedrock animations and animation controllers, with Molang expressions |
| Situations the mod has no animation for | One of 80 presets that fit themselves to the bones of the model |
| Skins and glow layers | `minecraft:variant` and extra render controllers |
| Attributes and AI goals | Health, damage, speed and the closest Bedrock behaviors: attacking, taming, breeding, flying, swimming, fleeing |
| Items (food, tools, armor, 3D items) | Items with icons, attachables, durability, damage, food values |
| Blocks from blockstates | Blocks with states and custom shapes: stairs, slabs, doors, fences, crops, lamps |
| Crafting, smelting, stonecutting and smithing recipes, loot tables | Bedrock recipes and loot tables |
| Sounds and all languages of the mod | Sound definitions and `.lang` files |

Every identifier, texture path and atlas key is namespaced so converted content never overwrites vanilla files.

Java code can't run on Bedrock. Custom abilities, GUIs, dimensions and world generation are not converted. Mobs without a model or texture get a stand-in. The **Report** tab lists everything that needs attention.

## Use it

Use it on **[mcaddon.net/mod-converter](https://mcaddon.net/mod-converter/)** (the GitHub Pages address leads there; downloading needs a free account), or run it locally:

```powershell
python -m http.server 8765
```

Then open http://localhost:8765. Opening `index.html` straight from disk also works, but the mod is then read on the main thread instead of in a Web Worker.

1. Drop a mod `.jar` on the page.
2. Check the **Mobs**, **Items** and **Blocks** tabs. Untick what you don't want.
3. Click a picture to open the editor: a live 3D preview of the converted files, animation presets with speed and strength, behavior, look, spawn egg colors and biomes. It can also save a picture or a video.
4. **Customize the whole add-on** has the icon, version, multipliers for health, damage, speed and spawning, and switches for recipes, loot and sounds. Changes are kept in the browser and can be saved as a file.
5. Press **Convert to .mcaddon**.
6. Open the `.mcaddon` to import it into Minecraft and turn on the behavior pack in your world.

## Hosting

The site is plain static files: `index.html`, `css/`, `js/`, `lib/` and `assets/`. Copy them to any static host. The CI workflow can publish them to GitHub Pages after the tests pass: set Pages to source "GitHub Actions" in the repository settings (private repositories need a paid plan for Pages), then add the Actions variable `DEPLOY_PAGES` with the value `true`.

## Development

```
index.html               page markup
css/app.css              styles (same visual language as mcaddon.net)

The page
js/app.js                upload, cards, add-on settings, report, download
js/editor.js             the window for one mob, item or block
js/viewer.js             WebGL stage of the editor
js/actor.js              plays the converted files the way the game does; also draws the card pictures

Reading a mod (in a Web Worker)
js/mod-loader.js         starts the worker js/parser-worker.js, or reads on the page without one
js/mod-parser.js         metadata, names, textures, models, catalog of entities, items and blocks
js/java-*.js             Java bytecode interpreter, Minecraft stand-ins, goals, spawns, items, models
js/mod-code.js           runs the mod's code and joins the result with the files
js/mod-data.js           recipes, loot, sounds, languages; the finished mod object
js/file-rig.js           GeckoLib / Bedrock model and animation files
js/model-converter.js    older readers for models and animations, used when the code can't be run
js/behavior-analyzer.js  goals from bytecode without running it

Writing the add-on
js/bedrock-generator.js  project (single parts for the preview) and generateAddon (the .mcaddon); lists all options
js/bedrock-entity.js     model, animations, controllers and render controllers
js/animation-presets.js  the presets
js/bedrock-mob.js        behavior and spawn rules
js/bedrock-items.js, js/bedrock-blocks.js, js/block-models.js, js/bedrock-data.js, js/bedrock-ids.js
js/mesh.js, js/png.js, js/pack-art.js, js/molang.js, js/bone-math.js   helpers

tests/                   Node tests: synthetic fixture mod, end-to-end generation, structural validator
src/ModelConverter.cs    older standalone C# model converter (not used by the web app)
```

Run the tests (Node 18 or newer):

```powershell
npm test
```

The tests convert a small synthetic mod and `tests/fixtures/modern-mod.jar` (compiled from `tests/fixtures/build-modern-mod.js`), try every animation preset, and check the results with `tests/validate.js`, which looks for broken references between files (geometry, textures, animations, controllers, atlases, recipes, loot, spawn rules, lang). To also test real mods from your disk:

```powershell
$env:MOD_JARS="C:\mods\alexsmobs.jar;C:\mods\othermod.jar"; npm test
```

You can validate any unpacked add-on too: `node tests/validate.js <folder with *_RP and *_BP>`.

## License

MIT. Converting a mod does not change its license: check it before you share a converted pack.
