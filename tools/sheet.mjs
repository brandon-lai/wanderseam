// Contact sheet of PNG/JPEG files for looking at captures together (local use only).
//   node tools/sheet.mjs <out.jpg> <cols> <cellW> <file> [<file> ...]
import sharp from "sharp";
const [out, cols, cellW, ...files] = process.argv.slice(2);
const C = +cols;
const CW = +cellW;
const metas = await Promise.all(files.map((f) => sharp(f).metadata()));
const CH = Math.round((CW * metas[0].height) / metas[0].width);
const rows = Math.ceil(files.length / C);
const gap = 6;
const tiles = await Promise.all(
  files.map(async (f, i) => ({
    input: await sharp(f).resize(CW, CH, { kernel: "lanczos3" }).toBuffer(),
    left: (i % C) * (CW + gap),
    top: Math.floor(i / C) * (CH + gap),
  })),
);
await sharp({ create: { width: C * CW + (C - 1) * gap, height: rows * CH + (rows - 1) * gap, channels: 3, background: { r: 40, g: 44, b: 52 } } })
  .composite(tiles)
  .jpeg({ quality: 88 })
  .toFile(out);
console.log(out);
