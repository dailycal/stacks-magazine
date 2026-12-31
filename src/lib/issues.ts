import type { ImageMetadata } from "astro";
import { getCollection, type CollectionEntry } from "astro:content";
import { z } from "astro/zod";
import issueData from "../content/issues.json";
import { sections } from "../config/sections";
import { withBase } from "./path";

// Valid months
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

// Articles should live in directories named issue-<full lowercase month>-<4-digit year>, e.g. "issue-april-2026".
const ISSUE_DIR_PATTERN = new RegExp(`^issue-(?:${MONTHS.join("|")})-\\d{4}$`);

/**
 * Strips the "issue-" prefix from a content directory name. Throws if the directory name isn't
 * "issue-<full lowercase month>-<4-digit year>".
 * @param dirName The name of the directory containing the issue's articles.
 * @returns The issue slug.
 */
export function parseIssueDirName(dirName: string): string {
  if (!ISSUE_DIR_PATTERN.test(dirName)) {
    throw new Error(
      `Invalid issue directory name "${dirName}" in src/content: expected ` +
      `"issue-<full lowercase month>-<4-digit year>", e.g. "issue-april-2026".`,
    );
  }
  return dirName.slice("issue-".length);
}

// Per-issue metadata, defined in src/content/issues.json. The homepage renders
// the most recent entry's cover and the topbar its `issue` label. "Most
// recent" is decided by `date`, not array order, but keep the file
// newest-first for readability.
const issueSchema = z.strictObject({
  // Display label, e.g. "Issue II".
  issue: z.string().min(1),
  // Issue slug, matching its content folder minus "issue-", e.g. "april-2026".
  date: z.string().regex(new RegExp(`^(?:${MONTHS.join("|")})-\\d{4}$`), {
    message: 'expected "<full lowercase month>-<4-digit year>", e.g. "april-2026"',
  }),
  // Path to the cover image, relative to issues.json, e.g.
  // "../assets/covers/issue-april-2026.jpg".
  cover: z.string().regex(/^\.\.?\//, { message: 'expected a path relative to issues.json, e.g. "../assets/covers/x.jpg"' }),
  // Full URL or site-root path to the issue PDF, or "" if there isn't one.
  pdf: z.union([z.literal(""), z.url(), z.string().regex(/^\/(?!\/)/)]),
  // "" if uncredited.
  coverAuthor: z.string(),
  // Optional: physical print copies of this issue are for sale.
  printSale: z
    .strictObject({
      // Stripe Payment Link the buyer checks out through.
      paymentLink: z.url(),
      // Price in US dollars, e.g. 5.
      price: z.number().positive(),
      // The sale's highlight color as "#rrggbb" (the bar's background and the
      // box's accents), e.g. picked from the cover. The text colors used with
      // it are derived from it (see printSaleColorStyle()).
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/, { message: 'expected a hex color like "#fe3778"' }),
      // When the sale ends, as an ISO 8601 timestamp with its UTC offset so
      // the time zone is explicit, e.g. "2027-01-01T00:00:00-08:00" for
      // midnight Pacific time (PST is -08:00, PDT is -07:00).
      expires: z.iso.datetime({ offset: true }),
    })
    .optional(),
});

export type Issue = z.infer<typeof issueSchema>;

const issuesSchema = z
  .array(issueSchema)
  .min(1)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, index) => {
      if (seen.has(entry.date)) {
        ctx.addIssue({ code: "custom", path: [index, "date"], message: `duplicate date "${entry.date}"` });
      }
      seen.add(entry.date);
    });
  });

export type PrintSale = NonNullable<Issue["printSale"]>;

function loadIssues(): Issue[] {
  const result = issuesSchema.safeParse(issueData);
  if (!result.success) {
    throw new Error(`Invalid src/content/issues.json:\n${z.prettifyError(result.error)}`);
  }
  const buildTime = Date.now();
  return result.data.map(({ printSale, ...issue }) => {
    // A print sale that has already ended by build time is dropped here, so
    // nothing downstream can render it. (Pages also hide a sale client-side
    // once it ends after the build; see the print sale expiry script in
    // PageLayout.astro.)
    if (printSale && Date.parse(printSale.expires) <= buildTime) {
      console.warn(
        `[issues] The print sale for ${issue.issue} (${issue.date}) ended at ` +
          `${printSale.expires}; leaving it out of the build. Remove its ` +
          "`printSale` from src/content/issues.json to silence this warning.",
      );
      printSale = undefined;
    }
    return {
      ...issue,
      // Add base path to pdf paths
      pdf: issue.pdf ? withBase(issue.pdf) : "",
      ...(printSale && { printSale }),
    };
  });
}

