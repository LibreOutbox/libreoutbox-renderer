import { describe, expect, it } from "vitest";

import { limits } from "../../test/support/limits.ts";
import { runJob } from "./run-job.ts";

describe("runJob validate", () => {
  it("given a valid template with partials in both modes when validated then it compiles cleanly", () => {
    // WHEN
    const result = runJob({
      kind: "validate",
      template: { html: "<p>{{> card}}</p>", text: "{{> card}}" },
      partials: { card: "{{#each items}}{{name}}{{/each}}" },
      limits: limits(),
    });

    // THEN
    expect(result).toEqual({
      kind: "validate",
      valid: true,
      errors: [],
      variables: ["items", "items[].name"],
      partials: ["card"],
    });
  });

  it("given an invalid template when validated then it is reported invalid", () => {
    // WHEN
    const result = runJob({
      kind: "validate",
      template: { html: "{{{x}}}" },
      partials: {},
      limits: limits(),
    });

    // THEN
    expect(result).toMatchObject({ valid: false, errors: [{ code: "TEMPLATE_UNESCAPED_OUTPUT" }] });
  });
});
