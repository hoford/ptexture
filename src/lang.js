// The kernel language: a small, strictly typed GLSL subset that every backend can print.
//
// Every technique is written once in this language. Keeping the subset small is what makes the
// generated Java, C++ and shader code agree, so restrictions are enforced here, not in backends:
//   * types: float int uint bool vec2 vec3 vec4
//   * no user overloads, recursion, structs, component assignment, parameter assignment, shadowing
//   * int -> float promotion is implicit (an explicit cast is inserted); nothing else is
const TYPES = new Set(['float', 'int', 'uint', 'bool', 'vec2', 'vec3', 'vec4', 'void']);
export const vecN = { float: 1, int: 1, uint: 1, bool: 1, vec2: 2, vec3: 3, vec4: 4 };
export const vecT = n => (n === 1 ? 'float' : 'vec' + n);
export const isVec = t => vecN[t] > 1;
const CONSTS = { PI: Math.PI, TAU: 2 * Math.PI, SQRT3: Math.sqrt(3) };

// Words that are keywords or problematic builtins in at least one target.
export const RESERVED = new Set(`abstract active asm assert attribute auto boolean break buffer byte case cast catch cbuffer centroid char class coherent
common const constant continue default discard device do double else enum export extends extern external filter final fixed flat fragment
friend from function goto half highp if implements import in inline inout input instance instanceof interface invariant kernel layout let line lineadj
linear long lowp matrix mediump mod namespace native new noinline noperspective null operator out output override package packed partition pass point
precise precision private protected public ref register resource restrict return row_major sample sampler self shared short signed sizeof smooth static
struct subroutine super superp switch synchronized target technique template texture this thread threadgroup throw throws transient triangle try typedef
typename union unsigned using var varying vertex virtual void volatile while with yield fn loop storage uniform workgroup delete arguments eval await`.split(/\s+/));

// Names that generated classes use themselves.
export const RESERVED_OUTPUTS = new Set(['height', 'albedo', 'normal', 'roughness', 'metallic', 'ao', 'emission', 'relief', 'uv', 'p', 'fw', 'mask', 'below', 'x', 'y', 'n', 'fr', 'state', 'r', 'g', 'b', 'nx', 'ny', 'nz', 'er', 'eg', 'eb', 'r1', 'r2', 'r3', 'init', 'eval', 'bake']);

export class PtError extends Error {}
const fail = (msg, where) => { throw new PtError(where ? `${where}: ${msg}` : msg); };

/* ---------- lexer ---------- */
const TOKEN = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|(#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b)|(0x[0-9a-fA-F]+u?|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[uf]?)|([A-Za-z_]\w*)|(\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||[-+*\/%&|^]=|[-+*\/%&|^!~<>=?:;,.(){}])/y;
function lex(src, where) {
  const out = []; TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    const at = TOKEN.lastIndex, m = TOKEN.exec(src);
    if (!m) fail(`unexpected character '${src[at]}' in "${src.slice(Math.max(0, at - 20), at + 20)}"`, where);
    if (m[1]) out.push({ k: 'col', v: m[1] });
    else if (m[2]) out.push({ k: 'num', v: m[2] });
    else if (m[3]) out.push({ k: 'id', v: m[3] });
    else if (m[4]) out.push({ k: 'op', v: m[4] });
  }
  out.push({ k: 'eof', v: '<end>' });
  return out;
}

export const srgbToLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export function parseColor(hex) {
  let h = hex.slice(1); if (h.length === 3) h = [...h].map(c => c + c).join('');
  return [0, 2, 4].map(i => srgbToLinear(parseInt(h.slice(i, i + 2), 16) / 255));
}

/* ---------- AST ---------- */
export const num = (v, t = 'float') => ({ k: 'num', v, t });
const PREC = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };

class Parser {
  constructor(src, where) { this.t = lex(src, where); this.i = 0; this.where = where; }
  get cur() { return this.t[this.i]; }
  is(v) { return this.cur.v === v && this.cur.k !== 'num'; }
  eat(v) { if (this.is(v)) { this.i++; return true; } return false; }
  need(v) { if (!this.eat(v)) fail(`expected '${v}' but found '${this.cur.v}'`, this.where); }
  id() { if (this.cur.k !== 'id') fail(`expected a name but found '${this.cur.v}'`, this.where); return this.t[this.i++].v; }
  type() { const t = this.id(); if (!TYPES.has(t)) fail(`unknown type '${t}'`, this.where); return t; }

