/**
 * Reading and editing the About page's masthead, src/config/masthead.ts.
 */
import { isEqual, readExport, updateExport } from "./config-file";
import type { Masthead } from "./types";

const EXPORT_NAME = "masthead";

/**
 * Reads the masthead.
 * @param source The source of src/config/masthead.ts.
 * @throws If it isn't in the form the About page expects.
 */
export function parseMasthead(source: string): Masthead {
  const value = readExport(source, EXPORT_NAME);
  if (!isMasthead(value)) throw new Error("The masthead isn't in the expected form.");
  return value;
}

/**
 * Writes an edited masthead into the file, leaving its comments, types and
 * the formatting of everything unchanged as they are.
 * @param source The current source of src/config/masthead.ts.
 * @param masthead The new masthead.
 * @returns The new source.
 */
export function updateMasthead(source: string, masthead: Masthead): string {
  const updated = updateExport(source, EXPORT_NAME, masthead);
  // Never save a file that doesn't read back as what was entered.
  if (!isEqual(parseMasthead(updated), masthead)) {
    throw new Error("The masthead couldn't be written to the file.");
  }
  return updated;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMasthead(value: unknown): value is Masthead {
  const isPerson = (person: unknown) =>
    isRecord(person) && typeof person.name === "string" && (person.url === undefined || typeof person.url === "string");
  const isEntry = (entry: unknown) =>
    isRecord(entry) && typeof entry.role === "string" && Array.isArray(entry.people) && entry.people.every(isPerson);
  const isSection = (section: unknown) =>
    isRecord(section) &&
    (section.heading === undefined || typeof section.heading === "string") &&
    Array.isArray(section.entries) &&
    section.entries.every(isEntry);
  return isRecord(value) && Object.values(value).every(isSection);
}
