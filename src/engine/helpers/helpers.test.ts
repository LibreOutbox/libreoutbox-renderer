import { describe, expect, it } from "vitest";

import { compileOptions, createEnvironment } from "../environment.ts";
import { HelperArgumentError, IterationLimitError } from "../errors.ts";
import { IterationBudget } from "./iteration-budget.ts";

function render(source: string, data: Record<string, unknown> = {}, iterations = 1000): string {
  const environment = createEnvironment(new IterationBudget(iterations));
  return environment.compile(source, compileOptions("text"))(data);
}

describe("logic helpers", () => {
  it.each([
    ['{{eq a "x"}}', { a: "x" }, "true"],
    ["{{eq a b}}", { a: 1, b: "1" }, "false"],
    ["{{ne a b}}", { a: 1, b: 2 }, "true"],
    ["{{lt a b}}", { a: 1, b: 2 }, "true"],
    ["{{gt a b}}", { a: "b", b: "a" }, "true"],
    ["{{and a b c}}", { a: 1, b: "x", c: true }, "true"],
    ["{{and a b}}", { a: 1, b: [] }, "false"],
    ["{{or a b}}", { a: 0, b: [1] }, "true"],
    ["{{not a}}", { a: "" }, "true"],
    ['{{#if (eq plan "pro")}}P{{else}}F{{/if}}', { plan: "pro" }, "P"],
  ])("given %j with %j when rendered then it outputs %j", (source, data, expected) => {
    // WHEN
    const output = render(source, data);

    // THEN
    expect(output).toBe(expected);
  });

  it.each([
    ["{{lt a b}}", { a: 1, b: "2" }],
    ["{{eq a}}", { a: 1 }],
    ["{{and a}}", { a: 1 }],
    ["{{not a b}}", { a: 1, b: 2 }],
  ])(
    "given the invalid call %j when rendered then it throws a helper argument error",
    (source, data) => {
      // WHEN
      const call = () => render(source, data);

      // THEN
      expect(call).toThrow(HelperArgumentError);
    },
  );
});

describe("text helpers", () => {
  it.each([
    ["{{uppercase name}}", { name: "ada" }, "ADA"],
    ["{{lowercase name}}", { name: "ADA" }, "ada"],
    ["{{uppercase n}}", { n: 5 }, "5"],
    ["{{uppercase missing}}", {}, ""],
    ['{{default name "friend"}}', { name: "" }, "friend"],
    ['{{default name "friend"}}', { name: "Ada" }, "Ada"],
    ['{{default missing "friend"}}', {}, "friend"],
  ])("given %j with %j when rendered then it outputs %j", (source, data, expected) => {
    // WHEN
    const output = render(source, data);

    // THEN
    expect(output).toBe(expected);
  });

  it("given an object when uppercased then it throws a helper argument error", () => {
    // WHEN
    const call = () => render("{{uppercase o}}", { o: { a: 1 } });

    // THEN
    expect(call).toThrow(HelperArgumentError);
  });

  it("given markup returned by a helper in html mode when rendered then it is escaped", () => {
    // GIVEN
    const environment = createEnvironment(new IterationBudget(10));

    // WHEN
    const output = environment.compile('{{default x "<b>"}}', compileOptions("html"))({});

    // THEN
    expect(output).toBe("&lt;b&gt;");
  });
});

