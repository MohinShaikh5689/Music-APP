// Generates src/components/backdrop-gradient.ts: a 1px-wide PNG whose alpha
// ramps from transparent to opaque down its height. Stretched across the
// screen and tinted, the GPU's bilinear filtering renders it as one smooth
// gradient - which stacked translucent Views cannot do, because every band
// edge is a visible seam.
//
// Regenerate with: node scripts/build-backdrop-gradient.mjs
import { Buffer } from 'node:buffer';
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const HEIGHT = 512;
// The player's backdrop only tints its lower half; the artist page's colour
// wash has to reach the page background exactly, or its end shows as a seam.
const RAMPS = [
  { name: 'BACKDROP_GRADIENT_URI', maxAlpha: 0.62 },
  { name: 'FULL_FADE_GRADIENT_URI', maxAlpha: 1 },
];

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(1, 0); // width
ihdr.writeUInt32BE(HEIGHT, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // colour type: RGBA
// 10-12 stay 0: deflate, adaptive filtering, no interlace

// White pixels so tintColor decides the colour; only the alpha carries shape.
function ramp(maxAlpha) {
  const raw = Buffer.alloc(HEIGHT * 5);
  for (let y = 0; y < HEIGHT; y++) {
    const t = y / (HEIGHT - 1);
    const offset = y * 5;
    raw[offset] = 0; // no per-scanline filter
    raw[offset + 1] = 255;
    raw[offset + 2] = 255;
    raw[offset + 3] = 255;
    raw[offset + 4] = Math.round(255 * maxAlpha * t * t); // eased, dark at the bottom
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const pngs = RAMPS.map((spec) => ({ ...spec, png: ramp(spec.maxAlpha) }));

writeFileSync(
  'src/components/backdrop-gradient.ts',
  `// GENERATED FILE - do not edit.\n` +
    `// Regenerate with: node scripts/build-backdrop-gradient.mjs\n` +
    `// 1x${HEIGHT} alpha ramps, drawn stretched and tinted so the GPU does the\n` +
    `// interpolation. Stacked Views can't: each band edge shows as a seam.\n` +
    pngs
      .map(
        ({ name, png }) =>
          `export const ${name} =\n  'data:image/png;base64,${png.toString('base64')}';\n`
      )
      .join('')
);
console.log(
  `wrote src/components/backdrop-gradient.ts (${pngs.map(({ png }) => `${png.length}B`).join(', ')})`
);
