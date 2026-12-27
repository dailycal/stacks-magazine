/**
 * Path conventions of the stacks-magazine repo: where each kind of content
 * lives, and how the paths written in content files map to repo paths. Mirrors
 * the rules in the site's README and its build-time validation
 * (src/content.config.ts, src/lib/issues.ts, src/lib/cartoons.ts), so that
 * anything the CMS writes passes the site's build.
 *
 * Inside the CMS every file is named by its repo path ("src/assets/images/
 * issue-april-2026/fsm/one.jpg"). Content files refer to images by a path
 * relative to themselves ("../../assets/images/..." from an article,
 * "../assets/covers/..." from issues.json), by a site-root path for a public/
 * file ("/x.jpg"), or by a full URL. toRepoPath()/fromRepoPath() convert.
 */

// Valid months, in order. Issue dates are "<full lowercase month>-<year>".
export const MONTHS = [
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
] as const;

export type Month = (typeof MONTHS)[number];

// Repo files and folders.
export const CONTENT_DIR = "src/content";
export const ISSUES_JSON = "src/content/issues.json";
export const CARTOONS_DIR = "src/content/cartoons";
export const NO_ISSUE_FOLDER = "no-issue";
export const SECTIONS_TS = "src/config/sections.ts";
export const MASTHEAD_TS = "src/config/masthead.ts";
export const NAVIGATION_TS = "src/config/navigation.ts";
export const PUBLIC_DIR = "public";
export const REDIRECTS_FILE = "public/_redirects";
export const IMAGES_DIR = "src/assets/images";
export const COVERS_DIR = "src/assets/covers";
export const CARTOON_IMAGES_DIR = "src/assets/images/cartoons";

// Image types Astro can import (and the cartoon loader accepts, minus svg/gif).
export const IMAGE_EXTENSIONS = ["avif", "gif", "jpeg", "jpg", "png", "svg", "webp"];
export const CARTOON_IMAGE_EXTENSIONS = ["avif", "png", "jpg", "jpeg", "webp"];

// Lowercase words joined by hyphens, as required for slugs by the site.
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// "april-2026"
export const ISSUE_DATE_PATTERN = new RegExp(`^(?:${MONTHS.join("|")})-\\d{4}$`);

// "YYYY-MM-DD"
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// "issue-april-2026"
const ISSUE_FOLDER_PATTERN = new RegExp(`^issue-((?:${MONTHS.join("|")})-\\d{4})$`);

// "2026-10-04-catholic" -> date + slug (no-issue article file names)
const DATED_SLUG_PATTERN = /^(\d{4}-\d{2}-\d{2})-(.+)$/;

