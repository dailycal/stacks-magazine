/**
 * Conversion between an article's MDX body (everything after the frontmatter)
 * and the rich text editor's document, a ProseMirror/TipTap JSON tree.
 *
 * Parsing goes MDX -> mdast (remark + remark-mdx) -> editor JSON, and
 * serializing goes editor JSON -> mdast -> MDX (mdast-util-to-markdown), so
 * both directions share the exact grammar MDX itself uses and the "Rich Text"
 * and "Code" tabs always agree.
 *
 * The stacks-magazine components get their own editor nodes:
 *   <ArticleImage>        -> articleImage
 *   <ArchiveClip>         -> archiveClip (its children become the caption)
 *   <HorizontalSeparator> -> horizontalSeparator
 * Anything the editor doesn't model (tables, code, unknown JSX, expressions,
 * component usages with props we don't understand, ...) is kept verbatim as a
 * rawBlock/rawInline node, so editing an article never silently drops content.
 *
 * Image sources follow the repo's convention: each image is imported once at
 * the top of the file, `import image1 from "../../assets/images/<folder>/<slug>/x.jpg";`,
 * and referenced as `src={image1}`, so Astro optimizes it at build time.
 * Parsing resolves those references to repo paths ("src/assets/images/...");
 * serializing regenerates the imports (reusing the original names) along with
 * the component imports. Images that aren't in src/ (a public/ file's
 * site-root path, or an external URL) are written as plain strings instead.
 */
import { unified } from "unified";
import { fromRepoPath, isImagePath, toRepoPath } from "./paths";
import remarkParse from "remark-parse";
import remarkMdx from "remark-mdx";
import { toMarkdown, defaultHandlers, type Handle } from "mdast-util-to-markdown";
import { mdxToMarkdown } from "mdast-util-mdx";
import { mdxJsxToMarkdown } from "mdast-util-mdx-jsx";
import type {
  Root,
  RootContent,
  PhrasingContent,
  BlockContent,
  Paragraph,
  ListItem,
  Html,
} from "mdast";
import type {
  MdxJsxFlowElement,
  MdxJsxTextElement,
  MdxJsxAttribute,
  MdxJsxExpressionAttribute,
} from "mdast-util-mdx-jsx";

/** A ProseMirror JSON node. */
export interface PMNode {
  type: string;
  attrs?: Record<string, any>;
  content?: PMNode[];
  marks?: PMMark[];
  text?: string;
}

/** A ProseMirror JSON mark. */
export interface PMMark {
  type: string;
  attrs?: Record<string, any>;
}

/**
 * One image of an ArticleImage/ArchiveClip. `src` is a repo path
 * ("src/assets/images/...", or "public/..." for a site-root path), an
 * external URL, or an unsaved upload's placeholder (see lib/uploads.ts).
 */
export interface ImageRef {
  src: string;
  alt: string;
}

/**
 * Everything in the MDX file besides the document itself, needed to write the
 * file back out faithfully.
 */
export interface MdxContext {
  // Image imports, `import <name> from "<path>"`, in file order, with each
  // path resolved to a repo path.
  imports: [name: string, repoPath: string][];
  // Other import/export statements we don't manage, kept verbatim.
  preamble: string[];
}

/** An empty context, for new articles. */
export function emptyContext(): MdxContext {
  return { imports: [], preamble: [] };
}

/** The result of parsing an MDX body. */
export interface ParsedMdx {
  doc: PMNode;
  context: MdxContext;
}

// The stacks-magazine components the editor understands, in import order.
export const COMPONENTS = ["ArticleImage", "ArchiveClip", "HorizontalSeparator"] as const;
type ComponentName = (typeof COMPONENTS)[number];

// Articles live at src/content/<folder>/<file>.mdx, two levels below src/.
const COMPONENT_IMPORT_DIR = "../../components";

// Mark nesting order when serializing (outermost first). Code is always a leaf.
const MARK_ORDER = ["link", "bold", "italic", "underline"];

const parser = unified().use(remarkParse).use(remarkMdx);

/** Thrown when a component usage has props we can't represent; it's kept raw. */
class UnsupportedError extends Error {}

// ---------------------------------------------------------------------------
// Parsing: MDX -> editor document
// ---------------------------------------------------------------------------

