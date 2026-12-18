// Kernels modelled on particular natural or wear processes.
const n = (d, min, max, doc, t = 'float') => ({ t, d, min, max, doc });
const scale = d => ({ t: 'vec', d, min: 1, max: 128, doc: 'cells per tile; a number, or [x, y] to stretch' });

const crater = d => {
  const D3 = d === 3, v = 'vec' + d;
  return `vec4 craters${d}(${v} p, ${v} scale, int octaves, float density, float size, float depth, float age, float falloff, uint seed, float fw, int tile) {
    ${v} f = pt_frq${d}(scale, tile);
    float amp = 1.0, hgt = 0.0, bright = 0.0, floor0 = 0.0;
    for (int o = 0; o < octaves; o++) {
      float aa = pt_aa(${D3 ? 'max(f.x, max(f.y, f.z))' : 'max(f.x, f.y)'} * 2.0, fw);
      if (aa <= 0.0) { break; }
      ${v} q = p * f;
      ${v} i = floor(q);
      ${v} per = tile > 0 ? f : ${v}(0.0);
      ${D3 ? 'float rp = length(q);' : ''}
      ${D3 ? 'for (int z = -1; z <= 1; z++) {' : ''} for (int y = -1; y <= 1; y++) { for (int x = -1; x <= 1; x++) {
        ${v} c = i + ${v}(float(x), float(y)${D3 ? ', float(z)' : ''});
        uint h = pt_h${d}(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y)${D3 ? ', pt_wrap(c.z, per.z)' : ''}, seed + uint(o) * 7919u);
        float keep = pt_u(h);
        uint h1 = pt_mix(h);
        uint h2 = pt_mix(h1);
        uint h3 = pt_mix(h2);
        ${v} ctr = c + ${v}(pt_u(h1), pt_u(h2)${D3 ? ', pt_u(h3)' : ''});
        ${D3 ? `// on a planet, move the centre onto the surface so the bowl is cut through its middle
        float rc = length(ctr);
        keep = abs(rc - rp) > 0.5 ? 2.0 : keep;
        ctr = ctr * (rp / max(rc, 1e-4));` : ''}
        uint h4 = pt_mix(h3);
        float u = pt_u(h4);
        float r = size * ${D3 ? '0.26' : '0.42'} * (0.35 + 0.65 * u * u); // small craters dominate within an octave too
        ${v} dv = q - ctr;
        float l = length(dv) / r;
        if (keep < density && l < ${D3 ? '2.0' : '2.4'}) {
          uint h5 = pt_mix(h4);
          float old = clamp(age * (0.4 + 1.2 * pt_u(h5)), 0.0, 1.0); // per-crater degradation
          float end = ${D3 ? '2.0' : '2.4'};
          // irregular rim
          float a = ${D3 ? 'dv.x * 3.1 + dv.y * 5.7 + dv.z * 4.3' : 'dv.x * 3.1 + dv.y * 5.7'};
          l = l * (1.0 + 0.05 * sin(a * 2.0 / r + u * 40.0));
          float flat0 = 0.25 + 0.35 * old;
          float bowl = -1.0 + pow(smoothstep(flat0, 1.0, l) , 0.8) * 1.2;
          float soft = mix(0.05, 0.35, old);
          float rim = 0.2 * pow(max(l, 1.0), -3.0) * (1.0 - smoothstep(1.4, end, l)); // ejecta thins as r^-3
          float prof = mix(bowl, rim, smoothstep(1.0 - soft, 1.0 + soft, l)) * (1.0 - 0.75 * old);
          hgt += amp * aa * r * prof;
          float fresh = max(1.0 - 1.6 * old, 0.0);
          float ray = 0.6 + 0.4 * sin(a * 3.0 / (r * max(l, 0.3)) + u * 90.0);
          bright = max(bright, fresh * aa * smoothstep(end, 0.9, l) * mix(1.0, ray, smoothstep(0.9, 1.3, l)));
          floor0 = max(floor0, aa * (1.0 - smoothstep(0.4, 0.9, l)));
        }
      } } ${D3 ? '}' : ''}
      amp *= 0.5 * falloff;
      f *= 2.0;
    }
    return vec4(hgt * depth, bright, floor0, 0.0);
  }`;
};

