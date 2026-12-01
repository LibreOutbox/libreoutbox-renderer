import type { EngineLimits } from "../../src/shared/protocol.ts";

/** Default engine limits, as loaded from an empty environment. */
export const TEST_LIMITS: EngineLimits = {
  maxTemplateChars: 512 * 1024,
  maxSubjectTemplateChars: 4096,
  maxPartials: 100,
  maxPartialChars: 256 * 1024,
  maxNestingDepth: 20,
  maxPartialDepth: 5,
  maxDataBytes: 256 * 1024,
  maxDataDepth: 20,
  maxArrayLength: 1000,
  maxIterations: 100_000,
  maxOutputBytes: 2 * 1024 * 1024,
  maxSubjectOutputChars: 2048,
  maxBatchOutputBytes: 128 * 1024 * 1024,
};

export function limits(overrides: Partial<EngineLimits> = {}): EngineLimits {
  return { ...TEST_LIMITS, ...overrides };
}
