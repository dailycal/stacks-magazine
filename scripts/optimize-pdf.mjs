#!/usr/bin/env node
/**
 * Shrinks a print-resolution issue PDF (e.g. an InDesign export with 300 ppi
 * CMYK images, often 50MB+) into a web-sized copy for reading on screen.
 *
 *   npm run optimize-pdf -- <input.pdf> [output.pdf]
 *
 * The output defaults to "<input>-optimized.pdf" next to the input. Needs
 * Ghostscript (`gs`), e.g. `brew install ghostscript` on macOS.
 *
 * What it changes (text and other vector art are untouched, so they stay
 * perfectly sharp at any zoom; only the images are re-encoded):
 * - Images over 200 ppi are downsampled to 200 ppi (bicubic). That keeps
 *   halftone textures and fine detail crisp when zoomed in on a laptop or
 *   phone; 150 ppi visibly softened them.
 * - 1-bit images (line art, and masks like brush-stroke shapes) over 600 ppi
 *   are downsampled to 600 ppi. They have no gray levels to smooth their
 *   edges, so they need more resolution than photos, but past 600 ppi the
 *   difference doesn't show even at 800% zoom. (Issue II had a 1,699 ppi
 *   brush-stroke mask that was 24MB of its 39MB on its own.)
 * - Images are re-encoded as JPEG at high quality (QFactor 0.4) with full
 *   resolution color (4:4:4), so colored edges in illustrations stay clean,
 *   matching the image optimizer's settings.
 * - CMYK is converted to RGB with Ghostscript's color profiles. Screens are
 *   RGB anyway, and an RGB file shows the same colors in every PDF viewer
 *   (CMYK PDFs render differently from viewer to viewer).
 * - Fonts are subset and compressed, duplicate images are stored once, and
 *   the file is linearized ("fast web view"), so a browser can show the
 *   first pages before the whole file has downloaded.
 *
 * Before that, it repairs broken bounding boxes that macOS writes when a PDF
 * is re-saved from Preview (see fixHugeBoundingBoxes below); otherwise
 * Ghostscript silently drops those pages' contents.
 *
 * Don't use the output for printing: send the printer the original.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Highest image resolution kept, in pixels per inch.
const IMAGE_PPI = 200;
// Highest resolution kept for 1-bit (black-and-white) images.
const MONO_IMAGE_PPI = 600;
// JPEG quantization: lower is higher quality and bigger (0.15 is near
// lossless, 0.76 is noticeably soft). 0.4 looked identical to 0.25 at 200 ppi.
const JPEG_QFACTOR = 0.4;

const [input, outputArg] = process.argv.slice(2);
if (!input || input === "--help" || input === "-h") {
  console.error("Usage: npm run optimize-pdf -- <input.pdf> [output.pdf]");
  process.exit(input ? 0 : 1);
}
if (!existsSync(input)) {
  console.error(`No such file: ${input}`);
  process.exit(1);
}
const output =
  outputArg ?? path.join(path.dirname(input), `${path.basename(input, path.extname(input))}-optimized.pdf`);
if (path.resolve(output) === path.resolve(input)) {
  console.error("The output can't be the input file itself.");
  process.exit(1);
}

if (spawnSync("gs", ["--version"]).error) {
  console.error("Ghostscript (`gs`) isn't installed. On macOS: brew install ghostscript");
  process.exit(1);
}

/**
 * A PDF re-saved by macOS ("Quartz PDFContext") can wrap a page in a form
 * whose /BBox is around +-9e307, near the largest possible number. Preview
 * and Chrome draw it fine, but Ghostscript overflows on it, treats the whole
 * form as invisible and writes a blank page (Issue I's page 9 vanished this
 * way). Replace any such box with a huge but sane one, padded with spaces to
 * the same length so no byte offsets in the file move. Returns the path of a
 * patched temporary copy, or the input itself if nothing needed fixing.
 */
