import type { Context } from "hono"
import type { ContentfulStatusCode } from "hono/utils/http-status"

import consola from "consola"

import { HTTPError, parseUpstreamError } from "~/lib/error"
import { isTerminatedError } from "~/lib/upstream"

import type { AnthropicErrorEvent } from "./anthropic-types"

/** A request this proxy cannot serve faithfully; surfaced as a 400. */
export class AnthropicRequestError extends Error {}

export type AnthropicErrorType =
  | "invalid_request_error"
  | "authentication_error"
  | "permission_error"
  | "not_found_error"
  | "request_too_large"
  | "rate_limit_error"
  | "api_error"
  | "overloaded_error"

export function anthropicErrorType(status: number): AnthropicErrorType {
  switch (status) {
    case 400: {
      return "invalid_request_error"
    }
    case 401: {
      return "authentication_error"
    }
    case 403: {
      return "permission_error"
    }
    case 404: {
      return "not_found_error"
    }
    case 413: {
      return "request_too_large"
    }
    case 429: {
      return "rate_limit_error"
    }
    case 503:
    case 529: {
      return "overloaded_error"
    }
    default: {
      return status < 500 ? "invalid_request_error" : "api_error"
    }
  }
}

export function anthropicErrorBody(
  status: number,
  message: string,
): AnthropicErrorEvent {
  return {
    type: "error",
    error: { type: anthropicErrorType(status), message },
  }
}

/** Converts any failure into an Anthropic Messages API error response. */
export async function forwardAnthropicError(c: Context, error: unknown) {
  consola.error("Error occurred:", error)

  let status = 500
  let message = error instanceof Error ? error.message : String(error)

  if (error instanceof AnthropicRequestError) {
    status = 400
  } else if (error instanceof HTTPError) {
    status = error.response.status
    message = parseUpstreamError(await error.response.text()).message
  } else if (isTerminatedError(error)) {
    status = 502
    message = `Upstream connection terminated by the remote; retry. Original: ${message}`
  }

  return c.json(
    anthropicErrorBody(status, message),
    status as ContentfulStatusCode,
  )
}
