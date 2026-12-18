// Remote Compose, image form: the surface baked to a small lit picture inside the document. It needs no shader,
// so it plays everywhere (software renderers, widgets, microcontrollers) and costs nothing per frame.
import { evaluate } from './bake.js';
import { RC_COMMON, rcParts } from './codegen.js';
import { png } from './png.js';
import { renderPreview } from './render.js';

export async function rcImage(recipe, { size = 256, ...opts } = {}) {
  const m = await evaluate(recipe, { ...opts, size: size * 2, hash: 'float' }), pr = m.program, id = `${pr.name}_tile`;
  let data, common, commands;
  if (pr.solid) { // a lit disc with a transparent surround
    const im = renderPreview(m, { size, views: ['sphere'] }), px = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const X = ((x + 0.5) / size * 2 - 1) * 1.08, Y = ((y + 0.5) / size * 2 - 1) * 1.08, e = Math.max(0, Math.min(1, (1 - Math.hypot(X, Y)) * size * 0.46)), i = y * size + x;
      for (let c = 0; c < 3; c++) px[i * 4 + c] = e > 0 ? Math.min(255, im.data[i * 3 + c] / e) : 0;
      px[i * 4 + 3] = Math.round(e * 255);
    }
    data = png(size, size, 4, px, true); common = {};
    commands = [{ type: 'drawScaledBitmap', image: `@${id}`, srcLeft: 0, srcTop: 0, srcRight: size, srcBottom: size, dstLeft: 0, dstTop: 0, dstRight: 'componentWidth()', dstBottom: 'componentHeight()', scaleType: 4, contentDescription: pr.recipe.description ?? pr.name }];
  } else {
    data = renderPreview(m, { size, views: ['plane'] }).png();
    common = { tile: RC_COMMON.flat.tile, scrollX: RC_COMMON.flat.scrollX, scrollY: RC_COMMON.flat.scrollY };
    const at = (axis, i) => `${i} * @tile - (@scroll${axis} % @tile + @tile) % @tile`;
    commands = [{ clipRect: { left: 0, top: 0, right: 'componentWidth()', bottom: 'componentHeight()' } }, { loop: { index: 'ty', from: 0, until: 'ceil(componentHeight() / @tile) + 1', commands: [{ loop: { index: 'tx', from: 0, until: 'ceil(componentWidth() / @tile) + 1', commands: [
      { type: 'drawScaledBitmap', image: `@${id}`, srcLeft: 0, srcTop: 0, srcRight: size, srcBottom: size, dstLeft: at('X', 'tx'), dstTop: at('Y', 'ty'), dstRight: `${at('X', 'tx')} + @tile`, dstBottom: `${at('Y', 'ty')} + @tile`, scaleType: 6 },
    ] } }] } }];
  }
  const body = { canvas: { modifiers: ['fillMaxSize'], commands } };
  const doc = rcParts(pr, common, body, { form: 'image', resources: { bitmaps: { [id]: { base64: data.toString('base64') } } }, pitfalls: [
    `Needs the bitmap '${id}' in the document's resources.bitmaps: copy it together with the component.`,
    'A picture: its parameters and lighting were fixed when it was generated. Use the shader form to change them at run time.',
  ] });
  return { files: { [`${pr.name}.rc.json`]: JSON.stringify(doc, null, 1) + '\n' }, warnings: pr.warnings, bytes: data.length };
}
