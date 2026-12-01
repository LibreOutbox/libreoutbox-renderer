import type { ItemErrorCode, RenderWarningCode, TemplateErrorCode } from "./error-codes.ts";

/** The parts of an email template. Subject, preheader and text are plain text; html is HTML. */
export const PART_NAMES = ["subject", "preheader", "html", "text"] as const;

export type PartName = (typeof PART_NAMES)[number];

export type TemplateParts = Partial<Record<PartName, string>>;

export type Partials = Record<string, string>;

/** Limits enforced inside a render process. Sent with every job: render processes read no env. */
export interface EngineLimits {
  readonly maxTemplateChars: number;
  readonly maxSubjectTemplateChars: number;
  readonly maxPartials: number;
  readonly maxPartialChars: number;
  readonly maxNestingDepth: number;
  readonly maxPartialDepth: number;
  readonly maxDataBytes: number;
  readonly maxDataDepth: number;
  readonly maxArrayLength: number;
  readonly maxIterations: number;
  readonly maxOutputBytes: number;
  readonly maxSubjectOutputChars: number;
  readonly maxBatchOutputBytes: number;
}

export interface RenderItem {
  readonly id: string;
  readonly data: Record<string, unknown>;
}

export interface ValidateJob {
  readonly kind: "validate";
  readonly template: TemplateParts;
  readonly partials: Partials;
  readonly limits: EngineLimits;
}

export interface RenderJob {
  readonly kind: "render";
  readonly template: TemplateParts;
  readonly partials: Partials;
  readonly items: readonly RenderItem[];
  readonly limits: EngineLimits;
}

export type Job = ValidateJob | RenderJob;

export interface TemplateError {
  readonly part: PartName;
  readonly partial?: string;
  readonly code: TemplateErrorCode;
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
}

export interface ValidateResult {
  readonly kind: "validate";
  readonly valid: boolean;
  readonly errors: readonly TemplateError[];
  readonly variables: readonly string[];
  readonly partials: readonly string[];
}

export type RenderedOutput = TemplateParts;

export interface ItemError {
  readonly code: ItemErrorCode;
  readonly message: string;
}

export type RenderedItem =
  | {
      readonly id: string;
      readonly status: "OK";
      readonly output: RenderedOutput;
      readonly warnings: readonly RenderWarningCode[];
    }
  | { readonly id: string; readonly status: "ERROR"; readonly error: ItemError };

export type RenderResult =
  | { readonly kind: "render"; readonly ok: true; readonly items: readonly RenderedItem[] }
  | { readonly kind: "render"; readonly ok: false; readonly errors: readonly TemplateError[] };

export type JobResult = ValidateResult | RenderResult;

/** Messages from a render process to the pool. */
export type WorkerMessage =
  | { readonly type: "ready" }
  | { readonly type: "result"; readonly result: JobResult }
  | { readonly type: "failure"; readonly message: string };

/** Messages from the pool to a render process. */
export interface PoolMessage {
  readonly type: "job";
  readonly job: Job;
}