export const issues: Issue[] = loadIssues();

/**
 * The page that shows an issue's PDF (src/pages/reader/).
 * @param issue An issue with a `pdf`.
 */
export function readerHref(issue: Issue): string {
  return withBase(`/reader/${issue.date}`);
}

/**
 * Every issue whose print sale is still running at build time.
 * @returns The issues with a `printSale`, newest first.
 */
export function getPrintSaleIssues(): (Issue & { printSale: PrintSale })[] {
  return issues
    .filter((issue): issue is Issue & { printSale: PrintSale } => Boolean(issue.printSale))
    .sort((a, b) => issueSlugToDate(b.date).getTime() - issueSlugToDate(a.date).getTime());
}

// sRGB relative luminance of a "#rrggbb" color (WCAG 2 definition).
function luminance([r, g, b]: number[]): number {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

// WCAG contrast ratio between two colors given as [r, g, b].
function contrast(a: number[], b: number[]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const toRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb: number[]) =>
  "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

const DARK_TEXT = [17, 17, 17]; // --color-text, #111
const WHITE = [255, 255, 255];

/**
 * The CSS custom properties a print sale's promos are styled with, derived
 * from its `color`: the color itself (--color-print-sale), the text color
 * that reads best on it, dark or white (--color-print-sale-ink), and a shade
 * of it dark enough for small text on white at WCAG AA's 4.5:1
 * (--color-print-sale-deep; the color itself when it already is).
 * @param sale The print sale.
 * @returns An inline `style` value setting the three properties.
 */
export function printSaleColorStyle(sale: PrintSale): string {
  const color = toRgb(sale.color);
  const ink = contrast(color, DARK_TEXT) >= contrast(color, WHITE) ? DARK_TEXT : WHITE;
  // Darken in whole-percent steps, rounding each step to the color that's
  // actually emitted, so the 4.5:1 check holds for the hex value itself.
  let deep = color;
  for (let percent = 100; percent >= 0 && contrast(deep, WHITE) < 4.5; percent--) {
    deep = color.map((v) => Math.round((v * percent) / 100));
  }
  return `--color-print-sale: ${sale.color}; --color-print-sale-ink: ${toHex(ink)}; --color-print-sale-deep: ${toHex(deep)}`;
}

/**
 * Formats a print sale price in US dollars: whole dollars without cents
 * ("$5"), anything else with them ("$5.50").
 * @param price The price in dollars.
 * @returns The formatted price.
 */
export function formatPrice(price: number): string {
  return Number.isInteger(price) ? `$${price}` : `$${price.toFixed(2)}`;
}

// Content folder for articles that aren't part of any issue. They're served
// at /articles/<slug> instead of /issues/<issue>/<slug>.
const NO_ISSUE_DIR = "no-issue";

/**
 * Throws if a no-issue article's slug doesn't start with its publish date as
 * yyyy-mm-dd, e.g. "2026-10-04-catholic" for an article published 2026-10-04.
 * @param slug The article's slug.
 * @param publishDate The article's publishDate.
 */
function assertNoIssueSlug(slug: string, publishDate: Date) {
  const date = publishDate.toISOString().slice(0, 10);
  if (!slug.startsWith(`${date}-`)) {
    throw new Error(
      `Invalid slug "${slug}" in src/content/${NO_ISSUE_DIR}: expected it to start ` +
      `with its publishDate as "yyyy-mm-dd-", e.g. "${date}-${slug}".`,
    );
  }
}

export interface ArticleWithSlugs {
  // Undefined for articles in the no-issue folder.
  issue: string | undefined;
  slug: string;
  entry: CollectionEntry<"articles">;
}

export interface TocArticle {
  href: string;
  title: string;
  subheadline?: string;
}

export interface TocGroup {
  category: string;
  articles: TocArticle[];
}

/**
 * Gets every article in the collection with its issue and article slugs formatted.
 * @returns A promise resolving to an array of article objects with issue and slug properties.
 */
export async function getAllArticles(): Promise<ArticleWithSlugs[]> {
  const entries = await getCollection("articles");
  return entries.map((entry) => {
    const [dirName, slug] = entry.id.split("/");
    const issue = dirName === NO_ISSUE_DIR ? undefined : parseIssueDirName(dirName);
    if (!issue) assertNoIssueSlug(slug, entry.data.publishDate);
    return { issue, slug, entry };
  });
}

// Every page file, e.g. "/src/pages/issues/december-2026/flock.astro".
const pageFiles = Object.keys(import.meta.glob("/src/pages/**/*.astro"));

/**
 * Whether the default article page should be built for an article: true unless
 * it has `customPlacement`, which means it has its own page file.
 * @throws If that page file isn't at the article's URL, where every link to the
 *   article goes.
 */
export function usesDefaultPage({ issue, slug, entry }: ArticleWithSlugs): boolean {
  if (!entry.data.customPlacement) return true;
  const page = `/src/pages/${issue ? `issues/${issue}` : "articles"}/${slug}`;
  if (!pageFiles.includes(`${page}.astro`) && !pageFiles.includes(`${page}/index.astro`)) {
    throw new Error(
      `src/content/${entry.id} has customPlacement, but it has no page of its own, so links to it would be dead. ` +
        `Add one at ${page.slice(1)}.astro, or remove customPlacement.`,
    );
  }
  return false;
}

/**
 * The site URL for an article: /issues/<issue>/<slug>, or /articles/<slug>
 * when it isn't part of an issue.
 * @param article An article from getAllArticles().
 * @returns The base-prefixed article path.
 */
export function articleHref({ issue, slug }: Pick<ArticleWithSlugs, "issue" | "slug">): string {
  return withBase(issue ? `/issues/${issue}/${slug}` : `/articles/${slug}`);
}

/**
 * Sort comparator: newest publishDate first, then alphabetically by title for
 * articles published the same day (e.g. a whole issue).
 */
export function newestFirst(a: ArticleWithSlugs, b: ArticleWithSlugs): number {
  return (
    b.entry.data.publishDate.getTime() - a.entry.data.publishDate.getTime() ||
    a.entry.data.title.localeCompare(b.entry.data.title)
  );
}

function toTocArticle(article: ArticleWithSlugs): TocArticle {
  return {
    href: articleHref(article),
    title: article.entry.data.title,
    subheadline: article.entry.data.subheadline,
  };
}

/**
 * Sort comparator for section names: the order set by `homepageOrder` in
 * src/config/sections.ts, so sections appear in the same order in every
 * table of contents. Sections with a negative `homepageOrder` (left off the
 * homepage) go last.
 */
function bySectionOrder(a: string, b: string): number {
  const order = (name: string) => {
    const position = sections.find((section) => section.name === name)?.homepageOrder ?? -1;
    return position < 0 ? Infinity : position;
  };
  return order(a) - order(b) || a.localeCompare(b);
}

/**
 * Groups one issue's articles by section for a table-of-contents listing:
 * newest first within each section, sections in their configured order (see
 * bySectionOrder). Used by the issues page and each issue's page for their
 * "In This Issue" listings.
 * @param issue The issue slug (e.g. "april-2026") to filter articles down to.
 * @param articles Every article across all issues (e.g. from getAllArticles()).
 * @returns The issue's articles grouped into TOC sections.
 */
export function buildTableOfContents(issue: string, articles: ArticleWithSlugs[]): TocGroup[] {
  const issueArticles = articles.filter((article) => article.issue === issue);

  const bySection = new Map<string, ArticleWithSlugs[]>();
  for (const article of issueArticles) {
    const section = article.entry.data.section;
    const group = bySection.get(section) ?? [];
    group.push(article);
    bySection.set(section, group);
  }

  for (const group of bySection.values()) {
    group.sort(newestFirst);
  }

  return Array.from(bySection.entries())
    .sort(([sectionA], [sectionB]) => bySectionOrder(sectionA, sectionB))
    .map(([category, group]) => ({
      category,
      articles: group.map(toTocArticle),
    }));
}

// How many of a section's newest articles the homepage lists.
const HOMEPAGE_ARTICLES_PER_SECTION = 3;

/**
 * The homepage's table of contents: every section that has articles and a
 * non-negative `homepageOrder` (see src/config/sections.ts), in that order,
 * each listing its newest articles across all issues.
 * @param articles Every article across all issues (e.g. from getAllArticles()).
 * @returns The homepage's articles grouped into TOC sections.
 */
export function buildHomepageTableOfContents(articles: ArticleWithSlugs[]): TocGroup[] {
  return sections
    .filter((section) => section.homepageOrder >= 0)
    .sort((a, b) => bySectionOrder(a.name, b.name))
    .map((section) => ({
      category: section.name,
      articles: articles
        .filter((article) => article.entry.data.section === section.name)
        .sort(newestFirst)
        .slice(0, HOMEPAGE_ARTICLES_PER_SECTION)
        .map(toTocArticle),
    }))
    .filter((group) => group.articles.length > 0);
}

/**
 * Parses an issue slug (e.g. "april-2026") into a Date representing the 1st of that month.
 * @param issue The issue slug.
 * @returns A Date for the 1st of that issue's month.
 */
export function issueSlugToDate(issue: string): Date {
  const match = issue.match(/^([a-z]+)-(\d{4})$/);
  if (!match) {
    throw new Error(`Invalid issue slug "${issue}" — expected "<month>-<year>".`);
  }
  const [, month, year] = match;
  const monthIndex = MONTHS.indexOf(month);
  if (monthIndex === -1) {
    throw new Error(`Invalid issue slug "${issue}" — "${month}" isn't a valid month name.`);
  }
  return new Date(Number(year), monthIndex, 1);
}

/**
 * Formats an issue slug (e.g. "april-2026") as a human-readable "Month Year" label.
 * @param issue The issue slug.
 * @returns The formatted label, e.g. "April 2026".
 */
export function formatIssueDate(issue: string): string {
  const date = issueSlugToDate(issue);
  return date.toLocaleString("en-US", { month: "long", year: "numeric" });
}

/**
 * The `issues` config entry with the most recent `date`. Used for the topbar
 * issue number, where the content collection isn't needed.
 * @returns The newest issue metadata entry.
 */
export function getMostRecentIssueMeta(): Issue {
  return [...issues]
    .sort((a, b) => issueSlugToDate(b.date).getTime() - issueSlugToDate(a.date).getTime())[0];
}

/**
 * The most recent issue slug among the given article folders (plain max by
 * date, e.g. "april-2026").
 * @param articleIssues Issue slugs taken from article folders.
 * @returns The newest issue slug.
 */
export function mostRecentIssueFolder(articleIssues: string[]): string {
  const unique = Array.from(new Set(articleIssues));
  if (unique.length === 0) {
    throw new Error("mostRecentIssueFolder: no article issues given.");
  }
  return unique
    .map((issue) => ({ issue, date: issueSlugToDate(issue) }))
    .sort((a, b) => b.date.getTime() - a.date.getTime())[0].issue;
}

/**
 * The current issue's metadata, validated against the content folders: the
 * newest `issues` config entry must have the same `date` as the newest issue
 * folder in src/content, otherwise this throws. Call this from a page that
 * always builds (e.g. the homepage) so a content folder can't ship without its
 * issues.json entry.
 * @param articleIssues Issue slugs taken from article folders (e.g. from getAllArticles()).
 * @returns The newest issue metadata entry.
 */
export function getCurrentIssue(articleIssues: string[]): Issue {
  const meta = getMostRecentIssueMeta();
  const folder = mostRecentIssueFolder(articleIssues);
  if (meta.date !== folder) {
    throw new Error(
      `Issue mismatch: the most recent entry in src/content/issues.json is ` +
      `"${meta.date}", but the most recent issue folder in src/content is ` +
      `"issue-${folder}". Add or correct the issues.json entry so its \`date\` ` +
      `matches the newest content folder.`,
    );
  }
  return meta;
}

// Every cover image, keyed by its project-root path (e.g.
// "/src/assets/covers/issue-april-2026.jpg").
const coverImages = import.meta.glob<ImageMetadata>(
  "/src/assets/covers/*.{avif,png,jpg,jpeg,webp}",
  { eager: true, import: "default" },
);

/**
 * The project-root path an issue's `cover` points to, e.g.
 * "../assets/covers/x.jpg" (relative to src/content/issues.json) ->
 * "/src/assets/covers/x.jpg".
 * @param issue The issue whose cover path to resolve.
 * @returns The cover's project-root path.
 */
export function issueCoverPath(issue: Issue): string {
  return new URL(issue.cover, "file:///src/content/issues.json").pathname;
}

/**
 * Resolves an issue's cover image (its `cover` field, a path relative to
 * issues.json). Shared by IssueCoverArt.astro (rendering the cover) and
 * SEO.astro (the default social share image).
 * @param issue The issue whose cover to resolve.
 * @returns The cover image, or undefined if there's no such file.
 */
export function resolveIssueCoverImage(issue: Issue): ImageMetadata | undefined {
  return coverImages[issueCoverPath(issue)];
}