/**
 * Parses an MDX body into an editor document.
 * @param source The MDX body (file contents after the frontmatter).
 * @param fromDir The repo folder of the .mdx file, to resolve image imports.
 * @returns The editor document and the file context needed to serialize it back.
 * @throws If the MDX has a syntax error (with MDX's line:column message).
 */
export function parseMdx(source: string, fromDir: string): ParsedMdx {
  const tree = parser.parse(source) as Root;
  const context = emptyContext();

  // Collect imports first: they must be known to resolve `src={imageN}`
  // references, wherever in the file they appear.
  const body: RootContent[] = [];
  for (const node of tree.children) {
    if (node.type === "mdxjsEsm") collectEsm(node, source, fromDir, context);
    else body.push(node);
  }

  const parsing: ParseState = { source, fromDir, images: new Map(context.imports) };
  const content = body.flatMap((node) => blockToPM(node, parsing));

  return {
    doc: { type: "doc", content: content.length > 0 ? content : [{ type: "paragraph" }] },
    context,
  };
}

interface ParseState {
  source: string;
  // The .mdx file's repo folder.
  fromDir: string;
  // Image import name -> repo path.
  images: Map<string, string>;
}

/**
 * Sorts the statements of an import/export block: component imports are
 * dropped (they're regenerated), image imports are recorded, and anything
 * else is kept verbatim in the preamble.
 */
function collectEsm(node: RootContent & { type: "mdxjsEsm" }, source: string, fromDir: string, context: MdxContext) {
  const program = node.data?.estree as EsNode | undefined;
  if (!program) {
    context.preamble.push(node.value);
    return;
  }

  for (const statement of program.body as EsNode[]) {
    if (isComponentImport(statement)) continue;

    const image = imageImport(statement);
    if (image) {
      context.imports.push([image[0], toRepoPath(image[1], fromDir)]);
      continue;
    }

    // Statement ranges are offsets into the whole file.
    const [start, end] = statement.range ?? [statement.start, statement.end];
    context.preamble.push(source.slice(start, end));
  }
}

/** True for `import <Component> from ".../components/<Component>.astro"`. */
function isComponentImport(statement: EsNode): boolean {
  if (statement.type !== "ImportDeclaration") return false;
  const specifier = statement.specifiers?.[0];
  return (
    statement.specifiers?.length === 1 &&
    specifier.type === "ImportDefaultSpecifier" &&
    (COMPONENTS as readonly string[]).includes(specifier.local.name) &&
    String(statement.source.value).endsWith(`/components/${specifier.local.name}.astro`)
  );
}

/** Returns [name, path] for `import <name> from "<path to an image>"`, else null. */
function imageImport(statement: EsNode): [string, string] | null {
  if (statement.type !== "ImportDeclaration" || statement.specifiers?.length !== 1) return null;
  const [specifier] = statement.specifiers;
  const source = String(statement.source.value);
  if (specifier.type !== "ImportDefaultSpecifier" || !isImagePath(source)) return null;
  return [specifier.local.name, source];
}

/** The value of a string literal (or expression-less template), else null. */
function literalString(node: EsNode | null | undefined): string | null {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }
  return null;
}

/** The original source text of an mdast node, trimmed. */
function sourceOf(node: { position?: { start: { offset?: number }; end: { offset?: number } } }, source: string): string {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) return "";
  return source.slice(start, end).trim();
}

/** A raw (verbatim MDX) block node. */
function rawBlock(source: string): PMNode {
  return { type: "rawBlock", attrs: { source } };
}

/**
 * Converts one block-level mdast node to editor nodes.
 */
function blockToPM(node: RootContent, state: ParseState): PMNode[] {
  switch (node.type) {
    case "paragraph": {
      const content = inlinesToPM(node.children, [], state);
      return [{ type: "paragraph", ...(content.length > 0 ? { content } : {}) }];
    }
    case "heading": {
      const content = inlinesToPM(node.children, [], state);
      return [{ type: "heading", attrs: { level: node.depth }, ...(content.length > 0 ? { content } : {}) }];
    }
    case "blockquote": {
      const content = node.children.flatMap((child) => blockToPM(child, state));
      return [{ type: "blockquote", content: content.length > 0 ? content : [{ type: "paragraph" }] }];
    }
    case "list": {
      // The editor's list items must start with a paragraph.
      if (node.children.some((item) => item.children[0]?.type !== "paragraph")) {
        return [rawBlock(sourceOf(node, state.source))];
      }
      return [
        {
          type: node.ordered ? "orderedList" : "bulletList",
          ...(node.ordered ? { attrs: { start: node.start ?? 1 } } : {}),
          content: node.children.map((item) => ({
            type: "listItem",
            content: item.children.flatMap((child) => blockToPM(child, state)),
          })),
        },
      ];
    }
    case "mdxJsxFlowElement":
      return jsxFlowToPM(node, state);
    default:
      // thematicBreak, code, html, tables, expressions, ...
      return [rawBlock(sourceOf(node, state.source))];
  }
}

