// Printer for targets that have vector types: GLSL, HLSL, WGSL, MSL, AGSL and C++.
import { PtError, isVec, vecN } from '../lang.js';

export function floatLit(v) {
  let s = String(Number(v.toPrecision(9)));
  if (!/[.e]/.test(s)) s += '.0';
  return s;
}
const ARITH = { '*': 3, '/': 3, '%': 3, '+': 2, '-': 2 };
const same = t => t;

const glsl = {
  type: same, num: floatLit, uint: v => v + 'u', fn: f => (f === 'atan2' ? 'atan' : f),
  cast: (t, a) => `${t}(${a})`, splat: (t, a) => `${t}(${a})`, sw: (a, s) => `${a}.${s}`, cond: (c, a, b) => `(${c} ? ${a} : ${b})`,
  ctor: (t, a) => `${t}(${a})`, param: n => n,
  texel: (g, x, y) => `texelFetch(${g}, ivec2(${x}, ${y}), 0)`, cell: (x, y) => `texelFetch(pt_state, ivec2(${x}, ${y}), 0)`,
  decl: (t, n) => `${t} ${n}`, fnHead: (t, n, ps) => `${t} ${n}(${ps.map(p => `${p.t} ${p.n}`).join(', ')})`,
};
const fl = t => (isVec(t) ? 'float' + vecN[t] : t);
const hlsl = {
  ...glsl, type: fl, fn: f => ({ fract: 'frac', mix: 'lerp' })[f] ?? f,
  cast: (t, a) => `(${t})(${a})`, splat: (t, a) => `(${a}).${'x'.repeat(vecN[t])}`, ctor: (t, a) => `${fl(t)}(${a})`,
  texel: (g, x, y) => `${g}.Load(int3(${x}, ${y}, 0))`, cell: (x, y) => `pt_state.Load(int3(${x}, ${y}, 0))`,
  decl: (t, n) => `${fl(t)} ${n}`, fnHead: (t, n, ps) => `${fl(t)} ${n}(${ps.map(p => `${fl(p.t)} ${p.n}`).join(', ')})`,
};
const msl = {
  ...hlsl, fn: f => f, cast: (t, a) => `${t}(${a})`, splat: (t, a) => `${fl(t)}(${a})`,
  texel: (g, x, y) => `${g}.read(uint2(${x}, ${y}))`, cell: (x, y) => `pt_state.read(uint2(${x}, ${y}))`,
  fnHead: (t, n, ps) => hlsl.fnHead(t, n, ps) + ' const',
};
// AGSL (Android, Skia runtime effects) is GLSL ES 1.00 underneath: no unsigned or bitwise integers, no integer min/max,
// and loops need a constant bound. Programs must be compiled with hash: 'float'.
const agsl = {
  ...glsl, type: fl, ctor: (t, a) => `${fl(t)}(${a})`, cast: (t, a) => `${fl(t)}(${a})`, splat: (t, a) => `${fl(t)}(${a})`,
  decl: (t, n) => `${fl(t)} ${n}`, fnHead: (t, n, ps) => `${fl(t)} ${n}(${ps.map(p => `${fl(p.t)} ${p.n}`).join(', ')})`,
  es2: true, loopCap: 64,
  int: v => (v < 0 ? `(-int(${-v}))` : `int(${v})`), // some AGSL players read a bare whole number as a float; int() keeps it an integer in all of them
  texel: () => { throw new PtError('agsl cannot read simulation grids'); }, cell: () => { throw new PtError('agsl cannot run simulations'); },
};
const WT = { float: 'f32', int: 'i32', uint: 'u32', bool: 'bool', vec2: 'vec2f', vec3: 'vec3f', vec4: 'vec4f' };
const wgsl = {
  ...glsl, type: t => WT[t], fn: f => ({ atan2: 'atan2' })[f] ?? f,
  cast: (t, a) => `${WT[t]}(${a})`, splat: (t, a) => `${WT[t]}(${a})`, ctor: (t, a) => `${WT[t]}(${a})`, cond: (c, a, b) => `select(${b}, ${a}, ${c})`,
  texel: (g, x, y) => `textureLoad(${g}, vec2i(${x}, ${y}), 0)`, cell: (x, y) => `textureLoad(pt_state, vec2i(${x}, ${y}), 0)`,
  decl: (t, n) => `var ${n}`, fnHead: (t, n, ps) => `fn ${n}(${ps.map(p => `${p.n}: ${WT[p.t]}`).join(', ')}) -> ${WT[t]}`,
};
const CT = { uint: 'uint32_t' };
const cpp = {
  ...glsl, type: t => CT[t] ?? t, num: v => floatLit(v) + 'f',
  fn: f => f,
  cast: (t, a) => `${CT[t] ?? t}(${a})`,
  sw: (a, s) => (s.length === 1 ? `${a}.${s}` : `sw<${[...s].map(c => 'xyzw'.indexOf(c))}>(${a})`),
  texel: (g, x, y) => `${g}.at(${x}, ${y})`, cell: (x, y) => `state->at(${x}, ${y})`,
  decl: (t, n) => `${CT[t] ?? t} ${n}`, fnHead: (t, n, ps) => `${CT[t] ?? t} ${n}(${ps.map(p => `${CT[p.t] ?? p.t} ${p.n}`).join(', ')}) const`,
};
export const VECTOR_TARGETS = { glsl, hlsl, wgsl, msl, cpp, agsl };

