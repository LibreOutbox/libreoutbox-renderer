import { createHash, timingSafeEqual } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { RequestErrorCode } from "../shared/error-codes.ts";
import { ApiError } from "./api-error.ts";

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Builds the bearer token check used when `LIBREOUTBOX_RENDERER_TOKEN` is set. Both sides are hashed
 * first so the comparison is constant-time and independent of the presented token's length.
 */
export function bearerTokenCheck(token: string): (request: FastifyRequest) => Promise<void> {
  const expected = digest(token);

  return (request) => {
    const header = request.headers.authorization ?? "";
    const match = /^Bearer[ ]+(\S+)\s*$/i.exec(header);
    const presented = digest(match?.[1] ?? "");
    const valid = timingSafeEqual(presented, expected) && match !== null;
    if (!valid) {
      return Promise.reject(
        new ApiError(401, RequestErrorCode.UNAUTHENTICATED, "A valid bearer token is required."),
      );
    }
    return Promise.resolve();
  };
}
