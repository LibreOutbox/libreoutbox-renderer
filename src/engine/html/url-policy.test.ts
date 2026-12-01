import { describe, expect, it } from "vitest";

import { isAllowedUrl, isAllowedUrlAttributeValue } from "./url-policy.ts";

describe("isAllowedUrl", () => {
  it.each([
    "https://example.com/a?b=c",
    "http://example.com",
    "HTTPS://EXAMPLE.COM",
    "mailto:someone@example.com",
    "tel:+491234",
    "/relative/path",
    "#anchor",
    "?query=1",
    "//example.com/scheme-relative",
    "",
  ])("given the allowed URL %j when checked then it is allowed", (url) => {
    // WHEN
    const allowed = isAllowedUrl(url);

    // THEN
    expect(allowed).toBe(true);
  });

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    " javascript:alert(1)",
    "\u0001javascript:alert(1)",
    "java\nscript:alert(1)",
    "java\tscript:alert(1)",
    "jav\r\nascript:alert(1)",
    "data:text/html;base64,PHNjcmlwdD4=",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "cid:logo",
    "ftp://example.com",
  ])("given the disallowed URL %j when checked then it is rejected", (url) => {
    // WHEN
    const allowed = isAllowedUrl(url);

    // THEN
    expect(allowed).toBe(false);
  });
});

describe("isAllowedUrlAttributeValue", () => {
  it.each([
    ["srcset", "https://a.example/1.png 1x, https://a.example/2.png 2x", true],
    ["srcset", "https://a.example/1.png 1x, javascript:alert(1) 2x", false],
    ["ping", "https://a.example https://b.example", true],
    ["ping", "https://a.example javascript:x", false],
    ["href", "https://a.example", true],
  ] as const)("given %s=%j when checked then allowed is %s", (attribute, value, expected) => {
    // WHEN
    const allowed = isAllowedUrlAttributeValue(attribute, value);

    // THEN
    expect(allowed).toBe(expected);
  });
});
