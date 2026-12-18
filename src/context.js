// Previews that answer the questions a plain render cannot: does it repeat, can text be read on it, what colour is it
// on screen, what does one parameter do, how do seeds differ.
import { evaluate, toSrgb } from './bake.js';
import { compileRecipe } from './compile.js';
import { PtError, parseColor } from './lang.js';
import { png } from './png.js';
import { override } from './recipes.js';
import { renderFlat, renderPreview } from './render.js';

/* ---------- a 5 x 7 lettering, so labels need no font files ---------- */
const GLYPHS = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110', C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000', G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110', J: '00111 00010 00010 00010 00010 10010 01100', K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 10101 10011 10001 10001 10001', O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001', S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100', W: '10001 10001 10001 10101 10101 11011 10001', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110', 2: '01110 10001 00001 00010 00100 01000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110', 6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100',
  '.': '00000 00000 00000 00000 00000 01100 01100', ',': '00000 00000 00000 00000 01100 00100 01000', ':': '00000 01100 01100 00000 01100 01100 00000', '-': '00000 00000 00000 11111 00000 00000 00000',
  _: '00000 00000 00000 00000 00000 00000 11111', '=': '00000 00000 11111 00000 11111 00000 00000', '#': '01010 01010 11111 01010 11111 01010 01010', '%': '11001 11010 00010 00100 01000 01011 10011',
  '/': '00001 00001 00010 00100 01000 10000 10000', '(': '00010 00100 01000 01000 01000 00100 00010', ')': '01000 00100 00010 00010 00010 00100 01000', '+': '00000 00100 00100 11111 00100 00100 00000', ' ': '00000 00000 00000 00000 00000 00000 00000',
};
for (const k of Object.keys(GLYPHS)) GLYPHS[k] = GLYPHS[k].split(' ');
export const textWidth = (text, scale) => text.length * 6 * scale - scale;
/** Draws text into an RGB image; (x, y) is its top-left corner. back: optional [r, g, b] plate behind it. */
export function drawText(im, text, x, y, scale, rgb, back) {
  const fill = (x0, y0, x1, y1, c) => { for (let b = Math.max(0, y0); b < Math.min(im.h, y1); b++) for (let a = Math.max(0, x0); a < Math.min(im.w, x1); a++) im.data.set(c, (b * im.w + a) * 3); };
  if (back) fill(x - 2 * scale, y - 2 * scale, x + textWidth(text, scale) + 2 * scale, y + 9 * scale, back);
  [...String(text).toUpperCase()].forEach((ch, i) => (GLYPHS[ch] ?? GLYPHS['-']).forEach((row, r) => { for (let c = 0; c < 5; c++) if (row[c] === '1') fill(x + (i * 6 + c) * scale, y + r * scale, x + (i * 6 + c + 1) * scale, y + (r + 1) * scale, rgb); }));
}

/* ---------- colour as it is shown ---------- */
const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const contrast = (a, b) => { const [hi, lo] = a > b ? [a, b] : [b, a]; return (hi + 0.05) / (lo + 0.05); };
/** What a picture looks like in numbers: mean colour, and the dark and light ends (5th and 95th percentile of luminance). */
export function shown(im) {
  const n = im.w * im.h, sum = [0, 0, 0], ls = new Float32Array(n), order = new Uint32Array(n);
  for (let i = 0; i < n; i++) { const c = im.data.subarray(i * 3, i * 3 + 3); sum[0] += c[0]; sum[1] += c[1]; sum[2] += c[2]; ls[i] = luminance(c); order[i] = i; }
  order.sort((a, b) => ls[a] - ls[b]);
  const pick = q => [...im.data.subarray(order[Math.floor(q * (n - 1))] * 3, order[Math.floor(q * (n - 1))] * 3 + 3)], dark = pick(0.05), light = pick(0.95), mean = sum.map(v => v / n);
  return { mean: hex(mean), dark: hex(dark), light: hex(light), luminance: { mean: +luminance(mean).toFixed(4), dark: +luminance(dark).toFixed(4), light: +luminance(light).toFixed(4) } };
}
/** WCAG contrast of a text colour over a picture's statistics: against its mean, and against its least favourable end. */
export function textContrast(stats, colour) {
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(colour)) throw new PtError(`'${colour}' is not a colour; write it like "#ffffff"`);
  const c = parseColor(colour);
  const t = luminance(c.map(v => toSrgb(v) * 255)), L = stats.luminance;
  return { text: colour, mean: +contrast(t, L.mean).toFixed(1), worst: +Math.min(contrast(t, L.dark), contrast(t, L.light)).toFixed(1) };
}
export const describeShown = (s, c) => `shown: mean ${s.mean}, dark end ${s.dark}, light end ${s.light}` + (c ? `; ${c.text} text contrast ${c.mean}:1 on the mean, ${c.worst}:1 at worst (4.5:1 is the usual minimum for body text)` : '');

