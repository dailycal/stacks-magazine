/**
 * Tests for editing the sections file in place (src/repo/sections.ts), on the
 * site's real file.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { inHomepageOrder, parseSections, updateSections } from "../src/repo/sections";

const REAL = readFileSync(path.resolve(import.meta.dirname, "../../src/config/sections.ts"), "utf8");
const sections = parseSections(REAL);

describe("the site's sections file", () => {
  it("is unchanged by saving it as it is", () => {
    expect(updateSections(REAL, inHomepageOrder(sections))).toBe(REAL);
  });

  it("only changes the edited description", () => {
    const [first, ...rest] = sections;
    const updated = updateSections(REAL, [{ ...first, description: "News." }, ...rest]);
    expect(updated).toBe(REAL.replace(JSON.stringify(first.description), '"News."'));
  });

  it("writes a new section like the others, and keeps the comments", () => {
    const updated = updateSections(REAL, [...sections, { name: "Poetry", slug: "poetry", description: "Poems.", homepageOrder: -1 }]);
    expect(updated).toBe(
      REAL.replace(/\n\];/, `
  {
    name: "Poetry",
    slug: "poetry",
    description: "Poems.",
    homepageOrder: -1,
  },
];`),
    );
  });
});
