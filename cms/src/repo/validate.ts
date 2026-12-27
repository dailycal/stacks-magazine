/**
 * The checks the site's build makes on content, run in the CMS before a push
 * so a push can't break the deploy. Mirrors src/content.config.ts,
 * src/lib/issues.ts and src/lib/cartoons.ts in the site; keep them in step.
 *
 * Problems that already exist on GitHub aren't the editor's fault, so the push
 * dialog only blocks on problems a push would introduce (see newProblems()).
 */
import { splitArticle } from "./frontmatter";
import { parseMasthead } from "./masthead";
import { parseMdx } from "./mdx";
import { navigationProblems, parseNavigation } from "./navigation";
import { pageUrls } from "./pages";
import {
  CARTOON_IMAGE_EXTENSIONS,
  CARTOON_IMAGES_DIR,
  CARTOONS_DIR,
  CONTENT_DIR,
  DATE_PATTERN,
  ISSUE_DATE_PATTERN,
  ISSUES_JSON,
  MASTHEAD_TS,
  NAVIGATION_TS,
  NO_ISSUE_FOLDER,
  REDIRECTS_FILE,
  SECTIONS_TS,
  SLUG_PATTERN,
  dirOf,
  extensionOf,
  isExternalUrl,
  issueDateSortKey,
  issueOfFolder,
  splitArticlePath,
  splitPath,
  stripExtension,
  toRepoPath,
} from "./paths";
import { parseRedirects, redirectProblems } from "./redirects";
import { parseSections } from "./sections";

/** Read access to the repo (the workspace, base or with drafts applied). */
export interface RepoReader {
  readText(path: string): string | null;
  exists(path: string): boolean;
  list(prefix: string): string[];
}

const ISSUE_KEYS = new Set(["issue", "date", "cover", "pdf", "coverAuthor", "printSale"]);
const PRINT_SALE_KEYS = new Set(["paymentLink", "price", "color", "expires"]);
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const URL_PATTERN = /^https?:\/\/\S+$/;

/**
 * Every problem that would fail the site's build or break its redirects, one
 * message each.
 * @param repo The repo to check.
 */
export function validateRepo(repo: RepoReader): string[] {
  const problems: string[] = [];
  validateIssues(repo, problems);
  validateArticles(repo, problems);
  validateCartoons(repo, problems);
  validateMasthead(repo, problems);
  validateNavigation(repo, problems);
  problems.push(...redirectProblems(parseRedirects(repo.readText(REDIRECTS_FILE) ?? ""), pageUrls(repo)));
  return problems;
}

/**
 * Problems in `after` that weren't already in `before`.
 * @param before The branch as it is on GitHub.
 * @param after The branch with the drafts applied.
 */
export function newProblems(before: RepoReader, after: RepoReader): string[] {
  const existing = new Set(validateRepo(before));
  return validateRepo(after).filter((problem) => !existing.has(problem));
}

