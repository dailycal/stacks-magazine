/**
 * Reading the site configuration in src/config/sections.ts (the magazine's
 * sections), which the article editor's section dropdown is built from.
 *
 * It's a TypeScript file, not JSON, so it's parsed with Babel and only the
 * exported data literal is evaluated; nothing in it is ever executed.
 */
import { parse } from "@babel/parser";
import type { Section } from "./types";

/** Loose Babel AST node type (we only read a handful of well-known fields). */
type BabelNode = Record<string, any>;

/**
 * Finds `export const <name> ... = <literal>` in a module and evaluates the literal.
 * @param source The module's source.
 * @param name The exported constant's name.
 * @returns The literal's value.
 * @throws If the export isn't found or isn't a plain data literal.
 */
function findExportedLiteral(source: string, name: string): unknown {
  const ast = parse(source, { sourceType: "module", plugins: ["typescript"] });
  for (const statement of ast.program.body as BabelNode[]) {
    if (statement.type !== "ExportNamedDeclaration" || statement.declaration?.type !== "VariableDeclaration") {
      continue;
    }
    for (const declarator of statement.declaration.declarations) {
      if (declarator.id.name === name && declarator.init) {
        // Unwrap `<literal> as Type` / `<literal> satisfies Type`.
        let init = declarator.init;
        while (init.type === "TSAsExpression" || init.type === "TSSatisfiesExpression") init = init.expression;
        return evaluateLiteral(init);
      }
    }
  }
  throw new Error(`Couldn't find "export const ${name}" in the file.`);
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
      return node.elements.map((element: BabelNode) => evaluateLiteral(element));
    case "ObjectExpression": {
      const result: Record<string, unknown> = {};
      for (const property of node.properties) {
        if (property.type !== "ObjectProperty" || property.computed) break;
        const key = property.key.type === "Identifier" ? property.key.name : property.key.value;
        result[key] = evaluateLiteral(property.value);
      }
      if (Object.keys(result).length === node.properties.length) return result;
      break;
    }
  }
  throw new Error(`Unsupported value in config file (line ${node.loc?.start.line}).`);
}

/**
 * Reads the `sections` list from src/config/sections.ts.
 * @param source The file's source.
 */
export function parseSections(source: string): Section[] {
  return findExportedLiteral(source, "sections") as Section[];
}
