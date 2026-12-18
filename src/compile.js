// Recipe (JSON) -> program: an ordered list of typed bindings, the kernels they call, and the grids they simulate.
import { BUILTINS, Checker, PtError, RESERVED, RESERVED_OUTPUTS, isVec, num, parseExpr, parseFunctions, suggest, vecN } from './lang.js';
import { CORE, FLOAT_HASH, NODES } from './nodes/index.js';
import { loadRecipe } from './recipes.js';

/* ---------- kernel library: parsed and type-checked once, on demand ---------- */
// There are two libraries. 'int' hashes with 32-bit integers and is the default. 'float' uses only float arithmetic
// on whole numbers below 2^24, for shader languages without integer operations (AGSL, GLSL ES 1.00): the same
// techniques, a different but equally distributed result.
const LIBS = { int: new Map(), float: new Map() };
let LIB = LIBS.int, MODE = 'int';
const floatify = s => s.replace(/>>\s*uint\(/g, '>>\u0001(').replace(/\buint\b/g, 'float').replace(/\u0001/g, ' uint')
  .replace(/\b(0x[0-9a-fA-F]+|\d+)u\b/g, (m, v) => `${Number(v) % 65521}.0`).replace(/\s\^\s/g, ' + ');
export const FLOAT_SEED = 8388593; // seeds stay below 2^23 so that seed + small offsets is exact in a float
export function useHash(mode) {
  if (!(mode in LIBS)) throw new PtError(`hash must be int or float, not '${mode}'`);
  MODE = mode; LIB = LIBS[mode];
  if (!LIB.size) { if (mode === 'float') addKernels(FLOAT_HASH, 'core'); addKernels(CORE, 'core'); }
}
function addKernels(src0, where) {
  const src = MODE === 'float' && src0 !== FLOAT_HASH ? floatify(src0) : src0;
  const fresh = parseFunctions(src, where).filter(f => !LIB.has(f.name));
  for (const f of fresh) LIB.set(f.name, f);
  for (const f of fresh) LIB.set(f.name, new Checker(LIB, `${where} ${f.name}()`).fn(f));
}
useHash('int');
const CORE_NAMES = new Set(LIB.keys());
const defaultOpts = d => Object.fromEntries(Object.entries(d.opts).map(([k, v]) => [k, v[0]]));
function useNode(def, o, dim) {
  for (const u of def.uses) useNode(NODES[u], defaultOpts(NODES[u]), 2);
  const key = def.sim ? def.sim.init : def.fn(o, dim);
  if (!LIB.has(key)) addKernels(def.src(o, dim), `node '${def.name}'`);
  return LIB.get(key);
}

export function hashSeed(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (Math.imul(h ^ (h >>> 15), 2246822519) >>> 1);
}

export const CHANNELS = { height: 'float', albedo: 'vec3', roughness: 'float', metallic: 'float', ao: 'float', emission: 'vec3' };
const DEFAULTS = { height: '0.5', albedo: 'vec3(0.5)', roughness: '0.8', metallic: '0.0', ao: '1.0', emission: 'vec3(0.0)' };
const IDENT = /^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)*$/;
const LAYER_KEYS = new Set([...Object.keys(CHANNELS), 'name', 'doc', 'mask', 'opacity', 'use', 'with', 'uv', 'mode', 'blend', 'heightBlend', 'seed']);
const RECIPE_KEYS = new Set(['name', 'description', 'tags', 'domain', 'relief', 'seed', 'params', 'nodes', 'base', 'layers', 'extends', 'size', '$schema']);

