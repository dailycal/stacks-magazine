/**
 * Pushing an editor's changes: one atomic commit on the branch, made with the
 * git data API (blobs -> tree -> commit -> move branch), so there's no clone
 * and a push either fully lands or doesn't happen at all.
 *
 * Before committing, every changed file is checked against the version the
 * editor started from. If someone else changed one of them on GitHub in the
 * meantime, the push is refused as a conflict instead of overwriting their work.
 */
import { COMMIT_PREFIX } from "../repo/changes";
import { GitHubClient, GitHubError, type NewTreeEntry } from "./github";

/**
 * One file operation of a push. `baseSha` is the file's blob sha when the
 * editor started changing it (null if it didn't exist yet).
 */
export type PushFileOp =
  | { op: "text"; path: string; baseSha: string | null; text: string }
  | { op: "upload"; path: string; baseSha: string | null; data: Blob }
  | { op: "copy"; path: string; baseSha: string | null; sha: string }
  | { op: "delete"; path: string; baseSha: string | null };

/** A pushed commit. */
export interface PushResult {
  commitSha: string;
  commitUrl: string;
}

// The only places the CMS writes to: content files, images, the masthead,
// the navigation, the sections and the redirects. A bug that tried to write anywhere else (site code, workflows,
// other config) is refused.
const WRITABLE_PATH = /^(src\/content\/[^/].*\.(mdx?|json)|src\/assets\/(images|covers)\/[^/].*|src\/config\/(masthead|navigation|sections)\.ts|public\/_redirects)$/;

// Retries when the branch moves between our check and our ref update.
const MAX_ATTEMPTS = 3;

/** Thrown when files changed on GitHub since the editor loaded them. */
export class ConflictError extends Error {
  constructor(readonly paths: string[]) {
    super(
      `${paths.length === 1 ? "This file was" : "These files were"} changed on GitHub since you started editing: ` +
        `${paths.join(", ")}. Discard your changes to ${paths.length === 1 ? "it" : "them"} and redo them, so ` +
        `nobody's work is overwritten.`,
    );
  }
}

/**
 * Checks a push's message and paths.
 * @throws Error if anything is off.
 */
export function validatePush(message: string, files: PushFileOp[]) {
  if (message.trim() === "") throw new Error("A commit message is required.");
  if (files.length === 0) throw new Error("There are no changes to push.");

  const seen = new Set<string>();
  for (const file of files) {
    const segments = file.path.split("/");
    if (!WRITABLE_PATH.test(file.path) || segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
      throw new Error(`The CMS can't write to ${file.path}.`);
    }
    if (seen.has(file.path)) throw new Error(`${file.path} is changed twice.`);
    seen.add(file.path);
  }
}

/**
 * Commits a set of changes to the branch.
 * @param github The pushing editor's client.
 * @param message The commit message, without the "[cms]" prefix.
 * @param files What to change.
 * @returns The new commit.
 * @throws ConflictError, or GitHubError.
 */
export async function pushChanges(github: GitHubClient, message: string, files: PushFileOp[]): Promise<PushResult> {
  validatePush(message, files);
  const fullMessage = `${COMMIT_PREFIX} ${message.trim()}`;

  // Blob shas for new content don't depend on the branch head, so upload them once.
  let blobs: Map<string, string> | null = null;

  for (let attempt = 1; ; attempt++) {
    const head = await github.getBranchHead();
    await checkForConflicts(github, head.treeSha, files);
    blobs ??= await createBlobs(github, files);

    const entries: NewTreeEntry[] = files.map((file) => ({
      path: file.path,
      mode: "100644",
      type: "blob",
      sha: blobs!.get(file.path) ?? null,
    }));

    const treeSha = await github.createTree(head.treeSha, entries);
    const commitSha = await github.createCommit(fullMessage, treeSha, head.commitSha);
    try {
      await github.updateBranch(commitSha);
      return { commitSha, commitUrl: GitHubClient.commitUrl(commitSha) };
    } catch (error) {
      // 422: the branch moved since we read it. Re-check and rebuild on the new head.
      if (error instanceof GitHubError && error.status === 422 && attempt < MAX_ATTEMPTS) continue;
      throw error;
    }
  }
}

/**
 * Compares each file's current sha on the branch with the sha the editor
 * started from.
 * @throws ConflictError listing every file that changed.
 */
async function checkForConflicts(github: GitHubClient, treeSha: string, files: PushFileOp[]) {
  const current = new Map<string, string>();
  for (const entry of await github.getTreeRecursive(treeSha)) {
    if (entry.type === "blob") current.set(entry.path, entry.sha);
  }

  const conflicts = files
    .filter((file) => (current.get(file.path) ?? null) !== file.baseSha)
    // Writing exactly what's already there isn't a conflict (e.g. a move
    // that someone else already made).
    .filter((file) => !(file.op === "copy" && current.get(file.path) === file.sha))
    .filter((file) => !(file.op === "delete" && !current.has(file.path)))
    .map((file) => file.path);

  if (conflicts.length > 0) throw new ConflictError(conflicts);
}

/**
 * Uploads the contents of every written file as a blob.
 * @returns Blob sha by path (deleted paths are absent).
 */
async function createBlobs(github: GitHubClient, files: PushFileOp[]): Promise<Map<string, string>> {
  const shas = new Map<string, string>();
  for (const file of files) {
    switch (file.op) {
      case "text":
        shas.set(file.path, await github.createBlob(new Blob([file.text], { type: "text/plain" })));
        break;
      case "upload":
        shas.set(file.path, await github.createBlob(file.data));
        break;
      case "copy":
        // An existing blob (a moved/renamed file): no upload needed.
        shas.set(file.path, file.sha);
        break;
      case "delete":
        break;
    }
  }
  return shas;
}
