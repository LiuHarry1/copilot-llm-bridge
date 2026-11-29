import type { Context } from "hono"

import consola from "consola"
import { streamSSE } from "hono/streaming"

import { awaitApproval } from "~/lib/approval"
import { checkRateLimit } from "~/lib/rate-limit"
import { startSseHeartbeat } from "~/lib/sse-heartbeat"
import { state } from "~/lib/state"
import {
  createChatCompletions,
  type ChatCompletionResponse,
} from "~/services/copilot/create-chat-completions"

import { type AnthropicMessagesPayload } from "./anthropic-types"
import { anthropicErrorBody } from "./errors"
import {
  translateToAnthropic,
  translateToOpenAI,
} from "./non-stream-translation"
import {
  collectAnthropicResponse,
  translateUpstreamStream,
} from "./upstream-stream"

export async function handleCompletion(c: Context) {
  await checkRateLimit(state)

  const anthropicPayload = await c.req.json<AnthropicMessagesPayload>()
  consola.debug("Anthropic request payload:", JSON.stringify(anthropicPayload))

  const openAIPayload = translateToOpenAI(anthropicPayload)
  // Copilot only returns thinking on streamed responses; stream upstream and
  // fold the events back into one message for non-streaming callers.
  if (!anthropicPayload.stream && openAIPayload.reasoning_effort) {
    openAIPayload.stream = true
  }
  consola.debug(
    "Translated OpenAI request payload:",
    JSON.stringify(openAIPayload),
  )

  if (state.manualApprove) {
    await awaitApproval()
  }

  const response = await createChatCompletions(openAIPayload, {
    signal: c.req.raw.signal,
  })

  if (isNonStreaming(response)) {
    consola.debug(
      "Non-streaming response from Copilot:",
      JSON.stringify(response).slice(-400),
    )
    const anthropicResponse = translateToAnthropic(response)
    consola.debug(
      "Translated Anthropic response:",
      JSON.stringify(anthropicResponse),
    )
    return c.json(anthropicResponse)
  }

  if (!anthropicPayload.stream) {
    const anthropicResponse = await collectAnthropicResponse(
      translateUpstreamStream(response),
    )
    consola.debug(
      "Collected Anthropic response:",
      JSON.stringify(anthropicResponse),
    )
    return c.json(anthropicResponse)
  }

  consola.debug("Streaming response from Copilot")
  c.header("X-Accel-Buffering", "no")
  return streamSSE(c, async (stream) => {
    const heartbeat = startSseHeartbeat(stream)
    try {
      for await (const event of translateUpstreamStream(response)) {
        if (stream.aborted || stream.closed) break
        consola.debug("Translated Anthropic event:", JSON.stringify(event))
        await stream.writeSSE({
          event: event.type,
          data: JSON.stringify(event),
        })
      }
    } catch (err) {
      consola.error("Anthropic-translated upstream stream error:", err)
      if (!stream.aborted && !stream.closed) {
        // Headers are already sent, so the failure goes out as the
        // Messages API's in-stream `error` event.
        const event = anthropicErrorBody(
          500,
          err instanceof Error ? err.message : String(err),
        )
        await stream.writeSSE({ event: "error", data: JSON.stringify(event) })
      }
    } finally {
      heartbeat.stop()
    }
  })
}

const isNonStreaming = (
  response: Awaited<ReturnType<typeof createChatCompletions>>,
): response is ChatCompletionResponse => Object.hasOwn(response, "choices")
