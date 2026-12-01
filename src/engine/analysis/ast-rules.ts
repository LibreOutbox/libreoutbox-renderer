import { TemplateErrorCode } from "../../shared/error-codes.ts";
import {
  ALLOWED_DATA_VARIABLES,
  BLOCK_HELPERS,
  FORBIDDEN_PROPERTIES,
  INLINE_HELPERS,
} from "../helpers/catalog.ts";
import type {
  BlockStatement,
  Expression,
  Hash,
  MustacheStatement,
  PartialBlockStatement,
  PartialStatement,
  PathExpression,
  Program,
  SourceLocation,
  Statement,
  SubExpression,
} from "./ast.ts";
import { hasArguments, partialName, simpleName } from "./ast.ts";

export interface RuleViolation {
  readonly code: TemplateErrorCode;
  readonly message: string;
  readonly loc?: SourceLocation | undefined;
}

export interface PartialReference {
  readonly name: string;
  readonly loc?: SourceLocation | undefined;
}

export interface RuleAnalysis {
  readonly violations: readonly RuleViolation[];
  readonly partialReferences: readonly PartialReference[];
}

export interface RuleOptions {
  readonly maxNestingDepth: number;
  /** `{{> @partial-block}}` is only meaningful inside a partial used as a layout. */
  readonly isPartial: boolean;
}

const PARTIAL_BLOCK = "@partial-block";

/**
 * Checks one parsed template source against the language subset this service allows: escaped output
 * only, the fixed helper set, no decorators, static partial names, allowed data variables and no
 * prototype-related property names. Collects partial references for the partial graph.
 */
export function checkRules(program: Program, options: RuleOptions): RuleAnalysis {
  const walker = new RuleWalker(options);
  walker.program(program, 0);
  return { violations: walker.violations, partialReferences: walker.references };
}

class RuleWalker {
  readonly violations: RuleViolation[] = [];
  readonly references: PartialReference[] = [];
  private readonly options: RuleOptions;
  private nestingReported = false;

  constructor(options: RuleOptions) {
    this.options = options;
  }

  program(program: Program | undefined, depth: number): void {
    if (!program) {
      return;
    }
    for (const statement of program.body) {
      this.statement(statement, depth);
    }
  }

  private statement(statement: Statement, depth: number): void {
    switch (statement.type) {
      case "MustacheStatement":
      case "Decorator":
        this.mustache(statement, depth);
        break;
      case "BlockStatement":
      case "DecoratorBlock":
        this.block(statement, depth);
        break;
      case "PartialStatement":
        this.partial(statement, depth);
        break;
      case "PartialBlockStatement":
        this.partialBlock(statement, depth);
        break;
      case "ContentStatement":
      case "CommentStatement":
        break;
    }
  }

  private mustache(node: MustacheStatement, depth: number): void {
    if (node.type === "Decorator") {
      this.decorator(node.loc);
      return;
    }
    if (!node.escaped) {
      this.report(
        TemplateErrorCode.UNESCAPED_OUTPUT,
        "Unescaped output ({{{ }}} or {{& }}) is not allowed; use {{ }}.",
        node.loc,
      );
    }

    if (hasArguments(node)) {
      this.inlineCall(node.path, node, depth);
    } else {
      this.value(node.path, depth);
    }
  }

  private block(node: BlockStatement, depth: number): void {
    if (node.type === "DecoratorBlock") {
      this.decorator(node.loc);
      return;
    }
    if (!this.enter(depth + 1, node.loc)) {
      return;
    }

    const name = simpleName(node.path);
    if (name === null || !BLOCK_HELPERS.has(name)) {
      this.report(
        TemplateErrorCode.UNKNOWN_HELPER,
        `Unknown block helper "${describe(node.path)}"; allowed: ${[...BLOCK_HELPERS].join(", ")}.`,
        node.loc,
      );
    }

    const forbiddenParam = node.program?.blockParams?.find((param) =>
      FORBIDDEN_PROPERTIES.has(param),
    );
    if (forbiddenParam !== undefined) {
      this.forbidden(forbiddenParam, node.loc);
    }

    this.arguments(node.params, node.hash, depth + 1);
    this.program(node.program, depth + 1);
    this.program(node.inverse, depth + 1);
  }

  private partial(node: PartialStatement, depth: number): void {
    this.partialReference(node.name, node.loc, true);
    this.arguments(node.params, node.hash, depth);
  }

