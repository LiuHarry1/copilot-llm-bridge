import type { Context } from "hono"
import type { ContentfulStatusCode } from "hono/utils/http-status"

import consola from "consola"

import { isTerminatedError } from "./upstream"

export class HTTPError extends Error {
  response: Response

  constructor(message: string, response: Response) {
    super(message)
    this.response = response
  }
}

export interface UpstreamErrorDetails {
  message: string
  type?: string
  code?: string
  param?: string
}

/**
 * Copilot wraps errors as `{"error":{"message":"..."}}`, and the message is
 * sometimes itself another JSON-encoded error. Return the innermost error.
 */
export function parseUpstreamError(text: string): UpstreamErrorDetails {
  let details: UpstreamErrorDetails = { message: text.trim() }
  for (let depth = 0; depth < 3; depth++) {
    let parsed: unknown
    try {
      parsed = JSON.parse(details.message)
    } catch {
      break
    }
    const error = (parsed as { error?: Record<string, unknown> } | null)?.error
    if (typeof error?.message !== "string") break
    details = {
      message: error.message.trim(),
      type: asString(error.type) ?? details.type,
      code: asString(error.code) ?? details.code,
      param: asString(error.param) ?? details.param,
    }
  }
  return details
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "error" ? value : undefined
}

export function openAIErrorType(status: number): string {
  if (status === 401) return "authentication_error"
  if (status === 403) return "permission_error"
  if (status === 404) return "not_found_error"
  if (status === 429) return "rate_limit_error"
  return status < 500 ? "invalid_request_error" : "server_error"
}

export interface OpenAIErrorBody {
  error: {
    message: string
    type: string
    param: string | null
    code: string | null
  }
}

export function openAIErrorBody(
  status: number,
  details: UpstreamErrorDetails,
): OpenAIErrorBody {
  return {
    error: {
      message: details.message,
      type: details.type ?? openAIErrorType(status),
      param: details.param ?? null,
      code: details.code ?? null,
    },
  }
}

/** Converts any failure into an OpenAI-format error response. */
export async function forwardError(
  c: Context,
  error: unknown,
  { logDetails = true } = {},
) {
  if (logDetails) consola.error("Error occurred:", error)

  let status = 500
  let details: UpstreamErrorDetails = {
    message: error instanceof Error ? error.message : String(error),
  }

  if (error instanceof HTTPError) {
    status = error.response.status
    details = parseUpstreamError(await error.response.text())
    if (logDetails) consola.error("HTTP error:", details)
  } else if (isTerminatedError(error)) {
    status = 502
    details = {
      message: `Upstream connection terminated by the remote (socket closed); retry. Original: ${details.message}`,
      code: "upstream_terminated",
    }
  }

  return c.json(
    openAIErrorBody(status, details),
    status as ContentfulStatusCode,
  )
}
