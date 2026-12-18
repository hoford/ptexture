// Minimal PNG encoder: 8-bit grey, RGB or RGBA, and 16-bit grey.
import * as zlib from 'node:zlib';
const chunk = (type, data) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
  b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
};
const TABLE = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = b => { if (zlib.crc32) return zlib.crc32(b); let c = 0xffffffff; for (const v of b) c = TABLE[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

// data: Uint8Array (channels 1, 3 or 4) or Uint16Array (channels 1); srgb tags colour images
export function png(w, h, channels, data, srgb = false) {
  const wide = data instanceof Uint16Array, row = w * channels * (wide ? 2 : 1), raw = Buffer.alloc((row + 1) * h), bpp = channels * (wide ? 2 : 1);
  const px = Buffer.alloc(row * h);
  if (wide) for (let i = 0; i < data.length; i++) px.writeUInt16BE(data[i], i * 2); else px.set(data);
  for (let y = 0; y < h; y++) { // Sub filter on row 0, Up elsewhere: cheap and good enough for textures
    const o = y * (row + 1); raw[o] = y ? 2 : 1;
    for (let x = 0; x < row; x++) raw[o + 1 + x] = px[y * row + x] - (y ? px[(y - 1) * row + x] : x >= bpp ? px[x - bpp] : 0);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = wide ? 16 : 8; head[9] = channels === 1 ? 0 : channels === 4 ? 6 : 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...(srgb ? [chunk('sRGB', Buffer.from([0]))] : []), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
