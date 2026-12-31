/**
 * Reading and writing an article .mdx file's YAML frontmatter.
 *
 * Writing is done by hand instead of with a YAML library, so that saved files
 * keep the house style used across the stacks-magazine repo: double-quoted
 * strings, inline arrays, unquoted dates, and fields in the README's order.
 */
import { parse as parseYaml } from "yaml";
import { fromRepoPath, toRepoPath } from "./paths";
import type { ArticleFrontmatter } from "./types";

// Known fields, in the order they're written out.
const FIELD_ORDER = [
  "title",
  "subheadline",
  "excerpt",
  "authors",
  "publishDate",
  "section",
  "issue",
  "staffAttribution",
  "featuredImage",
  "featuredImageAlt",
  "featuredImageCaption",
  "skipFeaturedImage",
  "customPlacement",
  "keywords",
] as const satisfies readonly (keyof ArticleFrontmatter)[];

const KNOWN_FIELDS = new Set<string>(FIELD_ORDER);

// "---\n<yaml>\n---\n<rest>"; tolerates CRLF line endings.
const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * Splits an .mdx file into its frontmatter and the rest of the file (imports
 * and body).
 * @param source The full file text.
 * @param fromDir The repo folder the file is in, to resolve `featuredImage`
 *   (written relative to the file) to a repo path.
 * @returns The parsed frontmatter and the remaining MDX source.
 * @throws If the file has no frontmatter or the YAML is invalid.
 */
export function splitArticle(source: string, fromDir: string): { frontmatter: ArticleFrontmatter; body: string } {
  const match = FRONTMATTER_PATTERN.exec(source);
  if (!match) throw new Error("This file has no frontmatter (it must start with a --- block).");

  const data = (parseYaml(match[1]) ?? {}) as Record<string, unknown>;
  return {
    frontmatter: normalizeFrontmatter(data, fromDir),
    body: source.slice(match[0].length),
  };
}

/**
 * Coerces raw parsed YAML into an ArticleFrontmatter, stashing unknown keys in
 * `extra` so they survive a save.
 * @param data The parsed YAML mapping.
 * @param fromDir The repo folder of the file.
 */
function normalizeFrontmatter(data: Record<string, unknown>, fromDir: string): ArticleFrontmatter {
  const str = (value: unknown) => (value == null ? undefined : String(value));
  const strArray = (value: unknown) =>
    Array.isArray(value) ? value.map(String) : value == null ? undefined : [String(value)];

  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!KNOWN_FIELDS.has(key)) extra[key] = value;
  }

  return {
    title: str(data.title) ?? "",
    subheadline: str(data.subheadline),
    excerpt: str(data.excerpt),
    authors: strArray(data.authors) ?? [],
    publishDate: normalizeDate(data.publishDate),
    section: str(data.section) ?? "",
    issue: str(data.issue),
    staffAttribution: data.staffAttribution === true ? true : undefined,
    featuredImage: data.featuredImage ? toRepoPath(String(data.featuredImage), fromDir) : str(data.featuredImage),
    featuredImageAlt: str(data.featuredImageAlt),
    featuredImageCaption: str(data.featuredImageCaption),
    skipFeaturedImage: data.skipFeaturedImage === true ? true : undefined,
    customPlacement: data.customPlacement === true ? true : undefined,
    keywords: strArray(data.keywords),
    extra: Object.keys(extra).length > 0 ? extra : undefined,
    keyOrder: Object.keys(data),
  };
}

/**
 * Normalizes a date value from YAML into "YYYY-MM-DD" (YAML may hand back a
 * string, or a Date for some timestamp formats).
 */
function normalizeDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value == null ? "" : String(value).slice(0, 10);
}

/**
 * Formats a string as a YAML double-quoted scalar. JSON string syntax is a
 * subset of YAML's double-quoted style, so JSON.stringify is exactly right.
 */
function quote(value: string): string {
  return JSON.stringify(value);
}

/** Formats a string array as an inline YAML sequence: ["a", "b"]. */
function quoteArray(values: string[]): string {
  return `[${values.map(quote).join(", ")}]`;
}

/**
 * Serializes frontmatter as a "---" block in house style. Optional fields are
 * left out when empty/false, rather than written as "" or false (unless the
 * original file had them that way). Fields keep the original file's order;
 * new fields follow in the README's order.
 * @param frontmatter The frontmatter to write.
 * @param fromDir The repo folder the file will be in (`featuredImage` is
 *   written relative to it).
 * @returns The frontmatter block, including both "---" fences and a trailing newline.
 */
export function serializeFrontmatter(frontmatter: ArticleFrontmatter, fromDir: string): string {
  const lines: string[] = [];
  const original = new Set(frontmatter.keyOrder ?? []);
  const optionalString = (key: keyof ArticleFrontmatter, value: string | undefined) => {
    if (value === undefined) return;
    if (value.trim() !== "" || original.has(key)) lines.push(`${key}: ${quote(value)}`);
  };

  const order = [
    ...(frontmatter.keyOrder ?? []).filter((key) => KNOWN_FIELDS.has(key)),
    ...FIELD_ORDER.filter((key) => !original.has(key)),
  ] as (typeof FIELD_ORDER)[number][];

  for (const key of order) {
    switch (key) {
      case "title":
        lines.push(`title: ${quote(frontmatter.title)}`);
        break;
      case "authors":
        lines.push(`authors: ${quoteArray(frontmatter.authors)}`);
        break;
      case "publishDate":
        // Unquoted, like every existing article (the site coerces it to a Date).
        lines.push(`publishDate: ${frontmatter.publishDate}`);
        break;
      case "section":
        lines.push(`section: ${quote(frontmatter.section)}`);
        break;
      case "staffAttribution":
      case "skipFeaturedImage":
      case "customPlacement":
        if (frontmatter[key]) lines.push(`${key}: true`);
        break;
      case "featuredImage":
        if (frontmatter.featuredImage) {
          lines.push(`featuredImage: ${quote(fromRepoPath(frontmatter.featuredImage, fromDir))}`);
        } else {
          optionalString(key, frontmatter.featuredImage);
        }
        break;
      case "keywords":
        if (frontmatter.keywords && frontmatter.keywords.length > 0) {
          lines.push(`keywords: ${quoteArray(frontmatter.keywords)}`);
        }
        break;
      default:
        optionalString(key, frontmatter[key]);
    }
  }

  // Unknown keys go last, as JSON (valid YAML flow style).
  for (const [key, value] of Object.entries(frontmatter.extra ?? {})) {
    lines.push(`${key}: ${JSON.stringify(value)}`);
  }

  return `---\n${lines.join("\n")}\n---\n`;
}
