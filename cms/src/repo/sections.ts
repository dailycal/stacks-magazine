/**
 * Reading and editing the magazine's sections, src/config/sections.ts.
 */
import { isEqual, readExport, updateExport } from "./config-file";
import type { Section } from "./types";

const EXPORT_NAME = "sections";

// Sections whose articles the site's code treats specially, by name (see
// src/components/ArticlePage.astro), so they can't be renamed or deleted here.
const SPECIAL_SECTIONS = new Set(["From the Stacks", "Photo Essays"]);

/** True if the site's code depends on a section, so it has to keep its name. */
export function isBuiltIn(section: Section): boolean {
  return Boolean(section.customPage) || SPECIAL_SECTIONS.has(section.name);
}

/**
 * Reads the `sections` list from src/config/sections.ts.
 * @param source The file's source.
 */
export function parseSections(source: string): Section[] {
  return readExport(source, EXPORT_NAME) as Section[];
}

/**
 * Writes an edited section list into the file, leaving its comments, types and
 * the formatting of everything unchanged as they are.
 * @param source The current source of src/config/sections.ts.
 * @param sections The new sections.
 * @returns The new source.
 */
export function updateSections(source: string, sections: Section[]): string {
  const updated = updateExport(source, EXPORT_NAME, sections);
  // Never save a file that doesn't read back as what was entered.
  if (!isEqual(parseSections(updated), sections)) throw new Error("The sections couldn't be written to the file.");
  return updated;
}

/**
 * Sections in the order the site lists them: by homepageOrder, then the ones
 * left off the homepage.
 */
export function inHomepageOrder(sections: Section[]): Section[] {
  const rank = (section: Section) => (section.homepageOrder < 0 ? Infinity : section.homepageOrder);
  return [...sections].sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)));
}
