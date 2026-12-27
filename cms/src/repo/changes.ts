/**
 * The change log behind the default commit message. Every save records what
 * kind of thing changed and how; this collapses repeated saves of the same
 * thing (so adding then editing an article is still just "Added <slug>") and
 * builds the message the push dialog suggests.
 */
import type { ChangeRecord } from "./types";

/** The prefix every CMS commit message gets (added when pushing). */
export const COMMIT_PREFIX = "[cms]";

/**
 * Records a change, merging it with an earlier change to the same entity.
 * @param changes The current change log.
 * @param change The new change.
 * @returns The updated change log (a new array).
 */
export function recordChange(changes: ChangeRecord[], change: ChangeRecord): ChangeRecord[] {
  const index = changes.findIndex((c) => c.kind === change.kind && c.id === change.id);
  if (index === -1) return [...changes, change];

  const existing = changes[index];
  const next = [...changes];

  if (existing.action === "added" && change.action === "deleted") {
    // Created and then deleted before pushing: nothing happened.
    next.splice(index, 1);
  } else if (existing.action === "added") {
    // Still an addition, just with newer details.
    next[index] = { ...change, action: "added" };
  } else {
    next[index] = change;
  }
  return next;
}

/** "Added", "Edited" or "Deleted" plus a noun, per entity kind. */
function describe(change: ChangeRecord): string {
  const verb = change.action[0].toUpperCase() + change.action.slice(1);
  switch (change.kind) {
    case "article":
      return `${verb} ${change.slug}`;
    case "issue":
      return `${verb} issue ${change.slug}`;
    case "cartoon":
      return `${verb} cartoon ${change.slug}`;
    case "masthead":
      return `${verb} masthead`;
    case "sections":
      return `${verb} sections`;
    case "redirects":
      return `${verb} redirects`;
    case "navigation":
      return `${verb} navigation`;
  }
}

/**
 * The default commit message for a set of changes:
 * "Edited <slug>", "Added issue <slug>", "Edited cartoon <slug>", ..., or
 * "Multiple changes" when more than one thing changed.
 * @param changes The change log.
 */
export function defaultCommitMessage(changes: ChangeRecord[]): string {
  const descriptions = new Set(changes.map(describe));
  if (descriptions.size === 0) return "Updated content";
  if (descriptions.size > 1) return "Multiple changes";
  return [...descriptions][0];
}
