/**
 * Reading, editing and checking the links in the site's top bar,
 * src/config/navigation.ts.
 */
import { isEqual, readExport, updateExport } from "./config-file";
import type { NavDropdown, Navigation, NavItem, NavPage, Section } from "./types";

const EXPORT_NAME = "navigation";

// Room for one side's links on the narrowest desktop screen (1024px), and
// roughly how much a link takes up there, in pixels. Measured on the site; see
// .nav-group in its src/styles/page-layout.css.
const SIDE_WIDTH = 420;
const LETTER_WIDTH = 8.2;
const LINK_PADDING = 10;
const LINK_GAP = 15;

export const isDropdown = (item: NavItem): item is NavDropdown => typeof item === "object" && "items" in item;

/** The slug of the section an item links to, or null if it's not a section. */
export function sectionOf(item: NavItem): string | null {
  if (typeof item === "string") return item;
  return "section" in item ? item.section : null;
}

/** The URL of an item's animation, or "" if it has none. */
export const gifOf = (item: NavItem): string => (typeof item === "object" && "gif" in item && item.gif) || "";

/** An item with another animation, or none. */
export function withGif(item: Exclude<NavItem, NavDropdown>, gif: string): NavItem {
  const section = sectionOf(item);
  if (section !== null) return gif ? { section, gif } : section;
  const { label, href } = item as NavPage;
  return gif ? { label, href, gif } : { label, href };
}

/**
 * Reads the navigation.
 * @param source The source of src/config/navigation.ts.
 * @throws If it isn't in the form the site expects.
 */
export function parseNavigation(source: string): Navigation {
  const value = readExport(source, EXPORT_NAME);
  if (!isNavigation(value)) throw new Error("The navigation isn't in the expected form.");
  return value;
}

/**
 * Writes an edited navigation into the file, leaving its comments, types and
 * the formatting of everything unchanged as they are.
 * @param source The current source of src/config/navigation.ts.
 * @param navigation The new navigation.
 * @returns The new source.
 */
export function updateNavigation(source: string, navigation: Navigation): string {
  const updated = updateExport(source, EXPORT_NAME, navigation);
  // Never save a file that doesn't read back as what was entered.
  if (!isEqual(parseNavigation(updated), navigation)) throw new Error("The navigation couldn't be written to the file.");
  return updated;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNavigation(value: unknown): value is Navigation {
  const isLink = (link: unknown) =>
    typeof link === "string" || (isRecord(link) && typeof link.label === "string" && typeof link.href === "string");
  const isOptional = (text: unknown) => text === undefined || typeof text === "string";
  const isItem = (item: unknown) => {
    if (!isRecord(item)) return isLink(item);
    if ("items" in item) {
      return typeof item.label === "string" && isOptional(item.href) && Array.isArray(item.items) && item.items.every(isLink);
    }
    return isOptional(item.gif) && ("section" in item ? typeof item.section === "string" : isLink(item));
  };
  return isRecord(value) && [value.left, value.right].every((side) => Array.isArray(side) && side.every(isItem));
}

/** Every link in the navigation, including the ones in dropdowns. */
function allLinks({ left, right }: Navigation): Exclude<NavItem, NavDropdown>[] {
  return [...left, ...right].flatMap((item): Exclude<NavItem, NavDropdown>[] => (isDropdown(item) ? item.items : [item]));
}

/** The slugs of the sections in the navigation. */
export function sectionsInNavigation(navigation: Navigation): Set<string> {
  return new Set(allLinks(navigation).map(sectionOf).filter((slug) => slug !== null));
}

/**
 * Everything wrong with a navigation, one message each.
 * @param navigation The navigation.
 * @param sections The magazine's sections.
 */
export function navigationProblems(navigation: Navigation, sections: Section[]): string[] {
  const problems: string[] = [];
  const checkPage = ({ label, href }: { label: string; href?: string }) => {
    if (!label) problems.push(`Every navigation link and dropdown needs a label${href ? ` (see ${href})` : ""}.`);
    if (href !== undefined && !/^(\/(?!\/)\S*|https?:\/\/[^\s/]\S*|mailto:\S+)$/.test(href)) {
      problems.push(`The URL for "${label}" in the navigation must start with /, https:// or mailto:.`);
    }
  };
  for (const item of [...navigation.left, ...navigation.right]) {
    if (!isDropdown(item)) continue;
    checkPage(item);
    if (item.items.length === 0) problems.push(`The "${item.label}" dropdown in the navigation is empty.`);
  }
  for (const link of allLinks(navigation)) {
    const section = sectionOf(link);
    if (section === null) checkPage(link as NavPage);
    else if (!sections.some(({ slug }) => slug === section)) problems.push(`The navigation lists "${section}", but no section has that slug.`);
    const gif = gifOf(link);
    if (gif && !/^(\/(?!\/)|https:\/\/[^\s/])\S*$/.test(gif)) {
      problems.push(`The GIF link for "${navLabel(link, sections)}" in the navigation must start with / or https://.`);
    }
  }
  return problems;
}

/** The name a link or dropdown goes by on the site. */
export function navLabel(item: NavItem, sections: Section[]): string {
  const section = sectionOf(item);
  if (section === null) return (item as NavPage | NavDropdown).label;
  return sections.find(({ slug }) => slug === section)?.name ?? section;
}

/** True if one side of the top bar probably won't fit beside the logo on small desktop screens. */
export function isTooWide(side: NavItem[], sections: Section[]): boolean {
  const widths = side.map((item) => navLabel(item, sections).length * LETTER_WIDTH + LINK_PADDING);
  return widths.reduce((total, width) => total + width + LINK_GAP, -LINK_GAP) > SIDE_WIDTH;
}
