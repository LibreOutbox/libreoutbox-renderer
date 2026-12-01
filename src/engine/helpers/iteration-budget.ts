import { IterationLimitError } from "../errors.ts";
import type { HelperFunction } from "./arguments.ts";

/**
 * Counts loop iterations of one render. Handlebars does not limit iterations, and nested loops over
 * the same array multiply, so `{{#each}}` charges its entry count against this budget up front.
 */
export class IterationBudget {
  private used = 0;
  private readonly limit: number;

  constructor(limit: number) {
    this.limit = limit;
  }

  reset(): void {
    this.used = 0;
  }

  charge(iterations: number): void {
    this.used += iterations;
    if (this.used > this.limit) {
      throw new IterationLimitError(this.limit);
    }
  }
}

function entryCount(context: unknown): number {
  if (Array.isArray(context)) {
    return context.length;
  }
  if (typeof context === "object" && context !== null) {
    return Object.keys(context).length;
  }
  return 0;
}

/** Wraps the built-in `each` helper so every loop is charged against the budget. */
export function budgetedEach(each: HelperFunction, budget: IterationBudget): HelperFunction {
  return function (this: unknown, ...args: unknown[]) {
    budget.charge(entryCount(args[0]));
    return each.apply(this, args);
  };
}