class Program {
  constructor(recipe, opts) {
    this.recipe = recipe; this.opts = opts; this.binds = []; this.sims = []; this.warnings = []; this.params = [];
    this.domain = recipe.domain ?? 'tile';
    if (!['tile', 'plane', 'solid'].includes(this.domain)) throw new PtError(`domain must be tile, plane or solid, not '${this.domain}'`);
    this.solid = this.domain === 'solid';
    this.name = recipe.name; this.relief = opts.relief ?? recipe.relief ?? 0.03;
    this.coord = this.solid ? { n: 'p', t: 'vec3' } : { n: 'uv', t: 'vec2' };
  }
  warn(m) { if (!this.warnings.includes(m)) this.warnings.push(m); }
  bind(name, e, ck) {
    let n = name; for (let i = 2; this.binds.some(b => b.n === n); i++) n = `${name}${i}`;
    this.binds.push({ n, t: e.t, e, calls: ck.calls, refs: refs(e) });
    return { k: 'var', n, t: e.t };
  }
}
function refs(e, out = new Set()) {
  if (!e || typeof e !== 'object') return out;
  if (e.k === 'var' && !e.param) out.add(e.n);
  for (const k of ['a', 'b', 'c']) if (e[k]) refs(e[k], out);
  if (e.args) for (const a of e.args) refs(a, out);
  return out;
}

// Names visible to one recipe's expressions. Nodes are compiled when first mentioned, so order is free.
class Scope {
  constructor(pr, recipe, ctx) {
    this.pr = pr; this.recipe = recipe; this.ctx = ctx; this.done = new Map(); this.busy = []; this.local = new Map();
    const c = pr.coord;
    this.local.set(c.n, { t: c.t, sub: ctx.coord ?? { k: 'var', n: c.n, t: c.t } });
    this.local.set('fw', { t: 'float' });
    this.nodes = recipe.nodes ?? {};
    for (const n of Object.keys(this.nodes)) if (!IDENT.test(n) || n.startsWith('pt_')) throw new PtError(`${recipe.name}: node name '${n}' must be letters, digits and single underscores`);
  }
  has(n) { return this.local.has(n); }
  keys() { return [...this.local.keys(), ...Object.keys(this.nodes)]; }
  get(n) { return this.local.get(n); }

  // Parse, resolve node channels, then type-check.
  compile(src, where) {
    const at = `${this.recipe.name}: ${where}`;
    let e;
    if (typeof src === 'number') e = num(src, Number.isInteger(src) ? 'int' : 'float');
    else if (typeof src === 'boolean') e = num(src ? 1 : 0, 'int');
    else if (Array.isArray(src)) e = { k: 'call', f: `vec${src.length}`, args: src.map(s => (typeof s === 'number' ? num(s) : parseExpr(String(s), at))) };
    else if (typeof src === 'string') e = parseExpr(src, at);
    else throw new PtError(`${at}: expected a number, array or expression string, got ${JSON.stringify(src)}`);
    const ck = new Checker(LIB, at);
    return { e: ck.x(this.resolve(e, at), this), ck };
  }
  resolve(e, at) {
    const go = q => this.resolve(q, at);
    if (e.k === 'sw' && e.a.k === 'var') {
      const base = e.a.n;
      if (base === 'below') {
        const v = this.local.get('below');
        if (!v || !v.ch[e.s]) throw new PtError(`${at}: 'below.${e.s}' is not available here (channels: ${Object.keys(CHANNELS).join(', ')}, only inside layers)`);
        return v.ch[e.s];
      }
      if (Object.hasOwn(this.nodes, base) && !this.local.has(base)) return this.channel(base, e.s, at);
    }
    if (e.k === 'var' && !this.local.has(e.n) && Object.hasOwn(this.nodes, e.n)) return this.channel(e.n, null, at);
    const r = { ...e };
    for (const k of ['a', 'b', 'c']) if (r[k] && typeof r[k] === 'object') r[k] = go(r[k]);
    if (r.args) r.args = r.args.map(go);
    return r;
  }
  channel(name, ch, at) {
    const { v, def } = this.node(name), keys = def ? Object.keys(def.ch) : [];
    if (!def || (!keys.length && ch === null)) return ch === null ? v : { k: 'sw', a: v, s: ch };
    if (ch === null && def.out !== 'vec4') return v;
    const c = ch ?? keys[0];
    if (!Object.hasOwn(def.ch, c)) {
      if (isVec(v.t) && def.out !== 'vec4') return { k: 'sw', a: v, s: ch };
      throw new PtError(`${at}: node '${name}' (${def.name}) has no channel '${ch}'; it has: ${keys.join(', ') || 'a single value'}`);
    }
    const x = def.ch[c];
    if (/^[xyzw]$/.test(x)) return { k: 'sw', a: v, s: x };
    this.local.set('node_value', { t: v.t, sub: v });
    const r = new Checker(LIB, at).x(parseExpr(x.replaceAll('$', 'node_value'), at), this);
    this.local.delete('node_value');
    return r;
  }

