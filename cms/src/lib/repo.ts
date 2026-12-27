/**
 * Reading the repo from GitHub: a snapshot of the files the CMS works with,
 * and image contents for previews.
 *
 * Blobs are content-addressed (a sha always names the same bytes), so text
 * files are cached in IndexedDB across visits (see storage.ts) and images in
 * memory for the session.
 */
import { extensionOf, isImagePath, MASTHEAD_TS, NAVIGATION_TS, PUBLIC_DIR, REDIRECTS_FILE, SECTIONS_TS } from "../repo/paths";
import type { RepoSnapshot } from "../repo/types";
import type { GitHubClient } from "./github";
import { cacheTexts, getCachedTexts, pruneCachedTexts } from "./storage";

// Text files the CMS edits: articles, issues.json and cartoons, the
// masthead, navigation and sections in src/config/, and the redirects.
const TEXT_FILE_PATTERN = /^src\/content\/.+\.(mdx?|json)$/;
const CONFIG_FILES = new Set([SECTIONS_TS, MASTHEAD_TS, NAVIGATION_TS, REDIRECTS_FILE]);

// Images the CMS shows and manages (and public/ images, which a featured
// image may point at by site-root path).
const ASSET_PREFIXES = ["src/assets/", `${PUBLIC_DIR}/`];

// How many blobs to download at once.
const FETCH_CONCURRENCY = 8;

// Content types for image previews, by extension.
const CONTENT_TYPES: Record<string, string> = {
  avif: "image/avif",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  svg: "image/svg+xml",
  webp: "image/webp",
};

/** The MIME type for an image file name. */
export function imageContentType(fileName: string): string {
  return CONTENT_TYPES[extensionOf(fileName)] ?? "application/octet-stream";
}

/**
 * Runs async tasks with limited concurrency.
 * @param items The inputs.
 * @param limit Maximum tasks in flight.
 * @param task The task to run for each input.
 */
async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Builds a snapshot of the branch head: the full text of every editable
 * content/config file, and the sha and size of every image.
 * @param github The signed-in editor's client.
 */
export async function buildSnapshot(github: GitHubClient): Promise<RepoSnapshot> {
  const head = await github.getBranchHead();
  const tree = await github.getTreeRecursive(head.treeSha);

  const snapshot: RepoSnapshot = { headSha: head.commitSha, text: {}, assets: {} };
  const textEntries = [];

  for (const entry of tree) {
    if (entry.type !== "blob") continue;
    if (TEXT_FILE_PATTERN.test(entry.path) || CONFIG_FILES.has(entry.path)) {
      textEntries.push(entry);
    } else if (ASSET_PREFIXES.some((prefix) => entry.path.startsWith(prefix)) && isImagePath(entry.path)) {
      snapshot.assets[entry.path] = { sha: entry.sha, size: entry.size ?? 0 };
    }
  }

  const cached = await getCachedTexts(textEntries.map((entry) => entry.sha));
  const downloaded: [string, string][] = [];
  const decoder = new TextDecoder();

  await mapLimit(
    textEntries.map((entry, index) => ({ entry, cachedText: cached[index] })),
    FETCH_CONCURRENCY,
    async ({ entry, cachedText }) => {
      let text = cachedText;
      if (text === undefined) {
        text = decoder.decode(await github.getBlob(entry.sha));
        downloaded.push([entry.sha, text]);
      }
      snapshot.text[entry.path] = { sha: entry.sha, text };
    },
  );

  await cacheTexts(downloaded);
  await pruneCachedTexts(new Set(textEntries.map((entry) => entry.sha)));
  return snapshot;
}

// Object URLs for repo images, by blob sha, created once each.
const imageUrls = new Map<string, Promise<string>>();

/**
 * An object URL showing a repo image (for previews).
 * @param github The signed-in editor's client.
 * @param sha The image's blob sha.
 * @param fileName Its file name (for the content type).
 */
export function repoImageUrl(github: GitHubClient, sha: string, fileName: string): Promise<string> {
  let url = imageUrls.get(sha);
  if (!url) {
    url = github.getBlob(sha).then((data) => URL.createObjectURL(new Blob([data], { type: imageContentType(fileName) })));
    // A failed download can be retried later.
    url.catch(() => imageUrls.delete(sha));
    imageUrls.set(sha, url);
  }
  return url;
}

