// The same recipe must give the same surface in every language. Each target is skipped if its tools are missing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, test } from 'node:test';
import { rmSync } from 'node:fs';
import { emit, presetNames, loadRecipe } from '../src/index.js';
import { chrome, compare, compileGlsl, reference, runBrowser, runCpp, runJava, workdir } from './parity.js';

const has = (c, a) => { try { execFileSync(c, a, { stdio: 'ignore' }); return true; } catch { return false; } };
const names = presetNames(), few = ['brick_wall', 'coral', 'mountain_terrain', 'moon', 'scifi_panels', 'stone_wall'], refs = {}, dirs = [];
const ref = n => (refs[n] ??= reference(n).out), dir = () => { const d = workdir(); dirs.push(d); return d; };
after(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })));
const same = (ns, got) => { for (const n of ns) { const r = compare(ref(n), got[n]); assert.ok(r.mean < 1e-3 && r.outliers < 0.01, `${n}: mean ${r.mean.toExponential(1)}, ${(r.outliers * 100).toFixed(2)}% outliers, worst ${r.at} ${r.worst.toFixed(3)}`); } };
const cpp = has('clang++', ['--version']), java = has('javac', ['-version']), TIGHT = { params: 'inline', minify: true };

test('the comparison notices a different texture', () => {
  const a = ref('brick_wall'), b = reference({ ...loadRecipe('brick_wall'), seed: 2 }).out;
  assert.ok(compare(a, b).outliers > 0.1);
});
test('C++ matches for every preset', { skip: !cpp && 'no clang++' }, () => same(names, runCpp(names, dir())));
test('C++ matches when inlined and minified', { skip: !cpp && 'no clang++' }, () => same(few, runCpp(few, dir(), TIGHT)));
test('Java matches for every preset', { skip: !java && 'no javac' }, () => same(names, runJava(names, dir())));
test('Java matches when inlined and minified', { skip: !java && 'no javac' }, () => same(few, runJava(few, dir(), TIGHT)));
test('GLSL matches for every preset', { skip: !chrome && 'no Chrome' }, async () => same(names, await runBrowser(names, 'glsl')));
test('GLSL matches when inlined and minified', { skip: !chrome && 'no Chrome' }, async () => same(few, await runBrowser(few, 'glsl', TIGHT)));
test('WGSL matches for every preset', { skip: !chrome && 'no Chrome' }, async () => same(names, await runBrowser(names, 'wgsl')));
test('WGSL matches when inlined and minified', { skip: !chrome && 'no Chrome' }, async () => same(few, await runBrowser(few, 'wgsl', TIGHT)));
test('uniform parameters and a bundle of every preset compile as GLSL', { skip: !chrome && 'no Chrome' }, async () => {
  const wrap = b => `#version 300 es\nprecision highp float;\nprecision highp int;\nout vec4 o;\n${b}\nvoid main() { o = vec4(1); }`;
  const one = names.map(n => wrap(emit(n, 'glsl', { params: 'uniform' }).files[`${n}.glsl`])), all = [{}, { params: 'uniform' }, { minify: true }].map(o => wrap(emit(names, 'glsl', o).files['textures.glsl']));
  assert.deepEqual((await compileGlsl([...one, ...all])).errors, []);
  assert.equal((await compileGlsl([wrap('float f() { return nope; }')])).errors.length, 1);
});

// Float-only hashing (for AGSL and Remote Compose) is a second instance of every texture; it too must agree everywhere.
const frefs = {}, fref = n => (frefs[n] ??= reference(n, { hash: 'float' }).out), FLOAT = { hash: 'float' };
const sameFloat = (ns, got) => { for (const n of ns) { const r = compare(fref(n), got[n]); assert.ok(r.mean < 1e-3 && r.outliers < 0.01, `${n} (float hash): mean ${r.mean.toExponential(1)}, ${(r.outliers * 100).toFixed(2)}% outliers, worst ${r.at} ${r.worst.toFixed(3)}`); } };
const shaderable = names.filter(n => { try { emit(n, 'agsl'); return true; } catch { return false; } });
test('float hashing gives a different texture from integer hashing', () => assert.ok(compare(ref('brick_wall'), fref('brick_wall')).outliers > 0.1));
test('C++ matches with float hashing', { skip: !cpp && 'no clang++' }, () => sameFloat(names, runCpp(names, dir(), FLOAT)));
test('Java matches with float hashing', { skip: !java && 'no javac' }, () => sameFloat(few, runJava(few, dir(), FLOAT)));
test('AGSL matches for every preset without a simulation, under GLSL ES 1.00 rules', { skip: !chrome && 'no Chrome' }, async () => {
  assert.ok(shaderable.length >= 40);
  sameFloat(shaderable, await runBrowser(shaderable, 'agsl'));
});
