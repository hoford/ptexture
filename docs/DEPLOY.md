# Using generated textures

Two routes: **bake** images, or **emit** source code. For Android `RuntimeShader` and Remote Compose documents see [REMOTE_COMPOSE.md](REMOTE_COMPOSE.md). Generated code has no dependencies. In all cases colours are linear, height is 0..1, and `fw` is the width of a pixel in position units. Pass it: it fades detail that is too fine to sample.

## Baked maps

```
ptexture bake brick_wall --size 1024 --out assets
```

Writes `_albedo.png` (sRGB), `_normal.png`, `_orm.png` (red occlusion, green roughness, blue metalness: the glTF layout), `_height.png` (16-bit), `_emission.png` when used, and `.material.json` describing them. Normals are OpenGL/glTF style, green up. Use `--normal-y down` for DirectX and Unreal. Solid recipes produce 2:1 equirectangular maps.

Row 0 of every image is v = 0, so a map viewed upright in an image viewer is the surface seen from above with +u to the right and +v downward.

### three.js

```js
const tex = (file, srgb) => { const t = new THREE.TextureLoader().load(file); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; return t; };
const orm = tex('assets/brick_wall_orm.png');
const material = new THREE.MeshStandardMaterial({
  map: tex('assets/brick_wall_albedo.png', true),          // the only sRGB map
  normalMap: tex('assets/brick_wall_normal.png'),          // default flipY and normalScale are right
  aoMap: orm, roughnessMap: orm, metalnessMap: orm,        // three.js reads R, G and B respectively
  roughness: 1, metalness: 1,                              // so the maps are used unscaled
});
// tex.repeat.set(n, n) sets how many tiles cross the mesh; add emissiveMap (sRGB) and emissive: 0xffffff when _emission.png exists
```

### Unreal and Unity

- **Unreal:** bake with `--normal-y down`. Import `_orm` and `_height` with sRGB off; `_orm` is already Unreal's occlusion, roughness, metallic packing.
- **Unity:** import `_normal` as a Normal map (as baked, green up). Unity's standard shaders want smoothness, not roughness, and pack it differently, so either sample `_orm` in Shader Graph (smoothness = 1 - G) or repack it.
- **glTF:** the maps are already in glTF's layout.

## GLSL (OpenGL 3.3+, WebGL 2)

```
ptexture emit brick_wall moon --target glsl --out shaders      # one file, shared functions once
```

```glsl
#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 color;
// ... paste textures.glsl here ...
void main() {
  float fw = max(fwidth(v_uv).x, fwidth(v_uv).y);
  PtSurface s = brick_wall_surface(fract(v_uv), fw);
  color = vec4(s.albedo, 1.0);
}
```

`s.normal` is in tangent space with +y along increasing v. For `solid` recipes pass a point on the unit sphere and get an object-space normal. Use `_height()` alone for displacement.

`--params` chooses how recipe parameters appear: `const` (default, edit the file), `uniform` (set at run time), or `inline` (folded into the code, smallest). Add `--minify` to ship.

HLSL and WGSL work the same way (`--target hlsl`, `wgsl`). For Metal, everything is inside a struct: `BrickWall m; PtSurface s = m.brick_wall_surface(uv, fw);`. Integer hashing needs GLSL ES 3.00 or GLSL 1.30. For Android AGSL (and WebGL 1) use `--target agsl`, which hashes with floats: see [REMOTE_COMPOSE.md](REMOTE_COMPOSE.md).

### Recipes with simulation

`coral`, `animal_skin`, `agate` and `mountain_terrain` need a small grid computed first. C++, Java and JavaScript do it themselves. For shaders you can either:

- **run the passes** in `<name>.passes.json`: draw `init`, then `step` the stated number of times, swapping two `rgba32float` targets; or
- **ship the grid**: `ptexture bake coral --grids` writes it as raw little-endian RGBA32F.

Bind the result to the named `_grid` texture. No filtering mode is needed. `test/parity.js` has complete WebGL 2 and WebGPU runners in a few dozen lines.

## C++17

```
ptexture emit brick_wall --target cpp --out include
```

```cpp
#include "brick_wall.h"

pt::BrickWall wall;
wall.age = 0.8f;                               // parameters are fields
std::vector<uint8_t> albedo(1024 * 1024 * 4), normal(albedo.size()), orm(albedo.size());
wall.bake(1024, albedo.data(), normal.data(), orm.data());
pt::Surface s = wall.eval({0.25f, 0.5f}, 1.0f / 1024);   // or one point
```

Header-only. Several generated headers can be included together. `eval` is `const` and safe to call from many threads. Simulated textures need `init()` first, and again after changing parameters.

## Java

```
ptexture emit brick_wall --target java --package com.example.textures --out src/com/example/textures
```

```java
BrickWall wall = new BrickWall();
wall.age = 0.8f;
int[] albedo = new int[1024 * 1024], normal = new int[1024 * 1024], orm = new int[1024 * 1024];
wall.bake(1024, albedo, normal, orm, null);
BufferedImage img = new BufferedImage(1024, 1024, BufferedImage.TYPE_INT_ARGB);
img.setRGB(0, 0, 1024, 1024, albedo, 0, 1024);

wall.eval(0.25f, 0.5f, 1.0f / 1024);           // results are in wall.r, wall.g, wall.b, wall.height, ...
```

`r, g, b` are the **unlit, linear** base colour: on their own they look flat, and relief such as craters hardly shows. For a finished colour to put on screen, light it:

```java
wall.eval(u, v, 1.0f / 512);
int argb = wall.lit(-0.55f, -0.6f, 0.62f);     // light direction: x towards +u, y towards +v, z out of the surface
```

`lit` returns packed sRGB (0xAARRGGBB) with the same lighting as `ptexture preview --flat`. To show the base colour itself, convert it: `BrickWall.argb(BrickWall.srgb(wall.r), BrickWall.srgb(wall.g), BrickWall.srgb(wall.b))`. C++ has `vec3 lit(const Surface&, vec3 light)` with `pt::argb8`, and the JS module `lit(u, v, fw, lx, ly, lz)`. A lit sample costs about three plain ones (the normal needs two more heights), so for a scrolling 2D game fill one tile image per level and draw that.

No allocation per sample, so it is safe in a game loop. Results are fields: give each thread its own `wall.fork()`. On Android, pass the arrays to `Bitmap.createBitmap`.

## JavaScript

`--target js` writes an ES module. The compiler is also a library: `import { evaluate, packMaps, emit, check } from 'ptexture'`.

## Cost

Measured on an Apple M4 Pro for a 1024² bake of `brick_wall`, including normals: C++ (`-O3 -ffast-math`) 0.87 s and Java 1.1 s, both on one thread. The command line uses all cores. Run `ptexture check <recipe>` for your own machine. On a GPU, one full-screen pass over the same tile is the practical way to bake at load time. `src/gallery.html` does this.

A single texture is roughly 10 to 19 KB of source before minifying.

## Over large areas

A tile repeats visibly across a field. Evaluate with `--set domain=plane` (needs runtime code), layer in a second recipe at a different scale, or display the baked tile with [hex-tiling](https://github.com/mmikk/hextile-demo).
