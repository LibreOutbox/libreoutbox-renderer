import { describe, expect, it } from "vitest";

import { HelperArgumentError, IterationLimitError, toItemError } from "./errors.ts";

describe("toItemError", () => {
  it.each<[unknown, string]>([
    [
      new HelperArgumentError("eq", "expects 2 argument(s), got 1."),
      "RENDER_INVALID_HELPER_ARGUMENT",
    ],
    [new IterationLimitError(10), "RENDER_ITERATION_LIMIT_EXCEEDED"],
    [new Error('"name" not defined in [object Object] - 3:4'), "RENDER_MISSING_VARIABLE"],
    [new TypeError("Cannot read properties of undefined (reading 'b')"), "RENDER_MISSING_VARIABLE"],
    [new RangeError("Maximum call stack size exceeded"), "RENDER_FAILED"],
    ["thrown string", "RENDER_FAILED"],
  ])("given %j when mapped then the code is %s", (error, code) => {
    // WHEN
    const mapped = toItemError(error);

    // THEN
    expect(mapped.code).toBe(code);
  });

  it("given an arbitrary error with data in its message when mapped then the message is generic", () => {
    // GIVEN
    const error = new Error("secret-data-value leaked");

    // WHEN
    const mapped = toItemError(error);

    // THEN
    expect(mapped.message).toBe("Rendering failed.");
  });

  it("given a strict-mode error when mapped then line and column are one-based", () => {
    // WHEN
    const mapped = toItemError(new Error('"firstName" not defined in [object Object] - 1:2'));

    // THEN
    expect(mapped.message).toBe('Missing variable "firstName" (line 1, column 3).');
  });
});
