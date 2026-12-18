// Software preview: a raking-light close-up of one tile beside a sphere. Solid recipes show two views of the sphere.
import { png } from './png.js';
import { toSrgb } from './bake.js';

const norm = v => { const l = 1 / Math.hypot(...v); return v.map(c => c * l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// After the Khronos PBR Neutral curve, without its toe: leaves base colours as authored and only compresses highlights.
function tone(c) {
  c = c.map(v => v * 0.8);
  const peak = Math.max(...c); if (peak < 0.76) return c;
  const np = 1 - 0.0576 / (peak - 0.52), g = 1 - 1 / (0.15 * (peak - np) + 1);
  return c.map(v => v * np / peak * (1 - g) + np * g);
}
// Simple studio: y up, bright soft box overhead, warm floor bounce. Roughness blurs it.
function env(d, rough) {
  const t = d[1] * 0.5 + 0.5, k = 0.05 + rough * 0.9, box = 1 / (1 + Math.exp(-(d[1] - 0.45) / (k * 0.35))) * (1.9 - rough * 0.9), hor = Math.exp(-((d[1] / (0.12 + rough)) ** 2)) * 0.35;
  return [0.16 + 0.22 * t + box * 0.62 + hor, 0.16 + 0.25 * t + box * 0.64 + hor * 0.95, 0.17 + 0.32 * t + box * 0.68 + hor * 0.85].map(v => v * 0.75);
}
function shade(alb, rough, metal, ao, emi, n, v, l, sun, shadow) {
  const a = Math.max(rough * rough, 0.004), h = norm([l[0] + v[0], l[1] + v[1], l[2] + v[2]]);
  const nl = Math.max(dot(n, l), 0), nv = Math.max(dot(n, v), 1e-3), nh = Math.max(dot(n, h), 0), vh = Math.max(dot(v, h), 0);
  const d = a * a / (Math.PI * ((nh * nh * (a * a - 1) + 1) ** 2)), g = 0.5 / (nl * Math.sqrt(nv * nv * (1 - a * a) + a * a) + nv * Math.sqrt(nl * nl * (1 - a * a) + a * a) + 1e-5);
  const r = [0, 1, 2].map(i => 2 * dot(n, v) * n[i] - v[i]), er = env(r, rough), ed = env(n, 1), fr = (1 - vh) ** 5, fe = (1 - nv) ** 5 * (1 - rough);
  return alb.map((c, i) => {
    const f0 = 0.04 + (c - 0.04) * metal, f = f0 + (1 - f0) * fr, diff = c * (1 - metal);
    return (diff / Math.PI * (1 - f) + d * g * f) * nl * sun * shadow + diff * ed[i] * ao * 0.8 + er[i] * (f0 + (Math.max(1 - rough, f0) - f0) * fe) * ao + emi[i];
  });
}
function sampler(m) {
  const { w, h } = m;
  return (u, v) => { // bilinear fetch of every map
    let x = (u - Math.floor(u)) * w - 0.5, y = m.program.solid ? Math.max(0, Math.min(h - 1, v * h - 0.5)) : (v - Math.floor(v)) * h - 0.5;
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, X = [(xi + w) % w, (xi + 1) % w], Y = m.program.solid ? [yi, Math.min(yi + 1, h - 1)] : [(yi + h) % h, (yi + 1) % h];
    const W = [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]];
    const get = (a, c) => { const r = Array(c).fill(0); for (const [i, j, k] of W) for (let q = 0; q < c; q++) r[q] += a[(Y[j] * w + X[i]) * c + q] * k; return r; };
    return { alb: get(m.albedo, 3), n: get(m.normal, 3), rough: get(m.roughness, 1)[0], metal: get(m.metallic, 1)[0], ao: get(m.occlusion, 1)[0], emi: get(m.emission, 3) };
  };
}
// One lit, flat picture of a tiling surface: w x h pixels, one repeat every `tile` pixels, raking light with cast shadows.
function flat(m, smp, w, h, tile, put) {
  const l = norm([-0.55, 0.6, 0.62]), v = norm([0, 0.12, 1]), hs = m.program.relief * m.h;
  const at = (a, b) => m.height[((Math.floor(b) % m.h + m.h) % m.h) * m.w + (Math.floor(a) % m.w + m.w) % m.w];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const U = (x + 0.5) / tile, V = (y + 0.5) / tile, s = smp(U, V), X = U * m.w, Y = V * m.h, z0 = at(X, Y) * hs; let lit = 1;
    for (let i = 1; i <= 24; i++) { const t = i * m.h / 512 * 1.6, dz = at(X + l[0] * t, Y - l[1] * t) * hs - z0 - t * l[2]; if (dz > 0) lit = Math.min(lit, 1 - dz / (0.35 * t + 0.5)); }
    put(x, y, shade(s.alb, s.rough, s.metal, s.ao, s.emi, norm([s.n[0], -s.n[1], s.n[2]]), v, l, 3.4, Math.max(0, lit)));
  }
}
const encode = c => tone(c.map(v => Math.max(0, v))).map(v => Math.round(toSrgb(Math.min(1, Math.max(0, v))) * 255));
/** A flat lit picture of any size: {w, h, tile} in pixels. Returns {w, h, data (RGB bytes), png()}. */
export function renderFlat(m, { w = 512, h = w, tile = w } = {}) {
  const px = new Uint8Array(w * h * 3), smp = sampler(m);
  flat(m, smp, w, h, tile, (x, y, c) => px.set(encode(c), (y * w + x) * 3));
  return { w, h, data: px, png: () => png(w, h, 3, px, true) };
}
export function renderPreview(m, { size = 512, views } = {}) {
  views ??= m.program.solid ? ['sphere', 'limb'] : ['plane', 'sphere'];
  const W = size * views.length, px = new Uint8Array(W * size * 3), smp = sampler(m);
  const put = (x, y, c) => { tone(c.map(v => Math.max(0, v))).forEach((v, i) => { px[(y * W + x) * 3 + i] = Math.round(toSrgb(Math.min(1, Math.max(0, v))) * 255); }); };
  views.forEach((view, k) => {
    const ox = k * size;
    if (view === 'plane') { flat(m, smp, size, size, size, (x, y, c) => put(ox + x, y, c)); return; }
    const limb = view === 'limb', l = norm(limb ? [-0.95, 0.15, 0.12] : [-0.55, 0.62, 0.65]), solid = m.program.solid, rep = solid ? 1 : 1.0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const X = ((x + 0.5) / size * 2 - 1) * 1.08, Y = (1 - (y + 0.5) / size * 2) * 1.08, r2 = X * X + Y * Y;
      const bg = solid ? [0.002, 0.002, 0.004] : [0.16, 0.165, 0.175].map(c => c * (1.15 - 0.45 * r2));
      if (r2 >= 1) { put(ox + x, y, bg); continue; }
      const N = [X, Y, Math.sqrt(1 - r2)], lon = Math.atan2(N[0], N[2]) + (limb ? 2.2 : 0), lat = Math.acos(N[1]);
      const s = solid ? smp(lon / (2 * Math.PI) + 0.5, lat / Math.PI) : smp(lon / Math.PI * rep * 2 * 0.75, lat / Math.PI * 1.5 * rep);
      const T = norm([N[2], 0, -N[0]]), B = [N[1] * T[2] - N[2] * T[1], N[2] * T[0] - N[0] * T[2], N[0] * T[1] - N[1] * T[0]]; // B points up
      const n = norm([0, 1, 2].map(i => T[i] * s.n[0] - B[i] * s.n[1] + N[i] * s.n[2]));
      const c = solid ? s.alb.map((q, i) => q * Math.max(dot(n, l), 0) * (dot(N, l) > -0.05 ? 1 : 0) * 1.5 + q * 0.006 + s.emi[i]) : shade(s.alb, s.rough, s.metal, s.ao, s.emi, n, [0, 0, 1], l, 3.4, 1);
      const e = Math.min(1, (1 - Math.sqrt(r2)) * size * 0.46);
      put(ox + x, y, c.map((q, i) => q * e + bg[i] * (1 - e)));
    }
  });
  return { w: W, h: size, data: px, png: () => png(W, size, 3, px, true) };
}
export function sheet(images, cols) { // contact sheet of equal-size renders, with a small gap
  const { w, h } = images[0], g = 6, rows = Math.ceil(images.length / cols), W = cols * (w + g) - g, H = rows * (h + g) - g, d = new Uint8Array(W * H * 3).fill(24);
  images.forEach((im, k) => { const ox = (k % cols) * (w + g), oy = Math.floor(k / cols) * (h + g); for (let y = 0; y < h; y++) d.set(im.data.subarray(y * w * 3, (y + 1) * w * 3), ((oy + y) * W + ox) * 3); });
  return png(W, H, 3, d, true);
}
