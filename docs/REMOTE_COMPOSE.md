# Remote Compose and AGSL

ptexture surfaces run inside [Remote Compose](https://developer.android.com/jetpack/androidx/releases/compose-remote) documents (`androidx.compose.remote`, and the Kobento players for web, desktop, iOS and microcontrollers) and in any Android `RuntimeShader`.

![The texture lab](img/texture_lab.png)

## Which form

| Form | Command | Use it when | Cost |
|---|---|---|---|
| Shader component | `ptexture emit brick_wall --target rc` | The player has a GPU and AGSL: Android 13+, Kobento web, desktop, iOS. Parameters, light and scroll stay live. | 6 to 13 KB of shader text. 1 to 12 ms for a full 1080 x 1920 frame on a laptop GPU; expect several times that on a phone. |
| Image component | `ptexture emit brick_wall --target rc --image --size 256` | Widgets (the widgets profile has no shaders), software renderers, microcontrollers, or a simulated preset (coral, agate, animal_skin, mountain_terrain). | A PNG inside the document: 50 to 140 KB at 256, 20 to 40 KB at 128. Nothing is live except tile size and scroll. |
| Bare shader | `ptexture emit brick_wall --target agsl` | Your own Compose or View code with `RuntimeShader`. | As the shader component. |

Simulated presets cannot be single-pass shaders, so `--target rc` and `--target agsl` refuse them and name the image form.

## The component

Each `.rc.json` is a complete document that also carries a reusable component named after the recipe: `brick_wall` gives `BrickWallSurface`. To use it in your own document, copy its entry from `components` (and, for the image form, its entry in `resources.bitmaps`), then call it wherever a box could go:

```json
{ "box": { "modifiers": [{ "size": 200 }, { "clip": { "roundedRect": 16 } }],
           "children": [{ "BrickWallSurface": { "age": 0.8, "tile": 160 } }] } }
```

A complete screen with a surface behind text (this exact document was converted and run in the Kobento web player):

```json
{ "header": { "apiLevel": 7, "width": 360, "height": 640, "profiles": 513, "contentDescription": "Settings" },
  "components": { "AshlarSurface": "…copied from ashlar.rc.json…" },
  "root": { "box": { "modifiers": ["fillMaxSize"], "children": [
    { "AshlarSurface": { "tile": 240, "wear": 0.3 } },
    { "column": { "modifiers": ["fillMaxSize", { "padding": 24 }, { "spacedBy": 20 }], "children": [
      { "text": { "value": "Settings", "fontSize": 22, "color": "#FFE0A458" } },
      { "text": { "value": "Account", "fontSize": 16, "color": "#FFFFFFFF" } } ] } } ] } } }
```

Children of a box are drawn in order, so the surface comes first and the text after it. Colours in a document are `#AARRGGBB`.

It fills its parent. Every numeric parameter of the recipe is a parameter of the component, plus:

| Parameter | Meaning | Default |
|---|---|---|
| `tile` | width of one repeat in dp (flat view) | 240 |
| `scrollX`, `scrollY` | offset in dp (flat view); bind to a scroll position or `accelX()` for parallax | 0 |
| `view` | flat surfaces: 0 flat and edge to edge, 1 wrapped on a sphere, 2 a wall seen at an angle | 0 |
| `lightX`, `lightY`, `lightZ` | direction to the light: x right, y down, z to the viewer | -0.55, -0.6, 0.62 |
| `turn`, `tilt` | rotation in turns of a globe, or of the sphere and wall views | 0 |
| `time` | seconds, on animated recipes (lava, water); the generated document passes `continuousSec()` | 0 |

Values may be numbers, `@variables` or expressions. The standalone document exports each recipe parameter as a host variable (`age`, `mortar`, `tile`), so an app can set them by name.

Colours are fixed when the document is generated: change them with `--set brick="#7a4a30"` and emit again.

**Sliders.** A library Slider rebinds its variable from its position in the document onward, so anything that should follow the drag live must come *after* the slider in the tree. The texture lab puts its preview last in a root box and positions it at the top for this reason.

Convert the JSON with Kobento (`convert` in the Kobento MCP tools, or `json2rc`). Converted shader documents fit the `androidx` profile; image documents also fit `widgets`.

## Seeing what it will look like

Without a player, this shows the screen as the shader component will draw it, with sample text and its contrast:

```
ptexture preview ashlar --set stone="#4a4d57" --hash float --screen 360x640 --tile 240 --text "#ffffff" --out /tmp/screen.png
```

It uses the same lighting as the component at its default light, and matched the Kobento web player's render of the document above. To render the real document, convert it with the Kobento tools (`convert` with `looks` and `sizes` returns pictures); nothing in this repository renders `.rc.json`.

AGSL has no integer operations, so these targets hash with floats instead. The texture is as random and tiles the same way, but it is a different instance from the one the other targets draw: bricks chip in different places. To preview or check exactly what Remote Compose shows:

```
ptexture preview brick_wall --hash float --out /tmp/p.png
ptexture check brick_wall --hash float
```

C++, Java and JS can produce the same instance (`emit(recipe, 'java', { hash: 'float' })` from the library), which the tests use to compare AGSL with the reference.

## The texture lab

```
ptexture lab --out rc                                  # every preset
ptexture lab brick_wall marble my_recipe.json --out rc # your own choice
```

writes `texture_lab.rc.json`, the Remote Compose counterpart of the WebGL gallery: a picker with a thumbnail of every material, the chosen one drawn live **flat, on a sphere or as a wall**, Turn and Animate switches, drag on the picture to turn it, a slider for each parameter, tile size, light direction, and the `ptexture emit` command for the current settings. It adapts from a phone (preview on top) to a wide window (preview beside the controls).

![Wall view in a wide window](img/texture_lab_wide.png)

The four simulated presets are in it as baked pictures, flat only. With all 46 presets the document is about 1 MB (42 shaders, 4 pictures, 46 thumbnails); name fewer for a smaller one. It uses the Kobento library Slider, Tabs and Chip, so convert it with the Kobento tools. A converted copy is in `rc/texture_lab.rc`.

Differences from the WebGL gallery: the wall has no parallax relief, there is no reset button, and switching Turn off returns the sphere to where it started.

## Bare AGSL

```kotlin
val shader = RuntimeShader(resources.openRawResource(R.raw.brick_wall).bufferedReader().readText())
shader.setFloatUniform("pt_tile", 240f * density)          // pixels across one repeat
shader.setFloatUniform("pt_offset", 0f, 0f)                // scroll in pixels
shader.setFloatUniform("pt_light", -0.55f, -0.6f, 0.62f)
Box(Modifier.fillMaxSize().drawBehind { drawRect(ShaderBrush(shader)) })
```

For the sphere and wall views also set `pt_view` (1 or 2), `pt_size` (width and height in pixels) and `pt_turn` (turn and tilt, in turns); outside the shape the result is transparent. A globe takes `pt_size`, `pt_turn` and `pt_light`. With `--params uniform` each numeric parameter becomes a uniform named `<recipe>_<param>`, for example `brick_wall_age`. To supply your own `main`, call `emit(recipe, 'agsl', { main: false })` from the library and use `<recipe>_surface(uv, fw)` and `<recipe>_normal(uv, fw)` as in the other shader targets.

## Limits

- No simulated presets as shaders (see above).
- A shader this size is slow on a software renderer: Kobento's server-side renderer takes about 5 s for 128 x 128. Use the image form there, and render small when checking a shader document remotely.
- Float hashing repeats every 4,091 cells of a noise lattice. No preset comes near that.
- The output is generated for GLSL ES 1.00 rules, which is stricter than Skia requires, so it also passes WebGL 1 and the Kobento web player's converter. Never edit it by hand; change the recipe or the printer.
