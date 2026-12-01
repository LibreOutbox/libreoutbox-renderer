import { describe, expect, it } from "vitest";

import { limits } from "../../test/support/limits.ts";
import type { EngineLimits, RenderItem, RenderJob, TemplateParts } from "../shared/protocol.ts";
import { renderBatch } from "./render-batch.ts";

function job(
  template: TemplateParts,
  items: RenderItem[],
  overrides: Partial<EngineLimits> = {},
  partials: Record<string, string> = {},
): RenderJob {
  return { kind: "render", template, partials, items, limits: limits(overrides) };
}

describe("renderBatch", () => {
  it("given a template and recipients when rendered then each part is rendered per item", () => {
    // GIVEN
    const template: TemplateParts = {
      subject: "Hi {{name}} & co",
      preheader: "Order {{order}}",
      html: '<p>Hi {{name}}</p><a href="{{url}}">x</a>{{> footer}}',
      text: "Hi {{name}}\n{{> footer}}",
    };
    const partials = { footer: "<i>{{company}}</i>" };
    const items = [
      { id: "a", data: { name: "<Ada>", order: 1, url: "https://a.example", company: "A&B" } },
      { id: "b", data: { name: "Bob", order: 2, url: "javascript:alert(1)", company: "C" } },
    ];

    // WHEN
    const result = renderBatch(job(template, items, {}, partials));

    // THEN
    expect(result).toEqual({
      kind: "render",
      ok: true,
      items: [
        {
          id: "a",
          status: "OK",
          output: {
            subject: "Hi <Ada> & co",
            preheader: "Order 1",
            html: '<p>Hi &lt;Ada&gt;</p><a href="https://a.example">x</a><i>A&amp;B</i>',
            text: "Hi <Ada>\n<i>A&B</i>",
          },
          warnings: [],
        },
        {
          id: "b",
          status: "OK",
          output: {
            subject: "Hi Bob & co",
            preheader: "Order 2",
            html: "<p>Hi Bob</p><a >x</a><i>C</i>",
            text: "Hi Bob\n<i>C</i>",
          },
          warnings: ["UNSAFE_URL_REMOVED"],
        },
      ],
    });
  });

  it("given a template with a script and an event handler when rendered then both are removed", () => {
    // GIVEN
    const template = {
      html: '<p onclick="steal()">Hi {{name}}</p><script>steal()</script><a href="{{url}}">x</a>',
    };
    const items = [{ id: "1", data: { name: "Ada", url: "javascript:steal()" } }];

    // WHEN
    const result = renderBatch(job(template, items));

    // THEN
    expect(result).toMatchObject({
      items: [
        {
          status: "OK",
          output: { html: "<p >Hi Ada</p><a >x</a>" },
          warnings: ["UNSAFE_URL_REMOVED", "ACTIVE_CONTENT_REMOVED"],
        },
      ],
    });
  });

  it("given line breaks in subject data when rendered then the subject stays one line", () => {
    // GIVEN
    const items = [{ id: "1", data: { name: "x\r\nBcc: victim@example.com y" } }];

    // WHEN
    const result = renderBatch(job({ subject: "Hello {{name}}" }, items));

    // THEN
    expect(result).toMatchObject({
      items: [{ output: { subject: "Hello x Bcc: victim@example.com y" } }],
    });
  });

  it("given control characters in text data when rendered then they are removed", () => {
    // WHEN
    const result = renderBatch(
      job({ text: "a{{x}}b" }, [{ id: "1", data: { x: "\u0000\u0007\n\t" } }]),
    );

    // THEN
    expect(result).toMatchObject({ items: [{ output: { text: "a\n\tb" } }] });
  });

  it("given one item with missing data when rendered then only that item fails", () => {
    // GIVEN
    const items = [
      { id: "ok", data: { contact: { firstName: "Ada" } } },
      { id: "missing", data: { contact: {} } },
    ];

    // WHEN
    const result = renderBatch(job({ html: "<p>{{contact.firstName}}</p>" }, items));

    // THEN
    expect(result).toMatchObject({
      ok: true,
      items: [
        { id: "ok", status: "OK" },
        {
          id: "missing",
          status: "ERROR",
          error: {
            code: "RENDER_MISSING_VARIABLE",
            message: expect.stringContaining("firstName") as unknown,
          },
        },
      ],
    });
  });

  it("given an invalid template when rendered then the batch fails with template errors", () => {
    // WHEN
    const result = renderBatch(job({ html: "{{{x}}}" }, [{ id: "1", data: {} }]));

    // THEN
    expect(result).toMatchObject({
      ok: false,
      errors: [{ part: "html", code: "TEMPLATE_UNESCAPED_OUTPUT" }],
    });
  });

  it.each([
    [{ maxDataDepth: 2 }, { a: { b: { c: 1 } } }, "RENDER_DATA_TOO_DEEP"],
    [{ maxArrayLength: 2 }, { a: [1, 2, 3] }, "RENDER_ARRAY_TOO_LONG"],
    [{ maxArrayLength: 2 }, { a: 1, b: 2, c: 3 }, "RENDER_ARRAY_TOO_LONG"],
    [{ maxDataBytes: 1024 }, { a: "x".repeat(2000) }, "RENDER_DATA_TOO_LARGE"],
  ])("given data beyond %j when rendered then the item fails with %s", (overrides, data, code) => {
    // WHEN
    const result = renderBatch(job({ text: "x" }, [{ id: "1", data }], overrides));

    // THEN
    expect(result).toMatchObject({ items: [{ status: "ERROR", error: { code } }] });
  });

  it.each([
    [{ html: "{{x}}" }, { maxOutputBytes: 1024 }],
    [{ text: "{{x}}" }, { maxOutputBytes: 1024 }],
    [{ subject: "{{x}}" }, { maxSubjectOutputChars: 100 }],
  ])(
    "given output beyond the limit for %j when rendered then the item fails",
    (template, overrides) => {
      // WHEN
      const result = renderBatch(
        job(template, [{ id: "1", data: { x: "é".repeat(600) } }], overrides),
      );

      // THEN
      expect(result).toMatchObject({
        items: [{ status: "ERROR", error: { code: "RENDER_OUTPUT_TOO_LARGE" } }],
      });
    },
  );

  it("given a batch whose output exceeds the batch limit when rendered then later items are deferred", () => {
    // GIVEN
    const big = "x".repeat(700 * 1024);
    const items = [1, 2, 3].map((index) => ({ id: String(index), data: { x: big } }));

    // WHEN
    const result = renderBatch(
      job({ text: "{{x}}" }, items, {
        maxBatchOutputBytes: 1024 * 1024,
        maxDataBytes: 1024 * 1024,
      }),
    );

    // THEN
    expect(result).toMatchObject({
      items: [
        { id: "1", status: "OK" },
        { id: "2", status: "OK" },
        { id: "3", status: "ERROR", error: { code: "RENDER_BATCH_OUTPUT_LIMIT_EXCEEDED" } },
      ],
    });
  });

  it("given loops beyond the iteration budget when rendered then the item fails", () => {
    // GIVEN
    const items = [{ id: "1", data: { a: Array.from({ length: 100 }, () => 1) } }];

    // WHEN
    const result = renderBatch(
      job({ text: "{{#each a}}{{#each ../a}}.{{/each}}{{/each}}" }, items, { maxIterations: 500 }),
    );

    // THEN
    expect(result).toMatchObject({
      items: [{ status: "ERROR", error: { code: "RENDER_ITERATION_LIMIT_EXCEEDED" } }],
    });
  });

  it("given a helper misuse when rendered then the item fails with an argument error", () => {
    // WHEN
    const result = renderBatch(
      job({ text: "{{formatDate d}}" }, [{ id: "1", data: { d: "soon" } }]),
    );

    // THEN
    expect(result).toMatchObject({
      items: [{ status: "ERROR", error: { code: "RENDER_INVALID_HELPER_ARGUMENT" } }],
    });
  });

  it("given a partial used in html and text when rendered then escaping follows the part", () => {
    // WHEN
    const result = renderBatch(
      job(
        { html: "{{> p}}", text: "{{> p}}" },
        [{ id: "1", data: { v: "<&>" } }],
        {},
        { p: "{{v}}" },
      ),
    );

    // THEN
    expect(result).toMatchObject({ items: [{ output: { html: "&lt;&amp;&gt;", text: "<&>" } }] });
  });
});
