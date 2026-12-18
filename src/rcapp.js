// "Texture lab": a Remote Compose document that shows a set of materials as live shaders with sliders for their
// parameters. It is written with Kobento library components (Slider), so convert it with the Kobento tools.
import { evaluate } from './bake.js';
import { compileRecipe } from './compile.js';
import { emit, rcName } from './codegen.js';
import { PtError } from './lang.js';
import { png } from './png.js';
import { rcImage } from './rc.js';
import { loadRecipe, presetNames } from './recipes.js';
import { renderPreview } from './render.js';

export const LAB_FEW = ['brick_wall', 'cobblestone', 'wood_planks', 'marble', 'rusty_metal', 'hex_tiles', 'forest_floor', 'desert_sand', 'lava', 'water', 'moon', 'earthlike'];
const title = n => n.split('_').map((w, i) => (i ? w : w[0].toUpperCase() + w.slice(1))).join(' ');
const fmt = v => ({ type: 'textFromFloat', value: v, whole: 4, decimal: 2, flags: 7 });
const merge = parts => parts.reduce((a, b) => ({ type: 'textMerge', id1: a, id2: b }));
const simulated = r => compileRecipe(r, { hash: 'float' }).sims.length > 0;

async function thumb(recipe, size) { // small lit picture for the picker
  const m = await evaluate(recipe, { size: size * 2, hash: 'float' });
  return png(size, size, 3, renderPreview(m, { size, views: [m.program.solid ? 'sphere' : 'plane'] }).data, true).toString('base64');
}

