/**
 * Content models. Each mirrors a schema in the stacks-magazine repo (see its
 * src/content.config.ts, src/lib/issues.ts and src/config/*.ts).
 */

/**
 * An article's frontmatter. See the "Frontmatter" table in the site's README
 * for what each field does.
 */
export interface ArticleFrontmatter {
  title: string;
  subheadline?: string;
  excerpt?: string;
  authors: string[];
  // "YYYY-MM-DD"
  publishDate: string;
  // Must match a non-customPage section name in src/config/sections.ts.
  section: string;
  // Issue folder name, e.g. "issue-april-2026". Absent for no-issue articles.
  issue?: string;
  staffAttribution?: boolean;
  // Repo path of the image ("src/assets/images/..." or "public/..."), or a
  // full URL. Written to the file relative to the article (see paths.ts).
  featuredImage?: string;
  featuredImageAlt?: string;
  featuredImageCaption?: string;
  skipFeaturedImage?: boolean;
  // The article has its own page file in the site's code, which loads it by
  // its path, instead of the default article page. The editor warns about it.
  customPlacement?: boolean;
  keywords?: string[];
  // Any other keys found in the file, kept as-is so nothing is lost on save.
  extra?: Record<string, unknown>;
  // The keys as ordered in the original file, so a save keeps that order (and
  // keeps fields that were explicitly empty, like `featuredImageAlt: ""`).
  keyOrder?: string[];
}

/** An issue's optional print sale (see "Selling print copies" in the site's README). */
export interface PrintSale {
  // Stripe Payment Link.
  paymentLink: string;
  // US dollars.
  price: number;
  // "#rrggbb"
  color: string;
  // ISO 8601 timestamp with its UTC offset, e.g. "2027-01-01T00:00:00-08:00".
  expires: string;
}

/** An entry of src/content/issues.json, as stored. */
export interface Issue {
  // Display label, e.g. "Issue II".
  issue: string;
  // Issue date slug, e.g. "april-2026".
  date: string;
  // Path to the cover image relative to issues.json ("../assets/covers/x.jpg").
  cover: string;
  // Print PDF URL, or "" if there isn't one.
  pdf: string;
  // Cover artist, or "" if uncredited.
  coverAuthor: string;
  printSale?: PrintSale;
}

/** A cartoon's JSON file, src/content/cartoons/<slug>.json. */
export interface Cartoon {
  slug: string;
  title: string;
  author: string;
  // "YYYY-MM-DD"
  date: string;
}

/** src/config/sections.ts's Section. */
export interface Section {
  name: string;
  slug: string;
  description: string;
  // Position in every table of contents; -1 leaves it off the homepage.
  homepageOrder: number;
  // Section with its own pages (e.g. Editorial Cartoons); not usable by articles.
  customPage?: boolean;
}

/** A person in the masthead; `url` links their name. */
export interface MastheadPerson {
  name: string;
  url?: string;
}

/** A role in the masthead, and who holds it. */
export interface MastheadEntry {
  role: string;
  people: MastheadPerson[];
}

/** A section of the masthead, e.g. Editors. The first has no heading. */
export interface MastheadSection {
  heading?: string;
  entries: MastheadEntry[];
}

/** src/config/masthead.ts's masthead: its sections by key ("staff", "editors", ...). */
export type Masthead = Record<string, MastheadSection>;

/** A page linked from the top bar, other than a section. */
export interface NavPage {
  label: string;
  // A path on the site, or a full URL.
  href: string;
}

/** A link in a dropdown: a section's slug, or another page. */
export type NavLink = string | NavPage;

/** A dropdown in the top bar. With `href`, its label is a link too. */
export interface NavDropdown {
  label: string;
  href?: string;
  items: NavLink[];
}

/** A section in the top bar with an animation. Without one, it's just the slug. */
export interface NavSection {
  section: string;
  gif?: string;
}

/** Something directly in the top bar. `gif` is the URL of an animation. */
export type NavItem = string | NavSection | (NavPage & { gif?: string }) | NavDropdown;

/** src/config/navigation.ts's navigation: what's on each side of the logo. */
export interface Navigation {
  left: NavItem[];
  right: NavItem[];
}

/** A snapshot of the repo's files the CMS works with, at one commit. */
export interface RepoSnapshot {
  // The branch head commit the snapshot was taken at.
  headSha: string;
  // Text files the CMS edits (content) or reads (config), by repo path.
  text: Record<string, { sha: string; text: string }>;
  // Binary files (images under src/assets and public/), by repo path.
  assets: Record<string, { sha: string; size: number }>;
}

/** The kinds of content a change can be attributed to. */
export type EntityKind = "article" | "issue" | "cartoon" | "masthead" | "sections" | "redirects" | "navigation";

/** What happened to an entity, for the commit message. */
export type ChangeAction = "added" | "edited" | "deleted";

/**
 * One logical change, recorded on save so the default commit message can be
 * built (see changes.ts).
 */
export interface ChangeRecord {
  kind: EntityKind;
  // Stable id: the entity's original repo path/key, or "new:<uuid>" for
  // entities created in this set of changes.
  id: string;
  action: ChangeAction;
  // The entity's current slug (articles/cartoons) or date (issues).
  slug: string;
  // The entity's current repo path (articles/cartoons) or date (issues), to
  // find its record again.
  path?: string;
}
