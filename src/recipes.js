// Finding, inheriting and overriding recipes.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PtError, suggest } from './lang.js';

export const PRESET_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'presets');
export const presetNames = () => readdirSync(PRESET_DIR).filter(f => f.endsWith('.json')).map(f => basename(f, '.json')).sort();

function read(file) {
  try { const r = JSON.parse(readFileSync(file, 'utf8')); r.name ??= basename(file, '.json'); return r; } catch (e) { throw new PtError(`${file}: ${e.message}`); }
}
// `extends` merges params and nodes key by key and layers by name; anything else is replaced.
function merge(base, over) {
  const r = { ...base, ...over };
  delete r.extends;
  r.params = { ...base.params };
  for (const [k, v] of Object.entries(over.params ?? {})) r.params[k] = typeof v === 'object' ? { ...r.params[k], ...v } : typeof r.params[k] === 'object' ? { ...r.params[k], value: v } : v;
  r.nodes = { ...base.nodes };
  for (const [k, v] of Object.entries(over.nodes ?? {})) r.nodes[k] = typeof v === 'object' && !v.type ? { ...base.nodes?.[k], ...v } : v;
  r.base = { ...base.base, ...over.base };
  const names = new Map((base.layers ?? []).map(l => [l.name, l]));
  for (const l of over.layers ?? []) names.set(l.name ?? Symbol('layer'), { ...names.get(l.name), ...l });
  r.layers = [...names.values()];
  return r;
}
export function loadRecipe(ref, opts = {}, seen = []) {
  let r = ref, dir = opts.dir ?? process.cwd();
  if (typeof ref === 'string') {
    const file = [resolve(dir, ref), resolve(dir, `${ref}.json`), join(PRESET_DIR, `${ref}.json`)].find(f => f.endsWith('.json') && existsSync(f));
    if (!file) throw new PtError(`no recipe or preset '${ref}'${suggest(ref, presetNames())}. Run 'ptexture list' to see presets.`);
    r = read(file); dir = dirname(file);
  }
  if (r.extends) {
    if (seen.includes(r.extends)) throw new PtError(`extends forms a cycle: ${[...seen, r.extends].join(' -> ')}`);
    r = merge(loadRecipe(r.extends, { ...opts, dir }, [...seen, r.extends]), r);
  }
  return r;
}
// {"mortar": 0.2, "nodes.bricks.cols": 6, "relief": 0.05}: a bare name sets a recipe parameter, a dotted path anything.
export function override(recipe, sets) {
  const r = structuredClone(recipe);
  for (const [k, v] of Object.entries(sets)) {
    if (Object.hasOwn(r.params ?? {}, k)) { if (typeof r.params[k] === 'object') r.params[k].value = v; else r.params[k] = v; continue; }
    const path = k.split('.');
    if (path.length === 1 && !['relief', 'seed', 'domain', 'name'].includes(k)) throw new PtError(`'${r.name}' has no parameter '${k}'${suggest(k, Object.keys(r.params ?? {}))}; it has: ${Object.keys(r.params ?? {}).join(', ') || 'none'}`);
    let o = r;
    for (const s of path.slice(0, -1)) { const n = Array.isArray(o) ? o.find(l => l.name === s) ?? o[s] : o[s]; if (typeof n !== 'object') throw new PtError(`cannot set '${k}': '${s}' not found`); o = n; }
    o[path.at(-1)] = v;
  }
  return r;
}