  node(name) {
    const hit = this.done.get(name);
    if (hit) return hit;
    if (this.busy.includes(name)) throw new PtError(`${this.recipe.name}: nodes form a cycle: ${[...this.busy, name].join(' -> ')}`);
    this.busy.push(name);
    const spec = this.nodes[name], id = `${this.ctx.prefix}${name}`;
    let r;
    if (typeof spec !== 'object' || Array.isArray(spec)) { const { e, ck } = this.compile(spec, `node '${name}'`); r = { v: this.pr.bind(`n_${id}`, e.t === 'int' ? ck.coerce(e, 'float') : e, ck) }; }
    else r = this.build(name, id, spec);
    this.busy.pop();
    this.done.set(name, r);
    return r;
  }

  build(name, id, spec) {
    const { pr } = this, at = `${this.recipe.name}: node '${name}'`, def = Object.hasOwn(NODES, spec.type ?? '') ? NODES[spec.type] : null;
    if (!def) throw new PtError(`${at}: unknown type '${spec.type}'${suggest(String(spec.type), Object.keys(NODES))}`);
    const known = ['type', 'uv', 'p', 'seed', 'doc', ...Object.keys(def.opts), ...Object.keys(def.params), ...(def.sim ? ['grid', 'steps'] : [])];
    for (const k of Object.keys(spec)) if (!known.includes(k)) throw new PtError(`${at}: '${def.name}' has no parameter '${k}'${suggest(k, known)}; it takes: ${known.slice(5).join(', ')}`);
    if (def.special === 'ramp') return { v: this.ramp(id, spec, at) };

    const o = defaultOpts(def);
    for (const k of Object.keys(o)) if (k in spec) {
      if (!def.opts[k].includes(spec[k])) throw new PtError(`${at}: ${k} must be one of ${def.opts[k].join(', ')}, not '${spec[k]}'`);
      o[k] = spec[k];
    }
    const given = { ...(def.defaults?.(o) ?? {}), ...spec };
    const uvSrc = spec.uv ?? spec.p;
    const coord = this.compile(uvSrc ?? pr.coord.n, `node '${name}' uv`);
    const dim = vecN[coord.e.t];
    if (!isVec(coord.e.t) || !(def.dims.includes(dim))) throw new PtError(`${at}: '${def.name}' needs a ${def.dims.map(d => 'vec' + d).join(' or ')} position, got ${coord.e.t}${pr.solid && dim === 3 ? '. On a solid recipe pass "uv": "vec2(...)"' : ''}`);
    const tile = pr.domain === 'tile' ? 1 : 0;
    const seed = hashSeed(`${this.ctx.seed}/${this.ctx.prefix}${spec.seed ?? name}`);

    // value for a kernel parameter, by name
    const args = (fn, ck, extra) => fn.params.map(({ n, t }) => {
      if (n in extra) return extra[n];
      if (n === 'p') return coord.e;
      if (n === 'seed') return MODE === 'float' ? num(seed % FLOAT_SEED) : num(seed, 'uint');
      if (n === 'tile') return num(tile, 'int');
      if (n === 'fw') return { k: 'var', n: 'fw', t: 'float' };
      const d = def.params[n];
      if (!d) throw new PtError(`${at}: internal: kernel ${fn.name} wants '${n}'`);
      const val = given[n] ?? d.d;
      if (val === undefined) throw new PtError(`${at}: '${n}' is required (${d.doc})`);
      this.lint(at, n, d, val, o, tile);
      const c = this.compile(val, `node '${name}' ${n}`);
      for (const f of c.ck.calls) ck.calls.add(f);
      if (t === 'int' && c.e.t === 'float') return { k: 'cast', a: new Checker(LIB, at).x({ k: 'call', f: 'floor', args: [{ k: 'bin', op: '+', a: c.e, b: num(0.5) }] }, this), t };
      return ck.coerce(c.e, t, n);
    });
    const ck = new Checker(LIB, at);
    for (const f of coord.ck.calls) ck.calls.add(f);

    if (!def.sim) {
      const fn = useNode(def, o, dim);
      ck.calls.add(fn.name);
      return { v: pr.bind(`n_${id}`, { k: 'call', f: fn.name, user: true, args: args(fn, ck, {}), t: fn.t }, ck), def };
    }
    const init = useNode(def, o, 2), step = LIB.get(def.sim.step), g = `${pr.name}_${id}_grid`;
    const grid = this.int(spec.grid ?? def.sim.grid, 16, 1024, `${at} grid`);
    const steps = def.sim.fixedSteps ? def.sim.fixedSteps(grid) : this.int(spec.steps ?? def.sim.steps, 1, 100000, `${at} steps`);
    const iv = n => ({ k: 'var', n, t: 'int' });
    const side = fn => {
      const c = new Checker(LIB, at), a = args(fn, c, { x: iv('x'), y: iv('y'), n: num(grid, 'int'), fr: iv('fr') });
      c.calls.add(fn.name);
      return { e: { k: 'call', f: fn.name, user: true, args: a, t: 'vec4' }, calls: c.calls };
    };
    const s = { name: id, grid: g, n: grid, steps, node: def.name, init: side(init), step: side(step) };
    for (const q of [s.init, s.step]) q.refs = refs(q.e);
    pr.sims.push(s);
    // cubic B-spline lookup: smooth enough for normals even from a coarse grid
    addKernels(`vec4 ${g}_at(vec2 p) {
      vec2 q = p * ${grid}.0 - 0.5;
      vec2 i = floor(q);
      vec2 f = q - i;
      vec2 g = 1.0 - f;
      vec2 w0 = g * g * g / 6.0, w3 = f * f * f / 6.0;
      vec2 w1 = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f), w2 = 2.0 / 3.0 - 0.5 * g * g * (2.0 - g);
      vec4 s = vec4(0.0);
      for (int k = 0; k < 4; k++) {
        int y = pt_wrap(i.y + float(k) - 1.0, ${grid}.0);
        vec4 r = texel(${g}, pt_wrap(i.x - 1.0, ${grid}.0), y) * w0.x + texel(${g}, pt_wrap(i.x, ${grid}.0), y) * w1.x
          + texel(${g}, pt_wrap(i.x + 1.0, ${grid}.0), y) * w2.x + texel(${g}, pt_wrap(i.x + 2.0, ${grid}.0), y) * w3.x;
        s += r * (k == 0 ? w0.y : (k == 1 ? w1.y : (k == 2 ? w2.y : w3.y)));
      }
      return s;
    }`, at);
    ck.calls.add(`${g}_at`);
    return { v: pr.bind(`n_${id}`, { k: 'call', f: `${g}_at`, user: true, args: [coord.e], t: 'vec4' }, ck), def };
  }