/* ---------- pictures ---------- */
const LINES = [['Settings', 1.4], ['Account', 1], ['Notifications', 1], ['Appearance', 1], ['Storage 1.2 GB used', 1], ['About', 1]];
function overlay(im, colour, scale) {
  const rgb = parseColor(colour).map(v => Math.round(toSrgb(v) * 255)); let y = 6 * scale;
  for (const [t, k] of LINES) { const s = Math.max(1, Math.round(scale * k)); if (y + 8 * s > im.h) break; drawText(im, t, 5 * scale, y, s, rgb); y += 15 * s; }
}
function grid(cells, cols, gap = 6) { // equal-size RGB pictures on a dark sheet
  const { w, h } = cells[0], rows = Math.ceil(cells.length / cols), W = cols * (w + gap) - gap, H = rows * (h + gap) - gap, d = new Uint8Array(W * H * 3).fill(24);
  cells.forEach((im, k) => { const ox = (k % cols) * (w + gap), oy = Math.floor(k / cols) * (h + gap); for (let y = 0; y < h; y++) d.set(im.data.subarray(y * w * 3, (y + 1) * w * 3), ((oy + y) * W + ox) * 3); });
  return { w: W, h: H, data: d };
}
const gray = (m, a, c = 1, k = 0, f = v => v) => { const d = new Uint8Array(m.w * m.h * 3); for (let i = 0; i < m.w * m.h; i++) d.fill(Math.round(Math.min(1, Math.max(0, f(a[i * c + k]))) * 255), i * 3, i * 3 + 3); return { w: m.w, h: m.h, data: d }; };
function channels(m) { // the maps themselves, labelled: what a material is made of
  const n = m.w * m.h, alb = new Uint8Array(n * 3), nrm = new Uint8Array(n * 3);
  for (let i = 0; i < n * 3; i++) { alb[i] = Math.round(toSrgb(Math.min(1, Math.max(0, m.albedo[i]))) * 255); nrm[i] = Math.round((i % 3 === 1 ? 0.5 - m.normal[i] * 0.5 : m.normal[i] * 0.5 + 0.5) * 255); }
  const cells = [['albedo', { w: m.w, h: m.h, data: alb }], ['height', gray(m, m.height)], ['normal', { w: m.w, h: m.h, data: nrm }], ['roughness', gray(m, m.roughness)], ['metallic', gray(m, m.metallic)], ['occlusion', gray(m, m.occlusion)]];
  for (const [name, im] of cells) drawText(im, name, 8, 8, Math.max(1, Math.round(m.w / 256)), [255, 255, 255], [0, 0, 0]);
  return grid(cells.map(c => c[1]), 3);
}
const numbers = (spec, what) => { // "1..12" or "1,5,9"
  const r = /^(-?\d+)\.\.(-?\d+)$/.exec(spec), list = r ? Array.from({ length: Math.abs(r[2] - r[1]) + 1 }, (_, i) => +r[1] + i * Math.sign(r[2] - r[1] || 1)) : String(spec).split(',').map(Number);
  if (!list.length || list.some(v => !Number.isFinite(v)) || list.length > 36) throw new PtError(`${what} takes a range like 1..12 or a list like 1,5,9 (at most 36), not '${spec}'`);
  return list;
};

/**
 * One picture for one question. opts: size, hash, flat, repeat, screen "WxH" with tile (dp), text (colour), channels,
 * seeds "1..12", sweep "param" or "param=a..b" with steps. Returns { png, w, h, notes: [lines to print], shown?, contrast? }.
 */
