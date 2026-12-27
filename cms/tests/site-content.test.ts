/**
 * Round-trips every real article in the site (../src/content) through the
 * editor, to make sure opening and saving an article never loses or changes
 * anything: the saved file must parse back to exactly the same frontmatter and
 * document. (It needn't be byte-identical: saving writes the house style, so
 * a hand-written file's trailing spaces, single-quoted YAML or HTML entities
 * like &mdash; come back as their plain equivalents; images imported but never
 * used are dropped; and a space at the edge of a bold/italic run may lose its
 * (invisible) formatting.) Saving again must then change nothing at all.
 *
 * Also checks that the site's content as it stands passes the CMS's pre-push
 * checks (src/repo/validate.ts), which mirror the site's build.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { serializeFrontmatter, splitArticle } from "../src/repo/frontmatter";
import { parseMdx, serializeMdx, type PMNode } from "../src/repo/mdx";
import { validateRepo, type RepoReader } from "../src/repo/validate";

const SITE_ROOT = path.resolve(import.meta.dirname, "../..");

/** Every file under a repo folder, as repo paths. */
function walk(dir: string): string[] {
  const absolute = path.join(SITE_ROOT, dir);
  return readdirSync(absolute).flatMap((name) => {
    const child = `${dir}/${name}`;
    return statSync(path.join(SITE_ROOT, child)).isDirectory() ? walk(child) : [child];
  });
}

const files = new Set([...walk("src/content"), ...walk("src/assets"), "src/config/sections.ts", "src/config/masthead.ts", "src/config/navigation.ts", "public/_redirects"]);
const articles = [...files].filter((file) => /^src\/content\/(issue-[^/]+|no-issue)\/[^/]+\.mdx$/.test(file));

const site: RepoReader = {
  readText: (file) => (files.has(file) ? readFileSync(path.join(SITE_ROOT, file), "utf8") : null),
  exists: (file) => files.has(file),
  list: (prefix) => [...files].filter((file) => file.startsWith(`${prefix.replace(/\/$/, "")}/`)).sort(),
};

describe("the site's articles", () => {
  it("are found", () => {
    expect(articles.length).toBeGreaterThan(10);
  });

  /**
   * A document with marks in a fixed order, formatting dropped from whitespace
   * at the edges of formatted text (which can't show), and adjacent text with
   * the same formatting merged.
   */
  function normalize(node: PMNode): PMNode {
    // Mark order doesn't matter (ProseMirror normalizes it).
    const next: PMNode = node.marks ? { ...node, marks: [...node.marks].sort((x, y) => x.type.localeCompare(y.type)) } : { ...node };
    if (node.content) {
      const content: PMNode[] = [];
      const push = (child: PMNode) => {
        const last = content[content.length - 1];
        if (child.type === "text" && last?.type === "text" && JSON.stringify(last.marks) === JSON.stringify(child.marks)) {
          content[content.length - 1] = { ...last, text: last.text! + child.text! };
        } else {
          content.push(child);
        }
      };
      for (const child of node.content.map(normalize)) {
        if (child.type !== "text" || !child.marks) {
          push(child);
          continue;
        }
        // Leading and trailing whitespace, unformatted; the rest as it was.
        const [, lead, middle, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(child.text!)!;
        if (lead) push({ type: "text", text: lead });
        if (middle) push(child.text === middle ? child : { ...child, text: middle });
        if (trail) push({ type: "text", text: trail });
      }
      next.content = content;
    }
    return next;
  }

  /** Parses an article file into what the editor works with. */
  function open(source: string, dir: string) {
    const { frontmatter, body } = splitArticle(source, dir);
    const { doc, context } = parseMdx(body, dir);
    return { frontmatter, doc, context };
  }

  /** Saves what the editor works with, as the CMS does. */
  function save({ frontmatter, doc, context }: ReturnType<typeof open>, dir: string) {
    return `${serializeFrontmatter(frontmatter, dir)}\n${serializeMdx(doc, context, dir)}`;
  }

  it.each(articles)("%s round-trips without losing anything", (file) => {
    const dir = path.posix.dirname(file);
    const original = open(site.readText(file)!, dir);
    const saved = save(original, dir);
    const reopened = open(saved, dir);

    const { keyOrder: _a, ...before } = original.frontmatter;
    const { keyOrder: _b, ...after } = reopened.frontmatter;
    expect(after).toEqual(before);
    expect(normalize(reopened.doc)).toEqual(normalize(original.doc));
    // And saving is stable from then on.
    expect(save(reopened, dir)).toBe(saved);
  });

  it("pass the pre-push checks", () => {
    expect(validateRepo(site)).toEqual([]);
  });
});