export function vectorPrinter(target) {
  const T = VECTOR_TARGETS[target];
  // Returns [text, precedence]; 9 = atom, 0 = must be wrapped inside any operator.
  const p = e => {
    switch (e.k) {
      case 'num': {
        if (e.t === 'bool') return [String(e.v), 9];
        const s = e.t === 'float' ? T.num(e.v) : e.t === 'uint' ? T.uint(e.v) : T.int ? T.int(e.v) : String(e.v);
        if (T.int && e.t === 'int') return [s, 9];
        return [e.v < 0 ? `(${s})` : s, 9];
      }
      case 'var': return [e.param ? T.param(e.n) : e.n, 9];
      case 'sw': return [T.sw(wrap(e.a), e.s), 9];
      case 'un': return [`(${e.op}${wrap(e.a)})`, 9];
      case 'cond': return [T.cond(x(e.c), x(e.a), x(e.b)), 9];
      case 'cast': return [T.cast(e.t, x(e.a)), 9];
      case 'splat': return [T.splat(e.t, x(e.a)), 9];
      case 'bin': {
        if (T.es2 && (e.t === 'uint' || e.a.t === 'uint' || /^(%|<<|>>|&|\||\^)$/.test(e.op))) throw new PtError(`agsl has no integer operator '${e.op}'; compile with hash: 'float'`);
        const q = ARITH[e.op];
        if (!q || e.t === 'uint') return [`(${wrap(e.a)} ${e.op} ${wrap(e.b)})`, 9];
        const a = p(e.a), b = p(e.b);
        return [`${a[1] >= q ? a[0] : `(${a[0]})`} ${e.op} ${b[1] > q ? b[0] : `(${b[0]})`}`, q];
      }
      case 'call': {
        if (e.f === 'texel') return [T.texel(e.grid, x(e.args[0]), x(e.args[1])), 9];
        if (e.f === 'cell') return [T.cell(x(e.args[0]), x(e.args[1])), 9];
        if (T.es2 && e.t === 'int' && !e.user && /^(min|max|clamp|abs|sign)$/.test(e.f)) return [`int(${e.f}(${e.args.map(q => `float(${x(q)})`).join(', ')}))`, 9];
        const a = e.args.map(x).join(', ');
        if (isVec(e.t) && e.f === e.t) return [T.ctor(e.t, a), 9];
        return [`${e.user ? e.f : T.fn(e.f)}(${a})`, 9];
      }
    }
    throw new Error('print ' + e.k);
  };
  const x = e => p(e)[0], wrap = e => { const r = p(e); return r[1] === 9 ? r[0] : `(${r[0]})`; };
  const strip = s => (/^\([^()]*\)$/.test(s) ? s.slice(1, -1) : s);
  const set = (n, e) => `${n} = ${strip(x(e))}`;
  const stmts = (b, ind) => b.map(s => stmt(s, ind)).join('');
  const body = (b, ind) => `{\n${stmts(b, ind + '  ')}${ind}}`;
  const stmt = (s, ind) => {
    switch (s.k) {
      case 'decl': return `${ind}${T.decl(s.t, s.n)} = ${strip(x(s.e))};\n`;
      case 'set': return `${ind}${set(s.n, s.e)};\n`;
      case 'ret': return `${ind}return ${strip(x(s.e))};\n`;
      case 'break': case 'continue': return `${ind}${s.k};\n`;
      case 'if': return `${ind}if (${strip(x(s.c))}) ${body(s.a, ind)}${s.b ? ` else ${body(s.b, ind)}` : ''}\n`;
      case 'for': if (T.es2) return es2For(s, ind); return `${ind}for (${T.decl(s.init.t, s.init.n)} = ${x(s.init.e)}; ${strip(x(s.c))}; ${set(s.step.n, s.step.e)}) ${body(s.b, ind)}\n`;
    }
    throw new Error('stmt ' + s.k);
  };
  // ES 1.00 loops: `for (int i = <const>; i <op> <const>; i++)`. A bound that is not a literal becomes a fixed cap and a break.
  const es2For = (s, ind) => {
    const { init, c, step } = s, lit = e => e.k === 'num' || (e.k === 'un' && e.a.k === 'num');
    const d = step.e.k === 'bin' && step.e.a.k === 'var' && step.e.a.n === init.n && step.e.b.k === 'num' && (step.e.op === '+' || step.e.op === '-') ? step.e : null;
    if (!d || step.n !== init.n || !lit(init.e) || c.k !== 'bin' || c.a.k !== 'var' || c.a.n !== init.n) throw new PtError(`agsl cannot express the loop over '${init.n}'`);
    const inc = d.b.v === 1 ? `${init.n}${d.op}${d.op}` : `${init.n} ${d.op}= ${d.b.v}`;
    const first = init.e.k === 'num' ? init.e.v : -init.e.a.v, bound = c.b.k === 'num' ? c.b.v : -c.b.a?.v;
    const w = v => (v < 0 ? `-int(${-v})` : String(v)); // see T.int
    if (lit(c.b)) return `${ind}for (int ${init.n} = ${w(first)}; ${init.n} ${c.op} ${w(bound)}; ${inc}) ${body(s.b, ind)}\n`;
    if (d.op !== '+' || !/^<=?$/.test(c.op)) throw new PtError(`agsl cannot express the loop over '${init.n}'`);
    return `${ind}for (int ${init.n} = ${w(first)}; ${init.n} < ${w(first + T.loopCap)}; ${inc}) {\n${ind}  if (!(${strip(x(c))})) { break; }\n${stmts(s.b, ind + '  ')}${ind}}\n`;
  };
  return { T, expr: x, stmts, fn: (f, ind = '') => `${ind}${T.fnHead(f.t, f.name, f.params)} ${body(f.body, ind)}\n` };
}