/**
 * Converts a block-level JSX element: one of our components, an underlined
 * paragraph, or (for anything else) a raw block.
 */
function jsxFlowToPM(node: MdxJsxFlowElement, state: ParseState): PMNode[] {
  const raw = () => [rawBlock(sourceOf(node, state.source))];
  try {
    switch (node.name) {
      case "ArticleImage":
        return [articleImageToPM(node, state)];
      case "ArchiveClip":
        return [archiveClipToPM(node, state)];
      case "HorizontalSeparator":
        if (node.attributes.length > 0 || node.children.length > 0) return raw();
        return [{ type: "horizontalSeparator" }];
      case "u": {
        // `<u>whole line</u>` alone on a line parses as a block element;
        // treat it as an underlined paragraph.
        if (node.attributes.length > 0) return raw();
        const phrasing = node.children.flatMap((child) =>
          child.type === "paragraph" ? child.children : [child as PhrasingContent],
        );
        const content = inlinesToPM(phrasing, [{ type: "underline" }], state);
        return [{ type: "paragraph", ...(content.length > 0 ? { content } : {}) }];
      }
      default:
        return raw();
    }
  } catch (error) {
    if (error instanceof UnsupportedError) return raw();
    throw error;
  }
}

/** <ArticleImage src alt caption featured /> or <ArticleImage images columns caption featured />. */
function articleImageToPM(node: MdxJsxFlowElement, state: ParseState): PMNode {
  if (node.children.length > 0) throw new UnsupportedError();
  const props = readProps(node, state, ["src", "alt", "images", "columns", "caption", "featured"]);

  const group = props.images !== undefined;
  let images: ImageRef[];
  if (group) {
    images = toImageList(props.images);
  } else {
    if (typeof props.src !== "string") throw new UnsupportedError();
    images = [{ src: props.src, alt: optionalString(props.alt) ?? "" }];
  }

  if (props.columns !== undefined && typeof props.columns !== "number") throw new UnsupportedError();
  if (props.featured !== undefined && typeof props.featured !== "boolean") throw new UnsupportedError();

  return {
    type: "articleImage",
    attrs: {
      images,
      group,
      columns: props.columns ?? null,
      caption: optionalString(props.caption) ?? null,
      featured: props.featured ?? false,
    },
  };
}

/** <ArchiveClip date images>caption</ArchiveClip>. */
function archiveClipToPM(node: MdxJsxFlowElement, state: ParseState): PMNode {
  const props = readProps(node, state, ["date", "images"]);
  const date = optionalString(props.date);
  if (date === undefined) throw new UnsupportedError();

  // The caption must be plain paragraphs (rich text is fine).
  const caption: PMNode[] = [];
  for (const child of node.children as RootContent[]) {
    if (child.type === "paragraph") caption.push(...blockToPM(child, state));
    else if (child.type === "mdxJsxTextElement" || child.type === "text") {
      // Single-line children (`<ArchiveClip ...>text</ArchiveClip>`) parse as phrasing.
      caption.push({ type: "paragraph", content: inlinesToPM([child as PhrasingContent], [], state) });
    } else throw new UnsupportedError();
  }

  return {
    type: "archiveClip",
    attrs: { date, images: toImageList(props.images ?? []) },
    content: caption.length > 0 ? caption : [{ type: "paragraph" }],
  };
}

/** Validates an `images` prop: an array of { src, alt }. */
function toImageList(value: unknown): ImageRef[] {
  if (!Array.isArray(value)) throw new UnsupportedError();
  return value.map((item) => {
    if (typeof item !== "object" || item === null) throw new UnsupportedError();
    const { src, alt, ...rest } = item as Record<string, unknown>;
    if (typeof src !== "string" || Object.keys(rest).length > 0) throw new UnsupportedError();
    return { src, alt: optionalString(alt) ?? "" };
  });
}

