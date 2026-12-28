import { trace } from "@opentelemetry/api";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { fastify } from "fastify";
import type { Logger } from "pino";

import { RequestErrorCode } from "../shared/error-codes.ts";
import type { Partials, RenderItem, TemplateParts } from "../shared/protocol.ts";
import type { FieldError } from "./api-error.ts";
import { ApiError } from "./api-error.ts";
import { bearerTokenCheck } from "./auth.ts";
import type { JobService } from "./job-service.ts";
import type { RouteId, RouteSpec } from "./routes.ts";
import { routeSpecs } from "./routes.ts";
import type { SchemaLimits } from "./schemas.ts";
import { sharedSchemas } from "./schemas.ts";

export interface AppDependencies {
  readonly logger: Logger;
  readonly jobs: JobService;
  readonly token: string | undefined;
  readonly maxBodyBytes: number;
  readonly limits: SchemaLimits;
  readonly isReady: () => boolean;
  /** The version `GET /v1/version` reports; undefined when it is not exposed. */
  readonly version: string | undefined;
}

interface TemplateBody {
  template: TemplateParts;
  partials?: Partials;
}

interface RenderBody extends TemplateBody {
  items: RenderItem[];
}

/**
 * Builds the HTTP server. It validates requests, enforces auth and limits, and hands every template
 * to a render process; it never compiles templates itself.
 */
export function buildApp(deps: AppDependencies) {
  const app = fastify({
    loggerInstance: deps.logger,
    bodyLimit: deps.maxBodyBytes,
    // Keys that would poison prototypes are dropped from parsed JSON instead of failing the batch.
    onProtoPoisoning: "remove",
    onConstructorPoisoning: "remove",
    requestTimeout: 120_000,
    keepAliveTimeout: 75_000,
    return503OnClosing: true,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false, allErrors: false } },
  });

  // JSON only: drop Fastify's built-in text/plain parser so other media types get 415.
  app.removeContentTypeParser("text/plain");
  for (const schema of sharedSchemas) {
    app.addSchema(schema);
  }
  app.setErrorHandler(handleError);
  app.setNotFoundHandler((_request, reply) => {
    sendError(reply, new ApiError(404, RequestErrorCode.NOT_FOUND, "Not found."));
  });
  app.addHook("onRequest", nameActiveSpan);

  const authenticate = deps.token ? bearerTokenCheck(deps.token) : null;
  const handlers = createHandlers(deps);

  for (const spec of routeSpecs(deps.limits)) {
    if (spec.id === "version" && deps.version === undefined) {
      continue;
    }

    app.route({
      method: spec.method,
      url: spec.url,
      schema: routeSchema(spec),
      ...(spec.authenticated && authenticate ? { onRequest: authenticate } : {}),
      handler: handlers[spec.id],
    });
  }

  return app;
}

type Handler = (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

function createHandlers(deps: AppDependencies): Record<RouteId, Handler> {
  return {
    validate: async (request) => {
      const body = request.body as TemplateBody;
      return deps.jobs.validate(body.template, body.partials ?? {});
    },
    render: async (request) => {
      const body = request.body as RenderBody;
      const result = await deps.jobs.render(body.template, body.partials ?? {}, body.items);
      return { items: result.items };
    },
    version: () => Promise.resolve({ version: deps.version }),
    live: () => Promise.resolve({ status: "UP" }),
    ready: (_request, reply) => {
      const ready = deps.isReady();
      return Promise.resolve(reply.code(ready ? 200 : 503).send({ status: ready ? "UP" : "DOWN" }));
    },
  };
}

function routeSchema(spec: RouteSpec): Record<string, unknown> {
  const response: Record<number, unknown> = {};
  for (const [status, definition] of Object.entries(spec.responses)) {
    response[Number(status)] =
      typeof definition.schema === "string" ? { $ref: `${definition.schema}#` } : definition.schema;
  }
  // Response schemas drive fast serialization and drop any field the schema does not list.
  return { ...(spec.body ? { body: spec.body } : {}), response };
}

function nameActiveSpan(request: FastifyRequest, _reply: FastifyReply, done: () => void): void {
  const route = request.routeOptions.url;
  const span = trace.getActiveSpan();
  if (span && route) {
    span.updateName(`${request.method} ${route}`);
    span.setAttribute("http.route", route);
  }
  done();
}

function handleError(error: FastifyError | ApiError, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof ApiError) {
    sendError(reply, error);
    return;
  }
  if (error.validation) {
    sendError(
      reply,
      new ApiError(400, RequestErrorCode.VALIDATION_FAILED, "The request is invalid.", {
        fields: error.validation.map(toFieldError),
      }),
    );
    return;
  }

  switch (error.code) {
    case "FST_ERR_CTP_BODY_TOO_LARGE":
      sendError(
        reply,
        new ApiError(413, RequestErrorCode.PAYLOAD_TOO_LARGE, "The body is too large."),
      );
      return;
    case "FST_ERR_CTP_INVALID_MEDIA_TYPE":
      sendError(
        reply,
        new ApiError(415, RequestErrorCode.UNSUPPORTED_MEDIA_TYPE, "Send application/json."),
      );
      return;
    case "FST_ERR_CTP_INVALID_JSON_BODY":
    case "FST_ERR_CTP_EMPTY_JSON_BODY":
      sendError(reply, new ApiError(400, RequestErrorCode.BAD_REQUEST, "Malformed JSON body."));
      return;
    default:
      if (error.statusCode === 415) {
        sendError(
          reply,
          new ApiError(415, RequestErrorCode.UNSUPPORTED_MEDIA_TYPE, "Send application/json."),
        );
        return;
      }
      if (error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500) {
        sendError(
          reply,
          new ApiError(400, RequestErrorCode.VALIDATION_FAILED, "The request is invalid."),
        );
        return;
      }
      request.log.error({ "error.code": error.code }, "unhandled request error");
      sendError(reply, new ApiError(500, RequestErrorCode.INTERNAL_ERROR, "Internal error."));
  }
}

interface AjvError {
  readonly instancePath: string;
  readonly keyword: string;
  readonly message?: string | undefined;
  readonly params: Record<string, unknown>;
}

function toFieldError(error: AjvError): FieldError {
  const missing =
    typeof error.params.missingProperty === "string" ? error.params.missingProperty : null;
  const extra =
    typeof error.params.additionalProperty === "string" ? error.params.additionalProperty : null;
  const path = error.instancePath.replace(/^\//, "").split("/").filter(Boolean).join(".");
  const field = [path, missing ?? extra].filter((part) => part !== null && part !== "").join(".");
  return {
    field: field === "" ? "body" : field,
    code: error.keyword.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase(),
    message: error.message ?? "is invalid",
  };
}

function sendError(reply: FastifyReply, error: ApiError): void {
  if (error.retryAfterSeconds !== undefined) {
    void reply.header("retry-after", String(error.retryAfterSeconds));
  }
  if (error.status === 401) {
    void reply.header("www-authenticate", 'Bearer realm="libreoutbox-renderer"');
  }
  const context = trace.getActiveSpan()?.spanContext();
  const traceId = context && trace.isSpanContextValid(context) ? context.traceId : undefined;
  const path = reply.request.url.split("?")[0] ?? "/";
  void reply.code(error.status).send(error.toBody(path, traceId));
}
