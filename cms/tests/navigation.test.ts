/**
 * Tests for editing the top bar's links in place (src/repo/navigation.ts), on
 * the site's real file.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { gifOf, isTooWide, navigationProblems, parseNavigation, sectionsInNavigation, updateNavigation, withGif } from "../src/repo/navigation";
import { parseSections } from "../src/repo/sections";
import type { NavDropdown, NavItem } from "../src/repo/types";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (file: string) => readFileSync(path.join(ROOT, "src/config", file), "utf8");
const REAL = read("navigation.ts");
const SECTIONS = parseSections(read("sections.ts"));

describe("the site's navigation file", () => {
  const navigation = parseNavigation(REAL);

  it("is valid, fits, and is unchanged by saving it as it is", () => {
    expect(navigationProblems(navigation, SECTIONS)).toEqual([]);
    expect(isTooWide(navigation.left, SECTIONS) || isTooWide(navigation.right, SECTIONS)).toBe(false);
    expect(updateNavigation(REAL, navigation)).toBe(REAL);
  });

  it("links to GIFs that exist", () => {
    const gifs = [...navigation.left, ...navigation.right].map(gifOf).filter((gif) => gif.startsWith("/"));
    for (const gif of gifs) expect(existsSync(path.join(ROOT, "public", gif)), gif).toBe(true);
  });

  it("keeps comments and types through edits", () => {
    const left = [...navigation.left].reverse().map((item) => withGif(item as string, "https://example.org/x.gif"));
    const updated = updateNavigation(REAL, { left, right: [...navigation.right, { label: "Shop", href: "/shop" }] });
    const types = (source: string) => source.slice(0, source.indexOf("export const navigation"));
    expect(types(updated)).toBe(types(REAL));
    expect(parseNavigation(updated).left).toEqual(left);
  });

  it("can turn a dropdown's label into a link and back", () => {
    const [visuals, ...rest] = navigation.right;
    const linked = updateNavigation(REAL, { ...navigation, right: [{ ...(visuals as NavDropdown), href: "/visuals" }, ...rest] });
    expect(parseNavigation(linked).right[0]).toMatchObject({ label: "Visuals", href: "/visuals" });
    expect(parseNavigation(updateNavigation(linked, navigation))).toEqual(navigation);
  });
});

describe("sectionsInNavigation", () => {
  it("includes sections with GIFs and in dropdowns", () => {
    const left: NavItem[] = ["a", { section: "b", gif: "/b.gif" }, { label: "X", href: "/x" }];
    expect([...sectionsInNavigation({ left, right: [{ label: "D", items: ["c"] }] })]).toEqual(["a", "b", "c"]);
  });
});

describe("isTooWide", () => {
  it("goes by the names' lengths", () => {
    const side = SECTIONS.map(({ slug }) => slug);
    expect(isTooWide(side, SECTIONS)).toBe(true);
    expect(isTooWide([{ label: "Everything", items: side }], SECTIONS)).toBe(false);
  });
});
