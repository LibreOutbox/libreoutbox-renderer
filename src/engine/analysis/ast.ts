/**
 * Narrow, discriminated types for the Handlebars 4 AST. The types shipped with handlebars are too
 * loose to narrow safely, so the parser output is viewed through these once, in `parse-template.ts`.
 * The AST always comes from parsing template source in this process; ASTs are never accepted as input.
 */
export interface Position {
  readonly line: number;
  readonly column: number;
}

export interface SourceLocation {
  readonly start: Position;
  readonly end: Position;
}

interface NodeBase {
  readonly loc?: SourceLocation;
}

export interface Program extends NodeBase {
  readonly type: "Program";
  readonly body: readonly Statement[];
  readonly blockParams?: readonly string[];
}

export interface Hash extends NodeBase {
  readonly type: "Hash";
  readonly pairs: readonly { readonly key: string; readonly value: Expression }[];
}

interface CallNode extends NodeBase {
  readonly params: readonly Expression[];
  readonly hash?: Hash;
}

export interface MustacheStatement extends CallNode {
  readonly type: "MustacheStatement" | "Decorator";
  readonly path: Expression;
  readonly escaped: boolean;
}

export interface BlockStatement extends CallNode {
  readonly type: "BlockStatement" | "DecoratorBlock";
  readonly path: Expression;
  readonly program?: Program;
  readonly inverse?: Program;
}

export interface PartialStatement extends CallNode {
  readonly type: "PartialStatement";
  readonly name: Expression;
}

export interface PartialBlockStatement extends CallNode {
  readonly type: "PartialBlockStatement";
  readonly name: Expression;
  readonly program: Program;
}

export interface ContentStatement extends NodeBase {
  readonly type: "ContentStatement";
  readonly value: string;
}

export interface CommentStatement extends NodeBase {
  readonly type: "CommentStatement";
}

export type Statement =
  | MustacheStatement
  | BlockStatement
  | PartialStatement
  | PartialBlockStatement
  | ContentStatement
  | CommentStatement;

export interface PathExpression extends NodeBase {
  readonly type: "PathExpression";
  readonly data: boolean;
  readonly depth: number;
  readonly parts: readonly string[];
  readonly original: string;
}

export interface SubExpression extends CallNode {
  readonly type: "SubExpression";
  readonly path: Expression;
}

export interface LiteralExpression extends NodeBase {
  readonly type:
    "StringLiteral" | "NumberLiteral" | "BooleanLiteral" | "UndefinedLiteral" | "NullLiteral";
  readonly value?: string | number | boolean;
}

export type Expression = PathExpression | SubExpression | LiteralExpression;

/** The helper name of a call, when the callee is a plain identifier such as `if` or `eq`. */
export function simpleName(expression: Expression): string | null {
  if (expression.type !== "PathExpression") {
    return null;
  }
  if (expression.data || expression.depth > 0 || expression.parts.length !== 1) {
    return null;
  }
  if (/^(this|\.)([./]|$)/.test(expression.original)) {
    return null;
  }

  return expression.parts[0] ?? null;
}

/** Whether a mustache or sub-expression calls a helper (it has arguments). */
export function hasArguments(node: CallNode): boolean {
  return node.params.length > 0 || (node.hash?.pairs.length ?? 0) > 0;
}

/** The static name of a partial reference, or null when it is dynamic (`{{> (expr)}}`). */
export function partialName(expression: Expression): string | null {
  switch (expression.type) {
    case "PathExpression":
      return expression.original;
    case "StringLiteral":
    case "NumberLiteral":
    case "BooleanLiteral":
      return String(expression.value);
    case "SubExpression":
    case "UndefinedLiteral":
    case "NullLiteral":
      return null;
  }
}
