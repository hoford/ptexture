import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { HELPERS, NODES, catalogue, check, contextPreview, compileRecipe, emit, evaluate, findPresets, rcApp, rcImage, instantiate, loadRecipe, override, packMaps, presetNames } from '../src/index.js';
import { parseColor } from '../src/lang.js';

const CLI = new URL('../bin/ptexture.js', import.meta.url).pathname;
const one = (spec, height = 'a', more = {}) => ({ name: 't', nodes: { a: spec }, base: { height }, ...more });
const height = (r, u = 0.3, v = 0.7) => { const o = []; instantiate(compileRecipe(r)).init().surface(u, v, 0.001, o, 0); return o[3]; };
const combos = d => Object.entries(d.opts).reduce((a, [k, vs]) => a.flatMap(o => vs.map(v => ({ ...o, [k]: v }))), [{}]);

test('every technique, option and dimension compiles, tiles and stays finite', async () => {
  for (const d of Object.values(NODES)) for (const o of combos(d)) for (const dim of d.dims) {
    if (d.special) continue;
    const label = `${d.name}${dim} ${JSON.stringify(o)}`, r = one({ type: d.name, ...o, ...(d.params.src ? { src: '0.5 + 0.5*sin(uv.x*TAU)' } : {}), ...(d.sim && !d.sim.fixedSteps ? { grid: 32, steps: 20 } : {}) }, d.out === 'vec2' || d.out === 'vecD' ? 'a.x' : 'a', { domain: dim === 3 ? 'solid' : 'tile' });
    for (const ch of Object.keys(d.ch)) compileRecipe({ ...r, base: { height: `a.${ch}` } });
    const c = await check(r, { size: 16 });
    assert.ok(!c.height.bad, `${label} is not finite`);
    if (dim === 2) assert.ok(c.seam < 1e-6, `${label} seam ${c.seam}`);
  }
});
test('presets tile and raise no warnings', async () => {
  for (const n of presetNames()) { const c = await check(n); assert.deepEqual(c.warnings, [], n); if (c.domain === 'tile') assert.ok(c.seam < 1e-6, n); }
});
test('check reports a seam', async () => {
  const c = await check(one({ type: 'fbm', uv: 'uv*1.5' }), { size: 32 });
  assert.match(c.warnings.join(), /does not tile/);
});
test('expressions: colours, precedence, helpers, swizzles', () => {
  assert.ok(Math.abs(height({ name: 't', base: { height: '1.0 + 2.0*3.0 - 8.0/4.0/2.0' } }) - 6) < 1e-6);
  assert.ok(Math.abs(height({ name: 't', base: { height: '1.0 - (2.0 - 3.0)' } }) - 2) < 1e-6);
  assert.equal(height({ name: 't', base: { height: 'uv.yx.x' } }), 0.7);
  assert.ok(Math.abs(height({ name: 't', base: { height: '#808080.r' } }) - 0.2158605) < 1e-5);
  assert.deepEqual(parseColor('#fff'), [1, 1, 1]);
  for (const h of Object.keys(HELPERS)) assert.ok(HELPERS[h].startsWith(h));
});
test('layers composite in order and can read what is below', () => {
  const r = { name: 't', base: { height: 0.2 }, layers: [{ name: 'x', mask: 0.5, height: 1 }, { name: 'y', mode: 'add', height: 'below.height' }] };
  assert.ok(Math.abs(height(r) - 1.2) < 1e-6);
  assert.ok(Math.abs(height({ name: 't', base: { height: 0.2 }, layers: [{ mask: 1, opacity: 0.25, height: 1 }] }) - 0.4) < 1e-6);
});
test('recipes compose: use, with, extends, override', () => {
  const r = { name: 't', base: { use: 'brick_wall', with: { age: 0 } }, layers: [{ name: 'm', use: 'moss', mask: 'smoothstep(0.5, 0.3, below.height)' }] };
  assert.ok(compileRecipe(r).binds.length > 20);
  const e = loadRecipe({ extends: 'brick_wall', name: 'blue', params: { brick: '#2244aa' }, nodes: { bricks: { cols: 6 } } });
  assert.equal(e.params.brick.value, '#2244aa'); assert.equal(e.nodes.bricks.cols, 6); assert.equal(e.nodes.bricks.rows, 12);
  const o = override(loadRecipe('brick_wall'), { age: 0.9, 'nodes.bricks.rows': 8, relief: 0.1, 'layers.soot.opacity': 0 });
  assert.deepEqual([o.params.age.value, o.nodes.bricks.rows, o.relief, o.layers[0].opacity], [0.9, 8, 0.1, 0]);
});
test('seeds change the result, and equal seeds repeat it', () => {
  const r = one({ type: 'fbm' });
  assert.equal(height(r), height(r)); assert.notEqual(height(r), height({ ...r, seed: 2 }));
});
test('mistakes get specific messages', () => {
  const bad = (r, re) => assert.throws(() => compileRecipe(r), re);
  bad(one({ type: 'fbn' }), /unknown type 'fbn' \(did you mean 'fbm'\?\)/);
  bad(one({ type: 'fbm', octave: 3 }), /no parameter 'octave' \(did you mean 'octaves'\?\)/);
  bad(one({ type: 'brick' }, 'a.edges'), /has no channel 'edges'; it has: h, id, edge, course/);
  bad(one({ type: 'fbm', mode: 'x' }), /mode must be one of/);
  bad({ name: 't', nodes: { a: 'b', b: 'a' }, base: { height: 'a' } }, /cycle: a -> b -> a/);
  bad({ name: 't', base: { height: 'foo' } }, /unknown name 'foo'/);
  bad({ name: 't', base: { height: 'uv' } }, /expected float, got vec2/);
  bad({ name: 't', params: { mix: 1 } }, /parameter name 'mix' is taken/);
  bad({ name: 't', domain: 'solid', nodes: { a: { type: 'brick' } }, base: { height: 'a' } }, /needs a vec2 position/);
  bad({ name: 't', laers: [] }, /did you mean 'layers'/);
  assert.throws(() => loadRecipe('brik_wall'), /did you mean 'brick_wall'/);
  assert.match(compileRecipe(one({ type: 'brick', rows: 5 })).warnings.join(), /multiple of 2/);
});
test('emitted code contains only the kernels it needs', () => {
  const s = emit(one({ type: 'noise' }), 'glsl').files['t.glsl'];
  assert.ok(s.includes('pt_perlin2(') && !/worley|fbm|pt_simplex|brick/.test(s));
});
test('baked maps are valid PNGs and normals point up', async () => {
  const m = await evaluate('brick_wall', { size: 32 }), f = packMaps(m), b = f['brick_wall_normal.png'];
  assert.deepEqual([...b.subarray(1, 4)], [80, 78, 71]); assert.equal(b.readUInt32BE(16), 32);
  const i = b.indexOf('IDAT'), raw = inflateSync(b.subarray(i + 4, i + 4 + b.readUInt32BE(i - 4))); assert.equal(raw.length, 32 * (32 * 3 + 1));
  for (let k = 2; k < m.normal.length; k += 3) assert.ok(m.normal[k] > 0);
});
test('normal map slopes have the documented sign', async () => {
  // height rising towards +v (down the image): the surface tilts up the image, so OpenGL green > 0.5
  const m = await evaluate({ name: 't', domain: 'plane', relief: 1, base: { height: 'uv.y' } }, { size: 16 }), b = packMaps(m), px = inflateIdat(b['t_normal.png']);
  assert.ok(px[1 + 3 * 8 + 1] > 200 && inflateIdat(packMaps(m, { normalY: 'down' })['t_normal.png'])[1 + 3 * 8 + 1] < 60);
});
const inflateIdat = b => { const i = b.indexOf('IDAT'), r = inflateSync(b.subarray(i + 4, i + 4 + b.readUInt32BE(i - 4))); for (let x = 4; x <= 48; x++) r[x] = (r[x] + r[x - 3]) & 255; return r; };
test('command line', () => {
  const d = mkdtempSync(join(tmpdir(), 'ptexture-cli-')), run = (...a) => execFileSync('node', [CLI, ...a], { cwd: d, encoding: 'utf8' });
  try {
    assert.match(run('list'), /brick_wall/); assert.match(run('list', '--nodes'), /reaction_diffusion/); assert.match(run('describe', 'fbm'), /octaves/); assert.match(run('describe', 'moon'), /maria/);
    assert.equal(JSON.parse(run('list', '--nodes', '--json')).length, Object.keys(NODES).length);
    run('bake', 'brick_wall', '--size', '32', '--out', 'b', '--set', 'age=0.9'); assert.equal(readdirSync(join(d, 'b')).length, 5);
    assert.equal(JSON.parse(readFileSync(join(d, 'b', 'brick_wall.material.json'))).params.age, 0.9);
    run('emit', 'brick_wall', 'moon', '--target', 'java', '--package', 'com.x', '--out', 'j'); assert.match(readFileSync(join(d, 'j', 'BrickWall.java'), 'utf8'), /^package com\.x;/);
    run('emit', 'coral', '--target', 'glsl', '--out', 'g'); assert.deepEqual(readdirSync(join(d, 'g')).sort(), ['coral.glsl', 'coral.passes.json']);
    writeFileSync(join(d, 'mine.json'), JSON.stringify({ extends: 'moss', name: 'mine' })); assert.match(run('check', 'mine.json'), /ok +mine/);
    const e = spawnSync('node', [CLI, 'bake', 'nope'], { encoding: 'utf8' }); assert.equal(e.status, 1); assert.match(e.stderr, /^error: no recipe/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('AGSL avoids everything GLSL ES 1.00 lacks, and refuses simulations', () => {
  const src = emit('forest_floor', 'agsl').files['forest_floor.agsl'];
  assert.doesNotMatch(src, /\buint\b|>>|<<|[^&]&[^&]|\^|#if|#define|\d+u\b/);
  assert.match(src, /half4 main\(float2 \w+\)/);
  assert.match(emit('lava', 'agsl', { params: 'uniform' }).files['lava.agsl'], /uniform float lava_heat;/);
  assert.throws(() => emit('coral', 'agsl'), /bake/);
});
test('Remote Compose: a component per surface, as a shader or as a picture', async () => {
  const doc = JSON.parse(emit('lava', 'rc').files['lava.rc.json']), c = doc.components.LavaSurface;
  assert.deepEqual(Object.keys(c.params).filter(k => ['heat', 'tile', 'lightX', 'time'].includes(k)).sort(), ['heat', 'lightX', 'tile', 'time']);
  const shader = JSON.stringify(c.body).match(/"agsl":"((?:[^"\\]|\\.)*)"/)[1];
  assert.match(shader, /uniform float lava_heat/); assert.match(JSON.stringify(doc.root), /continuousSec\(\)/);
  assert.equal(doc.resources.variables.heat.export, true);
  const img = await rcImage('gravel', { size: 32 }), d2 = JSON.parse(img.files['gravel.rc.json']), b64 = d2.resources.bitmaps.gravel_tile.base64;
  assert.equal(Buffer.from(b64, 'base64').subarray(1, 4).toString(), 'PNG'); assert.ok(d2.components.GravelSurface);
  assert.doesNotMatch(JSON.stringify(d2), /agsl/);
  const globe = JSON.parse((await rcImage('moon', { size: 32 })).files['moon.rc.json']);
  assert.equal(Buffer.from(globe.resources.bitmaps.moon_tile.base64, 'base64')[25], 6, 'a globe keeps transparency around it');
});
test('the texture lab shows every material: shaders with three views, simulations as pictures', async () => {
  const r = await rcApp(['brick_wall', 'lava', 'moon', 'coral'], { thumbSize: 16, imageSize: 32 }), doc = JSON.parse(r.files['texture_lab.rc.json']), s = JSON.stringify(doc.root);
  assert.deepEqual([r.materials, r.shaders, r.pictures], [['brick_wall', 'lava', 'moon', 'coral'], 3, 1]);
  for (const c of ['BrickWallSurface', 'LavaSurface', 'MoonSurface', 'CoralSurface', 'MaterialPick']) assert.ok(doc.components[c], c);
  assert.equal(s.match(/"Slider"/g).length, 3 + 4 + 2 + 1 + 1, 'a slider per parameter, tile sizes, and the light');
  assert.equal(Object.keys(doc.resources.bitmaps).length, 4 + 1); assert.match(s, /"Tabs"/); assert.match(s, /touchExpression/);
  assert.ok(s.indexOf('"BrickWallSurface"') > s.lastIndexOf('"Slider"'), 'previews come after the sliders, to read live values');
  assert.doesNotMatch(JSON.stringify(doc.components.CoralSurface), /agsl/);
  for (const e of s.match(/"turn":"[^"]*"/g)) assert.ok(e.split(/[-+*%(), ]+/).length <= 32, 'expressions stay within the player limit');
  const src = emit('brick_wall', 'agsl').files['brick_wall.agsl'];
  for (const u of ['pt_view', 'pt_turn', 'pt_size', 'pt_tile']) assert.match(src, new RegExp(`uniform \\w+ ${u};`));
});
test('find ranks presets for a described need', () => {
  const top = q => findPresets(q)[0]?.name;
  assert.equal(top('luna surface'), 'lunar_regolith'); assert.equal(top('kitchen floor'), 'hex_tiles'); assert.equal(top('spaceship corridor'), 'scifi_panels');
  assert.ok(['stone_wall', 'ashlar'].includes(top('mossy castle wall'))); assert.equal(top('ocean'), 'water'); assert.equal(findPresets('quantum').length, 0);
  assert.equal(catalogue().length, presetNames().length);
  assert.ok(!catalogue().find(e => e.name === 'coral').forms.includes('rc shader'));
});
test('a globe takes its normal from neighbours on the sphere', () => {
  // craters are placed by radius, so a neighbour sampled off the sphere used to lose one and tip the normal over
  const t = instantiate(compileRecipe('moon', { hash: 'float' })).init(), p = [-0.306, 0.785, 0.539], l = Math.hypot(...p), q = p.map(v => v / l);
  const n = t.normal(...q, 1 / 144);
  assert.ok(n[0] * q[0] + n[1] * q[1] + n[2] * q[2] > 0.9, `normal ${n.map(v => v.toFixed(2))} leans away from the surface`);
});
test('context previews: flat, repeats, a screen with text, channels, seeds and a sweep', async () => {
  const isPng = r => assert.equal(r.png.subarray(1, 4).toString(), 'PNG');
  const plain = await contextPreview('brick_wall', { size: 48 }); isPng(plain); assert.match(plain.shown.mean, /^#[0-9a-f]{6}$/);
  const rep = await contextPreview('brick_wall', { size: 48, repeat: 3 }); isPng(rep); assert.equal(rep.w, 48);
  const scr = await contextPreview('ashlar', { screen: '60x80', tile: 40, text: '#ffffff' }); isPng(scr);
  assert.deepEqual([scr.w, scr.h], [120, 160]); assert.ok(scr.contrast.mean > scr.contrast.worst && scr.contrast.worst > 1);
  assert.ok((await contextPreview({ ...loadRecipe('ashlar'), params: { ...loadRecipe('ashlar').params, stone: '#101010' } }, { size: 32, flat: true, text: '#ffffff' })).contrast.mean > scr.contrast.mean, 'darker stone, more contrast');
  const ch = await contextPreview('rusty_metal', { size: 32, channels: true }); assert.deepEqual([ch.w, ch.h], [32 * 3 + 12, 32 * 2 + 6]);
  const seeds = await contextPreview('gravel', { size: 32, seeds: '1..4' }); assert.equal(seeds.w, 32 * 4 + 18);
  const sweep = await contextPreview('moon', { size: 32, sweep: 'maria=0..1', steps: 3 }); assert.equal(sweep.w, 32 * 3 + 12); assert.match(sweep.notes[0], /maria/);
  await assert.rejects(contextPreview('moon', { flat: true }), /globe/);
  await assert.rejects(contextPreview('brick_wall', { sweep: 'nope' }), /age, mortar/);
  await assert.rejects(contextPreview('brick_wall', { text: 'red' }), /not a colour/);
});
test('no preset hides a colour: every one is a parameter', async () => {
  for (const n of presetNames()) { const r = loadRecipe(n), { params, ...rest } = r; assert.doesNotMatch(JSON.stringify(rest), /#[0-9a-f]{6}\b/i, n); }
  const a = await check('ashlar', { size: 32 }), b = await check(override(loadRecipe('ashlar'), { mortar: '#102040', grime_color: '#ffffff' }), { size: 32 });
  assert.match(a.albedoColor, /^#[0-9a-f]{6}$/); assert.notEqual(a.albedoColor, b.albedoColor); assert.match(a.shown.mean, /^#/);
});
test('lit() gives a finished sRGB colour that follows the light', () => {
  const t = instantiate(compileRecipe('cobblestone')).init(), from = (lx, ly) => { let s = 0; for (let i = 0; i < 200; i++) { const c = t.lit(i * 0.0049, i * 0.0031, 1 / 256, lx, ly, 0.6); assert.ok(c.every(v => v >= 0 && v <= 1)); s += c[0] + c[1] + c[2]; } return s; };
  assert.notEqual(from(-0.6, -0.6).toFixed(3), from(0.6, 0.6).toFixed(3));
  const g = instantiate(compileRecipe('moon')).init(); assert.ok(g.lit(0, 0, 1, 1 / 128, 0, 0, 1)[0] > g.lit(0, 0, 1, 1 / 128, 0, 0, -1)[0] + 0.2, 'day side is brighter than night side');
  assert.match(emit('moon', 'java').files['Moon.java'], /public int lit\(float lx, float ly, float lz\)/);
  assert.match(emit('brick_wall', 'cpp').files['brick_wall.h'], /vec3 lit\(const Surface& s, vec3 light\) const/);
});
