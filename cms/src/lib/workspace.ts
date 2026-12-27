/**
 * The workspace: the repo as the editor currently sees it.
 *
 * It's the branch snapshot from GitHub (the "base") overlaid with the
 * editor's saved-but-unpushed drafts, which are plain file operations (write
 * text, write an uploaded file, copy an existing file, delete). Every read
 * goes through the overlay, so the app always shows the result of the drafts,
 * and pushing just sends the file operations.
 *
 * Drafts are persisted in IndexedDB on every save, so they survive reloads
 * and closing the tab, until they're pushed or discarded.
 */
import { recordChange } from "../repo/changes";
import type { ChangeRecord, RepoSnapshot } from "../repo/types";
import type { GitHubClient } from "./github";
import { pushChanges, type PushFileOp } from "./push";
import { buildSnapshot } from "./repo";
import { getBlob, load, pruneBlobs, save } from "./storage";

/** A pending change to one file. `baseSha`: the file's sha in the base when first changed. */
export type DraftFile =
  | { kind: "text"; text: string; baseSha: string | null }
  | { kind: "blob"; blobId: string; size: number; contentType: string; baseSha: string | null }
  | { kind: "copy"; sha: string; size: number; baseSha: string | null }
  | { kind: "delete"; baseSha: string | null };

/** Everything saved but not yet pushed. */
export interface DraftState {
  files: Record<string, DraftFile>;
  changes: ChangeRecord[];
}

/** Where to get a file's bytes from. */
export type FileSource = { type: "repo"; sha: string; size: number } | { type: "blob"; blobId: string; size: number };

/** A summary row of the push dialog. */
export interface PendingFile {
  path: string;
  status: "added" | "modified" | "deleted";
  size?: number;
}

const DRAFTS_KEY = "drafts";
const EMPTY_DRAFTS: DraftState = { files: {}, changes: [] };

/**
 * Operations available inside Workspace.transaction(). All paths are repo
 * paths ("src/content/...", "src/assets/...").
 */
export interface Transaction {
  /** Reads a text file as of this transaction. */
  readText(path: string): string | null;
  /** True if a file exists as of this transaction. */
  exists(path: string): boolean;
  /** Every file under a folder (recursively), as of this transaction. */
  list(prefix: string): string[];
  writeText(path: string, text: string): void;
  writeBlob(path: string, blobId: string, size: number, contentType: string): void;
  /** Moves a file (repo file or draft upload) to a new path. */
  move(from: string, to: string): void;
  delete(path: string): void;
  /** Records a logical change for the commit message. */
  record(change: ChangeRecord): void;
  /** Rewrites change records (e.g. when a cascade moves articles). */
  updateRecords(update: (changes: ChangeRecord[]) => ChangeRecord[]): void;
}

export class Workspace {
  base: RepoSnapshot = { headSha: "", text: {}, assets: {} };
  drafts: DraftState = EMPTY_DRAFTS;
  private listeners = new Set<() => void>();
  // Bumped on every change, for useSyncExternalStore.
  version = 0;
  // The signed-in editor's GitHub client.
  private github: GitHubClient | null = null;

  /**
   * Loads the branch snapshot and the stored drafts.
   * @param github The signed-in editor's client, used from now on.
   */
  async load(github: GitHubClient) {
    this.github = github;
    const [snapshot, drafts] = await Promise.all([buildSnapshot(github), load<DraftState>(DRAFTS_KEY)]);
    this.base = snapshot;
    // Drafts saved by an older version of the CMS may carry extra fields.
    this.drafts = drafts ? { files: drafts.files ?? {}, changes: drafts.changes ?? [] } : EMPTY_DRAFTS;
    await this.pruneBlobs();
    this.notify();
  }

  /** Re-fetches the branch snapshot (drafts are kept). */
  async refresh() {
    this.base = await buildSnapshot(this.requireGithub());
    this.notify();
  }

