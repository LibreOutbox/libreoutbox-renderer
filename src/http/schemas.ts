import {
  ItemErrorCode,
  RenderWarningCode,
  RequestErrorCode,
  TemplateErrorCode,
} from "../shared/error-codes.ts";
import type { EngineLimits } from "../shared/protocol.ts";

/** The request limits the JSON schemas enforce. */
export interface SchemaLimits {
  readonly maxBatchItems: number;
  readonly engine: EngineLimits;
}

export const PARTIAL_NAME_PATTERN = "^[A-Za-z0-9_][A-Za-z0-9_./-]{0,127}$";
const ITEM_ID_PATTERN = "^[A-Za-z0-9_.:-]{1,128}$";

type JsonSchema = Record<string, unknown>;

function templatePartsSchema(limits: EngineLimits): JsonSchema {
  const text = (maxLength: number, description: string) => ({
    type: "string",
    maxLength,
    description,
  });
  return {
    type: "object",
    description:
      "Template parts. At least one is required. subject, preheader and text are plain text " +
      "(not HTML-escaped); html is HTML (escaped output, URL allowlist).",
    additionalProperties: false,
    minProperties: 1,
    properties: {
      subject: text(limits.maxSubjectTemplateChars, "Subject line template (plain text)."),
      preheader: text(limits.maxSubjectTemplateChars, "Preheader (preview text) template."),
      html: text(limits.maxTemplateChars, "HTML body template."),
      text: text(limits.maxTemplateChars, "Plain-text body template."),
    },
  };
}

function partialsSchema(limits: EngineLimits): JsonSchema {
  return {
    type: "object",
    description:
      "Partials and layouts available to the template, by name (workspace partials supplied by " +
      "the backend). Only partials reachable from the template are parsed.",
    maxProperties: limits.maxPartials,
    propertyNames: {
      pattern: PARTIAL_NAME_PATTERN,
      not: { enum: ["__proto__", "constructor", "prototype"] },
    },
    additionalProperties: { type: "string", maxLength: limits.maxPartialChars },
    default: {},
  };
}

export function validateRequestSchema(limits: SchemaLimits): JsonSchema {
  return {
    $id: "ValidateRequest",
    type: "object",
    additionalProperties: false,
    required: ["template"],
    properties: {
      template: templatePartsSchema(limits.engine),
      partials: partialsSchema(limits.engine),
    },
  };
}

export function renderRequestSchema(limits: SchemaLimits): JsonSchema {
  return {
    $id: "RenderRequest",
    type: "object",
    additionalProperties: false,
    required: ["template", "items"],
    properties: {
      template: templatePartsSchema(limits.engine),
      partials: partialsSchema(limits.engine),
      items: {
        type: "array",
        description: "Recipients. The template is compiled once and rendered for every item.",
        minItems: 1,
        maxItems: limits.maxBatchItems,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "data"],
          properties: {
            id: {
              type: "string",
              pattern: ITEM_ID_PATTERN,
              description: "Caller-chosen id echoed in the result (for example a message id).",
            },
            data: {
              type: "object",
              description: "Render data for this recipient. `__proto__` keys are dropped.",
            },
          },
        },
      },
    },
  };
}

const templateErrorSchema: JsonSchema = {
  $id: "TemplateError",
  type: "object",
  additionalProperties: false,
  required: ["part", "code", "message"],
  properties: {
    part: { type: "string", enum: ["subject", "preheader", "html", "text"] },
    partial: { type: "string", description: "Set when the error is inside a partial." },
    code: { type: "string", enum: Object.values(TemplateErrorCode) },
    message: { type: "string" },
    line: { type: "integer", minimum: 1 },
    column: { type: "integer", minimum: 1 },
  },
};

export const validateResponseSchema: JsonSchema = {
  $id: "ValidateResponse",
  type: "object",
  additionalProperties: false,
  required: ["valid", "errors", "variables", "partials"],
  properties: {
    valid: { type: "boolean" },
    errors: { type: "array", items: { $ref: "TemplateError#" } },
    variables: {
      type: "array",
      description:
        "Data paths the template reads, such as `contact.firstName` or `items[].name` " +
        "(fields of array elements). At most 1000.",
      items: { type: "string" },
    },
    partials: {
      type: "array",
      description: "Names of the supplied partials the template uses, directly or indirectly.",
      items: { type: "string" },
    },
  },
};

const renderedOutputSchema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  description:
    "Rendered parts, present for each part in the template. Subject and preheader are single lines.",
  properties: {
    subject: { type: "string" },
    preheader: { type: "string" },
    html: { type: "string" },
    text: { type: "string" },
  },
};

export const renderResponseSchema: JsonSchema = {
  $id: "RenderResponse",
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      description: "One result per request item, in request order.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "status"],
        properties: {
          id: { type: "string" },
          status: { type: "string", enum: ["OK", "ERROR"] },
          output: renderedOutputSchema,
          warnings: {
            type: "array",
            items: { type: "string", enum: Object.values(RenderWarningCode) },
          },
          error: {
            type: "object",
            additionalProperties: false,
            required: ["code", "message"],
            properties: {
              code: { type: "string", enum: Object.values(ItemErrorCode) },
              message: { type: "string" },
            },
          },
        },
      },
    },
  },
};

export const errorResponseSchema: JsonSchema = {
  $id: "ErrorResponse",
  type: "object",
  description: "The error envelope shared with the LibreOutbox backend.",
  additionalProperties: false,
  required: ["error", "timestamp", "path"],
  properties: {
    error: {
      type: "object",
      additionalProperties: false,
      required: ["code", "message"],
      properties: {
        code: { type: "string", enum: Object.values(RequestErrorCode) },
        message: { type: "string" },
        fields: {
          type: "array",
          description: "Set with VALIDATION_FAILED.",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["field", "code", "message"],
            properties: {
              field: { type: "string" },
              code: { type: "string" },
              message: { type: "string" },
            },
          },
        },
        templateErrors: {
          type: "array",
          description: "Set with TEMPLATE_INVALID.",
          items: { $ref: "TemplateError#" },
        },
      },
    },
    timestamp: { type: "string", format: "date-time" },
    path: { type: "string" },
    traceId: { type: "string", description: "Set when tracing is active." },
  },
};

export const healthResponseSchema: JsonSchema = {
  $id: "HealthResponse",
  type: "object",
  additionalProperties: false,
  required: ["status"],
  properties: { status: { type: "string", enum: ["UP", "DOWN"] } },
};

export const versionResponseSchema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["version"],
  properties: {
    version: { type: "string", description: "The release that is running.", examples: ["1.0.4"] },
  },
};

/** Shared schemas registered with Fastify and emitted as OpenAPI components. */
export const sharedSchemas: readonly JsonSchema[] = [
  templateErrorSchema,
  errorResponseSchema,
  healthResponseSchema,
];
