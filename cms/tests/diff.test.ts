/**
 * Tests for the push dialog's diffs (src/lib/diff.ts).
 */
import { describe, expect, it } from "vitest";
import { diffText } from "../src/lib/diff";

const LINES = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
const file = (lines: string[]) => `${lines.join("\n")}\n`;

describe("diffText", () => {
  it("shows changes with context, line numbers and counts", () => {
    const { hunks, added, deleted } = diffText(file(LINES), file(LINES.with(9, "something else entirely")));
    expect([added, deleted]).toEqual([1, 1]);
    expect(hunks).toHaveLength(1);
    expect(hunks[0].header).toBe("@@ -7,7 +7,7 @@");
    expect(hunks[0].lines.map((line) => [line.type, line.before, line.after])).toEqual([
      ["context", 7, 7],
      ["context", 8, 8],
      ["context", 9, 9],
      ["deleted", 10, undefined],
      ["added", undefined, 10],
      ["context", 11, 11],
      ["context", 12, 12],
      ["context", 13, 13],
    ]);
  });

  it("marks the changed words within a similar line", () => {
    const { hunks } = diffText("The quick brown fox jumps.\n", "The quick red fox jumps.\n");
    const marked = hunks[0].lines.map((line) => line.parts.filter((part) => part.changed).map((part) => part.text));
    expect(marked).toEqual([["brown"], ["red"]]);
    expect(hunks[0].lines[1].parts.map((part) => part.text).join("")).toBe("The quick red fox jumps.");
  });

  it("doesn't mark words in unrelated lines", () => {
    const { hunks } = diffText("The quick brown fox.\n", "Something the else entirely.\n");
    expect(hunks[0].lines.every((line) => line.parts.every((part) => !part.changed))).toBe(true);
  });

  it("shows new and deleted files whole", () => {
    expect(diffText("", file(LINES))).toMatchObject({ added: 20, deleted: 0 });
    expect(diffText(file(LINES), "")).toMatchObject({ added: 0, deleted: 20 });
  });

  it("separates distant changes into hunks", () => {
    expect(diffText(file(LINES), file(LINES.with(0, "x").with(19, "y"))).hunks).toHaveLength(2);
  });
});
