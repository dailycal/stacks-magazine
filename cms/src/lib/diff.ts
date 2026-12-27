/**
 * Line diffs of text files for the push dialog, in the style of GitHub's: the
 * changed lines with a few lines of context, and the changed words within a
 * line marked (an article's paragraph is one long line, so without that it'd
 * be hard to see what changed).
 */
import { diffWordsWithSpace, structuredPatch } from "diff";

/** A run of text in a line; `changed` marks the words that differ. */
export interface DiffPart {
  text: string;
  changed: boolean;
}

/** One line of a diff, with its line number before and/or after. */
export interface DiffLine {
  type: "context" | "added" | "deleted";
  before?: number;
  after?: number;
  parts: DiffPart[];
}

/** A group of nearby changes. */
export interface DiffHunk {
  // "@@ -1,4 +1,5 @@"
  header: string;
  lines: DiffLine[];
}

export interface FileDiff {
  hunks: DiffHunk[];
  added: number;
  deleted: number;
}

// Unchanged lines shown around each change, as on GitHub.
const CONTEXT = 3;

// Lines sharing less than this much of their text are treated as unrelated, so
// they're shown as replaced outright, without marking every word.
const MIN_SIMILARITY = 0.4;

/**
 * Diffs two versions of a text file.
 * @param before The old text ("" for a new file).
 * @param after The new text ("" for a deleted file).
 */
export function diffText(before: string, after: string): FileDiff {
  const patch = structuredPatch("", "", before, after, "", "", { context: CONTEXT });
  let added = 0;
  let deleted = 0;

  const hunks = patch.hunks.map((hunk): DiffHunk => {
    let beforeLine = hunk.oldStart;
    let afterLine = hunk.newStart;
    const lines: DiffLine[] = [];
    for (const raw of hunk.lines) {
      const parts = [{ text: raw.slice(1), changed: false }];
      if (raw[0] === "+") {
        lines.push({ type: "added", after: afterLine++, parts });
        added++;
      } else if (raw[0] === "-") {
        lines.push({ type: "deleted", before: beforeLine++, parts });
        deleted++;
      } else if (raw[0] === " ") {
        lines.push({ type: "context", before: beforeLine++, after: afterLine++, parts });
      }
      // ("\ No newline at end of file" isn't worth showing.)
    }
    markChangedWords(lines);
    return { header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`, lines };
  });

  return { hunks, added, deleted };
}

/** Pairs up each run of deleted lines with the added lines after it, and marks the words that differ. */
function markChangedWords(lines: DiffLine[]) {
  let i = 0;
  while (i < lines.length) {
    const start = i;
    while (lines[i]?.type === "deleted") i++;
    const middle = i;
    while (lines[i]?.type === "added") i++;
    for (let n = 0; n < Math.min(middle - start, i - middle); n++) markPair(lines[start + n], lines[middle + n]);
    if (i === start) i++;
  }
}

function markPair(deleted: DiffLine, added: DiffLine) {
  const [oldText, newText] = [deleted.parts[0].text, added.parts[0].text];
  const words = diffWordsWithSpace(oldText, newText);
  const shared = words.filter((word) => !word.added && !word.removed).reduce((sum, word) => sum + word.value.trim().length, 0);
  if (shared < MIN_SIMILARITY * Math.max(oldText.trim().length, newText.trim().length)) return;
  deleted.parts = words.filter((word) => !word.added).map((word) => ({ text: word.value, changed: word.removed }));
  added.parts = words.filter((word) => !word.removed).map((word) => ({ text: word.value, changed: word.added }));
}
