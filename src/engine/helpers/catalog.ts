/**
 * The fixed helper set. Templates may call nothing else (`knownHelpersOnly`), and analysis rejects
 * any other helper name before compilation. Adding a helper is a security decision: it must validate
 * its arguments, return plain strings or primitives (never `SafeString`), have bounded options and
 * touch no file system, network, environment, timers or processes.
 */
export const BLOCK_HELPERS: ReadonlySet<string> = new Set(["if", "unless", "each", "with"]);

export const INLINE_HELPERS: ReadonlySet<string> = new Set([
  "lookup",
  "eq",
  "ne",
  "lt",
  "gt",
  "and",
  "or",
  "not",
  "default",
  "uppercase",
  "lowercase",
  "formatDate",
  "formatNumber",
]);

export const ALL_HELPERS: ReadonlySet<string> = new Set([...BLOCK_HELPERS, ...INLINE_HELPERS]);

/** `@` data variables templates may read. `@partial-block` is only valid as a partial name. */
export const ALLOWED_DATA_VARIABLES: ReadonlySet<string> = new Set([
  "root",
  "index",
  "key",
  "first",
  "last",
]);

/** Path segments that reach prototypes or their accessors. Rejected even though Handlebars blocks them. */
export const FORBIDDEN_PROPERTIES: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);
