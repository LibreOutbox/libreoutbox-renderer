import {
  ItemErrorCode,
  RenderWarningCode,
  RequestErrorCode,
  TemplateErrorCode,
} from "../shared/error-codes.ts";
import type { RouteSpec } from "./routes.ts";
import { routeSpecs } from "./routes.ts";
import type { SchemaLimits } from "./schemas.ts";
import { sharedSchemas } from "./schemas.ts";

type Json = Record<string, unknown>;

const DESCRIPTION = `Internal, stateless Handlebars rendering service of LibreOutbox. The backend never
executes template code: it validates templates here when they are saved and renders emails in batches.
Every job runs in a fresh, sandboxed render process.

Errors use the backend's envelope: \`{"error": {"code", "message", "fields"?, "templateErrors"?},
"timestamp", "path", "traceId"?}\`. Branch on \`error.code\`, never on \`message\`.

Template error codes: ${Object.values(TemplateErrorCode).join(", ")}.

Item error codes: ${Object.values(ItemErrorCode).join(", ")}.

Item warning codes (the item still rendered): ${Object.values(RenderWarningCode).join(", ")}.

Request error codes: ${Object.values(RequestErrorCode).join(", ")}.`;

/** Builds the OpenAPI 3.1 document from the same route definitions Fastify enforces. */
export function buildOpenApi(limits: SchemaLimits, version: string): Json {
  const components: Record<string, Json> = {};
  for (const schema of sharedSchemas) {
    register(components, schema);
  }

  const paths: Record<string, Json> = {};
  for (const spec of routeSpecs(limits)) {
    paths[spec.url] = { [spec.method.toLowerCase()]: operation(spec, components) };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "LibreOutbox Renderer API",
      version,
      // Paragraphs are wrapped in source for readability; unwrap them for renderers.
      description: DESCRIPTION.replace(/([^\n])\n([^\n])/g, "$1 $2"),
      license: { name: "AGPL-3.0-only", identifier: "AGPL-3.0-only" },
    },
    servers: [{ url: "http://renderer:8090", description: "Internal service name" }],
    tags: [
      { name: "Templates", description: "Validate and render templates." },
      { name: "System", description: "The running release." },
      { name: "Health", description: "Probes for orchestrators." },
    ],
    paths,
    components: {
      schemas: components,
      securitySchemes: {
        bearerToken: {
          type: "http",
          scheme: "bearer",
          description:
            "Only when LIBREOUTBOX_RENDERER_TOKEN is set. Without it the service relies on network " +
            "isolation and accepts unauthenticated requests.",
        },
      },
    },
  };
}

function operation(spec: RouteSpec, components: Record<string, Json>): Json {
  const responses: Record<string, Json> = {};
  for (const [status, response] of Object.entries(spec.responses)) {
    const schema =
      typeof response.schema === "string"
        ? { $ref: `#/components/schemas/${response.schema}` }
        : register(components, response.schema);
    responses[status] = {
      description: response.description,
      content: { "application/json": { schema } },
    };
  }

  return {
    operationId: spec.id,
    tags: [spec.tag],
    summary: spec.summary,
    description: spec.description,
    ...(spec.authenticated ? { security: [{}, { bearerToken: [] }] } : { security: [] }),
    ...(spec.body
      ? {
          requestBody: {
            required: true,
            content: { "application/json": { schema: register(components, spec.body) } },
          },
        }
      : {}),
    responses,
  };
}

/** Moves a schema with `$id` into components and returns a reference to it. */
function register(components: Record<string, Json>, schema: Json): Json {
  const converted = convertRefs(schema) as Json;
  const id = converted.$id;
  if (typeof id !== "string") {
    return converted;
  }
  const { $id: _id, ...rest } = converted;
  components[id] = rest;
  return { $ref: `#/components/schemas/${id}` };
}

/** Rewrites Fastify `$ref: "Name#"` references to OpenAPI component references. */
function convertRefs(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(convertRefs);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const result: Json = {};
  for (const [key, child] of Object.entries(value)) {
    result[key] =
      key === "$ref" && typeof child === "string"
        ? `#/components/schemas/${child.replace(/#$/, "")}`
        : convertRefs(child);
  }
  return result;
}
