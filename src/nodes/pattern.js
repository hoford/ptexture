// Man-made and regular patterns. Distances called `edge` are 0 at the joint and grow towards the middle.
const n = (d, min, max, doc, t = 'float') => ({ t, d, min, max, doc });
const PROFILE = `float pt_profile(float e, float bevel, float fw) { return smoothstep(0.0, max(bevel, fw), e); }`;
const BOX = `float pt_box(vec2 p, vec2 half0, float r) { // signed distance to a rounded box, positive inside
  vec2 q = abs(p) - half0 + r;
  return r - length(max(q, vec2(0.0))) - min(max(q.x, q.y), 0.0);
}`;

export default {
  brick: {
    doc: 'Brick, block or tile courses. Channels: h = profile (0 joint .. 1 face), id = random per brick, edge = distance from joint in brick heights, course = random per row.',
    ref: 'Ebert et al. 1994 (shingle/brick shader)', dims: [2], out: 'vec4', ch: { h: 'x', id: 'y', edge: 'z', course: 'w' },
    params: {
      cols: n(4, 1, 64, 'bricks per row', 'int'), rows: { ...n(12, 1, 128, 'courses per tile (even for running bond)', 'int'), multiple: () => 2 }, mortar: n(0.12, 0, 0.5, 'joint width / brick height'),
      bevel: n(0.08, 0.005, 0.5, 'edge softness / brick height'), offset: n(0.5, 0, 1, 'shift of alternate courses: 0.5 running bond, 0 stack bond'), round: n(0.05, 0, 0.5, 'corner radius / brick height'), jitter: n(0, 0, 1, 'irregular brick lengths'),
    },
    fn: () => 'brick2',
    src: () => `${PROFILE} ${BOX}
    vec4 brick2(vec2 p, int cols, int rows, float mortar, float bevel, float offset, float round, float jitter, uint seed, float fw) {
      float r = float(rows), c = float(cols);
      float row = floor(p.y * r);
      int iy = pt_wrap(row, r);
      float x = p.x * c + offset * wrapf(float(iy), 2.0);
      float col = floor(x);
      // each vertical joint moves by a hash of its own index
      float j0 = (pt_u(pt_h2(pt_wrap(col, c), iy, seed + 77u)) - 0.5) * 0.7 * jitter;
      float j1 = (pt_u(pt_h2(pt_wrap(col + 1.0, c), iy, seed + 77u)) - 0.5) * 0.7 * jitter;
      float f = x - col;
      float sh = f < j0 ? -1.0 : (f > 1.0 + j1 ? 1.0 : 0.0);
      col += sh;
      float a = (pt_u(pt_h2(pt_wrap(col, c), iy, seed + 77u)) - 0.5) * 0.7 * jitter;
      float b = 1.0 + (pt_u(pt_h2(pt_wrap(col + 1.0, c), iy, seed + 77u)) - 0.5) * 0.7 * jitter;
      f = x - col;
      float asp = r / c; // brick length in units of its height
      vec2 q = vec2((f - 0.5 * (a + b)) * asp, p.y * r - row - 0.5);
      float d = pt_box(q, vec2(0.5 * (b - a) * asp, 0.5) - 0.5 * mortar, round);
      uint h = pt_h2(pt_wrap(col, c), iy, seed);
      return vec4(pt_profile(d, bevel, fw * r), pt_u(h), max(d, 0.0), pt_u(pt_h2(iy, 911, seed)));
    }`,
  },
  hex: {
    doc: 'Hexagonal tiles. Channels: h profile, id, edge.', dims: [2], out: 'vec4', ch: { h: 'x', id: 'y', edge: 'z' },
    params: { cols: n(8, 1, 64, 'hexagons per row; rows are chosen to stay near-regular', 'int'), gap: n(0.06, 0, 0.5, 'joint width in cells'), bevel: n(0.05, 0.005, 0.5, 'edge softness in cells') },
    fn: () => 'hex2',
    src: () => `${PROFILE}
    vec4 hex2(vec2 p, int cols, float gap, float bevel, uint seed, float fw) {
      float c = float(cols);
      float r = 2.0 * max(floor(c / SQRT3 + 0.5), 1.0);
      vec2 q = vec2(p.x * c, p.y * r * SQRT3 * 0.5);
      vec2 s = vec2(1.0, SQRT3);
      vec2 ca = floor(q / s + 0.5), cb = floor(q / s);
      vec2 a = q - ca * s, b = q - (cb + 0.5) * s;
      float pick = step(dot(a, a), dot(b, b));
      vec2 d = mix(b, a, pick);
      float row = mix(2.0 * cb.y + 1.0, 2.0 * ca.y, pick);
      float col = mix(cb.x, ca.x, pick);
      float e = 0.5 - max(abs(d.x), dot(abs(d), vec2(0.5, 0.5 * SQRT3))) - 0.5 * gap;
      return vec4(pt_profile(e, bevel, fw * c), pt_u(pt_h2(pt_wrap(col, c), pt_wrap(row, r), seed)), max(e, 0.0), 0.0);
    }`,
  },
  herringbone: {
    doc: 'Herringbone parquet or paving. Channels: h profile, id, edge, vertical (0/1, use it to turn the grain).', dims: [2], out: 'vec4', ch: { h: 'x', id: 'y', edge: 'z', vertical: 'w' },
    params: { scale: n(1, 1, 16, 'repeats per tile', 'int'), ratio: n(4, 2, 8, 'plank length / width', 'int'), gap: n(0.05, 0, 0.5, 'joint width / plank width'), bevel: n(0.05, 0.005, 0.5, 'edge softness / plank width') },
    fn: () => 'herringbone2',
    src: () => `${PROFILE} ${BOX}
    vec4 herringbone2(vec2 p, int scale, int ratio, float gap, float bevel, uint seed, float fw) {
      float l = float(ratio);
      float per = 2.0 * l * float(scale);
      vec2 q = p * per;
      vec2 i = floor(q);
      float k = wrapf(i.x - i.y, 2.0 * l);
      float vert = step(l, k);
      vec2 o = vert > 0.5 ? vec2(i.x, i.y - (2.0 * l - 1.0 - k)) : vec2(i.x - k, i.y); // plank origin
      vec2 s = vert > 0.5 ? vec2(1.0, l) : vec2(l, 1.0);
      float d = pt_box(q - o - 0.5 * s, 0.5 * s - 0.5 * gap, 0.0);
      return vec4(pt_profile(d, bevel, fw * per), pt_u(pt_h2(pt_wrap(o.x, per), pt_wrap(o.y, per), seed)), max(d, 0.0), vert);
    }`,
  },
  basket: {
    doc: 'Basket-weave paving: blocks of parallel strips alternating direction. Channels: h, id, edge, vertical.', dims: [2], out: 'vec4', ch: { h: 'x', id: 'y', edge: 'z', vertical: 'w' },
    params: { scale: { ...n(6, 2, 64, 'blocks per tile (even)', 'int'), multiple: () => 2 }, strips: n(2, 1, 8, 'strips per block', 'int'), gap: n(0.06, 0, 0.5, 'joint width / strip width'), bevel: n(0.06, 0.005, 0.5, 'edge softness / strip width') },
    fn: () => 'basket2',
    src: () => `${PROFILE} ${BOX}
    vec4 basket2(vec2 p, int scale, int strips, float gap, float bevel, uint seed, float fw) {
      float per = float(scale), m = float(strips);
      vec2 q = p * per;
      vec2 i = floor(q);
      vec2 f = q - i;
      float vert = wrapf(i.x + i.y, 2.0);
      vec2 g = vert > 0.5 ? f.yx : f;
      float k = floor(g.y * m);
      float d = pt_box(vec2((g.x - 0.5) * m, g.y * m - k - 0.5), vec2(0.5 * m, 0.5) - 0.5 * gap, 0.0);
      return vec4(pt_profile(d, bevel, fw * per * m), pt_u(pt_h3(pt_wrap(i.x, per), pt_wrap(i.y, per), int(k), seed)), max(d, 0.0), vert);
    }`,
  },
  panels: {
    doc: 'Recursively split rectangles: ashlar stone, sci-fi plating, city blocks, circuit zones. Channels: h profile, id, edge (cells), size.', ref: 'guillotine / k-d subdivision', dims: [2], out: 'vec4', ch: { h: 'x', id: 'y', edge: 'z', size: 'w' },
    params: { scale: n(3, 1, 32, 'top-level cells per tile', 'int'), splits: n(4, 0, 8, 'maximum subdivisions', 'int'), chance: n(0.75, 0, 1, 'chance that a cell splits again'), gap: n(0.03, 0, 0.3, 'joint width in cells'), bevel: n(0.02, 0.002, 0.3, 'edge softness in cells') },
    fn: () => 'panels2',
    src: () => `${PROFILE}
    vec4 panels2(vec2 p, int scale, int splits, float chance, float gap, float bevel, uint seed, float fw) {
      float per = float(scale);
      vec2 q = p * per;
      vec2 i = floor(q);
      vec2 f = q - i, lo = vec2(0.0), hi = vec2(1.0);
      uint h = pt_h2(pt_wrap(i.x, per), pt_wrap(i.y, per), seed);
      for (int k = 0; k < splits; k++) {
        h = pt_mix(h);
        if (k > 0 && pt_u(h) > chance) { break; }
        h = pt_mix(h);
        float t = 0.3 + 0.4 * pt_u(h);
        vec2 s = hi - lo;
        if (s.x > s.y) {
          float m = mix(lo.x, hi.x, t);
          if (f.x < m) { hi = vec2(m, hi.y); h = pt_mix(h + 1u); } else { lo = vec2(m, lo.y); h = pt_mix(h + 2u); }
        } else {
          float m = mix(lo.y, hi.y, t);
          if (f.y < m) { hi = vec2(hi.x, m); h = pt_mix(h + 3u); } else { lo = vec2(lo.x, m); h = pt_mix(h + 4u); }
        }
      }
      vec2 e = min(f - lo, hi - f);
      float d = min(e.x, e.y) - 0.5 * gap;
      vec2 s = hi - lo;
      return vec4(pt_profile(d, bevel, fw * per), pt_u(pt_mix(h)), max(d, 0.0), s.x * s.y);
    }`,
  },
  weave: {
    doc: 'Woven cloth, rattan or chain-link-like over/under threads. Channels: h thread height, warp (1 = vertical thread on top), id = random per thread, cross = position across the thread.', dims: [2], out: 'vec4', ch: { h: 'x', warp: 'y', id: 'z', cross: 'w' },
    opts: { weave: ['plain', 'twill', 'satin', 'basket'] }, defaults: o => (o.weave === 'satin' ? { threads: 30 } : {}),
    params: { threads: { t: 'vec', d: 32, min: 4, max: 256, doc: 'threads per tile, or [x, y]; multiple of 4 (twill, basket), 5 (satin) or 2 (plain)', multiple: o => ({ plain: 2, twill: 4, basket: 4, satin: 5 })[o.weave] }, width: n(0.9, 0.3, 1, 'thread width / spacing') },
    fn: o => `weave2_${o.weave}`,
    src: o => `vec4 weave2_${o.weave}(vec2 p, vec2 threads, float width, uint seed, float fw) {
      vec2 per = floor(threads + 0.5);
      vec2 q = p * per;
      vec2 i = floor(q);
      vec2 f = q - i - 0.5;
      ${{ plain: 'float over = wrapf(i.x + i.y, 2.0);', twill: 'float k = wrapf(i.x - i.y, 4.0); float over = step(k, 1.5);', satin: 'float k = wrapf(i.x * 2.0 + i.y, 5.0); float over = step(0.5, k);', basket: 'float over = wrapf(floor(i.x * 0.5) + floor(i.y * 0.5), 2.0);' }[o.weave]}
      vec2 n = sqrt(max(1.0 - 4.0 * f * f / (width * width), vec2(0.0))); // round thread section
      // threads dive at the ends of a float; phase follows position along the visible run
      float along = over > 0.5 ? f.y : f.x;
      ${{ plain: 'float ph = along;', twill: 'float ph = over > 0.5 ? (along + (k < 0.5 ? 0.5 : -0.5)) * 0.5 : (along + (k < 2.5 ? -0.5 : 0.5)) * 0.5;', satin: 'float ph = over > 0.5 ? (along + k - 2.5) * 0.25 : along;', basket: 'float ph = (along + (wrapf(over > 0.5 ? i.y : i.x, 2.0) < 0.5 ? -0.5 : 0.5)) * 0.5;' }[o.weave]}
      float lift = 0.5 + 0.5 * cos(PI * clamp(ph * 2.0, -1.0, 1.0));
      float top = over > 0.5 ? n.x : n.y;
      float under = over > 0.5 ? n.y : n.x;
      float h = max(top * (0.55 + 0.45 * lift), under * 0.45 * (1.0 - 0.5 * lift));
      float blur = clamp(fw * max(per.x, per.y) * 1.5 - 0.5, 0.0, 1.0);
      float id = over > 0.5 ? pt_u(pt_h2(pt_wrap(i.x, per.x), 1, seed)) : pt_u(pt_h2(pt_wrap(i.y, per.y), 2, seed));
      return vec4(mix(h, 0.6, blur), over, id, over > 0.5 ? f.x : f.y);
    }`,
  },
  knit: {
    doc: 'Stockinette knit: columns of interlocking V stitches. Channels: h, id per stitch, cross = position across the yarn.', dims: [2], out: 'vec4', ch: { h: 'x', id: 'y', cross: 'z' },
    params: { cols: n(16, 2, 128, 'stitches per row', 'int'), rows: n(20, 2, 128, 'rows per tile', 'int'), width: n(0.3, 0.1, 0.5, 'yarn thickness') },
    fn: () => 'knit2',
    src: () => `vec4 knit2(vec2 p, int cols, int rows, float width, uint seed) {
      vec2 per = vec2(float(cols), float(rows));
      vec2 q = p * per;
      float ix = floor(q.x);
      float x = q.x - ix - 0.5;
      float s = x < 0.0 ? -1.0 : 1.0;
      float best = 0.0, id = 0.0, cr = 0.0;
      for (int k = -1; k <= 1; k++) { // each leg leans outwards and overlaps the stitch above
        float y0 = q.y - abs(x) * 1.5;
        float iy = floor(y0) + float(k);
        vec2 d = vec2(abs(x) - 0.25, y0 - iy - 0.5);
        float c = d.y / (width * 2.2);
        float l = d.x / 0.27;
        float h = sqrt(max(1.0 - c * c, 0.0)) * sqrt(max(1.0 - l * l, 0.0));
        if (h > best) { best = h; cr = c; id = pt_u(pt_h3(pt_wrap(ix, per.x), pt_wrap(iy, per.y), int(s), seed)); }
      }
      return vec4(best, id, cr, 0.0);
    }`,
  },
  scales: {
    doc: 'Overlapping rows: fish or dragon scales, roof shingles, slates, feathers. Channels: h (rises to the exposed lower edge), id, edge = distance from rim, down = 0 at top .. 1 at tip.', dims: [2], out: 'vec4', ch: { h: 'x', id: 'y', edge: 'z', down: 'w' },
    opts: { shape: ['round', 'pointed', 'square'] },
    params: { cols: n(8, 1, 64, 'scales per row', 'int'), rows: { ...n(10, 2, 128, 'rows per tile (even)', 'int'), multiple: () => 2 }, gap: n(0.04, 0, 0.3, 'side gap (square)'), jitter: n(0, 0, 1, 'uneven tips') },
    fn: o => `scales2_${o.shape}`,
    src: o => `vec4 scales2_${o.shape}(vec2 p, int cols, int rows, float gap, float jitter, uint seed) {
      vec2 per = vec2(float(cols), float(rows));
      vec2 q = p * per;
      float row = floor(q.y);
      vec4 res = vec4(0.0);
      for (int k = 1; k >= -1; k = k - 1) { // nearest layer first: rows further up the roof lie on top
        float r = row - float(k);
        int iy = pt_wrap(r, per.y);
        float x = q.x + 0.5 * wrapf(float(iy), 2.0);
        float c = floor(x);
        uint h = pt_h2(pt_wrap(c, per.x), iy, seed);
        float y = q.y - r; // 0 at the top of this scale, about 2 at the tip
        float fx = x - c - 0.5;
        float tip = 1.9 - 0.35 * jitter * pt_u(h);
        float e = ${{ round: 'min(tip - 1.0 * (1.0 - sqrt(max(1.0 - 4.0 * fx * fx, 0.0))) - y, 1.0)', pointed: 'min(tip - 1.9 * abs(fx) - y, 1.0)', square: 'min(tip - y, (0.5 - 0.5 * gap - abs(fx)) * 2.0)' }[o.shape]};
        if (e > 0.0 && y >= 0.0) {
          float t = clamp(y / 1.9, 0.0, 1.0);
          res = vec4((0.25 + 0.75 * t) * smoothstep(0.0, 0.12, e), pt_u(pt_mix(h)), e, t);
          break;
        }
      }
      return res;
    }`,
  },
  truchet: {
    doc: 'Truchet tiles: randomly turned arcs or diagonals that join into mazes, pipes and ornament. Channels: d = distance to the line in cells, id.', ref: 'Truchet 1704; Smith 1987', dims: [2], out: 'vec4', ch: { d: 'x', id: 'y' }, opts: { shape: ['arc', 'diagonal'] },
    params: { scale: n(8, 1, 128, 'cells per tile', 'int') },
    fn: o => `truchet2_${o.shape}`,
    src: o => `vec4 truchet2_${o.shape}(vec2 p, int scale, uint seed) {
      float per = float(scale);
      vec2 q = p * per;
      vec2 i = floor(q);
      uint h = pt_h2(pt_wrap(i.x, per), pt_wrap(i.y, per), seed);
      vec2 f = q - i;
      f = pt_u(h) < 0.5 ? f : vec2(1.0 - f.x, f.y);
      float d = ${o.shape === 'arc' ? 'min(abs(length(f) - 0.5), abs(length(f - 1.0) - 0.5))' : 'min(abs(f.x + f.y - 1.0) * 0.70710678, min(length(f), length(f - 1.0)))'};
      return vec4(d, pt_u(pt_mix(h)), 0.0, 0.0);
    }`,
  },
  grid: {
    doc: 'Square grid lines, checkerboard and cell ids. Channels: d = distance to nearest grid line (cells), checker 0/1, id.', dims: [2], out: 'vec4', ch: { d: 'x', checker: 'y', id: 'z' },
    params: { scale: { t: 'vec', d: 8, min: 1, max: 256, doc: 'cells per tile, or [x, y] (even for checker)' } },
    fn: () => 'grid2',
    src: () => `vec4 grid2(vec2 p, vec2 scale, uint seed) {
      vec2 per = floor(scale + 0.5);
      vec2 q = p * per;
      vec2 i = floor(q);
      vec2 f = 0.5 - abs(q - i - 0.5);
      return vec4(min(f.x, f.y), wrapf(i.x + i.y, 2.0), pt_u(pt_h2(pt_wrap(i.x, per.x), pt_wrap(i.y, per.y), seed)), 0.0);
    }`,
  },
  scatter: {
    doc: 'Randomly scattered shapes with size and shape variation, upper ones covering lower ones: pebbles, gravel, rivets, leaves, flakes, stars. Channels: h dome height, id, edge = distance inside the rim, mask.',
    ref: 'Worley 1996; bombing/splatting, Glanville 2004', dims: [2], out: 'vec4', ch: { h: 'x', id: 'y', edge: 'z', mask: 'w' },
    opts: { shape: ['round', 'angular', 'disc'] },
    params: {
      scale: scaleP(10), layers: n(2, 1, 6, 'overlapping passes; more = denser', 'int'), size: n(0.45, 0.02, 0.6, 'largest radius in cells'), vary: n(0.6, 0, 1, 'size variation (small ones are commoner)'),
      stretch: n(0.4, 0, 0.8, 'elongation'), jitter: n(1, 0, 1, 'position randomness'), density: n(1, 0, 1, 'fraction of cells used'),
    },
    fn: o => `scatter2_${o.shape}`,
    src: o => `vec4 scatter2_${o.shape}(vec2 p, vec2 scale, int layers, float size, float vary, float stretch, float jitter, float density, uint seed, float fw, int tile) {
      vec2 f = pt_frq2(scale, tile);
      vec2 per = tile > 0 ? f : vec2(0.0);
      vec4 best = vec4(0.0);
      for (int k = 0; k < layers; k++) {
        vec2 q = p * f + 0.5 * float(k);
        vec2 i = floor(q);
        uint sd = seed + uint(k) * 7919u;
        for (int y = -1; y <= 1; y++) { for (int x = -1; x <= 1; x++) {
          vec2 c = i + vec2(float(x), float(y));
          uint h = pt_h2(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y), sd);
          float keep = pt_u(h);
          h = pt_mix(h);
          float rx = pt_u(h);
          h = pt_mix(h);
          vec2 d = q - c - 0.5 - (vec2(rx, pt_u(h)) - 0.5) * jitter;
          h = pt_mix(h);
          float r = pt_u(h);
          r = size * (1.0 - vary * (1.0 - r * r));
          h = pt_mix(h);
          vec2 u = pt_dir(h);
          d = vec2(dot(d, u), dot(d, vec2(-u.y, u.x)));
          h = pt_mix(h);
          float st = 1.0 - stretch * pt_u(h);
          ${o.shape === 'angular'
            ? 'vec2 e = abs(vec2(d.x, d.y / st)); float l = max(max(e.x, e.y), dot(e, vec2(0.75)) + 0.12 * d.x) / r;'
            : 'float l = length(vec2(d.x, d.y / st)) / r;'}
          if (keep <= density && l < 1.0) {
            h = pt_mix(h);
            float dome = ${o.shape === 'disc' ? 'smoothstep(0.0, max(0.1, fw * f.x / r), 1.0 - l) * (0.5 + 0.5 * pt_u(h))' : o.shape === 'angular' ? 'r / size * (0.35 * smoothstep(1.0, 0.75, l) + 0.4 * (1.0 - l) + 0.25 * (0.5 + d.x / r * 0.5) * smoothstep(1.0, 0.8, l))' : 'r / size * sqrt(1.0 - l * l)'};
            if (dome > best.x) { best = vec4(dome, pt_u(pt_mix(h)), (1.0 - l) * r, 1.0); }
          }
        } }
      }
      return best;
    }`,
  },
};
function scaleP(d) { return { t: 'vec', d, min: 1, max: 128, doc: 'cells per tile; a number, or [x, y] to stretch' }; }
