// Builds one self-contained HTML page that runs the emitted GLSL of every preset, with live parameters.
import { readFileSync } from 'node:fs';
import { evaluate } from './bake.js';
import { emit } from './codegen.js';
import { compileRecipe } from './compile.js';
import { loadRecipe, presetNames } from './recipes.js';
import { renderPreview } from './render.js';

export async function gallery(names = presetNames()) {
  const items = [];
  for (const name of names) {
    const r = loadRecipe(name), pr = compileRecipe(r), { files } = emit(name, 'glsl', { params: 'uniform' });
    const m = await evaluate(name, { size: 256 }), thumb = renderPreview(m, { size: 112, views: ['sphere'] }).png().toString('base64');
    items.push({
      name, description: r.description, tags: r.tags ?? [], solid: pr.solid, relief: pr.relief, thumb, glsl: files[`${name}.glsl`], passes: files[`${name}.passes.json`] ? JSON.parse(files[`${name}.passes.json`]).passes : [],
      params: pr.params.map(({ name: n, t, value, hex, min, max, doc }) => ({ name: n, t, value, hex, min, max, doc })), nodes: [...new Set(Object.values(r.nodes ?? {}).map(n => n.type).filter(Boolean))],
    });
  }
  const html = readFileSync(new URL('./gallery.html', import.meta.url), 'utf8');
  return { 'index.html': html.replace('/*DATA*/[]', () => JSON.stringify(items).replaceAll('</', '<\\/')) };
}
