// Generates the tab bar icons that the project has no artwork for: a
// magnifying glass for Search and a stack for Library. They are drawn rather
// than drawn-by-hand so all three densities come out identical, and they are
// white-on-transparent because the tab bar renders them as templates and
// tints them itself.
//
// Regenerate with: node scripts/build-tab-icons.mjs
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BASE = 24;
const SCALES = [1, 2, 3];
// Coverage is sampled on a finer grid than the pixel and averaged, which is
// what keeps the curves from stair-stepping at 24 points.
const SAMPLES = 4;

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

/** Distance from a point to a line segment, for stroked shapes. */
function distanceToSegment(x, y, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared
    ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lengthSquared))
    : 0;
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

// Each shape answers "is this point inside", in a 24x24 space.
const SHAPES = {
  search: (x, y) => {
    const ring = Math.abs(Math.hypot(x - 10.5, y - 10.5) - 6) <= 1.1;
    const handle = distanceToSegment(x, y, 15, 15, 20.5, 20.5) <= 1.1;
    return ring || handle;
  },
  library: (x, y) => {
    // Three shelves, the top one short, so it reads as a list rather than a
    // hamburger menu.
    const bars = [
      [3, 5, 15, 2],
      [3, 11, 18, 2],
      [3, 17, 18, 2],
    ];
    return bars.some(([bx, by, bw, bh]) => x >= bx && x <= bx + bw && y >= by && y <= by + bh);
  },
};

function render(inside, size) {
  const scale = size / BASE;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    const rowStart = py * (size * 4 + 1);
    raw[rowStart] = 0; // no per-scanline filter
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x = (px + (sx + 0.5) / SAMPLES) / scale;
          const y = (py + (sy + 0.5) / SAMPLES) / scale;
          if (inside(x, y)) hits++;
        }
      }
      const offset = rowStart + 1 + px * 4;
      raw[offset] = 255;
      raw[offset + 1] = 255;
      raw[offset + 2] = 255;
      raw[offset + 3] = Math.round((255 * hits) / (SAMPLES * SAMPLES));
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const [name, inside] of Object.entries(SHAPES)) {
  for (const scale of SCALES) {
    const suffix = scale === 1 ? '' : `@${scale}x`;
    const path = `assets/images/tabIcons/${name}${suffix}.png`;
    const png = render(inside, BASE * scale);
    writeFileSync(path, png);
    console.log(`wrote ${path} (${BASE * scale}px, ${png.length}B)`);
  }
}
