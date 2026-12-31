/**
 * Content operations: reading articles, issues and cartoons out of the
 * workspace, and saving/deleting them as the right set of file changes.
 *
 * This is where the stacks-magazine repo's conventions are applied (see its
 * README): where files go, how they're named, and what has to move together.
 * E.g. moving an article to another issue also moves its image folder and
 * rewrites its image imports, and changing an issue's date moves every
 * article and image of that issue.
 */
import { serializeFrontmatter, splitArticle } from "../repo/frontmatter";
import { parseMasthead, updateMasthead } from "../repo/masthead";
import { imageSources, mapImageSources, serializeMdx, type MdxContext, type PMNode } from "../repo/mdx";
import {
  gifOf,
  isDropdown,
  navigationProblems,
  parseNavigation,
  sectionOf,
  sectionsInNavigation,
  updateNavigation,
  withGif,
} from "../repo/navigation";
import { articleUrl, cartoonUrl, issueUrl, localUrl, pageUrls, readerUrl } from "../repo/pages";
import {
  isRaw,
  movePage,
  parseRedirects,
  redirectProblems,
  serializeRedirects,
  tidyRedirect,
  type PageMove,
  type RedirectGroup,
} from "../repo/redirects";
import { inHomepageOrder, isBuiltIn, parseSections, updateSections } from "../repo/sections";
import {
  CARTOON_IMAGE_EXTENSIONS,
  CARTOON_IMAGES_DIR,
  CARTOONS_DIR,
  CONTENT_DIR,
  COVERS_DIR,
  DATE_PATTERN,
  IMAGES_DIR,
  ISSUE_DATE_PATTERN,
  ISSUES_JSON,
  MASTHEAD_TS,
  NAVIGATION_TS,
  REDIRECTS_FILE,
  SECTIONS_TS,
  SLUG_PATTERN,
  articleBaseName,
  articleImageDir,
  articlePath,
  dirOf,
  extensionOf,
  fromRepoPath,
  isArticlePath,
  issueDateSortKey,
  splitArticlePath,
  splitPath,
  stripExtension,
  toRepoPath,
} from "../repo/paths";
import type { ArticleFrontmatter, Cartoon, ChangeRecord, EntityKind, Issue, Masthead, Navigation, NavItem, NavLink, NavPage, PrintSale, Section } from "../repo/types";
import { SITE_URL } from "./config";
import { isUploadSrc, resolveUpload, type UploadRef } from "./uploads";
import type { Transaction, Workspace } from "./workspace";

/** A user-facing validation error (shown in the editor, not as a crash). */
export class ValidationError extends Error {}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * The stable change-log id for an entity, so repeated saves of the same thing
 * merge into one change. Entities created in this set of changes get a
 * "new:" id; existing ones use their key (repo path, or issue date).
 * @param ws The workspace.
 * @param kind The entity kind.
 * @param key The entity's current key, or null for a brand new entity.
 */
export function changeId(ws: Workspace, kind: EntityKind, key: string | null): string {
  if (key !== null) {
    const existing = ws.drafts.changes.find((c) => c.kind === kind && c.path === key);
    if (existing) return existing.id;
    // A different entity used to live at this key and has moved away; this one is new.
    if (!ws.drafts.changes.some((c) => c.kind === kind && c.id === key)) return key;
  }
  return `new:${crypto.randomUUID()}`;
}

/** The indentation a JSON file uses (falls back to `fallback` for new files). */
function jsonIndent(text: string | null, fallback: string): string {
  if (!text) return fallback;
  if (/\n\t/.test(text)) return "\t";
  return /\n( +)\S/.exec(text)?.[1] ?? fallback;
}

/** Writes a JSON file, keeping its existing indentation. */
function writeJson(tx: Transaction, path: string, value: unknown, fallbackIndent: string) {
  tx.writeText(path, `${JSON.stringify(value, null, jsonIndent(tx.readText(path), fallbackIndent))}\n`);
}

/**
 * A free repo path for a new file in a folder: the file name as-is, or with
 * "-2", "-3", ... appended if taken.
 * @param tx The transaction (for existence checks).
 * @param dir Repo folder.
 * @param fileName Desired file name.
 * @param reserved Paths already claimed in this save.
 */
function freePath(tx: Transaction, dir: string, fileName: string, reserved: Set<string>): string {
  const cleanName = fileName.replace(/[^\w.-]+/g, "-").replace(/^-+/, "") || "image.jpg";
  const ext = extensionOf(cleanName);
  const stem = stripExtension(cleanName);
  for (let n = 1; ; n++) {
    const candidate = `${dir}/${n === 1 ? stem : `${stem}-${n}`}${ext ? `.${ext}` : ""}`;
    if (!reserved.has(candidate) && !tx.exists(candidate)) {
      reserved.add(candidate);
      return candidate;
    }
  }
}

