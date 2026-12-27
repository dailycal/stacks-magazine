/**
 * The site's page URLs, as its build makes them (src/pages/ in the site). All
 * have a trailing slash, like the site's own links.
 */
import { CARTOONS_DIR, CONTENT_DIR, ISSUES_JSON, SECTIONS_TS, splitArticlePath, splitPath, stripExtension } from "./paths";
import { parseSections } from "./sections";
import type { Issue } from "./types";

// Pages that don't come from content.
const FIXED_PAGES = ["/", "/about/", "/issues/", "/sections/", "/editors/image-optimization/"];

/**
 * A URL as it was typed, without spaces around it, and without the site's own
 * address if it's on the site.
 * @param url What was typed.
 * @param siteUrl The site's address.
 */
export function localUrl(url: string, siteUrl: string): string {
  const trimmed = url.trim();
  const origin = new RegExp(`^(https?://)?(www\\.)?${new URL(siteUrl).host.replaceAll(".", "\\.")}(?=/|$)`, "i");
  return origin.test(trimmed) ? trimmed.replace(origin, "") || "/" : trimmed;
}

/** The URL of the article at a repo path. */
export function articleUrl(path: string): string {
  const { issue, baseName } = splitArticlePath(path)!;
  // Astro drops punctuation from file names ("from-the-stacks-09.25" is served
  // at .../from-the-stacks-0925/).
  const slug = baseName.toLowerCase().replace(/[^\w-]/g, "");
  return issue ? `${issueUrl(issue)}${slug}/` : `/articles/${slug}/`;
}

/** The URL of an issue's page; its articles are under it. */
export function issueUrl(date: string): string {
  return `/issues/${date}/`;
}

/** The URL of the page that shows an issue's PDF. Only issues with one have it. */
export function readerUrl(date: string): string {
  return `/reader/${date}/`;
}

/** The URL of a cartoon's page. */
export function cartoonUrl(slug: string): string {
  return `/sections/editorial-cartoons/${slug}/`;
}

/**
 * The URL of every page on the site.
 * @param repo The repo to look in. Files that can't be read are skipped.
 */
export function pageUrls(repo: { readText(path: string): string | null; list(prefix: string): string[] }): Set<string> {
  const urls = new Set(FIXED_PAGES);
  for (const path of repo.list(CONTENT_DIR)) {
    if (splitArticlePath(path)) urls.add(articleUrl(path));
    else if (path.startsWith(`${CARTOONS_DIR}/`)) urls.add(cartoonUrl(stripExtension(splitPath(path)[1])));
  }
  try {
    for (const { date, pdf } of JSON.parse(repo.readText(ISSUES_JSON) ?? "[]") as Issue[]) {
      urls.add(issueUrl(date));
      if (pdf) urls.add(readerUrl(date));
    }
  } catch {
    // Reported by validate.ts
  }
  try {
    for (const { slug } of parseSections(repo.readText(SECTIONS_TS) ?? "")) urls.add(`/sections/${slug}/`);
  } catch {
    // Reported by validate.ts
  }
  return urls;
}
