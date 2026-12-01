import { ItemErrorCode, RenderWarningCode } from "../shared/error-codes.ts";
import type {
  EngineLimits,
  ItemError,
  RenderedItem,
  RenderItem,
  RenderJob,
  RenderResult,
} from "../shared/protocol.ts";
import type { CompiledTemplate } from "./compile.ts";
import { compileTemplate } from "./compile.ts";
import { inspectData } from "./data-limits.ts";
import { createEnvironment } from "./environment.ts";
import { toItemError } from "./errors.ts";
import { IterationBudget } from "./helpers/iteration-budget.ts";
import { sanitizeHtml } from "./html/sanitize-html.ts";
import { exceedsBytes, normalizePlainText, normalizeSingleLine } from "./text-output.ts";
import { validateTemplate } from "./validate-template.ts";

class OutputTooLargeError extends Error {}

interface FinishedPart {
  readonly value: string;
  readonly removedUrls: number;
  readonly removedActiveContent: number;
}

interface ItemOutcome {
  readonly item: RenderedItem;
  readonly bytes: number;
}

/**
 * Renders one template for many recipients. The template is validated again (the backend may send a
 * template saved under older rules) and compiled once; each item then renders independently, so one
 * recipient's bad data fails only that item.
 */
export function renderBatch(job: RenderJob): RenderResult {
  const analysis = validateTemplate(job.template, job.partials, job.limits);
  if (analysis.errors.length > 0) {
    return { kind: "render", ok: false, errors: analysis.errors };
  }

  const budget = new IterationBudget(job.limits.maxIterations);
  const compiled = compileTemplate(createEnvironment(budget), analysis);
  const items: RenderedItem[] = [];
  let batchBytes = 0;

  for (const item of job.items) {
    if (batchBytes > job.limits.maxBatchOutputBytes) {
      items.push(failed(item.id, batchLimitError(job.limits)));
      continue;
    }
    const outcome = renderItem(compiled, item, job.limits, budget);
    batchBytes += outcome.bytes;
    items.push(outcome.item);
  }

  return { kind: "render", ok: true, items };
}

function renderItem(
  compiled: CompiledTemplate,
  item: RenderItem,
  limits: EngineLimits,
  budget: IterationBudget,
): ItemOutcome {
  const dataError = inspectData(item.data, limits);
  if (dataError) {
    return { item: failed(item.id, dataError), bytes: 0 };
  }

  budget.reset();
  const output: Record<string, string> = {};
  let bytes = 0;
  let removedUrls = 0;
  let removedActiveContent = 0;

  try {
    for (const [part, template] of compiled.parts) {
      const raw = template(item.data, { partials: compiled.partialsFor(part) });
      const rendered = finishPart(part, raw, limits);
      output[part] = rendered.value;
      removedUrls += rendered.removedUrls;
      removedActiveContent += rendered.removedActiveContent;
      bytes += rendered.value.length;
    }
  } catch (error) {
    const itemError =
      error instanceof OutputTooLargeError
        ? { code: ItemErrorCode.OUTPUT_TOO_LARGE, message: error.message }
        : toItemError(error);
    return { item: failed(item.id, itemError), bytes: 0 };
  }

  const warnings: RenderWarningCode[] = [];
  if (removedUrls > 0) {
    warnings.push(RenderWarningCode.UNSAFE_URL_REMOVED);
  }
  if (removedActiveContent > 0) {
    warnings.push(RenderWarningCode.ACTIVE_CONTENT_REMOVED);
  }
  return {
    item: { id: item.id, status: "OK", output: output, warnings },
    bytes,
  };
}

function finishPart(part: string, raw: string, limits: EngineLimits): FinishedPart {
  if (part === "subject" || part === "preheader") {
    const value = normalizeSingleLine(raw);
    if (value.length > limits.maxSubjectOutputChars) {
      throw new OutputTooLargeError(
        `The rendered ${part} may be at most ${limits.maxSubjectOutputChars} characters.`,
      );
    }
    return { value, removedUrls: 0, removedActiveContent: 0 };
  }

  if (exceedsBytes(raw, limits.maxOutputBytes)) {
    throw new OutputTooLargeError(
      `The rendered ${part} part may be at most ${limits.maxOutputBytes} bytes.`,
    );
  }
  if (part === "html") {
    const sanitized = sanitizeHtml(raw);
    return {
      value: sanitized.html,
      removedUrls: sanitized.removedUrls,
      removedActiveContent: sanitized.removedActiveContent,
    };
  }
  return { value: normalizePlainText(raw), removedUrls: 0, removedActiveContent: 0 };
}

function failed(id: string, error: ItemError): RenderedItem {
  return { id, status: "ERROR", error };
}

function batchLimitError(limits: EngineLimits): ItemError {
  return {
    code: ItemErrorCode.BATCH_OUTPUT_LIMIT_EXCEEDED,
    message: `The batch output exceeded ${limits.maxBatchOutputBytes} bytes; render this item in another batch.`,
  };
}
