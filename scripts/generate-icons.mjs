// 按 GeminiLogo tile 变体的几何参数光栅化扩展图标，仅依赖 Node 内置模块
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = resolve(ROOT, 'packages/extension/public/icons');

const BRAND = [0x0b, 0x57, 0xd0];
const GLYPH = [0xff, 0xff, 0xff];

// 尺寸 → 四周留白（像素），大图标按 Chrome 规范留出安全边距
const TARGETS = [
  { size: 16, inset: 0 },
  { size: 32, inset: 0 },
  { size: 48, inset: 2 },
  { size: 128, inset: 8 }
];

const TILE_RADIUS = 6.75;
const STROKE_HALF = 1;
const SIDEBAR = { x: 11, y: 7.6, w: 9, h: 8.8, r: 2.6 };
const CORNER_R = 3.4;

function roundedBoxSdf(px, py, x, y, w, h, r) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const qx = Math.abs(px - cx) - (w / 2 - r);
  const qy = Math.abs(py - cy) - (h / 2 - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// 左上 / 左下四分之一圆弧，signY 为 -1 表示上半象限
function quarterArcDistance(px, py, cx, cy, r, signY) {
  const dx = px - cx;
  const dy = py - cy;
  if (dx <= 0 && dy * signY >= 0) return Math.abs(Math.hypot(dx, dy) - r);
  const d1 = Math.hypot(px - (cx - r), py - cy);
  const d2 = Math.hypot(px - cx, py - (cy + signY * r));
  return Math.min(d1, d2);
}

// 与 SVG 路径 M12.2 5.6H7.4A3.4 3.4 0 0 0 4 9v6a3.4 3.4 0 0 0 3.4 3.4h4.8 等价
function frameStrokeDistance(px, py) {
  return Math.min(
    segmentDistance(px, py, 12.2, 5.6, 7.4, 5.6),
    quarterArcDistance(px, py, 7.4, 9, CORNER_R, -1),
    segmentDistance(px, py, 4, 9, 4, 15),
    quarterArcDistance(px, py, 7.4, 15, CORNER_R, 1),
    segmentDistance(px, py, 7.4, 18.4, 12.2, 18.4)
  );
}

function sample(u, v) {
  const inTile = roundedBoxSdf(u, v, 0, 0, 24, 24, TILE_RADIUS) <= 0;
  if (!inTile) return 0;
  const inGlyph =
    frameStrokeDistance(u, v) <= STROKE_HALF ||
    roundedBoxSdf(u, v, SIDEBAR.x, SIDEBAR.y, SIDEBAR.w, SIDEBAR.h, SIDEBAR.r) <= 0;
  return inGlyph ? 2 : 1;
}

function rasterize(size, inset) {
  const ss = size <= 32 ? 8 : 4;
  const art = size - inset * 2;
  if (art <= 0) throw new Error(`留白过大：${size}px / ${inset}px`);
  const scale = 24 / art;
  const pixels = Buffer.alloc(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let tile = 0;
      let glyph = 0;
      for (let sy = 0; sy < ss; sy += 1) {
        for (let sx = 0; sx < ss; sx += 1) {
          const u = (x - inset + (sx + 0.5) / ss) * scale;
          const v = (y - inset + (sy + 0.5) / ss) * scale;
          const hit = sample(u, v);
          if (hit > 0) tile += 1;
          if (hit === 2) glyph += 1;
        }
      }
      const offset = (y * size + x) * 4;
      if (tile === 0) continue;
      const mix = glyph / tile;
      for (let c = 0; c < 3; c += 1) {
        pixels[offset + c] = Math.round(BRAND[c] * (1 - mix) + GLYPH[c] * mix);
      }
      pixels[offset + 3] = Math.round((tile / (ss * ss)) * 255);
    }
  }
  return pixels;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

try {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const { size, inset } of TARGETS) {
    const file = resolve(OUT_DIR, `icon-${size}.png`);
    writeFileSync(file, encodePng(size, rasterize(size, inset)));
    console.log(`已生成 ${file}`);
  }
} catch (err) {
  console.error('图标生成失败：', err instanceof Error ? err.message : err);
  process.exit(1);
}