  private partialBlock(node: PartialBlockStatement, depth: number): void {
    if (!this.enter(depth + 1, node.loc)) {
      return;
    }
    this.partialReference(node.name, node.loc, false);
    this.arguments(node.params, node.hash, depth + 1);
    this.program(node.program, depth + 1);
  }

  private partialReference(
    expression: Expression,
    loc: SourceLocation | undefined,
    allowPartialBlock: boolean,
  ): void {
    const name = partialName(expression);
    if (name === null || (name === PARTIAL_BLOCK && !allowPartialBlock)) {
      this.report(
        TemplateErrorCode.DYNAMIC_PARTIAL,
        "Partial names must be static, for example {{> footer}}.",
        loc,
      );
      return;
    }

    if (name === PARTIAL_BLOCK) {
      if (!this.options.isPartial) {
        this.report(
          TemplateErrorCode.PARTIAL_NOT_FOUND,
          "{{> @partial-block}} can only be used inside a partial.",
          loc,
        );
      }
      return;
    }

    this.references.push({ name, loc });
  }

  private inlineCall(callee: Expression, node: SubExpression | MustacheStatement, depth: number) {
    const name = simpleName(callee);
    if (name === null || !INLINE_HELPERS.has(name)) {
      const hint = name !== null && BLOCK_HELPERS.has(name) ? ` Use {{#${name}}} as a block.` : "";
      this.report(
        TemplateErrorCode.UNKNOWN_HELPER,
        `Unknown helper "${describe(callee)}".${hint}`,
        node.loc,
      );
    }
    if (name === "lookup") {
      this.lookupLiterals(node.params);
    }

    this.arguments(node.params, node.hash, depth);
  }

  private lookupLiterals(params: readonly Expression[]): void {
    for (const param of params) {
      if (param.type === "StringLiteral" && FORBIDDEN_PROPERTIES.has(String(param.value))) {
        this.forbidden(String(param.value), param.loc);
      }
    }
  }

  private arguments(params: readonly Expression[], hash: Hash | undefined, depth: number): void {
    for (const param of params) {
      this.value(param, depth);
    }
    for (const pair of hash?.pairs ?? []) {
      if (FORBIDDEN_PROPERTIES.has(pair.key)) {
        this.forbidden(pair.key, pair.value.loc);
      }
      this.value(pair.value, depth);
    }
  }

  private value(expression: Expression, depth: number): void {
    if (expression.type === "PathExpression") {
      this.path(expression);
    } else if (expression.type === "SubExpression") {
      if (this.enter(depth + 1, expression.loc)) {
        this.inlineCall(expression.path, expression, depth + 1);
      }
    }
  }

  private path(path: PathExpression): void {
    if (path.data) {
      const variable = path.parts[0] ?? "";
      if (!ALLOWED_DATA_VARIABLES.has(variable)) {
        this.report(
          TemplateErrorCode.UNKNOWN_DATA_VARIABLE,
          `Unknown data variable "@${variable}"; allowed: ${[...ALLOWED_DATA_VARIABLES].map((name) => `@${name}`).join(", ")}.`,
          path.loc,
        );
      }
    }

    const forbidden = path.parts.find((part) => FORBIDDEN_PROPERTIES.has(part));
    if (forbidden !== undefined) {
      this.forbidden(forbidden, path.loc);
    }
  }

  private forbidden(property: string, loc: SourceLocation | undefined): void {
    this.report(
      TemplateErrorCode.FORBIDDEN_PROPERTY,
      `The property "${property}" cannot be used in templates.`,
      loc,
    );
  }

  private decorator(loc: SourceLocation | undefined): void {
    this.report(
      TemplateErrorCode.DECORATOR_NOT_ALLOWED,
      "Decorators ({{* }}, {{#* }}, including inline partials) are not allowed.",
      loc,
    );
  }

  /** Returns false (and reports once) when the nesting limit is exceeded. */
  private enter(depth: number, loc: SourceLocation | undefined): boolean {
    if (depth <= this.options.maxNestingDepth) {
      return true;
    }
    if (!this.nestingReported) {
      this.nestingReported = true;
      this.report(
        TemplateErrorCode.NESTING_TOO_DEEP,
        `Blocks and sub-expressions may be nested at most ${this.options.maxNestingDepth} levels deep.`,
        loc,
      );
    }
    return false;
  }

  private report(code: TemplateErrorCode, message: string, loc: SourceLocation | undefined): void {
    this.violations.push({ code, message, loc });
  }
}

function describe(expression: Expression): string {
  if (expression.type === "PathExpression") {
    return expression.original;
  }
  return expression.type;
}