/** A prop that must be a string if present. */
function optionalString(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new UnsupportedError();
  return value;
}

/**
 * Reads a JSX element's props into plain values, evaluating expression props
 * (`src={image1}`, `images={[...]}`, `columns={2}`) with a tiny evaluator that
 * only understands literals, arrays, objects and references to the file's
 * image imports. Image sources (an `src` prop or key) come out as repo paths.
 * @throws UnsupportedError for unknown props or anything else.
 */
function readProps(node: MdxJsxFlowElement, state: ParseState, allowed: string[]): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const attribute of node.attributes as (MdxJsxAttribute | MdxJsxExpressionAttribute)[]) {
    if (attribute.type !== "mdxJsxAttribute" || !allowed.includes(attribute.name)) {
      throw new UnsupportedError();
    }
    const { value } = attribute;
    if (value === null || value === undefined) {
      props[attribute.name] = true; // bare boolean prop, e.g. `featured`
    } else if (typeof value === "string") {
      props[attribute.name] = attribute.name === "src" ? toRepoPath(value, state.fromDir) : value;
    } else {
      const program = value.data?.estree as EsNode | undefined;
      const statement = program?.body?.[0];
      if (program?.body?.length !== 1 || statement.type !== "ExpressionStatement") {
        throw new UnsupportedError();
      }
      props[attribute.name] = evaluate(statement.expression, state, attribute.name === "src");
    }
  }
  return props;
}

/**
 * Evaluates a (very) restricted JS expression.
 * @param isSrc True if the value is an image source (a string is then a path
 *   to resolve, and an identifier an image import).
 */
function evaluate(node: EsNode, state: ParseState, isSrc = false): unknown {
  switch (node.type) {
    case "Literal":
      if (isSrc && typeof node.value === "string") return toRepoPath(node.value, state.fromDir);
      return node.value;
    case "TemplateLiteral": {
      const value = literalString(node);
      if (value === null) throw new UnsupportedError();
      return isSrc ? toRepoPath(value, state.fromDir) : value;
    }
    case "Identifier": {
      const value = isSrc ? state.images.get(node.name) : undefined;
      if (value === undefined) throw new UnsupportedError();
      return value;
    }
    case "ArrayExpression":
      return node.elements.map((element: EsNode | null) => {
        if (!element) throw new UnsupportedError();
        return evaluate(element, state);
      });
    case "ObjectExpression": {
      const result: Record<string, unknown> = {};
      for (const property of node.properties as EsNode[]) {
        if (property.type !== "Property" || property.computed || property.kind !== "init") {
          throw new UnsupportedError();
        }
        const key = property.key.type === "Identifier" ? property.key.name : property.key.value;
        result[String(key)] = evaluate(property.value, state, key === "src");
      }
      return result;
    }
    default:
      throw new UnsupportedError();
  }
}

/**
 * Converts phrasing (inline) mdast nodes to editor text nodes, carrying the
 * marks of enclosing emphasis/strong/link/underline nodes down to the text.
 */
function inlinesToPM(nodes: PhrasingContent[], marks: PMMark[], state: ParseState): PMNode[] {
  const out: PMNode[] = [];
  const withMarks = (extra: PMMark) => [...marks.filter((m) => m.type !== extra.type), extra];

  for (const node of nodes) {
    switch (node.type) {
      case "text":
        if (node.value) out.push(textNode(node.value, marks));
        break;
      case "emphasis":
        out.push(...inlinesToPM(node.children, withMarks({ type: "italic" }), state));
        break;
      case "strong":
        out.push(...inlinesToPM(node.children, withMarks({ type: "bold" }), state));
        break;
      case "inlineCode":
        if (node.value) out.push(textNode(node.value, withMarks({ type: "code" })));
        break;
      case "link":
        out.push(
          ...inlinesToPM(
            node.children,
            withMarks({ type: "link", attrs: { href: node.url, title: node.title ?? null } }),
            state,
          ),
        );
        break;
      case "break":
        out.push({ type: "hardBreak" });
        break;
      case "mdxJsxTextElement":
        if (node.name === "u" && node.attributes.length === 0) {
          out.push(...inlinesToPM(node.children, withMarks({ type: "underline" }), state));
          break;
        }
        out.push(rawInline(node, state));
        break;
      default:
        // html, images, expressions, footnotes, ...
        out.push(rawInline(node, state));
    }
  }
  return out;
}

