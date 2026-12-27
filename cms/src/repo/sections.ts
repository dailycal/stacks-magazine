/**
 * Reading the site configuration in src/config/sections.ts (the magazine's
 * sections), which the article editor's section dropdown is built from.
 */
import { readExport } from "./config-file";
import type { Section } from "./types";

/**
 * Reads the `sections` list from src/config/sections.ts.
 * @param source The file's source.
 */
export function parseSections(source: string): Section[] {
  return readExport(source, "sections") as Section[];
}
