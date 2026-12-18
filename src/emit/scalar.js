// Printer for targets without value-type vectors: Java and JavaScript.
// Vectors are split into scalars, so generated code never allocates per sample. A function that
// returns a vector returns x and leaves y, z, w in the fields r1, r2, r3, read straight back by the caller.
import { vecN } from '../lang.js';
import { floatLit } from './vector.js';

const ATOM = /^(?:[\w.$]+|\(-[\w.]+\))$/;
const M = f => (...a) => `Math.${f}(${a.join(', ')})`;
const js = {
  type: () => 'let', cst: () => 'const', ptype: () => '', num: v => String(Number(v.toPrecision(9))), uint: v => String(v), param: n => `P.${n}`,
  m: { sin: M('sin'), cos: M('cos'), tan: M('tan'), asin: M('asin'), acos: M('acos'), exp: M('exp'), log: M('log'), sqrt: M('sqrt'), floor: M('floor'), ceil: M('ceil'), abs: M('abs'), min: M('min'), max: M('max'), pow: M('pow'), atan2: M('atan2'), sign: M('sign') },
  cast: (to, from, a) => (to === 'float' ? a : to === 'int' ? `(${a} | 0)` : `(${a} >>> 0)`),
  bin(op, t, a, b) {
    if (t === 'int') return op === '*' ? `Math.imul(${a}, ${b})` : `(${a} ${op} ${b} | 0)`;
    if (t === 'uint') return op === '*' ? `(Math.imul(${a}, ${b}) >>> 0)` : op === '>>' ? `(${a} >>> ${b})` : `((${a} ${op} ${b}) >>> 0)`;
  },
  fnHead: (t, n, ps) => `function ${n}(${ps.map(p => p.n).join(', ')})`,
};
const J = f => (...a) => `(float)Math.${f}(${a.join(', ')})`;
const java = {
  type: t => ({ float: 'float', int: 'int', uint: 'int', bool: 'boolean' })[t], cst: t => java.type(t), ptype: t => java.type(t) + ' ',
  num: v => floatLit(v) + 'f', uint: v => String(v | 0), param: n => n,
  m: { sin: J('sin'), cos: J('cos'), tan: J('tan'), asin: J('asin'), acos: J('acos'), exp: J('exp'), log: J('log'), sqrt: J('sqrt'), floor: J('floor'), ceil: J('ceil'), abs: M('abs'), min: M('min'), max: M('max'), pow: J('pow'), atan2: J('atan2'), sign: M('signum') },
  cast: (to, from, a) => (to === 'float' ? (from === 'uint' ? `(float)(${a} & 0xFFFFFFFFL)` : `(float)${a}`) : from === 'float' ? (to === 'int' ? `(int)${a}` : `(int)(long)${a}`) : a),
  bin: (op, t, a, b) => (t === 'uint' && op === '>>' ? `(${a} >>> ${b})` : `(${a} ${op} ${b})`),
  fnHead: (t, n, ps) => `private ${java.type(t)} ${n}(${ps.map(p => `${java.type(p.t)} ${p.n}`).join(', ')})`,
};
const XYZW = 'xyzw';
export const SCALAR_TARGETS = { js, java };