/** The lab: every material given (default: every preset), as in the WebGL gallery. Simulated ones are baked pictures. */
export async function rcApp(recipes, { thumbSize = 48, imageSize = 192 } = {}) {
  recipes = (recipes ?? presetNames()).map(r => (typeof r === 'string' ? loadRecipe(r) : r));
  if (recipes.length < 2) throw new PtError('the lab needs at least two materials');
  const live = recipes.filter(r => !simulated(r)), { files, programs: livePrograms, warnings } = live.length ? emit(live, 'rc') : { files: {}, programs: [], warnings: [] };
  const vars = {}, comps = {}, bitmaps = {}, picks = [], panels = [], previews = [];
  Object.assign(vars, {
    pick: Math.max(0, recipes.findIndex(r => r.name === 'brick_wall')), scroll: 0, pickScroll: 0, light: 0.63, view: 1, spinOn: 1, animOn: 0,
    wide: 'step(windowWidth(), 599)',
    pvW: 'ifElse(windowWidth(), windowWidth() * 0.56, @wide)', pvH: 'ifElse(windowHeight() * 0.4, windowHeight(), @wide)',
    padTop: 'ifElse(@pvH, 0, @wide)', padStart: 'ifElse(0, @pvW, @wide)',
    lightX: 'cos(@light * 6.2832) * 0.78', lightY: 'sin(@light * 6.2832) * 0.78',
    sphere: '1 - min(1, abs(@view - 1))',
  });
  // Dragging the preview turns it (the names come from touch expressions in the canvas under the previews).
  const DRAG = '@spinPx * 0.0006', TILT = '@tiltPx * 0.0007 + 0.02', SPIN = '@spinOn * (continuousSec() % 3600) * 0.04', NOW = '@animOn * (continuousSec() % 600)';
  const label = (t, size = 13, color = '@colors.muted') => ({ text: { value: t, fontSize: size, color } });
  const slider = (name, v, min, max, decimals = 2) => [label(name), { Slider: { label: name, value: `@${v}`, min, max, showValue: true, decimals } }];
  let flats = 0, animated = 0, shaders = 0;
  for (const [i, recipe] of recipes.entries()) {
    const sim = simulated(recipe), pr = sim ? compileRecipe(recipe, { hash: 'float' }) : livePrograms[live.indexOf(recipe)];
    const doc = JSON.parse(sim ? (await rcImage(recipe, { size: imageSize })).files[`${pr.name}.rc.json`] : files[`${pr.name}.rc.json`]);
    const C = rcName(pr), id = `m${i}`, floats = sim ? [] : pr.params.filter(p => p.t === 'float');
    comps[C] = doc.components[C]; Object.assign(bitmaps, doc.resources.bitmaps);
    bitmaps[`${pr.name}_thumb`] = { base64: await thumb(pr.recipe, thumbSize) };
    vars[`show${i}`] = `1 - min(1, abs(@pick - ${i}))`;
    const args = sim ? {} : { lightX: '@lightX', lightY: '@lightY', tilt: TILT }, rows = [], cmd = [`ptexture emit ${pr.name} --target rc${sim ? ' --image' : ''}`];
    for (const p of floats) {
      const v = `${id}_${p.name}`, anim = p.name === 'time';
      vars[v] = p.value; args[p.name] = anim ? `@${v} + ${NOW}` : `@${v}`; animated += anim;
      rows.push(...slider(anim ? 'Time' : p.doc ? `${title(p.name)}: ${p.doc}` : title(p.name), v, p.min, anim ? 20 : p.max));
      if (!anim) cmd.push(` --set ${p.name}=`, fmt(`@${v}`));
    }
    if (sim) rows.push(label('Grown by a simulation, so it is shown as a baked picture: flat only, and its parameters are set when it is generated.'));
    else if (pr.solid) args.turn = `${DRAG} + 0.1 + ${SPIN}`;
    else { flats++; Object.assign(args, { view: '@view', turn: `@sphere * (${DRAG} + ${SPIN}) + (1 - @sphere) * max(-0.12, min(0.12, ${DRAG} + 0.056))` }); /* a wall never turns edge-on */ }
    if (!pr.solid) { vars[`${id}_tile`] = 200; args.tile = `@${id}_tile`; rows.push(...slider('Tile size in dp (flat view)', `${id}_tile`, 60, 480, 0)); }
    shaders += !sim;
    picks.push({ MaterialPick: { index: i, label: title(pr.name), thumb: `@${pr.name}_thumb`, selected: `@show${i}`, px: thumbSize } });
    panels.push({ box: { modifiers: ['fillMaxWidth', { visibility: `@show${i}` }], children: [{ column: { modifiers: ['fillMaxWidth', { spacedBy: 4 }], children: [
      label(title(pr.name), 20, '@colors.onSurface'), label(pr.recipe.description ?? ''), { spacer: { modifiers: [{ height: 4 }] } }, ...rows,
      { spacer: { modifiers: [{ height: 4 }] } }, label('To use these settings'), { text: { value: cmd.length > 1 ? merge(cmd) : cmd[0], fontSize: 13, color: '@colors.onSurface' } },
    ] } }] } });
    previews.push({ box: { modifiers: ['fillMaxSize', { visibility: `@show${i}` }], children: [{ [C]: args }] } });
  }
  comps.MaterialPick = {
    summary: 'A material in the picker: its picture, its name and a mark when it is the one shown',
    params: {
      index: { type: 'float', required: true, static: true, doc: 'Position in the list; a tap sets @pick to it' }, label: { type: 'string', required: true, doc: 'Name under the picture' },
      thumb: { type: 'string', required: true, doc: 'The bitmap, as "@name"' }, selected: { type: 'float', required: true, doc: 'A declared 0/1 variable: 1 when this one is shown' }, px: { type: 'float', default: 48, static: true, doc: 'Picture size in pixels' },
    },
    body: { column: { modifiers: [{ width: 68 }, { spacedBy: 3 }, { onClick: { type: 'valueFloatChange', target: '@pick', value: '@index' } }, { semantics: { contentDescription: '@label', clickable: true } }], horizontalAlignment: 'center', children: [
      { box: { modifiers: [{ size: 56 }, { clip: { roundedRect: 10 } }], children: [{ canvas: { modifiers: ['fillMaxSize'], commands: [{ type: 'drawScaledBitmap', image: '@thumb', srcLeft: 0, srcTop: 0, srcRight: '@px', srcBottom: '@px', dstLeft: 0, dstTop: 0, dstRight: 'componentWidth()', dstBottom: 'componentHeight()', scaleType: 6 }] } }] } },
      { text: { value: '@label', fontSize: 11, color: '@colors.onSurface', maxLines: 1 } },
      { box: { modifiers: [{ width: 24 }, { height: 3 }], children: [{ box: { modifiers: ['fillMaxSize', { clip: { roundedRect: 2 } }, { background: '@colors.primary' }, { visibility: '@selected' }] } }] } },
    ] } },
    call: { MaterialPick: { index: 0, label: 'Brick wall', thumb: '@brick_wall_thumb', selected: '@show0' } },
  };
  const controls = { column: { modifiers: ['fillMaxSize', { verticalScroll: '@scroll' }, { padding: 16 }, { spacedBy: 10 }], children: [
    { row: { modifiers: ['fillMaxWidth', { spacedBy: 8 }], verticalAlignment: 'center', children: [label('Texture lab', 22, '@colors.onSurface'), label(`${recipes.length} procedural surfaces by ptexture`)] } },
    ...(flats ? [{ Tabs: { labels: ['Flat', 'Sphere', 'Wall'], style: 'segmented', selected: '@view' } }] : []),
    { row: { modifiers: ['fillMaxWidth', { spacedBy: 8 }], verticalAlignment: 'center', children: [...(shaders ? [{ Chip: { label: 'Turn', selected: '@spinOn' } }] : []), ...(animated ? [{ Chip: { label: 'Animate', selected: '@animOn' } }] : []), label('Drag the picture to turn it')] } },
    { row: { modifiers: ['fillMaxWidth', { horizontalScroll: '@pickScroll' }, { spacedBy: 2 }], children: picks } },
    ...panels,
    { column: { modifiers: ['fillMaxWidth', { spacedBy: 4 }], children: slider('Light direction', 'light', 0, 1) } },
  ] } };
  const touch = { canvas: { modifiers: ['fillMaxSize'], commands: [
    { touchExpression: { name: 'spinPx', defaultValue: 0, min: -100000, max: 100000, stopMode: 'gently', expression: 'touchX()' } },
    { touchExpression: { name: 'tiltPx', defaultValue: 0, min: -120, max: 120, stopMode: 'gently', expression: 'touchY()' } },
  ] } };
  const doc = {
    header: { apiLevel: 7, width: 400, height: 800, profiles: 513, contentDescription: 'Texture lab: choose a procedural material, see it drawn live flat, on a sphere or as a wall, and adjust its parameters' },
    resources: { variables: vars, bitmaps },
    components: comps,
    root: { box: { modifiers: ['fillMaxSize', { background: '@colors.background' }], children: [
      { column: { modifiers: ['fillMaxSize'], children: [{ spacer: { modifiers: [{ height: '@padTop' }] } }, { row: { modifiers: ['fillMaxWidth', { verticalWeight: 1 }], children: [{ spacer: { modifiers: [{ width: '@padStart' }] } }, { box: { modifiers: [{ weight: 1 }, 'fillMaxHeight'], children: [controls] } }] } }] } },
      // the preview comes last in the document so that it reads the sliders' live values
      { box: { modifiers: [{ width: '@pvW' }, { height: '@pvH' }, { background: '#FF15161A' }], children: [touch, ...previews] } },
    ] } },
  };
  return { files: { 'texture_lab.rc.json': JSON.stringify(doc) + '\n' }, warnings, materials: recipes.map(r => r.name), shaders, pictures: recipes.length - shaders };
}
