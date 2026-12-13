// Generates the app icons as PNGs with no dependencies: a ring with a dot
// ("this, now") on the app background. Run: node scripts/make-icons.mjs
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const BG = [9, 9, 11];
const FG = [56, 189, 248]; // sky-400

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Coverage (0..1) of the shape at a point, in units of the icon size. */
function shape(x, y) {
  const r = Math.hypot(x - 0.5, y - 0.5);
  const ring = Math.abs(r - 0.27) < 0.035;
  const dot = r < 0.085;
  return ring || dot ? 1 : 0;
}

function png(size) {
  const SS = 4; // supersampling for smooth edges
  const rows = [];
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 3); // filter byte 0 + RGB
    for (let px = 0; px < size; px++) {
      let cover = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++)
          cover += shape((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size);
      cover /= SS * SS;
      for (let ch = 0; ch < 3; ch++)
        row[1 + px * 3 + ch] = Math.round(BG[ch] + (FG[ch] - BG[ch]) * cover);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// The shape stays inside the central 80%, so the same image is safe as a
// "maskable" icon (Android crops it to a circle or squircle).
for (const size of [192, 512]) writeFileSync(`public/icon-${size}.png`, png(size));
writeFileSync("src/app/icon.png", png(64));
writeFileSync("src/app/apple-icon.png", png(180));
console.log("icons written");