function fixHugeBoundingBoxes(file) {
  // latin1 maps bytes 1:1 to characters, so binary streams survive the round trip
  const pdf = readFileSync(file, "latin1");
  let fixed = 0;
  const patched = pdf.replace(/\/BBox\s*\[([^\]]*)\]/g, (match, numbers) => {
    if (!numbers.trim().split(/\s+/).some((n) => Math.abs(Number(n)) > 1e7)) return match;
    const sane = "/BBox [-1000000 -1000000 1000000 1000000]";
    if (sane.length > match.length) return match;
    fixed++;
    return sane.padEnd(match.length, " ");
  });
  if (!fixed) return file;
  const dir = mkdtempSync(path.join(os.tmpdir(), "optimize-pdf-"));
  const copy = path.join(dir, "input.pdf");
  writeFileSync(copy, patched, "latin1");
  console.log(`Repaired ${fixed} broken bounding box${fixed === 1 ? "" : "es"} (from a macOS re-save).`);
  return copy;
}
const gsInput = fixHugeBoundingBoxes(input);

// Same JPEG settings for color and grayscale images; [1 1 1 1] sampling is
// 4:4:4 (no chroma subsampling).
const jpegDict = `<< /QFactor ${JPEG_QFACTOR} /Blend 1 /HSamples [1 1 1 1] /VSamples [1 1 1 1] >>`;

const args = [
  "-q",
  "-dSAFER",
  "-dNOPAUSE",
  "-dBATCH",
  "-sDEVICE=pdfwrite",
  "-dCompatibilityLevel=1.6",
  "-dFastWebView=true",
  // CMYK -> RGB
  "-sColorConversionStrategy=RGB",
  "-dProcessColorModel=/DeviceRGB",
  "-dDetectDuplicateImages=true",
  "-dCompressFonts=true",
  "-dSubsetFonts=true",
  "-dEmbedAllFonts=true",
  // Downsample color and grayscale images above IMAGE_PPI
  "-dDownsampleColorImages=true",
  "-dColorImageDownsampleType=/Bicubic",
  `-dColorImageResolution=${IMAGE_PPI}`,
  "-dColorImageDownsampleThreshold=1.0",
  "-dDownsampleGrayImages=true",
  "-dGrayImageDownsampleType=/Bicubic",
  `-dGrayImageResolution=${IMAGE_PPI}`,
  "-dGrayImageDownsampleThreshold=1.0",
  // Downsample 1-bit images above MONO_IMAGE_PPI (Subsample is the only
  // method Ghostscript has for them)
  "-dDownsampleMonoImages=true",
  "-dMonoImageDownsampleType=/Subsample",
  `-dMonoImageResolution=${MONO_IMAGE_PPI}`,
  "-dMonoImageDownsampleThreshold=1.0",
  // Always JPEG, with the quality set below (instead of Ghostscript's defaults)
  "-dAutoFilterColorImages=false",
  "-dColorImageFilter=/DCTEncode",
  "-dAutoFilterGrayImages=false",
  "-dGrayImageFilter=/DCTEncode",
  // Ghostscript reads "%d" etc. in the output name as a page number
  // placeholder; "%%" is a literal "%"
  `-sOutputFile=${output.replaceAll("%", "%%")}`,
  "-c",
  `<< /ColorImageDict ${jpegDict} /GrayImageDict ${jpegDict} >> setdistillerparams`,
  "-f",
  gsInput,
];

const megabytes = (file) => (statSync(file).size / 1e6).toFixed(1);
console.log(`Optimizing ${input} (${megabytes(input)} MB)...`);
const started = Date.now();
const result = spawnSync("gs", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
if (gsInput !== input) rmSync(path.dirname(gsInput), { recursive: true, force: true });
// Linearizing (FastWebView) makes Ghostscript print its hint tables to
// stderr ("Page 3 PageLength 987681", "Shared Object group 2, Length 81",
// "FirstPageEntries 19", ...) plus notes that it can't use object streams
// (which costs a few KB here). Drop those and pass anything else through;
// show everything if it failed.
const linearizeNoise =
  /^(Page \d+ \w|Shared Object group \d+,|(First|Num|Greatest|Least)\w+ \d+$|.*We don't support (XRefStm|ObjStms) with FastWebView)/;
for (const line of `${result.stdout ?? ""}${result.stderr ?? ""}`.split("\n")) {
  if (line.trim() && (result.status !== 0 || !linearizeNoise.test(line))) console.error(line);
}
if (result.status !== 0) {
  console.error(`Ghostscript failed (exit ${result.status}).`);
  process.exit(result.status ?? 1);
}
const seconds = ((Date.now() - started) / 1000).toFixed(0);
const saved = (100 * (1 - statSync(output).size / statSync(input).size)).toFixed(0);
console.log(`Wrote ${output} (${megabytes(output)} MB, ${saved}% smaller) in ${seconds}s.`);
