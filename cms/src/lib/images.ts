/**
 * The image optimization pipeline, run in the browser on every image as it's
 * uploaded (before it's saved as a draft and later committed).
 *
 * Same settings as the site's own tool (src/pages/editors/image-optimization.astro,
 * described in the site README's "Optimizing images"): EXIF-rotated, scaled so
 * the long edge is at most 2560px, flattened onto white, and encoded with
 * mozjpeg at quality 85 with full-resolution (4:4:4) color. Keep the two in
 * step if either changes.
 */
import encode from "@jsquash/jpeg/encode.js";
import initResize, { resize } from "@jsquash/resize/lib/resize/pkg/squoosh_resize.js";

// Long edge size limit.
const MAX_DIMENSION = 2560;

// JPEG compression quality (mozjpeg).
const JPEG_QUALITY = 85;

// JPEG has no transparency, so transparent pixels are flattened onto the
// site's white page background.
const FLATTEN_BACKGROUND = "#ffffff";

// Formats this pipeline reads. HEIC/HEIF and TIFF only decode in Safari.
const SUPPORTED_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif", ".tif", ".tiff", ".gif", ".heic", ".heif"]);

// Index of lanczos3 in the resizer's method list (the same kernel sharp uses).
const LANCZOS3 = 3;

/** What the file picker should offer. */
export const IMAGE_ACCEPT = "image/*,.heic,.heif,.avif,.tif,.tiff,.svg";

/** An optimized image. */
export interface OptimizedImage {
  blob: Blob;
  // The original base name with the new extension.
  fileName: string;
}

/**
 * Optimizes an image file into a web-sized JPEG. SVGs are kept as they are
 * (they're already small, and rasterizing them would lose quality).
 * @param file The file the editor picked.
 * @throws With an explanation for unsupported or undecodable files.
 */
export async function optimizeImage(file: File): Promise<OptimizedImage> {
  const dot = file.name.lastIndexOf(".");
  const ext = dot > 0 ? file.name.slice(dot).toLowerCase() : "";
  const base = dot > 0 ? file.name.slice(0, dot) : file.name;

  if (ext === ".svg") {
    return { blob: new Blob([file], { type: "image/svg+xml" }), fileName: `${base}.svg` };
  }
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error(`Can't read "${ext || file.name}" files. Supported: ${[...SUPPORTED_EXTENSIONS].join(", ")}, .svg.`);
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
        "Export it to a JPEG or PNG first, then upload that.",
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
    let pixels = ctx.getImageData(0, 0, width, height).data;

    // Fit inside MAX_DIMENSION x MAX_DIMENSION without enlarging, rounding the
    // same way sharp does.
    const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
    const newWidth = Math.max(1, Math.round(width * scale));
    const newHeight = Math.max(1, Math.round(height * scale));
    if (newWidth !== width || newHeight !== height) {
      await initResize();
      // Resize in sRGB rather than linear light, as sharp does.
      pixels = resize(new Uint8Array(pixels.buffer), width, height, newWidth, newHeight, LANCZOS3, true, false) as Uint8ClampedArray<ArrayBuffer>;
    }

    // mozjpeg's own defaults are what sharp's `mozjpeg: true` turns on, so
    // only quality and subsampling are set. chroma_subsample: 1 is 4:4:4.
    const jpeg = await encode(new ImageData(pixels, newWidth, newHeight), {
      quality: JPEG_QUALITY,
      auto_subsample: false,
      chroma_subsample: 1,
    });
    return { blob: new Blob([jpeg], { type: "image/jpeg" }), fileName: `${base}.jpg` };
  } finally {
    URL.revokeObjectURL(url);
  }
}