export default {
  craters: {
    doc: 'Impact craters over several size octaves with bowl, raised rim and r^-3 ejecta. Halving scale doubles crater width but not depth, so double depth too. Channels: h signed height (about -0.4..0.1; add to a base), fresh = bright young ejecta, floor = inside mask. On solid recipes p must lie on a sphere.',
    ref: 'Pike 1977 (depth/diameter about 0.2); equilibrium counts follow D^-2, which one constant-density octave per halving reproduces', out: 'vec4', ch: { h: 'x', fresh: 'y', floor: 'z' },
    params: {
      scale: scale(3), octaves: n(5, 1, 10, 'size octaves', 'int'), density: n(0.6, 0, 1, 'fraction of cells with a crater'), size: n(1, 0.2, 1, 'relative radius'), depth: n(1, 0, 3, 'depth multiplier'),
      age: n(0.5, 0, 1, '0 = sharp and fresh, 1 = worn down'), falloff: n(1, 0.5, 1.5, 'relief of small craters relative to large'),
    },
    fn: (o, d) => `craters${d}`, src: (o, d) => crater(d),
  },
  cracks: {
    doc: 'Branching cracks: warped Voronoi edges over levels, finer ones fading in and out. Channels: mask 1 in the crack, id of the plate, edge = distance from the main cracks, depth.',
    ref: 'after Worley 1996; Quilez (Voronoi borders)', dims: [2], out: 'vec4', ch: { mask: 'x', id: 'y', edge: 'z', depth: 'w' },
    params: { scale: scale(4), width: n(0.03, 0.002, 0.3, 'crack width in cells'), levels: n(2, 1, 4, 'branching levels', 'int'), rough: n(0.35, 0, 1, 'wobble of the crack line'), coverage: n(1, 0, 1, 'fraction of cracks present') },
    uses: ['voronoi'], fn: () => 'cracks2',
    src: () => `vec4 cracks2(vec2 p, vec2 scale, float width, int levels, float rough, float coverage, uint seed, float fw, int tile) {
      vec2 f = pt_frq2(scale, tile);
      vec2 per = tile > 0 ? f : vec2(0.0);
      vec2 w = vec2(pt_perlin2(p * f * 2.0, per * 2.0, seed + 5u), pt_perlin2(p * f * 2.0, per * 2.0, seed + 6u));
      w += 0.5 * vec2(pt_perlin2(p * f * 6.0, per * 6.0, seed + 7u), pt_perlin2(p * f * 6.0, per * 6.0, seed + 8u));
      vec2 q = p + w * rough * 0.22 / f;
      float m = 0.0, a = 1.0, id = 0.0, edge = 0.0, dep = 0.0;
      for (int i = 0; i < levels; i++) {
        vec4 v = voronoi2(q, f, 0.95, 0.0, seed + uint(i) * 7919u, tile);
        float gate = 0.5 + 0.5 * pt_perlin2(p * f, tile > 0 ? f : vec2(0.0), seed + 31u + uint(i));
        float g = smoothstep(0.0, 0.25, coverage * 1.3 - gate * (i > 0 ? 1.1 : 0.9));
        float wd = width * g * (0.5 + gate);
        float k = (1.0 - smoothstep(wd * 0.4, wd + fw * max(f.x, f.y), v.x)) * step(0.001, g) * a;
        if (i == 0) { id = v.y; edge = v.x; }
        m = max(m, k);
        dep = max(dep, a * g * (1.0 - smoothstep(0.0, wd * 4.0 + 1e-4, v.x)));
        a *= 0.7;
        f *= 2.0;
      }
      return vec4(m, id, edge, dep);
    }`,
  },
  wood: {
    doc: 'Flat-sawn timber: growth rings as contours of a stretched field that flow round knots. Grain runs along v. Channels: ring (0 early wood .. 1 late wood), fiber = fine pores, knot = mask, field.',
    ref: 'Peachey 1985; Perlin 1985 (solid wood)', dims: [2], out: 'vec4', ch: { ring: 'x', fiber: 'y', knot: 'z', field: 'w' },
    params: { rings: n(10, 1, 60, 'rings across the tile', 'int'), wobble: n(0.5, 0, 2, 'waviness of the grain'), knots: n(0.3, 0, 1, 'knot density'), fibers: n(90, 10, 256, 'fibre frequency across the grain', 'int'), phase: n(0, 0, 100, 'offset; use an id to make planks differ') },
    fn: () => 'wood2',
    src: () => `vec4 wood2(vec2 p, int rings, float wobble, float knots, int fibers, float phase, uint seed, float fw) {
      vec2 q = p + vec2(phase * 0.37, phase * 0.61);
      float r = float(rings);
      float g = pt_perlin2(q * vec2(3.0, 1.0), vec2(3.0, 1.0), seed) * 1.6 + pt_perlin2(q * vec2(8.0, 2.0), vec2(8.0, 2.0), seed + 1u) * 0.5;
      g += pt_perlin2(q * vec2(24.0, 4.0), vec2(24.0, 4.0), seed + 2u) * 0.12;
      float fld = q.x * r + g * wobble * r * 0.12;
      float kn = 0.0, kr = 0.0;
      vec2 per = vec2(4.0, 2.0);
      vec2 k = q * per;
      vec2 i = floor(k);
      for (int y = -1; y <= 1; y++) { for (int x = -1; x <= 1; x++) {
        vec2 c = i + vec2(float(x), float(y));
        uint h = pt_h2(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y), seed + 3u);
        uint h1 = pt_mix(h);
        uint h2 = pt_mix(h1);
        vec2 d = (k - c - 0.3 - 0.4 * vec2(pt_u(h1), pt_u(h2))) * vec2(1.0, 0.62);
        float on = step(pt_u(h), knots);
        float l = dot(d, d);
        float sz = 0.6 + 0.8 * pt_u(pt_mix(h2));
        fld -= on * r * 0.11 * sz * d.x / sqrt(l + 0.004) * exp(-l * 16.0 / sz); // rings squeeze past the knot
        float ki = on * exp(-l * 70.0 / sz);
        if (ki > kn) { kn = ki; kr = sqrt(l) * 26.0; }
      } }
      kn = smoothstep(0.3, 0.55, kn);
      fld = kn > 0.5 ? kr : fld; // the knot has its own concentric rings
      float t = fld - floor(fld);
      float soft = clamp(fw * r * 1.5, 0.02, 0.5);
      float ring = smoothstep(0.1, 0.92, t) * (1.0 - smoothstep(1.0 - soft, 1.0, t)); // slow rise, sharp drop
      float ff = float(fibers);
      float fib = 0.5 + 0.5 * (pt_perlin2(q * vec2(ff, 5.0), vec2(ff, 5.0), seed + 4u) * 0.7 + pt_perlin2(q * vec2(ff * 2.0, 12.0), vec2(ff * 2.0, 12.0), seed + 5u) * 0.5);
      return vec4(mix(ring, 0.45, clamp(fw * r * 2.0 - 0.5, 0.0, 1.0)), clamp(fib, 0.0, 1.0), kn, fld);
    }`,
  },
  strands: {
    doc: 'Layered line segments: scratches, hair, fur, grass, straw, carpet, fibres. Channels: h (later layers on top, tapering), id, along = 0 root .. 1 tip, mask.', dims: [2], out: 'vec4', ch: { h: 'x', id: 'y', along: 'z', mask: 'w' },
    params: {
      scale: scale(8), layers: n(4, 1, 24, 'passes; density and cost grow together', 'int'), len: n(0.9, 0.1, 1, 'segment length in cells'), width: n(0.04, 0.002, 0.3, 'width in cells'),
      angle: n(0.25, 0, 1, 'direction in turns'), spread: n(0.15, 0, 1, 'direction variation; 1 = random'), bend: n(0.2, 0, 1, 'curvature'), density: n(1, 0, 1, 'fraction present'),
    },
    fn: () => 'strands2',
    src: () => `vec4 strands2(vec2 p, vec2 scale, int layers, float len, float width, float angle, float spread, float bend, float density, uint seed, float fw, int tile) {
      vec2 f = pt_frq2(scale, tile);
      vec2 per = tile > 0 ? f : vec2(0.0);
      vec4 best = vec4(0.0);
      float nl = float(layers);
      for (int k = 0; k < layers; k++) {
        uint sd = seed + uint(k) * 7919u;
        vec2 q = p * f + vec2(pt_u(pt_mix(sd)), pt_u(pt_mix(sd + 1u)));
        vec2 i = floor(q);
        for (int y = -1; y <= 1; y++) { for (int x = -1; x <= 1; x++) {
          vec2 c = i + vec2(float(x), float(y));
          uint h = pt_h2(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y), sd);
          float keep = pt_u(h);
          h = pt_mix(h);
          float rx = pt_u(h);
          h = pt_mix(h);
          vec2 d = q - c - vec2(rx, pt_u(h));
          h = pt_mix(h);
          float a = (angle + (pt_u(h) - 0.5) * spread) * TAU;
          h = pt_mix(h);
          vec2 u = vec2(cos(a), sin(a));
          float t = dot(d, u) / len + 0.5;
          float s = dot(d, vec2(-u.y, u.x)) + (pt_u(h) - 0.5) * bend * len * (t * t - 0.25);
          h = pt_mix(h);
          float w = width * (0.5 + pt_u(h)) * (1.0 - 0.85 * t);
          float cv = clamp((w - abs(s)) / max(w * 0.6, fw * f.x) , 0.0, 1.0);
          if (keep <= density && t > 0.0 && t < 1.0 && cv > 0.0) {
            float z = cv * smoothstep(0.0, 0.15, t) * smoothstep(1.0, 0.8, t);
            float v = z * (float(k) + 1.0 + 0.5 * t) / (nl + 0.5);
            if (v > best.x) { best = vec4(v, pt_u(pt_mix(h)), t, z); }
          }
        } }
      }
      return best;
    }`,
  },
  streaks: {
    doc: 'Runs and leaks flowing down (+v) from random starting points: rust bleed, water stains, soot, dripping paint. Output 0..1.', dims: [2],
    params: { scale: scale([24, 2]), width: n(0.35, 0.05, 0.5, 'half-width in cells'), coverage: n(0.5, 0, 1, 'fraction of columns with a streak'), wobble: n(0.3, 0, 1, 'sideways wander') },
    fn: () => 'streaks2',
    src: () => `float streaks2(vec2 p, vec2 scale, float width, float coverage, float wobble, uint seed, int tile) {
      vec2 f = pt_frq2(scale, tile);
      vec2 per = tile > 0 ? f : vec2(0.0);
      vec2 q = p * f;
      q += vec2(wobble * pt_perlin2(p * vec2(4.0, 6.0), tile > 0 ? vec2(4.0, 6.0) : vec2(0.0), seed + 9u), 0.0);
      vec2 i = floor(q);
      float m = 0.0;
      for (int y = -1; y <= 0; y++) { for (int x = -1; x <= 1; x++) {
        vec2 c = i + vec2(float(x), float(y));
        uint h = pt_h2(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y), seed);
        uint h1 = pt_mix(h);
        uint h2 = pt_mix(h1);
        uint h3 = pt_mix(h2);
        float l = 0.2 + 0.8 * pt_u(h3);
        float t = (q.y - c.y - pt_u(h1) * 0.9) / l;
        float s = abs(q.x - c.x - 0.5 - 0.6 * (pt_u(h2) - 0.5));
        float w = width * (0.4 + 0.6 * pt_u(pt_mix(h3)));
        float k = smoothstep(0.0, 0.03, t) * (1.0 - smoothstep(0.1, 1.0, t)) * (1.0 - smoothstep(w * 0.3, w, s));
        m = max(m, k * step(pt_u(h), coverage));
      } }
      return m;
    }`,
  },
  ripples: {
    doc: 'Wind ripples and dunes: asymmetric crests with a gentle windward and steep lee side, wandering and merging. Crests run across v. Channels: h, lee = mask of the slip face.',
    ref: 'Bagnold 1941; Werner 1995 for the simulated counterpart', dims: [2], out: 'vec4', ch: { h: 'x', lee: 'y' },
    params: { count: n(12, 1, 128, 'crests per tile', 'int'), wander: n(0.8, 0, 4, 'crest wander in wavelengths'), skew: n(0.72, 0.5, 0.95, '0.5 = symmetric, higher = steeper lee side'), scale: n(3, 1, 16, 'wander frequency', 'int') },
    fn: () => 'ripples2',
    src: () => `vec4 ripples2(vec2 p, int count, float wander, float skew, int scale, uint seed) {
      vec2 per = vec2(float(scale), float(scale) * 2.0);
      float n = pt_perlin2(p * per, per, seed) + 0.15 * pt_perlin2(p * per * 3.0, per * 3.0, seed + 1u);
      float x = p.y * float(count) + wander * n;
      float t = x - floor(x);
      float lee = step(skew, t);
      float h = lee > 0.5 ? (1.0 - t) / (1.0 - skew) : t / skew;
      float a = 0.6 + 0.4 * clamp(0.5 + pt_perlin2(p * per * 2.0, per * 2.0, seed + 2u), 0.0, 1.0);
      return vec4(a * h * h * (3.0 - 2.0 * h), lee, 0.0, 0.0);
    }`,
  },
  flow: {
    doc: 'Line-integral-convolution look: noise smeared along a swirling field. Brushed paint, marble slabs, hair-like wood figure, agate.', ref: 'Cabral & Leedom 1993', dims: [2],
    params: { scale: n(3, 1, 16, 'swirls per tile', 'int'), detail: n(64, 8, 256, 'streak fineness', 'int'), smear: n(12, 4, 40, 'smear samples each way (cost)', 'int'), reach: n(0.06, 0.005, 0.3, 'smear length in tiles') },
    fn: () => 'flow2', uses: ['curl'],
    src: () => `float flow2(vec2 p, int scale, int detail, int smear, float reach, uint seed) {
      float d = float(detail), s = 0.0, n = 0.0;
      float st = reach / float(smear);
      for (int k = 0; k < 2; k++) {
        vec2 q = p;
        float sg = k == 0 ? st : -st;
        for (int i = 0; i < smear; i++) {
          vec2 v = curl2(q, vec2(float(scale)), seed, 1);
          q += sg * v / (length(v) + 0.05);
          float w = 1.0 - float(i) / float(smear);
          s += w * pt_value2(q * d, vec2(d), seed + 1u);
          n += w;
        }
      }
      return clamp(0.5 + 1.1 * s / n, 0.0, 1.0);
    }`,
  },
};
