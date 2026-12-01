import { ItemErrorCode } from "../shared/error-codes.ts";
import type { ItemError } from "../shared/protocol.ts";

/** A helper received an argument or option it does not accept. The message names no data values. */
export class HelperArgumentError extends Error {
  constructor(helper: string, problem: string) {
    super(`${helper}: ${problem}`);
    this.name = "HelperArgumentError";
  }
}

/** The loop iteration budget of one render was exhausted. */
export class IterationLimitError extends Error {
  constructor(limit: number) {
    super(`Loops may run at most ${limit} iterations per email.`);
    this.name = "IterationLimitError";
  }
}

const STRICT_MISSING = /^"([^"]{1,200})" not defined in .* - (\d+):(\d+)$/s;
const MISSING_PARENT = /^Cannot read properties of (undefined|null)/;

/**
 * Maps an exception thrown while rendering one item to a public error. Messages are built here from
 * template-derived facts only (variable names and positions), never from data values or raw
 * exception text.
 */
export function toItemError(error: unknown): ItemError {
  if (error instanceof HelperArgumentError) {
    return { code: ItemErrorCode.INVALID_HELPER_ARGUMENT, message: error.message };
  }
  if (error instanceof IterationLimitError) {
    return { code: ItemErrorCode.ITERATION_LIMIT_EXCEEDED, message: error.message };
  }
  if (!(error instanceof Error)) {
    return { code: ItemErrorCode.FAILED, message: "Rendering failed." };
  }

  const strict = STRICT_MISSING.exec(error.message);
  if (strict) {
    return {
      code: ItemErrorCode.MISSING_VARIABLE,
      message: `Missing variable "${strict[1] ?? ""}" (line ${strict[2] ?? "?"}, column ${Number(strict[3]) + 1}).`,
    };
  }
  if (error instanceof TypeError && MISSING_PARENT.test(error.message)) {
    return {
      code: ItemErrorCode.MISSING_VARIABLE,
      message: "A helper argument reads a field of a missing object.",
    };
  }

  return { code: ItemErrorCode.FAILED, message: "Rendering failed." };
}
