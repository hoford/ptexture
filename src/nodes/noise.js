// Lattice, cellular, sparse-convolution and spectral noises. All outputs are 0..1 unless noted.
const S = '($ * 2.0 - 1.0)';
const scale = d => ({ t: 'vec', d, min: 1, max: 128, doc: 'cells per tile; a number, or [x, y] to stretch' });
const BASES = ['perlin', 'simplex', 'value', 'worley'];

export default {
  noise: {
    doc: 'One octave of lattice noise.', ref: 'Perlin 1985, 2002; Gustavson & McEwan 2022 (tiling simplex)',
    opts: { basis: BASES }, params: { scale: scale(8) }, ch: { s: S },
    fn: (o, d) => `noise${d}_${o.basis}`,
    src: (o, d) => `float noise${d}_${o.basis}(vec${d} p, vec${d} scale, uint seed, int tile) {
      vec${d} f = pt_frq${d}(scale, tile);
      return clamp(0.5 + 0.5 * pt_${o.basis}${d}(p * f, tile > 0 ? f : vec${d}(0.0), seed), 0.0, 1.0);
    }`,
  },
  fbm: {
    doc: 'Fractal sum of noise. mode: fbm = natural variation; billow = puffy, creased; ridged = sharp crests (mountains, veins); hybrid = smooth lows, rough highs.',
    ref: 'Mandelbrot & Van Ness 1968; Perlin 1985; Musgrave 1989, 1994',
    opts: { basis: BASES, mode: ['fbm', 'billow', 'ridged', 'hybrid'] },
    params: {
      scale: scale(4), octaves: { t: 'int', d: 5, min: 1, max: 12, doc: 'detail levels' }, gain: { d: 0.5, min: 0.2, max: 0.9, doc: 'amplitude ratio per octave; higher is rougher' },
      lacunarity: { d: 2, min: 1.5, max: 4, doc: 'frequency ratio per octave; rounded to an integer when tiling' },
    }, ch: { s: S },
    fn: (o, d) => `fbm${d}_${o.basis}_${o.mode}`,
    src: (o, d) => {
      const body = {
        fbm: 's += k * n; e += a * a;',
        billow: 's += k * (abs(n) * 2.0 - 0.55); e += a * a * 0.5;',
        ridged: 'float r = 1.0 - min(abs(n) * 1.6, 1.0); r = r * r; s += k * r * w; e += a; w = clamp(r * 1.8, 0.0, 1.0);',
        hybrid: 's += k * n * w; e += a * a; w = clamp(w * (n + 0.75), 0.05, 1.0);',
      }[o.mode];
      const ret = o.mode === 'ridged' ? 's / e * 1.35' : '0.5 + 0.42 * s / sqrt(e)';
      return `float fbm${d}_${o.basis}_${o.mode}(vec${d} p, vec${d} scale, int octaves, float gain, float lacunarity, uint seed, float fw, int tile) {
        vec${d} f = pt_frq${d}(scale, tile);
        float l = pt_frq1(lacunarity, tile);
        float a = 1.0, s = 0.0, e = 0.0${/ridged|hybrid/.test(o.mode) ? ', w = 1.0' : ''};
        for (int i = 0; i < octaves; i++) {
          float k = a * pt_aa(${d === 2 ? 'max(f.x, f.y)' : 'max(f.x, max(f.y, f.z))'}, fw);
          float n = k > 0.0 ? pt_${o.basis}${d}(p * f, tile > 0 ? f : vec${d}(0.0), seed + uint(i) * 7919u) : 0.0;
          ${body}
          a *= gain;
          f *= l;
        }
        return clamp(${ret}, 0.0, 1.0);
      }`;
    },
  },
  warp: {
    doc: 'Signed vec2/vec3 displacement field (about -1..1) for domain warping: "uv": "uv + 0.03*w".', ref: 'Perlin 1985; Quilez 2002 (domain warping)',
    out: 'vecD', params: { scale: scale(4), octaves: { t: 'int', d: 3, min: 1, max: 8, doc: 'detail levels' } },
    fn: (o, d) => `warp${d}`,
    src: (o, d) => `vec${d} warp${d}(vec${d} p, vec${d} scale, int octaves, uint seed, float fw, int tile) {
      vec${d} f = pt_frq${d}(scale, tile);
      vec${d} s = vec${d}(0.0);
      float a = 1.0;
      for (int i = 0; i < octaves; i++) {
        vec${d} per = tile > 0 ? f : vec${d}(0.0);
        uint h = seed + uint(i) * 7919u;
        s += a * vec${d}(${['17u', '1031u', '2053u'].slice(0, d).map(q => `pt_perlin${d}(p * f, per, h + ${q})`).join(', ')});
        a *= 0.5;
        f *= 2.0;
      }
      return s;
    }`,
  },
  curl: {
    doc: 'Divergence-free signed vec2 flow field: swirls without sinks, good for advecting smoke, marble, gas bands.', ref: 'Bridson et al. 2007',
    out: 'vec2', dims: [2], params: { scale: scale(4) },
    fn: () => 'curl2',
    src: () => `vec2 curl2(vec2 p, vec2 scale, uint seed, int tile) {
      vec2 f = pt_frq2(scale, tile);
      vec2 per = tile > 0 ? f : vec2(0.0);
      vec2 q = p * f;
      float a = pt_perlin2(q + vec2(0.0, 0.02), per, seed) - pt_perlin2(q - vec2(0.0, 0.02), per, seed);
      float b = pt_perlin2(q + vec2(0.02, 0.0), per, seed) - pt_perlin2(q - vec2(0.02, 0.0), per, seed);
      return vec2(a, -b) * 12.5;
    }`,
  },
  worley: {
    doc: 'Cellular noise. Channels: f1, f2 = distance to nearest / second nearest point; border = f2-f1; id = random per cell.', ref: 'Worley 1996',
    opts: { metric: ['euclid', 'manhattan', 'chebyshev'] }, out: 'vec4', ch: { f1: 'x', f2: 'y', border: 'z', id: 'w' },
    params: { scale: scale(8), jitter: { d: 1, min: 0, max: 1, doc: '0 = regular grid, 1 = fully random' } },
    fn: (o, d) => `worley${d}_${o.metric}`,
    src: (o, d) => {
      const m = { euclid: 'length(v)', manhattan: `dot(abs(v), vec${d}(1.0))`, chebyshev: d === 2 ? 'max(abs(v.x), abs(v.y))' : 'max(abs(v.x), max(abs(v.y), abs(v.z)))' }[o.metric];
      return `vec4 worley${d}_${o.metric}(vec${d} p, vec${d} scale, float jitter, uint seed, int tile) {
        vec${d} f = pt_frq${d}(scale, tile);
        vec${d} per = tile > 0 ? f : vec${d}(0.0);
        vec${d} q = p * f;
        vec${d} i = floor(q);
        float a = 8.0, b = 8.0, id = 0.0;
        ${d === 3 ? 'for (int z = -1; z <= 1; z++) {' : ''} for (int y = -1; y <= 1; y++) { for (int x = -1; x <= 1; x++) {
          vec${d} c = i + vec${d}(float(x), float(y)${d === 3 ? ', float(z)' : ''});
          uint h = pt_h${d}(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y)${d === 3 ? ', pt_wrap(c.z, per.z)' : ''}, seed);
          uint h2 = pt_mix(h);
          uint h3 = pt_mix(h2);
          vec${d} v = c + 0.5 + (vec${d}(pt_u(h), pt_u(h2)${d === 3 ? ', pt_u(h3)' : ''}) - 0.5) * jitter - q;
          float r = ${m};
          if (r < a) { b = a; a = r; id = pt_u(pt_mix(h3)); } else { b = min(b, r); }
        } } ${d === 3 ? '}' : ''}
        return vec4(a, b, b - a, id);
      }`;
    },
  },
  voronoi: {
    doc: 'Voronoi cells with the exact distance to the cell edge, so joints have constant width (stones, mud, scales, leather). Channels: edge (cells), id, f1, id2 = id of the cell across the nearest edge.',
    ref: 'Voronoi 1908; Worley 1996; Quilez 2012 (edge distance)', out: 'vec4', dims: [2], ch: { edge: 'x', id: 'y', f1: 'z', id2: 'w' },
    params: { scale: scale(8), jitter: { d: 0.9, min: 0, max: 1, doc: '0 = square grid, 1 = fully random' }, round: { d: 0, min: 0, max: 0.4, doc: 'rounds cell corners' } },
    fn: () => 'voronoi2',
    src: () => `vec4 voronoi2(vec2 p, vec2 scale, float jitter, float round, uint seed, int tile) {
      vec2 f = pt_frq2(scale, tile);
      vec2 per = tile > 0 ? f : vec2(0.0);
      vec2 q = p * f;
      vec2 i = floor(q);
      float a = 8.0;
      vec2 nearest0 = vec2(0.0), cell0 = vec2(0.0);
      uint hn = 0u;
      for (int y = -1; y <= 1; y++) { for (int x = -1; x <= 1; x++) {
        vec2 c = i + vec2(float(x), float(y));
        uint h = pt_h2(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y), seed);
        vec2 v = c + 0.5 + (vec2(pt_u(h), pt_u(pt_mix(h))) - 0.5) * jitter - q;
        float r = dot(v, v);
        if (r < a) { a = r; nearest0 = v; cell0 = c; hn = h; }
      } }
      float e = 8.0;
      uint hm = 0u;
      for (int y = -2; y <= 2; y++) { for (int x = -2; x <= 2; x++) {
        vec2 c = cell0 + vec2(float(x), float(y));
        uint h = pt_h2(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y), seed);
        vec2 v = c + 0.5 + (vec2(pt_u(h), pt_u(pt_mix(h))) - 0.5) * jitter - q;
        vec2 d = v - nearest0;
        float l = dot(d, d);
        if (l > 1e-5) {
          float g = dot(0.5 * (nearest0 + v), d) / sqrt(l);
          if (g < e) { hm = h; }
          e = round > 0.0 ? smin(e, g, round) : min(e, g);
        }
      } }
      return vec4(max(e, 0.0), pt_u(pt_mix(hn ^ 0x5bd1e995u)), sqrt(a), pt_u(pt_mix(hm ^ 0x5bd1e995u)));
    }`,
  },
  gabor: {
    doc: 'Sparse-convolution noise with a controllable spectrum: pick frequency, direction and directional spread. Good for brushed, woven or rippled micro-structure.',
    ref: 'Lewis 1989; Lagae et al. 2009', dims: [2], ch: { s: S },
    params: {
      scale: scale(12), freq: { d: 2, min: 0.2, max: 6, doc: 'waves per cell' }, angle: { d: 0, min: 0, max: 1, doc: 'wave direction in turns' },
      spread: { d: 0.05, min: 0, max: 1, doc: '0 = one direction, 1 = isotropic' },
    },
    fn: () => 'gabor2',
    src: () => `float gabor2(vec2 p, vec2 scale, float freq, float angle, float spread, uint seed, int tile) {
      vec2 f = pt_frq2(scale, tile);
      vec2 per = tile > 0 ? f : vec2(0.0);
      vec2 q = p * f;
      vec2 i = floor(q);
      float s = 0.0;
      for (int y = -1; y <= 1; y++) { for (int x = -1; x <= 1; x++) {
        vec2 c = i + vec2(float(x), float(y));
        uint h = pt_h2(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y), seed);
        for (int k = 0; k < 4; k++) {
          float rx = pt_u(h);
          h = pt_mix(h);
          float ry = pt_u(h);
          h = pt_mix(h);
          float a = (angle + (pt_u(h) - 0.5) * spread) * TAU;
          h = pt_mix(h);
          vec2 d = q - c - vec2(rx, ry);
          float w = max(1.0 - dot(d, d), 0.0);
          s += w * w * w * cos(TAU * (freq * dot(d, vec2(cos(a), sin(a))) + pt_u(h)));
          h = pt_mix(h);
        }
      } }
      return clamp(0.5 + 0.3 * s, 0.0, 1.0);
    }`,
  },
  phasor: {
    doc: 'Phasor noise: oriented waves of constant contrast with natural forks and dislocations. Channels: v = profile, phase 0..1, amp. Sand ripples, fingerprints, corduroy, zebra.',
    ref: 'Tricard et al. 2019', dims: [2], out: 'vec4', ch: { v: 'x', phase: 'y', amp: 'z' }, opts: { profile: ['sine', 'saw', 'triangle', 'square'] },
    params: {
      scale: scale(6), freq: { d: 2, min: 0.2, max: 6, doc: 'waves per cell' }, angle: { d: 0.25, min: 0, max: 1, doc: 'wave direction in turns' },
      spread: { d: 0.1, min: 0, max: 1, doc: 'direction variation; 1 = isotropic labyrinth' },
    },
    fn: o => `phasor2_${o.profile}`,
    src: o => `vec4 phasor2_${o.profile}(vec2 p, vec2 scale, float freq, float angle, float spread, uint seed, int tile) {
      vec2 f = pt_frq2(scale, tile);
      vec2 per = tile > 0 ? f : vec2(0.0);
      vec2 q = p * f;
      vec2 i = floor(q);
      vec2 s = vec2(0.0);
      for (int y = -1; y <= 1; y++) { for (int x = -1; x <= 1; x++) {
        vec2 c = i + vec2(float(x), float(y));
        uint h = pt_h2(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y), seed);
        for (int k = 0; k < 3; k++) {
          float rx = pt_u(h);
          h = pt_mix(h);
          float ry = pt_u(h);
          h = pt_mix(h);
          float a = (angle + (pt_u(h) - 0.5) * spread) * TAU;
          h = pt_mix(h);
          vec2 d = q - c - vec2(rx, ry);
          float w = max(1.0 - dot(d, d), 0.0);
          float ph = TAU * (freq * dot(d, vec2(cos(a), sin(a))) + pt_u(h));
          s += w * w * w * vec2(cos(ph), sin(ph));
          h = pt_mix(h);
        }
      } }
      float ph = atan2(s.y, s.x + 1e-9) / TAU + 0.5;
      float v = ${{ sine: '0.5 - 0.5 * cos(TAU * ph)', saw: 'ph', triangle: 'tri(ph)', square: 'smoothstep(0.45, 0.55, tri(ph))' }[o.profile]};
      return vec4(v, ph, min(length(s), 1.0), 0.0);
    }`,
  },
  spectral: {
    doc: 'Sum of random plane waves in a frequency band (Fourier synthesis): water, swell, soft undulation. Animate with time. Each wave has an integer wave vector, so it always tiles.',
    ref: 'Saupe 1988; Tessendorf 2001; cf. Guehl et al. 2025 (wave noise)', dims: [2], ch: { s: S },
    params: {
      low: { d: 2, min: 1, max: 32, doc: 'lowest frequency, waves per tile' }, high: { d: 12, min: 1, max: 64, doc: 'highest frequency' }, waves: { t: 'int', d: 24, min: 4, max: 64, doc: 'number of waves' },
      slope: { d: 1.2, min: 0, max: 3, doc: 'spectral falloff; higher is smoother' }, angle: { d: 0, min: 0, max: 1, doc: 'mean direction in turns' }, spread: { d: 1, min: 0, max: 1, doc: '1 = all directions' },
      sharp: { d: 0, min: 0, max: 1, doc: 'peaked crests (water)' }, time: { d: 0, min: 0, max: 100, doc: 'animation time in seconds' },
    },
    fn: () => 'spectral2',
    src: () => `float spectral2(vec2 p, float low, float high, int waves, float slope, float angle, float spread, float sharp, float time, uint seed, float fw) {
      float s = 0.0, e = 0.0;
      for (int i = 0; i < waves; i++) {
        uint h = pt_h2(i, 0, seed);
        float k = low * pow(high / low, (float(i) + pt_u(h)) / float(waves));
        h = pt_mix(h);
        float a = (angle + (pt_u(h) - 0.5) * spread) * TAU;
        vec2 v = floor(k * vec2(cos(a), sin(a)) + 0.5);
        float m = max(length(v), 1.0);
        float w = pow(m, -slope);
        float q = cos(TAU * (dot(v, p) + pt_u(pt_mix(h))) - time * sqrt(m) * 2.5);
        q = mix(q, 1.0 - 2.0 * sqrt(max(0.5 - 0.5 * q, 0.0) + 0.002), sharp);
        s += w * pt_aa(m, fw) * q;
        e += w * w;
      }
      return clamp(0.5 + 0.32 * s / sqrt(e), 0.0, 1.0);
    }`,
  },
  terrain: {
    doc: 'Eroded-looking terrain evaluated per point, no simulation: slope-damped fbm, then gullies that run downhill and branch over octaves. Channels: h, gully (-1 in channels .. 1 on ridges), slope.',
    ref: 'Quilez 2008 (derivative damping); concept after John, Westin and Johansen (point-evaluated erosion filters); implementation original',
    dims: [2], out: 'vec4', ch: { h: 'x', gully: 'y', slope: 'z' },
    params: {
      scale: scale(3), octaves: { t: 'int', d: 7, min: 1, max: 12, doc: 'base terrain octaves' }, damp: { d: 0.5, min: 0, max: 2, doc: 'suppresses detail on slopes: smooth valley walls, rough flats' },
      erosion: { d: 0.5, min: 0, max: 1, doc: 'gully depth' }, gullies: { d: 3, min: 1, max: 8, doc: 'gully frequency relative to scale' }, levels: { t: 'int', d: 4, min: 1, max: 6, doc: 'gully branching levels' },
    },
    fn: () => 'terrain2',
    src: () => `vec3 pt_perlin2d(vec2 p, vec2 per, uint seed) { // value and analytic derivative
      vec2 i = floor(p);
      vec2 f = p - i;
      vec2 u = pt_quintic2(f);
      vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
      int x0 = pt_wrap(i.x, per.x), x1 = pt_wrap(i.x + 1.0, per.x);
      int y0 = pt_wrap(i.y, per.y), y1 = pt_wrap(i.y + 1.0, per.y);
      vec2 ga = pt_dir(pt_h2(x0, y0, seed)), gb = pt_dir(pt_h2(x1, y0, seed));
      vec2 gc = pt_dir(pt_h2(x0, y1, seed)), gd = pt_dir(pt_h2(x1, y1, seed));
      float a = dot(ga, f), b = dot(gb, f - vec2(1.0, 0.0)), c = dot(gc, f - vec2(0.0, 1.0)), d = dot(gd, f - 1.0);
      float v = a + u.x * (b - a) + u.y * (c - a) + u.x * u.y * (a - b - c + d);
      vec2 g = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) + du * (u.yx * (a - b - c + d) + vec2(b, c) - a);
      return 1.5 * vec3(v, g);
    }
    vec3 pt_stripes(vec2 p, vec2 per, vec2 side, uint seed) { // cosine stripes across side, value and derivative
      vec2 i = floor(p);
      vec3 s = vec3(0.0);
      float n = 0.0;
      for (int y = -1; y <= 1; y++) { for (int x = -1; x <= 1; x++) {
        vec2 c = i + vec2(float(x), float(y));
        uint h = pt_h2(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y), seed);
        vec2 d = p - c - 0.25 - 0.5 * vec2(pt_u(h), pt_u(pt_mix(h)));
        float w = max(1.0 - 0.6 * dot(d, d), 0.0);
        w = w * w * w * w;
        float a = TAU * dot(d, side);
        s += w * vec3(cos(a), -sin(a) * TAU * side);
        n += w;
      } }
      return s / max(n, 1e-4);
    }
    vec4 terrain2(vec2 p, vec2 scale, int octaves, float damp, float erosion, float gullies, int levels, uint seed, float fw, int tile) {
      vec2 f = pt_frq2(scale, tile);
      float a = 0.5, h = 0.0;
      vec2 g = vec2(0.0), dd = vec2(0.0);
      for (int i = 0; i < octaves; i++) {
        float k = a * pt_aa(max(f.x, f.y), fw);
        if (k <= 0.0) { break; }
        vec3 n = pt_perlin2d(p * f, tile > 0 ? f : vec2(0.0), seed + uint(i) * 7919u);
        dd += n.yz * a * 1.4;
        float w = k / (1.0 + damp * dot(dd, dd));
        h += n.x * w;
        g += n.yz * w * f;
        a *= 0.5;
        f *= 2.0;
      }
      vec2 base = pt_frq2(scale, tile);
      vec2 gf = pt_frq2(base * gullies, tile);
      float ga = erosion * 0.16 / gullies, rid = 0.0, rw = 1.0;
      for (int i = 0; i < levels; i++) {
        float k = pt_aa(max(gf.x, gf.y), fw);
        if (k <= 0.0) { break; }
        vec2 sl = g / base;
        float m = dot(sl, sl);
        vec2 side = vec2(-sl.y, sl.x) / sqrt(m + 1e-4);
        float fade = m / (m + 0.12); // no gullies on flat ground
        vec3 s = pt_stripes(p * gf, tile > 0 ? gf : vec2(0.0), side * 0.9, seed + 104729u + uint(i) * 7919u);
        h += ga * k * fade * (s.x - 0.4);
        g += ga * k * fade * s.yz * gf;
        rid += rw * fade * s.x;
        rw *= 0.6;
        ga *= 0.5;
        gf *= 2.0;
      }
      return vec4(clamp(0.5 + 0.85 * h, 0.0, 1.0), clamp(rid * 0.6, -1.0, 1.0), clamp(length(g / base) * 0.5, 0.0, 1.0), 0.0);
    }`,
  },
};
