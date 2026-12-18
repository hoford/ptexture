# Guide for agents

ptexture turns a short JSON recipe into a realistic surface, as PBR images, as self-contained source code for shaders, C++ or Java, or as a Remote Compose component. No dependencies: run `node bin/ptexture.js` (written `ptexture` below).

## Adding a surface to an application

1. **Find a preset.** `ptexture find "mossy castle wall"` ranks the presets for a need and shows each one's parameters and the forms it can be delivered in. `ptexture list` shows all of them; `ptexture describe brick_wall` gives detail.
2. **Adjust it.** `--set age=0.8 --set brick="#7a4a30"`. A dotted path reaches anything: `--set nodes.bricks.rows=16`. `--seed 7` gives a sibling.
3. **Look at it.** `ptexture preview brick_wall --set age=0.8 --out /tmp/p.png`, then view the image. Judge it by eye; numbers cannot tell you it looks wrong. Ask the picture the question you have:
   - What does a parameter do? `--sweep age` draws five values side by side. Which seed? `--seeds 1..12`.
   - Does it repeat? `--repeat 3`. Is it readable under text on a phone? `--screen 360x640 --tile 240 --text "#ffffff"` prints the contrast.
   - Why does it look wrong? `--channels` shows albedo, height, normal, roughness, metallic and occlusion separately.
   - Does it match the palette? Every preview and `ptexture check` print the colour as shown; every colour in a preset is a parameter you can `--set`.
4. **Deliver it.**
   - Images: `ptexture bake brick_wall --size 1024 --out assets`
   - Code: `ptexture emit brick_wall --target glsl|hlsl|wgsl|msl|agsl|cpp|java|js --out src`. In Java, C++ and JS, `r, g, b` is the unlit base colour; call `lit(...)` for a finished one.
   - Remote Compose: `ptexture emit brick_wall --target rc --out rc` (add `--image` for widgets and software renderers)

Integration snippets for each target are in `docs/DEPLOY.md`; Remote Compose and Android AGSL are in `docs/REMOTE_COMPOSE.md`.

## Fitting the surface to the need

Decide these four things before generating anything. Each has a wrong default that looks fine in a preview and bad in the app.

| Question | How to decide |
|---|---|
| **Which form?** | Images: a 3D engine, a static background, or anywhere the surface is drawn once. Code or shader: it must animate, respond to parameters at run time, stay sharp at any zoom, or the download must be small (a shader is about 10 KB, a 1024 map set several MB). Remote Compose shader: an Android 13+ or Kobento player with a GPU. Remote Compose image: a widget, a watch, a microcontroller. |
| **How big is one repeat?** | A tile is one repeat of the pattern: brick_wall is about 8 bricks wide, so on a phone screen 200 to 300 dp per tile reads as a wall and 80 dp as a distant one. In 3D, set UV scale so features have their real size. If the repeat is noticeable, enlarge the tile or raise the recipe's counts (`--set nodes.bricks.cols=16`) rather than shrinking it. |
| **What must sit on top?** | Text and controls need calm, low-contrast ground. Lower the busy parameters (`age`, `wear`, `moss`), darken or lighten with the colour parameters, and check contrast against the text colour in the preview. Dim the light (`lightZ` up, `lightX`/`lightY` towards 0) to flatten relief under text. |
| **Does it match its neighbours?** | Use one light direction for every surface on screen. Take colours from the app's palette with `--set`; most presets expose their main colour. Use `--seed` to make siblings that are clearly the same material but not copies. |

Then preview with the settings you will ship, at the size it will be seen, and look. For Remote Compose and AGSL add `--hash float` to preview the exact instance those targets draw.

To explore parameters by hand, `ptexture lab` writes a Remote Compose app showing every preset flat, on a sphere or as a wall, with a slider per parameter (`rc/texture_lab.rc`); `npm run gallery` writes a WebGL one.

## Making a new material

Start from the nearest preset with `"extends"`, or combine presets with `"use"`. Write from nothing only when neither fits. Format, recolouring and a table of wear and patina masks: `docs/RECIPES.md`. Which technique suits which surface: `docs/SURVEY.md`, section 1.

```json
{ "extends": "cobblestone", "name": "icy_cobbles", "params": { "wet": 0.5, "stone": "#6f7880" },
  "layers": [{ "name": "snow", "use": "snow", "mask": "smoothstep(0.45, 0.25, below.height)", "height": "below.height + 0.1" }] }
```

Build in this order, previewing at each step:

1. **Structure**: the main pattern as `height`. Set `relief` to a believable depth.
2. **Break regularity**: warp `uv` by about 0.002 to 0.01; use `.id` to vary height and colour per unit.
3. **Colour** from the same nodes as height, so they agree. Vary brightness more than hue.
4. **Roughness** variation. Uniform roughness is the commonest reason a surface looks like plastic.
5. **History**: dirt where `below.height` is low, wear where it is high, streaks downward.

Then run `ptexture check recipe.json`. It exits 2 with specific warnings for seams, clipped or flat height, implausible albedo and excessive steepness. Fix them or know why not.

## Things that go wrong

| Symptom | Cause |
|---|---|
| Visible seam | Non-integer `scale`, `rotate()`, odd `rows` on an alternating pattern |
| Looks like plastic | Constant roughness, or colour unrelated to height |
| Looks noisy up close | Relief too high for fine detail; lower its weight in `height`, not `relief` |
| Flat | Relief too low, or height built only from low frequencies |
| Metal looks black | `albedo` is the reflectance of a metal; keep it above 0.3 |
| Colour does not match the hex you set | A colour parameter is a base colour before variation and light; read the shown colour from `check` and adjust |
| Drawing `r, g, b` from generated code looks flat | It is unlit; use `lit()` (see `docs/DEPLOY.md`) |
| Normals inverted in Unreal or DirectX | Bake with `--normal-y down` |
| `emit --target rc` or `agsl` refuses a preset | It uses a simulation; add `--image` (rc) or bake images |
| Remote Compose surface differs in detail from the baked one | Expected: those targets hash with floats. Preview with `--hash float` |
| Slider does not move the surface live | The surface must come after the slider in the document; see `docs/REMOTE_COMPOSE.md` |

Errors name the recipe, the node and usually the correction. `ptexture list --nodes --json` is the full machine-readable catalogue.

## Working on this repository

- `src/lang.js` kernel language; `src/emit/` printers; `src/compile.js` recipe to program; `src/codegen.js` file wrappers; `src/nodes/` techniques; `src/rc.js` and `src/rcapp.js` Remote Compose image form and the lab; `src/find.js` the chooser; `presets/` recipes.
- `npm test` runs everything, including cross-language comparison (needs clang++, a JDK and Chrome; missing ones are skipped).
- Never hand-edit generated code to fix a bug, and never write a technique separately for one language. Fix the kernel or the printer, so all targets stay identical.
- After changing presets, run `npm run gallery` and look, and `npm run lab` to refresh `rc/texture_lab.rc.json` (convert it with Kobento to refresh the `.rc`).
