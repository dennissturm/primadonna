// Generates the app icons (PNG + SVG) into public/icons. Run: npm run icons
// Motif from the app: four tally lines + gold cross line on charcoal. No logo.
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const BG = [0x1c, 0x1c, 0x1c], LINE = [0xec, 0xec, 0xec], GOLD = [0xf5, 0xb2, 0x1b], DARK = [0x14, 0x14, 0x14];

function png(w, h, rgba) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// Distance from point to segment
function dseg(px, py, [ax, ay, bx, by]) {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** shapes: [{seg:[x1,y1,x2,y2] in 0..1 units, w: width in units, c: color}] drawn over bg, with 4x supersampling. */
function render(size, bg, shapes, rounded = 0) {
  const buf = Buffer.alloc(size * size * 4);
  const S = 4;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let acc = [0, 0, 0], alpha = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const u = (x + (sx + 0.5) / S) / size, v = (y + (sy + 0.5) / S) / size;
      if (rounded) { // rounded-square mask
        const cx = Math.max(rounded, Math.min(1 - rounded, u)), cy = Math.max(rounded, Math.min(1 - rounded, v));
        if (Math.hypot(u - cx, v - cy) > rounded) continue;
      }
      let col = bg;
      for (const s of shapes) if (dseg(u, v, s.seg) <= s.w / 2) col = s.c;
      acc = acc.map((a, i) => a + col[i]); alpha++;
    }
    const o = (y * size + x) * 4, n = S * S;
    if (alpha) { buf[o] = acc[0] / alpha; buf[o + 1] = acc[1] / alpha; buf[o + 2] = acc[2] / alpha; }
    buf[o + 3] = Math.round((alpha / n) * 255);
  }
  return png(size, size, buf);
}

/** The tally motif inside a box (cx, cy = centre, k = scale 0..1 of the canvas). */
function tally(k, cx = 0.5, cy = 0.5) {
  const P = (x, y) => [cx + (x - 0.5) * k, cy + (y - 0.5) * k];
  const lines = [0.24, 0.41, 0.58, 0.75].map((x, i) => ({ seg: [...P(x + (i % 2 ? 0.01 : -0.01), 0.2), ...P(x, 0.8)], w: 0.075 * k, c: LINE }));
  return [...lines, { seg: [...P(0.1, 0.68), ...P(0.9, 0.3)], w: 0.1 * k, c: GOLD }];
}

mkdirSync('public/icons', { recursive: true });
// "any" icons: rounded charcoal square with a gold bottom bar like the header.
const anyShapes = (k) => [...tally(k, 0.5, 0.47), { seg: [0.12, 0.88, 0.88, 0.88], w: 0.035, c: GOLD }];
writeFileSync('public/icons/icon-192.png', render(192, BG, anyShapes(0.8), 0.16));
writeFileSync('public/icons/icon-512.png', render(512, BG, anyShapes(0.8), 0.16));
// maskable: full bleed, motif inside the 80% safe circle.
writeFileSync('public/icons/icon-maskable-512.png', render(512, BG, tally(0.58)));
// shortcut icon: gold circle-ish background with a dark mic-like single stroke + cross
const micShapes = [
  { seg: [0.5, 0.28, 0.5, 0.52], w: 0.22, c: DARK },
  { seg: [0.5, 0.7, 0.5, 0.8], w: 0.06, c: DARK },
  { seg: [0.34, 0.8, 0.66, 0.8], w: 0.06, c: DARK },
];
writeFileSync('public/icons/mic-96.png', render(96, GOLD, micShapes, 0.5));

const svgLines = [0.24, 0.41, 0.58, 0.75].map((x, i) => `<path d="M${(x + (i % 2 ? 0.01 : -0.01)) * 100} 20L${x * 100} 80"/>`).join('');
writeFileSync('public/icons/icon.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="16" fill="#1c1c1c"/>` +
  `<g stroke="#ececec" stroke-width="7.5" stroke-linecap="round" fill="none">${svgLines}</g>` +
  `<path d="M10 68L90 30" stroke="#F5B21B" stroke-width="10" stroke-linecap="round"/></svg>\n`);
console.log('Icons written to public/icons');
