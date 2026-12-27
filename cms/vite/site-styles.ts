/**
 * Vite plugin that lets the CMS render articles with the site's own CSS.
 *
 * `import "virtual:site-styles.css"` yields the stylesheets and component
 * styles that make up an article page on stacksmagazine.org, read straight
 * from the site's source in this repo at build time (see SITE_STYLE_FILES).
 * The rich text editor wraps its content in the same markup the site renders
 * (`.article-full`, `.article-body`, `figure.article-image`, ...), so an
 * article looks in the editor the way it will on the site, and a style change
 * on the site shows up in the CMS on its next build.
 *
 * The site's CSS is written for a whole page, so every rule is scoped under
 * SCOPE: `:root`, `html` and `body` become the preview wrapper itself, and any
 * other selector only matches inside it. That keeps it from restyling the
 * CMS's own interface. @font-face rules stay global (they can't be scoped, and
 * only add font families). Astro components' `:global(x)` is unwrapped to `x`,
 * since component styles are scoped by this wrapper instead of by Astro.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import postcss, { type AtRule, type Root } from "postcss";
import type { Plugin } from "vite";

/** The selector every site rule is scoped under. */
export const SCOPE = ".site-preview";

// The stacks-magazine repo root (this file is in cms/vite/).
const SITE_ROOT = path.resolve(import.meta.dirname, "../..");

// What an article page's content is styled by, in cascade order: the global
// stylesheet, the article page's stylesheet, and the article components.
const SITE_STYLE_FILES = [
  "src/styles/global.css",
  "src/styles/article.css",
  "src/components/ArticleImage.astro",
  "src/components/ArchiveClip.astro",
  "src/components/HorizontalSeparator.astro",
];

const VIRTUAL_ID = "virtual:site-styles.css";

// The resolved id pretends to be a file in src/styles/, so that Vite resolves
// relative url()s (the fonts in global.css) the way the site's build does.
const RESOLVED_ID = path.join(SITE_ROOT, "src/styles/__stacks-cms-site-styles.css");

/** The CSS in a file: a stylesheet as-is, or an .astro component's <style> blocks. */
function readStyles(file: string): string {
  const source = readFileSync(file, "utf8");
  if (!file.endsWith(".astro")) return source;
  return [...source.matchAll(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/g)].map((match) => match[1]).join("\n");
}

/** Rewrites one selector to only match inside SCOPE. */
function scopeSelector(selector: string): string {
  const unwrapped = selector.replace(/:global\(([^()]*)\)/g, "$1").trim();
  // Leading page-level parts ("html body p") all mean the wrapper.
  const rest = unwrapped.replace(/^(?:(?::root|html|body)(?:\s+|$))+/, "");
  return rest ? `${SCOPE} ${rest}` : SCOPE;
}

/** True if a node is inside @keyframes, whose "rules" are keyframe selectors. */
function inKeyframes(node: { parent?: unknown }): boolean {
  for (let parent = node.parent as AtRule | Root | undefined; parent; parent = parent.parent as AtRule | Root | undefined) {
    if (parent.type === "atrule" && /keyframes$/i.test(parent.name)) return true;
  }
  return false;
}

/** Scopes a stylesheet under SCOPE (see the file comment). */
export function scopeCss(css: string, from?: string): string {
  const root = postcss.parse(css, { from });
  root.walkRules((rule) => {
    if (inKeyframes(rule)) return;
    rule.selectors = rule.selectors.map(scopeSelector);
  });
  return root.toString();
}

export function siteStyles(): Plugin {
  return {
    name: "stacks-cms-site-styles",
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;
      return SITE_STYLE_FILES.map((relative) => {
        const file = path.join(SITE_ROOT, relative);
        // Rebuild (and hot-reload in dev) when the site's styles change.
        this.addWatchFile(file);
        return `/* ${relative} */\n${scopeCss(readStyles(file), file)}`;
      }).join("\n\n");
    },
  };
}

/** The repo root, which the dev server must be allowed to serve fonts from. */
export const siteRoot = SITE_ROOT;