export async function contextPreview(recipe, opts = {}) {
  const pr = compileRecipe(recipe, { hash: opts.hash }), size = Number(opts.size ?? 512), notes = [], hash = opts.hash;
  const wantsFlat = opts.flat || opts.repeat || opts.screen || opts.text;
  if (pr.solid && wantsFlat) throw new PtError(`${pr.name} is a globe: --flat, --repeat, --screen and --text are for tiling surfaces`);
  if (opts.seeds || opts.sweep) { // a labelled contact sheet of variants
    let variants;
    if (opts.seeds) variants = numbers(opts.seeds, '--seeds').map(s => [`seed ${s}`, { ...pr.recipe, seed: s }]);
    else {
      const [name, range] = String(opts.sweep).split('='), p = pr.params.find(q => q.name === name && q.t === 'float');
      if (!p) throw new PtError(`${pr.name} has no number parameter '${name}'; it has ${pr.params.filter(q => q.t === 'float').map(q => q.name).join(', ') || 'none'}`);
      const r = /^(-?[\d.]+)\.\.(-?[\d.]+)$/.exec(range ?? `${p.min}..${p.max}`); if (!r) throw new PtError(`--sweep takes name or name=from..to, not '${opts.sweep}'`);
      const k = Math.max(2, Math.min(12, Number(opts.steps ?? 5)));
      variants = Array.from({ length: k }, (_, i) => +(+r[1] + (r[2] - r[1]) * i / (k - 1)).toFixed(3)).map(v => [`${name}=${v}`, override(pr.recipe, { [name]: v })]);
      notes.push(`${name}: ${p.doc || 'no description'} (default ${p.value})`);
    }
    const cell = Math.min(size, 384), cells = [];
    for (const [label, r] of variants) {
      const m = await evaluate(r, { size: cell * (pr.solid ? 2 : 1), hash });
      const out = pr.solid || opts.sphere ? renderPreview(m, { size: cell, views: ['sphere'] }) : renderFlat(m, { w: cell, tile: cell / Number(opts.repeat ?? 1) });
      drawText(out, label, 8, 8, Math.max(1, Math.round(cell / 192)), [255, 255, 255], [0, 0, 0]); cells.push(out);
    }
    const g = grid(cells, Math.min(cells.length, cells.length > 6 ? Math.ceil(Math.sqrt(cells.length)) : cells.length));
    return { ...g, png: png(g.w, g.h, 3, g.data, true), notes };
  }
  if (opts.channels) { const m = await evaluate(pr, { size: Math.min(size, 512), hash }), g = channels(m); return { ...g, png: png(g.w, g.h, 3, g.data, true), notes: ['albedo is shown as sRGB; height, roughness, metallic and occlusion as grey (white = 1); normal as a tangent-space map, green up'] }; }
  if (!wantsFlat) { const m = await evaluate(pr, { size, hash }), im = renderPreview(m, { size }), out = { w: im.w, h: im.h, png: im.png(), notes }; if (!pr.solid) { out.shown = shown(renderFlat(m, { w: Math.min(size, 256) })); notes.push(describeShown(out.shown)); } return out; }
  let w = size, h = size, tile = size / Number(opts.repeat ?? 1), scale = Math.max(2, Math.round(size / 170));
  if (opts.screen) {
    const r = /^(\d+)x(\d+)$/.exec(opts.screen), dp = Number(opts.tile ?? 240); if (!r || !(dp >= 8)) throw new PtError('--screen takes a size in dp such as 360x640, with --tile giving the dp across one repeat');
    w = r[1] * 2; h = r[2] * 2; tile = dp * 2; scale = 3; // 2 px per dp; a 16 sp label is about this lettering at scale 3
    notes.push(`a ${r[1]} x ${r[2]} dp screen at 2 px per dp, one repeat every ${dp} dp`);
  } else if (opts.repeat) notes.push(`${opts.repeat} x ${opts.repeat} repeats: look for anything that catches the eye more than once`);
  if (!(tile >= 4) || w * h > 4096 * 4096) throw new PtError('that picture would be too large or its repeats too small');
  const m = await evaluate(pr, { size: Math.max(16, Math.min(1024, Math.round(tile))), hash }), im = renderFlat(m, { w, h, tile }), stats = shown(im), out = { w, h, notes, shown: stats };
  if (opts.text) { out.contrast = textContrast(stats, opts.text); overlay(im, opts.text, scale); }
  notes.push(describeShown(stats, out.contrast));
  out.png = im.png(); return out;
}
