/**
 * Tests for the change log and default commit messages (src/repo/changes.ts).
 */
import { describe, expect, it } from "vitest";
import { defaultCommitMessage, recordChange } from "../src/repo/changes";
import type { ChangeRecord } from "../src/repo/types";

const article = (action: ChangeRecord["action"], id = "a", slug = "fsm"): ChangeRecord => ({ kind: "article", id, action, slug });

describe("defaultCommitMessage", () => {
  it("describes a single change", () => {
    expect(defaultCommitMessage([article("edited")])).toBe("Edited fsm");
    expect(defaultCommitMessage([article("added")])).toBe("Added fsm");
    expect(defaultCommitMessage([{ kind: "issue", id: "i", action: "added", slug: "may-2026" }])).toBe("Added issue may-2026");
    expect(defaultCommitMessage([{ kind: "cartoon", id: "c", action: "edited", slug: "x" }])).toBe("Edited cartoon x");
  });

  it("says Multiple changes for more than one", () => {
    expect(defaultCommitMessage([article("edited"), article("added", "b", "other")])).toBe("Multiple changes");
  });
});

describe("recordChange", () => {
  it("keeps an addition an addition across edits", () => {
    const changes = recordChange(recordChange([], article("added", "new:1", "x")), article("edited", "new:1", "y"));
    expect(changes).toEqual([article("added", "new:1", "y")]);
  });

  it("drops entities added then deleted", () => {
    expect(recordChange([article("added", "new:1")], article("deleted", "new:1"))).toEqual([]);
  });

  it("turns an edit into a deletion", () => {
    expect(recordChange([article("edited")], article("deleted"))).toEqual([article("deleted")]);
  });
});
