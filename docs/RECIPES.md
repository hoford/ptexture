# Recipe reference

A recipe is a JSON file describing one surface. Position goes in; height, colour, roughness, metalness, occlusion and emission come out. Normals are derived from height.

```json
{
  "name": "mossy_brick",
  "description": "Old brick with moss in the joints",
  "relief": 0.025,
  "params": { "moss": { "value": 0.6, "min": 0, "max": 1, "doc": "moss cover" } },
  "nodes": {
    "patch": { "type": "fbm", "scale": 3, "octaves": 5 },
    "damp": "smoothstep(0.4, 0.7, patch)"
  },
  "base": { "use": "brick_wall", "with": { "age": 0.8 } },
  "layers": [
    { "name": "moss", "use": "moss", "mask": "moss*damp*smoothstep(0.6, 0.3, below.height)", "height": "below.height + 0.05" }
  ]
}
```

## Top-level keys

| Key | Meaning |
|---|---|
| `name` | Used for file, class and function names. Letters, digits, single underscores. |
| `domain` | `tile` (default): position is `uv`, repeats over 0..1. `plane`: `uv`, never repeats. `solid`: position is `p`, a 3D point on or near the unit sphere, for planets. |
| `relief` | Height of the surface from 0 to 1, as a fraction of tile width (or sphere radius). Sets how strong normals are. Brick 0.02, gravel 0.08, polished stone 0.001. |
| `size` | Informational: real width of a tile in metres. |
| `seed` | Any number. Changes every random choice. |
| `params` | Controls exposed to whoever uses the texture. Numbers, or `"#rrggbb"` colours. They become struct fields, uniforms or constants in generated code. A parameter called `time` gets an Animate button in the gallery. |
| `nodes` | Named techniques and expressions, in any order. |
| `base`, `layers` | The output, below. |
| `extends` | Start from another recipe. `params` and `nodes` merge by key, `base` by channel (give only the channels you change), layers by name. A node given with a `type` replaces the parent's; without one it only changes the options you list. |

## Nodes

`{ "type": "<technique>", ... }` runs a technique. `ptexture list --nodes` lists them and `ptexture describe <node>` gives parameters, ranges and channels. Any parameter can be a number, an `[x, y]` pair, or an expression using parameters and other nodes. Options such as `"mode": "ridged"` must be literal.

A plain string or number is an expression: `"mask": "a*b"`.

Every node also takes `uv` (or `p`), the position to evaluate at. This is how warping works: `"uv": "uv + 0.02*w"`.

## Expressions

- Arithmetic, comparisons, `cond ? a : b`, and swizzles such as `v.xy`.
- `#aa5533` is a colour, converted from sRGB to linear. Colours are `vec3`.
- A node name means its first channel. `bricks.id` picks another.
- Built in: `sin cos tan exp log pow sqrt floor ceil fract abs sign min max mix clamp step smoothstep length dot distance normalize cross atan2`, and `PI`, `TAU`.
- Helpers such as `remap`, `smin`, `ridge`, `hue`, `overlay`, `rand`: see `ptexture list --functions`.
- `rand(x.id)` gives a second independent random value per brick, stone or cell.

## Layers

`base` sets the starting surface. Each layer then composites over what is below it.

| Key | Meaning |
|---|---|
| `mask` | Where the layer applies, 0..1. Default 1. |
| `opacity` | Multiplies the mask. |
| `height`, `albedo`, `roughness`, `metallic`, `ao`, `emission` | Omitted channels leave the surface below unchanged. |
| `mode` | How height combines: `mix` (default), `add`, `max`, `min`. |
| `blend` | How albedo combines: `mix` (default), `multiply`, `overlay`, `screen`, `add`. |
| `heightBlend` | Softness, e.g. `0.1`. Lets the taller material win where layers meet. |
| `use`, `with`, `uv`, `seed` | Take channels from another recipe, setting its parameters. `uv` repositions it; multiply only by whole numbers to keep tiling. |

Inside a layer, `below.height`, `below.albedo` and so on read the surface so far, and `mask` is the final mask.

## Recolouring

Every colour in a preset is a parameter: `ptexture describe ashlar` lists `stone`, `mortar` and `grime_color`, and `--set mortar="#2b2d33"` changes one. A colour parameter is the *base* colour of that ingredient, before variation and lighting, so the picture is not that exact colour. `ptexture check` prints the mean base colour as an sRGB hex and what it shows as once lit; adjust the parameter and compare until it matches your palette.

## Wear, dirt and patina

History goes where the shape says it should. These masks are the usual starting points; put them in a layer's `mask` and tune the two thresholds by looking.

| Effect | Mask | Why |
|---|---|---|
| Dirt in recesses | `smoothstep(0.45, 0.25, below.height)` | low places collect it |
| Rubbed high spots | `smoothstep(0.6, 0.8, below.height)` | high places are touched |
| Worn edges of bricks, panels, cells | `1.0 - smoothstep(0.0, 0.15, b.edge)` (use the node's edge or `h` channel) | edges chip first |
| Blotchy coverage (moss, rust, verdigris) | `smoothstep(0.45, 0.6, big + 0.3*(fine - 0.5))` with `big` an fbm at scale 2 to 4 and `fine` at 16 or more | large shapes with a ragged border |
| Streaks running down | an fbm with `"scale": [24, 2]` (stretched along v), multiplied into the mask | water runs downward |
| Halo around a patch | `smoothstep(a - 0.1, a, n) - smoothstep(a, a + 0.02, n)` | stains spread beyond their source |

Give the layer its own `roughness`, and `metallic` where bare metal shows: a change of material that only changes colour looks painted on. Add a little `height` (`"below.height + 0.02"`, `"mode": "max"`) when the layer has thickness.

**Continuous boards or strips.** The `brick` node always has end joints. For boards that run the full length, feed it a constant along the board: `"uv": "vec2(0.5, uv.x)"` gives vertical boards with no joints.

**Bigger craters.** Halving `scale` on `craters` doubles their width but not their depth, so they look shallower: double `depth` as well. With `scale` 1 the largest size has one cell, so whether there is a big crater at all depends on the seed; look at `ptexture preview --seeds 1..12` and choose.

## Keeping it tileable

Whole-number `scale`s tile exactly. Counts that alternate (brick `rows`, `scales` rows) must be even. Displace `uv` only by nodes that tile, such as `warp`. `rotate()` breaks tiling except in quarter turns. The compiler warns about the first two, and `ptexture check` measures the seam.

Pattern nodes return per-unit ids, so `"phase": "floor(b.id*97.0)"` on a `wood` node gives every plank its own grain.

## Adding a technique

Add an entry to a file in `src/nodes/` with its documentation, parameters, channels and one kernel. The kernel language is a GLSL subset. Its rules are at the top of `src/lang.js`, and the compiler explains violations. Kernel parameters bind by name; `p`, `seed`, `fw` and `tile` are supplied for you. Every target, the CLI, the docs and the tests pick the node up automatically. For a neighbour-based simulation, provide `init` and `step` kernels as in `src/nodes/sim.js`.
