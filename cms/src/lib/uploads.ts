/**
 * Uploaded files before they're saved.
 *
 * An uploaded image is optimized in the browser right away (see images.ts)
 * and stored in IndexedDB, but where it will live in the repo isn't known
 * until the editor saves (it depends on the article's slug and issue, which
 * can still change). Until then it's referenced by a placeholder source,
 *   upload:<blob id>/<file name>
 * which previews resolve straight from IndexedDB, and which saving replaces
 * with the image's final repo path. (It looks like a URL, so if it shows up in
 * the Code tab before saving, it round-trips unchanged.)
 */
import { optimizeImage } from "./images";
import { getBlob, putBlob } from "./storage";

const UPLOAD_PREFIX = "upload:";

/** A stored upload. */
export interface UploadRef {
  blobId: string;
  fileName: string;
  size: number;
  contentType: string;
}

// Upload details by blob id, so saving doesn't have to re-read the blobs.
const registry = new Map<string, UploadRef>();

/**
 * Optimizes an image and stores the result.
 * @param file The file the user picked.
 * @returns The stored upload and its placeholder source.
 */
export async function uploadImage(file: File): Promise<UploadRef & { src: string }> {
  const { blob, fileName } = await optimizeImage(file);
  return withSrc(await storeFile(blob, fileName));
}

/**
 * Stores a file as-is.
 * @param file The file.
 * @param fileName The name to keep for it.
 */
async function storeFile(file: Blob, fileName: string): Promise<UploadRef> {
  const blobId = await putBlob(file);
  const ref: UploadRef = { blobId, fileName, size: file.size, contentType: file.type || "application/octet-stream" };
  registry.set(blobId, ref);
  return ref;
}

function withSrc(ref: UploadRef): UploadRef & { src: string } {
  return { ...ref, src: `${UPLOAD_PREFIX}${ref.blobId}/${encodeURIComponent(ref.fileName)}` };
}

/** True if a source is an unsaved upload's placeholder. */
export function isUploadSrc(src: string): boolean {
  return src.startsWith(UPLOAD_PREFIX);
}

/**
 * Looks up an unsaved upload by its placeholder source.
 * @throws If the upload is gone (e.g. the page was reloaded before saving).
 */
export async function resolveUpload(src: string): Promise<UploadRef> {
  const [blobId, encodedName] = src.slice(UPLOAD_PREFIX.length).split("/");
  const known = registry.get(blobId);
  if (known) return known;
  const blob = await getBlob(blobId);
  if (!blob) throw new Error("An uploaded image is no longer available; please upload it again.");
  const ref = { blobId, fileName: decodeURIComponent(encodedName), size: blob.size, contentType: blob.type || "image/jpeg" };
  registry.set(blobId, ref);
  return ref;
}

// Object URLs for stored blobs, created once each.
const objectUrls = new Map<string, Promise<string | null>>();

/**
 * An object URL for a stored blob (for previews), or null if it's gone.
 * @param blobId The stored blob's id.
 */
export function blobObjectUrl(blobId: string): Promise<string | null> {
  let url = objectUrls.get(blobId);
  if (!url) {
    url = getBlob(blobId).then((blob) => (blob ? URL.createObjectURL(blob) : null));
    objectUrls.set(blobId, url);
  }
  return url;
}

/** The blob id inside an upload placeholder source. */
export function uploadBlobId(src: string): string {
  return src.slice(UPLOAD_PREFIX.length).split("/")[0];
}
