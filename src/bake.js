// Runs a compiled recipe on the CPU and packs PBR maps.
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { jsFactory } from './codegen.js';
import { compileRecipe } from './compile.js';
import { png } from './png.js';

export const instantiate = pr => new Function(jsFactory(pr))();
const STRIDE = 10; // albedo rgb, height, roughness, metallic, ao, emission rgb

// -> raw float maps. Solid recipes become a 2:1 equirectangular map of the unit sphere.
export async function evaluate(recipe, { size = 512, threads = Math.max(1, availableParallelism() - 1), ...opts } = {}) {
  const pr = recipe.binds ? recipe : compileRecipe(recipe, opts), code = jsFactory(pr), t = new Function(code)();
  const t0 = performance.now();
  t.init();
  const simMs = performance.now() - t0;
  const w = pr.solid ? size * 2 : size, h = size, out = new SharedArrayBuffer(w * h * STRIDE * 4), next = new SharedArrayBuffer(4), grids = {};
  for (const [k, g] of Object.entries(t.grids())) { const s = new Float32Array(new SharedArrayBuffer(g.byteLength)); s.set(g); grids[k] = s; }
  const t1 = performance.now();
  await Promise.all(Array.from({ length: Math.min(threads, Math.ceil(h / 8)) }, () => new Promise((ok, no) => {
    const k = new Worker(new URL('./worker.js', import.meta.url), { workerData: { code, params: t.params, grids, out, next, w, h, solid: pr.solid } });
    k.on('message', ok); k.on('error', no);
  })));
  const a = new Float32Array(out), n = w * h, pick = (o, c) => { const r = new Float32Array(n * c); for (let i = 0; i < n; i++) for (let j = 0; j < c; j++) r[i * c + j] = a[i * STRIDE + o + j]; return r; };
  const m = { program: pr, w, h, grids, simMs, evalMs: performance.now() - t1, albedo: pick(0, 3), height: pick(3, 1), roughness: pick(4, 1), metallic: pick(5, 1), ao: pick(6, 1), emission: pick(7, 3) };
  m.normal = normals(m); m.occlusion = occlusion(m);
  return m;
}

// Tangent-space normals from the height map; y points down the image (+v).
function normals({ program: pr, w, h, height }) {
  const out = new Float32Array(w * h * 3), wrap = pr.domain !== 'plane', R = pr.relief;
  for (let y = 0; y < h; y++) {
    const lat = pr.solid ? Math.max(Math.sin((y + 0.5) / h * Math.PI), 0.02) : 1;
    const kx = pr.solid ? w / (2 * Math.PI * lat) : w, ky = pr.solid ? h / Math.PI : h;
    const ya = pr.domain === 'tile' ? (y + h - 1) % h : Math.max(y - 1, 0), yb = pr.domain === 'tile' ? (y + 1) % h : Math.min(y + 1, h - 1);
    for (let x = 0; x < w; x++) {
      const xa = wrap ? (x + w - 1) % w : Math.max(x - 1, 0), xb = wrap ? (x + 1) % w : Math.min(x + 1, w - 1);
      const dx = (height[y * w + xb] - height[y * w + xa]) * kx * R / (wrap ? 2 : xb - xa), dy = (height[yb * w + x] - height[ya * w + x]) * ky * R / (pr.domain === 'tile' ? 2 : yb - ya);
      const l = 1 / Math.hypot(dx, dy, 1), i = (y * w + x) * 3;
      out[i] = -dx * l; out[i + 1] = -dy * l; out[i + 2] = l;
    }
  }
  return out;
}
// Horizon-based occlusion at a few radii, multiplied into any authored ao.
function occlusion({ program: pr, w, h, height, ao }) {
  const out = new Float32Array(w * h), R = pr.relief * (pr.solid ? h / Math.PI : h), dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const radii = [1, 2, 4, 8, 16].map(r => Math.max(1, Math.round(r * h / 512))), tile = pr.domain === 'tile';
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = height[y * w + x]; let s = 0;
    for (const [dx, dy] of dirs) {
      let m = 0; const len = dx && dy ? Math.SQRT2 : 1;
      for (const r of radii) {
        let yy = y + dy * r, xx = x + dx * r;
        if (tile) yy = (yy + h) % h; else if (yy < 0 || yy >= h) break;
        if (pr.domain !== 'plane') xx = (xx + w) % w; else if (xx < 0 || xx >= w) break;
        const t = (height[yy * w + xx] - c) * R / (r * len);
        if (t > m) m = t;
      }
      s += m / Math.sqrt(1 + m * m);
    }
    out[y * w + x] = ao[y * w + x] * Math.max(0, 1 - s / dirs.length);
  }
  return out;
}

const u8 = v => Math.max(0, Math.min(255, Math.round(v * 255)));
export const toSrgb = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
export function packMaps(m, { normalY = 'up' } = {}) {
  const n = m.w * m.h, alb = new Uint8Array(n * 3), nrm = new Uint8Array(n * 3), orm = new Uint8Array(n * 3), hgt = new Uint16Array(n), emi = new Uint8Array(n * 3);
  let peak = 0; for (const v of m.emission) if (v > peak) peak = v;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) { alb[i * 3 + c] = u8(toSrgb(Math.max(0, Math.min(1, m.albedo[i * 3 + c])))); if (peak > 0) emi[i * 3 + c] = u8(toSrgb(m.emission[i * 3 + c] / Math.max(peak, 1))); }
    nrm[i * 3] = u8(m.normal[i * 3] * 0.5 + 0.5); nrm[i * 3 + 1] = u8((normalY === 'up' ? -1 : 1) * m.normal[i * 3 + 1] * 0.5 + 0.5); nrm[i * 3 + 2] = u8(m.normal[i * 3 + 2] * 0.5 + 0.5);
    orm[i * 3] = u8(m.occlusion[i]); orm[i * 3 + 1] = u8(m.roughness[i]); orm[i * 3 + 2] = u8(m.metallic[i]);
    hgt[i] = Math.max(0, Math.min(65535, Math.round(m.height[i] * 65535)));
  }
  const { w, h } = m, N = m.program.name;
  const files = { [`${N}_albedo.png`]: png(w, h, 3, alb, true), [`${N}_normal.png`]: png(w, h, 3, nrm), [`${N}_orm.png`]: png(w, h, 3, orm), [`${N}_height.png`]: png(w, h, 1, hgt) };
  if (peak > 0) files[`${N}_emission.png`] = png(w, h, 3, emi, true);
  files[`${N}.material.json`] = JSON.stringify({
    name: N, domain: m.program.domain, projection: m.program.solid ? 'equirectangular' : 'uv', tileable: m.program.domain === 'tile', width: w, height: h,
    maps: { albedo: `${N}_albedo.png`, normal: `${N}_normal.png`, occlusionRoughnessMetallic: `${N}_orm.png`, height: `${N}_height.png`, ...(peak > 0 ? { emission: `${N}_emission.png` } : {}) },
    normalConvention: normalY === 'up' ? 'OpenGL/glTF (+Y up)' : 'DirectX (+Y down)', heightScale: m.program.relief, emissionStrength: peak > 0 ? Math.max(peak, 1) : 0,
    params: Object.fromEntries(m.program.params.map(p => [p.name, p.hex ?? p.value])),
  }, null, 2) + '\n';
  return files;
}