  int(v, lo, hi, at) { if (!Number.isInteger(v) || v < lo || v > hi) throw new PtError(`${at} must be a whole number from ${lo} to ${hi}, not ${JSON.stringify(v)}`); return v; }
  lint(at, n, d, val, o, tile) {
    for (const v of Array.isArray(val) ? val : [val]) {
      if (typeof v !== 'number') continue;
      if (v < d.min || v > d.max) this.pr.warn(`${at}: ${n} = ${v} is outside the useful range ${d.min}..${d.max}`);
      if (!tile) continue;
      if (n === 'scale' && !Number.isInteger(v)) this.pr.warn(`${at}: ${n} = ${v} is rounded to ${Math.max(1, Math.round(v))} so the texture tiles`);
      const m = d.multiple?.(o);
      if (m && v % m) this.pr.warn(`${at}: ${n} = ${v} should be a multiple of ${m}, or the pattern will not join at the tile edge`);
    }
  }
  ramp(id, spec, at) {
    if (!Array.isArray(spec.stops) || spec.stops.length < 2 || spec.stops.some(s => !Array.isArray(s) || s.length !== 2 || typeof s[0] !== 'number')) throw new PtError(`${at}: stops must be at least two [position, colour] pairs`);
    const t = this.compile(spec.t ?? '', `${at.split(': ')[1]} t`), tv = this.pr.bind(`n_${id}_t`, t.ck.coerce(t.e, 'float', 'ramp t'), t.ck);
    const stops = [...spec.stops].sort((a, b) => a[0] - b[0]).map(([p, c]) => [p, this.compile(c, `node '${id}' stop`)]);
    const ck = new Checker(LIB, at);
    for (const [, c] of stops) for (const f of c.ck.calls) ck.calls.add(f);
    let acc = stops[0][1].e;
    for (let i = 1; i < stops.length; i++) {
      const [p0] = stops[i - 1], [p1, c] = stops[i], d = Math.max(p1 - p0, 1e-4);
      const w = spec.smooth ? { k: 'call', f: 'smoothstep', args: [num(p0), num(p0 + d), tv] }
        : { k: 'call', f: 'clamp', args: [{ k: 'bin', op: '*', a: { k: 'bin', op: '-', a: tv, b: num(p0) }, b: num(1 / d) }, num(0), num(1)] };
      acc = { k: 'call', f: 'mix', args: [acc, c.e, w] };
    }
    return this.pr.bind(`n_${id}`, ck.x(acc, this), ck);
  }
}

