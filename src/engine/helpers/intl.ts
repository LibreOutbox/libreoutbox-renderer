import { HelperArgumentError } from "../errors.ts";

export const DEFAULT_LOCALE = "en";
const MAX_LOCALE_LENGTH = 35;
const MAX_TIME_ZONE_LENGTH = 64;
const MAX_CACHED_FORMATTERS = 256;
const MAX_CACHED_LOCALES = 256;

// Canonicalizing a locale is surprisingly expensive and a batch uses only a few locales.
const canonicalLocales = new Map<string, string>();

/** Validates a BCP 47 locale tag supplied by a template or data. */
export function locale(helper: string, value: unknown): string {
  if (value === undefined) {
    return DEFAULT_LOCALE;
  }
  if (
    typeof value !== "string" ||
    value.length > MAX_LOCALE_LENGTH ||
    !/^[A-Za-z0-9-]+$/.test(value)
  ) {
    throw new HelperArgumentError(helper, "locale must be a BCP 47 language tag such as de-DE.");
  }

  const cached = canonicalLocales.get(value);
  if (cached !== undefined) {
    return cached;
  }

  try {
    const canonical = Intl.getCanonicalLocales(value)[0] ?? DEFAULT_LOCALE;
    if (canonicalLocales.size >= MAX_CACHED_LOCALES) {
      canonicalLocales.clear();
    }
    canonicalLocales.set(value, canonical);
    return canonical;
  } catch {
    throw new HelperArgumentError(helper, "locale must be a BCP 47 language tag such as de-DE.");
  }
}

/** Validates an IANA time zone name such as Europe/Berlin. */
export function timeZone(helper: string, value: unknown): string {
  if (value === undefined) {
    return "UTC";
  }
  if (
    typeof value !== "string" ||
    value.length > MAX_TIME_ZONE_LENGTH ||
    !/^[A-Za-z0-9_+/-]+$/.test(value)
  ) {
    throw new HelperArgumentError(
      helper,
      "timeZone must be an IANA time zone such as Europe/Berlin.",
    );
  }
  return value;
}

/** Validates a small non-negative integer option such as a fraction digit count. */
export function boundedInteger(
  helper: string,
  name: string,
  value: unknown,
  max: number,
): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) {
    throw new HelperArgumentError(helper, `${name} must be an integer from 0 to ${max}.`);
  }
  return value;
}

/** Validates one value from a fixed set of options. */
export function oneOf<T extends string>(
  helper: string,
  name: string,
  value: unknown,
  allowed: readonly T[],
): T | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new HelperArgumentError(helper, `${name} must be one of ${allowed.join(", ")}.`);
  }
  return value as T;
}

/**
 * A bounded cache of Intl formatters. Creating a formatter is far more expensive than using one, and
 * a batch typically formats every item the same way. It lives only as long as the render process.
 */
export class FormatterCache<T> {
  private readonly entries = new Map<string, T>();

  get(helper: string, key: string, create: () => T): T {
    const cached = this.entries.get(key);
    if (cached) {
      return cached;
    }

    let formatter: T;
    try {
      formatter = create();
    } catch {
      throw new HelperArgumentError(helper, "unsupported locale, time zone or format options.");
    }
    if (this.entries.size >= MAX_CACHED_FORMATTERS) {
      this.entries.clear();
    }
    this.entries.set(key, formatter);
    return formatter;
  }
}
