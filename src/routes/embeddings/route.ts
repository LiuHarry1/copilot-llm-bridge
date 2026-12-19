import type { ServerRequest } from "srvx"

import { Hono } from "hono"

import { awaitApproval } from "~/lib/approval"
import { forwardError, HTTPError, openAIErrorBody } from "~/lib/error"
import { checkRateLimit } from "~/lib/rate-limit"
import { state } from "~/lib/state"
import {
  createEmbeddings,
  validateEmbeddingRequest,
} from "~/services/copilot/create-embeddings"

export const embeddingRoutes = new Hono()

function embeddingTimeoutMs() {
  const ms = Number(process.env.EMBEDDING_TIMEOUT_MS)
  return Number.isInteger(ms) && ms > 0 && ms <= 2_147_483_647 ? ms : 60_000
}

embeddingRoutes.post("/", async (c) => {
  const request: ServerRequest = c.req.raw
  let timeout: AbortSignal | undefined
  try {
    const body = await c.req.json<unknown>().catch(() => undefined)
    if (body === undefined) {
      return c.json(
        openAIErrorBody(400, {
          message: "Expected a JSON request body.",
          code: "invalid_json",
        }),
        400,
      )
    }
    const payload = await validateEmbeddingRequest(body)
    request.runtime?.bun?.server.timeout(request, 0)
    await checkRateLimit(state)
    if (state.manualApprove) await awaitApproval()

    request.signal.throwIfAborted()
    timeout = AbortSignal.timeout(embeddingTimeoutMs())
    const signal = AbortSignal.any([request.signal, timeout])
    return c.json(await createEmbeddings(payload, signal))
  } catch (error) {
    if (request.signal.aborted) {
      return Response.json(
        openAIErrorBody(499, { message: "Embedding request cancelled." }),
        { status: 499 },
      )
    }
    if (timeout?.aborted) {
      return c.json(
        openAIErrorBody(504, {
          message: "Copilot embedding request timed out.",
        }),
        504,
      )
    }
    if (error instanceof HTTPError) {
      return await forwardError(c, error, { logDetails: false })
    }
    return c.json(
      openAIErrorBody(502, {
        message: "Failed to receive a valid embedding response from Copilot.",
      }),
      502,
    )
  }
})
