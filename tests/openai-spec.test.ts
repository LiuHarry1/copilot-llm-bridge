import { describe, expect, test } from "bun:test"

import type {
  ChatCompletionChunk,
  ChatCompletionResponse,
} from "~/services/copilot/create-chat-completions"

import { openAIErrorBody, parseUpstreamError } from "~/lib/error"
import {
  normalizeChatCompletion,
  normalizeChatCompletionChunk,
} from "~/routes/chat-completions/normalize"

describe("OpenAI error format", () => {
  test("unwraps Copilot's nested error into a standard error object", () => {
    const upstream = JSON.stringify({
      error: {
        message: `${JSON.stringify({ error: { message: "The requested model is not supported.", code: "model_not_supported", param: "model", type: "invalid_request_error" } })}\n`,
      },
    })
    expect(openAIErrorBody(400, parseUpstreamError(upstream))).toEqual({
      error: {
        message: "The requested model is not supported.",
        type: "invalid_request_error",
        param: "model",
        code: "model_not_supported",
      },
    })
  })

  test("derives the type from the status when upstream gives none", () => {
    expect(openAIErrorBody(429, { message: "slow down" }).error).toEqual({
      message: "slow down",
      type: "rate_limit_error",
      param: null,
      code: null,
    })
    expect(openAIErrorBody(502, { message: "x" }).error.type).toBe(
      "server_error",
    )
  })
})

describe("chat completion normalization", () => {
  const splitTurn = {
    id: "msg_1",
    created: 0,
    model: "claude-opus-5.5",
    choices: [
      {
        finish_reason: "tool_calls",
        message: { role: "assistant", content: "Checking Lyon." },
      },
      {
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          tool_calls: [
            {
              id: "toolu_1",
              type: "function",
              function: { name: "get_weather", arguments: '{"city":"Lyon"}' },
            },
          ],
        },
      },
    ],
  } as unknown as ChatCompletionResponse

  test("folds Copilot's split choices into one assistant turn", () => {
    expect(normalizeChatCompletion(splitTurn, undefined)).toMatchObject({
      object: "chat.completion",
      choices: [
        {
          index: 0,
          logprobs: null,
          finish_reason: "tool_calls",
          message: {
            role: "assistant",
            content: "Checking Lyon.",
            tool_calls: [{ id: "toolu_1", function: { name: "get_weather" } }],
          },
        },
      ],
    })
  })

  test("keeps separate choices when the caller asked for n > 1", () => {
    const normalized = normalizeChatCompletion(splitTurn, 2)
    expect(normalized.choices.map((c) => c.index)).toEqual([0, 1])
    expect(normalized.choices[1].message.content).toBeNull()
  })

  test("fills in object and index on stream chunks", () => {
    const chunk = {
      id: "msg_1",
      created: 0,
      model: "claude-opus-5.5",
      choices: [{ delta: { content: "hi" }, finish_reason: null }],
    } as unknown as ChatCompletionChunk
    expect(normalizeChatCompletionChunk(chunk)).toMatchObject({
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: { content: "hi" } }],
    })
  })
})