function textNode(text: string, marks: PMMark[]): PMNode {
  return marks.length > 0 ? { type: "text", text, marks } : { type: "text", text };
}

function rawInline(node: PhrasingContent | MdxJsxTextElement, state: ParseState): PMNode {
  return { type: "rawInline", attrs: { source: sourceOf(node, state.source) } };
}

// ---------------------------------------------------------------------------
// Serializing: editor document -> MDX
// ---------------------------------------------------------------------------

/**
 * Serializes an editor document back to an MDX body: component imports,
 * preserved preamble statements, image imports, then the content.
 * @param doc The editor document.
 * @param context The context from parseMdx (or emptyContext() for new articles).
 * @param fromDir The repo folder the .mdx file will be in (imports are
 *   written relative to it).
 * @returns The MDX body, ending in a single newline.
 */
export function serializeMdx(doc: PMNode, context: MdxContext, fromDir: string): string {
  const state: SerializeState = {
    fromDir,
    importNames: new Map(),
    usedComponents: new Set(),
    raw: [],
  };

  // Reuse existing import names for images that already had one. Names of
  // imports nothing uses anymore are free again (so a moved image keeps
  // "image1" rather than becoming "image2").
  const used = new Set(imageSources(doc));
  const rawSources = [...rawSourcesOf(doc), ...context.preamble].join("\n");
  const original = new Map<string, string>();
  for (const [name, path] of context.imports) if (!original.has(path)) original.set(path, name);
  state.originalNames = original;
  state.takenNames = new Set(
    context.imports
      .filter(([name, path]) => used.has(path) || new RegExp(`\\b${escapeRegExp(name)}\\b`).test(rawSources))
      .map(([name]) => name),
  );

  const blocks = (doc.content ?? []).flatMap((node) => blockToMdast(node, state));
  const root: Root = { type: "root", children: blocks as RootContent[] };

  let content = toMarkdown(root, {
    bullet: "-",
    emphasis: "*",
    strong: "*",
    rule: "-",
    listItemIndent: "one",
    fences: true,
    extensions: [mdxToMarkdown(), { handlers: HOUSE_STYLE_HANDLERS }],
  });
  // An empty document serializes to just "\n".
  if (content.trim() === "") content = "";

  // Imports for the components used, in a stable order.
  const imports = COMPONENTS.filter((name) => state.usedComponents.has(name)).map(
    (name) => `import ${name} from "${COMPONENT_IMPORT_DIR}/${name}.astro";`,
  );

  // Image imports: everything referenced by a component, plus original
  // imports still referenced by raw MDX (which we can't rewrite), in original
  // order first.
  const images: [string, string][] = [];
  const referenced = new Map([...state.importNames].map(([path, name]) => [name, path]));
  const rawText = state.raw.join("\n") + "\n" + context.preamble.join("\n");
  for (const [name, path] of context.imports) {
    const usedByRaw = new RegExp(`\\b${escapeRegExp(name)}\\b`).test(rawText);
    if (referenced.get(name) === path || usedByRaw) {
      images.push([name, path]);
      referenced.delete(name);
    }
  }
  for (const [name, path] of referenced) images.push([name, path]);

  const header = [
    ...imports,
    ...context.preamble,
    ...images.map(([name, path]) => `import ${name} from ${JSON.stringify(fromRepoPath(path, fromDir))};`),
  ];

  if (header.length === 0) return content;
  return `${header.join("\n")}\n${content ? `\n${content}` : ""}`;
}

// The default jsx handler, used by the house-style wrapper below.
const jsxFlowHandler = mdxJsxToMarkdown().handlers!.mdxJsxFlowElement as Handle;

/**
 * Handler overrides so serialized MDX matches how the repo's articles are
 * hand-written, keeping diffs of edited articles small.
 */
