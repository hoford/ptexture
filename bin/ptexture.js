#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { NODES, HELPERS, TARGETS, PtError, check, compileRecipe, emit, evaluate, loadRecipe, override, packMaps, presetNames, renderPreview } from '../src/index.js';
import { suggest } from '../src/lang.js';

const USAGE = `ptexture - procedural textures from JSON recipes

  ptexture find "<what you need>" [--json]           presets that suit a need, with how each can be delivered
  ptexture list [--nodes | --functions] [--json]     presets, techniques, or expression helpers
  ptexture describe <preset | node> [--json]         parameters, channels, ranges
  ptexture preview <recipe> [--out f.png]            lit render to look at; prints the colour as shown
                --flat | --repeat 3                  the flat view alone, or 3 x 3 repeats to judge repetition
                --screen 360x640 --tile 240          a screen in dp, one repeat every 240 dp
                --text "#ffffff"                     sample text on top, with its contrast
                --channels                           albedo, height, normal, roughness, metallic, occlusion
                --seeds 1..12 | --sweep age[=0..1]   labelled contact sheet of seeds, or of one parameter
                --hash float                         as the agsl and rc targets draw it
  ptexture check <recipe>... [--json]                seams, ranges, plausibility, cost
  ptexture bake <recipe> [--size 1024] [--out dir]   PBR maps: albedo, normal, orm, 16-bit height
                [--normal-y up|down] [--grids]
  ptexture emit <recipe>... --target <t> [--out dir] self-contained source: ${Object.keys(TARGETS).join(' ')}
                [--params const|uniform|inline] [--minify] [--package p] [--name bundle]
  ptexture emit <recipe>... --target rc [--image [--size 256]]
                                                     Remote Compose component: live shader, or a baked tile
  ptexture lab [<recipe>...] [--out dir]             Remote Compose app: every preset flat, on a sphere or as a wall, with sliders
  ptexture gallery [--out dir]                       interactive WebGL viewer of every preset

<recipe> is a preset name or a path to a .json recipe.
--set name=value overrides a parameter, or any path: --set age=0.7 --set nodes.bricks.cols=6 --set relief=0.05
--seed n gives a different but equally distributed texture.`;

const args = process.argv.slice(2), cmd = ['--help', '-h'].includes(args[0]) ? (args.shift(), 'help') : args.shift(), pos = [], opt = {}, sets = {};
const FLAGS = new Set(['json', 'nodes', 'functions', 'minify', 'grids', 'help', 'image', 'flat', 'channels', 'sphere']);
try {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const [k, inline] = a.slice(2).split(/=(.*)/s);
    if (FLAGS.has(k)) { opt[k] = true; continue; }
    const v = inline ?? args[++i];
    if (v === undefined) throw new PtError(`--${k} needs a value`);
    if (k === 'set') { const [n, x] = v.split(/=(.*)/s); if (x === undefined) throw new PtError(`--set expects name=value, got '${v}'`); try { sets[n] = JSON.parse(x); } catch { sets[n] = x; } } else opt[k] = v;
  }
  await run();
} catch (e) {
  if (!(e instanceof PtError)) throw e;
  console.error(`error: ${e.message}`);
  process.exitCode = 1;
}

function recipe(ref) {
  if (!ref) throw new PtError('name a preset or a recipe file');
  const r = override(loadRecipe(ref), sets);
  return opt.seed === undefined ? r : { ...r, seed: Number(opt.seed) };
}
function save(dir, files) {
  mkdirSync(dir, { recursive: true });
  for (const [f, d] of Object.entries(files)) { writeFileSync(join(dir, f), d); console.log(join(dir, f)); }
}
function hashOpt() { if (opt.hash && !['int', 'float'].includes(opt.hash)) throw new PtError('--hash must be int or float'); return opt.hash; }
function warn(ws) { for (const w of ws) console.error(`warning: ${w}`); }
function range(p) { return p.min === undefined ? '' : `${p.min}..${p.max}`; }

