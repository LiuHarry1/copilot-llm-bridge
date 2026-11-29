import type {
  ChatCompletionChunk,
  ChatCompletionResponse,
} from "~/services/copilot/create-chat-completions"

type Choice = ChatCompletionResponse["choices"][number]

/**
 * Brings Copilot's chat completion in line with the OpenAI schema.
 *
 * For Claude models Copilot returns one assistant turn split across several
 * choices (text in one, tool_calls in another), while `choices` in the spec
 * are `n` alternative completions — clients read `choices[0]` and lose the
 * rest. Unless the caller asked for `n > 1`, fold them back into one choice.
 * Also fills in `object`, `index` and `logprobs`, which Copilot omits.
 */
export function normalizeChatCompletion(
  response: ChatCompletionResponse,
  requestedChoices: number | null | undefined,
): ChatCompletionResponse {
  const choices =
    (requestedChoices ?? 1) <= 1 && response.choices.length > 1 ?
      [mergeChoices(response.choices)]
    : response.choices

  return {
    ...response,
    object: "chat.completion",
    choices: choices.map((choice, index) => ({
      ...choice,
      index,
      logprobs: choice.logprobs ?? null,
      message: { ...choice.message, content: choice.message.content ?? null },
    })),
  }
}

function mergeChoices(choices: Array<Choice>): Choice {
  const text = choices.map((c) => c.message.content ?? "").join("")
  const toolCalls = choices.flatMap((c) => c.message.tool_calls ?? [])
  const reasoning = choices.find((c) => c.message.reasoning_text)?.message
  const signature = choices.find((c) => c.message.reasoning_opaque)?.message

  return {
    index: 0,
    logprobs: null,
    finish_reason:
      toolCalls.length > 0 ? "tool_calls" : choices[0].finish_reason,
    message: {
      role: "assistant",
      content: text || null,
      ...(reasoning && { reasoning_text: reasoning.reasoning_text }),
      ...(signature && { reasoning_opaque: signature.reasoning_opaque }),
      ...(toolCalls.length > 0 && { tool_calls: toolCalls }),
    },
  }
}

/** Fills in the `object` and `index` fields Copilot leaves out of chunks. */
export function normalizeChatCompletionChunk(
  chunk: ChatCompletionChunk,
): ChatCompletionChunk {
  return {
    ...chunk,
    object: "chat.completion.chunk",
    choices: chunk.choices.map((choice, position) => ({
      ...choice,
      index: typeof choice.index === "number" ? choice.index : position,
    })),
  }
}
