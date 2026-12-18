// Choosing a surface from a description of the need: `ptexture find "mossy castle wall"`.
import { compileRecipe } from './compile.js';
import { loadRecipe, presetNames } from './recipes.js';

// What people ask for -> words the presets are described with.
const ALSO = {
  floor: ['ground'], ground: ['floor', 'terrain'], terrain: ['ground', 'landscape'], wall: ['building'], house: ['building', 'wall', 'roof'], castle: ['medieval', 'stone'], dungeon: ['medieval', 'stone', 'wall'],
  road: ['street', 'asphalt', 'urban'], street: ['road', 'cobblestone'], path: ['gravel', 'ground'], city: ['urban', 'building'], kitchen: ['interior', 'ceramic', 'floor'], bathroom: ['ceramic'], room: ['interior'], indoor: ['interior'],
  luna: ['moon', 'lunar'], lunar: ['moon'], moon: ['lunar'], space: ['planet', 'scifi'], spaceship: ['scifi', 'metal', 'hull'], planet: ['space'], globe: ['planet', 'solid'], world: ['planet'], earth: ['earthlike', 'planet', 'soil'], alien: ['planet', 'scifi'],
  rock: ['stone', 'cliff'], stone: ['rock'], rocky: ['rock', 'stone'], cave: ['rock', 'cliff'], mountain: ['terrain', 'cliff', 'rock'], dirt: ['soil', 'mud', 'ground'], soil: ['mud', 'forest'], sand: ['desert'], beach: ['sand', 'water'], dune: ['sand', 'desert'],
  cloth: ['fabric', 'clothing'], fabric: ['cloth', 'clothing'], textile: ['fabric'], clothes: ['clothing', 'fabric'], sofa: ['furniture', 'leather', 'fabric'], rug: ['carpet'], jeans: ['denim'], sweater: ['knit', 'wool'],
  steel: ['metal'], iron: ['metal', 'rusty'], metal: ['steel', 'industrial'], rust: ['rusty'], factory: ['industrial'], car: ['vehicle', 'painted'], tank: ['vehicle', 'military', 'painted'], robot: ['scifi', 'metal'], armor: ['metal', 'scales'],
  timber: ['wood'], wooden: ['wood'], tree: ['bark', 'wood'], deck: ['wood', 'planks'], lawn: ['grass'], field: ['grass'], garden: ['grass', 'moss', 'nature'], jungle: ['forest', 'moss'], swamp: ['mud', 'moss', 'water'],
  sea: ['water', 'ocean'], ocean: ['water'], lake: ['water'], river: ['water'], pool: ['water', 'ceramic'], wet: ['water'], winter: ['snow', 'ice'], frozen: ['ice', 'winter'], arctic: ['snow', 'ice'], cold: ['winter'],
  fire: ['lava', 'volcanic'], volcano: ['lava', 'volcanic'], magma: ['lava'], hot: ['lava', 'desert'], glow: ['glowing'], neon: ['glowing', 'scifi'],
  animal: ['creature', 'skin'], monster: ['creature', 'scales'], dragon: ['scales', 'creature'], reptile: ['scales'], snake: ['scales'], zebra: ['hide', 'turing'], leopard: ['hide', 'turing'], fur: ['hide', 'skin'], organic: ['nature', 'creature', 'turing'],
  tile: ['tiles', 'ceramic'], tiles: ['ceramic', 'floor'], brick: ['wall'], old: ['weathered', 'worn'], ancient: ['medieval', 'worn'], ruin: ['medieval', 'stone', 'moss'], mossy: ['moss'], dirty: ['grime', 'stains'], shiny: ['polished'], luxury: ['marble', 'polished'],
  animated: ['animate', 'time'], moving: ['animate', 'time'], background: ['interior'], fantasy: ['medieval', 'magic'], magic: ['fantasy', 'gem'], gem: ['magic'], underwater: ['coral', 'water'],
};
const GENERIC = new Set(['surface', 'texture', 'material', 'the', 'for', 'with', 'and', 'of', 'an', 'in', 'on', 'to', 'like', 'realistic', 'game', 'app']);
const words = s => String(s ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1);
const stem = w => (w.length > 4 ? w.replace(/(ies)$/, 'y').replace(/(es|s|ed|ing|y)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w);

let cache;
/** Everything an agent needs to choose: one entry per preset, with how it can be delivered. */
export function catalogue() {
  return cache ??= presetNames().map(name => {
    const r = loadRecipe(name), pr = compileRecipe(r, { hash: 'float' }), simulated = pr.sims.length > 0;
    return {
      name, description: r.description, tags: r.tags ?? [], shape: pr.solid ? 'globe' : 'flat tile', simulated, animated: pr.params.some(p => p.name === 'time'),
      params: pr.params.map(p => (p.t === 'float' ? { name: p.name, type: 'number', default: p.value, min: p.min, max: p.max, doc: p.doc } : { name: p.name, type: 'colour', default: r.params[p.name]?.value ?? r.params[p.name], doc: p.doc })),
      // images always work; a simulated surface cannot be a single-pass shader, so it is images (or code plus its grid) only
      forms: simulated ? ['images', 'code with baked grid', 'rc image'] : ['images', 'code', 'rc shader', 'rc image'],
    };
  });
}

/** Rank presets against a free-text need. Returns [{name, score, why, ...catalogue entry}], best first. */
export function findPresets(query, { limit = 6 } = {}) {
  const asked = [...new Set(words(query))].filter(w => !GENERIC.has(w)), out = [];
  for (const e of catalogue()) {
    const fields = [[5, words(e.name)], [4, e.tags.flatMap(words)], [2, words(e.description)], [1, e.params.filter(p => p.type === 'number').flatMap(p => [...words(p.name), ...words(p.doc)])]].map(([w, ws]) => [w, new Set(ws.map(stem))]);
    let score = 0; const why = [];
    for (const q of asked) {
      const hit = c => Math.max(0, ...fields.filter(([, set]) => set.has(stem(c))).map(([w]) => w));
      const direct = hit(q), via = (ALSO[q] ?? []).filter(hit), got = direct + 0.5 * via.reduce((s, a) => s + hit(a), 0);
      if (got) { score += got; why.push(direct ? q : `${q} (as ${via.join(', ')})`); }
    }
    if (score) out.push({ score, why, ...e });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}
