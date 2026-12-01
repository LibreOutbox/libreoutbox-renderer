import { TemplateErrorCode } from "../shared/error-codes.ts";
import type {
  EngineLimits,
  PartName,
  Partials,
  TemplateError,
  TemplateParts,
} from "../shared/protocol.ts";
import { PART_NAMES } from "../shared/protocol.ts";
import type { PartialReference, RuleViolation } from "./analysis/ast-rules.ts";
import { checkRules } from "./analysis/ast-rules.ts";
import type { Program } from "./analysis/ast.ts";
import { checkHtmlContexts } from "./analysis/html-contexts.ts";
import { parseTemplate } from "./analysis/parse-template.ts";
import { collectVariables } from "./analysis/variables.ts";
import { FORBIDDEN_PROPERTIES } from "./helpers/catalog.ts";

/** Upper bound on reported errors; the first ones are what an editor needs. */
export const MAX_REPORTED_ERRORS = 100;

interface SourceRef {
  readonly part: PartName;
  readonly partial?: string;
}

interface ParsedSource {
  readonly program: Program;
  readonly references: readonly PartialReference[];
}

export interface TemplateAnalysis {
  readonly errors: readonly TemplateError[];
  readonly variables: readonly string[];
  readonly partials: readonly string[];
  /** Parsed parts that are present in the template. */
  readonly parts: ReadonlyMap<PartName, Program>;
  /** Parsed partials, by name, that are reachable from at least one part. */
  readonly partialPrograms: ReadonlyMap<string, Program>;
  /** Partials reachable from the html part and from the plain-text parts. */
  readonly htmlPartials: ReadonlySet<string>;
  readonly textPartials: ReadonlySet<string>;
}

/**
 * Validates a template and its partials: sizes, syntax, the allowed language subset, the partial
 * graph (missing partials, cycles, depth) and HTML output contexts. Only partials reachable from a
 * part are parsed, so a workspace can send its whole partial library cheaply.
 */
export function validateTemplate(
  template: TemplateParts,
  partials: Partials,
  limits: EngineLimits,
): TemplateAnalysis {
  return new TemplateValidator(template, partials, limits).run();
}

class TemplateValidator {
  private readonly errors: TemplateError[] = [];
  private readonly parts = new Map<PartName, ParsedSource>();
  private readonly parsedPartials = new Map<string, ParsedSource | null>();
  private readonly partialSources: ReadonlyMap<string, string>;
  private readonly template: TemplateParts;
  private readonly limits: EngineLimits;

  constructor(template: TemplateParts, partials: Partials, limits: EngineLimits) {
    this.template = template;
    this.limits = limits;
    this.partialSources = new Map(Object.entries(partials));
  }

  run(): TemplateAnalysis {
    const presentParts = PART_NAMES.filter((part) => typeof this.template[part] === "string");
    this.checkPartialCount(presentParts[0] ?? "html");

    for (const part of presentParts) {
      this.parsePart(part, this.template[part] ?? "");
    }

    const htmlPartials = this.reachablePartials(["html"]);
    const textPartials = this.reachablePartials(["subject", "preheader", "text"]);
    this.checkPartialGraph();
    this.checkHtml(htmlPartials);

    return this.result(htmlPartials, textPartials);
  }

  private checkPartialCount(part: PartName): void {
    if (this.partialSources.size > this.limits.maxPartials) {
      this.report({ part }, [
        {
          code: TemplateErrorCode.TOO_MANY_PARTIALS,
          message: `At most ${this.limits.maxPartials} partials may be supplied.`,
        },
      ]);
    }
  }

  private parsePart(part: PartName, source: string): void {
    const maxChars =
      part === "subject" || part === "preheader"
        ? this.limits.maxSubjectTemplateChars
        : this.limits.maxTemplateChars;
    const parsed = this.parseSource({ part }, source, maxChars, false);
    if (parsed) {
      this.parts.set(part, parsed);
    }
  }

  /** Parses a partial the first time it is reached; errors are reported against that part. */
  private partial(name: string, via: PartName): ParsedSource | null {
    if (this.parsedPartials.has(name)) {
      return this.parsedPartials.get(name) ?? null;
    }

    const source = this.partialSources.get(name);
    const parsed =
      source === undefined
        ? null
        : this.parseSource({ part: via, partial: name }, source, this.limits.maxPartialChars, true);
    this.parsedPartials.set(name, parsed);
    return parsed;
  }

  private parseSource(
    ref: SourceRef,
    source: string,
    maxChars: number,
    isPartial: boolean,
  ): ParsedSource | null {
    if (source.length > maxChars) {
      this.report(ref, [
        {
          code: TemplateErrorCode.TOO_LARGE,
          message: `The template may contain at most ${maxChars} characters.`,
        },
      ]);
      return null;
    }

    const outcome = parseTemplate(source);
    if (!outcome.ok) {
      const { failure } = outcome;
      const code =
        failure.kind === "nesting"
          ? TemplateErrorCode.NESTING_TOO_DEEP
          : TemplateErrorCode.SYNTAX_ERROR;
      this.errors.push({
        ...ref,
        code,
        message: failure.message,
        ...(failure.line === undefined ? {} : { line: failure.line }),
        ...(failure.column === undefined ? {} : { column: failure.column }),
      });
      return null;
    }

    const rules = checkRules(outcome.program, {
      maxNestingDepth: this.limits.maxNestingDepth,
      isPartial,
    });
    this.report(ref, rules.violations);
    return { program: outcome.program, references: rules.partialReferences };
  }

