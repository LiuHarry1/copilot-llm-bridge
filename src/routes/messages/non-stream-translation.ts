import {
  type ChatCompletionResponse,
  type ChatCompletionsPayload,
  type ContentPart,
  type Message,
  type TextPart,
  type Tool,
  type ToolCall,
} from "~/services/copilot/create-chat-completions"

import {
  type AnthropicAssistantContentBlock,
  type AnthropicAssistantMessage,
  type AnthropicMessage,
  type AnthropicMessagesPayload,
  type AnthropicResponse,
  type AnthropicTextBlock,
  type AnthropicThinkingBlock,
  type AnthropicTool,
  type AnthropicToolResultBlock,
  type AnthropicToolUseBlock,
  type AnthropicUserContentBlock,
  type AnthropicUserMessage,
} from "./anthropic-types"
import { AnthropicRequestError } from "./errors"
import { mapOpenAIStopReasonToAnthropic } from "./utils"

// Payload translation

export function translateToOpenAI(
  payload: AnthropicMessagesPayload,
): ChatCompletionsPayload {
  return {
    model: translateModelName(payload.model),
    messages: translateAnthropicMessagesToOpenAI(
      payload.messages,
      payload.system,
    ),
    max_tokens: payload.max_tokens,
    stop: payload.stop_sequences,
    stream: payload.stream,
    temperature: payload.temperature,
    top_p: payload.top_p,
    user: payload.metadata?.user_id,
    tools: translateAnthropicToolsToOpenAI(payload.tools),
    tool_choice: translateAnthropicToolChoiceToOpenAI(payload.tool_choice),
    reasoning_effort: translateThinkingToReasoningEffort(payload.thinking),
  }
}

function translateThinkingToReasoningEffort(
  thinking: AnthropicMessagesPayload["thinking"],
): ChatCompletionsPayload["reasoning_effort"] {
  if (!thinking || thinking.type === "disabled") return undefined
  if (thinking.type === "adaptive") return "medium"
  const budget = thinking.budget_tokens ?? 0
  if (budget < 4096) return "low"
  if (budget < 16384) return "medium"
  return "high"
}

function translateModelName(model: string): string {
  // Subagent requests use a specific model number which Copilot doesn't support
  if (model.startsWith("claude-sonnet-4-")) {
    return model.replace(/^claude-sonnet-4-.*/, "claude-sonnet-4")
  } else if (model.startsWith("claude-opus-")) {
    return model.replace(/^claude-opus-4-.*/, "claude-opus-4")
  }
  return model
}

function translateAnthropicMessagesToOpenAI(
  anthropicMessages: Array<AnthropicMessage>,
  system: AnthropicMessagesPayload["system"],
): Array<Message> {
  const systemMessages = handleSystemPrompt(system)

  const otherMessages = anthropicMessages.flatMap((message) => {
    switch (message.role) {
      case "user": {
        return handleUserMessage(message)
      }
      case "assistant": {
        return handleAssistantMessage(message)
      }
      case "system": {
        return handleSystemPrompt(message.content)
      }
      default: {
        throw new AnthropicRequestError("Unsupported message role")
      }
    }
  })

  return [...systemMessages, ...otherMessages]
}

function handleSystemPrompt(
  system: AnthropicMessagesPayload["system"],
): Array<Message> {
  if (!system) {
    return []
  }

  if (typeof system === "string") {
    return [{ role: "system", content: system }]
  } else {
    assertSupportedBlocks(system, SYSTEM_BLOCK_TYPES, "system")
    const systemText = system.map((block) => block.text).join("\n\n")
    return [{ role: "system", content: systemText }]
  }
}

const SYSTEM_BLOCK_TYPES = new Set(["text"])
const USER_BLOCK_TYPES = new Set(["text", "image", "tool_result"])
const TOOL_RESULT_BLOCK_TYPES = new Set(["text", "image"])

/**
 * Copilot's chat/completions only takes text and images. Reject anything
 * else (documents/PDFs, search results, ...) instead of silently dropping it,
 * which would leave the model answering without the content.
 */