  private requireGithub(): GitHubClient {
    if (!this.github) throw new Error("Not signed in.");
    return this.github;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  /** True if anything is saved but not pushed. */
  get hasChanges(): boolean {
    return Object.keys(this.drafts.files).length > 0;
  }

  // -------------------------------------------------------------------------
  // Reading (base + drafts)
  // -------------------------------------------------------------------------

  /** A text file's contents, or null if it doesn't exist. */
  readText(path: string): string | null {
    return readTextFrom(this.base, this.drafts.files, path);
  }

  /** True if a file exists. */
  exists(path: string): boolean {
    return existsIn(this.base, this.drafts.files, path);
  }

  /** Every file under a folder, recursively, sorted. */
  list(prefix: string): string[] {
    return listIn(this.base, this.drafts.files, prefix);
  }

  /** Read access to the branch as it is on GitHub, without the drafts. */
  baseReader(): { readText(path: string): string | null; exists(path: string): boolean; list(prefix: string): string[] } {
    const base = this.base;
    return {
      readText: (path) => readTextFrom(base, {}, path),
      exists: (path) => existsIn(base, {}, path),
      list: (prefix) => listIn(base, {}, prefix),
    };
  }

  /** Where a file's bytes come from, or null if it doesn't exist. */
  source(path: string): FileSource | null {
    const draft = this.drafts.files[path];
    if (draft) {
      if (draft.kind === "blob") return { type: "blob", blobId: draft.blobId, size: draft.size };
      if (draft.kind === "copy") return { type: "repo", sha: draft.sha, size: draft.size };
      if (draft.kind === "delete") return null;
    }
    const asset = this.base.assets[path];
    return asset ? { type: "repo", sha: asset.sha, size: asset.size } : null;
  }

  /** True if this file differs from the branch (for "edited" badges). */
  isChanged(path: string): boolean {
    return path in this.drafts.files;
  }

  // -------------------------------------------------------------------------
  // Writing
  // -------------------------------------------------------------------------

  /**
   * Applies a set of changes atomically: `fn` sees its own writes, and if it
   * throws, nothing is applied. The result is persisted, then listeners run.
   * @param fn Makes the changes.
   */
  async transaction(fn: (tx: Transaction) => void): Promise<void> {
    const files = { ...this.drafts.files };
    let changes = this.drafts.changes;
    const base = this.base;

    /** Sets a path's draft, keeping the sha the path had when first changed. */
    const put = (path: string, draft: DistributiveOmit<DraftFile, "baseSha">) => {
      const baseSha = path in files ? files[path].baseSha : (base.text[path]?.sha ?? base.assets[path]?.sha ?? null);
      files[path] = { ...draft, baseSha } as DraftFile;
    };

    const tx: Transaction = {
      readText: (path) => readTextFrom(base, files, path),
      exists: (path) => existsIn(base, files, path),
      list: (prefix) => listIn(base, files, prefix),
      writeText: (path, text) => put(path, { kind: "text", text }),
      writeBlob: (path, blobId, size, contentType) => put(path, { kind: "blob", blobId, size, contentType }),
      move: (from, to) => {
        if (from === to) return;
        const draft = files[from];
        if (draft && draft.kind !== "delete") {
          const { baseSha: _, ...content } = draft;
          put(to, content);
        } else if (base.assets[from]) {
          put(to, { kind: "copy", sha: base.assets[from].sha, size: base.assets[from].size });
        } else if (base.text[from]) {
          put(to, { kind: "text", text: base.text[from].text });
        } else {
          throw new Error(`Can't move ${from}: it doesn't exist.`);
        }
        put(from, { kind: "delete" });
      },
      delete: (path) => put(path, { kind: "delete" }),
      record: (change) => {
        changes = recordChange(changes, change);
      },
      updateRecords: (update) => {
        changes = update(changes);
      },
    };

    fn(tx);

    // Drop drafts that ended up identical to the base (e.g. an edit undone).
    for (const [path, draft] of Object.entries(files)) {
      const unchanged =
        (draft.kind === "text" && base.text[path]?.text === draft.text) ||
        (draft.kind === "copy" && base.assets[path]?.sha === draft.sha) ||
        (draft.kind === "delete" && !base.text[path] && !base.assets[path]);
      if (unchanged) delete files[path];
    }

    this.drafts = { files, changes };
    // With no file changes left, the change log is moot.
    if (!this.hasChanges) this.drafts.changes = [];
    await save(DRAFTS_KEY, this.drafts);
    this.notify();
  }

  /** Discards every unpushed change. */
  async discardAll() {
    this.drafts = EMPTY_DRAFTS;
    await save(DRAFTS_KEY, this.drafts);
    await this.pruneBlobs();
    this.notify();
  }

  /** Deletes stored uploads that no draft references anymore. */
  private async pruneBlobs() {
    const keep = new Set<string>();
    for (const draft of Object.values(this.drafts.files)) if (draft.kind === "blob") keep.add(draft.blobId);
    await pruneBlobs(keep);
  }

  // -------------------------------------------------------------------------
  // Pushing
  // -------------------------------------------------------------------------

  /** Every pending file change, for the push dialog. */
  pendingFiles(): PendingFile[] {
    const rows: PendingFile[] = Object.entries(this.drafts.files).map(([path, draft]) => ({
      path,
      status: draft.kind === "delete" ? "deleted" : draft.baseSha === null ? "added" : "modified",
      size: draft.kind === "blob" || draft.kind === "copy" ? draft.size : undefined,
    }));
    rows.sort((a, b) => a.path.localeCompare(b.path));
    return rows;
  }

  /**
   * Pushes every draft as one commit.
   * @param message The commit message (without the "[stacks-cms]" prefix).
   * @returns The new commit's URL.
   */
  async push(message: string): Promise<string> {
    const files: PushFileOp[] = [];
    for (const [path, draft] of Object.entries(this.drafts.files)) {
      const { baseSha } = draft;
      switch (draft.kind) {
        case "text":
          files.push({ op: "text", path, baseSha, text: draft.text });
          break;
        case "blob": {
          const data = await getBlob(draft.blobId);
          if (!data) throw new Error(`${path} is missing from browser storage. Discard and redo that change.`);
          files.push({ op: "upload", path, baseSha, data });
          break;
        }
        case "copy":
          files.push({ op: "copy", path, baseSha, sha: draft.sha });
          break;
        case "delete":
          files.push({ op: "delete", path, baseSha });
          break;
      }
    }

    const result = await pushChanges(this.requireGithub(), message, files);

    // Pushed: start fresh from the new branch head.
    this.drafts = EMPTY_DRAFTS;
    await save(DRAFTS_KEY, this.drafts);
    await this.pruneBlobs();
    this.notify();
    // The commit landed even if this refresh fails; the next load catches up.
    await this.refresh().catch((error) => console.warn("Couldn't refresh after push:", error));
    return result.commitUrl;
  }
}

// Omit that distributes over a union (plain Omit collapses it).
type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;

function readTextFrom(base: RepoSnapshot, files: Record<string, DraftFile>, path: string): string | null {
  const draft = files[path];
  if (draft) return draft.kind === "text" ? draft.text : null;
  return base.text[path]?.text ?? null;
}

function existsIn(base: RepoSnapshot, files: Record<string, DraftFile>, path: string): boolean {
  const draft = files[path];
  if (draft) return draft.kind !== "delete";
  return path in base.text || path in base.assets;
}

function listIn(base: RepoSnapshot, files: Record<string, DraftFile>, prefix: string): string[] {
  const folder = prefix.endsWith("/") ? prefix : `${prefix}/`;
  const paths = new Set<string>();
  for (const path of [...Object.keys(base.text), ...Object.keys(base.assets), ...Object.keys(files)]) {
    if (path.startsWith(folder) && existsIn(base, files, path)) paths.add(path);
  }
  return [...paths].sort();
}

/** The app's single workspace. */
export const workspace = new Workspace();
