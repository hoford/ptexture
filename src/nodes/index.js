// The technique catalogue. A node definition is data plus kernel source:
//   params   name -> {t: float|int|vec, d: default, min, max, doc} bound to kernel parameters by name
//   opts     name -> allowed values (first is default); chosen at compile time
//   ch       channel -> component letter, or expression with $ standing for the node value (first is default)
//   fn, src  kernel name and source for chosen options and dimension; sim instead describes a grid simulation
// Reserved kernel parameter names: p (position), seed, fw (filter width), tile (1 = periodic).
import noise from './noise.js';
import pattern from './pattern.js';
import nature from './nature.js';
import sim from './sim.js';
export { CORE, FLOAT_HASH, HELPERS } from './core.js';

const utility = {
  ramp: {
    doc: 'Colour (or value) gradient. t = expression; stops = [[position, "#colour" or expression], ...]. smooth: true eases between stops.', ref: 'standard',
    special: 'ramp', params: { t: { input: true, doc: 'expression 0..1' }, stops: { doc: 'list of [position, colour]', raw: true }, smooth: { doc: 'true for eased blends', raw: true } },
  },
};
export const NODES = {};
for (const [cat, set] of Object.entries({ noise, pattern, nature, simulation: sim, utility }))
  for (const [name, d] of Object.entries(set)) NODES[name] = { name, cat, dims: [2, 3], out: 'float', opts: {}, params: {}, ch: {}, uses: [], ...d };