function assertSupportedBlocks(
  blocks: ReadonlyArray<{ type: string }>,
  allowed: ReadonlySet<string>,
  where: string,
): void {
  for (const block of blocks) {
    if (!allowed.has(block.type)) {
      throw new AnthropicRequestError(
        `${where}: content block type "${block.type}" is not supported by this endpoint (only ${[...allowed].join(", ")}).`,
      )
    }
  }
}

function handleUserMessage(message: AnthropicUserMessage): Array<Message> {
  const newMessages: Array<Message> = []

  if (Array.isArray(message.content)) {
    assertSupportedBlocks(message.content, USER_BLOCK_TYPES, "messages")
    for (const block of message.content) {
      if (block.type === "tool_result" && Array.isArray(block.content)) {
        assertSupportedBlocks(
          block.content,
          TOOL_RESULT_BLOCK_TYPES,
          "tool_result",
        )
      }
    }
    const toolResultBlocks = message.content.filter(
      (block): block is AnthropicToolResultBlock =>
        block.type === "tool_result",
    )
    const otherBlocks = message.content.filter(
      (block) => block.type !== "tool_result",
    )

    // Tool results must come first to maintain protocol: tool_use -> tool_result -> user
    for (const block of toolResultBlocks) {
      newMessages.push({
        role: "tool",
        tool_call_id: block.tool_use_id,
        content: mapContent(block.content),
      })
    }

    if (otherBlocks.length > 0) {
      newMessages.push({
        role: "user",
        content: mapContent(otherBlocks),
      })
    }
  } else {
    newMessages.push({
      role: "user",
      content: mapContent(message.content),
    })
  }

  return newMessages
}

function handleAssistantMessage(
  message: AnthropicAssistantMessage,
): Array<Message> {
  if (!Array.isArray(message.content)) {
    return [
      {
        role: "assistant",
        content: mapContent(message.content),
      },
    ]
  }

  const toolUseBlocks = message.content.filter(
    (block): block is AnthropicToolUseBlock => block.type === "tool_use",
  )

  const textBlocks = message.content.filter(
    (block): block is AnthropicTextBlock => block.type === "text",
  )

  const reasoning = translateThinkingBlocks(
    message.content.filter(
      (block): block is AnthropicThinkingBlock => block.type === "thinking",
    ),
  )

  return toolUseBlocks.length > 0 ?
      [
        {
          role: "assistant",
          content: textBlocks.map((b) => b.text).join("\n\n") || null,
          tool_calls: toolUseBlocks.map((toolUse) => ({
            id: toolUse.id,
            type: "function",
            function: {
              name: toolUse.name,
              arguments: JSON.stringify(toolUse.input),
            },
          })),
          ...reasoning,
        },
      ]
    : [
        {
          role: "assistant",
          content: mapContent(message.content),
          ...reasoning,
        },
      ]
}

/**
 * Thinking goes back upstream in Copilot's reasoning fields, never as visible
 * text: replayed as text, the model reads its past thinking as things it said
 * to the user. Unsigned thinking is dropped — Copilot only issued signed ones.
 */
function translateThinkingBlocks(
  blocks: Array<AnthropicThinkingBlock>,
): Pick<Message, "reasoning_text" | "reasoning_opaque"> {
  const signature = blocks.findLast((b) => b.signature)?.signature
  if (!signature) return {}
  return {
    reasoning_text: blocks.map((b) => b.thinking).join("\n\n"),
    reasoning_opaque: signature,
  }
}

function mapContent(
  content:
    | string
    | Array<AnthropicUserContentBlock | AnthropicAssistantContentBlock>,
): string | Array<ContentPart> | null {
  if (typeof content === "string") {
    return content
  }
  if (!Array.isArray(content)) {
    return null
  }

  const hasImage = content.some((block) => block.type === "image")
  if (!hasImage) {
    return content
      .filter((block): block is AnthropicTextBlock => block.type === "text")
      .map((block) => block.text)
      .join("\n\n")
  }

  const contentParts: Array<ContentPart> = []
  for (const block of content) {
    switch (block.type) {
      case "text": {
        contentParts.push({ type: "text", text: block.text })

        break
      }
      case "image": {
        contentParts.push({
          type: "image_url",
          image_url: {
            url: `data:${block.source.media_type};base64,${block.source.data}`,
          },
        })

        break
      }
      // No default
    }
  }
  return contentParts
}

