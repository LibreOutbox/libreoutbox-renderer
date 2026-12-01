// eslint-disable-next-line no-control-regex
const HEADER_UNSAFE = /[\u0000-\u001f\u007f\u2028\u2029]+/g;
const MULTIPLE_SPACES = / {2,}/g;

/**
 * Subject and preheader end up in a single header line or a hidden preview line. Line breaks and
 * other control characters are collapsed to one space so rendered data can never start a new header.
 */
export function normalizeSingleLine(value: string): string {
  return value.replace(HEADER_UNSAFE, " ").replace(MULTIPLE_SPACES, " ").trim();
}

/** Plain text keeps tabs and line breaks; NUL and other C0 controls are removed. */
export function normalizePlainText(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

/** UTF-8 byte length, computed only when the cheap upper bound does not already decide. */
export function exceedsBytes(value: string, maxBytes: number): boolean {
  if (value.length * 3 <= maxBytes) {
    return false;
  }
  return Buffer.byteLength(value, "utf8") > maxBytes;
}