/** Checks issues.json, and that it matches the issue folders. */
function validateIssues(repo: RepoReader, problems: string[]) {
  const dates = new Set<string>();
  const text = repo.readText(ISSUES_JSON);
  let entries: unknown;
  try {
    entries = JSON.parse(text ?? "");
  } catch (error) {
    problems.push(`${ISSUES_JSON} isn't valid JSON: ${(error as Error).message}`);
    return;
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    problems.push(`${ISSUES_JSON} must be a list with at least one issue.`);
    return;
  }

  for (const raw of entries) {
    const entry = (raw ?? {}) as Record<string, unknown>;
    const where = `${ISSUES_JSON} (${typeof entry.date === "string" ? entry.date : "an entry"})`;
    for (const key of Object.keys(entry)) if (!ISSUE_KEYS.has(key)) problems.push(`${where}: unknown field "${key}".`);
    if (typeof entry.issue !== "string" || !entry.issue) problems.push(`${where}: the issue name is missing.`);
    if (typeof entry.date !== "string" || !ISSUE_DATE_PATTERN.test(entry.date)) {
      problems.push(`${where}: the date must look like "april-2026".`);
    } else if (dates.has(entry.date)) {
      problems.push(`${ISSUES_JSON}: two issues have the date "${entry.date}".`);
    } else {
      dates.add(entry.date);
    }
    if (typeof entry.cover !== "string" || !/^\.\.?\//.test(entry.cover)) {
      problems.push(`${where}: the cover must be a path relative to issues.json.`);
    } else if (!repo.exists(toRepoPath(entry.cover, CONTENT_DIR))) {
      problems.push(`${where}: the cover image ${toRepoPath(entry.cover, CONTENT_DIR)} doesn't exist.`);
    }
    if (typeof entry.pdf !== "string" || (entry.pdf !== "" && !URL_PATTERN.test(entry.pdf) && !/^\/(?!\/)/.test(entry.pdf))) {
      problems.push(`${where}: the PDF must be a URL or empty.`);
    }
    if (typeof entry.coverAuthor !== "string") problems.push(`${where}: the cover artist must be text (or empty).`);
    if (entry.printSale !== undefined) validatePrintSaleEntry(entry.printSale, where, problems);
  }

  // The homepage's build requires the newest issue to be the newest issue
  // folder that has articles (src/lib/issues.ts, getCurrentIssue()).
  const folders = new Set(
    repo
      .list(CONTENT_DIR)
      .map((path) => splitArticlePath(path)?.issue)
      .filter((issue): issue is string => Boolean(issue)),
  );
  const newest = (values: Iterable<string>) => [...values].sort((a, b) => issueDateSortKey(b) - issueDateSortKey(a))[0];
  const newestIssue = newest(dates);
  const newestFolder = newest(folders);
  if (newestIssue && newestFolder && newestIssue !== newestFolder) {
    problems.push(
      `The newest issue (${newestIssue}) has no articles yet, but the site's homepage needs the newest issue to have ` +
        `articles. Add at least one article to it before pushing.`,
    );
  }
  for (const folder of folders) {
    if (!dates.has(folder)) problems.push(`Articles are filed under issue-${folder}, but there's no ${folder} issue in ${ISSUES_JSON}.`);
  }
}

function validatePrintSaleEntry(raw: unknown, where: string, problems: string[]) {
  const sale = (raw ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(sale)) if (!PRINT_SALE_KEYS.has(key)) problems.push(`${where}: unknown print sale field "${key}".`);
  if (typeof sale.paymentLink !== "string" || !URL_PATTERN.test(sale.paymentLink)) problems.push(`${where}: the print sale's payment link must be a URL.`);
  if (typeof sale.price !== "number" || !(sale.price > 0)) problems.push(`${where}: the print sale's price must be a positive number.`);
  if (typeof sale.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(sale.color)) problems.push(`${where}: the print sale's color must look like "#fe3778".`);
  if (typeof sale.expires !== "string" || !ISO_WITH_OFFSET.test(sale.expires)) {
    problems.push(`${where}: the print sale's end time must be an ISO timestamp with its UTC offset.`);
  }
}

/** Checks every article's folder, file name, frontmatter and images. */
function validateArticles(repo: RepoReader, problems: string[]) {
  let sectionNames = new Set<string>();
  let customSections = new Set<string>();
  try {
    const sections = parseSections(repo.readText(SECTIONS_TS) ?? "");
    sectionNames = new Set(sections.map((section) => section.name));
    customSections = new Set(sections.filter((section) => section.customPage).map((section) => section.name));
  } catch (error) {
    problems.push(`Couldn't read ${SECTIONS_TS}: ${(error as Error).message}`);
  }

  for (const path of repo.list(CONTENT_DIR)) {
    if (!/\.mdx?$/.test(path) || path.startsWith(`${CARTOONS_DIR}/`)) continue;
    const parts = splitArticlePath(path);
    if (!parts) {
      problems.push(`${path}: articles must be directly inside an issue-<month>-<year> or ${NO_ISSUE_FOLDER} folder.`);
      continue;
    }
    if (parts.folder !== NO_ISSUE_FOLDER && !issueOfFolder(parts.folder)) {
      problems.push(`${path}: "${parts.folder}" isn't a valid issue folder name (e.g. issue-april-2026).`);
      continue;
    }

    const dir = dirOf(path);
    let frontmatter;
    let body;
    try {
      ({ frontmatter, body } = splitArticle(repo.readText(path) ?? "", dir));
    } catch (error) {
      problems.push(`${path}: ${(error as Error).message}`);
      continue;
    }
    if (!frontmatter.title) problems.push(`${path}: the title is missing.`);
    if (!DATE_PATTERN.test(frontmatter.publishDate) || Number.isNaN(Date.parse(frontmatter.publishDate))) {
      problems.push(`${path}: the publish date must be a valid YYYY-MM-DD date.`);
    } else if (parts.folder === NO_ISSUE_FOLDER && !parts.baseName.startsWith(`${frontmatter.publishDate}-`)) {
      problems.push(`${path}: articles without an issue must be named after their publish date (${frontmatter.publishDate}-...).`);
    }
    if (sectionNames.size > 0 && !sectionNames.has(frontmatter.section)) {
      problems.push(`${path}: "${frontmatter.section}" isn't a section in ${SECTIONS_TS}.`);
    } else if (customSections.has(frontmatter.section)) {
      problems.push(`${path}: articles can't be filed under "${frontmatter.section}".`);
    }
    const images: string[] = [];
    if (frontmatter.featuredImage && !isExternalUrl(frontmatter.featuredImage)) images.push(frontmatter.featuredImage);
    try {
      images.push(...parseMdx(body, dir).context.imports.map(([, image]) => image));
    } catch (error) {
      problems.push(`${path}: the MDX has an error: ${(error as Error).message}`);
    }
    for (const image of images) {
      if (!repo.exists(image)) problems.push(`${path}: the image ${image} doesn't exist.`);
    }
  }
}

