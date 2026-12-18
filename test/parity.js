// Evaluates presets at the same positions in every target and compares with the JavaScript reference.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileRecipe, emit, instantiate } from '../src/index.js';

export const SIDE = 48, N = SIDE * SIDE, FW = 1 / 512, CH = 13; // albedo3 height normal3 rough metal ao emission3
const NAMES = ['albedo.r', 'albedo.g', 'albedo.b', 'height', 'normal.x', 'normal.y', 'normal.z', 'roughness', 'metallic', 'ao', 'emission.r', 'emission.g', 'emission.b'];
export const camel = s => s.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join('');

export function positions(solid) { // irrational-ish offsets avoid sampling exactly on cell borders
  const p = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    const u = ((i % SIDE) + 0.3719) / SIDE, v = (Math.floor(i / SIDE) + 0.6143) / SIDE;
    if (solid) { const z = 1 - 2 * v, r = Math.sqrt(1 - z * z); p.set([r * Math.cos(u * 6.2831853), z, r * Math.sin(u * 6.2831853), 0], i * 4); } else p.set([u, v, 0, 0], i * 4);
  }
  return p;
}
export function reference(name, opts = {}) {
  const pr = compileRecipe(name, opts), t = instantiate(pr).init(), p = positions(pr.solid), out = new Float32Array(N * CH), s = new Float64Array(10);
  for (let i = 0; i < N; i++) {
    const a = pr.solid ? [p[i * 4], p[i * 4 + 1], p[i * 4 + 2]] : [p[i * 4], p[i * 4 + 1]];
    t.surface(...a, FW, s, 0);
    out.set([s[0], s[1], s[2], s[3], ...t.normal(...a, FW), s[4], s[5], s[6], s[7], s[8], s[9]], i * CH);
  }
  return { out, pos: p, solid: pr.solid };
}
// Single precision moves a few samples across cell borders, so allow rare outliers but no general drift.
export function compare(ref, got) {
  let sum = 0, off = 0, worst = 0, at = '';
  for (let i = 0; i < ref.length; i++) {
    const scale = i % CH >= 10 ? Math.max(1, Math.abs(ref[i])) : 1, d = Math.abs(ref[i] - got[i]) / scale;
    if (!(d <= 0.02)) off++;
    sum += Number.isFinite(d) ? d : 1; if (d > worst) { worst = d; at = NAMES[i % CH]; }
  }
  return { mean: sum / ref.length, outliers: off / ref.length, worst, at };
}

