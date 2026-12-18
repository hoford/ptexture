// Simulated techniques. Each is an init kernel plus a step kernel that reads neighbours of a periodic grid
// with cell(x, y). C++/Java/JS run them once at start-up; shaders get them as ping-pong passes or a baked map.
// Kernel parameters bound by name: x, y = cell, n = grid size, fr = step number, uv = cell centre, src = input value.
const n = (d, min, max, doc, t = 'float') => ({ t, d, min, max, doc });
const GS = { coral: [0.0545, 0.062], maze: [0.029, 0.057], spots: [0.0367, 0.0649], holes: [0.039, 0.058], worms: [0.058, 0.065] };

export default {
  reaction_diffusion: {
    doc: 'Gray-Scott reaction-diffusion (Turing patterns): coral, mazes, spots, holes. `grid` sets how many features fit a tile (one is about 10 cells wide). Channels: v (0..1), u.',
    ref: 'Turing 1952; Gray & Scott 1984; Pearson 1993; Turk 1991; Witkin & Kass 1991', dims: [2], out: 'vec4', ch: { v: '($.y * 2.6)', u: 'x' },
    opts: { pattern: Object.keys(GS) }, defaults: o => ({ feed: GS[o.pattern][0], kill: GS[o.pattern][1] }),
    params: { feed: n(0.0545, 0.01, 0.1, 'feed rate (default from pattern)'), kill: n(0.062, 0.03, 0.07, 'kill rate (default from pattern)'), stretch: n(0, -0.6, 0.6, 'directional diffusion: stripes along u (+) or v (-)') },
    sim: { grid: 128, steps: 4000, init: 'rd_init', step: 'rd_step' },
    src: () => `vec4 rd_init(int x, int y, uint seed) {
      float r = pt_u(pt_h2(x / 5, y / 5, seed));
      return r < 0.18 ? vec4(0.5, 0.25 + 0.1 * pt_u(pt_h2(x, y, seed)), 0.0, 0.0) : vec4(1.0, 0.0, 0.0, 0.0);
    }
    vec4 rd_step(int x, int y, int n, float feed, float kill, float stretch) {
      int xm = pt_in(x - 1, n), xp = pt_in(x + 1, n), ym = pt_in(y - 1, n), yp = pt_in(y + 1, n);
      vec4 c = cell(x, y);
      vec4 l = (cell(xm, y) + cell(xp, y)) * 0.2 * (1.0 + stretch) + (cell(x, ym) + cell(x, yp)) * 0.2 * (1.0 - stretch)
        + (cell(xm, ym) + cell(xp, ym) + cell(xm, yp) + cell(xp, yp)) * 0.05 - c;
      float r = c.x * c.y * c.y;
      return vec4(c.x + l.x - r + feed * (1.0 - c.x), c.y + 0.5 * l.y + r - (feed + kill) * c.y, 0.0, 0.0);
    }`,
  },
  turing: {
    doc: 'Short-range activation, long-range inhibition: zebra, leopard, fingerprint and fish-skin patterns in few steps. Output 0..1.', ref: 'Turing 1952; Gierer & Meinhardt 1972; Young 1984', dims: [2], out: 'vec4', ch: { v: 'x' },
    params: { balance: n(0, -1, 1, 'spots of low (-) .. stripes (0) .. spots of high (+)'), radius: n(6, 3, 10, 'inhibition radius in cells; sets stripe width', 'int'), stretch: n(1, 0.5, 2, 'anisotropy; other than 1 gives parallel stripes'), angle: n(0, 0, 1, 'anisotropy direction in turns') },
    sim: { grid: 128, steps: 30, init: 'tu_init', step: 'tu_step' },
    src: () => `vec4 tu_init(int x, int y, uint seed) { return vec4(pt_u(pt_h2(x, y, seed)), 0.0, 0.0, 0.0); }
    vec4 tu_step(int x, int y, int n, float balance, int radius, float stretch, float angle) {
      float a = 0.0, b = 0.0, na = 0.0, nb = 0.0, r = float(radius);
      vec2 u = vec2(cos(angle * TAU), sin(angle * TAU));
      for (int j = -radius; j <= radius; j++) { for (int i = -radius; i <= radius; i++) {
        vec2 d = vec2(float(i), float(j));
        d = vec2(dot(d, u) * stretch, dot(d, vec2(-u.y, u.x)) / stretch) / r;
        float q = dot(d, d);
        if (q <= 1.0) {
          float v = cell(pt_in(x + i, n), pt_in(y + j, n)).x;
          float wa = max(1.0 - q * 3.2, 0.0), wb = 1.0 - q;
          a += v * wa; na += wa;
          b += v * wb; nb += wb;
        }
      } }
      float s = a / na - b / nb + balance * 0.04;
      return vec4(clamp(cell(x, y).x * 0.5 + 0.25 + s * 4.0, 0.0, 1.0), 0.0, 0.0, 0.0);
    }`,
  },
  bz: {
    doc: 'Belousov-Zhabotinsky style excitable medium: rotating spirals and target waves; agate, alien growth, magic. Channels: a, b, c (three reagents).', ref: 'Zhabotinsky 1964; Ball 1994 / Turner 2009 discretisation', dims: [2], out: 'vec4', ch: { a: 'x', b: 'y', c: 'z' },
    params: { alpha: n(1.2, 0.8, 1.5, 'growth of a') },
    sim: { grid: 160, steps: 220, init: 'bz_init', step: 'bz_step' },
    src: () => `vec4 bz_init(int x, int y, uint seed) { return vec4(pt_u(pt_h2(x, y, seed)), pt_u(pt_h2(x, y, seed + 1u)), pt_u(pt_h2(x, y, seed + 2u)), 0.0); }
    vec4 bz_step(int x, int y, int n, float alpha) {
      vec4 s = vec4(0.0);
      for (int j = -1; j <= 1; j++) { for (int i = -1; i <= 1; i++) { s += cell(pt_in(x + i, n), pt_in(y + j, n)); } }
      vec3 m = s.xyz / 9.0;
      vec3 r = m + m * (vec3(alpha, 1.0, 1.0) * m.yzx - vec3(1.0, alpha, 1.0) * m.zxy);
      return vec4(clamp(r, vec3(0.0), vec3(1.0)), 0.0);
    }`,
  },
  erosion: {
    doc: 'Erodes any height input: flow accumulates downhill, rivers incise (stream power), slopes creep, pits fill. Dendritic valleys. Channels: h, flow (0..1, log drainage), cut = material removed.',
    ref: 'Musgrave et al. 1989; Whipple & Tucker 1999 (stream power law); Cordonnier et al. 2016; gather formulation original', dims: [2], out: 'vec4', ch: { h: 'x', flow: 'y', cut: '($.w - $.x)' },
    params: { src: { input: true, doc: 'height expression, 0..1' }, strength: n(0.5, 0, 2, 'river incision'), creep: n(0.3, 0, 1, 'slope smoothing'), relief: n(0.25, 0.02, 1, 'terrain height / tile width; steeper erodes faster') },
    sim: { grid: 192, steps: 400, init: 'er_init', step: 'er_step' },
    src: () => `vec4 er_init(float src) { return vec4(src, 0.0, 1.0, src); }
    vec4 er_step(int x, int y, int n, float strength, float creep, float relief) {
      vec4 c = cell(x, y);
      float k = relief * float(n);
      float area = 1.0, sum = 0.0, lo = 1e6, steep = 0.0, lap = 0.0;
      for (int j = -1; j <= 1; j++) { for (int i = -1; i <= 1; i++) { if (i != 0 || j != 0) {
        vec4 q = cell(pt_in(x + i, n), pt_in(y + j, n));
        float inv = i == 0 || j == 0 ? 1.0 : 0.70710678;
        float s = (c.x - q.x) * inv * k;
        lo = min(lo, q.x);
        lap += (q.x - c.x) * inv * inv;
        if (s > 0.0) { sum += s * s; steep = max(steep, s); }
        // q.z is the neighbour's total outgoing weight, q.y its stored log drainage, both one step old
        else { area += s * s / max(q.z, 1e-6) * (exp(q.y * 11.0) - 1.0); }
      } } }
      area = min(area, float(n * n));
      float cut = strength * 0.02 * sqrt(area) * steep / k;
      float h = c.x - min(cut, 0.4 * max(c.x - lo, 0.0)) + creep * 0.05 * lap;
      h = h < lo ? mix(h, lo, 0.5) : h; // pits silt up
      return vec4(h, log(area + 1.0) / 11.0, max(sum, 1e-6), c.w);
    }`,
  },
  blur: {
    doc: 'Gaussian blur of any input. cavity = input - blurred: positive on bumps, negative in hollows, the standard mask for dirt and wear.', ref: 'standard', dims: [2], out: 'vec4', ch: { v: 'x', cavity: '($.y - $.x)' },
    params: { src: { input: true, doc: 'expression to blur' }, radius: n(0.03, 0.002, 0.2, 'standard deviation in tile units') },
    sim: { grid: 256, fixedSteps: () => 2, init: 'bl_init', step: 'bl_step' },
    src: () => `vec4 bl_init(float src) { return vec4(src, src, 0.0, 0.0); }
    vec4 bl_step(int x, int y, int n, int fr, float radius) {
      float s = 0.0, m = 0.0, r = max(radius * float(n), 0.3);
      int w = min(int(r * 2.5) + 1, n / 2);
      for (int i = -w; i <= w; i++) {
        float g = exp(-0.5 * float(i * i) / (r * r));
        s += g * (fr == 0 ? cell(pt_in(x + i, n), y).x : cell(x, pt_in(y + i, n)).x);
        m += g;
      }
      return vec4(s / m, cell(x, y).y, 0.0, 0.0);
    }`,
  },
  sdf: {
    doc: 'Distance from any mask (src > 0.5), by jump flooding. Output in tile units: outlines, worn edges, shorelines, halos.', ref: 'Rong & Tan 2006 (jump flooding)', dims: [2], out: 'vec4', ch: { d: 'z' },
    params: { src: { input: true, doc: 'mask expression; distance is 0 where it exceeds 0.5' } },
    sim: { grid: 256, fixedSteps: n => Math.ceil(Math.log2(n)) + 1, init: 'df_init', step: 'df_step' },
    src: () => `vec4 df_init(int x, int y, float src) { return src > 0.5 ? vec4(float(x), float(y), 0.0, 1.0) : vec4(0.0, 0.0, 2.0, 0.0); }
    vec4 df_step(int x, int y, int n, int fr) {
      int o = max(n >> uint(fr + 1), 1);
      vec4 b = cell(x, y);
      float fn0 = float(n);
      for (int j = -1; j <= 1; j++) { for (int i = -1; i <= 1; i++) {
        vec4 q = cell(pt_in(x + i * o, n), pt_in(y + j * o, n));
        if (q.w > 0.5) {
          vec2 d = abs(q.xy - vec2(float(x), float(y)));
          float l = length(min(d, fn0 - d)) / fn0;
          if (l < b.z) { b = vec4(q.xy, l, 1.0); }
        }
      } }
      return b;
    }`,
  },
};
