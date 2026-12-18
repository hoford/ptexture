// The same recipe must give the same surface in every language. Each target is skipped if its tools are missing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, test } from 'node:test';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileRecipe, emit, instantiate, presetNames, loadRecipe } from '../src/index.js';
import { FW, N, camel, positions, chrome, compare, compileGlsl, reference, runBrowser, runCpp, runJava, workdir } from './parity.js';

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

// The finished colour (lit, tone-mapped, sRGB) comes from the same kernels everywhere, so it must agree too.
const LIGHT = [-0.55, -0.6, 0.62], litNames = ['brick_wall', 'rusty_metal', 'moon'], litN = 600;
const litRef = n => { const pr = compileRecipe(n), t = instantiate(pr).init(), p = positions(pr.solid); return Array.from({ length: litN }, (_, i) => t.lit(...(pr.solid ? [p[i * 4], p[i * 4 + 1], p[i * 4 + 2]] : [p[i * 4], p[i * 4 + 1]]), FW, ...LIGHT).map(v => Math.round(Math.min(1, Math.max(0, v)) * 255))); };
const litSame = (n, packed) => { const ref = litRef(n); let off = 0; ref.forEach((c, i) => { const v = packed[i]; if (Math.abs(c[0] - (v >> 16 & 255)) > 3 || Math.abs(c[1] - (v >> 8 & 255)) > 3 || Math.abs(c[2] - (v & 255)) > 3) off++; }); assert.ok(off / litN < 0.01, `${n}: ${off} of ${litN} lit colours differ`); };
test('Java lit() matches the reference', { skip: !java && 'no javac' }, () => {
  const d = dir();
  for (const n of litNames) for (const [f, t] of Object.entries(emit(n, 'java').files)) writeFileSync(join(d, f), t);
  writeFileSync(join(d, 'pos.bin'), Buffer.concat([Buffer.from(positions(false).buffer), Buffer.from(positions(true).buffer)]));
  writeFileSync(join(d, 'Lit.java'), `import java.nio.*; import java.nio.file.*;
public class Lit { public static void main(String[] a) throws Exception {
  FloatBuffer f = ByteBuffer.wrap(Files.readAllBytes(Paths.get("pos.bin"))).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer(); StringBuilder o = new StringBuilder();
${litNames.map(n => { const pr = compileRecipe(n), C = camel(n), k = pr.solid ? N * 4 : 0; return `  { ${C} t = new ${C}(); for (int i = 0; i < ${litN}; i++) { int k = ${k} + i * 4; t.eval(f.get(k), f.get(k + 1), ${pr.solid ? 'f.get(k + 2), ' : ''}${FW}f); o.append(t.lit(${LIGHT.map(v => v + 'f').join(', ')}) & 0xFFFFFF).append(' '); } o.append('\\n'); }`; }).join('\n')}
  System.out.print(o); } }`);
  execFileSync('javac', ['-d', 'classes', 'Lit.java'], { cwd: d, stdio: 'inherit' });
  const rows = execFileSync('java', ['-cp', 'classes', 'Lit'], { cwd: d, maxBuffer: 1 << 26 }).toString().trim().split('\n');
  litNames.forEach((n, i) => litSame(n, rows[i].trim().split(' ').map(Number)));
});
test('C++ lit() matches the reference', { skip: !cpp && 'no clang++' }, () => {
  const d = dir();
  for (const n of litNames) for (const [f, t] of Object.entries(emit(n, 'cpp').files)) writeFileSync(join(d, f), t);
  writeFileSync(join(d, 'pos.bin'), Buffer.concat([Buffer.from(positions(false).buffer), Buffer.from(positions(true).buffer)]));
  writeFileSync(join(d, 'lit.cpp'), `${litNames.map(n => `#include "${n}.h"`).join('\n')}
#include <cstdio>
int main() { static float p[${N * 8}]; FILE* f = fopen("pos.bin", "rb"); fread(p, 4, ${N * 8}, f); fclose(f); pt::vec3 l(${LIGHT.map(v => v + 'f').join(', ')});
${litNames.map(n => { const pr = compileRecipe(n), k = pr.solid ? N * 4 : 0; return `  { pt::${camel(n)} t; for (int i = 0; i < ${litN}; i++) { const float* q = p + ${k} + i * 4; pt::Surface s = t.eval(${pr.solid ? 'pt::vec3(q[0], q[1], q[2])' : 'pt::vec2(q[0], q[1])'}, ${FW}f); printf("%u ", pt::argb8(t.lit(s, l)) & 0xFFFFFFu); } printf("\\n"); }`; }).join('\n')}
}`);
  execFileSync('clang++', ['-std=c++17', '-O2', '-Wall', '-Werror', '-Wno-unused-result', 'lit.cpp', '-o', 'lit'], { cwd: d, stdio: 'inherit' });
  const rows = execFileSync('./lit', [], { cwd: d, maxBuffer: 1 << 26 }).toString().trim().split('\n');
  litNames.forEach((n, i) => litSame(n, rows[i].trim().split(' ').map(Number)));
});
