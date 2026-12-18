# Procedural texture generation: a survey

What techniques exist, what each is good for, and how each can be deployed. Written to support choosing, so every section ends in a practical judgement. Techniques marked with a thumbnail are implemented in this library under the name shown.

**Contents:** [Choosing](#1-choosing-a-technique) · [Foundations](#2-foundations) · [Noise](#3-noise) · [Fractals and warping](#4-fractals-and-domain-warping) · [Patterns](#5-regular-and-structured-patterns) · [Simulation](#6-simulation) · [Erosion and planets](#7-terrain-erosion-and-planetary-surfaces) · [Weathering and layering](#8-weathering-and-layering) · [By example](#9-synthesis-from-examples) · [Learned](#10-learned-and-generative-methods) · [Engineering](#11-engineering-concerns) · [Systems](#12-existing-systems) · [Gaps](#13-what-this-library-leaves-out) · [References](#14-references)

## 1. Choosing a technique

One property decides most of it: **can the value at a point be computed from that point alone?**

| Class | How it is evaluated | Deploys as | Cost | Examples |
|---|---|---|---|---|
| Implicit | A function of position | Shader, C++, Java, any resolution, no memory | Per sample | Noise, fbm, bricks, Voronoi, craters |
| Simulated | Neighbours interact over many steps | Run once into a grid, then sample | Up front | Reaction-diffusion, erosion |
| Example-based | Statistics or patches of a source image | Precomputed image or tables | Up front, plus source data | Quilting, tiling and blending |
| Learned | Neural network | Usually baked images | Model and GPU | Diffusion, neural cellular automata |

A second question is **what structure does the surface have?**

| You see | Start with |
|---|---|
| Irregular, no features (dust, clouds, stain masks) | fbm over gradient noise |
| Creases, ridges, veins | Ridged or billow fbm, or a thin band of warped noise |
| Cells, plates, stones | Voronoi with true edge distance |
| Parallel but imperfect waves (sand, fingerprints, brushed metal) | Phasor, Gabor, or strongly stretched noise |
| Repeating units (brick, tile, cloth) | A lattice pattern, then small warps and per-unit randomness |
| Organic spots and labyrinths | Reaction-diffusion |
| Branching valleys | Erosion |
| Many separate objects (gravel, grass, rivets, craters) | Scattering with overlap |
| Anything old | All of the above, combined through masks |

The last row matters most. Realism rarely comes from a better noise. It comes from several simple layers whose masks agree with each other: dirt sits where height is low, paint wears where edges are exposed.

## 2. Foundations

**Solid and procedural texturing.** Perlin and Peachey independently proposed, in 1985, defining colour as a function of 3D position, as if the object were carved from the material [1, 2]. This removes UV seams and distortion, which is still the reason to use a 3D domain for planets and carved objects. *Texturing and Modeling: A Procedural Approach* by Ebert et al. [3] remains the standard book.

**Hashing.** Implicit techniques need a random value for any lattice cell without storing one. The classic `fract(sin(dot(p, k)) * 43758.5)` depends on the precision of `sin`, so it differs between GPUs and breaks down far from the origin. Integer hashes do not. Jarzynski and Olano [4] † measured quality against speed, and PCG-style permutations lie on the best trade-off curve. This library uses only integer hashing, which is what lets the same texture come out of Java, C++ and a shader.

**Spectrum and statistics.** A noise is characterised by its power spectrum (which frequencies) and its amplitude distribution (which values). Lagae et al. [5] † give the standard survey and these definitions. A *band-limited* noise has no energy above a known frequency, so it can be faded out before it aliases.

## 3. Noise

| | Technique | Idea | Use it for | Watch out for |
|---|---|---|---|---|
| ![](img/nodes/noise.png) | **Lattice noise** `noise` | Value noise interpolates random values; gradient (Perlin) noise interpolates random slopes [1, 6]; simplex noise sums kernels on a triangular grid [7, 8] † | The base of nearly everything | Value noise looks blocky. Perlin noise is zero at every lattice point and shows faint axis alignment. |
| ![](img/nodes/worley.png) | **Cellular (Worley)** `worley` | Distance to the nearest random points, F1 and F2 [9] † | Pits, bubbles, crystals, scales | F2−F1 is *not* the distance to the cell border, so joints vary in width |
| ![](img/nodes/voronoi.png) | **Voronoi edges** `voronoi` | A second pass measures the true distance to each perpendicular bisector | Stones, mud, leather: anything with even joints | Twice the cost of F1 |
| ![](img/nodes/gabor.png) | **Gabor / sparse convolution** `gabor` | Sum of randomly placed oriented wavelets [10, 11] † | Exact control of frequency and direction | Many kernels per sample. Contrast varies across the surface. |
| ![](img/nodes/phasor.png) | **Phasor** `phasor` | Keep only the *phase* of a Gabor sum, then apply any wave profile [12] † | Sand ripples, corduroy, fingerprints: sharp stripes that fork naturally | Phase singularities are visible with saw profiles |
| ![](img/nodes/spectral.png) | **Spectral synthesis** `spectral` | Sum of sinusoids with a chosen spectrum; with dispersion it animates as water [13, 14] | Water, gentle undulation | Cost grows with wave count. Few waves look regular. |
| ![](img/nodes/curl.png) | **Curl noise** `curl` | The curl of a noise potential is a flow with no sources or sinks [15] | Advecting smoke, gas bands, swirls | It is a displacement, not a picture |
| ![](img/nodes/flow.png) | **Line integral convolution** `flow` | Smear noise along a vector field [16] | Brushed paint, figured wood | Expensive: many noise samples per point |

**Related work, not implemented.**
*Wavelet noise* [17] † is strictly band-limited and stays so when a 3D noise is sliced by a 2D surface, at the price of a precomputed tile. *Anisotropic noise* [18] † targets filtering at grazing angles. *Wave noise* [19] † (SIGGRAPH 2025) superposes random plane waves in any dimension and reproduces Gabor-, phasor- and ridged-looking results; it is the most interesting recent general formulation. *Blue noise* is for sampling, dithering and placement rather than appearance. It normally ships as a precomputed tile.

**Judgement.** Gradient noise covers most needs. Move to phasor noise when you see stripes, Voronoi when you see cells, and Gabor only when you need spectral control.

## 4. Fractals and domain warping

| | Technique | Idea | Use it for |
|---|---|---|---|
| ![](img/nodes/fbm.png) | **Fractal sum** `fbm` | Octaves of noise at rising frequency and falling amplitude [1, 20]. `gain` sets roughness. | Every natural mask and surface |
| | **Billow** `mode: billow` | Sum of the absolute value: creases at zero crossings | Puffy clouds, lava crust, soil |
| | **Ridged multifractal** `mode: ridged` | Inverted absolute value, each octave weighted by the last [21] † | Mountain crests, veins, wrinkles |
| | **Hybrid multifractal** `mode: hybrid` | Roughness depends on altitude | Terrain with smooth valleys |
| ![](img/nodes/warp.png) | **Domain warping** `warp` | Displace the *input* position by another noise [1, 22] | Marble, agate, ragged edges |

A plain fbm is statistically the same everywhere, which is why it looks synthetic. Multifractals and warping both fix that. Warping is also the cheapest way to remove the machine-made look from regular patterns: an offset of 0.2% to 1% of a tile is enough for brick.

## 5. Regular and structured patterns

These divide space exactly and return a profile, a distance to the joint, and a random id per unit. The id is as valuable as the shape, since it drives per-brick colour, height and grain direction.

| | Node | | Node | | Node |
|---|---|---|---|---|---|
| ![](img/nodes/brick.png) | `brick` courses, blocks, planks | ![](img/nodes/hex.png) | `hex` tiles | ![](img/nodes/herringbone.png) | `herringbone` |
| ![](img/nodes/basket.png) | `basket` weave paving | ![](img/nodes/panels.png) | `panels` recursive subdivision | ![](img/nodes/grid.png) | `grid`, checker, cell id |
| ![](img/nodes/weave.png) | `weave` plain, twill, satin | ![](img/nodes/knit.png) | `knit` stockinette | ![](img/nodes/scales.png) | `scales` and shingles |
| ![](img/nodes/truchet.png) | `truchet` random arcs [23] | ![](img/nodes/scatter.png) | `scatter` overlapping objects | ![](img/nodes/strands.png) | `strands` hair, grass, scratches |
| ![](img/nodes/cracks.png) | `cracks` branching | ![](img/nodes/wood.png) | `wood` grain and knots [2] | ![](img/nodes/streaks.png) | `streaks` running stains |
| ![](img/nodes/ripples.png) | `ripples` asymmetric dunes | ![](img/nodes/ramp.png) | `ramp` colour gradient | | |

**Combinatorial tiling.** *Wang tiles* [24] match coloured edges to make aperiodic layouts from a small set of tiles. *Model synthesis* (Merrell, 2007) [25] † and *Wave Function Collapse* (Gumin, 2016) [26] † fill a grid with tiles under adjacency constraints learned from an example. They are closely related algorithms: Merrell's scans cells in order, Gumin's picks the most constrained cell first. All of these arrange *content* (levels, pipes, ornament) and need a tile set. They suit layout tools more than surface materials.

**Signed distance fields** let you build emblems, bolts or tread shapes from primitives and combine them with smooth minima. In this library they are written directly as expressions. See `presets/diamond_plate.json`.

## 6. Simulation

| | Technique | Idea | Use it for | Cost |
|---|---|---|---|---|
| ![](img/nodes/reaction_diffusion.png) | **Reaction-diffusion** `reaction_diffusion` | Two chemicals diffuse at different rates and react. Turing showed in 1952 that this breaks symmetry into pattern [27]. Pearson mapped the variety of the Gray-Scott form [28] †. Turk and Witkin & Kass brought it to graphics in 1991, on arbitrary surfaces and with anisotropy respectively [29, 30] †. | Coral, animal coats, organic ornament | Thousands of steps |
| ![](img/nodes/turing.png) | **Activator-inhibitor kernel** `turing` | Skip the chemistry: near neighbours reinforce, far ones suppress [31] | Zebra, leopard, fingerprint | Tens of steps |
| ![](img/nodes/bz.png) | **Excitable media** `bz` | Belousov-Zhabotinsky style cycling | Agate, spirals, magic effects | Hundreds of steps |
| ![](img/nodes/blur.png) | **Diffusion** `blur` | Gaussian blur; input minus blur gives cavities and edges | Dirt and wear masks | 2 passes |
| ![](img/nodes/sdf.png) | **Jump flooding** `sdf` | Distance to any mask in log₂(n) passes [32] | Outlines, halos, shorelines | ~9 passes |

**Others.** Cellular automata (caves, corrosion), diffusion-limited aggregation [33] (dendrites, mineral branches), phase-field solidification [34] (frost, snowflakes), space colonisation [35] (leaf veins), Physarum-style agent trails (networks), Werner's sand-slab model [36] (true dunes). The automata and phase fields fit this library's simulation form as they stand. Aggregation and agents scatter writes to arbitrary cells, so they need a different execution model.

**Judgement.** Nothing implicit convincingly imitates reaction-diffusion. If startup time or shader complexity is a problem, run it once and bake the grid, which needs only 128 to 256 cells a side because the fields are smooth.

## 7. Terrain, erosion and planetary surfaces

Galin et al. [37] † review the field, dividing it into procedural, simulation-based and example-based methods.

| | Technique | Idea | Trade-off |
|---|---|---|---|
| ![](img/nodes/terrain.png) | **Point-evaluated erosion look** `terrain` | Damp detail by accumulated slope (Quilez [22]), then add stripes that run downhill, steered by the slope of all larger octaves. Recent "erosion filters" by Johansen (2026), building on John and Westin, popularised this [38] †. | No simulation, works in chunks and shaders. Gullies do not really drain. |
| ![](img/nodes/erosion.png) | **Stream power** `erosion` | Accumulate drainage area, then cut in proportion to area and slope. Brought to graphics by Cordonnier et al. [39] † and made interactive by Schott et al. [40] †. | Real dendritic valleys from a short simulation |
| ![](img/nodes/craters.png) | **Impact craters** `craters` | Scatter bowl, rim and ejecta profiles over many sizes | See below |

*Hydraulic erosion* with moving water and sediment goes back to Musgrave et al. (1989) [21] †. The GPU "virtual pipes" model of Mei et al. [41] † is the usual real-time version. *Thermal erosion* moves material past a talus angle to make scree.

**Craters by the numbers.** Fresh lunar craters under about 15 km across have a depth of about 0.2 of their diameter [42] †. Small craters in equilibrium have a cumulative count falling as roughly D⁻² [43] †. That exponent is convenient, because one layer of constant density per halving of size reproduces it, which is exactly what an octave loop does. Ejecta thins as roughly the inverse cube of distance [44]. Age is the remaining control: micrometeorites soften rims and fill bowls, so a believable surface mixes sharp and worn craters. Simulated age per crater matters more to the eye than a precise profile.

For a whole planet, evaluate in 3D (`"domain": "solid"`) to avoid pole distortion. The `craters` node moves each 3D centre onto the sphere so bowls are cut through the middle.

## 8. Weathering and layering

Physically motivated weathering began with Dorsey and Hanrahan's layered patinas [45] † and water-flow staining by Dorsey, Pedersen and Hanrahan [46] †, both from 1996. Games approximate the results with masks:

| Effect | Mask |
|---|---|
| Dirt, moss, dust in crevices | Low height, or negative cavity (`blur`) |
| Edge wear, chipped paint | High cavity, broken up with fbm |
| Rust spread and bleed | Threshold of fbm, with a softer second threshold as a halo |
| Runs and leaks | `streaks` below a source |
| Puddles | Height below a level. Flatten height, darken albedo, drop roughness. |
| Snow, dust settling | High flat areas |

**Height blending** compares the heights of two layers instead of cross-fading them, so sand fills the joints before it covers the cobbles. It costs one subtraction and is the biggest single improvement to any layered material (`heightBlend`).

**Physically based channels.** Textures should output linear base colour, roughness, metalness and height, with normals derived from height. Keep non-metal albedo between about 0.02 (charcoal) and 0.8 (fresh snow). Do not paint lighting or shadows into albedo. `ptexture check` tests these.

## 9. Synthesis from examples

Wei et al. [47] † and the later survey by Raad et al. [48] † cover this area.

| Method | Idea | Note |
|---|---|---|
| Pixel-based, Efros and Leung 1999 [49] | Grow the image by matching neighbourhoods | Simple and slow; can drift into garbage or copying |
| Image quilting, Efros and Freeman 2001 [50] † | Overlap patches and cut along the best seam | Still the best quality for the effort |
| Graphcut textures, Kwatra et al. 2003 [51] | Optimal irregular seams | Better joins, more code |
| Tiling and blending, Heitz and Neyret 2018 [52] † | Blend three random patches and restore the histogram | Real time, infinite, for stochastic textures |
| Practical hex-tiling, Mikkelsen 2022 [53] † | The same idea without precomputation | The one to use for hiding repetition in baked textures |

These need a source image, so they are complementary. The natural pairing is to bake a tile from this library and display it over large areas with hex-tiling.

## 10. Learned and generative methods

| Direction | Examples | Status for games |
|---|---|---|
| Statistics of network features | Gatys et al. 2015 [54] † | Slow optimisation; historically important |
| Compact neural textures | Henzler et al. 2020 [55] †; neural cellular automata [56] | Small networks, some shader-deployable |
| Diffusion models for PBR maps | MatFuse [57] †, ControlMat [58] † (tiles by rolling the noise), StableMaterials [59] † | Strong appearance. Output is fixed-resolution images. |
| Generating procedural graphs | MatFormer 2022 [60] †; text and image conditioned graphs, Hu et al. 2023 [61] †; VLMaterial 2025 [62] † | Editable and resolution-free |
| Agents writing materials | MaterialApprentice [63] † and ShaderAgent [64] † (both 2026) | A language model writes a graph, renders it, judges it and refines |
| Whole procedural worlds | Infinigen 2023 [65] † | Offline Blender assets |

**Judgement.** The last three rows point the same way as this library. A language model is good at choosing structure and poor at pixels, so it should write a short, checkable recipe and look at the render. That is the reason recipes here are small JSON files, errors suggest corrections, and `check` reports numbers.

## 11. Engineering concerns

**Aliasing.** An implicit texture has no mipmaps. Options, cheapest first: fade each octave as its frequency approaches the pixel footprint (*frequency clamping*, used here through the `fw` argument); widen every edge to at least a pixel (used here for brick, tile and panel bevels); integrate the function analytically, which Dorn et al. [66] † partly automate; or bake and let hardware filter. Fading removes detail rather than converting it to roughness, so distant shiny surfaces look too smooth.

**Tiling.** Wrap the integer lattice before hashing and use whole-number frequencies. The result is exactly periodic with no blending. Simplex grids need care; Gustavson and McEwan [8] † give the standard answer, with an even period in y.

**Repetition.** Tiling hides seams but not repeats. Use larger tiles, evaluate without tiling (`"domain": "plane"`), or apply hex-tiling.

**Precision.** 32-bit floats run out of fractional bits when coordinates are large. Keep world coordinates near zero, or split them into an integer cell and a fraction.

**Cost.** An octave of gradient noise reads 4 lattice corners in 2D and 8 in 3D. Cellular noise reads 9 and 27. Deriving normals triples the height evaluation in 2D. If a surface is static and viewed closely, bake it. If it is vast, animated or must be sharp at any zoom, evaluate it.

**Bake or evaluate?**

| | Baked maps | Runtime code |
|---|---|---|
| Frame cost | Texture fetches | Can be tens of noise calls per pixel |
| Memory | 1024² with mips, compressed: a few MB | Kilobytes of code |
| Filtering | Excellent | Approximate |
| Zoom, animation, variation | Fixed | Unlimited |

A good middle way is to ship the code and bake at load time, on the CPU or with one draw call.

## 12. Existing systems

| System | Form | Compared with this library |
|---|---|---|
| Substance 3D Designer | Commercial node editor | Far larger; authored by hand, baked output |
| Blender shader nodes, Houdini | Node graphs in a 3D package | Tied to the host |
| Material Maker | Open-source node editor producing shaders | Interactive first |
| MaterialX [67] † | Interchange standard with shader generation | The right target for exchange with film tools; its noise set is basic |
| LYGIA | Library of shader functions | Functions to combine by hand, no CPU languages or layering |
| FastNoiseLite | Single-file noise in many languages | Excellent noise, no materials |

What seems to be missing from this list, and what this project provides, is a compact, text-first material description that compiles to identical results in shaders *and* CPU languages.

## 13. What this library leaves out

- **Example-based and learned synthesis**, which need source images or model weights.
- **Scatter-write simulations** (DLA, agents, particle erosion), as noted in section 6.
- **Wavelet noise and blue noise tiles**, which need embedded tables.
- **Roughness from lost normals** when detail fades with distance (LEAN-style filtering).
- **Wang tiles and WFC**, which arrange content rather than describe a surface.
- **3D versions** of the pattern nodes. Solid recipes have noise, fbm, warp, worley and craters.

## 14. References

† marks works whose existence and key claims were confirmed online while writing this survey (December 2026), mostly from abstracts and search summaries rather than full readings. The rest are cited from general knowledge of the literature; check details before quoting them. For [38], the author's article could not be opened. The description rests on secondary sources, and the `terrain` implementation was written independently.

1. K. Perlin. An image synthesizer. SIGGRAPH 1985.
2. D. Peachey. Solid texturing of complex surfaces. SIGGRAPH 1985.
3. D. Ebert, F. K. Musgrave, D. Peachey, K. Perlin, S. Worley. *Texturing and Modeling: A Procedural Approach*, 3rd ed. Morgan Kaufmann, 2002.
4. † M. Jarzynski, M. Olano. [Hash functions for GPU rendering](https://www.jcgt.org/published/0009/03/02/paper.pdf). JCGT 9(3), 2020.
5. † A. Lagae et al. [A survey of procedural noise functions](https://diglib.eg.org/handle/10.2312/CGF.v29i8pp2579-2600). Computer Graphics Forum 29(8), 2010.
6. K. Perlin. Improving noise. SIGGRAPH 2002.
7. K. Perlin. Noise hardware. SIGGRAPH course notes, 2001.
8. † S. Gustavson, I. McEwan. [Tiling simplex noise and flow noise in two and three dimensions](https://jcgt.org/published/0011/01/02/paper-lowres.pdf). JCGT 11(1), 2022.
9. † S. Worley. [A cellular texture basis function](https://history.siggraph.org/?p=117007). SIGGRAPH 1996.
10. J. P. Lewis. Algorithms for solid noise synthesis. SIGGRAPH 1989.
11. † A. Lagae, S. Lefebvre, G. Drettakis, P. Dutré. [Procedural noise using sparse Gabor convolution](https://graphics.cs.kuleuven.be/publications/LLDD09PNSGC/). SIGGRAPH 2009.
12. † T. Tricard et al. [Procedural phasor noise](https://www.doi.org/10.1145/3306346.3322990). ACM TOG 38(4), 2019.
13. D. Saupe. Algorithms for random fractals. In *The Science of Fractal Images*, 1988.
14. J. Tessendorf. Simulating ocean water. SIGGRAPH course notes, 2001.
15. R. Bridson, J. Hourihan, M. Nordenstam. Curl-noise for procedural fluid flow. SIGGRAPH 2007.
16. B. Cabral, L. Leedom. Imaging vector fields using line integral convolution. SIGGRAPH 1993.
17. † R. Cook, T. DeRose. [Wavelet noise](https://graphics.pixar.com/library/WaveletNoise/paper.pdf). SIGGRAPH 2005.
18. † A. Goldberg, M. Zwicker, F. Durand. [Anisotropic noise](https://www.cs.umd.edu/~zwicker/publications/AnisotropicNoise-SIG08.pdf). SIGGRAPH 2008.
19. † P. Guehl et al. [Multi-dimensional procedural wave noise](https://pascalguehl.github.io/siggraph2025-wave-noise). ACM TOG 44(4), 2025.
20. B. Mandelbrot, J. Van Ness. Fractional Brownian motions, fractional noises and applications. SIAM Review, 1968.
21. † F. K. Musgrave, C. Kolb, R. Mace. [The synthesis and rendering of eroded fractal terrains](https://history.siggraph.org/?p=119354). SIGGRAPH 1989. (Multifractal variants are in [3].)
22. I. Quilez. Articles on domain warping and on noise derivatives, iquilezles.org.
23. S. Truchet, 1704; C. S. Smith. The tiling patterns of Sébastien Truchet. Leonardo, 1987.
24. M. Cohen, J. Shade, S. Hiller, O. Deussen. Wang tiles for image and texture generation. SIGGRAPH 2003.
25. † P. Merrell. [Example-based model synthesis](https://paulmerrell.org/model-synthesis/). I3D 2007.
26. † M. Gumin. Wave Function Collapse, 2016. Compared with [25] by [Merrell](https://paulmerrell.org/wp-content/uploads/2021/07/comparison.pdf).
27. A. M. Turing. The chemical basis of morphogenesis. Phil. Trans. R. Soc. B, 1952.
28. † J. E. Pearson. [Complex patterns in a simple system](https://arxiv.org/pdf/patt-sol/9304003). Science, 1993. See also [Munafo's extended classification](https://mrob.com/pub/comp/xmorphia/pearson-classes.html).
29. † G. Turk. [Generating textures on arbitrary surfaces using reaction-diffusion](https://faculty.cc.gatech.edu/~turk/my_papers/reaction_diffusion.pdf). SIGGRAPH 1991.
30. † A. Witkin, M. Kass. [Reaction-diffusion textures](https://www.cs.cmu.edu/afs/cs/user/aw/www/pdf/texture.pdf). SIGGRAPH 1991.
31. A. Gierer, H. Meinhardt. A theory of biological pattern formation. Kybernetik, 1972; D. Young. A local activator-inhibitor model of vertebrate skin patterns. Math. Biosciences, 1984.
32. G. Rong, T.-S. Tan. Jump flooding in GPU. I3D 2006.
33. T. Witten, L. Sander. Diffusion-limited aggregation. Phys. Rev. Lett., 1981.
34. R. Kobayashi. Modeling and numerical simulations of dendritic crystal growth. Physica D, 1993.
35. A. Runions et al. Modeling and visualization of leaf venation patterns. SIGGRAPH 2005.
36. B. T. Werner. Eolian dunes: computer simulations and attractor interpretation. Geology, 1995.
37. † E. Galin et al. [A review of digital terrain modeling](https://www.cs.purdue.edu/homes/bbenes/papers/Galin19CGF.pdf). Computer Graphics Forum 38(2), 2019.
38. † R. S. Johansen. [Fast and gorgeous erosion filter](https://blog.runevision.com/2026/03/fast-and-gorgeous-erosion-filter.html), 2026. Summarised at [80.lv](https://80.lv/articles/fast-terrain-erosion-filter-that-emulates-erosion-without-simulation).
39. † G. Cordonnier et al. [Large scale terrain generation from tectonic uplift and fluvial erosion](https://hal.archives-ouvertes.fr/hal-01262376). Computer Graphics Forum 35, 2016.
40. † H. Schott et al. [Large-scale terrain authoring through interactive erosion simulation](https://h-schott.github.io/publications/uplift/publi_uplift.html). ACM TOG, 2023.
41. † X. Mei, P. Decaudin, B.-G. Hu. [Fast hydraulic erosion simulation and visualization on GPU](https://hgpu.org/?p=2256). Pacific Graphics 2007.
42. † R. J. Pike. [Apparent depth/apparent diameter relation for lunar craters](https://ntrs.nasa.gov/citations/19780057837), 1977.
43. † [The equilibrium size-frequency distribution of small craters](https://arxiv.org/pdf/1902.07746), 2019, on distal ejecta; slopes of −1.8 to −2 are reported in the modelling literature it belongs to.
44. T. McGetchin, M. Settle, J. Head. Radial thickness variation in impact crater ejecta. EPSL, 1973.
45. † J. Dorsey, P. Hanrahan. [Modeling and rendering of metallic patinas](https://graphics.stanford.edu/papers/patina/). SIGGRAPH 1996.
46. † J. Dorsey, H. K. Pedersen, P. Hanrahan. [Flow and changes in appearance](https://history.siggraph.org/?p=117020). SIGGRAPH 1996.
47. † L.-Y. Wei, S. Lefebvre, V. Kwatra, G. Turk. [State of the art in example-based texture synthesis](https://www.microsoft.com/en-us/research/?p=157093). Eurographics 2009.
48. † L. Raad et al. [A survey of exemplar-based texture synthesis](https://arxiv.org/pdf/1707.07184). 2017.
49. A. Efros, T. Leung. Texture synthesis by non-parametric sampling. ICCV 1999.
50. † A. Efros, W. Freeman. [Image quilting for texture synthesis and transfer](https://people.csail.mit.edu/billf/papers/efrosFreeman.pdf). SIGGRAPH 2001.
51. V. Kwatra et al. Graphcut textures. SIGGRAPH 2003.
52. † E. Heitz, F. Neyret. High-performance by-example noise using a histogram-preserving blending operator. 2018. Refined by [Burley](https://www.jcgt.org/published/0008/04/02/paper.pdf), JCGT 2019.
53. † M. Mikkelsen. [Practical real-time hex-tiling](https://jcgt.org/published/0011/03/05/paper.pdf). JCGT 11(3), 2022. [Code](https://github.com/mmikk/hextile-demo).
54. † L. Gatys, A. Ecker, M. Bethge. [Texture synthesis using convolutional neural networks](https://proceedings.neurips.cc/paper_files/paper/2015/file/a5e00132373a7031000fd987a3c9f87b-Paper.pdf). NeurIPS 2015.
55. † P. Henzler, N. Mitra, T. Ritschel. [Learning a neural 3D texture space from 2D exemplars](https://arxiv.org/pdf/1912.04158). CVPR 2020.
56. E. Niklasson et al. Self-organising textures. Distill, 2021.
57. † [MatFuse](https://arxiv.org/pdf/2308.11408): controllable material generation with diffusion models. 2023.
58. † [ControlMat](https://arxiv.org/html/2309.01700v3): a controlled generative approach to material capture. 2023.
59. † [StableMaterials](https://arxiv.org/html/2406.09293v3), 2024.
60. † [MatFormer](https://arxiv.org/pdf/2207.01044): a generative model for procedural materials. 2022.
61. † [Generating procedural materials from text or image prompts](https://arxiv.org/html/2304.13172). 2023.
62. † [VLMaterial](https://arxiv.org/pdf/2501.18623): procedural material generation with large vision-language models. 2025.
63. † [Reflecting process expertise in procedural material generation](https://arxiv.org/html/2607.13318) (MaterialApprentice). 2026.
64. † [ShaderAgent](https://github.com/VAST-AI-Research/ShaderAgent): self-evolving agentic procedural material generation. SIGGRAPH Asia 2026.
65. † A. Raistrick et al. [Infinite photorealistic worlds using procedural generation](https://arxiv.org/abs/2306.09310) (Infinigen). CVPR 2023.
66. † J. Dorn et al. [Towards automatic band-limited procedural shaders](https://diglib.eg.org/handle/10.1111/cgf12747). Pacific Graphics 2015.
67. † MaterialX [node reference](https://kwokcb.github.io/MaterialX_Learn/documents/definitions/definitions_by_group.html).
