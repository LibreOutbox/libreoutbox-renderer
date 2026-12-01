import { describe, expect, it } from "vitest";

import { limits } from "../../test/support/limits.ts";
import type { Partials, TemplateParts } from "../shared/protocol.ts";
import { validateTemplate } from "./validate-template.ts";

function errorsOf(template: TemplateParts, partials: Partials = {}, overrides = {}) {
  return validateTemplate(template, partials, limits(overrides)).errors;
}

function codesOf(template: TemplateParts, partials: Partials = {}, overrides = {}): string[] {
  return errorsOf(template, partials, overrides).map((error) => error.code);
}

describe("validateTemplate language rules", () => {
  it("given a typical email template when validated then there are no errors", () => {
    // GIVEN
    const template: TemplateParts = {
      subject: 'Welcome, {{default contact.firstName "friend"}}!',
      preheader: "{{uppercase product}} is ready",
      html:
        "<!DOCTYPE html><html><head><style>p{color:red}</style></head><body>" +
        '<p class="{{#if vip}}vip{{else}}std{{/if}}">Hi {{contact.firstName}}</p>' +
        '<td {{#if wide}}width="600"{{/if}}>' +
        '{{#each items as |item|}}<a href="{{item.url}}">{{item.name}}</a>{{/each}}' +
        '{{#if (and vip (not (eq plan "free")))}}<b>VIP</b>{{/if}}' +
        "{{> footer}}</body></html>",
      text: '{{#with contact}}{{firstName}}{{/with}} {{formatDate date dateStyle="long"}}',
    };

    // WHEN
    const analysis = validateTemplate(template, { footer: "<p>{{company}}</p>" }, limits());

    // THEN
    expect(analysis.errors).toEqual([]);
    expect(analysis.partials).toEqual(["footer"]);
  });

  it.each([
    ["{{{html}}}", "TEMPLATE_UNESCAPED_OUTPUT"],
    ["{{& html}}", "TEMPLATE_UNESCAPED_OUTPUT"],
    ["{{*decorator}}", "TEMPLATE_DECORATOR_NOT_ALLOWED"],
    ['{{#*inline "x"}}y{{/inline}}', "TEMPLATE_DECORATOR_NOT_ALLOWED"],
    ["{{#person}}x{{/person}}", "TEMPLATE_UNKNOWN_HELPER"],
    ["{{^person}}x{{/person}}", "TEMPLATE_UNKNOWN_HELPER"],
    ["{{{{raw}}}} {{x}} {{{{/raw}}}}", "TEMPLATE_UNKNOWN_HELPER"],
    ["{{log x}}", "TEMPLATE_UNKNOWN_HELPER"],
    ["{{helperMissing x}}", "TEMPLATE_UNKNOWN_HELPER"],
    ["{{if a b}}", "TEMPLATE_UNKNOWN_HELPER"],
    ["{{#eq a b}}x{{/eq}}", "TEMPLATE_UNKNOWN_HELPER"],
    ["{{x.y (z 1)}}", "TEMPLATE_UNKNOWN_HELPER"],
    ["{{constructor}}", "TEMPLATE_FORBIDDEN_PROPERTY"],
    ["{{a.__proto__.b}}", "TEMPLATE_FORBIDDEN_PROPERTY"],
    ["{{this.constructor.prototype}}", "TEMPLATE_FORBIDDEN_PROPERTY"],
    ['{{lookup this "__defineGetter__"}}', "TEMPLATE_FORBIDDEN_PROPERTY"],
    ['{{formatDate d __proto__="x"}}', "TEMPLATE_FORBIDDEN_PROPERTY"],
    ["{{#each items as |__proto__|}}x{{/each}}", "TEMPLATE_FORBIDDEN_PROPERTY"],
    ["{{@level}}", "TEMPLATE_UNKNOWN_DATA_VARIABLE"],
    ["{{> (lookup . 'name')}}", "TEMPLATE_DYNAMIC_PARTIAL"],
    ["{{#> @partial-block}}x{{/@partial-block}}", "TEMPLATE_DYNAMIC_PARTIAL"],
    ["{{> @partial-block}}", "TEMPLATE_PARTIAL_NOT_FOUND"],
    ["{{> missing}}", "TEMPLATE_PARTIAL_NOT_FOUND"],
    ["{{> constructor}}", "TEMPLATE_PARTIAL_NOT_FOUND"],
    ["{{#if a}}", "TEMPLATE_SYNTAX_ERROR"],
    ["{{#if a}}{{/each}}", "TEMPLATE_SYNTAX_ERROR"],
  ])("given %j in the text part when validated then it reports %s", (source, code) => {
    // WHEN
    const codes = codesOf({ text: source });

    // THEN
    expect(codes).toContain(code);
  });

  it("given a syntax error when validated then the line is reported without source text", () => {
    // GIVEN
    const template = { text: "line one\n{{foo bar=}}" };

    // WHEN
    const [error] = errorsOf(template);

    // THEN
    expect(error).toMatchObject({ part: "text", code: "TEMPLATE_SYNTAX_ERROR", line: 2 });
    expect(error?.message).not.toContain("foo");
  });

  it("given an error after a newline when validated then line and column are one-based", () => {
    // GIVEN
    const template = { text: "a\n  {{{b}}}" };

    // WHEN
    const [error] = errorsOf(template);

    // THEN
    expect(error).toMatchObject({ line: 2, column: 3 });
  });

  it("given blocks nested deeper than the limit when validated then it reports nesting once", () => {
    // GIVEN
    const source = "{{#if a}}".repeat(4) + "x" + "{{/if}}".repeat(4);

    // WHEN
    const codes = codesOf({ text: source }, {}, { maxNestingDepth: 3 });

    // THEN
    expect(codes).toEqual(["TEMPLATE_NESTING_TOO_DEEP"]);
  });

  it.each([[{ subject: "x".repeat(4097) }], [{ html: "x".repeat(2049) }]])(
    "given an oversized part %# when validated then it reports TEMPLATE_TOO_LARGE",
    (template) => {
      // WHEN
      const codes = codesOf(template, {}, { maxTemplateChars: 2048 });

      // THEN
      expect(codes).toEqual(["TEMPLATE_TOO_LARGE"]);
    },
  );
});

