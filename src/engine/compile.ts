import type { TemplateDelegate } from "handlebars";

import { TemplateErrorCode } from "../shared/error-codes.ts";
import type { PartName, TemplateError } from "../shared/protocol.ts";
import type { Program } from "./analysis/ast.ts";
import type { HandlebarsEnvironment, OutputMode } from "./environment.ts";
import { compileOptions } from "./environment.ts";
import type { TemplateAnalysis } from "./validate-template.ts";

export type CompiledPartials = Record<string, TemplateDelegate>;

export interface CompiledTemplate {
  readonly parts: ReadonlyMap<PartName, TemplateDelegate>;
  readonly partialsFor: (part: PartName) => CompiledPartials;
}

export function outputMode(part: PartName): OutputMode {
  return part === "html" ? "html" : "text";
}

type HandlebarsAst = Parameters<HandlebarsEnvironment["compile"]>[0];

function asAst(program: Program): HandlebarsAst {
  // The AST was produced by Handlebars.parse from template source in this process.
  return program;
}

/**
 * Compiles every part once per batch. Partials are compiled per output mode, because a partial used
 * in the html part must escape while the same partial in the text part must not. Partial maps have
 * no prototype, so a partial name can never resolve to an inherited property.
 */
export function compileTemplate(
  environment: HandlebarsEnvironment,
  analysis: TemplateAnalysis,
): CompiledTemplate {
  const parts = new Map<PartName, TemplateDelegate>();
  for (const [part, program] of analysis.parts) {
    parts.set(part, environment.compile(asAst(program), compileOptions(outputMode(part))));
  }

  const compilePartials = (names: ReadonlySet<string>, mode: OutputMode): CompiledPartials => {
    const compiled = Object.create(null) as CompiledPartials;
    for (const name of names) {
      const program = analysis.partialPrograms.get(name);
      if (program) {
        compiled[name] = environment.compile(asAst(program), compileOptions(mode));
      }
    }
    return compiled;
  };

  const htmlPartials = compilePartials(analysis.htmlPartials, "html");
  const textPartials = compilePartials(analysis.textPartials, "text");
  return {
    parts,
    partialsFor: (part) => (part === "html" ? htmlPartials : textPartials),
  };
}

/**
 * Runs the Handlebars compiler (code generation only, nothing is evaluated) over every part and
 * reachable partial, to surface compiler errors at save time.
 */
export function precompileErrors(
  environment: HandlebarsEnvironment,
  analysis: TemplateAnalysis,
): TemplateError[] {
  const errors: TemplateError[] = [];
  const attempt = (
    ref: { part: PartName; partial?: string },
    program: Program,
    mode: OutputMode,
  ) => {
    try {
      environment.precompile(asAst(program), compileOptions(mode));
    } catch (error) {
      errors.push({ ...ref, ...compilerMessage(error) });
    }
  };

  for (const [part, program] of analysis.parts) {
    attempt({ part }, program, outputMode(part));
  }
  for (const [name, program] of analysis.partialPrograms) {
    if (analysis.htmlPartials.has(name)) {
      attempt({ part: "html", partial: name }, program, "html");
    }
    if (analysis.textPartials.has(name)) {
      attempt({ part: "text", partial: name }, program, "text");
    }
  }
  return errors;
}

function compilerMessage(error: unknown): Omit<TemplateError, "part" | "partial"> {
  const message = error instanceof Error ? error.message : "The template could not be compiled.";
  const located = /^(.*) - (\d+):(\d+)$/s.exec(message);
  if (!located) {
    return { code: TemplateErrorCode.COMPILE_ERROR, message: message.split("\n")[0] ?? message };
  }
  return {
    code: TemplateErrorCode.COMPILE_ERROR,
    message: located[1] ?? message,
    line: Number(located[2]),
    column: Number(located[3]) + 1,
  };
}
