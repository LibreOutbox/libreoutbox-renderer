/**
 * Active content: markup that can run code, load another document or redirect the reader when the
 * rendered HTML is shown in a browser (a web view or a preview in an app). Email clients do not run
 * scripts and most block frames and embedded objects, so removing it rarely changes what recipients
 * see. Template authors are untrusted, so this
 * applies to the template's own markup as well as to anything rendered from data.
 *
 * CSS is kept: current browsers do not run script from style sheets or `style` attributes.
 */

/**
 * Elements removed together with everything up to their end tag. Their content is script source or a
 * nested document, never something a reader should see.
 */
export const ELEMENTS_REMOVED_WITH_CONTENT: ReadonlySet<string> = new Set(["script", "iframe"]);

/**
 * Elements whose start and end tags are removed while their content stays: embedded objects (whose
 * content is the fallback a client shows instead), frames, `<base>` (which retargets every relative
 * link) and SVG animation elements (which can set `href` to a `javascript:` URL).
 */
export const ELEMENTS_REMOVED_WITHOUT_CONTENT: ReadonlySet<string> = new Set([
  "animate",
  "animatemotion",
  "animatetransform",
  "applet",
  "base",
  "embed",
  "frame",
  "frameset",
  "handler",
  "listener",
  "object",
  "portal",
  "set",
]);

/** `http-equiv` values of `<meta>` that navigate or set cookies. Other `<meta>` tags stay. */
const ACTIVE_HTTP_EQUIV: ReadonlySet<string> = new Set(["refresh", "set-cookie"]);

/** Whether an attribute runs code or holds a nested document: event handlers and `srcdoc`. */
export function isActiveAttribute(name: string): boolean {
  return name.startsWith("on") || name === "srcdoc";
}

/** Whether a `<meta>` tag with these attributes is active (`http-equiv="refresh"` and the like). */
export function isActiveMeta(attributes: readonly { name: string; value: string }[]): boolean {
  return attributes.some(
    (attribute) =>
      attribute.name === "http-equiv" &&
      ACTIVE_HTTP_EQUIV.has(attribute.value.trim().toLowerCase()),
  );
}
