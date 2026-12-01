import { HelperArgumentError } from "../errors.ts";
import type { HelperFunction } from "./arguments.ts";
import { fixedArity, hashOptions } from "./arguments.ts";
import { boundedInteger, FormatterCache, locale, oneOf } from "./intl.ts";

const STYLES = ["decimal", "percent", "currency"] as const;
const OPTIONS = [
  "style",
  "currency",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "useGrouping",
  "locale",
];
const MAX_FRACTION_DIGITS = 10;
const NUMERIC_STRING = /^-?\d{1,20}(\.\d{1,20})?$/;

const formatters = new FormatterCache<Intl.NumberFormat>();

function toNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && NUMERIC_STRING.test(value)) {
    return Number(value);
  }
  throw new HelperArgumentError("formatNumber", "expects a finite number or numeric string.");
}

function currency(style: string, value: unknown): string | undefined {
  if (style !== "currency") {
    if (value !== undefined) {
      throw new HelperArgumentError("formatNumber", 'currency requires style="currency".');
    }
    return undefined;
  }
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) {
    throw new HelperArgumentError("formatNumber", "currency must be an ISO 4217 code such as EUR.");
  }
  return value;
}

function fractionDigits(hash: Record<string, unknown>): { min?: number; max?: number } {
  const min = boundedInteger(
    "formatNumber",
    "minimumFractionDigits",
    hash.minimumFractionDigits,
    MAX_FRACTION_DIGITS,
  );
  const max = boundedInteger(
    "formatNumber",
    "maximumFractionDigits",
    hash.maximumFractionDigits,
    MAX_FRACTION_DIGITS,
  );
  if (min !== undefined && max !== undefined && min > max) {
    throw new HelperArgumentError(
      "formatNumber",
      "minimumFractionDigits must not exceed maximumFractionDigits.",
    );
  }
  return { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
}

/**
 * `{{formatNumber total style="currency" currency="EUR" locale="de-DE"}}`. Empty values render as an
 * empty string.
 */
export const formatNumber: HelperFunction = fixedArity("formatNumber", 1, ([value], options) => {
  const hash = hashOptions("formatNumber", options, OPTIONS);
  if (value === null || value === undefined || value === "") {
    return "";
  }

  const number = toNumber(value);
  const style = oneOf("formatNumber", "style", hash.style, STYLES) ?? "decimal";
  const code = currency(style, hash.currency);
  const digits = fractionDigits(hash);
  if (hash.useGrouping !== undefined && typeof hash.useGrouping !== "boolean") {
    throw new HelperArgumentError("formatNumber", "useGrouping must be true or false.");
  }
  const useGrouping = hash.useGrouping !== false;
  const resolvedLocale = locale("formatNumber", hash.locale);

  const key = [resolvedLocale, style, code, digits.min, digits.max, useGrouping].join("|");
  const formatter = formatters.get(
    "formatNumber",
    key,
    () =>
      new Intl.NumberFormat(resolvedLocale, {
        style,
        useGrouping,
        ...(code === undefined ? {} : { currency: code }),
        ...(digits.min === undefined ? {} : { minimumFractionDigits: digits.min }),
        ...(digits.max === undefined ? {} : { maximumFractionDigits: digits.max }),
      }),
  );
  return formatter.format(number);
});