  expr() {
    const c = this.binary(1);
    if (!this.eat('?')) return c;
    const a = this.expr(); this.need(':');
    return { k: 'cond', c, a, b: this.expr() };
  }
  binary(min) {
    let a = this.unary();
    for (;;) {
      const op = this.cur.k === 'op' ? this.cur.v : null, p = PREC[op];
      if (!p || p < min) return a;
      this.i++;
      a = { k: 'bin', op, a, b: this.binary(p + 1) };
    }
  }
  unary() {
    for (const op of ['-', '!', '~', '+']) if (this.eat(op)) { const a = this.unary(); return op === '+' ? a : { k: 'un', op, a }; }
    let e = this.primary();
    while (this.eat('.')) e = { k: 'sw', a: e, s: this.id() };
    return e;
  }
  primary() {
    const t = this.cur;
    if (t.k === 'col') { this.i++; return { k: 'call', f: 'vec3', args: parseColor(t.v).map(v => num(v)) }; }
    if (t.k === 'num') {
      this.i++;
      const s = t.v.toLowerCase(), hex = s.startsWith('0x');
      if (s.endsWith('u')) return num(Number(s.slice(0, -1)), 'uint');
      if (hex) return num(Number(s), 'int');
      return /[.ef]/.test(s) ? num(parseFloat(s)) : num(Number(s), 'int');
    }
    if (this.eat('(')) { const e = this.expr(); this.need(')'); return e; }
    const n = this.id();
    if (!this.eat('(')) return n === 'true' || n === 'false' ? { k: 'num', v: n === 'true', t: 'bool' } : { k: 'var', n };
    const args = [];
    if (!this.eat(')')) { do args.push(this.expr()); while (this.eat(',')); this.need(')'); }
    return { k: 'call', f: n, args };
  }

  block() { this.need('{'); const b = []; while (!this.eat('}')) b.push(...this.stmt()); return b; }
  body() { return this.is('{') ? this.block() : this.stmt(); }
  simple() { // declaration or assignment, without the ';'
    if (TYPES.has(this.cur.v)) {
      const t = this.type(), out = [];
      do { const n = this.id(); this.need('='); out.push({ k: 'decl', t, n, e: this.expr() }); } while (this.eat(','));
      return out;
    }
    const n = this.id();
    if (this.is('.')) fail(`component assignment '${n}.…=' is not supported; rebuild the vector`, this.where);
    if (this.eat('++')) return [{ k: 'set', n, e: { k: 'bin', op: '+', a: { k: 'var', n }, b: num(1, 'int') } }];
    const op = this.t[this.i++].v;
    if (op === '=') return [{ k: 'set', n, e: this.expr() }];
    if (!/^[-+*\/%&|^]=$/.test(op)) fail(`expected an assignment to '${n}'`, this.where);
    return [{ k: 'set', n, e: { k: 'bin', op: op[0], a: { k: 'var', n }, b: this.expr() } }];
  }
  stmt() {
    if (this.eat('if')) {
      this.need('('); const c = this.expr(); this.need(')');
      const a = this.body(), b = this.eat('else') ? this.body() : null;
      return [{ k: 'if', c, a, b }];
    }
    if (this.eat('for')) {
      this.need('('); const [init] = this.simple(); this.need(';');
      const c = this.expr(); this.need(';'); const [step] = this.simple(); this.need(')');
      return [{ k: 'for', init, c, step, b: this.body() }];
    }
    let s;
    if (this.eat('return')) s = [{ k: 'ret', e: this.expr() }];
    else if (this.eat('break')) s = [{ k: 'break' }];
    else if (this.eat('continue')) s = [{ k: 'continue' }];
    else s = this.simple();
    this.need(';');
    return s;
  }
  functions() {
    const out = [];
    while (this.cur.k !== 'eof') {
      const t = this.type(), n = this.id(), ps = [];
      this.need('(');
      if (!this.eat(')')) { do ps.push({ t: this.type(), n: this.id() }); while (this.eat(',')); this.need(')'); }
      out.push({ name: n, t, params: ps, body: this.block() });
    }
    return out;
  }
}
export const parseFunctions = (src, where) => new Parser(src, where).functions();
export function parseExpr(src, where) {
  const p = new Parser(src, where), e = p.expr();
  if (p.cur.k !== 'eof') fail(`unexpected '${p.cur.v}' in expression "${src}"`, where);
  return e;
}