const HOUSE_STYLE_HANDLERS: Record<string, Handle> = {
  // mdast-util-to-markdown escapes every "&" followed by a letter ("Q\&A"),
  // in case it starts a character reference. Only "&name;" and "&#..." can,
  // so unescape the rest.
  text(node, parent, state, info) {
    return defaultHandlers.text(node, parent, state, info).replace(/\\&(?![a-zA-Z0-9]+;|#)/g, "&");
  },
  // Children of a block JSX element are indented two spaces by default; the
  // repo writes <ArchiveClip> captions flush left.
  mdxJsxFlowElement(node, parent, state, info) {
    const result = jsxFlowHandler(node, parent, state, info);
    if (node.name !== "ArchiveClip" || node.children.length === 0) return result;
    const lines = result.split("\n");
    return lines.map((line, i) => (i === 0 || i === lines.length - 1 ? line : line.replace(/^ {2}/, ""))).join("\n");
  },
};

interface SerializeState {
  // The .mdx file's repo folder.
  fromDir: string;
  // Image repo path -> import name, for images used in this document.
  importNames: Map<string, string>;
  usedComponents: Set<ComponentName>;
  // Sources of raw nodes (to detect imports they still reference).
  raw: string[];
  originalNames?: Map<string, string>;
  takenNames?: Set<string>;
}

/** The import name for an image's repo path, allocating `imageN` if it's new. */
function importNameFor(src: string, state: SerializeState): string {
  const existing = state.importNames.get(src);
  if (existing) return existing;

  let name = state.originalNames?.get(src);
  if (!name) {
    let n = 1;
    while (state.takenNames!.has(`image${n}`)) n++;
    name = `image${n}`;
  }
  state.takenNames!.add(name);
  state.importNames.set(src, name);
  return name;
}

/**
 * How an image source is written in a component's props: a reference to its
 * import for a src/ file (so Astro optimizes it), else a string literal (a
 * public/ file's site-root path, or a URL).
 */
function srcExpression(src: string, state: SerializeState): string {
  if (src.startsWith("src/")) return importNameFor(src, state);
  return JSON.stringify(fromRepoPath(src, state.fromDir));
}

function blockToMdast(node: PMNode, state: SerializeState): (BlockContent | RootContent)[] {
  const children = node.content ?? [];
  switch (node.type) {
    case "paragraph":
      return [{ type: "paragraph", children: inlinesToMdast(children, state) }];
    case "heading":
      return [{ type: "heading", depth: node.attrs?.level ?? 2, children: inlinesToMdast(children, state) }];
    case "blockquote":
      return [{ type: "blockquote", children: children.flatMap((c) => blockToMdast(c, state)) as BlockContent[] }];
    case "bulletList":
    case "orderedList":
      return [
        {
          type: "list",
          ordered: node.type === "orderedList",
          start: node.type === "orderedList" ? (node.attrs?.start ?? 1) : undefined,
          spread: false,
          children: children.map(
            (item): ListItem => ({
              type: "listItem",
              spread: false,
              children: (item.content ?? []).flatMap((c) => blockToMdast(c, state)) as BlockContent[],
            }),
          ),
        },
      ];
    case "articleImage":
      return [articleImageToMdast(node, state)];
    case "archiveClip":
      return [archiveClipToMdast(node, state)];
    case "horizontalSeparator":
      state.usedComponents.add("HorizontalSeparator");
      return [{ type: "mdxJsxFlowElement", name: "HorizontalSeparator", attributes: [], children: [] }];
    case "rawBlock": {
      const source = String(node.attrs?.source ?? "");
      state.raw.push(source);
      return source.trim() ? [{ type: "html", value: source } satisfies Html] : [];
    }
    default:
      return [];
  }
}

/** A string-valued JSX attribute. */
function stringAttribute(name: string, value: string): MdxJsxAttribute {
  return { type: "mdxJsxAttribute", name, value };
}

/** An expression-valued JSX attribute: name={expression}. */
function expressionAttribute(name: string, expression: string): MdxJsxAttribute {
  return { type: "mdxJsxAttribute", name, value: { type: "mdxJsxAttributeValueExpression", value: expression } };
}

/** `[{ src: image1, alt: "..." }, ...]` */
function imagesExpression(images: ImageRef[], state: SerializeState): string {
  const items = images.map((image) => `{ src: ${srcExpression(image.src, state)}, alt: ${JSON.stringify(image.alt ?? "")} }`);
  return `[${items.join(", ")}]`;
}

function articleImageToMdast(node: PMNode, state: SerializeState): MdxJsxFlowElement {
  state.usedComponents.add("ArticleImage");
  const { images = [], group, columns, caption, featured } = node.attrs ?? {};
  const attributes: MdxJsxAttribute[] = [];

  if (!group && images.length === 1) {
    const src = images[0].src as string;
    attributes.push(
      src.startsWith("src/")
        ? expressionAttribute("src", importNameFor(src, state))
        : stringAttribute("src", fromRepoPath(src, state.fromDir)),
    );
    attributes.push(stringAttribute("alt", images[0].alt ?? ""));
  } else {
    attributes.push(expressionAttribute("images", imagesExpression(images, state)));
    if (columns) attributes.push(expressionAttribute("columns", String(columns)));
  }
  if (caption) attributes.push(stringAttribute("caption", caption));
  if (featured) attributes.push({ type: "mdxJsxAttribute", name: "featured", value: null });

  return { type: "mdxJsxFlowElement", name: "ArticleImage", attributes, children: [] };
}

function archiveClipToMdast(node: PMNode, state: SerializeState): MdxJsxFlowElement {
  state.usedComponents.add("ArchiveClip");
  const { date = "", images = [] } = node.attrs ?? {};
  const caption = (node.content ?? [])
    .flatMap((child) => blockToMdast(child, state))
    // Skip empty caption paragraphs so an empty clip has no children.
    .filter((child) => !(child.type === "paragraph" && (child as Paragraph).children.length === 0));

  return {
    type: "mdxJsxFlowElement",
    name: "ArchiveClip",
    attributes: [stringAttribute("date", date), expressionAttribute("images", imagesExpression(images, state))],
    children: caption as BlockContent[],
  };
}

/**
 * Converts editor inline nodes (text with marks) into nested mdast phrasing
 * nodes. Marks are opened in a fixed order (link, bold, italic, underline), so
 * runs sharing an outer mark share one mdast node.
 */
function inlinesToMdast(nodes: PMNode[], state: SerializeState): PhrasingContent[] {
  const root: { children: PhrasingContent[] } = { children: [] };
  // stack[0] is the root; each further entry is an open mark and its mdast node.
  const stack: { mark: PMMark | null; node: { children: PhrasingContent[] } }[] = [{ mark: null, node: root }];

  for (const node of nodes) {
    const marks = sortedMarks(node.marks ?? []);
    const wrapping = marks.filter((mark) => mark.type !== "code");

    // Close open marks that this node doesn't share.
    let depth = 0;
    while (depth < wrapping.length && depth + 1 < stack.length && sameMark(stack[depth + 1].mark!, wrapping[depth])) {
      depth++;
    }
    stack.length = depth + 1;

    // Open the remaining marks.
    for (const mark of wrapping.slice(depth)) {
      const wrapper = markToMdast(mark);
      stack[stack.length - 1].node.children.push(wrapper as PhrasingContent);
      stack.push({ mark, node: wrapper });
    }

    const parent = stack[stack.length - 1].node;
    if (node.type === "text") {
      const isCode = marks.some((mark) => mark.type === "code");
      parent.children.push(isCode ? { type: "inlineCode", value: node.text ?? "" } : { type: "text", value: node.text ?? "" });
    } else if (node.type === "hardBreak") {
      parent.children.push({ type: "break" });
    } else if (node.type === "rawInline") {
      const source = String(node.attrs?.source ?? "");
      state.raw.push(source);
      parent.children.push({ type: "html", value: source });
    }
  }

  return hoistWhitespace(root.children);
}

function sortedMarks(marks: PMMark[]): PMMark[] {
  const rank = (mark: PMMark) => {
    const index = MARK_ORDER.indexOf(mark.type);
    return index === -1 ? MARK_ORDER.length : index;
  };
  return [...marks].sort((a, b) => rank(a) - rank(b));
}

function sameMark(a: PMMark, b: PMMark): boolean {
  if (a.type !== b.type) return false;
  if (a.type !== "link") return true;
  return a.attrs?.href === b.attrs?.href && (a.attrs?.title ?? null) === (b.attrs?.title ?? null);
}

function markToMdast(mark: PMMark): PhrasingContent & { children: PhrasingContent[] } {
  switch (mark.type) {
    case "bold":
      return { type: "strong", children: [] };
    case "italic":
      return { type: "emphasis", children: [] };
    case "underline":
      return { type: "mdxJsxTextElement", name: "u", attributes: [], children: [] } as MdxJsxTextElement;
    case "link":
      return { type: "link", url: mark.attrs?.href ?? "", title: mark.attrs?.title ?? null, children: [] };
    default:
      // Unknown mark: a transparent wrapper (emphasis with no effect isn't
      // possible in markdown, so just drop the mark by using a fragment).
      return { type: "emphasis", children: [] };
  }
}

/**
 * Moves leading/trailing whitespace out of emphasis, strong and underline
 * runs. Markdown can't express `** bold**` (the delimiter wouldn't close), and
 * mdast-util-to-markdown would encode the space as `&#x20;` instead.
 */
function hoistWhitespace(nodes: PhrasingContent[]): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  for (const node of nodes) {
    if (!("children" in node)) {
      out.push(node);
      continue;
    }
    node.children = hoistWhitespace(node.children as PhrasingContent[]) as typeof node.children;
    if (node.type !== "emphasis" && node.type !== "strong" && node.type !== "mdxJsxTextElement") {
      out.push(node);
      continue;
    }

    const leading = takeEdgeWhitespace(node.children as PhrasingContent[], "start");
    const trailing = takeEdgeWhitespace(node.children as PhrasingContent[], "end");
    if (leading) out.push({ type: "text", value: leading });
    if (node.children.length > 0) out.push(node);
    if (trailing) out.push({ type: "text", value: trailing });
  }
  return mergeText(out);
}

/** Strips whitespace from one edge of a run's text, returning what was removed. */
function takeEdgeWhitespace(children: PhrasingContent[], edge: "start" | "end"): string {
  let removed = "";
  while (children.length > 0) {
    const index = edge === "start" ? 0 : children.length - 1;
    const child = children[index];
    if (child.type !== "text") break;
    const match = edge === "start" ? /^\s+/.exec(child.value) : /\s+$/.exec(child.value);
    if (!match) break;
    removed = edge === "start" ? removed + match[0] : match[0] + removed;
    child.value = edge === "start" ? child.value.slice(match[0].length) : child.value.slice(0, -match[0].length);
    if (child.value !== "") break;
    children.splice(index, 1);
  }
  return removed;
}

/** Merges adjacent text nodes. */
function mergeText(nodes: PhrasingContent[]): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (node.type === "text" && last?.type === "text") last.value += node.value;
    else out.push(node);
  }
  return out;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Every image source used by a document's components, in document order.
 * @param doc The editor document.
 */
