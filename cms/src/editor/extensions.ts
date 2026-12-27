/**
 * TipTap extensions for the rich text editor: StarterKit (paragraphs,
 * headings, bold/italic/underline, links, lists, quotes) plus nodes for the
 * stacks-magazine components and for raw MDX the editor doesn't model.
 *
 * Node names and attributes match the document produced by src/repo/mdx.ts,
 * which converts between this document and MDX.
 */
import { Node, mergeAttributes, ReactNodeViewRenderer, type Extensions } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { ArchiveClipView, ArticleImageView, HorizontalSeparatorView, RawBlockView, RawInlineView } from "./views";

/**
 * An attribute stored as JSON in a data-* attribute, so it survives
 * copy/paste (which round-trips nodes through HTML).
 */
function jsonAttribute<T>(name: string, fallback: T) {
  return {
    default: fallback,
    parseHTML: (element: HTMLElement) => {
      const raw = element.getAttribute(`data-${name}`);
      if (raw === null) return fallback;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return fallback;
      }
    },
    renderHTML: (attributes: Record<string, unknown>) => ({ [`data-${name}`]: JSON.stringify(attributes[name]) }),
  };
}

/** <ArticleImage>: one image, or a group in a grid, with a caption. */
export const ArticleImageNode = Node.create({
  name: "articleImage",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      images: jsonAttribute("images", []),
      group: jsonAttribute("group", false),
      columns: jsonAttribute("columns", null),
      caption: jsonAttribute("caption", null),
      featured: jsonAttribute("featured", false),
    };
  },
  parseHTML() {
    return [{ tag: 'figure[data-component="article-image"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["figure", mergeAttributes(HTMLAttributes, { "data-component": "article-image" })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ArticleImageView);
  },
});

/** <ArchiveClip>: dated archival clipping(s) with a rich text caption. */
export const ArchiveClipNode = Node.create({
  name: "archiveClip",
  group: "block",
  content: "paragraph+",
  draggable: true,
  defining: true,
  isolating: true,
  addAttributes() {
    return {
      date: jsonAttribute("date", ""),
      images: jsonAttribute("images", []),
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-component="archive-clip"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-component": "archive-clip" }), 0];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ArchiveClipView);
  },
});

/** <HorizontalSeparator />: a short centered rule between sections. */
export const HorizontalSeparatorNode = Node.create({
  name: "horizontalSeparator",
  group: "block",
  atom: true,
  draggable: true,
  parseHTML() {
    return [{ tag: 'hr[data-component="horizontal-separator"]' }, { tag: "hr" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["hr", mergeAttributes(HTMLAttributes, { "data-component": "horizontal-separator" })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(HorizontalSeparatorView);
  },
});

/** A block of MDX the editor doesn't model, kept verbatim (and editable as code). */
export const RawBlockNode = Node.create({
  name: "rawBlock",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { source: jsonAttribute("source", "") };
  },
  parseHTML() {
    return [{ tag: 'div[data-component="raw-mdx"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-component": "raw-mdx" })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(RawBlockView);
  },
});

/** Inline MDX the editor doesn't model (e.g. <br/>), kept verbatim. */
export const RawInlineNode = Node.create({
  name: "rawInline",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { source: jsonAttribute("source", "") };
  },
  parseHTML() {
    return [{ tag: 'span[data-component="raw-mdx"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-component": "raw-mdx" })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(RawInlineView, { as: "span" });
  },
});

/** Every extension the article editor uses. */
export const extensions: Extensions = [
  StarterKit.configure({
    // Keep all levels so existing content is never altered; the toolbar offers 2-4.
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    // Not part of the magazine's style; MDX features without a node become raw blocks.
    codeBlock: false,
    horizontalRule: false,
    strike: false,
    link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
  }),
  Placeholder.configure({ placeholder: "Start writing…" }),
  ArticleImageNode,
  ArchiveClipNode,
  HorizontalSeparatorNode,
  RawBlockNode,
  RawInlineNode,
];
