# ptexture

Procedural surfaces for games and applications. Pick techniques, parameters and layers in a small JSON recipe, then get PBR maps, compact dependency-free source for **GLSL, HLSL, WGSL, Metal, AGSL, C++, Java** or **JavaScript**, or a **Remote Compose** component.

![46 preset materials](docs/img/presets.jpg)

Try them in a browser: [WebGL gallery](https://hoford.github.io/ptexture/gallery/) · [Remote Compose texture lab](https://hoford.github.io/ptexture/lab/)

```
node bin/ptexture.js find "mossy castle wall"                     # which of the 46 presets suits a need
node bin/ptexture.js preview moon --out moon.png                  # look
node bin/ptexture.js bake brick_wall --set age=0.8 --out assets   # images
node bin/ptexture.js emit brick_wall --target java --out src      # code
node bin/ptexture.js emit brick_wall --target rc --out rc         # Remote Compose component
node bin/ptexture.js lab --out rc                                 # Remote Compose app with sliders
npm run gallery && open gallery/index.html                        # interactive viewer
```

Needs Node 18 or later and nothing else. `npm link` installs the `ptexture` command.

## Why one compiler instead of seven libraries

Each technique is written once, in a small typed subset of GLSL, and printed into every language. All randomness is integer hashing, so results agree. The tests evaluate every preset in C++, Java, WebGL 2 and WebGPU at 2,304 points and compare them with the reference. AGSL and Remote Compose have no integers, so they use a float-only hash; that variant is compared the same way in C++, Java and under WebGL 1 rules. HLSL and Metal output has been compiled but not compared numerically.

Emitted code contains only the functions a recipe uses.

## Documentation

- [Survey of techniques](docs/SURVEY.md): what exists, from Turing and Perlin to 2026, and when to use each
- [Guide for agents](AGENTS.md): the shortest path from "I need a wall" to a finished surface
- [Recipe reference](docs/RECIPES.md)
- [Deployment](docs/DEPLOY.md): snippets for each target, costs, limits
- [Remote Compose and AGSL](docs/REMOTE_COMPOSE.md): shader and image components, the texture lab

## Limits

Tiles repeat; patterns such as brick are 2D only; simulated textures need extra passes or a baked grid in shaders; Android AGSL and Remote Compose draw a different (float-hashed) instance of each texture, and cannot run simulated presets as shaders. Details in [Deployment](docs/DEPLOY.md) and the survey's [list of omissions](docs/SURVEY.md#13-what-this-library-leaves-out).
