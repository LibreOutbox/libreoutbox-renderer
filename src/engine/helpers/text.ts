import { HelperArgumentError } from "../errors.ts";
import type { HelperFunction } from "./arguments.ts";
import { fixedArity } from "./arguments.ts";

function toText(helper: string, value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  throw new HelperArgumentError(helper, "expects a string, number or boolean.");
}

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || value === "";
}

/** Text helpers. They return plain strings, which Handlebars escapes in the HTML part. */
export const textHelpers: Readonly<Record<string, HelperFunction>> = {
  uppercase: fixedArity("uppercase", 1, ([value]) => toText("uppercase", value).toUpperCase()),
  lowercase: fixedArity("lowercase", 1, ([value]) => toText("lowercase", value).toLowerCase()),
  default: fixedArity("default", 2, ([value, fallback]) => (isBlank(value) ? fallback : value)),
};
