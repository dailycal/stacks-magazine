/**
 * Tests for editing the masthead file in place (src/repo/masthead.ts and
 * src/repo/config-file.ts), on the site's real file.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { updateExport } from "../src/repo/config-file";
import { parseMasthead, updateMasthead } from "../src/repo/masthead";
import type { Masthead } from "../src/repo/types";

const REAL = readFileSync(path.resolve(import.meta.dirname, "../../src/config/masthead.ts"), "utf8");

const comments = (source: string) => source.split("\n").filter((line) => line.trim().startsWith("//"));

/** Edits a file's masthead, checking the result reads back as edited. */
function edit(source: string, change: (masthead: Masthead) => void): string {
  const masthead = structuredClone(parseMasthead(source));
  change(masthead);
  const updated = updateMasthead(source, masthead);
  expect(parseMasthead(updated)).toEqual(masthead);
  return updated;
}

/** The lines removed from and added to a file, in order. */
function changedLines(before: string, after: string) {
  const [a, b] = [before.split("\n"), after.split("\n")];
  return { removed: a.filter((line) => !b.includes(line)), added: b.filter((line) => !a.includes(line)) };
}

describe("the site's masthead file", () => {
  it("is unchanged by saving it as it is", () => {
    expect(edit(REAL, () => {})).toBe(REAL);
  });

  it("only changes the edited name", () => {
    const { name } = parseMasthead(REAL).staff.entries[0].people[0];
    const updated = edit(REAL, (m) => void (m.staff.entries[0].people[0].name = 'Jo "JJ" O\'Neil'));
    expect(updated).toBe(REAL.replace(JSON.stringify(name), '"Jo \\"JJ\\" O\'Neil"'));
  });

  it("keeps every comment and the types through edits to every section", () => {
    const updated = edit(REAL, (m) => {
      for (const section of Object.values(m)) {
        section.entries.reverse();
        section.entries.splice(1, 1);
        section.entries.push({ role: "New role", people: [{ name: "A" }, { name: "B", url: "https://b.org" }] });
        section.entries[0].people.unshift({ name: "First" });
      }
    });
    expect(comments(updated)).toEqual(comments(REAL));
    const types = (source: string) => source.slice(0, source.indexOf("// Staff section"));
    expect(types(updated)).toBe(types(REAL));
  });
});

const FILE = `// Top comment.
export const masthead: Masthead = {
  // Staff section
  staff: {
    entries: [
      // Runs everything
      { role: "Editor", people: [{ name: "Ann" }] }, // since 2025
      { role: "Publisher", people: [{ name: "Bob" }] },
      // Nobody else yet
    ],
  },
  /* Credits */
  credits: {
    heading: "Credits",
    entries: [
      {
        role: "Website by",
        people: [
          // Lead
          { name: "Cat" },
          {
            name: "Dan",
            url: "https://dan.org"
          }
        ],
      },
    ],
  },
};
`;

describe("updateMasthead", () => {
  it("moves an item's comments with it", () => {
    const updated = edit(FILE, (m) => void m.staff.entries.reverse());
    expect(updated).toBe(
      FILE.replace(/ {6}\/\/ Runs[\s\S]*?"Bob" }\] },\n/, `      { role: "Publisher", people: [{ name: "Bob" }] },
      // Runs everything
      { role: "Editor", people: [{ name: "Ann" }] }, // since 2025
`),
    );
  });

  it("keeps an item's comments when it's edited while another is removed", () => {
    const updated = edit(FILE, (m) => {
      m.credits.entries[0].people = [{ name: "Cat Smith" }];
    });
    expect(changedLines(FILE, updated).added).toEqual(['          { name: "Cat Smith" },']);
    expect(updated).toContain("// Lead\n");
  });

  it("drops only a removed item's comments", () => {
    const updated = edit(FILE, (m) => void m.staff.entries.shift());
    expect(comments(updated).map((line) => line.trim())).toEqual(["// Top comment.", "// Staff section", "// Nobody else yet", "// Lead"]);
  });

  it("adds and removes links", () => {
    const added = edit(FILE, (m) => void (m.staff.entries[0].people[0].url = "https://ann.org"));
    expect(added).toContain('{ role: "Editor", people: [{ name: "Ann", url: "https://ann.org" }] }, // since 2025');
    const removed = edit(FILE, (m) => void delete m.credits.entries[0].people[1].url);
    expect(changedLines(FILE, removed)).toEqual({ removed: ['            url: "https://dan.org"'], added: [] });
  });

  it("breaks up a line that gets too long", () => {
    const people = ["Alexandra Longname", "Bartholomew Longname", "Christopher Longname"].map((name) => ({ name }));
    const updated = edit(FILE, (m) => void (m.staff.entries[1].people = people));
    expect(updated).toContain(`      {
        role: "Publisher",
        people: [
          { name: "Alexandra Longname" },
          { name: "Bartholomew Longname" },
          { name: "Christopher Longname" },
        ],
      },
      // Nobody else yet
`);
  });

  it("refuses a file that isn't a masthead", () => {
    expect(() => parseMasthead("export const about = {};")).toThrow(/Couldn't find/);
    expect(() => parseMasthead("export const masthead = { staff: { entries: [{ role: 1 }] } };")).toThrow(/expected form/);
    expect(() => parseMasthead("export const masthead = { staff: load() };")).toThrow(/Unsupported value/);
  });
});

describe("updateExport", () => {
  it("fills and empties lists", () => {
    expect(updateExport("export const a = { b: [] };", "a", { b: [1, 2] })).toBe("export const a = { b: [1, 2] };");
    expect(updateExport("export const a = {\n  b: [\n    1,\n  ],\n};", "a", { b: [] })).toBe("export const a = {\n  b: [],\n};");
  });
});