/* ---------- type checker ---------- */
// 'T' = float or any vec, all args splatted to the widest. Numbers are fixed arity.
const G = n => ({ n, gen: true });
export const BUILTINS = {
  sin: G(1), cos: G(1), tan: G(1), asin: G(1), acos: G(1), exp: G(1), log: G(1), sqrt: G(1), floor: G(1), ceil: G(1), fract: G(1), abs: G(1), sign: G(1),
  min: G(2), max: G(2), pow: G(2), step: G(2), atan2: G(2), mix: G(3), clamp: G(3), smoothstep: G(3), normalize: G(1),
  length: { n: 1, red: true }, dot: { n: 2, red: true }, distance: { n: 2, red: true }, cross: { n: 2, v3: true },
};
const FOLD = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp, log: Math.log, sqrt: Math.sqrt, floor: Math.floor, ceil: Math.ceil, abs: Math.abs,
  min: Math.min, max: Math.max, pow: Math.pow, clamp: (x, a, b) => Math.min(Math.max(x, a), b), mix: (a, b, t) => a + (b - a) * t, fract: x => x - Math.floor(x),
};

const cast = (e, t) => {
  if (e.t === t) return e;
  if (e.k === 'num' && e.t !== 'bool' && t === 'float') return num(e.v);
  if (e.k === 'num' && e.t === 'int' && e.v >= 0 && t === 'uint') return num(e.v, 'uint');
  if (e.k === 'num' && t === 'int') return num(Math.trunc(e.v), 'int');
  return { k: 'cast', a: e, t };
};
const splat = (e, t) => (e.t === t ? e : { k: 'splat', a: cast(e, 'float'), t });

