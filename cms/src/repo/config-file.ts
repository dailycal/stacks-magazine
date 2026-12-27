/**
 * Reading and editing the data in the site's TypeScript config files
 * (src/config/*.ts).
 *
 * They're parsed with Babel and only the exported data literal is evaluated;
 * nothing in them is ever executed. Edits change just the parts of the literal
 * whose values differ, so everything else in the file (comments, formatting,
 * type definitions) stays exactly as it was written.
 */
import { parse } from "@babel/parser";

/** Loose Babel AST node type (we only read a handful of well-known fields). */
type BabelNode = Record<string, any>;

// Longest line to write before breaking a list over several lines.
const MAX_LINE = 100;

/** A parsed source file: its text and its comments. */
interface SourceFile {
  source: string;
  comments: BabelNode[];
}

/**
 * Finds `export const <name> ... = <literal>` in a module.
 * @param source The module's source.
 * @param name The exported constant's name.
 * @returns The literal's AST node, and the file it's in.
 * @throws If the module doesn't parse or the export isn't found.
 */
function findExport(source: string, name: string): { file: SourceFile; node: BabelNode } {
  const ast = parse(source, { sourceType: "module", plugins: ["typescript"] });
  for (const statement of ast.program.body as BabelNode[]) {
    if (statement.type !== "ExportNamedDeclaration" || statement.declaration?.type !== "VariableDeclaration") {
      continue;
    }
    for (const declarator of statement.declaration.declarations) {
      if (declarator.id.name === name && declarator.init) {
        // Unwrap `<literal> as Type` / `<literal> satisfies Type`.
        let node = declarator.init;
        while (node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression") node = node.expression;
        return { file: { source, comments: ast.comments ?? [] }, node };
      }
    }
  }
  throw new Error(`Couldn't find "export const ${name}" in the file.`);
}

/** An object property's name. */
function keyOf(property: BabelNode): string {
  return property.key.type === "Identifier" ? property.key.name : String(property.key.value);
}

/** Evaluates a data-only literal (strings, numbers, booleans, null, arrays, objects). */
function evaluateLiteral(node: BabelNode): unknown {
  switch (node.type) {
    case "StringLiteral":
    case "NumericLiteral":
    case "BooleanLiteral":
      return node.value;
    case "NullLiteral":
      return null;
    case "TemplateLiteral":
      if (node.expressions.length > 0) break;
      return node.quasis[0].value.cooked;
    case "UnaryExpression":
      if (node.operator === "-" && node.argument.type === "NumericLiteral") return -node.argument.value;
      break;
    case "ArrayExpression":
      if (node.elements.some((element: BabelNode | null) => element === null)) break;
      return node.elements.map((element: BabelNode) => evaluateLiteral(element));
    case "ObjectExpression": {
      const result: Record<string, unknown> = {};
      for (const property of node.properties) {
        if (property.type !== "ObjectProperty" || property.computed) break;
        result[keyOf(property)] = evaluateLiteral(property.value);
      }
      if (Object.keys(result).length === node.properties.length) return result;
      break;
    }
  }
  throw new Error(`Unsupported value in config file (line ${node.loc?.start.line}).`);
}

/**
 * Reads an exported data literal from a config file.
 * @param source The file's source.
 * @param name The exported constant's name.
 * @returns The literal's value.
 * @throws If the export isn't found or isn't a plain data literal.
 */
export function readExport(source: string, name: string): unknown {
  return evaluateLiteral(findExport(source, name).node);
}

/**
 * Changes an exported data literal in a config file, touching only the parts
 * whose values differ. Comments stay with the list item or property they're
 * attached to: they move with it, and go only if it's removed.
 * @param source The file's source.
 * @param name The exported constant's name.
 * @param value The new value (properties set to undefined are left out).
 * @returns The new source.
 */
export function updateExport(source: string, name: string, value: unknown): string {
  const { file, node } = findExport(source, name);
  return source.slice(0, node.start) + update(file, node, value) + source.slice(node.end);
}

// ---------------------------------------------------------------------------
// Editing
// ---------------------------------------------------------------------------

/** An item of a list being written: an array element or an object property. */
interface Item {
  // The item it was in the original list, or null if it's new.
  node: BabelNode | null;
  text: string;
}

/** The source for a node with a new value, reusing as much of it as possible. */
function update(file: SourceFile, node: BabelNode, value: unknown): string {
  const old = evaluateLiteral(node);
  if (isEqual(old, value)) return file.source.slice(node.start, node.end);

  const indent = lineIndent(file.source, node.start);
  const column = node.start - lineStart(file.source, node.start);
  let nodes: BabelNode[];
  let items: Item[];

  if (Array.isArray(old) && Array.isArray(value)) {
    nodes = node.elements;
    // New items are broken over lines if all the others are.
    const breakUp = nodes.length > 0 && nodes.every((item) => file.source.slice(item.start, item.end).includes("\n"));
    items = matchItems(old, value).map((from, i) =>
      from === null
        ? { node: null, text: serialize(value[i], itemIndent(file, node, nodes), breakUp ? Infinity : undefined) }
        : { node: nodes[from], text: update(file, nodes[from], value[i]) },
    );
  } else if (isObject(old) && isObject(value)) {
    nodes = node.properties;
    const kept = nodes.filter((property) => value[keyOf(property)] !== undefined);
    const added = Object.keys(value).filter((key) => value[key] !== undefined && !(key in old));
    items = [
      ...kept.map((property) => ({
        node: property,
        text: file.source.slice(property.start, property.value.start) + update(file, property.value, value[keyOf(property)]),
      })),
      ...added.map((key) => ({
        node: null,
        text: `${serializeKey(key)}: ${serialize(value[key], itemIndent(file, node, nodes))}`,
      })),
    ];
  } else {
    return serialize(value, indent, column);
  }

  const text = writeList(file, node, nodes, items);

  // A list that was on one line but no longer fits is broken over several.
  const wasInline = !file.source.slice(node.start, node.end).includes("\n");
  const hasComments = file.comments.some((comment) => comment.start >= node.start && comment.end <= node.end);
  if (wasInline && !hasComments && (text.includes("\n") || column + text.length + 1 > MAX_LINE)) {
    return serialize(value, indent, Infinity);
  }
  return text;
}

/** Writes an array or object with changed items. */
function writeList(file: SourceFile, node: BabelNode, nodes: BabelNode[], items: Item[]): string {
  const { source } = file;

  // Same items in the same order: change them in place, and nothing around them.
  if (items.length === nodes.length && items.every((item, i) => item.node === nodes[i])) {
    let text = "";
    let position = node.start;
    items.forEach((item, i) => {
      text += source.slice(position, nodes[i].start) + item.text;
      position = nodes[i].end;
    });
    return text + source.slice(position, node.end);
  }

  // Otherwise rebuild the list, in the layout it had, with each item's comments.
  const comments = attachComments(file, node, nodes);
  const [open, close] = [source[node.start], source[node.end - 1]];
  const multiline = nodes.length > 0 && source.slice(node.start, nodes[0].start).includes("\n");

  if (!multiline) {
    const parts = items.map((item) => {
      const { before = [], after = [] } = (item.node && comments.byNode.get(item.node)) ?? {};
      return [...before, item.text, ...after].join(" ");
    });
    if (parts.length === 0) return open + close;
    const pad = open === "{" ? " " : "";
    return open + pad + parts.join(", ") + pad + close;
  }

  const indent = itemIndent(file, node, nodes);
  const lines: string[] = [];
  for (const item of items) {
    const { before = [], after = [] } = (item.node && comments.byNode.get(item.node)) ?? {};
    lines.push(...before, [`${item.text},`, ...after].join(" "));
  }
  lines.push(...comments.dangling);
  if (lines.length === 0) return open + close;
  return `${open}\n${lines.map((line) => `${indent}${line}\n`).join("")}${lineIndent(source, node.end - 1)}${close}`;
}

/** The comments that belong to each item of a list, as source text. */
function attachComments(file: SourceFile, node: BabelNode, nodes: BabelNode[]) {
  const { source } = file;
  const byNode = new Map<BabelNode, { before: string[]; after: string[] }>();
  for (const item of nodes) byNode.set(item, { before: [], after: [] });
  const dangling: string[] = [];

  for (const comment of file.comments) {
    if (comment.start < node.start || comment.end > node.end) continue;
    // Comments inside an item are part of its own source.
    if (nodes.some((item) => comment.start >= item.start && comment.end <= item.end)) continue;
    const text = source.slice(comment.start, comment.end);
    const previous = nodes.filter((item) => item.end <= comment.start).at(-1);
    const next = nodes.find((item) => item.start >= comment.end);
    // At the end of an item's line, a comment is about that item; otherwise
    // it's about the item that follows.
    const endsLine =
      previous &&
      !source.slice(previous.end, comment.start).includes("\n") &&
      (!next || source.slice(comment.end, next.start).includes("\n"));
    if (endsLine) byNode.get(previous)!.after.push(text);
    else if (next) byNode.get(next)!.before.push(text);
    else dangling.push(text);
  }
  return { byNode, dangling };
}

/**
 * Works out which old item each new item came from, so an edited item keeps
 * its comments and formatting: an identical one, else one with the same first
 * field (its role or name), else the one that followed the previous match.
 * @returns For each new item, the index of its old item, or null if it's new.
 */
function matchItems(old: unknown[], next: unknown[]): (number | null)[] {
  const matches: (number | null)[] = next.map(() => null);
  const used = new Set<number>();
  const claim = (i: number, from: number) => {
    if (from < 0 || from >= old.length || used.has(from)) return;
    matches[i] = from;
    used.add(from);
  };

  const label = (item: unknown) => (isObject(item) ? Object.values(item)[0] : item);
  for (const same of [isEqual, (a: unknown, b: unknown) => isEqual(label(a), label(b))]) {
    next.forEach((item, i) => {
      if (matches[i] === null) claim(i, old.findIndex((candidate, from) => !used.has(from) && same(candidate, item)));
    });
  }
  next.forEach((_, i) => {
    if (matches[i] === null) claim(i, i === 0 ? 0 : (matches[i - 1] ?? -2) + 1);
  });
  return matches;
}

// ---------------------------------------------------------------------------
// Writing new values
// ---------------------------------------------------------------------------

/**
 * Writes a value as source: on one line if it fits, else one item per line.
 * @param value The value.
 * @param indent The indentation of the line it starts on.
 * @param column Where on that line it starts (Infinity to always break it up).
 */
function serialize(value: unknown, indent: string, column = indent.length): string {
  const inline = serializeInline(value);
  if (column + inline.length + 1 <= MAX_LINE || typeof value !== "object" || value === null) return inline;

  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map((item) => `${inner}${serialize(item, inner)},\n`).join("")}${indent}]`;
  }
  const lines = definedEntries(value).map(([key, item]) => {
    const start = `${inner}${serializeKey(key)}: `;
    return `${start}${serialize(item, inner, start.length)},\n`;
  });
  return `{\n${lines.join("")}${indent}}`;
}

function serializeInline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(serializeInline).join(", ")}]`;
  if (isObject(value)) {
    const entries = definedEntries(value).map(([key, item]) => `${serializeKey(key)}: ${serializeInline(item)}`);
    return entries.length === 0 ? "{}" : `{ ${entries.join(", ")} }`;
  }
  return JSON.stringify(value);
}

function serializeKey(key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** An object's entries, without the undefined ones. */
function definedEntries(value: object): [string, unknown][] {
  return Object.entries(value).filter(([, item]) => item !== undefined);
}

/** Deep equality of plain data, ignoring key order and undefined properties. */
export function isEqual(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => isEqual(item, b[i]));
  if (isObject(a) && isObject(b)) {
    const entries = definedEntries(a);
    return entries.length === definedEntries(b).length && entries.every(([key, item]) => isEqual(item, b[key]));
  }
  return a === b;
}

/** Where the line containing a position starts. */
function lineStart(source: string, position: number): number {
  return source.lastIndexOf("\n", position - 1) + 1;
}

/** The indentation of the line containing a position. */
function lineIndent(source: string, position: number): string {
  return /^[ \t]*/.exec(source.slice(lineStart(source, position), position))![0];
}

/** The indentation of a list's items (what it would be, if they're not on their own lines). */
function itemIndent(file: SourceFile, node: BabelNode, nodes: BabelNode[]): string {
  if (nodes.length > 0 && file.source.slice(node.start, nodes[0].start).includes("\n")) {
    return lineIndent(file.source, nodes[0].start);
  }
  return `${lineIndent(file.source, node.start)}  `;
}