describe("formatDate", () => {
  it.each([
    ["{{formatDate d}}", { d: "2026-11-28T10:15:30Z" }, "Nov 28, 2026"],
    ['{{formatDate d dateStyle="long" locale="de-DE"}}', { d: "2026-11-28" }, "28. November 2026"],
    [
      '{{formatDate d dateStyle="short" timeStyle="short" timeZone="Europe/Berlin" locale="en-GB"}}',
      { d: "2026-11-28T10:15:30Z" },
      "28/11/2026, 11:15",
    ],
    ['{{formatDate d timeStyle="short"}}', { d: 0 }, "12:00 AM"],
    ["{{formatDate d}}", { d: null }, ""],
  ])("given %j with %j when rendered then it outputs %j", (source, data, expected) => {
    // WHEN
    const output = render(source, data);

    // THEN
    expect(output.replace(/\u202f/g, " ")).toBe(expected);
  });

  it.each([
    ["{{formatDate d}}", { d: "next tuesday" }],
    ["{{formatDate d}}", { d: "2026-13-45" }],
    ['{{formatDate d dateStyle="huge"}}', { d: 0 }],
    ['{{formatDate d locale="not a locale"}}', { d: 0 }],
    ['{{formatDate d locale="xx-invalid-locale-tag-that-is-way-too-long"}}', { d: 0 }],
    ['{{formatDate d timeZone="Mars/Olympus"}}', { d: 0 }],
    ['{{formatDate d timeZone="../../etc"}}', { d: 0 }],
    ['{{formatDate d pattern="yyyy"}}', { d: 0 }],
  ])(
    "given the invalid call %j when rendered then it throws a helper argument error",
    (source, data) => {
      // WHEN
      const call = () => render(source, data);

      // THEN
      expect(call).toThrow(HelperArgumentError);
    },
  );
});

describe("formatNumber", () => {
  it.each([
    ["{{formatNumber n}}", { n: 1234.5 }, "1,234.5"],
    ['{{formatNumber n style="currency" currency="EUR" locale="de-DE"}}', { n: 9.5 }, "9,50 €"],
    ['{{formatNumber n style="percent"}}', { n: 0.25 }, "25%"],
    ["{{formatNumber n maximumFractionDigits=0 useGrouping=false}}", { n: "12345.6" }, "12346"],
    ["{{formatNumber n minimumFractionDigits=2}}", { n: 1 }, "1.00"],
    ["{{formatNumber n}}", { n: "" }, ""],
  ])("given %j with %j when rendered then it outputs %j", (source, data, expected) => {
    // WHEN
    const output = render(source, data);

    // THEN
    expect(output.replace(/\u00a0/g, " ")).toBe(expected);
  });

  it.each([
    ["{{formatNumber n}}", { n: "1e999" }],
    ["{{formatNumber n}}", { n: { a: 1 } }],
    ['{{formatNumber n style="currency"}}', { n: 1 }],
    ['{{formatNumber n currency="EUR"}}', { n: 1 }],
    ['{{formatNumber n style="currency" currency="euro"}}', { n: 1 }],
    ["{{formatNumber n maximumFractionDigits=50}}", { n: 1 }],
    ["{{formatNumber n minimumFractionDigits=3 maximumFractionDigits=1}}", { n: 1 }],
    ['{{formatNumber n useGrouping="yes"}}', { n: 1 }],
    ['{{formatNumber n style="unit"}}', { n: 1 }],
  ])(
    "given the invalid call %j when rendered then it throws a helper argument error",
    (source, data) => {
      // WHEN
      const call = () => render(source, data);

      // THEN
      expect(call).toThrow(HelperArgumentError);
    },
  );
});

describe("iteration budget", () => {
  it("given loops within the budget when rendered then all iterations run", () => {
    // WHEN
    const output = render("{{#each a}}{{this}}{{/each}}", { a: [1, 2, 3] }, 3);

    // THEN
    expect(output).toBe("123");
  });

  it("given nested loops over the budget when rendered then it throws an iteration limit error", () => {
    // GIVEN
    const items = Array.from({ length: 40 }, (_, index) => index);

    // WHEN
    const call = () =>
      render(
        "{{#each a}}{{#each @root.a}}{{#each @root.a}}.{{/each}}{{/each}}{{/each}}",
        { a: items },
        10_000,
      );

    // THEN
    expect(call).toThrow(IterationLimitError);
  });

  it("given an object iterated with each when rendered then its keys count against the budget", () => {
    // WHEN
    const call = () => render("{{#each o}}{{@key}}{{/each}}", { o: { a: 1, b: 2, c: 3 } }, 2);

    // THEN
    expect(call).toThrow(IterationLimitError);
  });
});

describe("environment", () => {
  it.each(["helperMissing", "blockHelperMissing", "log"])(
    "given a fresh environment when inspected then %s is not registered",
    (name) => {
      // GIVEN
      const environment = createEnvironment(new IterationBudget(1));

      // WHEN
      const registered = Object.hasOwn(environment.helpers, name);

      // THEN
      expect(registered).toBe(false);
    },
  );
});