async function run() {
  if (!cmd || cmd === 'help' || opt.help) { console.log(USAGE); return; }
  if (cmd === 'find') {
    const { findPresets } = await import('../src/find.js');
    if (!pos.length) throw new PtError('say what you need, for example: ptexture find "mossy castle wall"');
    const rs = findPresets(pos.join(' '), { limit: Number(opt.limit ?? 6) });
    if (opt.json) { console.log(JSON.stringify(rs, null, 2)); return; }
    if (!rs.length) { console.log(`Nothing matches '${pos.join(' ')}'. Try a material (stone, wood, metal, fabric), a place (floor, wall, ground, planet) or 'ptexture list'.`); process.exitCode = 2; return; }
    for (const r of rs) {
      console.log(`${r.name.padEnd(18)}${r.description}\n${''.padEnd(18)}${r.shape}${r.animated ? ', animates' : ''}; matched ${r.why.join(', ')}; as ${r.forms.join(' | ')}`);
      const ps = r.params.map(p => (p.type === 'number' ? `${p.name}=${p.default} (${p.min}..${p.max})` : `${p.name}=${p.default}`)); if (ps.length) console.log(`${''.padEnd(18)}--set ${ps.join('  ')}`);
    }
    console.log(`\nNext: ptexture preview ${rs[0].name} --out /tmp/p.png   and look at it.`);
  } else if (cmd === 'list') {
    if (opt.functions) { console.log(opt.json ? JSON.stringify(HELPERS, null, 2) : Object.values(HELPERS).map(s => `  ${s}`).join('\n') + '\n  plus sin cos exp log pow sqrt floor fract abs min max mix clamp step smoothstep length dot distance'); return; }
    if (opt.nodes) {
      const ns = Object.values(NODES);
      if (opt.json) { console.log(JSON.stringify(ns.map(nodeInfo), null, 2)); return; }
      let cat = ''; for (const d of ns) { if (d.cat !== cat) console.log(`\n${cat = d.cat}`); console.log(`  ${d.name.padEnd(20)}${d.doc.split(/(?<=[a-z)])[.:] /)[0]}`); }
      return;
    }
    const rs = presetNames().map(n => loadRecipe(n));
    console.log(opt.json ? JSON.stringify(rs.map(r => ({ name: r.name, description: r.description, tags: r.tags, domain: r.domain ?? 'tile', params: r.params ?? {} })), null, 2) : rs.map(r => `  ${r.name.padEnd(20)}${r.description}`).join('\n'));
  } else if (cmd === 'describe') {
    const n = pos[0] ?? '';
    if (Object.hasOwn(NODES, n)) {
      const d = nodeInfo(NODES[n]);
      if (opt.json) { console.log(JSON.stringify(d, null, 2)); return; }
      console.log(`${d.name} (${d.category}, position ${d.position})\n${d.doc}\n${d.reference ? `After: ${d.reference}\n` : ''}`);
      for (const [k, v] of Object.entries(d.options)) console.log(`  ${k.padEnd(12)} one of ${v.join(', ')} (default ${v[0]})`);
      for (const [k, p] of Object.entries(d.params)) console.log(`  ${k.padEnd(12)} ${String(JSON.stringify(p.default) ?? 'required').padEnd(8)} ${range(p).padEnd(12)} ${p.doc}`);
      console.log(`\nChannels: ${d.channels.join(', ') || 'single value'}`);
    } else {
      if (!presetNames().includes(n) && !n.endsWith('.json')) throw new PtError(`nothing named '${n}'${suggest(n, [...presetNames(), ...Object.keys(NODES)])}`);
      const r = loadRecipe(n), pr = compileRecipe(r);
      if (opt.json) { console.log(JSON.stringify(r, null, 2)); return; }
      console.log(`${r.name}: ${r.description ?? ''}\ndomain ${pr.domain}, relief ${pr.relief}${r.size ? `, models about ${r.size} m` : ''}\n`);
      for (const p of pr.params) console.log(`  ${p.name.padEnd(14)} ${String(p.hex ?? p.value).padEnd(9)} ${range(p).padEnd(10)} ${p.doc}`);
      console.log(`\nNodes: ${Object.entries(r.nodes ?? {}).map(([k, v]) => `${k}${v.type ? `:${v.type}` : ''}`).join(', ')}\nLayers: ${(r.layers ?? []).map(l => l.name ?? l.use).join(', ') || 'none'}`);
    }
  } else if (cmd === 'preview') {
    const { contextPreview } = await import('../src/context.js');
    const r0 = recipe(pos[0]), pr = compileRecipe(r0, { hash: hashOpt() }), f = opt.out ?? `${pr.name}_preview.png`;
    const r = await contextPreview(r0, { ...opt, hash: hashOpt() });
    warn(pr.warnings); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, r.png); console.log(f);
    for (const n of r.notes) console.log(`  ${n}`);
  } else if (cmd === 'check') {
    if (!pos.length) throw new PtError('name at least one recipe');
    const rs = []; for (const p of pos) rs.push(await check(recipe(p), { hash: hashOpt() }));
    if (opt.json) console.log(JSON.stringify(rs, null, 2));
    else for (const r of rs) {
      const s = q => `${q.min}..${q.max} (mean ${q.mean})`;
      console.log(`${r.warnings.length ? 'WARN' : 'ok  '} ${r.name}\n     seam ${r.seam === null ? 'n/a' : r.seam.toExponential(1)}  height ${s(r.height)}  albedo ${s(r.albedoLuminance)}  roughness ${s(r.roughness)}\n     base colour ${r.albedoColor} (mean albedo as sRGB)${r.shown ? `; lit it shows as ${r.shown.mean}, from ${r.shown.dark} to ${r.shown.light}` : ''}\n     ${r.evalMsPerMegapixel} ms per megapixel on this CPU${r.simulationMs > 5 ? `, plus ${r.simulationMs} ms of simulation` : ''}`);
      for (const w of r.warnings) console.log(`     - ${w}`);
    }
    if (rs.some(r => r.warnings.length)) process.exitCode = 2;
  } else if (cmd === 'bake') {
    const size = Number(opt.size ?? 1024);
    if (!Number.isInteger(size) || size < 8 || size > 8192) throw new PtError('--size must be a whole number from 8 to 8192');
    if (opt['normal-y'] && !['up', 'down'].includes(opt['normal-y'])) throw new PtError('--normal-y must be up or down');
    const m = await evaluate(recipe(pos[0]), { size, hash: hashOpt() }), files = packMaps(m, { normalY: opt['normal-y'] });
    warn(m.program.warnings);
    if (opt.grids) for (const [k, g] of Object.entries(m.grids)) files[`${k}.rgba32f`] = Buffer.from(g.buffer);
    save(opt.out ?? 'out', files);
  } else if (cmd === 'emit') {
    if (!opt.target) throw new PtError(`emit needs --target, one of ${Object.keys(TARGETS).join(', ')}`);
    if (opt.params && !['const', 'uniform', 'inline'].includes(opt.params)) throw new PtError('--params must be const, uniform or inline');
    if (!pos.length) throw new PtError('name at least one recipe');
    if (opt.image && opt.target !== 'rc') throw new PtError('--image goes with --target rc');
    if (opt.image) {
      const size = Number(opt.size ?? 256);
      if (!Number.isInteger(size) || size < 16 || size > 2048) throw new PtError('--size must be a whole number from 16 to 2048');
      const { rcImage } = await import('../src/rc.js');
      for (const p of pos) { const r = await rcImage(recipe(p), { size }); warn(r.warnings); save(opt.out ?? 'out', r.files); }
      return;
    }
    const r = emit(pos.map(recipe), opt.target, { params: opt.params, minify: opt.minify, package: opt.package, name: opt.name });
    warn(r.warnings); save(opt.out ?? 'out', r.files);
  } else if (cmd === 'lab') {
    const { rcApp } = await import('../src/rcapp.js');
    const r = await rcApp(pos.length ? pos.map(recipe) : undefined);
    warn(r.warnings); save(opt.out ?? 'out', r.files);
  } else if (cmd === 'gallery') {
    const { gallery } = await import('../src/gallery.js');
    save(opt.out ?? 'gallery', await gallery());
  } else throw new PtError(`unknown command '${cmd}'${suggest(cmd, ['list', 'describe', 'preview', 'check', 'bake', 'emit', 'gallery'])}`);
}
function nodeInfo(d) {
  return {
    name: d.name, category: d.cat, doc: d.doc, reference: d.ref, position: d.dims.map(x => 'vec' + x).join(' or '), options: d.opts,
    params: Object.fromEntries([...Object.entries(d.params).map(([k, p]) => [k, { type: p.input ? 'expression' : p.t ?? 'list', default: p.d, min: p.min, max: p.max, doc: p.doc }]), ...(d.sim ? [['grid', { type: 'int', default: d.sim.grid, min: 16, max: 1024, doc: 'simulation cells per tile side' }], ...(d.sim.fixedSteps ? [] : [['steps', { type: 'int', default: d.sim.steps, min: 1, max: 100000, doc: 'iterations' }]])] : [])]),
    channels: Object.keys(d.ch),
  };
}