export function scalarPrinter(target) {
  const T = SCALAR_TARGETS[target];
  let pre, tmp, ind;
  const part = (n, t, i) => (vecN[t] > 1 ? `${n}_${XYZW[i]}` : n);
  const temp = (s, t = 'float') => {
    if (ATOM.test(s)) return s;
    const n = `t${tmp++}_`;
    pre.push(`${ind}${T.cst(t)} ${n} = ${s};\n`);
    return n;
  };
  const el = e => (vecN[e.t] > 1 ? 'float' : e.t);
  const low = e => { // -> array of component expressions
    const n = vecN[e.t];
    switch (e.k) {
      case 'num': {
        if (e.t === 'bool') return [String(e.v)];
        const s = e.t === 'float' ? T.num(e.v) : e.t === 'uint' ? T.uint(e.v) : String(e.v);
        return [s.startsWith('-') ? `(${s})` : s];
      }
      case 'var': return Array.from({ length: n }, (_, i) => { const q = part(e.n, e.t, i); return e.param ? T.param(q) : q; });
      case 'sw': {
        const a = low(e.a), ix = [...e.s].map(c => XYZW.indexOf(c));
        const dup = new Set(ix).size < ix.length;
        return ix.map(i => (dup ? (a[i] = temp(a[i])) : a[i]));
      }
      case 'un': { const a = low(e.a); return a.map(s => (e.op === '-' && e.t !== 'uint' ? `(-${s})` : e.op === '!' ? `(!${s})` : T.cast('uint', 'int', `(${e.op}${s})`))); }
      case 'cond': {
        let [c] = low(e.c); const a = low(e.a), b = low(e.b);
        if (n > 1) c = temp(c, 'bool');
        return a.map((s, i) => `(${c} ? ${s} : ${b[i]})`);
      }
      case 'cast': return [T.cast(e.t, e.a.t, low(e.a)[0])];
      case 'splat': { const s = temp(low(e.a)[0]); return Array(n).fill(s); }
      case 'bin': {
        let a = low(e.a), b = low(e.b);
        if (e.t === 'int' || e.t === 'uint') return [T.bin(e.op, e.t, a[0], b[0])];
        if (e.t === 'bool') return [`(${a[0]} ${e.op} ${b[0]})`];
        if (a.length < n) a = Array(n).fill(temp(a[0]));
        if (b.length < n) b = Array(n).fill(temp(b[0]));
        return a.map((s, i) => `(${s} ${e.op} ${b[i]})`);
      }
      case 'call': return call(e, n);
    }
    throw new Error('lower ' + e.k);
  };
  const call = (e, n) => {
    const f = e.f, A = e.args.map(low);
    if (f === 'texel' || f === 'cell') {
      const g = f === 'cell' ? 'state' : `${e.grid}`, sz = f === 'cell' ? 'stateN' : `${e.grid}_N`;
      const i = temp(`((${A[1][0]} * ${sz} + ${A[0][0]}) * 4)`, 'int');
      return [0, 1, 2, 3].map(k => `${g}[${k ? `${i} + ${k}` : i}]`);
    }
    if (e.user) {
      const s = `${f}(${A.flat().join(', ')})`;
      if (n === 1) return [s];
      const base = `t${tmp++}_`, names = Array.from({ length: n }, (_, i) => base + XYZW[i]);
      pre.push(`${ind}${T.cst('float')} ${names.map((q, i) => `${q} = ${i ? 'r' + i : s}`).join(', ')};\n`);
      return names;
    }
    if (f === e.t && n > 1) return A.flat();
    const map = g => Array.from({ length: n }, (_, i) => g(...A.map(a => a[i])));
    const hold = k => { A[k] = A[k].map(s => temp(s)); };
    if (T.m[f]) return map(T.m[f]);
    switch (f) {
      case 'fract': hold(0); return map(a => `(${a} - ${T.m.floor(a)})`);
      case 'clamp': return map((a, b, c) => T.m.min(T.m.max(a, b), c));
      case 'mix': hold(0); return map((a, b, t) => `(${a} + (${b} - ${a}) * ${t})`);
      case 'step': return map((a, b) => `(${b} < ${a} ? ${T.num(0)} : ${T.num(1)})`);
      case 'smoothstep': return map((a, b, v) => {
        const lo = temp(a), t = temp(T.m.min(T.m.max(`((${v} - ${lo}) / (${b} - ${lo}))`, T.num(0)), T.num(1)));
        return `(${t} * ${t} * (${T.num(3)} - ${T.num(2)} * ${t}))`;
      });
      case 'dot': hold(0); hold(1); return [`(${A[0].map((a, i) => `${a} * ${A[1][i]}`).join(' + ')})`];
      case 'length': hold(0); return [T.m.sqrt(A[0].map(a => `${a} * ${a}`).join(' + '))];
      case 'distance': { const d = A[0].map((a, i) => temp(`(${a} - ${A[1][i]})`)); return [T.m.sqrt(d.map(a => `${a} * ${a}`).join(' + '))]; }
      case 'normalize': { hold(0); const k = temp(`(${T.num(1)} / ${T.m.sqrt(A[0].map(a => `${a} * ${a}`).join(' + '))})`); return A[0].map(a => `(${a} * ${k})`); }
      case 'cross': { hold(0); hold(1); const [a, b] = A; return [[1, 2], [2, 0], [0, 1]].map(([i, j]) => `(${a[i]} * ${b[j]} - ${a[j]} * ${b[i]})`); }
    }
    throw new Error('builtin ' + f);
  };
  const flush = s => { const r = pre.join('') + s; pre = []; return r; };
  const pure = (e, what) => { const keep = pre; pre = []; const r = low(e); if (pre.length) throw new Error(`${what} is too complex for scalar targets`); pre = keep; return r[0]; };
  const strip = s => (/^\([^()]*\)$/.test(s) ? s.slice(1, -1) : s);
  const stmts = b => b.map(stmt).join('');
  const nest = b => { const o = ind; ind += '  '; const r = `{\n${stmts(b)}${o}}`; ind = o; return r; };
  const stmt = s => {
    switch (s.k) {
      case 'decl': {
        const v = low(s.e);
        return flush(`${ind}${T.type(el(s))} ${v.map((q, i) => `${part(s.n, s.t, i)} = ${strip(q)}`).join(', ')};\n`);
      }
      case 'set': {
        let v = low(s.e);
        if (v.length > 1) v = v.map(q => temp(q));
        return flush(ind + v.map((q, i) => `${part(s.n, s.t, i)} = ${strip(q)};`).join(' ') + '\n');
      }
      case 'ret': {
        let v = low(s.e);
        if (v.length === 1) return flush(`${ind}return ${strip(v[0])};\n`);
        v = v.map(q => temp(q)); // evaluate everything before touching r1..r3
        return flush(`${ind}${v.slice(1).map((q, i) => `r${i + 1} = ${q};`).join(' ')}\n${ind}return ${v[0]};\n`);
      }
      case 'break': case 'continue': return `${ind}${s.k};\n`;
      case 'if': { const h = flush(`${ind}if (${strip(low(s.c)[0])}) `); return h + nest(s.a) + (s.b ? ` else ${nest(s.b)}` : '') + '\n'; }
      case 'for': {
        const i0 = low(s.init.e)[0];
        const h = flush(`${ind}for (${T.type(s.init.t)} ${s.init.n} = ${i0}; ${pure(s.c, 'for condition')}; ${s.step.n} = ${strip(pure(s.step.e, 'for step'))}) `);
        return h + nest(s.b) + '\n';
      }
    }
    throw new Error('stmt ' + s.k);
  };
  const split = ps => ps.flatMap(p => Array.from({ length: vecN[p.t] }, (_, i) => ({ t: vecN[p.t] > 1 ? 'float' : p.t, n: part(p.n, p.t, i) })));
  const reset = i => { pre = []; tmp = 0; ind = i; };
  return {
    T,
    stmts(b, i = '') { reset(i); return stmts(b); },
    fn(f, i = '') { reset(i); return `${i}${T.fnHead(f.t === 'vec2' || f.t === 'vec3' || f.t === 'vec4' ? 'float' : f.t, f.name, split(f.params))} ${nest(f.body)}\n`; },
  };
}
