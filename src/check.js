// Objective checks an agent can act on without looking at pixels: seams, ranges, plausibility, cost.
import { evaluate, instantiate, toSrgb } from './bake.js';
import { compileRecipe } from './compile.js';
import { shown } from './context.js';
import { renderFlat } from './render.js';

export async function check(recipe, opts = {}) {
  const pr = compileRecipe(recipe, opts), warnings = [...pr.warnings], t = instantiate(pr).init();
  const r = { name: pr.name, domain: pr.domain, kernels: 0, seam: null };
  if (pr.domain === 'tile') { // compare the surface just past opposite edges: a periodic function matches exactly
    let worst = 0, where = ''; const a = new Float64Array(10), b = new Float64Array(10), names = ['albedo', 'albedo', 'albedo', 'height', 'roughness', 'metallic', 'ao', 'emission', 'emission', 'emission'];
    for (let i = 0; i < 400; i++) for (const ax of [0, 1]) {
      const s = (i + 0.377) / 400, e = 1.37e-5, A = ax ? [s, e] : [e, s], B = ax ? [s, 1 + e] : [1 + e, s];
      t.surface(...A, 1 / 512, a, 0); t.surface(...B, 1 / 512, b, 0);
      for (let c = 0; c < 10; c++) { const d = Math.abs(a[c] - b[c]); if (d > worst) { worst = d; where = `${names[c]} across the ${ax ? 'top/bottom' : 'left/right'} edge`; } }
    }
    r.seam = worst;
    if (worst > 0.004) warnings.push(`does not tile: ${where} jumps by ${worst.toFixed(3)}. Look for non-integer scales, rotate(), or uv multiplied by a non-integer.`);
  }
  const m = await evaluate(pr, { size: opts.size ?? 256, hash: opts.hash }), n = m.w * m.h;
  const stat = (a, c = 1, k = 0) => { let lo = Infinity, hi = -Infinity, s = 0, bad = 0; for (let i = k; i < a.length; i += c) { const v = a[i]; if (!Number.isFinite(v)) bad++; if (v < lo) lo = v; if (v > hi) hi = v; s += v; } return { min: +lo.toFixed(3), max: +hi.toFixed(3), mean: +(s / (a.length / c)).toFixed(3), bad }; };
  const lum = new Float32Array(n); for (let i = 0; i < n; i++) lum[i] = 0.2126 * m.albedo[i * 3] + 0.7152 * m.albedo[i * 3 + 1] + 0.0722 * m.albedo[i * 3 + 2];
  r.height = stat(m.height); r.albedoLuminance = stat(lum); r.roughness = stat(m.roughness); r.metallic = stat(m.metallic);
  let clip = 0; for (const v of m.height) if (v <= 0 || v >= 1) clip++;
  if ([r.height, r.albedoLuminance, r.roughness, r.metallic].some(s => s.bad)) warnings.push('produces NaN or infinity');
  if (r.height.max - r.height.min < 0.02) warnings.push('height is almost flat, so the normal map will be empty');
  if (clip / n > 0.02) warnings.push(`${(clip / n * 100).toFixed(0)}% of height lies at or beyond 0 or 1 and will clip in a baked height map`);
  if (r.albedoLuminance.mean > 0.85) warnings.push('albedo is brighter than fresh snow (about 0.8); it will look self-lit');
  if (r.albedoLuminance.mean < 0.01 && r.metallic.mean < 0.5) warnings.push('albedo is darker than coal (about 0.02); real surfaces rarely are');
  if (r.metallic.mean > 0.5 && r.albedoLuminance.mean < 0.15) warnings.push('metal albedo is its reflectance and is normally above 0.3');
  let steep = 0; for (let i = 2; i < m.normal.length; i += 3) if (m.normal[i] < 0.26) steep++;
  if (steep / n > 0.25) warnings.push(`${(steep / n * 100).toFixed(0)}% of the surface is steeper than 75 degrees; lower relief`);
  const mean = [0, 1, 2].map(c => { let t = 0; for (let i = c; i < m.albedo.length; i += 3) t += m.albedo[i]; return Math.round(toSrgb(Math.min(1, Math.max(0, t / n))) * 255); });
  r.albedoColor = '#' + mean.map(v => v.toString(16).padStart(2, '0')).join(''); // the mean base colour, as an sRGB hex to compare with a palette
  if (!pr.solid) r.shown = shown(renderFlat(m, { w: m.w })); // and as it looks once lit
  r.evalMsPerMegapixel = Math.round(m.evalMs / n * 1e6); r.simulationMs = Math.round(m.simMs); r.warnings = warnings;
  delete r.kernels;
  return r;
}
