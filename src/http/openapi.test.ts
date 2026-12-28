import { describe, expect, it } from "vitest";

import { limits } from "../../test/support/limits.ts";
import { buildOpenApi } from "./openapi.ts";

describe("buildOpenApi", () => {
  it("given the route definitions when built then every path and reference is documented", () => {
    // WHEN
    const document = buildOpenApi({ maxBatchItems: 1000, engine: limits() }, "1.2.3");

    // THEN
    const serialized = JSON.stringify(document);
    expect(Object.keys(document.paths as object)).toEqual([
      "/v1/validate",
      "/v1/render",
      "/v1/version",
      "/health/live",
      "/health/ready",
    ]);
    expect(Object.keys((document.components as { schemas: object }).schemas)).toEqual(
      expect.arrayContaining([
        "TemplateError",
        "ErrorResponse",
        "ValidateRequest",
        "ValidateResponse",
        "RenderRequest",
        "RenderResponse",
      ]),
    );
    const references = [...serialized.matchAll(/"\$ref":"([^"]+)"/g)].map((match) => match[1]);
    expect(references.every((reference) => reference?.startsWith("#/components/schemas/"))).toBe(
      true,
    );
    expect(serialized).not.toContain('"$id"');
  });
});