describe("validateTemplate HTML contexts", () => {
  it.each([
    ["<script>var a = '{{x}}';</script>", "TEMPLATE_VARIABLE_IN_SCRIPT"],
    [
      '<script src="/a.js"></script><script>{{#if a}}{{x}}{{/if}}</script>',
      "TEMPLATE_VARIABLE_IN_SCRIPT",
    ],
    ["<style>p { color: {{color}}; }</style>", "TEMPLATE_VARIABLE_IN_STYLE"],
    ['<p style="color: {{color}}">x</p>', "TEMPLATE_VARIABLE_IN_STYLE"],
    ['<a onclick="go({{id}})">x</a>', "TEMPLATE_VARIABLE_IN_EVENT_HANDLER"],
    ['<a {{#if a}}onclick{{/if}}="{{id}}">x</a>', "TEMPLATE_VARIABLE_IN_EVENT_HANDLER"],
    ['<iframe srcdoc="{{html}}"></iframe>', "TEMPLATE_VARIABLE_IN_UNSAFE_ATTRIBUTE"],
    ["<a href={{url}}>x</a>", "TEMPLATE_VARIABLE_IN_UNQUOTED_ATTRIBUTE"],
    ["<a href= {{~url}}>x</a>", "TEMPLATE_VARIABLE_IN_UNQUOTED_ATTRIBUTE"],
    ["<a {{attrs}}>x</a>", "TEMPLATE_VARIABLE_IN_TAG"],
    ['<a {{name}}="1">x</a>', "TEMPLATE_VARIABLE_IN_TAG"],
    ["<{{tag}}>x</p>", "TEMPLATE_VARIABLE_IN_TAG"],
    ['<a href="a" href="{{url}}">x</a>', "TEMPLATE_VARIABLE_IN_TAG"],
    ["<svg><style>a { fill: {{c}} }</style></svg>", "TEMPLATE_VARIABLE_IN_STYLE"],
    ["<!--[if mso]><style>p{x:{{y}} }</style><![endif]-->", "TEMPLATE_VARIABLE_IN_STYLE"],
    ['<div class="{{> part}}"></div>', "TEMPLATE_PARTIAL_IN_UNSAFE_CONTEXT"],
    ["<script>{{> part}}</script>", "TEMPLATE_PARTIAL_IN_UNSAFE_CONTEXT"],
    ["<!-- {{> part}} -->", "TEMPLATE_PARTIAL_IN_UNSAFE_CONTEXT"],
  ])("given %j when validated then it reports %s", (html, code) => {
    // WHEN
    const codes = codesOf({ html }, { part: "<b>x</b>" });

    // THEN
    expect(codes).toContain(code);
  });

  it.each([
    "<a href=\"{{url}}\" title='{{t}}'>{{name}}</a>",
    "<title>{{subject}}</title><textarea>{{x}}</textarea>",
    "<!-- {{comment}} -->",
    "<style>{{#if dark}}body{background:#000}{{/if}}</style>",
    "<td width={{#if a}}1{{else}}2{{/if}}>x</td>",
    "<noscript><b>{{x}}</b></noscript>",
  ])("given the safe placement %j when validated then there are no errors", (html) => {
    // WHEN
    const codes = codesOf({ html });

    // THEN
    expect(codes).toEqual([]);
  });

  it("given output in script inside a partial used by html when validated then the partial is named", () => {
    // GIVEN
    const partials = { tracking: "<script>{{id}}</script>" };

    // WHEN
    const errors = errorsOf({ html: "<p>{{> tracking}}</p>" }, partials);

    // THEN
    expect(errors).toEqual([
      expect.objectContaining({
        part: "html",
        partial: "tracking",
        code: "TEMPLATE_VARIABLE_IN_SCRIPT",
      }),
    ]);
  });

  it("given a script-like text in the text part when validated then no HTML rules apply", () => {
    // WHEN
    const codes = codesOf({ text: "<script>{{x}}</script>", subject: "<style>{{y}}" });

    // THEN
    expect(codes).toEqual([]);
  });
});

