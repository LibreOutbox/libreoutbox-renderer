import type { HelperOptions } from "handlebars";

import { HelperArgumentError } from "../errors.ts";

/** A helper as Handlebars calls it: positional arguments followed by the options object. */
export type HelperFunction = (...args: unknown[]) => unknown;

/**
 * Wraps a helper with an exact arity check. Handlebars always appends the options object, so a
 * helper with `arity` arguments receives `arity + 1` values.
 */
export function fixedArity(
  name: string,
  arity: number,
  implementation: (args: readonly unknown[], options: HelperOptions) => unknown,
): HelperFunction {
  return (...received: unknown[]) => {
    const options = received[received.length - 1] as HelperOptions;
    const args = received.slice(0, -1);
    if (args.length !== arity) {
      throw new HelperArgumentError(name, `expects ${arity} argument(s), got ${args.length}.`);
    }
    return implementation(args, options);
  };
}

/** Wraps a variadic helper that needs at least `minimum` arguments. */
export function variadic(
  name: string,
  minimum: number,
  implementation: (args: readonly unknown[]) => unknown,
): HelperFunction {
  return (...received: unknown[]) => {
    const args = received.slice(0, -1);
    if (args.length < minimum) {
      throw new HelperArgumentError(name, `expects at least ${minimum} arguments.`);
    }
    return implementation(args);
  };
}

/** Rejects hash options other than the allowed ones, so helper options stay bounded. */
export function hashOptions(
  name: string,
  options: HelperOptions,
  allowed: readonly string[],
): Record<string, unknown> {
  const hash = (options.hash as Record<string, unknown> | undefined) ?? {};
  for (const key of Object.keys(hash)) {
    if (!allowed.includes(key)) {
      throw new HelperArgumentError(
        name,
        `unknown option "${key}"; allowed: ${allowed.join(", ") || "none"}.`,
      );
    }
  }
  return hash;
}

/** Handlebars truthiness: empty arrays are false, like in `{{#if}}`. */
export function isTruthy(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return Boolean(value);
}