/** Moves every file under one repo folder to another. */
function moveFolder(tx: Transaction, fromDir: string, toDir: string) {
  if (fromDir === toDir) return;
  for (const file of tx.list(fromDir)) {
    const target = toDir + file.slice(fromDir.length);
    if (tx.exists(target)) throw new ValidationError(`Can't move ${file}: ${target} already exists.`);
    tx.move(file, target);
  }
}

/**
 * Keeps old links working after a page's URL changed (or a page was added
 * where a redirect used to be). Call it once the page's files are in place.
 */
function redirectMovedPage(tx: Transaction, move: PageMove) {
  const groups = parseRedirects(tx.readText(REDIRECTS_FILE) ?? "");
  const text = serializeRedirects(movePage(groups, move, pageUrls(tx)));
  if (text !== serializeRedirects(groups)) tx.writeText(REDIRECTS_FILE, text);
}

/** A changeId() of something that's on GitHub, or null if it was made in this set of changes. */
function publishedKey(id: string): string | null {
  return id.startsWith("new:") ? null : id;
}

/** Resolves every unsaved upload among a list of sources. */
async function resolveUploads(sources: (string | undefined | null)[]): Promise<Map<string, UploadRef>> {
  const uploads = new Map<string, UploadRef>();
  for (const src of sources) {
    if (src && isUploadSrc(src) && !uploads.has(src)) uploads.set(src, await resolveUpload(src));
  }
  return uploads;
}

/** Remembers parsed frontmatter by file text, so listing pages stay fast. */
const frontmatterCache = new Map<string, { frontmatter: ArticleFrontmatter | null; error?: string }>();

