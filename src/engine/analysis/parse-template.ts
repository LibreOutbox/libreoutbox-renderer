import Handlebars from "handlebars";

import type { Program } from "./ast.ts";

export interface ParseFailure {
  readonly kind: "syntax" | "nesting";
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
}

export type ParseOutcome =
  | { readonly ok: true; readonly program: Program }
  | { readonly ok: false; readonly failure: ParseFailure };

interface HandlebarsException {
  readonly message: string;
  readonly lineNumber?: number;
  readonly column?: number;
}

/** Parses template source into an AST, mapping parser exceptions to a location and a short message. */
export function parseTemplate(source: string): ParseOutcome {
  try {
    return { ok: true, program: Handlebars.parse(source) as unknown as Program };
  } catch (error) {
    return { ok: false, failure: toFailure(error) };
  }
}

function toFailure(error: unknown): ParseFailure {
  if (error instanceof RangeError) {
    return { kind: "nesting", message: "The template is nested too deeply to parse." };
  }

  const exception = error as HandlebarsException;
  const message = typeof exception.message === "string" ? exception.message : "Invalid template.";
  const parseError = /^Parse error on line (\d+):/.exec(message);
  if (parseError) {
    return { kind: "syntax", message: summarizeParseError(message), line: Number(parseError[1]) };
  }

  const location = /^(.*) - (\d+):(\d+)$/s.exec(message);
  if (location) {
    return {
      kind: "syntax",
      message: location[1] ?? message,
      line: Number(location[2]),
      column: Number(location[3]) + 1,
    };
  }

  return { kind: "syntax", message: firstLine(message) };
}

/** Jison messages embed a source excerpt; keep only the expectation, which names tokens only. */
function summarizeParseError(message: string): string {
  const lines = message.split("\n");
  const expectation = lines[lines.length - 1] ?? "";
  return expectation.startsWith("Expecting")
    ? `Syntax error: ${expectation.charAt(0).toLowerCase()}${expectation.slice(1)}.`
    : "Syntax error.";
}

function firstLine(message: string): string {
  return message.split("\n")[0] ?? message;
}