/**
 * Turns arbitrary text into a URL-safe slug ("The Thinking Man’s Magazine" ->
 * "the-thinking-mans-magazine").
 * @param text The text to slugify.
 * @returns The slug (possibly empty).
 */
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents
    .replace(/['’‘`]/g, "") // drop apostrophes instead of hyphenating them
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Builds an issue date slug ("april-2026") from its parts.
 * @param month The full lowercase month.
 * @param year The 4-digit year.
 */
export function issueDate(month: Month, year: number | string): string {
  return `${month}-${year}`;
}

/**
 * Splits an issue date slug into its month and year. Returns null if it isn't
 * a valid issue date.
 * @param date An issue date slug, e.g. "april-2026".
 */
export function parseIssueDate(date: string): { month: Month; year: number } | null {
  if (!ISSUE_DATE_PATTERN.test(date)) return null;
  const [month, year] = date.split("-");
  return { month: month as Month, year: Number(year) };
}

/**
 * Human-readable issue date ("april-2026" -> "April 2026").
 * @param date An issue date slug.
 */
export function formatIssueDate(date: string): string {
  const parsed = parseIssueDate(date);
  if (!parsed) return date;
  return `${parsed.month[0].toUpperCase()}${parsed.month.slice(1)} ${parsed.year}`;
}

/**
 * Sort key for issue dates, so issues can be ordered chronologically
 * (larger is newer). Invalid dates sort first.
 * @param date An issue date slug.
 */
export function issueDateSortKey(date: string): number {
  const parsed = parseIssueDate(date);
  if (!parsed) return -1;
  return parsed.year * 12 + MONTHS.indexOf(parsed.month);
}

/**
 * The content folder name for an issue ("april-2026" -> "issue-april-2026"),
 * or "no-issue" for articles outside of any issue.
 * @param issue The issue date slug, or null for no issue.
 */
export function articleFolder(issue: string | null): string {
  return issue ? `issue-${issue}` : NO_ISSUE_FOLDER;
}

/**
 * The issue date slug a content folder belongs to ("issue-april-2026" ->
 * "april-2026"), or null for "no-issue" (or anything else).
 * @param folder A folder name directly inside src/content.
 */
export function issueOfFolder(folder: string): string | null {
  return ISSUE_FOLDER_PATTERN.exec(folder)?.[1] ?? null;
}

/**
 * The file base name (and URL segment) of an article. No-issue articles are
 * prefixed with their publish date ("2026-10-04-catholic"), as the site's build
 * requires.
 * @param slug The article's slug, without any date prefix.
 * @param issue The issue date slug, or null for no issue.
 * @param publishDate The article's publish date, "YYYY-MM-DD".
 */
export function articleBaseName(slug: string, issue: string | null, publishDate: string): string {
  return issue ? slug : `${publishDate}-${slug}`;
}

/**
 * The repo path of an article's .mdx file.
 * @param slug The article's slug, without any date prefix.
 * @param issue The issue date slug, or null for no issue.
 * @param publishDate The article's publish date, "YYYY-MM-DD".
 */
export function articlePath(slug: string, issue: string | null, publishDate: string): string {
  return `${CONTENT_DIR}/${articleFolder(issue)}/${articleBaseName(slug, issue, publishDate)}.mdx`;
}

/**
 * The repo folder an article's images live in, e.g.
 * "src/assets/images/issue-april-2026/fsm".
 * @param articleRepoPath The repo path of the article's .mdx file.
 */
export function articleImageDir(articleRepoPath: string): string {
  const { folder, baseName } = splitArticlePath(articleRepoPath)!;
  return `${IMAGES_DIR}/${folder}/${baseName}`;
}

/**
 * Breaks an article's repo path into its parts. Returns null if the path isn't
 * an article (src/content/<folder>/<name>.md(x), not a cartoon).
 * @param repoPath A repo path.
 */
export function splitArticlePath(
  repoPath: string,
): { folder: string; baseName: string; issue: string | null; slug: string } | null {
  const match = /^src\/content\/([^/]+)\/([^/]+)\.mdx?$/.exec(repoPath);
  if (!match) return null;
  const [, folder, baseName] = match;
  if (folder === "cartoons") return null;
  const issue = issueOfFolder(folder);
  // No-issue articles carry their date in the file name; the slug is the rest.
  const slug = issue ? baseName : (DATED_SLUG_PATTERN.exec(baseName)?.[2] ?? baseName);
  return { folder, baseName, issue, slug };
}

/** True if a repo path is an article .mdx/.md file. */
export function isArticlePath(repoPath: string): boolean {
  return splitArticlePath(repoPath) !== null;
}

/** The repo path of a cartoon's JSON file. */
export function cartoonPath(slug: string): string {
  return `${CARTOONS_DIR}/${slug}.json`;
}

/** True if a string is a full external URL rather than a path. */
export function isExternalUrl(src: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(src);
}

/**
 * The repo path a content file's image reference points at, or the reference
 * itself if it's an external URL.
 *   "../../assets/images/x/y.jpg" from src/content/issue-a/b.mdx -> "src/assets/images/x/y.jpg"
 *   "/x.jpg" (a public/ file)                                    -> "public/x.jpg"
 *   "https://example.org/x.jpg"                                  -> unchanged
 * @param ref The path or URL as written in the file.
 * @param fromDir The repo folder of the file it's written in.
 */
export function toRepoPath(ref: string, fromDir: string): string {
  if (isExternalUrl(ref)) return ref;
  if (ref.startsWith("/")) return `${PUBLIC_DIR}${ref}`;
  return joinPath(fromDir, ref);
}

/**
 * The reverse of toRepoPath(): how a file in `fromDir` refers to a repo path
 * (relative for src/ files, site-root for public/ files, URLs unchanged).
 * @param repoPath The repo path (or URL).
 * @param fromDir The repo folder of the file it'll be written in.
 */
export function fromRepoPath(repoPath: string, fromDir: string): string {
  if (isExternalUrl(repoPath)) return repoPath;
  if (repoPath.startsWith(`${PUBLIC_DIR}/`)) return repoPath.slice(PUBLIC_DIR.length);
  return relativePath(fromDir, repoPath);
}

/** Resolves a relative path against a folder ("a/b", "../c" -> "a/c"). */
export function joinPath(dir: string, relative: string): string {
  const parts = dir.split("/").filter(Boolean);
  for (const segment of relative.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return parts.join("/");
}

/** The relative path from a folder to a file ("src/content/a", "src/assets/x" -> "../../assets/x"). */
export function relativePath(fromDir: string, to: string): string {
  const from = fromDir.split("/").filter(Boolean);
  const target = to.split("/").filter(Boolean);
  let common = 0;
  while (common < from.length && common < target.length - 1 && from[common] === target[common]) common++;
  const up = from.length - common;
  const rest = target.slice(common).join("/");
  return up === 0 ? `./${rest}` : `${"../".repeat(up)}${rest}`;
}

/**
 * Splits a path into its folder and file name ("a/b/c.jpg" -> ["a/b", "c.jpg"]).
 */
export function splitPath(path: string): [dir: string, file: string] {
  const index = path.lastIndexOf("/");
  return [path.slice(0, index), path.slice(index + 1)];
}

/** The folder of a path ("a/b/c.jpg" -> "a/b"). */
export function dirOf(path: string): string {
  return splitPath(path)[0];
}

/** A file name without its extension ("c.tar.jpg" -> "c.tar"). */
export function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "");
}

/** A file's lowercase extension, without the dot ("C.JPG" -> "jpg"). */
export function extensionOf(fileName: string): string {
  return /\.([^./]+)$/.exec(fileName)?.[1].toLowerCase() ?? "";
}

/** True if a path names an image file Astro can import. */
export function isImagePath(path: string): boolean {
  return IMAGE_EXTENSIONS.includes(extensionOf(path));
}
