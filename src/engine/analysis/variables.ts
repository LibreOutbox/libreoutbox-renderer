import type { Expression, Hash, PathExpression, Program, Statement } from "./ast.ts";
import { hasArguments, partialName, simpleName } from "./ast.ts";

/** Upper bound on reported variables, so the editor hint never becomes a large response. */
export const MAX_REPORTED_VARIABLES = 1000;

interface Scope {
  /** The data path the context refers to; null when it is unknown (for example a helper result). */
  readonly prefix: string | null;
  readonly params: ReadonlyMap<string, string | null>;
  readonly parent: Scope | null;
}

const ROOT: Scope = { prefix: "", params: new Map(), parent: null };
const THIS_PREFIX = /^(this|\.)([./]|$)/;

/**
 * Lists the data paths a template reads, relative to the render data: `contact.firstName`,
 * `items[].name` for fields of array elements inside `{{#each items}}`. Paths through helper results
 * or `@index`-style variables are skipped. Used by the editor to suggest and check variables.
 */
export function collectVariables(
  programs: readonly Program[],
  partials: ReadonlyMap<string, Program>,
): string[] {
  const collector = new VariableCollector(partials);
  for (const program of programs) {
    collector.program(program, ROOT);
  }
  return [...collector.variables].sort();
}

class VariableCollector {
  readonly variables = new Set<string>();
  private readonly partials: ReadonlyMap<string, Program>;
  private readonly visitedPartials = new Set<string>();
  private readonly partialStack: string[] = [];

  constructor(partials: ReadonlyMap<string, Program>) {
    this.partials = partials;
  }

  program(program: Program | undefined, scope: Scope): void {
    for (const statement of program?.body ?? []) {
      this.statement(statement, scope);
    }
  }

  private statement(statement: Statement, scope: Scope): void {
    switch (statement.type) {
      case "MustacheStatement":
        if (hasArguments(statement)) {
          this.arguments(statement.params, statement.hash, scope);
        } else {
          this.value(statement.path, scope);
        }
        break;
      case "BlockStatement":
        this.block(statement.path, statement.params, statement.hash, scope, statement);
        break;
      case "PartialStatement":
        this.arguments(statement.params, statement.hash, scope);
        this.partial(partialName(statement.name), statement.params[0], statement.hash, scope);
        break;
      case "PartialBlockStatement":
        this.arguments(statement.params, statement.hash, scope);
        this.partial(partialName(statement.name), statement.params[0], statement.hash, scope);
        this.program(statement.program, scope);
        break;
      case "Decorator":
      case "DecoratorBlock":
      case "ContentStatement":
      case "CommentStatement":
        break;
    }
  }

  private block(
    callee: Expression,
    params: readonly Expression[],
    hash: Hash | undefined,
    scope: Scope,
    node: { readonly program?: Program; readonly inverse?: Program },
  ): void {
    this.arguments(params, hash, scope);
    const name = simpleName(callee);
    const argument = params[0];
    const base = argument ? this.resolve(argument, scope) : null;
    const blockParams = node.program?.blockParams ?? [];

    if (name === "each" || name === "with") {
      const prefix = base === null ? null : name === "each" ? `${base}[]` : base;
      const named = new Map<string, string | null>();
      blockParams.forEach((param, position) => {
        named.set(param, position === 0 ? prefix : null);
      });
      this.program(node.program, { prefix, params: named, parent: scope });
    } else {
      this.program(node.program, scope);
    }
    this.program(node.inverse, scope);
  }

  private partial(
    name: string | null,
    contextArgument: Expression | undefined,
    hash: Hash | undefined,
    scope: Scope,
  ): void {
    const program = name === null ? undefined : this.partials.get(name);
    if (name === null || !program || this.partialStack.includes(name)) {
      return;
    }

    const prefix = contextArgument ? this.resolve(contextArgument, scope) : scope.prefix;
    const visitKey = `${name}\u0000${prefix ?? "\u0001"}`;
    if (this.visitedPartials.has(visitKey)) {
      return;
    }
    this.visitedPartials.add(visitKey);

    const params = new Map<string, string | null>(
      (hash?.pairs ?? []).map((pair) => [pair.key, null]),
    );
    this.partialStack.push(name);
    this.program(program, { prefix, params, parent: null });
    this.partialStack.pop();
  }

  private arguments(params: readonly Expression[], hash: Hash | undefined, scope: Scope): void {
    for (const param of params) {
      this.value(param, scope);
    }
    for (const pair of hash?.pairs ?? []) {
      this.value(pair.value, scope);
    }
  }

  private value(expression: Expression, scope: Scope): void {
    if (expression.type === "SubExpression") {
      this.arguments(expression.params, expression.hash, scope);
      return;
    }

    const path = this.resolve(expression, scope);
    if (path && this.variables.size < MAX_REPORTED_VARIABLES) {
      this.variables.add(path);
    }
  }

  private resolve(expression: Expression, scope: Scope): string | null {
    if (expression.type !== "PathExpression") {
      return null;
    }
    return resolvePath(expression, scope);
  }
}

function resolvePath(path: PathExpression, scope: Scope): string | null {
  if (path.data) {
    return path.parts[0] === "root" ? joinPath("", path.parts.slice(1)) : null;
  }

  let target: Scope | null = scope;
  for (let level = 0; level < path.depth && target; level++) {
    target = target.parent;
  }
  if (!target) {
    return null;
  }

  const head = path.parts[0];
  const blockParam =
    head !== undefined && path.depth === 0 && !THIS_PREFIX.test(path.original)
      ? findBlockParam(target, head)
      : undefined;
  if (blockParam !== undefined) {
    return blockParam === null ? null : joinPath(blockParam, path.parts.slice(1));
  }

  return target.prefix === null ? null : joinPath(target.prefix, path.parts);
}

function findBlockParam(scope: Scope, name: string): string | null | undefined {
  for (let current: Scope | null = scope; current; current = current.parent) {
    if (current.params.has(name)) {
      return current.params.get(name);
    }
  }
  return undefined;
}

function joinPath(base: string, parts: readonly string[]): string | null {
  const joined = [base, ...parts].filter((part) => part.length > 0).join(".");
  return joined.length > 0 ? joined : null;
}
