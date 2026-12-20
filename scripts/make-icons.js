'use strict';
/* Generates public/icon-192.png and public/icon-512.png without any dependencies. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })());
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makePng(size) {
  const px = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const r1 = size * 0.205; // gold ring radius
  const ringW = size * 0.032;
  const r2 = size * 0.30; // cyan thin ring
  const r3 = size * 0.275;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      // background gradient
      const t = (x + y) / (2 * size);
      let r = Math.round(11 + t * 9);
      let g = Math.round(16 + t * 14);
      let b = Math.round(32 + t * 22);
      // slight rounded-corner alpha
      const corner = size * 0.22;
      const dx = Math.max(0, Math.abs(x - cx) - (cx - corner));
      const dy = Math.max(0, Math.abs(y - cy) - (cy - corner));
      const distCorner = Math.sqrt(dx * dx + dy * dy);
      let a = 255;
      if (distCorner > corner) a = Math.max(0, Math.round(255 * (1 - (distCorner - corner) / (size * 0.02))));

      const d = Math.hypot(x - cx, y - cy);
      // cyan orbit ring
      if (Math.abs(d - r2 * 1.13) < size * 0.014) { r = 80; g = 210; b = 255; }
      // gold ring
      if (Math.abs(d - r1 * 1.25) < ringW) {
        const k = (x + y) / (2 * size);
        r = Math.round(255 - k * 20); g = Math.round(215 - k * 40); b = Math.round(120 - k * 80);
      }
      // roof / house shape
      const nx = (x - cx) / size;
      const ny = (y - cy) / size;
      const roofTop = -0.13 + Math.abs(nx) * 0.85;
      if (Math.abs(nx) < 0.105 && ny > roofTop && ny < 0.11) {
        const inner = Math.abs(nx) < 0.05 && ny > 0.02 && ny < 0.11;
        if (!inner) { r = 255; g = 196; b = 84; }
      }
      // small cyan dot
      if (Math.hypot(x - size * 0.75, y - size * 0.29) < size * 0.032) { r = 102; g = 240; b = 255; }

      px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
    }
  }
  // add filter byte per scanline
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const outDir = path.join(__dirname, '..', 'public');
for (const size of [192, 512]) {
  const file = path.join(outDir, `icon-${size}.png`);
  fs.writeFileSync(file, makePng(size));
  console.log('wrote', file);
}
