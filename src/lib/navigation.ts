import { navigation, type NavDropdown, type NavItem, type NavPage } from "../config/navigation";
import { sections } from "../config/sections";
import { withBase } from "./path";

/** A link in the navigation, ready to render. */
export interface ResolvedLink {
  label: string;
  href: string;
  // The URL of its animation.
  gif?: string;
}

/** A dropdown in the navigation, ready to render. */
export interface ResolvedDropdown {
  label: string;
  href?: string;
  items: ResolvedLink[];
}

/**
 * Looks up a link's label and URL.
 * @param link A section's slug, or a page.
 * @throws If there's no section with that slug.
 */
function resolveLink(link: string | NavPage): ResolvedLink {
  if (typeof link !== "string") return { label: link.label, href: withBase(link.href) };
  const section = sections.find(({ slug }) => slug === link);
  if (!section) {
    throw new Error(`src/config/navigation.ts lists "${link}", but no section in src/config/sections.ts has that slug.`);
  }
  return { label: section.name, href: withBase(`/sections/${section.slug}`) };
}

function resolveItem(item: NavItem): ResolvedLink | ResolvedDropdown {
  if (typeof item === "string") return resolveLink(item);
  if ("items" in item) return resolveDropdown(item);
  return {
    ...resolveLink("section" in item ? item.section : item),
    gif: item.gif === undefined ? undefined : withBase(item.gif),
  };
}

function resolveDropdown({ label, href, items }: NavDropdown): ResolvedDropdown {
  return { label, href: href === undefined ? undefined : withBase(href), items: items.map(resolveLink) };
}

/** True if a navigation item is a dropdown rather than a link. */
export function isDropdown(item: ResolvedLink | ResolvedDropdown): item is ResolvedDropdown {
  return "items" in item;
}

/** The items on each side of the logo (see src/config/navigation.ts). */
export const navLeft = navigation.left.map(resolveItem);
export const navRight = navigation.right.map(resolveItem);
