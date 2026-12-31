/**
 * The image optimization pipeline: scaled so the long edge is at most 2560px,
 * flattened onto white, and encoded with mozjpeg at quality 85 with
 * full-resolution (4:4:4) color. See "Optimizing images" in the site's README.
 *
 * This is the only copy. It's used by:
 * - the CMS, on every image as it's uploaded (uploads.ts),
 * - the site's tool page (src/pages/editors/image-optimization.astro), and
 * - `npm run optimize` (scripts/optimize-image.mjs), which runs in Node, so
 *   anything that needs a browser stays inside optimizeImage().
 */
import encode from "@jsquash/jpeg/encode.js";
import initResize, { resize } from "@jsquash/resize/lib/resize/pkg/squoosh_resize.js";

// Long edge size limit.
export const MAX_DIMENSION = 2560;

// JPEG compression quality (mozjpeg).
export const JPEG_QUALITY = 85;

// JPEG has no transparency, so transparent pixels are flattened onto the
// site's white page background.
export const FLATTEN_BACKGROUND = "#ffffff";

// Formats this pipeline reads. HEIC/HEIF and TIFF only decode in Safari.
const SUPPORTED_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif", ".tif", ".tiff", ".gif", ".heic", ".heif"]);

// Index of lanczos3 in the resizer's method list (the same kernel sharp uses).
const LANCZOS3 = 3;

/** What the file picker should offer. */
export const IMAGE_ACCEPT = "image/*,.heic,.heif,.avif,.tif,.tiff,.svg";

/** An image's pixels, as RGBA bytes. */
export interface Pixels {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

/** An optimized image. */
export interface OptimizedImage {
  blob: Blob;
  // The original base name with the new extension.
  fileName: string;
  // The image's size before and after; missing for SVGs.
  original?: { width: number; height: number };
  optimized?: { width: number; height: number };
}

/**
 * Splits a file name into its base name and lowercase extension (".jpg").
 * @throws If it's not a format the pipeline reads. SVGs pass, but only to be
 *   kept as they are.
 */
export function readableName(fileName: string): { base: string; ext: string } {
  const dot = fileName.lastIndexOf(".");
  const ext = dot > 0 ? fileName.slice(dot).toLowerCase() : "";
  if (ext !== ".svg" && !SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error(`Can't read "${ext || fileName}" files. Supported: ${[...SUPPORTED_EXTENSIONS].join(", ")}, .svg.`);
  }
  return { base: dot > 0 ? fileName.slice(0, dot) : fileName, ext };
}

/** Scales pixels to fit inside MAX_DIMENSION x MAX_DIMENSION, without enlarging. */
export async function fitPixels({ data, width, height }: Pixels): Promise<Pixels> {
  // Rounded the same way sharp does.
  const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
  const newWidth = Math.max(1, Math.round(width * scale));
  const newHeight = Math.max(1, Math.round(height * scale));
  if (newWidth === width && newHeight === height) return { data, width, height };
  await initResize();
  // Resize in sRGB rather than linear light, as sharp does.
  const resized = resize(new Uint8Array(data.buffer, data.byteOffset, data.length), width, height, newWidth, newHeight, LANCZOS3, true, false);
  return { data: resized as Uint8ClampedArray<ArrayBuffer>, width: newWidth, height: newHeight };
}

/** Encodes opaque pixels as a JPEG. */
export function encodeJpeg(pixels: Pixels): Promise<ArrayBuffer> {
  // mozjpeg's own defaults are what sharp's `mozjpeg: true` turns on, so only
  // quality and subsampling are set. chroma_subsample: 1 is 4:4:4.
  return encode(pixels as ImageData, { quality: JPEG_QUALITY, auto_subsample: false, chroma_subsample: 1 });
}

/** A file size for people, e.g. "1.2 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** The percent change between two amounts, e.g. "-91.3%". */
export function formatChange(before: number, after: number): string {
  return `${after <= before ? "-" : "+"}${Math.abs((1 - after / before) * 100).toFixed(1)}%`;
}

/**
 * Optimizes an image file into a web-sized JPEG. SVGs are kept as they are
 * (they're already small, and rasterizing them would lose quality).
 * @param file The file the editor picked.
 * @throws With an explanation for unsupported or undecodable files.
 */
export async function optimizeImage(file: File): Promise<OptimizedImage> {
  const { base, ext } = readableName(file.name);
  if (ext === ".svg") {
    return { blob: new Blob([file], { type: "image/svg+xml" }), fileName: `${base}.svg` };
  }

  // Decoding through an <img> applies the EXIF orientation, like sharp's
  // .rotate(), and drawing it converts any color profile to sRGB.
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(
      `This browser can't decode this ${ext} file (HEIC and TIFF only open in Safari). ` +
        "Export it to a JPEG or PNG first, then use that.",
    );
  }

  try {
    const width = img.naturalWidth;
    const height = img.naturalHeight;

    // Flatten onto the background.
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = FLATTEN_BACKGROUND;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0);
    const pixels = await fitPixels(ctx.getImageData(0, 0, width, height) as Pixels);
    return {
      blob: new Blob([await encodeJpeg(pixels)], { type: "image/jpeg" }),
      fileName: `${base}.jpg`,
      original: { width, height },
      optimized: { width: pixels.width, height: pixels.height },
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
