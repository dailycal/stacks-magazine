/**
 * Reading and editing the site's redirects, public/_redirects, which
 * Cloudflare applies before serving any page. Each line is
 * "<from> <to> <status>"; lines starting with # are comments.
 *
 * A comment and the redirects right below it are a group, with the comment as
 * its title. A comment with no redirects below it (like the one at the top of
 * the file) is a note, and is left alone. Lines that aren't edited are written
 * back exactly as they were.
 *
 * Cloudflare uses the first wildcard redirect that matches, and counts every
 * redirect below a wildcard towards its limit of 100 wildcards. So exact
 * redirects are always written above wildcards, whatever group they're in.
 */
import { localUrl } from "./pages";

/** A redirect. */
export interface Redirect {
  // The old path. May have a * (":splat" in `to`) or :placeholders.
  from: string;
  // The new path, or a full URL.
  to: string;
  // 301, rather than 302.
  permanent: boolean;
  // The lines it was read from. Usually one; two if the path is listed both
  // with and without a trailing slash, which Cloudflare treats as different.
  source?: string[];
}

/** A line that isn't a redirect the CMS can edit, kept as it is. */
export interface RawLine {
  raw: string;
}

export type RedirectEntry = Redirect | RawLine;

export interface RedirectGroup {
  comment: string;
  entries: RedirectEntry[];
  // The comment's lines, as read.
  source?: string[];
  // A comment with no redirects.
  note?: boolean;
}

/** The group that redirects are added to when a page moves in the CMS. */
export const MOVED_GROUP = "Moved in the CMS";
/** The group for wildcards that had to be moved below other groups. */
export const WILDCARD_GROUP = "Wildcard redirects (keep these last)";

const COMMENT_WIDTH = 78;
const PLACEHOLDER = /:([A-Za-z]\w*)/g;
// Longest chain of redirects to follow when looking for loops.
const MAX_HOPS = 10;

export const isRaw = (entry: RedirectEntry): entry is RawLine => "raw" in entry;

/** True if a path has a * or a :placeholder. */
export function isWildcard(from: string): boolean {
  return from.includes("*") || from.search(PLACEHOLDER) !== -1;
}

