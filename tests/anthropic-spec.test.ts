import { describe, expect, test } from "bun:test"

import type { AnthropicMessagesPayload } from "~/routes/messages/anthropic-types"
import type { ChatCompletionChunk } from "~/services/copilot/create-chat-completions"

import { parseUpstreamError } from "~/lib/error"
import {
  AnthropicRequestError,
  anthropicErrorType,
} from "~/routes/messages/errors"
import { translateToOpenAI } from "~/routes/messages/non-stream-translation"
import {
  collectAnthropicResponse,
  IncompleteUpstreamStreamError,
  translateUpstreamStream,
} from "~/routes/messages/upstream-stream"

function chunk(
  delta: ChatCompletionChunk["choices"][number]["delta"],
  extra: Partial<ChatCompletionChunk> & {
    finish_reason?: ChatCompletionChunk["choices"][number]["finish_reason"]
  } = {},
): { data: string } {
  const { finish_reason = null, ...rest } = extra
  return {
    data: JSON.stringify({
      id: "msg_1",
      object: "chat.completion.chunk",
      created: 0,
      model: "claude-opus-5.5",
      choices: [{ index: 0, delta, finish_reason, logprobs: null }],
      ...rest,
    }),
  }
}

async function* upstream(events: Array<{ data: string }>) {
  for (const event of events) yield await Promise.resolve(event)
}

describe("Anthropic error format", () => {
  test("maps HTTP status to Anthropic error types", () => {
    expect(anthropicErrorType(400)).toBe("invalid_request_error")
    expect(anthropicErrorType(401)).toBe("authentication_error")
    expect(anthropicErrorType(413)).toBe("request_too_large")
    expect(anthropicErrorType(429)).toBe("rate_limit_error")
    expect(anthropicErrorType(503)).toBe("overloaded_error")
    expect(anthropicErrorType(529)).toBe("overloaded_error")
    expect(anthropicErrorType(502)).toBe("api_error")
  })

  test("unwraps Copilot's nested error message", () => {
    const text = JSON.stringify({
      error: {
        message: `${JSON.stringify({ error: { message: "model x does not support Responses API.", code: "unsupported_api_for_model" } })}\n`,
        type: "error",
      },
    })
    expect(parseUpstreamError(text)).toEqual({
      message: "model x does not support Responses API.",
      code: "unsupported_api_for_model",
      type: undefined,
      param: undefined,
    })
    expect(parseUpstreamError("plain failure").message).toBe("plain failure")
  })
})

describe("Anthropic system messages", () => {
  const base = { model: "claude-opus-5.5", max_tokens: 100 }

  test("keeps a trailing system message out of assistant prefill", () => {
    const { messages } = translateToOpenAI({
      ...base,
      messages: [
        { role: "user", content: "Hello" },
        { role: "system", content: "Use short answers" },
      ],
    })
    expect(messages).toEqual([
      { role: "user", content: "Hello" },
      { role: "system", content: "Use short answers" },
    ])
  })

  test("preserves system blocks in place around a tool call and result", () => {
    const { messages } = translateToOpenAI({
      ...base,
      stream: true,
      system: "Global",
      messages: [
        { role: "user", content: "Check status" },
        {
          role: "system",
          content: [
            { type: "text", text: "Environment" },
            { type: "text", text: "Context" },
          ],
        },
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "t1", name: "status", input: {} }],
        },
        {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "t1", content: "OK" }],
        },
        { role: "system", content: "Post-tool context" },
      ],
    })
    expect(messages).toEqual([
      { role: "system", content: "Global" },
      { role: "user", content: "Check status" },
      { role: "system", content: "Environment\n\nContext" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "t1",
            type: "function",
            function: { name: "status", arguments: "{}" },
          },
        ],
      },
      { role: "tool", tool_call_id: "t1", content: "OK" },
      { role: "system", content: "Post-tool context" },
    ])
  })
})

describe("unsupported content", () => {
  const base = { model: "claude-opus-5.5", max_tokens: 100 }

  test("rejects unknown roles instead of treating them as assistant", () => {
    const payload = {
      ...base,
      messages: [{ role: "unknown", content: "Hello" }],
    } as unknown as AnthropicMessagesPayload
    expect(() => translateToOpenAI(payload)).toThrow(AnthropicRequestError)
  })

  test("rejects unsupported system blocks instead of losing them", () => {
    const payload = {
      ...base,
      messages: [
        { role: "user", content: "Hello" },
        { role: "system", content: [{ type: "tool_removal", name: "status" }] },
      ],
    } as unknown as AnthropicMessagesPayload
    expect(() => translateToOpenAI(payload)).toThrow(/tool_removal/)
  })

  test("rejects a PDF document block instead of dropping it", () => {
    const payload = {
      ...base,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: {
                type: "base64",
                media_type: "application/pdf",
                data: "",
              },
            },
            { type: "text", text: "summarize" },
          ],
        },
      ],
    } as unknown as AnthropicMessagesPayload
    expect(() => translateToOpenAI(payload)).toThrow(AnthropicRequestError)
  })

  test("rejects unsupported blocks inside a tool_result", () => {
    const payload = {
      ...base,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "t1",
              content: [{ type: "document", source: {} }],
            },
          ],
        },
      ],
    } as unknown as AnthropicMessagesPayload
    expect(() => translateToOpenAI(payload)).toThrow(/document/)
  })
})

describe("non-streaming responses built from the upstream stream", () => {
  test("keeps thinking, text and tool input like a native response", async () => {
    const response = await collectAnthropicResponse(
      translateUpstreamStream(
        upstream([
          chunk({ reasoning_text: "Need the " }),
          chunk({ reasoning_text: "weather." }),
          chunk({ reasoning_opaque: "sig-abc" }),
          chunk({ content: "Checking." }),
          chunk({
            tool_calls: [
              {
                index: 0,
                id: "toolu_1",
                type: "function",
                function: { name: "get_weather", arguments: '{"city":' },
              },
            ],
          }),
          chunk({
            tool_calls: [{ index: 0, function: { arguments: '"Paris"}' } }],
          }),
          chunk(
            {},
            {
              finish_reason: "tool_calls",
              usage: {
                prompt_tokens: 120,
                completion_tokens: 30,
                total_tokens: 150,
                prompt_tokens_details: { cached_tokens: 20 },
              },
            },
          ),
          { data: "[DONE]" },
        ]),
      ),
    )

    expect(response).toMatchObject({
      id: "msg_1",
      type: "message",
      role: "assistant",
      stop_reason: "tool_use",
      stop_sequence: null,
      content: [
        {
          type: "thinking",
          thinking: "Need the weather.",
          signature: "sig-abc",
        },
        { type: "text", text: "Checking." },
        {
          type: "tool_use",
          id: "toolu_1",
          name: "get_weather",
          input: { city: "Paris" },
        },
      ],
      usage: {
        input_tokens: 100,
        output_tokens: 30,
        cache_read_input_tokens: 20,
      },
    })
  })

  test("fails instead of returning a truncated message", async () => {
    const events = translateUpstreamStream(
      upstream([chunk({ content: "partial" })]),
    )
    const error = await collectAnthropicResponse(events).catch(
      (err: unknown) => err,
    )
    expect(error).toBeInstanceOf(IncompleteUpstreamStreamError)
  })
})