function translateAnthropicToolsToOpenAI(
  anthropicTools: Array<AnthropicTool> | undefined,
): Array<Tool> | undefined {
  if (!anthropicTools) {
    return undefined
  }
  return anthropicTools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.input_schema,
    },
  }))
}

function translateAnthropicToolChoiceToOpenAI(
  anthropicToolChoice: AnthropicMessagesPayload["tool_choice"],
): ChatCompletionsPayload["tool_choice"] {
  if (!anthropicToolChoice) {
    return undefined
  }

  switch (anthropicToolChoice.type) {
    case "auto": {
      return "auto"
    }
    case "any": {
      return "required"
    }
    case "tool": {
      if (anthropicToolChoice.name) {
        return {
          type: "function",
          function: { name: anthropicToolChoice.name },
        }
      }
      return undefined
    }
    case "none": {
      return "none"
    }
    default: {
      return undefined
    }
  }
}

// Response translation

export function translateToAnthropic(
  response: ChatCompletionResponse,
): AnthropicResponse {
  // Merge content from all choices
  const allThinkingBlocks: Array<AnthropicThinkingBlock> = []
  const allTextBlocks: Array<AnthropicTextBlock> = []
  const allToolUseBlocks: Array<AnthropicToolUseBlock> = []
  let stopReason: "stop" | "length" | "tool_calls" | "content_filter" | null =
    null // default
  stopReason = response.choices[0]?.finish_reason ?? stopReason

  // Process all choices to extract text and tool use blocks
  for (const choice of response.choices) {
    allThinkingBlocks.push(...getAnthropicThinkingBlocks(choice.message))
    const textBlocks = getAnthropicTextBlocks(choice.message.content)
    const toolUseBlocks = getAnthropicToolUseBlocks(choice.message.tool_calls)

    allTextBlocks.push(...textBlocks)
    allToolUseBlocks.push(...toolUseBlocks)

    // Use the finish_reason from the first choice, or prioritize tool_calls
    if (choice.finish_reason === "tool_calls" || stopReason === "stop") {
      stopReason = choice.finish_reason
    }
  }

  return {
    id: response.id,
    type: "message",
    role: "assistant",
    model: response.model,
    content: [...allThinkingBlocks, ...allTextBlocks, ...allToolUseBlocks],
    stop_reason: mapOpenAIStopReasonToAnthropic(stopReason),
    stop_sequence: null,
    usage: {
      input_tokens:
        (response.usage?.prompt_tokens ?? 0)
        - (response.usage?.prompt_tokens_details?.cached_tokens ?? 0),
      output_tokens: response.usage?.completion_tokens ?? 0,
      ...(response.usage?.prompt_tokens_details?.cached_tokens
        !== undefined && {
        cache_read_input_tokens:
          response.usage.prompt_tokens_details.cached_tokens,
      }),
    },
  }
}

function getAnthropicThinkingBlocks(
  message: ChatCompletionResponse["choices"][number]["message"],
): Array<AnthropicThinkingBlock> {
  if (!message.reasoning_text) return []
  return [
    {
      type: "thinking",
      thinking: message.reasoning_text,
      signature: message.reasoning_opaque ?? "",
    },
  ]
}

function getAnthropicTextBlocks(
  messageContent: Message["content"],
): Array<AnthropicTextBlock> {
  if (typeof messageContent === "string") {
    return [{ type: "text", text: messageContent }]
  }

  if (Array.isArray(messageContent)) {
    return messageContent
      .filter((part): part is TextPart => part.type === "text")
      .map((part) => ({ type: "text", text: part.text }))
  }

  return []
}

function getAnthropicToolUseBlocks(
  toolCalls: Array<ToolCall> | undefined,
): Array<AnthropicToolUseBlock> {
  if (!toolCalls) {
    return []
  }
  return toolCalls.map((toolCall) => ({
    type: "tool_use",
    id: toolCall.id,
    name: toolCall.function.name,
    input: JSON.parse(toolCall.function.arguments) as Record<string, unknown>,
  }))
}
