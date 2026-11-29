import consola from "consola"

import type { ChatCompletionChunk } from "~/services/copilot/create-chat-completions"

import type {
  AnthropicAssistantContentBlock,
  AnthropicResponse,
  AnthropicStreamEventData,
  AnthropicStreamState,
} from "./anthropic-types"

import { translateChunkToAnthropicEvents } from "./stream-translation"

export class IncompleteUpstreamStreamError extends Error {
  constructor() {
    super("Upstream stream ended before the response completed.")
  }
}

/**
 * Translates Copilot's chat-completion SSE stream into Anthropic stream
 * events. Throws `IncompleteUpstreamStreamError` when the upstream closes
 * without a finish_reason, so callers never hand out a silently truncated
 * message.
 */
export async function* translateUpstreamStream(
  upstream: AsyncIterable<{ data?: string }>,
): AsyncGenerator<AnthropicStreamEventData> {
  const state: AnthropicStreamState = {
    messageStartSent: false,
    contentBlockIndex: 0,
    contentBlockOpen: false,
    toolCalls: {},
  }
  let finished = false

  for await (const rawEvent of upstream) {
    consola.debug("Copilot raw stream event:", JSON.stringify(rawEvent))
    if (rawEvent.data === "[DONE]") break
    if (!rawEvent.data) continue

    const chunk = JSON.parse(rawEvent.data) as ChatCompletionChunk
    for (const event of translateChunkToAnthropicEvents(chunk, state)) {
      if (event.type === "message_stop") finished = true
      yield event
    }
  }

  if (!finished) throw new IncompleteUpstreamStreamError()
}

/**
 * Folds Anthropic stream events into the equivalent non-streaming Messages
 * response. Used when a non-streaming request needs thinking, which Copilot
 * only returns on streamed responses.
 */
export async function collectAnthropicResponse(
  events: AsyncIterable<AnthropicStreamEventData>,
): Promise<AnthropicResponse> {
  let response: AnthropicResponse | undefined
  const blocks: Array<AnthropicAssistantContentBlock> = []
  const toolInputJson = new Map<number, string>()

  for await (const event of events) {
    switch (event.type) {
      case "message_start": {
        response = { ...event.message, content: [] }
        break
      }
      case "content_block_start": {
        blocks[event.index] = { ...event.content_block }
        if (event.content_block.type === "tool_use") {
          toolInputJson.set(event.index, "")
        }
        break
      }
      case "content_block_delta": {
        applyDelta(blocks[event.index], event.delta, (json) =>
          toolInputJson.set(
            event.index,
            (toolInputJson.get(event.index) ?? "") + json,
          ),
        )
        break
      }
      case "content_block_stop": {
        const block = blocks[event.index]
        const json = toolInputJson.get(event.index)
        if (block.type === "tool_use" && json) {
          block.input = JSON.parse(json) as Record<string, unknown>
        }
        break
      }
      case "message_delta": {
        if (!response) break
        response.stop_reason = event.delta.stop_reason ?? response.stop_reason
        response.stop_sequence =
          event.delta.stop_sequence ?? response.stop_sequence
        if (event.usage) response.usage = { ...response.usage, ...event.usage }
        break
      }
      default: {
        break
      }
    }
  }

  if (!response) throw new IncompleteUpstreamStreamError()
  response.content = blocks.filter(Boolean)
  return response
}

function applyDelta(
  block: AnthropicAssistantContentBlock,
  delta: Extract<
    AnthropicStreamEventData,
    { type: "content_block_delta" }
  >["delta"],
  appendToolJson: (json: string) => void,
): void {
  switch (delta.type) {
    case "text_delta": {
      if (block.type === "text") block.text += delta.text
      break
    }
    case "thinking_delta": {
      if (block.type === "thinking") block.thinking += delta.thinking
      break
    }
    case "signature_delta": {
      if (block.type === "thinking") block.signature = delta.signature
      break
    }
    default: {
      appendToolJson(delta.partial_json)
      break
    }
  }
}
