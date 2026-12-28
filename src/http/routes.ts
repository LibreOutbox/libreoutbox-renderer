import type { SchemaLimits } from "./schemas.ts";
import {
  renderRequestSchema,
  renderResponseSchema,
  validateRequestSchema,
  validateResponseSchema,
  versionResponseSchema,
} from "./schemas.ts";

export type RouteId = "validate" | "render" | "version" | "live" | "ready";

export interface ResponseSpec {
  readonly description: string;
  readonly schema: Record<string, unknown> | "ErrorResponse" | "HealthResponse";
}

export interface RouteSpec {
  readonly id: RouteId;
  readonly method: "GET" | "POST";
  readonly url: string;
  readonly summary: string;
  readonly description: string;
  readonly tag: "Templates" | "System" | "Health";
  readonly authenticated: boolean;
  readonly body?: Record<string, unknown>;
  readonly responses: Readonly<Record<number, ResponseSpec>>;
}

const error = (description: string): ResponseSpec => ({ description, schema: "ErrorResponse" });

const commonErrors: Readonly<Record<number, ResponseSpec>> = {
  400: error(
    "VALIDATION_FAILED: the request does not match the schema (see error.fields); BAD_REQUEST: " +
      "malformed JSON.",
  ),
  401: error("UNAUTHENTICATED: a token is configured and the bearer token is missing or wrong."),
  413: error("PAYLOAD_TOO_LARGE: the body exceeds LIBREOUTBOX_RENDERER_MAX_BODY_BYTES."),
  415: error("UNSUPPORTED_MEDIA_TYPE: the body is not application/json."),
  500: error("INTERNAL_ERROR."),
  503: error(
    "RENDERER_BUSY (all render processes busy, queue full) or RENDERER_UNAVAILABLE (shutting " +
      "down). Retry after the Retry-After header, preferably on another replica.",
  ),
};

/**
 * The API surface. Fastify routes and `openapi.yaml` are both generated from these definitions, so the
 * documented contract and the enforced schemas cannot drift apart.
 */
export function routeSpecs(limits: SchemaLimits): readonly RouteSpec[] {
  return [
    {
      id: "validate",
      method: "POST",
      url: "/v1/validate",
      summary: "Validate a template",
      description:
        "Parses and checks a template and the partials it uses, without rendering. Returns every " +
        "error with a stable code and position, plus the data paths and partials the template " +
        "uses. Call it when a template is saved.",
      tag: "Templates",
      authenticated: true,
      body: validateRequestSchema(limits),
      responses: {
        200: {
          description: "Validation finished; `valid` tells whether the template can be rendered.",
          schema: validateResponseSchema,
        },
        ...commonErrors,
        422: error("BATCH_TIMEOUT or BATCH_RESOURCE_LIMIT: validation exceeded its limits."),
      },
    },
    {
      id: "render",
      method: "POST",
      url: "/v1/render",
      summary: "Render a template for many recipients",
      description:
        "Validates and compiles the template once, then renders it for every item in a fresh, " +
        "isolated render process. Each item either renders or fails on its own with an error code. " +
        "Rendered HTML keeps only https, http, mailto and tel URLs (and relative URLs), and " +
        "active content (scripts, frames, embedded objects, event handler attributes, <base>, " +
        "refresh <meta> tags and SVG animations) is removed; each item reports what was removed " +
        "in its warnings.",
      tag: "Templates",
      authenticated: true,
      body: renderRequestSchema(limits),
      responses: {
        200: {
          description: "The batch ran; check each item's status.",
          schema: renderResponseSchema,
        },
        ...commonErrors,
        422: error(
          "TEMPLATE_INVALID (see templateErrors), or BATCH_TIMEOUT / BATCH_RESOURCE_LIMIT: the " +
            "batch exceeded its time or memory limit and no item was rendered; split the batch.",
        ),
      },
    },
    {
      id: "version",
      method: "GET",
      url: "/v1/version",
      summary: "Running version",
      description:
        "The release this replica runs, so the backend can show it to administrators. Answers 404 " +
        "when LIBREOUTBOX_RENDERER_VERSION_ENABLED is false.",
      tag: "System",
      authenticated: true,
      responses: {
        200: { description: "The running release.", schema: versionResponseSchema },
        401: error(
          "UNAUTHENTICATED: a token is configured and the bearer token is missing or wrong.",
        ),
        404: error("NOT_FOUND: the version is not exposed."),
      },
    },
    {
      id: "live",
      method: "GET",
      url: "/health/live",
      summary: "Liveness probe",
      description: "UP while the HTTP server runs. Never authenticated.",
      tag: "Health",
      authenticated: false,
      responses: { 200: { description: "The process is alive.", schema: "HealthResponse" } },
    },
    {
      id: "ready",
      method: "GET",
      url: "/health/ready",
      summary: "Readiness probe",
      description:
        "UP once the render process pool has started and until shutdown begins. Saturation is " +
        "reported per request (503 RENDERER_BUSY), not here. Never authenticated.",
      tag: "Health",
      authenticated: false,
      responses: {
        200: { description: "Ready for traffic.", schema: "HealthResponse" },
        503: { description: "Not ready: starting or shutting down.", schema: "HealthResponse" },
      },
    },
  ];
}
