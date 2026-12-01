import type { RequestErrorCode } from "../shared/error-codes.ts";
import type { TemplateError } from "../shared/protocol.ts";

export interface FieldError {
  readonly field: string;
  readonly code: string;
  readonly message: string;
}

/**
 * The error envelope shared with the LibreOutbox backend:
 * `{error: {code, message, fields?, templateErrors?}, timestamp, path, traceId?}`.
 */
export interface ErrorBody {
  readonly error: {
    readonly code: RequestErrorCode;
    readonly message: string;
    readonly fields?: readonly FieldError[];
    readonly templateErrors?: readonly TemplateError[];
  };
  readonly timestamp: string;
  readonly path: string;
  readonly traceId?: string;
}

/** An error with a public status, code and message, rendered in the shared error envelope. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: RequestErrorCode;
  readonly fields: readonly FieldError[] | undefined;
  readonly templateErrors: readonly TemplateError[] | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    status: number,
    code: RequestErrorCode,
    message: string,
    extra: {
      fields?: readonly FieldError[];
      templateErrors?: readonly TemplateError[];
      retryAfterSeconds?: number;
    } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = extra.fields;
    this.templateErrors = extra.templateErrors;
    this.retryAfterSeconds = extra.retryAfterSeconds;
  }

  toBody(path: string, traceId: string | undefined, now: Date = new Date()): ErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.fields ? { fields: this.fields } : {}),
        ...(this.templateErrors ? { templateErrors: this.templateErrors } : {}),
      },
      timestamp: now.toISOString(),
      path,
      ...(traceId === undefined ? {} : { traceId }),
    };
  }
}
