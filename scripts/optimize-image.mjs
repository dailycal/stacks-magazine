#!/usr/bin/env node
/**
 * Runs the image optimization pipeline (cms/src/lib/images.ts) on files, in
 * place. The original is replaced, or deleted if the new file is a .jpg.
 *
 *   npm run optimize -- <image> [<image> ...] [--keep-file-format]
 *
 * --keep-file-format keeps a WebP a WebP, a PNG a PNG and so on, instead of
 * converting to JPEG. Transparency is kept too, where the format has it.
 *
 * An image that's already web-sized is left alone if this wouldn't make it
 * smaller. Needs Node 22.18 or later, which can import TypeScript.
 */
import { readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { FLATTEN_BACKGROUND, encodeJpeg, fitPixels, formatBytes, formatChange, readableName } from "../cms/src/lib/images.ts";

// The pipeline's encoders fetch their wasm by URL, which Node's fetch can't do
// for files.
const webFetch = globalThis.fetch;
globalThis.fetch = async (url, options) =>
  String(url).startsWith("file:")
    ? new Response(await readFile(fileURLToPath(url)), { headers: { "content-type": "application/wasm" } })
    : webFetch(url, options);

// How --keep-file-format writes each format. PNG is lossless; the others match
// the pipeline's JPEGs in keeping color detail.
const FORMATS = {
  ".jpg": encodeJpeg,
  ".jpeg": encodeJpeg,
  ".png": (pixels) => fromPixels(pixels).png({ compressionLevel: 9 }).toBuffer(),
  ".webp": (pixels) => fromPixels(pixels).webp({ quality: 85, smartSubsample: true, effort: 6 }).toBuffer(),
  ".avif": (pixels) => fromPixels(pixels).avif({ quality: 70, chromaSubsampling: "4:4:4" }).toBuffer(),
};

function fromPixels({ data, width, height }) {
  return sharp(data, { raw: { width, height, channels: 4 } });
}

async function optimize(file, keepFormat) {
  const { base, ext } = readableName(path.basename(file));
  if (ext === ".svg") throw new Error("Do not optimize svg images.");
  if (keepFormat && !FORMATS[ext]) throw new Error(`Can't write ${ext} files. Run this without --keep-file-format.`);
  const isJpeg = !keepFormat || FORMATS[ext] === encodeJpeg;

  // Decode the way the browser does: turned upright, and in sRGB.
  const source = await readFile(file);
  let image = sharp(source, { failOn: "none" }).rotate().toColorspace("srgb");
  if (isJpeg) image = image.flatten({ background: FLATTEN_BACKGROUND });
  const { data, info } = await image.ensureAlpha().raw({ depth: "uchar" }).toBuffer({ resolveWithObject: true });

  const pixels = await fitPixels({ data: new Uint8ClampedArray(data), width: info.width, height: info.height });
  const result = Buffer.from(await (keepFormat ? FORMATS[ext] : encodeJpeg)(pixels));
  const summary = `${info.width}x${info.height}, ${formatBytes(source.length)}`;
  if (result.length >= source.length && FORMATS[ext] && pixels.width === info.width) {
    console.log(`${file}: left alone (${summary}; optimizing it would make it ${formatBytes(result.length)})`);
    return;
  }

  const output = keepFormat ? file : path.join(path.dirname(file), `${base}.jpg`);
  await writeFile(output, result);
  if (path.resolve(output) !== path.resolve(file)) await unlink(file);
  console.log(
    `${file} -> ${path.basename(output)}: ${summary} -> ${pixels.width}x${pixels.height}, ` +
      `${formatBytes(result.length)} (${formatChange(source.length, result.length)})`,
  );
}

const args = process.argv.slice(2);
const files = args.filter((arg) => !arg.startsWith("--"));
const unknown = args.filter((arg) => arg.startsWith("--") && arg !== "--keep-file-format");
if (files.length === 0 || unknown.length > 0) {
  if (unknown.length > 0) console.error(`Unknown option: ${unknown.join(", ")}`);
  console.error("Usage: npm run optimize -- <image> [<image> ...] [--keep-file-format]");
  process.exit(1);
}
for (const file of files) {
  try {
    await optimize(file, args.includes("--keep-file-format"));
  } catch (error) {
    console.error(`${file}: FAILED: ${error.message}`);
    process.exitCode = 1;
  }
}
