import { HelperArgumentError } from "../errors.ts";
import type { HelperFunction } from "./arguments.ts";
import { fixedArity, hashOptions } from "./arguments.ts";
import { FormatterCache, locale, oneOf, timeZone } from "./intl.ts";

const STYLES = ["full", "long", "medium", "short"] as const;
const OPTIONS = ["dateStyle", "timeStyle", "locale", "timeZone"];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

const formatters = new FormatterCache<Intl.DateTimeFormat>();

function toDate(value: unknown): Date {
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value);
  }
  if (typeof value === "string" && ISO_DATE.test(value)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      return date;
    }
  }
  throw new HelperArgumentError(
    "formatDate",
    "expects an ISO 8601 date string or epoch milliseconds.",
  );
}

/**
 * `{{formatDate value dateStyle="long" timeStyle="short" locale="de-DE" timeZone="Europe/Berlin"}}`.
 * Empty values render as an empty string. Defaults: dateStyle medium, locale en, time zone UTC.
 */
export const formatDate: HelperFunction = fixedArity("formatDate", 1, ([value], options) => {
  const hash = hashOptions("formatDate", options, OPTIONS);
  if (value === null || value === undefined || value === "") {
    return "";
  }

  const date = toDate(value);
  const timeStyle = oneOf("formatDate", "timeStyle", hash.timeStyle, STYLES);
  const dateStyle =
    oneOf("formatDate", "dateStyle", hash.dateStyle, STYLES) ??
    (timeStyle === undefined ? "medium" : undefined);
  const resolvedLocale = locale("formatDate", hash.locale);
  const zone = timeZone("formatDate", hash.timeZone);

  const key = [resolvedLocale, zone, dateStyle ?? "", timeStyle ?? ""].join("|");
  const formatter = formatters.get(
    "formatDate",
    key,
    () =>
      new Intl.DateTimeFormat(resolvedLocale, {
        timeZone: zone,
        ...(dateStyle === undefined ? {} : { dateStyle }),
        ...(timeStyle === undefined ? {} : { timeStyle }),
      }),
  );
  return formatter.format(date);
});