export function imageSources(doc: PMNode): string[] {
  const sources: string[] = [];
  const visit = (node: PMNode) => {
    if (node.type === "articleImage" || node.type === "archiveClip") {
      for (const image of (node.attrs?.images ?? []) as ImageRef[]) sources.push(image.src);
    }
    node.content?.forEach(visit);
  };
  visit(doc);
  return sources;
}

/** The sources of every raw MDX node in a document. */
function rawSourcesOf(doc: PMNode): string[] {
  const sources: string[] = [];
  const visit = (node: PMNode) => {
    if (node.type === "rawBlock" || node.type === "rawInline") sources.push(String(node.attrs?.source ?? ""));
    node.content?.forEach(visit);
  };
  visit(doc);
  return sources;
}

/**
 * Returns a copy of a document with image sources rewritten by `map` (used
 * when images move, e.g. an article changes issue or slug).
 * @param doc The editor document.
 * @param map Returns the new source for an old one.
 */
export function mapImageSources(doc: PMNode, map: (src: string) => string): PMNode {
  const visit = (node: PMNode): PMNode => {
    const next: PMNode = { ...node };
    if ((node.type === "articleImage" || node.type === "archiveClip") && node.attrs?.images) {
      next.attrs = {
        ...node.attrs,
        images: (node.attrs.images as ImageRef[]).map((image) => ({ ...image, src: map(image.src) })),
      };
    }
    if (node.content) next.content = node.content.map(visit);
    return next;
  };
  return visit(doc);
}

/** Loose ESTree node type (we only read a handful of well-known fields). */
type EsNode = Record<string, any>;
