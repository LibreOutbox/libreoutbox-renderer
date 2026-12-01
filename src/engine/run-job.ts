import type { Job, JobResult, ValidateJob, ValidateResult } from "../shared/protocol.ts";
import { precompileErrors } from "./compile.ts";
import { createEnvironment } from "./environment.ts";
import { IterationBudget } from "./helpers/iteration-budget.ts";
import { renderBatch } from "./render-batch.ts";
import { validateTemplate } from "./validate-template.ts";

/** Runs one job inside a render process. */
export function runJob(job: Job): JobResult {
  switch (job.kind) {
    case "validate":
      return validateJob(job);
    case "render":
      return renderBatch(job);
  }
}

function validateJob(job: ValidateJob): ValidateResult {
  const analysis = validateTemplate(job.template, job.partials, job.limits);
  const errors =
    analysis.errors.length > 0
      ? analysis.errors
      : precompileErrors(createEnvironment(new IterationBudget(0)), analysis);

  return {
    kind: "validate",
    valid: errors.length === 0,
    errors,
    variables: analysis.variables,
    partials: analysis.partials,
  };
}