function surface(pr, recipe, ctx, depth = 0) {
  if (depth > 6) throw new PtError(`${recipe.name}: "use" is nested too deeply (does a recipe use itself?)`);
  const sc = new Scope(pr, recipe, ctx);
  for (const k of Object.keys(recipe)) if (!RECIPE_KEYS.has(k)) throw new PtError(`${recipe.name}: unknown recipe key '${k}'${suggest(k, [...RECIPE_KEYS])}`);
  for (const [n, raw] of Object.entries(recipe.params ?? {})) {
    const p = typeof raw === 'object' && !Array.isArray(raw) ? raw : { value: raw };
    if (!IDENT.test(n) || RESERVED_OUTPUTS.has(n) || RESERVED.has(n) || Object.hasOwn(BUILTINS, n) || CORE_NAMES.has(n) || /^(vec[234]|float|int|uint|bool|void)$/.test(n)) throw new PtError(`${recipe.name}: parameter name '${n}' is taken by a function, output or keyword in a generated language; pick another`);
    const color = typeof p.value === 'string';
    if (!color && typeof p.value !== 'number') throw new PtError(`${recipe.name}: parameter '${n}' needs a numeric or "#rrggbb" value`);
    if (depth || pr.opts.constParams) { sc.local.set(n, ctx.with?.[n] ?? (() => { const { e } = sc.compile(p.value, `param '${n}'`); const f = e.t === 'int' ? num(e.v) : e; return { t: f.t, sub: f }; })()); continue; }
    const v = color ? sc.compile(p.value, `param '${n}'`).e.args.map(a => a.v) : p.value;
    if (color && (!Array.isArray(v) || v.length !== 3)) throw new PtError(`${recipe.name}: colour parameter '${n}' must be "#rrggbb"`);
    if (!color && (p.value < p.min || p.value > p.max)) pr.warn(`${recipe.name}: param ${n} = ${p.value} is outside ${p.min}..${p.max}`);
    pr.params.push({ name: n, t: color ? 'vec3' : 'float', value: v, hex: color ? p.value : undefined, min: p.min, max: p.max, doc: p.doc ?? '' });
    sc.local.set(n, { t: color ? 'vec3' : 'float', as: n, param: true });
  }
  for (const n of Object.keys(sc.nodes)) if (sc.local.has(n)) throw new PtError(`${recipe.name}: '${n}' names both a node and a parameter (or the position)`);

  const cur = {};
  for (const [c, d] of Object.entries(DEFAULTS)) cur[c] = sc.compile(d, c).e;
  const apply = (layer, i) => {
    const name = layer.name ?? (i < 0 ? 'base' : `layer${i + 1}`), at = `${i < 0 ? 'base' : `layer '${name}'`}`;
    for (const k of Object.keys(layer)) if (!LAYER_KEYS.has(k)) throw new PtError(`${recipe.name}: ${at}: unknown key '${k}'${suggest(k, [...LAYER_KEYS])}`);
    const id = `${ctx.prefix}${name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;
    let sub = {};
    if (layer.use) {
      const r = loadRecipe(layer.use, pr.opts), w = {};
      if ((r.domain === 'solid') !== pr.solid) throw new PtError(`${recipe.name}: ${at}: cannot use '${r.name}' (${r.domain ?? 'tile'}) in a ${pr.domain} recipe`);
      for (const [k, v] of Object.entries(layer.with ?? {})) {
        if (!(k in (r.params ?? {}))) throw new PtError(`${recipe.name}: ${at}: '${r.name}' has no parameter '${k}'${suggest(k, Object.keys(r.params ?? {}))}`);
        const { e, ck } = sc.compile(v, `${at} with.${k}`);
        const f = ck.coerce(e, typeof (r.params[k].value ?? r.params[k]) === 'string' ? 'vec3' : 'float', k);
        w[k] = { t: f.t, sub: f.k === 'num' ? f : pr.bind(`w_${id}_${k}`, f, ck) };
      }
      const cs = layer.uv && sc.compile(layer.uv, `${at} uv`);
      const coord = cs ? pr.bind(`uv_${id}`, cs.ck.coerce(cs.e, pr.coord.t, 'uv'), cs.ck) : ctx.coord;
      sub = surface(pr, r, { prefix: `${id}_`, seed: `${ctx.seed}/${layer.seed ?? ''}`, coord, with: w }, depth + 1);
    }
    sc.local.set('below', { ch: { ...cur } });
    const val = c => (layer[c] !== undefined ? (() => { const { e, ck } = sc.compile(layer[c], `${at} ${c}`); return pr.bind(`${c[0] === 'a' && c !== 'ao' ? 'col' : c}_${id}`, ck.coerce(e, CHANNELS[c], c), ck); })() : sub[c]);
    let m = null, h;
    if (i >= 0) {
      const { e, ck } = sc.compile(layer.mask ?? 1, `${at} mask`), op = sc.compile(layer.opacity ?? 1, `${at} opacity`);
      for (const f of op.ck.calls) ck.calls.add(f);
      const V = { m: ck.coerce(e, 'float', 'mask'), o: ck.coerce(op.e, 'float', 'opacity') };
      h = val('height');
      const put = (k, s) => { sc.local.set(k, { t: s.t, sub: s }); };
      put('m_in', V.m); put('o_in', V.o);
      let src = 'clamp(m_in, 0.0, 1.0) * o_in';
      if (layer.heightBlend !== undefined) {
        if (!h) throw new PtError(`${recipe.name}: ${at}: heightBlend needs the layer to have a height`);
        put('m_in', pr.bind(`m0_${id}`, V.m, ck)); put('h_in', h); put('b_in', cur.height); put('k_in', ck.coerce(sc.compile(layer.heightBlend, `${at} heightBlend`).e, 'float', 'heightBlend'));
        src = 'smoothstep(-k_in, k_in, m_in * 2.0 - 1.0 + h_in - b_in) * smoothstep(0.0, 0.05, m_in) * o_in';
      }
      m = pr.bind(`m_${id}`, ck.x(parseExpr(src), sc), ck);
      for (const k of ['m_in', 'o_in', 'h_in', 'b_in', 'k_in']) sc.local.delete(k);
      sc.local.set('mask', { t: 'float', sub: m });
    } else h = val('height');

    for (const c of Object.keys(CHANNELS)) {
      const v = c === 'height' ? h : val(c);
      if (!v) continue;
      if (!m) { cur[c] = v; continue; }
      const ck = new Checker(LIB, `${recipe.name}: ${at}`);
      const modes = c === 'height' ? { mix: 'mix(b, l, m)', add: 'b + l * m', max: 'mix(b, max(b, l), m)', min: 'mix(b, min(b, l), m)' }
        : c === 'albedo' ? { mix: 'mix(b, l, m)', multiply: 'b * mix(vec3(1.0), l, m)', overlay: 'mix(b, overlay(b, l), m)', screen: 'mix(b, screen(b, l), m)', add: 'b + l * m' }
        : c === 'emission' ? { mix: 'mix(b, l, m)', add: 'b + l * m' } : { mix: 'mix(b, l, m)' };
      const want = c === 'height' ? layer.mode ?? 'mix' : c === 'albedo' ? layer.blend ?? 'mix' : 'mix';
      if (!modes[want]) throw new PtError(`${recipe.name}: ${at}: ${c === 'height' ? 'mode' : 'blend'} must be one of ${Object.keys(modes).join(', ')}, not '${want}'`);
      const env = new Map([['b', { t: CHANNELS[c], sub: cur[c] }], ['l', { t: CHANNELS[c], sub: v }], ['m', { t: 'float', sub: m }]]);
      cur[c] = pr.bind(`${c === 'albedo' ? 'col' : c}_${id}_out`, ck.x(parseExpr(modes[want]), env), ck);
    }
    sc.local.delete('below'); sc.local.delete('mask');
  };
  apply(recipe.base ?? {}, -1);
  (recipe.layers ?? []).forEach(apply);
  for (const n of Object.keys(sc.nodes)) if (!sc.done.has(n)) { sc.node(n); pr.warn(`${recipe.name}: node '${n}' is never used`); }
  return cur;
}

export function compileRecipe(recipe, opts = {}) {
  const r = typeof recipe === 'string' ? loadRecipe(recipe, opts) : loadRecipe(recipe, opts);
  if (!IDENT.test(r.name ?? '')) throw new PtError(`recipe name '${r.name}' must be letters, digits and single underscores`);
  useHash(opts.hash ?? 'int');
  const pr = new Program(r, opts);
  pr.hash = MODE;
  const out = surface(pr, r, { prefix: '', seed: String(opts.seed ?? r.seed ?? 1) });
  const ck = new Checker(LIB, r.name), env = new Map(Object.entries(out).map(([c, e]) => [c, { t: e.t, sub: e }]));
  pr.out = {};
  for (const [c, t] of Object.entries(CHANNELS)) {
    const src = c === 'albedo' || c === 'emission' ? (c === 'albedo' ? `clamp(${c}, vec3(0.0), vec3(1.0))` : `max(${c}, vec3(0.0))`) : c === 'roughness' ? `clamp(${c}, 0.03, 1.0)` : c === 'height' ? c : `clamp(${c}, 0.0, 1.0)`;
    pr.out[c] = pr.bind(`out_${c}`, ck.x(parseExpr(src), env), ck);
  }
  pr.animated = pr.params.some(p => p.name === 'time');
  return pr;
}

/* ---------- queries used by the code generators ---------- */
// Bindings needed for a set of names, in evaluation order.
export function slice(pr, names) {
  const need = new Set(names);
  for (let i = pr.binds.length - 1; i >= 0; i--) if (need.has(pr.binds[i].n)) for (const r of pr.binds[i].refs) need.add(r);
  return pr.binds.filter(b => need.has(b.n));
}
// Every kernel reachable from `roots`, callees first. This is the tree-shaking step.
export function closure(roots, pr) {
  if (pr) useHash(pr.hash);
  const out = [], seen = new Set();
  const visit = n => { if (seen.has(n)) return; seen.add(n); const f = LIB.get(n); for (const c of f.calls) visit(c); out.push(f); };
  for (const r of roots) visit(r);
  return out;
}
export const bindStmts = bs => bs.map(b => ({ k: 'decl', t: b.t, n: b.n, e: b.e }));
export const callsOf = bs => bs.flatMap(b => [...b.calls]);
export const simsUsed = (pr, bs) => { // simulations referenced, including those feeding other simulations
  const used = new Set(), scan = names => { for (const s of pr.sims) if (!used.has(s) && names.includes(`${s.grid}_at`)) { used.add(s); scan(callsOf(slice(pr, [...s.init.refs, ...s.step.refs]))); } };
  scan(callsOf(bs));
  return pr.sims.filter(s => used.has(s));
};