describe("validateTemplate partials", () => {
  it("given a layout with a partial block when validated then it is accepted", () => {
    // GIVEN
    const partials = { layout: "<html><body>{{> @partial-block}}</body></html>" };

    // WHEN
    const analysis = validateTemplate(
      { html: "{{#> layout}}<p>{{name}}</p>{{/layout}}" },
      partials,
      limits(),
    );

    // THEN
    expect(analysis.errors).toEqual([]);
    expect(analysis.partials).toEqual(["layout"]);
  });

  it("given a partial cycle when validated then it reports TEMPLATE_PARTIAL_CYCLE", () => {
    // GIVEN
    const partials = { a: "{{> b}}", b: "{{> a}}" };

    // WHEN
    const errors = errorsOf({ text: "{{> a}}" }, partials);

    // THEN
    expect(errors).toEqual([
      expect.objectContaining({ code: "TEMPLATE_PARTIAL_CYCLE", partial: "b" }),
    ]);
  });

  it("given a self-including partial when validated then it reports a cycle", () => {
    // WHEN
    const codes = codesOf({ text: "{{> a}}" }, { a: "x{{> a}}" });

    // THEN
    expect(codes).toEqual(["TEMPLATE_PARTIAL_CYCLE"]);
  });

  it("given partials nested deeper than the limit when validated then it reports the depth", () => {
    // GIVEN
    const partials = { p1: "{{> p2}}", p2: "{{> p3}}", p3: "{{> p4}}", p4: "end" };

    // WHEN
    const ok = codesOf({ text: "{{> p1}}" }, partials, { maxPartialDepth: 4 });
    const tooDeep = codesOf({ text: "{{> p1}}" }, partials, { maxPartialDepth: 3 });

    // THEN
    expect(ok).toEqual([]);
    expect(tooDeep).toEqual(["TEMPLATE_PARTIAL_TOO_DEEP"]);
  });

  it("given an invalid partial when validated then the error names the partial and the part", () => {
    // WHEN
    const errors = errorsOf({ subject: "{{> greeting}}" }, { greeting: "{{{name}}}" });

    // THEN
    expect(errors).toEqual([
      expect.objectContaining({
        part: "subject",
        partial: "greeting",
        code: "TEMPLATE_UNESCAPED_OUTPUT",
      }),
    ]);
  });

  it("given unused invalid partials when validated then they are not parsed", () => {
    // WHEN
    const analysis = validateTemplate({ text: "hi" }, { broken: "{{#if" }, limits());

    // THEN
    expect(analysis.errors).toEqual([]);
    expect(analysis.partials).toEqual([]);
  });

  it("given more partials than allowed when validated then it reports TEMPLATE_TOO_MANY_PARTIALS", () => {
    // WHEN
    const codes = codesOf({ text: "x" }, { a: "1", b: "2" }, { maxPartials: 1 });

    // THEN
    expect(codes).toEqual(["TEMPLATE_TOO_MANY_PARTIALS"]);
  });

  it("given an oversized partial when validated then it reports TEMPLATE_TOO_LARGE for it", () => {
    // WHEN
    const errors = errorsOf(
      { text: "{{> big}}" },
      { big: "x".repeat(2000) },
      { maxPartialChars: 1024 },
    );

    // THEN
    expect(errors).toEqual([
      expect.objectContaining({ partial: "big", code: "TEMPLATE_TOO_LARGE" }),
    ]);
  });
});

describe("validateTemplate variables", () => {
  it("given scoped blocks and partials when validated then data paths are resolved to the root", () => {
    // GIVEN
    const template: TemplateParts = {
      subject: "{{contact.firstName}}",
      html:
        "{{#each orders as |order|}}{{order.id}}{{#each order.lines}}{{sku}}{{../total}}{{/each}}{{/each}}" +
        "{{#with company}}{{name}}{{@root.contact.email}}{{/with}}" +
        '{{#if (eq plan "pro")}}{{this.badge}}{{/if}}{{@index}}{{> card contact}}{{> card}}',
    };
    const partials = { card: "{{lastName}}" };

    // WHEN
    const { variables } = validateTemplate(template, partials, limits());

    // THEN
    expect(variables).toEqual([
      "badge",
      "company",
      "company.name",
      "contact",
      "contact.email",
      "contact.firstName",
      "contact.lastName",
      "lastName",
      "orders",
      "orders[].id",
      "orders[].lines",
      "orders[].lines[].sku",
      "orders[].total",
      "plan",
    ]);
  });
});