// `fns` maps name -> {t, params}; `vars` maps name -> type (or {t, sub} to substitute an AST).
export class Checker {
  constructor(fns, where) { this.fns = fns; this.where = where; this.calls = new Set(); this.grids = new Set(); this.usesCell = false; }
  bad(m) { fail(m, this.where); }
  coerce(e, t, what) {
    if (e.t === t) return e;
    if (t === 'float' && e.t === 'int') return cast(e, t);
    if (isVec(t) && (e.t === 'float' || e.t === 'int')) return splat(e, t);
    if (t === 'uint' && e.k === 'num' && e.t === 'int') return cast(e, t);
    if (t === 'int' && e.k === 'num' && Number.isInteger(e.v)) return cast(e, t);
    this.bad(`${what}: expected ${t}, got ${e.t}`);
  }
  x(e, vars) {
    const bad = m => this.bad(m);
    if (e.t) return e; // numbers, and subtrees that were already checked
    switch (e.k) {
      case 'var': {
        if (e.n in CONSTS && !vars.has(e.n)) return num(CONSTS[e.n]);
        const v = vars.get(e.n);
        if (v === undefined) bad(`unknown name '${e.n}'${suggest(e.n, [...vars.keys()])}`);
        return v.sub ?? { k: 'var', n: v.as ?? e.n, t: v.t, param: v.param };
      }
      case 'sw': {
        const a = this.x(e.a, vars), n = vecN[a.t];
        const ix = [...e.s].map(c => { const i = 'xyzw'.indexOf(c); return i >= 0 ? i : 'rgba'.indexOf(c); });
        if (!isVec(a.t) || e.s.length > 4 || ix.some(i => i < 0 || i >= n)) bad(`'.${e.s}' is not valid on a ${a.t}`);
        const s = ix.map(i => 'xyzw'[i]).join('');
        if (a.k === 'sw') return { k: 'sw', a: a.a, s: ix.map(i => a.s[i]).join(''), t: vecT(ix.length) };
        if (s === 'xyzw'.slice(0, n)) return a;
        if (a.k === 'call' && a.f === a.t && a.args.every(q => q.t === 'float')) return ix.length === 1 ? a.args[ix[0]] : { ...a, f: vecT(ix.length), t: vecT(ix.length), args: ix.map(i => a.args[i]) };
        return { k: 'sw', a, s, t: vecT(ix.length) };
      }
      case 'un': {
        const a = this.x(e.a, vars);
        if (e.op === '!' ? a.t !== 'bool' : a.t === 'bool') bad(`cannot apply '${e.op}' to ${a.t}`);
        if (e.op === '-' && a.k === 'num') return num(-a.v, a.t);
        return { k: 'un', op: e.op, a, t: a.t };
      }
      case 'cond': {
        const c = this.x(e.c, vars); let a = this.x(e.a, vars), b = this.x(e.b, vars);
        if (c.t !== 'bool') bad('condition of ?: must be bool');
        if (a.t !== b.t) { const t = vecN[a.t] >= vecN[b.t] && a.t !== 'int' ? a.t : b.t; a = this.coerce(a, t, '?:'); b = this.coerce(b, t, '?:'); }
        return { k: 'cond', c, a, b, t: a.t };
      }
      case 'bin': return this.bin(e.op, this.x(e.a, vars), this.x(e.b, vars));
      case 'call': return this.call(e, vars);
      default: throw new Error('check ' + e.k);
    }
  }
  bin(op, a, b) {
    const bad = () => this.bad(`'${op}' cannot combine ${a.t} and ${b.t}`);
    if (op === '&&' || op === '||') { if (a.t !== 'bool' || b.t !== 'bool') bad(); return { k: 'bin', op, a, b, t: 'bool' }; }
    if (op === '<<' || op === '>>') { if (!/^u?int$/.test(a.t) || b.t !== 'uint') bad(); return { k: 'bin', op, a, b, t: a.t }; }
    if (a.t === 'bool' || b.t === 'bool') bad();
    if (a.t !== b.t) {
      if (a.t === 'uint' || b.t === 'uint') { a = cast(a, a.k === 'num' ? 'uint' : a.t); b = cast(b, b.k === 'num' ? 'uint' : b.t); if (a.t !== b.t) bad(); }
      else { if (a.t === 'int') a = cast(a, 'float'); if (b.t === 'int') b = cast(b, 'float'); }
    }
    if (isVec(a.t) && isVec(b.t) && a.t !== b.t) bad();
    const cmp = PREC[op] === 6 || PREC[op] === 7;
    if (cmp) { if (isVec(a.t) || isVec(b.t)) bad(); return { k: 'bin', op, a, b, t: 'bool' }; }
    if ('%&|^'.includes(op) && !/^u?int$/.test(a.t)) bad();
    const t = isVec(a.t) ? a.t : b.t;
    if (a.k === 'num' && b.k === 'num' && t !== 'uint') {
      const r = { '+': a.v + b.v, '-': a.v - b.v, '*': a.v * b.v, '/': t === 'int' ? Math.trunc(a.v / b.v) : a.v / b.v, '%': a.v % b.v }[op];
      if (r !== undefined && Number.isFinite(r)) return num(r, t);
    }
    if (t === 'float' || isVec(t)) { // identities that only tidy the emitted code
      const same = e => e.t === t;
      if (op === '*' && b.k === 'num' && b.v === 1 && same(a)) return a;
      if (op === '*' && a.k === 'num' && a.v === 1 && same(b)) return b;
      if ((op === '+' || op === '-') && b.k === 'num' && b.v === 0 && same(a)) return a;
      if (op === '+' && a.k === 'num' && a.v === 0 && same(b)) return b;
    }
    return { k: 'bin', op, a, b, t };
  }
  call(e, vars) {
    const { f } = e;
    if (f === 'texel' || f === 'cell') { // raw grid access, used only by simulation kernels
      const grid = f === 'cell' ? null : e.args[0].n, xs = e.args.slice(grid ? 1 : 0).map(a => this.x(a, vars));
      if (xs.length !== 2 || xs.some(a => a.t !== 'int')) this.bad(`${f}() needs integer coordinates`);
      if (grid) this.grids.add(grid); else this.usesCell = true;
      return { k: 'call', f, grid, args: xs, t: 'vec4' };
    }
    const args = e.args.map(a => this.x(a, vars));
    if (TYPES.has(f)) {
      if (!isVec(f)) {
        if (args.length !== 1 || isVec(args[0].t)) this.bad(`${f}() takes one scalar`);
        return cast(args[0], f);
      }
      if (args.length === 1 && !isVec(args[0].t)) return splat(args[0], f);
      const xs = args.map(a => (isVec(a.t) ? a : cast(a, 'float')));
      if (xs.reduce((s, a) => s + vecN[a.t], 0) !== vecN[f]) this.bad(`${f}() needs ${vecN[f]} components`);
      return xs.length === 1 ? xs[0] : { k: 'call', f, args: xs, t: f };
    }
    if (f === 'atan' && args.length === 2) return this.call({ f: 'atan2', args }, vars);
    const b = Object.hasOwn(BUILTINS, f) ? BUILTINS[f] : null;
    if (b) {
      if (args.length !== b.n) this.bad(`${f}() takes ${b.n} argument(s), got ${args.length}`);
      if (args.some(a => a.t === 'bool' || a.t === 'uint')) this.bad(`${f}() cannot take ${args.map(a => a.t)}`);
      if ((f === 'min' || f === 'max' || f === 'abs' || f === 'clamp') && args.every(a => a.t === 'int')) return { k: 'call', f, args, t: 'int' };
      const w = Math.max(...args.map(a => vecN[a.t])), t = b.v3 ? 'vec3' : vecT(w);
      const xs = args.map(a => this.coerce(a, t, `${f}()`));
      if (FOLD[f] && xs.every(a => a.k === 'num')) { const v = FOLD[f](...xs.map(a => a.v)); if (Number.isFinite(v)) return num(v); }
      return { k: 'call', f, args: xs, t: b.red ? 'float' : t };
    }
    const fn = this.fns.get(f);
    if (!fn) this.bad(`unknown function '${f}'${suggest(f, [...this.fns.keys(), ...Object.keys(BUILTINS)])}`);
    if (args.length !== fn.params.length) this.bad(`${f}(${fn.params.map(p => p.t + ' ' + p.n).join(', ')}) got ${args.length} argument(s)`);
    this.calls.add(f);
    return { k: 'call', f, user: true, args: args.map((a, i) => this.coerce(a, fn.params[i].t, `${f}(${fn.params[i].n})`)), t: fn.t };
  }

