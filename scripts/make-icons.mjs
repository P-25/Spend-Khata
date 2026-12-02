// Renders every app icon from the same shapes as public/icon.svg (no image libraries needed).
//   node scripts/make-icons.mjs
// Writes public/icon-*.png (web) and android/app/src/main/res/mipmap-*/ic_launcher*.png (Android).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const TEAL = hex('#0f766e'), WHITE = hex('#ffffff'), AMBER = hex('#f59e0b');

function inRoundRect(x, y, rx, ry, w, h, r) {
  if (x < rx || y < ry || x > rx + w || y > ry + h) return false;
  const cx = Math.min(Math.max(x, rx + r), rx + w - r), cy = Math.min(Math.max(y, ry + r), ry + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

// mode: 'rounded' (web icon) · 'full' (maskable, square bg) · 'round' (circle bg) · 'fg' (art only, adaptive foreground)
function sample(x, y, mode) {
  const shrink = { rounded: 1, full: 0.8, round: 0.85, fg: 0.72 }[mode];
  const ax = 256 + (x - 256) / shrink, ay = 256 + (y - 256) / shrink;
  let c = null;
  if (mode === 'full') c = TEAL;
  if (mode === 'rounded' && inRoundRect(x, y, 0, 0, 512, 512, 112)) c = TEAL;
  if (mode === 'round' && (x - 256) ** 2 + (y - 256) ** 2 <= 256 * 256) c = TEAL;
  if (inRoundRect(ax, ay, 128, 104, 256, 304, 28)) c = WHITE;
  if (ax >= 168 && ax <= 178 && ay >= 104 && ay <= 408) c = AMBER;
  for (const [ly, w, op] of [[170, 140, 1], [230, 140, 0.7], [290, 100, 0.45]]) {
    if (inRoundRect(ax, ay, 204, ly, w, 18, 9)) c = TEAL.map((v, i) => Math.round(v * op + WHITE[i] * (1 - op)));
  }
  return c ? [...c, 255] : [0, 0, 0, 0];
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};

function png(size, mode) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const S = 4; // supersampling for smooth edges
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const p = sample(((x + (sx + 0.5) / S) / size) * 512, ((y + (sy + 0.5) / S) / size) * 512, mode);
          acc[0] += p[0] * p[3]; acc[1] += p[1] * p[3]; acc[2] += p[2] * p[3]; acc[3] += p[3];
        }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      if (acc[3]) { raw[o] = acc[0] / acc[3]; raw[o + 1] = acc[1] / acc[3]; raw[o + 2] = acc[2] / acc[3]; }
      raw[o + 3] = acc[3] / (S * S);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

writeFileSync('public/icon-192.png', png(192, 'rounded'));
writeFileSync('public/icon-512.png', png(512, 'rounded'));
writeFileSync('public/icon-maskable-512.png', png(512, 'full'));

const res = 'android/app/src/main/res';
if (existsSync(res)) {
  for (const [dpi, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
    const dir = `${res}/mipmap-${dpi}`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/ic_launcher.png`, png(48 * scale, 'rounded'));
    writeFileSync(`${dir}/ic_launcher_round.png`, png(48 * scale, 'round'));
    writeFileSync(`${dir}/ic_launcher_foreground.png`, png(108 * scale, 'fg'));
  }
}
console.log('icons written');
