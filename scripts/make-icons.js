// Genera los íconos PNG de la PWA sin dependencias (mancuerna verde lima sobre negro).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, draw) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b] = draw(x / size, y / size);
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const LIME = [200, 245, 60], BG = [0, 0, 0], RING = [28, 28, 30];
// Rectángulos redondeados de la mancuerna en coordenadas 0..1 (centrada, escala s).
function dumbbell(s) {
  const c = (x, y, w, h, r) => ({ x: 0.5 + (x - 0.5) * s, y: 0.5 + (y - 0.5) * s, w: w * s, h: h * s, r: r * s });
  return [c(0.14, 0.38, 0.08, 0.24, 0.03), c(0.22, 0.28, 0.1, 0.44, 0.035), c(0.68, 0.28, 0.1, 0.44, 0.035), c(0.78, 0.38, 0.08, 0.24, 0.03), c(0.32, 0.46, 0.36, 0.08, 0.02)];
}
function inRR(px, py, q) {
  if (px < q.x || py < q.y || px > q.x + q.w || py > q.y + q.h) return false;
  const dx = Math.max(q.x + q.r - px, 0, px - (q.x + q.w - q.r));
  const dy = Math.max(q.y + q.r - py, 0, py - (q.y + q.h - q.r));
  return dx * dx + dy * dy <= q.r * q.r;
}
function icon(size, scale) {
  const shapes = dumbbell(scale);
  const ss = 3; // supersampling
  return png(size, (u, v) => {
    let hit = 0;
    for (let i = 0; i < ss; i++) for (let j = 0; j < ss; j++) {
      const px = u + (i + 0.5) / ss / size, py = v + (j + 0.5) / ss / size;
      if (shapes.some((q) => inRR(px, py, q))) hit++;
    }
    const a = hit / (ss * ss);
    const d = Math.hypot(u - 0.5, v - 0.5);
    const base = d < 0.42 * scale + 0.02 ? RING : BG;
    return base.map((b, k) => Math.round(b * (1 - a) + LIME[k] * a));
  });
}
const out = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon-192.png'), icon(192, 1));
fs.writeFileSync(path.join(out, 'icon-512.png'), icon(512, 1));
fs.writeFileSync(path.join(out, 'icon-maskable-512.png'), icon(512, 0.72));
fs.writeFileSync(path.join(out, 'apple-touch-icon.png'), icon(180, 0.9));
console.log('Íconos generados en', out);
