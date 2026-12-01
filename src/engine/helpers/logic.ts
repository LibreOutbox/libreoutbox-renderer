import { HelperArgumentError } from "../errors.ts";
import type { HelperFunction } from "./arguments.ts";
import { fixedArity, isTruthy, variadic } from "./arguments.ts";

function compare(name: string, left: unknown, right: unknown): number {
  const bothNumbers = typeof left === "number" && typeof right === "number";
  const bothStrings = typeof left === "string" && typeof right === "string";
  if (!bothNumbers && !bothStrings) {
    throw new HelperArgumentError(name, "compares two numbers or two strings.");
  }
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Comparison and boolean helpers, for sub-expressions such as `{{#if (eq plan "pro")}}`. */
export const logicHelpers: Readonly<Record<string, HelperFunction>> = {
  eq: fixedArity("eq", 2, ([left, right]) => left === right),
  ne: fixedArity("ne", 2, ([left, right]) => left !== right),
  lt: fixedArity("lt", 2, ([left, right]) => compare("lt", left, right) < 0),
  gt: fixedArity("gt", 2, ([left, right]) => compare("gt", left, right) > 0),
  and: variadic("and", 2, (args) => args.every(isTruthy)),
  or: variadic("or", 2, (args) => args.some(isTruthy)),
  not: fixedArity("not", 1, ([value]) => !isTruthy(value)),
};
