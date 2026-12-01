/** Schemes that may survive in rendered email HTML. Scheme-less (relative) URLs are also allowed. */
export const ALLOWED_URL_SCHEMES: ReadonlySet<string> = new Set(["https", "http", "mailto", "tel"]);

/**
 * Attributes whose value is a URL (or a list of URLs) in HTML, SVG or legacy markup that email
 * clients still understand.
 */
export const URL_ATTRIBUTES: ReadonlySet<string> = new Set([
  "action",
  "archive",
  "background",
  "cite",
  "classid",
  "codebase",
  "data",
  "dynsrc",
  "formaction",
  "href",
  "icon",
  "longdesc",
  "lowsrc",
  "manifest",
  "ping",
  "poster",
  "profile",
  "src",
  "srcset",
  "usemap",
  "xlink:href",
]);

/** Attributes that hold several URLs. */
const URL_LIST_ATTRIBUTES: ReadonlySet<string> = new Set(["srcset", "ping", "archive"]);

// WHATWG URL parsing strips leading/trailing C0 controls and spaces and removes tabs and newlines
// anywhere, so "java\nscript:" is "javascript:" to a browser. Do the same before reading the scheme.
// eslint-disable-next-line no-control-regex
const LEADING_TRAILING_CONTROL = /^[\u0000-\u0020]+|[\u0000-\u0020]+$/g;
const TAB_OR_NEWLINE = /[\t\n\r]/g;
const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;

/** Whether a single URL (already entity-decoded) is allowed. */
export function isAllowedUrl(value: string): boolean {
  const normalized = value.replace(LEADING_TRAILING_CONTROL, "").replace(TAB_OR_NEWLINE, "");
  const scheme = SCHEME.exec(normalized);
  if (!scheme) {
    return true;
  }

  return ALLOWED_URL_SCHEMES.has((scheme[1] ?? "").toLowerCase());
}

/** Whether every URL in an attribute value is allowed, splitting list attributes. */
export function isAllowedUrlAttributeValue(attribute: string, value: string): boolean {
  if (!URL_LIST_ATTRIBUTES.has(attribute)) {
    return isAllowedUrl(value);
  }

  return splitUrlList(attribute, value).every(isAllowedUrl);
}

function splitUrlList(attribute: string, value: string): string[] {
  if (attribute === "srcset") {
    // Each candidate is "url [descriptor]"; candidates are separated by commas.
    return value
      .split(",")
      .map((candidate) => candidate.trim().split(/\s+/)[0] ?? "")
      .filter((url) => url.length > 0);
  }

  return value.split(/\s+/).filter((url) => url.length > 0);
}