  fn(f) {
    const vars = new Map(), ro = new Set();
    const declare = (vs, n, t) => {
      if (vs.has(n)) this.bad(`'${n}' shadows another variable`);
      if (RESERVED.has(n) || Object.hasOwn(BUILTINS, n) || n in CONSTS) this.bad(`'${n}' is reserved in a target language; rename it`);
      vs.set(n, { t });
    };
    for (const p of f.params) { declare(vars, p.n, p.t); ro.add(p.n); }
    const block = (b, outer) => {
      const vs = new Map(outer);
      return b.map(s => {
        switch (s.k) {
          case 'decl': { const e = this.coerce(this.x(s.e, vs), s.t, `${s.t} ${s.n}`); declare(vs, s.n, s.t); return { ...s, e }; }
          case 'set': {
            const v = vs.get(s.n);
            if (!v) this.bad(`assignment to unknown '${s.n}'`);
            if (ro.has(s.n)) this.bad(`parameter '${s.n}' is read-only; copy it first`);
            return { ...s, t: v.t, e: this.coerce(this.x(s.e, vs), v.t, `${s.n} =`) };
          }
          case 'if': { const c = this.x(s.c, vs); if (c.t !== 'bool') this.bad('if needs a bool'); return { k: 'if', c, a: block(s.a, vs), b: s.b && block(s.b, vs) }; }
          case 'for': {
            const inner = new Map(vs), e = this.coerce(this.x(s.init.e, vs), s.init.t, 'for');
            declare(inner, s.init.n, s.init.t);
            return { k: 'for', init: { ...s.init, e }, c: this.x(s.c, inner), step: { ...s.step, t: s.init.t, e: this.coerce(this.x(s.step.e, inner), s.init.t, 'for') }, b: block(s.b, inner) };
          }
          case 'ret': return { k: 'ret', t: f.t, e: this.coerce(this.x(s.e, vs), f.t, `return from ${f.name}`) };
          default: return s;
        }
      });
    };
    return { ...f, body: block(f.body, vars), calls: this.calls, grids: this.grids, usesCell: this.usesCell };
  }
}

export function suggest(name, options) {
  const dist = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] !== b[j - 1]));
    return d[a.length][b.length];
  };
  const best = options.map(o => [dist(name.toLowerCase(), o.toLowerCase()), o]).sort((a, b) => a[0] - b[0])[0];
  return best && best[0] <= Math.max(2, name.length / 3) ? ` (did you mean '${best[1]}'?)` : '';
}