/** Checks that cartoon files and images match up (src/lib/cartoons.ts). */
function validateCartoons(repo: RepoReader, problems: string[]) {
  const images = new Map<string, number>();
  for (const path of repo.list(CARTOON_IMAGES_DIR)) {
    if (dirOf(path) !== CARTOON_IMAGES_DIR || !CARTOON_IMAGE_EXTENSIONS.includes(extensionOf(path))) continue;
    const name = stripExtension(splitPath(path)[1]);
    images.set(name, (images.get(name) ?? 0) + 1);
  }
  for (const [name, count] of images) if (count > 1) problems.push(`${CARTOON_IMAGES_DIR}: ${count} images are named "${name}".`);

  const slugs = new Set<string>();
  for (const path of repo.list(CARTOONS_DIR)) {
    if (!path.endsWith(".json") || dirOf(path) !== CARTOONS_DIR) continue;
    const fileName = stripExtension(splitPath(path)[1]);
    let cartoon: Record<string, unknown>;
    try {
      cartoon = JSON.parse(repo.readText(path) ?? "");
    } catch (error) {
      problems.push(`${path} isn't valid JSON: ${(error as Error).message}`);
      continue;
    }
    const slug = String(cartoon.slug ?? "");
    slugs.add(slug);
    if (!SLUG_PATTERN.test(slug)) problems.push(`${path}: the slug "${slug}" must be lowercase words joined by hyphens.`);
    if (slug !== fileName) problems.push(`${path}: the slug "${slug}" doesn't match the file name.`);
    if (typeof cartoon.title !== "string" || typeof cartoon.author !== "string") problems.push(`${path}: the title and author must be text.`);
    if (typeof cartoon.date !== "string" || Number.isNaN(Date.parse(cartoon.date))) problems.push(`${path}: the date must be a valid date.`);
    if (!images.has(slug)) problems.push(`${path}: there's no image named "${slug}" in ${CARTOON_IMAGES_DIR}.`);
  }
  for (const name of images.keys()) {
    if (!slugs.has(name)) problems.push(`${CARTOON_IMAGES_DIR}/${name}: there's no matching ${CARTOONS_DIR}/${name}.json.`);
  }
}

/** Checks that the masthead is there and in the form the About page reads. */
function validateMasthead(repo: RepoReader, problems: string[]) {
  try {
    parseMasthead(repo.readText(MASTHEAD_TS) ?? "");
  } catch (error) {
    problems.push(`Couldn't read ${MASTHEAD_TS}: ${(error as Error).message}`);
  }
}

/** Checks that the navigation only lists sections that exist (src/lib/navigation.ts). */
function validateNavigation(repo: RepoReader, problems: string[]) {
  try {
    const sections = parseSections(repo.readText(SECTIONS_TS) ?? "");
    problems.push(...navigationProblems(parseNavigation(repo.readText(NAVIGATION_TS) ?? ""), sections));
  } catch (error) {
    problems.push(`Couldn't read ${NAVIGATION_TS}: ${(error as Error).message}`);
  }
}