  /** Breadth-first walk over partial references; parses each reachable partial once. */
  private reachablePartials(roots: readonly PartName[]): Set<string> {
    const reachable = new Set<string>();
    for (const part of roots) {
      const queue = [...(this.parts.get(part)?.references ?? [])];
      while (queue.length > 0) {
        const reference = queue.shift();
        if (!reference || reachable.has(reference.name)) {
          continue;
        }
        reachable.add(reference.name);
        queue.push(...(this.partial(reference.name, part)?.references ?? []));
      }
    }
    return reachable;
  }

  /** Reports missing partials, cycles and chains deeper than the partial depth limit. */
  private checkPartialGraph(): void {
    const heights = new Map<string, number>();
    const visiting = new Set<string>();
    const reported = new Set<string>();

    const height = (name: string, via: PartName): number => {
      const known = heights.get(name);
      if (known !== undefined) {
        return known;
      }
      visiting.add(name);
      let tallest = 0;
      for (const reference of this.partial(name, via)?.references ?? []) {
        tallest = Math.max(tallest, edge({ part: via, partial: name }, reference, via));
      }
      visiting.delete(name);
      heights.set(name, tallest + 1);
      return tallest + 1;
    };

    const edge = (from: SourceRef, reference: PartialReference, via: PartName): number => {
      const key = `${from.partial ?? ""}\u0000${reference.name}\u0000${locationKey(reference)}`;
      if (FORBIDDEN_PROPERTIES.has(reference.name) || !this.partialSources.has(reference.name)) {
        this.reportOnce(
          reported,
          key,
          from,
          reference,
          TemplateErrorCode.PARTIAL_NOT_FOUND,
          `The partial "${reference.name}" does not exist.`,
        );
        return 0;
      }
      if (visiting.has(reference.name)) {
        this.reportOnce(
          reported,
          key,
          from,
          reference,
          TemplateErrorCode.PARTIAL_CYCLE,
          `The partial "${reference.name}" includes itself.`,
        );
        return 0;
      }
      return height(reference.name, via);
    };

    for (const [part, parsed] of this.parts) {
      for (const reference of parsed.references) {
        const depth = edge({ part }, reference, part);
        if (depth > this.limits.maxPartialDepth) {
          this.reportOnce(
            reported,
            `${part}\u0000depth\u0000${reference.name}`,
            { part },
            reference,
            TemplateErrorCode.PARTIAL_TOO_DEEP,
            `Partials may be nested at most ${this.limits.maxPartialDepth} levels deep.`,
          );
        }
      }
    }
  }

  private checkHtml(htmlPartials: ReadonlySet<string>): void {
    const html = this.parts.get("html");
    if (html) {
      this.report({ part: "html" }, checkHtmlContexts(html.program));
    }
    for (const name of htmlPartials) {
      const parsed = this.parsedPartials.get(name);
      if (parsed) {
        this.report({ part: "html", partial: name }, checkHtmlContexts(parsed.program));
      }
    }
  }

  private result(htmlPartials: Set<string>, textPartials: Set<string>): TemplateAnalysis {
    const partialPrograms = new Map<string, Program>();
    for (const [name, parsed] of this.parsedPartials) {
      if (parsed) {
        partialPrograms.set(name, parsed.program);
      }
    }
    const parts = new Map([...this.parts].map(([part, parsed]) => [part, parsed.program]));
    const referenced = [...new Set([...htmlPartials, ...textPartials])]
      .filter((name) => this.partialSources.has(name))
      .sort();

    return {
      errors: sortErrors(this.errors).slice(0, MAX_REPORTED_ERRORS),
      variables: collectVariables([...parts.values()], partialPrograms),
      partials: referenced,
      parts,
      partialPrograms,
      htmlPartials,
      textPartials,
    };
  }

  private reportOnce(
    reported: Set<string>,
    key: string,
    from: SourceRef,
    reference: PartialReference,
    code: TemplateErrorCode,
    message: string,
  ): void {
    if (reported.has(key)) {
      return;
    }
    reported.add(key);
    this.report(from, [{ code, message, loc: reference.loc }]);
  }

  private report(ref: SourceRef, violations: readonly RuleViolation[]): void {
    for (const violation of violations) {
      const start = violation.loc?.start;
      this.errors.push({
        part: ref.part,
        ...(ref.partial === undefined ? {} : { partial: ref.partial }),
        code: violation.code,
        message: violation.message,
        ...(start ? { line: start.line, column: start.column + 1 } : {}),
      });
    }
  }
}

function locationKey(reference: PartialReference): string {
  const start = reference.loc?.start;
  return start ? `${start.line}:${start.column}` : "";
}

function sortErrors(errors: readonly TemplateError[]): TemplateError[] {
  const partOrder = (part: PartName): number => PART_NAMES.indexOf(part);
  return [...errors].sort(
    (left, right) =>
      partOrder(left.part) - partOrder(right.part) ||
      (left.partial ?? "").localeCompare(right.partial ?? "") ||
      (left.line ?? 0) - (right.line ?? 0) ||
      (left.column ?? 0) - (right.column ?? 0),
  );
}
