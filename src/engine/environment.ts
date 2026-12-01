import Handlebars from "handlebars";

import type { HelperFunction } from "./helpers/arguments.ts";
import { ALL_HELPERS } from "./helpers/catalog.ts";
import { formatDate } from "./helpers/format-date.ts";
import { formatNumber } from "./helpers/format-number.ts";
import type { IterationBudget } from "./helpers/iteration-budget.ts";
import { budgetedEach } from "./helpers/iteration-budget.ts";
import { logicHelpers } from "./helpers/logic.ts";
import { textHelpers } from "./helpers/text.ts";

export type HandlebarsEnvironment = typeof Handlebars;

/** HTML output is escaped; plain-text parts (subject, preheader, text) are not. */
export type OutputMode = "html" | "text";

const KNOWN_HELPERS: Record<string, boolean> = Object.fromEntries(
  [...ALL_HELPERS].map((name) => [name, true]),
);

/**
 * Compile options for user templates. Prototype access options are deliberately absent (Handlebars
 * defaults deny prototype access) and must never be added.
 */
export function compileOptions(mode: OutputMode): CompileOptions {
  return {
    strict: true,
    knownHelpersOnly: true,
    knownHelpers: KNOWN_HELPERS,
    noEscape: mode === "text",
    preventIndent: mode === "html",
  };
}

/**
 * Creates an isolated Handlebars environment with exactly the fixed helper set. `helperMissing`,
 * `blockHelperMissing` and `log` are removed, so nothing outside the catalog can be called even if a
 * template slipped past analysis.
 */
export function createEnvironment(budget: IterationBudget): HandlebarsEnvironment {
  const environment = Handlebars.create();
  const builtinEach = environment.helpers.each as HelperFunction;

  environment.unregisterHelper("helperMissing");
  environment.unregisterHelper("blockHelperMissing");
  environment.unregisterHelper("log");

  environment.registerHelper("each", budgetedEach(builtinEach, budget));
  const custom: Record<string, HelperFunction> = {
    ...logicHelpers,
    ...textHelpers,
    formatDate,
    formatNumber,
  };
  for (const [name, helper] of Object.entries(custom)) {
    environment.registerHelper(name, helper);
  }

  return environment;
}