export function runCpp(names, dir, opts = {}) {
  const pr = names.map(n => compileRecipe(n));
  for (const n of names) for (const [f, t] of Object.entries(emit(n, 'cpp', opts).files)) writeFileSync(join(dir, f), t);
  writeFileSync(join(dir, 'main.cpp'), `${names.map(n => `#include "${n}.h"`).join('\n')}
#include <cstdio>
template <class T, class P> void run(T& t, const float* p, P make) { for (int i = 0; i < ${N}; i++) { pt::Surface s = t.eval(make(p + i * 4), ${FW}f);
  float o[${CH}] = {s.albedo.x, s.albedo.y, s.albedo.z, s.height, s.normal.x, s.normal.y, s.normal.z, s.roughness, s.metallic, s.ao, s.emission.x, s.emission.y, s.emission.z}; fwrite(o, 4, ${CH}, stdout); } }
int main(int, char** v) { static float a[${N * 4}], b[${N * 4}]; FILE* f = fopen(v[1], "rb"); fread(a, 4, ${N * 4}, f); fread(b, 4, ${N * 4}, f); fclose(f);
  auto uv = [](const float* p) { return pt::vec2(p[0], p[1]); }; auto xyz = [](const float* p) { return pt::vec3(p[0], p[1], p[2]); };
${pr.map(p => `  { pt::${camel(p.name)} t; ${p.sims.length ? 't.init(); ' : ''}run(t, ${p.solid ? 'b, xyz' : 'a, uv'}); }`).join('\n')}
}`);
  writeFileSync(join(dir, 'pos.bin'), Buffer.concat([Buffer.from(positions(false).buffer), Buffer.from(positions(true).buffer)]));
  execFileSync('clang++', ['-std=c++17', '-O2', '-Wall', '-Werror', '-Wno-unused-result', 'main.cpp', '-o', 'main'], { cwd: dir, stdio: 'inherit' });
  return split(names, execFileSync('./main', ['pos.bin'], { cwd: dir, maxBuffer: 1 << 28 }));
}
export function runJava(names, dir, opts = {}) {
  const pr = names.map(n => compileRecipe(n));
  for (const n of names) for (const [f, t] of Object.entries(emit(n, 'java', opts).files)) writeFileSync(join(dir, f), t);
  writeFileSync(join(dir, 'Main.java'), `import java.nio.*; import java.nio.file.*;
public class Main { public static void main(String[] v) throws Exception {
  FloatBuffer f = ByteBuffer.wrap(Files.readAllBytes(Paths.get("pos.bin"))).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
  ByteBuffer o = ByteBuffer.allocate(${names.length * N * CH * 4}).order(ByteOrder.LITTLE_ENDIAN);
${pr.map(p => { const k = p.solid ? N * 4 : 0; return `  { ${camel(p.name)} t = new ${camel(p.name)}().fork(); for (int i = 0; i < ${N}; i++) { int k = ${k} + i * 4; t.eval(f.get(k), f.get(k + 1), ${p.solid ? 'f.get(k + 2), ' : ''}${FW}f); for (float x : new float[] {t.r, t.g, t.b, t.height, t.nx, t.ny, t.nz, t.roughness, t.metallic, t.ao, t.er, t.eg, t.eb}) o.putFloat(x); } }`; }).join('\n')}
  System.out.write(o.array()); System.out.flush(); } }`);
  writeFileSync(join(dir, 'pos.bin'), Buffer.concat([Buffer.from(positions(false).buffer), Buffer.from(positions(true).buffer)]));
  execFileSync('javac', ['-d', 'classes', 'Main.java'], { cwd: dir, stdio: 'inherit' });
  return split(names, execFileSync('java', ['-cp', 'classes', 'Main'], { cwd: dir, maxBuffer: 1 << 28 }));
}
const split = (names, buf) => { const a = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)); return Object.fromEntries(names.map((n, i) => [n, a.subarray(i * N * CH, (i + 1) * N * CH)])); };

/* ---------- WebGL2 and WebGPU, in a headless browser ---------- */
const CHROMES = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'];
export const chrome = CHROMES.find(c => c && existsSync(c));
// Compiles fragment shader texts without running them; resolves to a list of error messages.
export const compileGlsl = sources => inBrowser(`(${glslCompiler})(${JSON.stringify(sources).replaceAll('</', '<\\/')})`);
async function glslCompiler(sources) {
  const gl = document.createElement('canvas').getContext('webgl2');
  return { errors: sources.map(s => { const h = gl.createShader(gl.FRAGMENT_SHADER); gl.shaderSource(h, s); gl.compileShader(h); return gl.getShaderParameter(h, gl.COMPILE_STATUS) ? '' : gl.getShaderInfoLog(h); }).filter(Boolean) };
}
export async function runBrowser(names, target, opts = {}) {
  const jobs = names.map(n => { const solid = compileRecipe(n).solid, { files } = emit(n, target, target === 'agsl' ? { ...opts, main: false } : opts); return { name: n, solid, code: files[`${n}.${target}`], passes: files[`${n}.passes.json`] ? JSON.parse(files[`${n}.passes.json`]).passes : [], pos: [...positions(solid)] }; });
  const result = await inBrowser(`(${{ glsl: webgl, agsl: webgl1, wgsl: webgpu }[target]})(${JSON.stringify(jobs).replaceAll('</', '<\\/')}, ${SIDE}, ${FW})`);
  const order = r => { const o = new Float32Array(N * CH); for (let i = 0; i < N; i++) { const [a, b, c, d] = r.map(t => t.slice(i * 4, i * 4 + 4)); o.set([a[0], a[1], a[2], a[3], b[0], b[1], b[2], b[3], c[0], c[1], d[0], d[1], d[2]], i * CH); } return o; };
  return Object.fromEntries(names.map(n => [n, order(result[n])]));
}
async function inBrowser(expression) { // evaluates a promise expression in a page served to a private headless Chrome
  const page = `<script type=module>${expression}.then(r => fetch('/done', { method: 'POST', body: JSON.stringify(r) }), e => fetch('/done', { method: 'POST', body: JSON.stringify({ error: String(e && e.stack || e) }) }));</script>`;
  const dir = mkdtempSync(join(tmpdir(), 'ptexture-chrome-'));
  let child, server;
  try {
    const result = await new Promise((ok, no) => {
      server = createServer((q, s) => {
        if (q.method !== 'POST') { s.setHeader('content-type', 'text/html'); s.end(q.url === '/' ? page : ''); return; }
        let b = ''; q.on('data', d => { b += d; }); q.on('end', () => { s.end(); ok(JSON.parse(b)); });
      }).listen(0, '127.0.0.1', () => {
        child = spawn(chrome, ['--headless=new', '--no-first-run', '--enable-unsafe-webgpu', '--use-angle=' + (process.platform === 'darwin' ? 'metal' : 'default'), `--user-data-dir=${dir}`, `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore' });
        child.on('error', no); setTimeout(() => no(new Error('browser timed out')), 300000).unref();
      });
    });
    if (result.error) throw new Error(result.error);
    return result;
  } finally {
    server?.closeAllConnections(); server?.close();
    if (child && child.exitCode === null) { const gone = new Promise(r => child.once('exit', r)); child.kill(); await gone; }
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the OS clears its temp folder */ }
  }
}
async function webgl(jobs, SIDE, FW) {
  const gl = document.createElement('canvas').getContext('webgl2'); if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('no float WebGL2');
  const VS = '#version 300 es\nvoid main() { gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0, 1); }';
  const prog = (fs, name) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(name + ': ' + gl.getShaderInfoLog(h)); gl.attachShader(p, h); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(name + ': ' + gl.getProgramInfoLog(p)); return p; };
  const tex = (n, data) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, n, n, 0, gl.RGBA, gl.FLOAT, data); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); return t; };
  const fb = gl.createFramebuffer(), out = {}; gl.bindVertexArray(gl.createVertexArray());
  const draw = (p, n, target, binds, frame) => { gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0); gl.viewport(0, 0, n, n); Object.entries(binds).forEach(([k, t], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(gl.getUniformLocation(p, k), i); }); gl.uniform1i(gl.getUniformLocation(p, 'pt_frame'), frame); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0); };
  for (const j of jobs) {
    const grids = {};
    for (const s of j.passes) { let a = tex(s.size, null), b = tex(s.size, null); const st = prog(s.step, j.name + ' step'); draw(prog(s.init, j.name + ' init'), s.size, a, grids, 0); for (let k = 0; k < s.steps; k++) { draw(st, s.size, b, { pt_state: a, ...grids }, k); [a, b] = [b, a]; } grids[s.texture] = a; }
    const p = prog(`#version 300 es\nprecision highp float;\nprecision highp int;\nuniform sampler2D u_pos;\nuniform int pt_frame;\nout vec4 o;\n${j.code}\nvoid main() { vec4 q = texelFetch(u_pos, ivec2(gl_FragCoord.xy), 0); PtSurface s = ${j.name}_surface(q.${j.solid ? 'xyz' : 'xy'}, ${FW}); o = pt_frame == 0 ? vec4(s.albedo, s.height) : pt_frame == 1 ? vec4(s.normal, s.roughness) : pt_frame == 2 ? vec4(s.metallic, s.ao, 0, 0) : vec4(s.emission, 0); }`, j.name);
    const pos = tex(SIDE, new Float32Array(j.pos)), t = tex(SIDE, null); out[j.name] = [];
    for (let k = 0; k < 4; k++) { draw(p, SIDE, t, { u_pos: pos, ...grids }, k); const r = new Float32Array(SIDE * SIDE * 4); gl.readPixels(0, 0, SIDE, SIDE, gl.RGBA, gl.FLOAT, r); out[j.name].push([...r]); }
    if (gl.getError()) throw new Error(j.name + ': GL error');
  }
  return out;
}
// AGSL is GLSL ES 1.00 with other type names, so WebGL 1 checks it under the same rules: no integer operators, constant loop bounds.
async function webgl1(jobs, SIDE, FW) {
  const gl = document.createElement('canvas').getContext('webgl'); if (!gl || !gl.getExtension('OES_texture_float') || !gl.getExtension('WEBGL_color_buffer_float')) throw new Error('no float WebGL1');
  const ES1 = '#define float2 vec2\n#define float3 vec3\n#define float4 vec4\n#define half4 vec4\n#define half3 vec3\n#define half float\n';
  const sh = (t, src, name) => { const h = gl.createShader(t); gl.shaderSource(h, src); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(name + ': ' + gl.getShaderInfoLog(h)); return h; };
  const tex = data => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SIDE, SIDE, 0, gl.RGBA, gl.FLOAT, data); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); return t; };
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const vs = sh(gl.VERTEX_SHADER, 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }', 'vs'), fb = gl.createFramebuffer(), out = {};
  for (const j of jobs) {
    const p = gl.createProgram(); gl.attachShader(p, vs);
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `precision highp float;\nprecision highp int;\n${ES1}uniform sampler2D u_pos;\nuniform int pt_frame;\n${j.code}\nvoid main() { vec4 q = texture2D(u_pos, gl_FragCoord.xy / ${SIDE}.0); PtSurface s = ${j.name}_surface(q.${j.solid ? 'xyz' : 'xy'}, ${FW}); gl_FragColor = pt_frame == 0 ? vec4(s.albedo, s.height) : (pt_frame == 1 ? vec4(s.normal, s.roughness) : (pt_frame == 2 ? vec4(s.metallic, s.ao, 0.0, 0.0) : vec4(s.emission, 0.0))); }`, j.name));
    gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(j.name + ': ' + gl.getProgramInfoLog(p));
    gl.useProgram(p); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const pos = tex(new Float32Array(j.pos)), t = tex(null); out[j.name] = [];
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.viewport(0, 0, SIDE, SIDE);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pos); gl.uniform1i(gl.getUniformLocation(p, 'u_pos'), 0);
    for (let k = 0; k < 4; k++) { gl.uniform1i(gl.getUniformLocation(p, 'pt_frame'), k); gl.drawArrays(gl.TRIANGLES, 0, 3); const r = new Float32Array(SIDE * SIDE * 4); gl.readPixels(0, 0, SIDE, SIDE, gl.RGBA, gl.FLOAT, r); out[j.name].push([...r]); }
    if (gl.getError()) throw new Error(j.name + ': GL error');
  }
  return out;
}
async function webgpu(jobs, SIDE, FW) {
  const dev = await (await navigator.gpu?.requestAdapter())?.requestDevice(); if (!dev) throw new Error('no WebGPU');
  const F = 'rgba32float', U = GPUTextureUsage, out = {}; let fail = null; dev.addEventListener('uncapturederror', e => { fail ??= e.error.message; });
  const tex = n => dev.createTexture({ size: [n, n], format: F, usage: U.TEXTURE_BINDING | U.RENDER_ATTACHMENT | U.COPY_SRC | U.COPY_DST });
  const pipe = async (code, name) => { const m = dev.createShaderModule({ code }), i = await m.getCompilationInfo(), e = i.messages.find(q => q.type === 'error'); if (e) throw new Error(`${name}: ${e.message} at line ${e.lineNum}: ${code.split('\n')[e.lineNum - 1]}`); return dev.createRenderPipelineAsync({ layout: 'auto', vertex: { module: m }, fragment: { module: m, targets: [{ format: F }] } }); };
  const draw = (p, target, groups, enc) => { const r = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }] }); r.setPipeline(p); groups.forEach((g, i) => { if (g) r.setBindGroup(i, g); }); r.draw(3); r.end(); };
  const frameBuf = k => { const b = dev.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); dev.queue.writeBuffer(b, 0, new Int32Array([k, 0, 0, 0])); return b; };
  const used = (code, n) => code.split(n).length > 2;
  for (const j of jobs) {
    const grids = {};
    for (const s of j.passes) {
      let a = tex(s.size), b = tex(s.size); const pi = await pipe(s.init, j.name + ' init'), ps = await pipe(s.step, j.name + ' step');
      const bind = (p, code, st, k) => { const slots = [...code.matchAll(/@group\(1\)\s*@binding\((\d+)\)\s*var (\w+):/g)].filter(m => used(code, m[2])).map(m => ({ binding: +m[1], resource: (m[2] === 'pt_state' ? st : grids[m[2]]).createView() })); const fr = /pt_frame\.x/.test(code) ? dev.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 15, resource: { buffer: frameBuf(k) } }] }) : null; return [fr, slots.length ? dev.createBindGroup({ layout: p.getBindGroupLayout(1), entries: slots }) : null]; };
      let enc = dev.createCommandEncoder(); draw(pi, a, bind(pi, s.init, null, 0), enc);
      for (let k = 0; k < s.steps; k++) { draw(ps, b, bind(ps, s.step, a, k), enc); [a, b] = [b, a]; if (k % 200 === 199) { dev.queue.submit([enc.finish()]); await dev.queue.onSubmittedWorkDone(); enc = dev.createCommandEncoder(); } }
      dev.queue.submit([enc.finish()]); grids[s.texture] = a;
    }
    const code = `${j.code}\n@group(0) @binding(15) var<uniform> pt_frame: vec4i;\n@group(0) @binding(14) var u_pos: texture_2d<f32>;\n@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0); }\n@fragment fn fs(@builtin(position) c: vec4f) -> @location(0) vec4f { let q = textureLoad(u_pos, vec2i(c.xy), 0); let s = ${j.name}_surface(q.${j.solid ? 'xyz' : 'xy'}, ${FW}); if (pt_frame.x == 0) { return vec4f(s.albedo, s.height); } if (pt_frame.x == 1) { return vec4f(s.normal, s.roughness); } if (pt_frame.x == 2) { return vec4f(s.metallic, s.ao, 0.0, 0.0); } return vec4f(s.emission, 0.0); }`;
    const p = await pipe(code, j.name), pos = tex(SIDE); dev.queue.writeTexture({ texture: pos }, new Float32Array(j.pos), { bytesPerRow: SIDE * 16 }, [SIDE, SIDE]); out[j.name] = [];
    for (let k = 0; k < 4; k++) {
      const t = tex(SIDE), enc = dev.createCommandEncoder(), slots = [...code.matchAll(/@group\(1\)\s*@binding\((\d+)\)\s*var (\w+):/g)].map(m => ({ binding: +m[1], resource: grids[m[2]].createView() }));
      draw(p, t, [dev.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 15, resource: { buffer: frameBuf(k) } }, { binding: 14, resource: pos.createView() }] }), slots.length ? dev.createBindGroup({ layout: p.getBindGroupLayout(1), entries: slots }) : null], enc);
      const b = dev.createBuffer({ size: SIDE * SIDE * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); enc.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: SIDE * 16 }, [SIDE, SIDE]); dev.queue.submit([enc.finish()]);
      await b.mapAsync(GPUMapMode.READ); out[j.name].push([...new Float32Array(b.getMappedRange())]);
    }
    if (fail) throw new Error(j.name + ': ' + fail);
  }
  return out;
}
export const workdir = () => { const d = mkdtempSync(join(tmpdir(), 'ptexture-')); mkdirSync(d, { recursive: true }); return d; };