const entryIsWildcard = (entry: RedirectEntry) => isWildcard(isRaw(entry) ? tokens(entry.raw)[0] : entry.from);

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** The parts of a redirect line, without any comment at its end. */
function tokens(line: string): string[] {
  return line.trim().replace(/\s+#.*$/, "").split(/\s+/);
}

const withoutSlash = (path: string) => (path.length > 1 ? path.replace(/\/$/, "") : path);

/** Reads a redirect line, or returns null if the CMS can't edit it. */
function parseLine(line: string): Redirect | null {
  const [from, to, status = "302", ...rest] = tokens(line);
  if (!to || rest.length > 0 || !["301", "302", "307", "308"].includes(status)) return null;
  return { from, to, permanent: status === "301" || status === "308", source: [line] };
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();
const commentText = (lines: string[]) => collapse(lines.map((line) => line.trim().replace(/^#+/, "")).join(" "));

/** Reads public/_redirects. */
export function parseRedirects(text: string): RedirectGroup[] {
  const groups: RedirectGroup[] = [];
  let group: RedirectGroup | null = null;
  const start = () => {
    const next: RedirectGroup = { comment: "", entries: [], source: [] };
    groups.push(next);
    return next;
  };

  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") {
      group = null;
    } else if (line.trim().startsWith("#")) {
      if (!group || group.entries.length > 0) group = start();
      group.source!.push(line);
      group.comment = commentText(group.source!);
    } else {
      group ??= start();
      const redirect = parseLine(line);
      const last = group.entries.at(-1);
      if (!redirect) {
        group.entries.push({ raw: line });
      } else if (last && !isRaw(last) && isSlashPair(last, redirect)) {
        group.entries[group.entries.length - 1] = { ...last, from: withoutSlash(last.from), source: [...last.source!, line] };
      } else {
        group.entries.push(redirect);
      }
    }
  }
  return groups.map((g) => (g.entries.length === 0 ? { ...g, note: true } : g));
}

/** True if two redirects are the same but for a trailing slash. */
function isSlashPair(a: Redirect, b: Redirect): boolean {
  return (
    a.source!.length === 1 &&
    a.from !== b.from &&
    withoutSlash(a.from) === withoutSlash(b.from) &&
    a.to === b.to &&
    tokens(a.source![0])[2] === tokens(b.source![0])[2]
  );
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** A redirect as it was read, or null if it's new. */
function original({ source }: Redirect): Redirect | null {
  const redirect = source && parseLine(source[0]);
  if (!redirect) return null;
  return source.length > 1 ? { ...redirect, from: withoutSlash(redirect.from) } : redirect;
}

/** The paths to list for an old path: with and without a trailing slash, unless it's a file or wildcard. */
function variants(from: string): string[] {
  const bare = withoutSlash(from);
  if (bare === "/" || isWildcard(from) || bare.slice(bare.lastIndexOf("/")).includes(".")) return [from];
  return [bare, `${bare}/`];
}

/** An entry's lines in the file. */
function entryLines(entry: RedirectEntry): string[] {
  if (isRaw(entry)) return [entry.raw];
  const { from, to, permanent, source = [] } = entry;
  const before = original(entry);
  if (before && before.from === from && before.to === to && before.permanent === permanent) return source;
  const paths = before?.from === from ? source.map((line) => tokens(line)[0]) : variants(from);
  const status = (before?.permanent === permanent && tokens(source[0])[2]) || (permanent ? "301" : "302");
  const comment = /\s+#.*$/.exec(source[0] ?? "")?.[0] ?? "";
  return paths.map((path) => `${path} ${to} ${status}${comment}`);
}

/** A group's comment lines in the file. */
function commentLines({ comment, source = [] }: RedirectGroup): string[] {
  if (commentText(source) === collapse(comment)) return source;
  const lines: string[] = [];
  for (const word of comment.split(/\s+/).filter(Boolean)) {
    const last = lines.at(-1);
    if (last && last.length + 1 + word.length <= COMMENT_WIDTH) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(`# ${word}`);
  }
  return lines;
}

/** Puts every wildcard below every exact redirect, moving as few as possible. */
function arrange(groups: RedirectGroup[]): RedirectGroup[] {
  const lastExact = groups.findLastIndex((group) => group.entries.some((entry) => !entryIsWildcard(entry)));
  const moved: RedirectEntry[] = [];
  const arranged = groups.map((group, i) => {
    const exact = group.entries.filter((entry) => !entryIsWildcard(entry));
    const wildcards = group.entries.filter(entryIsWildcard);
    if (i >= lastExact) return { ...group, entries: [...exact, ...wildcards] };
    moved.push(...wildcards);
    return { ...group, entries: exact };
  });
  if (moved.length > 0) {
    const index = arranged.findIndex((group, i) => i >= lastExact && group.comment === WILDCARD_GROUP);
    if (index === -1) arranged.push({ comment: WILDCARD_GROUP, entries: moved });
    else arranged[index] = { ...arranged[index], entries: [...arranged[index].entries, ...moved] };
  }
  return arranged.filter((group) => group.note || group.entries.length > 0);
}

/** Writes public/_redirects. Groups left without redirects are dropped. */
export function serializeRedirects(groups: RedirectGroup[]): string {
  const blocks = arrange(groups).map((group) => [...commentLines(group), ...group.entries.flatMap(entryLines)].join("\n"));
  return blocks.length > 0 ? `${blocks.join("\n\n")}\n` : "";
}

/** Adds a group, above the first one with a wildcard. */
export function addGroup(groups: RedirectGroup[], group: RedirectGroup): RedirectGroup[] {
  const index = groups.findIndex(({ entries }) => entries.some(entryIsWildcard));
  return groups.toSpliced(index === -1 ? groups.length : index, 0, group);
}

/**
 * Tidies what was typed for a redirect: the site's own address is dropped from
 * full URLs, and page paths get the form the site uses.
 * @param redirect The redirect. Parts that weren't edited are left alone.
 * @param siteUrl The site's address.
 */
export function tidyRedirect(redirect: Redirect, siteUrl: string): Redirect {
  const before = original(redirect);
  let { from, to } = redirect;
  if (from !== before?.from) from = variants(localUrl(from, siteUrl))[0];
  if (to !== before?.to) {
    to = localUrl(to, siteUrl);
    // Pages are served with a trailing slash; without it there'd be a second redirect.
    if (/^\/([^?#]*\/)?[^/.?#:]+$/.test(to)) to += "/";
  }
  return { ...redirect, from, to };
}

// ---------------------------------------------------------------------------
// Following redirects
// ---------------------------------------------------------------------------

interface Rule {
  from: string;
  to: string;
  // Matches the paths it applies to; null for an exact path.
  pattern: RegExp | null;
}

/** Every redirect line, in the order Cloudflare reads them. */
function rulesOf(groups: RedirectGroup[]): Rule[] {
  return arrange(groups)
    .flatMap((group) => group.entries.flatMap(entryLines))
    .map((line) => {
      const [from, to = ""] = tokens(line);
      return { from, to, pattern: isWildcard(from) ? toPattern(from) : null };
    });
}

function toPattern(from: string): RegExp {
  const source = from
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(PLACEHOLDER, "(?<$1>[^/]+)")
    .replace("*", "(?<splat>.*)");
  try {
    return new RegExp(`^${source}$`);
  } catch {
    return /^(?!)/; // Matches nothing. Only a malformed line gets here.
  }
}

/** The redirect Cloudflare applies to a path, if any. */
function match(rules: Rule[], path: string): Rule | undefined {
  return rules.find((rule) => !rule.pattern && rule.from === path) ?? rules.find((rule) => rule.pattern?.test(path));
}

/** Where a redirect sends a path. */
function follow(rule: Rule, path: string): string {
  const values = rule.pattern?.exec(path)?.groups ?? {};
  return rule.to.replace(PLACEHOLDER, (text, name: string) => values[name] ?? text);
}

/** A path that a redirect applies to. */
const example = (from: string) => from.replace("*", "example").replace(PLACEHOLDER, "example");

/** True if following redirects from a path never ends. */
function loops(rules: Rule[], start: string): boolean {
  let path = start;
  for (let hops = 0; hops < MAX_HOPS; hops++) {
    const rule = match(rules, path);
    if (!rule) return false;
    path = follow(rule, path).replace(/[?#].*$/, "");
  }
  return true;
}

/**
 * True if a redirect (or link) leads to an address on the site with no page.
 * @param redirect The redirect.
 * @param groups Every redirect.
 * @param pages The URL of every page.
 */
export function isDeadEnd({ to }: Pick<Redirect, "to">, groups: RedirectGroup[], pages: Set<string>): boolean {
  const path = to.trim().replace(/[?#].*$/, "");
  // Other sites, files and wildcards can't be checked.
  if (!/^\/([^.:]*\/)?[^/.:]*$/.test(path)) return false;
  return !pages.has(path) && !pages.has(`${path}/`) && !match(rulesOf(groups), path);
}

// ---------------------------------------------------------------------------
// Checking
// ---------------------------------------------------------------------------

/** What's wrong with a redirect by itself, or null. */
function redirectProblem({ from, to }: Redirect): string | null {
  if (!from || !to) return `Every redirect needs an original path and a new URL${from || to ? ` (see ${from || to})` : ""}.`;
  if (!from.startsWith("/") || from.startsWith("//")) return `The original path "${from}" must start with a single /.`;
  if (/[\s?#]/.test(from)) return `The original path "${from}" can't have spaces, ? or #.`;
  if (/\s/.test(to)) return `The new URL "${to}" can't have spaces.`;
  if (!/^(\/(?!\/)|https?:\/\/[^/])/.test(to)) return `The new URL "${to}" must start with / or https://.`;
  if (/\/index(\.html)?$/.test(to)) return `Leave "index" off the end of the new URL "${to}".`;
  if (from.split("*").length > 2) return `The original path "${from}" can only have one *.`;
  const names = [...from.matchAll(PLACEHOLDER)].map(([, name]) => name);
  if (from.includes("*")) names.push("splat");
  if (new Set(names).size < names.length) return `The original path "${from}" uses the same placeholder twice.`;
  for (const [text, name] of to.matchAll(PLACEHOLDER)) {
    if (!names.includes(name)) return `The new URL "${to}" uses ${text}, but the original path "${from}" has no ${name === "splat" ? "*" : text}.`;
  }
  return null;
}

/**
 * Everything wrong with a set of redirects, one message each.
 * @param groups The redirects.
 * @param pages The URL of every page on the site.
 */
export function redirectProblems(groups: RedirectGroup[], pages: Set<string>): string[] {
  const redirects = groups.flatMap((group) => group.entries).filter((entry): entry is Redirect => !isRaw(entry));
  const malformed = redirects.map(redirectProblem).filter((problem) => problem !== null);
  if (malformed.length > 0) return malformed;

  const problems = new Set<string>();
  const rules = rulesOf(groups);
  rules.forEach((rule, i) => {
    const earlier = rules.slice(0, i);
    const path = example(rule.from);
    if (earlier.some(({ from }) => from === rule.from)) {
      problems.add(`There are two redirects from ${rule.from}.`);
    } else if (rule.pattern) {
      const first = earlier.find(({ pattern }) => pattern?.test(path));
      if (first) problems.add(`The redirect from ${rule.from} is never used, because ${first.from} comes first and covers it.`);
    }
    if (loops(rules, path)) problems.add(`The redirect from ${withoutSlash(rule.from)} goes around in a loop.`);
  });
  for (const page of pages) {
    const rule = match(rules, page) ?? match(rules, withoutSlash(page));
    if (rule) problems.add(`The redirect from ${withoutSlash(rule.from)} would hide the page at ${page}.`);
  }
  return [...problems];
}

// ---------------------------------------------------------------------------
// Moving pages
// ---------------------------------------------------------------------------

/** A page that got a new URL. */
export interface PageMove {
  // Its URL until now, or null if it's new.
  from: string | null;
  to: string;
  // Its URL on the live site, or null if it isn't published yet.
  published: string | null;
  // True if the pages under it move along (an issue's articles).
  folder?: boolean;
}

/**
 * Updates the redirects for a page that moved, so its published URL leads to
 * its new one.
 * @param groups The redirects.
 * @param move The page.
 * @param pages The URL of every page, after the move.
 */
export function movePage(groups: RedirectGroup[], { from, to, published, folder }: PageMove, pages: Set<string>): RedirectGroup[] {
  const movedHere = (path: string) => pages.has(path) && (path === to || (folder === true && path.startsWith(to)));

  const updated = groups.map((group) => {
    const entries = group.entries.flatMap((entry): RedirectEntry[] => {
      if (isRaw(entry)) return [entry];
      let target = entry.to;
      // Send redirects that led to the old URL straight to the new one.
      if (from !== null && (target === from || (folder && target.startsWith(from)))) target = to + target.slice(from.length);
      // Drop redirects away from where the page is now: they'd hide it.
      if (!isWildcard(entry.from) && movedHere(`${withoutSlash(entry.from)}/`)) return [];
      if (target !== entry.to && entry.from.replace("*", ":splat") === target) return [];
      return [target === entry.to ? entry : { ...entry, to: target }];
    });
    return { ...group, entries };
  });

  if (published === null || published === to || pages.has(published)) return updated;
  const added: Redirect[] = [{ from: withoutSlash(published), to, permanent: true }];
  if (folder) added.push({ from: `${published}*`, to: `${to}:splat`, permanent: true });
  const existing = new Set(rulesOf(updated).map((rule) => rule.from));
  const missing = added.filter((redirect) => !existing.has(redirect.from));
  if (missing.length === 0) return updated;

  const index = updated.findIndex((group) => group.comment === MOVED_GROUP);
  if (index === -1) return addGroup(updated, { comment: MOVED_GROUP, entries: missing });
  return updated.with(index, { ...updated[index], entries: [...updated[index].entries, ...missing] });
}
