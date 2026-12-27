/**
 * Browser storage, in IndexedDB (via idb-keyval). Drafts hold optimized
 * images, far more than localStorage's ~5MB allows.
 *
 * "stacks-cms" database, unpushed work:
 *   "drafts"        the DraftState (file changes, change log)
 *   "blob:<id>"     uploaded file contents referenced by drafts
 *
 * "stacks-cms-cache" database, a cache of the repo's text files by git blob
 * sha. A sha always names the same bytes, so entries never go stale; after the
 * first visit, loading the CMS only downloads files that changed.
 */
import { createStore, del, delMany, get, getMany, keys, set, setMany } from "idb-keyval";

const store = createStore("stacks-cms", "drafts");
const cache = createStore("stacks-cms-cache", "text");

const BLOB_PREFIX = "blob:";

/** Reads a stored value. */
export function load<T>(key: string): Promise<T | undefined> {
  return get<T>(key, store);
}

/** Stores a value. */
export function save(key: string, value: unknown): Promise<void> {
  return set(key, value, store);
}

/**
 * Stores a file's contents, returning a new id for it.
 * @param blob The contents.
 */
export async function putBlob(blob: Blob): Promise<string> {
  const id = crypto.randomUUID();
  await set(BLOB_PREFIX + id, blob, store);
  return id;
}

/** A stored file's contents, or undefined if it's gone. */
export function getBlob(id: string): Promise<Blob | undefined> {
  return get<Blob>(BLOB_PREFIX + id, store);
}

/**
 * Deletes every stored file not in `keep` (garbage collection for uploads
 * that were discarded, replaced or pushed).
 * @param keep Ids still referenced.
 */
export async function pruneBlobs(keep: Set<string>): Promise<void> {
  for (const key of await keys(store)) {
    const name = String(key);
    if (name.startsWith(BLOB_PREFIX) && !keep.has(name.slice(BLOB_PREFIX.length))) {
      await del(key, store);
    }
  }
}

/**
 * Cached text file contents by blob sha (undefined where not cached). Never
 * throws: a broken cache just means downloading again.
 */
export async function getCachedTexts(shas: string[]): Promise<(string | undefined)[]> {
  try {
    return await getMany<string>(shas, cache);
  } catch {
    return shas.map(() => undefined);
  }
}

/** Caches text file contents by blob sha. */
export async function cacheTexts(entries: [sha: string, text: string][]): Promise<void> {
  try {
    await setMany(entries, cache);
  } catch {
    // Caching is best-effort.
  }
}

/** Drops cached texts whose sha isn't in `keep` (files no longer in the repo). */
export async function pruneCachedTexts(keep: Set<string>): Promise<void> {
  try {
    const stale = (await keys(cache)).filter((key) => !keep.has(String(key)));
    if (stale.length > 0) await delMany(stale, cache);
  } catch {
    // Best-effort.
  }
}
