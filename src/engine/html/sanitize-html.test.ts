import { describe, expect, it } from "vitest";

import { sanitizeHtml } from "./sanitize-html.ts";

describe("sanitizeHtml", () => {
  it("given only allowed URLs when sanitized then the HTML is returned unchanged", () => {
    // GIVEN
    const html =
      '<!DOCTYPE html><html><body><a href="https://example.com" class=x>Hi</a>' +
      '<img src="/logo.png"><!--[if mso]><table><![endif]--></body></html>';

    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result).toEqual({ html, removedUrls: 0, removedActiveContent: 0 });
  });

  it.each([
    ['<a href="javascript:alert(1)">x</a>', "<a >x</a>"],
    ["<a href='java&#115;cript:alert(1)'>x</a>", "<a >x</a>"],
    ["<a href=javascript:alert(1) title=t>x</a>", "<a  title=t>x</a>"],
    ['<A HREF="JAVASCRIPT:alert(1)">x</A>', "<A >x</A>"],
    ['<a href="java\r\nscript:alert(1)">x</a>', "<a >x</a>"],
    ['<img src="data:image/svg+xml;base64,AAAA" alt="a">', '<img  alt="a">'],
    ['<form action="javascript:x"><button formaction="vbscript:y">', "<form ><button >"],
    ['<table background="javascript:x"><tr><td>', "<table ><tr><td>"],
    ['<img srcset="https://a/1.png 1x, javascript:x 2x">', "<img >"],
    ['<svg><a xlink:href="javascript:x">y</a></svg>', "<svg><a >y</a></svg>"],
    [
      '<svg><style><a href="javascript:x">y</a></style></svg>',
      "<svg><style><a >y</a></style></svg>",
    ],
  ])("given %j when sanitized then the unsafe attribute is removed", (html, expected) => {
    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result.html).toBe(expected);
    expect(result.removedUrls).toBeGreaterThan(0);
  });

  it("given a td outside a table (as in a partial) when sanitized then its URL is still checked", () => {
    // GIVEN
    const html = '<td background="javascript:x">cell</td>';

    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result.html).toBe("<td >cell</td>");
  });

  it("given an unsafe URL inside a conditional comment when sanitized then it is removed", () => {
    // GIVEN
    const html = '<p>a</p><!--[if mso]><a href="javascript:x">y</a><![endif]--><p>b</p>';

    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result.html).toBe("<p>a</p><!--[if mso]><a >y</a><![endif]--><p>b</p>");
  });

  it("given a URL-like string in script or style text when sanitized then text is not treated as a tag", () => {
    // GIVEN
    const html =
      '<style>a[href="javascript:x"]{}</style><textarea><a href="javascript:x"></textarea>';

    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result).toEqual({ html, removedUrls: 0, removedActiveContent: 0 });
  });

  it("given CRLF line endings when sanitized then offsets still match the original string", () => {
    // GIVEN
    const html = '<p>\r\nline</p>\r\n<a\r\nhref="javascript:x"\r\nclass="c">x</a>';

    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result.html).toBe('<p>\r\nline</p>\r\n<a\r\n\r\nclass="c">x</a>');
  });

  it.each([
    ["<p>a</p><script>alert(1)</script><p>b</p>", "<p>a</p><p>b</p>"],
    ['<p>a</p><SCRIPT src="https://x.example/a.js"></SCRIPT>', "<p>a</p>"],
    ["<script><!--<script></script><img src=x onerror=alert(1)>--></script>ok", "ok"],
    ["<p>a</p><script>alert(1)", "<p>a</p>"],
    ['<iframe src="https://x.example"><img src=x onerror=alert(1)></iframe>ok', "ok"],
    ["<svg><script>alert(1)</script><circle r=1 /></svg>", "<svg><circle r=1 /></svg>"],
    ["<svg><script><script></script>alert(1)</script>ok</svg>", "<svg>ok</svg>"],
    ['<svg><script href="https://x.example/a.js"/><g /></svg>', "<svg><g /></svg>"],
    ['<object data="https://x.example/a.swf"><p>fallback</p></object>', "<p>fallback</p>"],
    ['<embed src="https://x.example/a.swf"><p>b</p>', "<p>b</p>"],
    ["<frameset><frame src=https://x.example></frameset>", ""],
    ['<base href="https://evil.example/"><a href="/x">x</a>', '<a href="/x">x</a>'],
    ['<meta http-equiv="Refresh" content="0;url=https://evil.example">ok', "ok"],
    [
      '<svg><a href="#"><set attributeName="href" to="javascript:alert(1)"/>x</a></svg>',
      '<svg><a href="#">x</a></svg>',
    ],
    [
      '<svg><animate attributeName="href" values="javascript:alert(1)"></animate></svg>',
      "<svg></svg>",
    ],
    ["</script></iframe></object>ok", "ok"],
  ])("given active element %j when sanitized then it is removed", (html, expected) => {
    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result.html).toBe(expected);
    expect(result.removedActiveContent).toBeGreaterThan(0);
  });

  it.each([
    ['<img src="x.png" onerror="alert(1)" alt="a">', '<img src="x.png"  alt="a">'],
    ["<body ONLOAD=alert(1)>", "<body >"],
    ["<svg onload=alert(1)><circle /></svg>", "<svg ><circle /></svg>"],
    ['<iframe srcdoc="<script>alert(1)</script>"></iframe>', ""],
    ['<div srcdoc="x" class="c">y</div>', '<div  class="c">y</div>'],
  ])("given active attribute %j when sanitized then it is removed", (html, expected) => {
    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result.html).toBe(expected);
    expect(result.removedActiveContent).toBeGreaterThan(0);
  });

  it("given a script inside a conditional comment when sanitized then it is removed", () => {
    // GIVEN
    const html = "<p>a</p><!--[if mso]><script>alert(1)</script><b>o</b><![endif]--><p>b</p>";

    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result.html).toBe("<p>a</p><!--[if mso]><b>o</b><![endif]--><p>b</p>");
  });

  it("given the meta tags of a typical email when sanitized then they are kept", () => {
    // GIVEN
    const html =
      '<head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8">' +
      '<meta http-equiv="X-UA-Compatible" content="IE=edge">' +
      '<meta name="viewport" content="width=device-width"><style>p{color:red}</style></head>';

    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result).toEqual({ html, removedUrls: 0, removedActiveContent: 0 });
  });

  it("given script-like text in a comment or attribute value when sanitized then it is kept", () => {
    // GIVEN
    const html = '<!-- <script>x</script> --><p title="<script>">a</p>';

    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result).toEqual({ html, removedUrls: 0, removedActiveContent: 0 });
  });

  it("given an unsafe URL and an event handler when sanitized then both are counted", () => {
    // GIVEN
    const html = '<a href="javascript:x" onclick="y">z</a>';

    // WHEN
    const result = sanitizeHtml(html);

    // THEN
    expect(result).toEqual({ html: "<a  >z</a>", removedUrls: 1, removedActiveContent: 1 });
  });
});