function parseFrontmatterCached(text: string, dir: string) {
  const key = `${dir}\n${text}`;
  let parsed = frontmatterCache.get(key);
  if (!parsed) {
    try {
      parsed = { frontmatter: splitArticle(text, dir).frontmatter };
    } catch (error) {
      parsed = { frontmatter: null, error: (error as Error).message };
    }
    if (frontmatterCache.size > 2000) frontmatterCache.clear();
    frontmatterCache.set(key, parsed);
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// Articles
// ---------------------------------------------------------------------------

/** An article, as listed. */
export interface ArticleEntry {
  path: string;
  // URL segment / file base name, e.g. "fsm" or "2026-10-04-catholic".
  baseName: string;
  // Slug without the no-issue date prefix.
  slug: string;
  // Issue date slug, or null for no issue.
  issue: string | null;
  frontmatter: ArticleFrontmatter | null;
  // Set if the file couldn't be parsed.
  error?: string;
  changed: boolean;
}

/**
 * Every article, newest first (by publishDate, then title).
 * @param ws The workspace.
 */
export function listArticles(ws: Workspace): ArticleEntry[] {
  const entries: ArticleEntry[] = [];
  for (const path of ws.list(CONTENT_DIR)) {
    const parts = splitArticlePath(path);
    if (!parts) continue;
    const { frontmatter, error } = parseFrontmatterCached(ws.readText(path) ?? "", dirOf(path));
    entries.push({
      path,
      baseName: parts.baseName,
      slug: parts.slug,
      issue: parts.issue,
      frontmatter,
      error,
      changed: ws.isChanged(path),
    });
  }
  return entries.sort(
    (a, b) =>
      (b.frontmatter?.publishDate ?? "").localeCompare(a.frontmatter?.publishDate ?? "") ||
      (a.frontmatter?.title ?? a.path).localeCompare(b.frontmatter?.title ?? b.path),
  );
}

/**
 * The full .mdx file for an article.
 * @param path The repo path it'll be saved at.
 * @param frontmatter Its frontmatter (image paths as repo paths).
 * @param doc The body.
 * @param context The body's file context.
 */
export function articleFile(path: string, frontmatter: ArticleFrontmatter, doc: PMNode, context: MdxContext): string {
  const dir = dirOf(path);
  return `${serializeFrontmatter(frontmatter, dir)}\n${serializeMdx(doc, context, dir)}`;
}

/** What the article editor saves. */
export interface ArticleDraft {
  // The article's path before this save, or null for a new article.
  originalPath: string | null;
  slug: string;
  issue: string | null;
  frontmatter: ArticleFrontmatter;
  doc: PMNode;
  context: MdxContext;
}

/**
 * Whether the article at a path has its own page in the site's code
 * (`customPlacement`). That page loads the article and its images by path, so
 * the CMS mustn't move or delete them.
 */
function hasCustomPlacement(ws: Workspace, path: string): boolean {
  return parseFrontmatterCached(ws.readText(path) ?? "", dirOf(path)).frontmatter?.customPlacement === true;
}

/** An issue's articles with custom placement. While it has any, its date can't change. */
export function customPlacementArticles(ws: Workspace, date: string): { path: string; slug: string; title: string }[] {
  return articlesInIssue(ws, date)
    .filter((path) => hasCustomPlacement(ws, path))
    .map((path) => ({
      path,
      slug: splitArticlePath(path)!.slug,
      title: parseFrontmatterCached(ws.readText(path)!, dirOf(path)).frontmatter!.title,
    }));
}

/**
 * Checks that saving an article with custom placement leaves its path alone,
 * and that it isn't turned on here: the site's build fails without a page file.
 * @throws ValidationError describing the first problem.
 */
function validateCustomPlacement(ws: Workspace, { originalPath, slug, issue, frontmatter }: ArticleDraft) {
  if (!originalPath || !hasCustomPlacement(ws, originalPath)) {
    if (!frontmatter.customPlacement) return;
    throw new ValidationError("customPlacement can only be turned on in the site's code, along with a page for the article.");
  }
  const parts = splitArticlePath(originalPath)!;
  const { publishDate } = splitArticle(ws.readText(originalPath)!, dirOf(originalPath)).frontmatter;
  const locked = (field: string) => new ValidationError(`This article has custom placement, so its ${field} can't be changed.`);
  if (slug !== parts.slug) throw locked("slug");
  if (issue !== parts.issue) throw locked("issue");
  if (frontmatter.publishDate !== publishDate) throw locked("publish date");
  if (!frontmatter.customPlacement) throw locked("customPlacement setting");
}

/**
 * Checks an article before saving.
 * @throws ValidationError describing the first problem.
 */
function validateArticle(ws: Workspace, draft: ArticleDraft, sectionNames: string[]) {
  const { frontmatter, slug, issue } = draft;
  if (!frontmatter.title.trim()) throw new ValidationError("The article needs a title.");
  if (!SLUG_PATTERN.test(slug)) {
    throw new ValidationError("The slug must be lowercase letters and numbers joined by single hyphens (e.g. my-article).");
  }
  if (!DATE_PATTERN.test(frontmatter.publishDate)) throw new ValidationError("The publish date must be a valid date.");
  if (!sectionNames.includes(frontmatter.section)) throw new ValidationError("Choose a section.");
  if (issue && !readIssues(ws).some((i) => i.date === issue)) {
    throw new ValidationError("The selected issue doesn't exist.");
  }
}

/**
 * Saves an article: writes its .mdx, places newly uploaded images in its image
 * folder, and moves the file and image folder if its issue/slug/date changed.
 * @param ws The workspace.
 * @param draft The article to save.
 * @param sectionNames Valid section names (for validation).
 * @returns The article's (possibly new) repo path.
 */
export async function saveArticle(ws: Workspace, draft: ArticleDraft, sectionNames: string[]): Promise<string> {
  validateArticle(ws, draft, sectionNames);
  validateCustomPlacement(ws, draft);
  const { slug, issue, frontmatter } = draft;
  const path = articlePath(slug, issue, frontmatter.publishDate);
  const imageDir = articleImageDir(path);
  const oldImageDir = draft.originalPath ? articleImageDir(draft.originalPath) : null;
  const moved = oldImageDir !== null && oldImageDir !== imageDir;
  const id = changeId(ws, "article", draft.originalPath);

  const uploads = await resolveUploads([...imageSources(draft.doc), frontmatter.featuredImage]);

  await ws.transaction((tx) => {
    if (path !== draft.originalPath && tx.exists(path)) {
      throw new ValidationError(`Another article already uses this slug (${path}).`);
    }

    // Move the old image folder along with the article.
    if (moved) moveFolder(tx, oldImageDir!, imageDir);

    // Place new uploads in the image folder.
    const placed = new Map<string, string>();
    const reserved = new Set<string>();
    for (const [src, upload] of uploads) {
      const target = freePath(tx, imageDir, upload.fileName, reserved);
      tx.writeBlob(target, upload.blobId, upload.size, upload.contentType);
      placed.set(src, target);
    }

    // Point every reference at the images' final locations.
    const mapSrc = (src: string) =>
      placed.get(src) ?? (moved && src.startsWith(`${oldImageDir}/`) ? imageDir + src.slice(oldImageDir!.length) : src);
    const doc = mapImageSources(draft.doc, mapSrc);
    const finalFrontmatter: ArticleFrontmatter = {
      ...frontmatter,
      issue: issue ? `issue-${issue}` : undefined,
      featuredImage: frontmatter.featuredImage ? mapSrc(frontmatter.featuredImage) : undefined,
    };

    if (draft.originalPath && draft.originalPath !== path) tx.delete(draft.originalPath);
    tx.writeText(path, articleFile(path, finalFrontmatter, doc, draft.context));
    if (draft.originalPath !== path) {
      const published = publishedKey(id);
      redirectMovedPage(tx, {
        from: draft.originalPath && articleUrl(draft.originalPath),
        to: articleUrl(path),
        published: published && articleUrl(published),
      });
    }
    tx.record({
      kind: "article",
      id,
      action: draft.originalPath ? "edited" : "added",
      slug: articleBaseName(slug, issue, frontmatter.publishDate),
      path,
    });
  });
  return path;
}

/**
 * Deletes an article and its image folder.
 * @param ws The workspace.
 * @param path The article's repo path.
 */
export async function deleteArticle(ws: Workspace, path: string) {
  if (hasCustomPlacement(ws, path)) throw new ValidationError("This article has custom placement, so it can't be deleted.");
  const parts = splitArticlePath(path)!;
  const id = changeId(ws, "article", path);
  await ws.transaction((tx) => {
    tx.delete(path);
    for (const file of tx.list(articleImageDir(path))) tx.delete(file);
    tx.record({ kind: "article", id, action: "deleted", slug: parts.baseName, path });
  });
}

// ---------------------------------------------------------------------------
// Issues
// ---------------------------------------------------------------------------

/**
 * The entries of issues.json, as stored.
 * @throws If the file isn't valid JSON.
 */
export function readIssues(ws: Workspace | Transaction): Issue[] {
  const text = ws.readText(ISSUES_JSON);
  if (!text) return [];
  try {
    return JSON.parse(text) as Issue[];
  } catch (error) {
    throw new Error(`${ISSUES_JSON} isn't valid JSON: ${(error as Error).message}`);
  }
}

/** Every issue, newest first. */
export function listIssues(ws: Workspace): Issue[] {
  return [...readIssues(ws)].sort((a, b) => issueDateSortKey(b.date) - issueDateSortKey(a.date));
}

/** The repo path of an issue's cover image (issues.json stores it relative to itself). */
export function issueCoverPath(issue: Issue): string {
  return toRepoPath(issue.cover, CONTENT_DIR);
}

/** The repo paths of an issue's articles. */
export function articlesInIssue(ws: Workspace | Transaction, date: string): string[] {
  return ws.list(`${CONTENT_DIR}/issue-${date}`).filter(isArticlePath);
}

/** What the issue editor saves. */
export interface IssueDraft {
  // The issue's date before this save, or null for a new issue.
  originalDate: string | null;
  name: string;
  date: string;
  coverAuthor: string;
  // Repo path of the cover, or an upload placeholder for a new one.
  cover: string;
  // The print PDF's URL, or "" for none.
  pdf: string;
  // The print sale, or null for none.
  printSale: PrintSale | null;
}

/** True if a cover lives in the covers folder (so the CMS may rename/delete it). */
function isCoverFile(cover: string): boolean {
  return cover.startsWith(`${COVERS_DIR}/`);
}

/**
 * Checks a print sale the way the site's build does (src/lib/issues.ts).
 * @throws ValidationError describing the first problem.
 */
export function validatePrintSale(sale: PrintSale) {
  if (!/^https?:\/\/\S+$/.test(sale.paymentLink)) throw new ValidationError("The print sale's payment link must be a full URL.");
  if (!(Number.isFinite(sale.price) && sale.price > 0)) throw new ValidationError("The print sale's price must be more than $0.");
  if (!/^#[0-9a-fA-F]{6}$/.test(sale.color)) throw new ValidationError('The print sale\'s color must look like "#fe3778".');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(sale.expires) || Number.isNaN(Date.parse(sale.expires))) {
    throw new ValidationError("Choose when the print sale ends.");
  }
}

/**
 * Saves an issue: its issues.json entry and cover image. If the date changed,
 * every article and image of the issue moves to the new date's folders, and
 * each article's `issue` field and image paths follow. Fields the CMS doesn't
 * edit are kept as they are.
 * @param ws The workspace.
 * @param draft The issue to save.
 */
export async function saveIssue(ws: Workspace, draft: IssueDraft) {
  const name = draft.name.trim();
  const pdf = draft.pdf.trim();
  if (!name) throw new ValidationError("The issue needs a name (e.g. Issue III).");
  if (!ISSUE_DATE_PATTERN.test(draft.date)) throw new ValidationError("Choose the issue's month and year.");
  if (!draft.cover) throw new ValidationError("Upload a cover image.");
  if (pdf && !/^https?:\/\/\S+$/.test(pdf) && !/^\/(?!\/)\S*$/.test(pdf)) {
    throw new ValidationError("The PDF must be a full URL (e.g. https://media.dailycal.org/...), or left empty.");
  }
  if (draft.printSale) validatePrintSale(draft.printSale);

  const issues = readIssues(ws);
  if (issues.some((issue) => issue.date === draft.date && issue.date !== draft.originalDate)) {
    throw new ValidationError(`There's already an issue for ${draft.date}.`);
  }
  if (draft.originalDate && draft.originalDate !== draft.date && customPlacementArticles(ws, draft.originalDate).length > 0) {
    throw new ValidationError("This issue has an article with custom placement, so its date can't be changed.");
  }
  const previous = draft.originalDate ? (issues.find((issue) => issue.date === draft.originalDate) ?? null) : null;
  const id = changeId(ws, "issue", draft.originalDate);
  const coverUpload = isUploadSrc(draft.cover) ? await resolveUpload(draft.cover) : null;

  await ws.transaction((tx) => {
    const oldDate = draft.originalDate;
    if (oldDate && oldDate !== draft.date) moveIssueContent(tx, oldDate, draft.date);

    // Cover image: named after the issue date, in the covers folder.
    let cover = draft.cover;
    const otherIssueUses = (path: string) => issues.some((issue) => issue !== previous && issueCoverPath(issue) === path);
    const previousCover = previous ? issueCoverPath(previous) : null;
    if (coverUpload) {
      cover = `${COVERS_DIR}/issue-${draft.date}.${extensionOf(coverUpload.fileName) || "jpg"}`;
      tx.writeBlob(cover, coverUpload.blobId, coverUpload.size, coverUpload.contentType);
      if (previousCover && previousCover !== cover && isCoverFile(previousCover) && !otherIssueUses(previousCover)) {
        tx.delete(previousCover);
      }
    } else if (oldDate && oldDate !== draft.date && isCoverFile(cover) && stripExtension(splitPath(cover)[1]) === `issue-${oldDate}`) {
      const renamed = `${COVERS_DIR}/issue-${draft.date}.${extensionOf(cover)}`;
      tx.move(cover, renamed);
      cover = renamed;
    }

    // Keep the entry's key order and any fields the CMS doesn't know about.
    const entry: Issue = {
      ...(previous ?? {}),
      issue: name,
      date: draft.date,
      cover: fromRepoPath(cover, CONTENT_DIR),
      pdf,
      coverAuthor: draft.coverAuthor.trim(),
    };
    if (draft.printSale) entry.printSale = draft.printSale;
    else delete entry.printSale;

    const next = [...issues.filter((issue) => issue.date !== oldDate), entry].sort(
      (a, b) => issueDateSortKey(b.date) - issueDateSortKey(a.date),
    );
    writeJson(tx, ISSUES_JSON, next, "\t");
    if (oldDate !== draft.date) {
      const published = publishedKey(id);
      redirectMovedPage(tx, {
        from: oldDate && issueUrl(oldDate),
        to: issueUrl(draft.date),
        published: published && issueUrl(published),
        folder: true,
      });
      if (pdf) {
        redirectMovedPage(tx, {
          from: oldDate && previous?.pdf ? readerUrl(oldDate) : null,
          to: readerUrl(draft.date),
          published: published && previous?.pdf ? readerUrl(published) : null,
        });
      }
    }
    tx.record({ kind: "issue", id, action: previous ? "edited" : "added", slug: draft.date, path: draft.date });
  });
}

/**
 * Moves an issue's articles and images to a new date: the content folder, the
 * image folder, each article's `issue` field and image paths, and any pending
 * change records pointing at the old folder.
 */
function moveIssueContent(tx: Transaction, oldDate: string, newDate: string) {
  const oldFolder = `${CONTENT_DIR}/issue-${oldDate}`;
  const newFolder = `${CONTENT_DIR}/issue-${newDate}`;
  // How image paths in the moved files start, before and after.
  const oldImages = `assets/images/issue-${oldDate}/`;
  const newImages = `assets/images/issue-${newDate}/`;

  for (const file of tx.list(oldFolder)) {
    const target = newFolder + file.slice(oldFolder.length);
    if (tx.exists(target)) throw new ValidationError(`Can't move ${file}: ${target} already exists.`);
    const text = tx.readText(file);
    if (!isArticlePath(file) || text === null) {
      tx.move(file, target);
      continue;
    }
    // Image imports and featuredImage are relative paths with the folder in them.
    const { frontmatter, body } = splitArticle(text.replaceAll(oldImages, newImages), dirOf(target));
    tx.writeText(target, serializeFrontmatter({ ...frontmatter, issue: `issue-${newDate}` }, dirOf(target)) + body);
    tx.delete(file);
  }

  moveFolder(tx, `${IMAGES_DIR}/issue-${oldDate}`, `${IMAGES_DIR}/issue-${newDate}`);

  tx.updateRecords((changes) =>
    changes.map((change): ChangeRecord => {
      if (change.kind !== "article" || !change.path?.startsWith(`${oldFolder}/`)) return change;
      return { ...change, path: newFolder + change.path.slice(oldFolder.length) };
    }),
  );
}

/**
 * Deletes an issue (its issues.json entry and cover). Refused while the issue
 * still has articles, which would otherwise fail the site's build.
 */
export async function deleteIssue(ws: Workspace, date: string) {
  const count = articlesInIssue(ws, date).length;
  if (count > 0) {
    throw new ValidationError(
      `This issue still has ${count} article${count === 1 ? "" : "s"}. Delete them or move them to another issue first.`,
    );
  }
  const issues = readIssues(ws);
  const issue = issues.find((i) => i.date === date);
  if (!issue) return;
  const id = changeId(ws, "issue", date);
  const cover = issueCoverPath(issue);

  await ws.transaction((tx) => {
    if (isCoverFile(cover) && !issues.some((other) => other !== issue && issueCoverPath(other) === cover)) {
      tx.delete(cover);
    }
    writeJson(tx, ISSUES_JSON, issues.filter((i) => i !== issue), "\t");
    tx.record({ kind: "issue", id, action: "deleted", slug: date, path: date });
  });
}

// ---------------------------------------------------------------------------
// Cartoons
// ---------------------------------------------------------------------------

/** A cartoon, as listed. */
export interface CartoonEntry {
  path: string;
  cartoon: Cartoon;
  // Repo path of its image, or null if missing.
  image: string | null;
  error?: string;
  changed: boolean;
}

/** Repo paths of the images named after a cartoon slug (normally one). */
export function cartoonImages(ws: Workspace | Transaction, slug: string): string[] {
  return ws
    .list(CARTOON_IMAGES_DIR)
    .filter((path) => stripExtension(splitPath(path)[1]) === slug && CARTOON_IMAGE_EXTENSIONS.includes(extensionOf(path)));
}

/** Every cartoon, newest first. */
export function listCartoons(ws: Workspace): CartoonEntry[] {
  const entries: CartoonEntry[] = [];
  for (const path of ws.list(CARTOONS_DIR)) {
    if (!path.endsWith(".json")) continue;
    const slug = stripExtension(splitPath(path)[1]);
    let cartoon: Cartoon = { slug, title: slug, author: "", date: "" };
    let error: string | undefined;
    try {
      cartoon = JSON.parse(ws.readText(path) ?? "");
    } catch (e) {
      error = (e as Error).message;
    }
    const images = cartoonImages(ws, slug);
    const changed = ws.isChanged(path) || images.some((image) => ws.isChanged(image));
    entries.push({ path, cartoon, image: images[0] ?? null, error, changed });
  }
  return entries.sort((a, b) => b.cartoon.date.localeCompare(a.cartoon.date) || a.cartoon.slug.localeCompare(b.cartoon.slug));
}

/** What the cartoon editor saves. */
export interface CartoonDraft {
  originalSlug: string | null;
  cartoon: Cartoon;
  // Repo path of the current image, or an upload placeholder.
  image: string;
}

/**
 * Saves a cartoon's JSON and image (named after its slug, as the site requires).
 */
export async function saveCartoon(ws: Workspace, draft: CartoonDraft) {
  const { cartoon } = draft;
  if (!cartoon.title.trim()) throw new ValidationError("The cartoon needs a title.");
  if (!cartoon.author.trim()) throw new ValidationError("The cartoon needs an author.");
  if (!DATE_PATTERN.test(cartoon.date)) throw new ValidationError("The date must be a valid date.");
  if (!SLUG_PATTERN.test(cartoon.slug)) {
    throw new ValidationError("The slug must be lowercase letters and numbers joined by single hyphens.");
  }
  if (!draft.image) throw new ValidationError("Upload the cartoon's image.");

  const id = changeId(ws, "cartoon", draft.originalSlug ? `${CARTOONS_DIR}/${draft.originalSlug}.json` : null);
  const upload = isUploadSrc(draft.image) ? await resolveUpload(draft.image) : null;
  if (upload && !CARTOON_IMAGE_EXTENSIONS.includes(extensionOf(upload.fileName))) {
    throw new ValidationError(`Cartoon images must be ${CARTOON_IMAGE_EXTENSIONS.join(", ")} (not SVG).`);
  }

  await ws.transaction((tx) => {
    const path = `${CARTOONS_DIR}/${cartoon.slug}.json`;
    const renamed = draft.originalSlug !== null && draft.originalSlug !== cartoon.slug;
    if (draft.originalSlug !== cartoon.slug && (tx.exists(path) || cartoonImages(tx, cartoon.slug).length > 0)) {
      throw new ValidationError(`Another cartoon already uses the slug "${cartoon.slug}".`);
    }

    const existingImages = draft.originalSlug ? cartoonImages(tx, draft.originalSlug) : [];
    if (upload) {
      for (const image of existingImages) tx.delete(image);
      const image = `${CARTOON_IMAGES_DIR}/${cartoon.slug}.${extensionOf(upload.fileName) || "jpg"}`;
      tx.writeBlob(image, upload.blobId, upload.size, upload.contentType);
    } else if (renamed) {
      for (const image of existingImages) {
        tx.move(image, `${CARTOON_IMAGES_DIR}/${cartoon.slug}.${extensionOf(image)}`);
      }
    }

    if (renamed) tx.delete(`${CARTOONS_DIR}/${draft.originalSlug}.json`);
    const { slug, title, author, date } = cartoon;
    writeJson(tx, path, { slug, title: title.trim(), author: author.trim(), date }, "  ");
    if (draft.originalSlug !== slug) {
      const published = publishedKey(id);
      redirectMovedPage(tx, {
        from: draft.originalSlug && cartoonUrl(draft.originalSlug),
        to: cartoonUrl(slug),
        published: published && cartoonUrl(stripExtension(splitPath(published)[1])),
      });
    }
    tx.record({ kind: "cartoon", id, action: draft.originalSlug ? "edited" : "added", slug, path });
  });
}

/** Deletes a cartoon's JSON and image. */
export async function deleteCartoon(ws: Workspace, slug: string) {
  const path = `${CARTOONS_DIR}/${slug}.json`;
  const id = changeId(ws, "cartoon", path);
  await ws.transaction((tx) => {
    tx.delete(path);
    for (const image of cartoonImages(tx, slug)) tx.delete(image);
    tx.record({ kind: "cartoon", id, action: "deleted", slug, path });
  });
}

// ---------------------------------------------------------------------------
// Masthead (src/config/masthead.ts)
// ---------------------------------------------------------------------------

/**
 * The About page's masthead.
 * @throws If the file is missing or can't be read.
 */
export function readMasthead(ws: Workspace): Masthead {
  const text = ws.readText(MASTHEAD_TS);
  if (text === null) throw new Error(`There's no ${MASTHEAD_TS} on this branch.`);
  return parseMasthead(text);
}

/** Saves the masthead, keeping the file's comments and formatting. */
export async function saveMasthead(ws: Workspace, draft: Masthead) {
  const masthead: Masthead = {};
  for (const [key, section] of Object.entries(draft)) {
    const entries = section.entries.map((entry) => {
      const role = entry.role.trim();
      if (!role) throw new ValidationError("Every role needs a name.");
      const people = entry.people.map((person) => {
        const name = person.name.trim();
        const url = person.url?.trim();
        if (!name) throw new ValidationError(`Someone under "${role}" is missing a name.`);
        if (url && !/^(https?:\/\/|mailto:)\S+$/.test(url)) {
          throw new ValidationError(`${name}'s link must start with https://, http:// or mailto:.`);
        }
        return url ? { name, url } : { name };
      });
      if (people.length === 0) throw new ValidationError(`"${role}" needs at least one person.`);
      return { role, people };
    });
    masthead[key] = { ...section, entries };
  }

  await ws.transaction((tx) => {
    tx.writeText(MASTHEAD_TS, updateMasthead(tx.readText(MASTHEAD_TS) ?? "", masthead));
    tx.record({ kind: "masthead", id: MASTHEAD_TS, action: "edited", slug: "masthead", path: MASTHEAD_TS });
  });
}

// ---------------------------------------------------------------------------
// Sections (src/config/sections.ts)
// ---------------------------------------------------------------------------

/** The magazine's sections. */
export function readSections(ws: Workspace): Section[] {
  return parseSections(ws.readText(SECTIONS_TS) ?? "");
}

/** A section as edited. */
export interface SectionDraft {
  // The section's saved name, or null for a new one.
  originalName: string | null;
  section: Section;
}

/**
 * Saves the section list, in the order given (which sets each section's
 * homepageOrder), keeping the file's comments and formatting. Articles name
 * their section, so renaming one updates its articles.
 */
export async function saveSections(ws: Workspace, drafts: SectionDraft[]) {
  const saved = readSections(ws);
  const names = new Set<string>();
  const slugs = new Set<string>();
  const renames = new Map<string, string>();
  let position = 0;

  const edited = drafts.map(({ originalName, section }): Section => {
    const name = section.name.trim();
    const description = section.description.trim();
    const original = saved.find((s) => s.name === originalName);
    if (!name) throw new ValidationError("Every section needs a name.");
    if (!description) throw new ValidationError(`"${name}" needs a description.`);
    if (!SLUG_PATTERN.test(section.slug)) {
      throw new ValidationError(`The slug for "${name}" must be lowercase letters and numbers joined by single hyphens.`);
    }
    if (names.has(name.toLowerCase())) throw new ValidationError(`Two sections are named "${name}".`);
    if (slugs.has(section.slug)) throw new ValidationError(`Two sections have the slug "${section.slug}".`);
    names.add(name.toLowerCase());
    slugs.add(section.slug);

    if (original && original.slug !== section.slug) throw new ValidationError(`The slug for "${original.name}" can't be changed.`);
    if (original && original.name !== name) {
      if (isBuiltIn(original)) throw new ValidationError(`"${original.name}" can't be renamed: the site's code refers to it by name.`);
      renames.set(original.name, name);
    }
    return { ...section, name, description, homepageOrder: section.homepageOrder < 0 ? -1 : ++position };
  });

  const articles = listArticles(ws);
  for (const section of saved) {
    if (drafts.some((draft) => draft.originalName === section.name)) continue;
    if (isBuiltIn(section)) throw new ValidationError(`"${section.name}" can't be removed: the site's code depends on it.`);
    if (isInNavigation(ws, section)) {
      throw new ValidationError(`"${section.name}" is in the top navigation. Remove it there first.`);
    }
    const count = articles.filter((article) => article.frontmatter?.section === section.name).length;
    if (count > 0) {
      throw new ValidationError(`"${section.name}" still has ${count} article${count === 1 ? "" : "s"}. Move them to another section first.`);
    }
  }

  await ws.transaction((tx) => {
    tx.writeText(SECTIONS_TS, updateSections(tx.readText(SECTIONS_TS) ?? "", inHomepageOrder(edited)));
    for (const { path, frontmatter } of articles) {
      const name = frontmatter && renames.get(frontmatter.section);
      if (name) tx.writeText(path, withSection(tx.readText(path)!, name, dirOf(path)));
    }
    tx.record({ kind: "sections", id: SECTIONS_TS, action: "edited", slug: "sections", path: SECTIONS_TS });
  });
}

/** An article's source with its section changed, and nothing else if possible. */
function withSection(text: string, section: string, dir: string): string {
  const line = /^section:[ \t]*(?:"[^"\n]*"|'[^'\n]*'|[^#\n]*?)([ \t]*(?:#.*)?)$/m;
  const edited = text.replace(line, (_, rest: string) => `section: ${JSON.stringify(section)}${rest}`);
  const before = splitArticle(text, dir);
  const after = splitArticle(edited, dir);
  if (after.frontmatter.section === section && after.body === before.body) return edited;
  return serializeFrontmatter({ ...before.frontmatter, section }, dir) + before.body;
}

// ---------------------------------------------------------------------------
// Navigation (src/config/navigation.ts)
// ---------------------------------------------------------------------------

/**
 * The links in the site's top bar.
 * @throws If the file is missing or can't be read.
 */
export function readNavigation(ws: Workspace): Navigation {
  const text = ws.readText(NAVIGATION_TS);
  if (text === null) throw new Error(`There's no ${NAVIGATION_TS} on this branch.`);
  return parseNavigation(text);
}

/** True if a section is in the top bar. */
export function isInNavigation(ws: Workspace, section: Section): boolean {
  try {
    return sectionsInNavigation(readNavigation(ws)).has(section.slug);
  } catch {
    return false; // Reported by validate.ts
  }
}

/** Saves the top bar's links, keeping the file's comments and formatting. */
export async function saveNavigation(ws: Workspace, draft: Navigation) {
  const tidyLink = (link: NavLink): NavLink =>
    typeof link === "string" ? link : { ...link, label: link.label.trim(), href: localUrl(link.href, SITE_URL) };
  const tidyItem = (item: NavItem): NavItem => {
    if (!isDropdown(item)) {
      const section = sectionOf(item);
      return withGif(section ?? (tidyLink(item as NavPage) as NavPage), localUrl(gifOf(item), SITE_URL));
    }
    const { label, href, items } = item;
    return { label: label.trim(), ...(href?.trim() && { href: localUrl(href, SITE_URL) }), items: items.map(tidyLink) };
  };
  const navigation: Navigation = { left: draft.left.map(tidyItem), right: draft.right.map(tidyItem) };
  const [problem] = navigationProblems(navigation, readSections(ws));
  if (problem) throw new ValidationError(problem);

  await ws.transaction((tx) => {
    tx.writeText(NAVIGATION_TS, updateNavigation(tx.readText(NAVIGATION_TS) ?? "", navigation));
    tx.record({ kind: "navigation", id: NAVIGATION_TS, action: "edited", slug: "navigation", path: NAVIGATION_TS });
  });
}

// ---------------------------------------------------------------------------
// Redirects (public/_redirects)
// ---------------------------------------------------------------------------

/** The site's redirects. */
export function readRedirects(ws: Workspace): RedirectGroup[] {
  return parseRedirects(ws.readText(REDIRECTS_FILE) ?? "");
}

/** Saves the redirects, keeping the file's comments and the lines that weren't edited. */
export async function saveRedirects(ws: Workspace, draft: RedirectGroup[]) {
  const groups = draft.map((group) => ({
    ...group,
    entries: group.entries.map((entry) => (isRaw(entry) ? entry : tidyRedirect(entry, SITE_URL))),
  }));
  const pages = pageUrls(ws);
  const existing = redirectProblems(readRedirects(ws), pages);
  const problem = redirectProblems(groups, pages).find((p) => !existing.includes(p));
  if (problem) throw new ValidationError(problem);

  await ws.transaction((tx) => {
    tx.writeText(REDIRECTS_FILE, serializeRedirects(groups));
    tx.record({ kind: "redirects", id: REDIRECTS_FILE, action: "edited", slug: "redirects", path: REDIRECTS_FILE });
  });
}
