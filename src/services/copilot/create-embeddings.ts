import { z } from "zod"

import { copilotBaseUrl, copilotHeaders } from "~/lib/api-config"
import { HTTPError, openAIErrorBody } from "~/lib/error"
import { state } from "~/lib/state"
import { fetchUpstream } from "~/lib/upstream"
import { availableModels } from "~/lib/utils"

const text = z.string().refine((value) => value.trim().length > 0)
const requestSchema = z.strictObject({
  model: text,
  input: z.union([text, z.array(text).min(1).max(512)]),
  dimensions: z.int().min(1).max(1536).optional(),
  encoding_format: z.enum(["float", "base64"]).optional(),
})

export type EmbeddingRequest = z.infer<typeof requestSchema>

const responseSchema = z.looseObject({
  model: z.string().optional(),
  data: z
    .array(
      z.object({
        index: z.int().nonnegative(),
        embedding: z.array(z.number()).min(1),
      }),
    )
    .min(1),
  usage: z.looseObject({
    prompt_tokens: z.int().nonnegative(),
    total_tokens: z.int().nonnegative(),
  }),
})

function invalid(
  message: string,
  param?: string,
  code = "invalid_value",
): never {
  const body = openAIErrorBody(400, { message, param, code })
  throw new HTTPError(message, Response.json(body, { status: 400 }))
}

export async function validateEmbeddingRequest(payload: unknown) {
  const parsed = requestSchema.safeParse(payload)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    if (issue.code === "unrecognized_keys") {
      invalid("Unsupported embedding parameter.", issue.keys[0])
    }
    const param = issue.path.at(0)?.toString()
    if (param === "input") {
      invalid("Expected a non-blank string or 1–512 non-blank strings.", param)
    }
    invalid(`${param ?? "body"}: ${issue.message}`, param)
  }

  const { model, input, dimensions } = parsed.data
  const entry = (await availableModels()).find((item) => item.id === model)
  // A different model, even one with the same dimensions, changes the vector space.
  if (entry?.capabilities.type !== "embeddings") {
    invalid(
      "Use an exact embedding model ID from /v1/models.",
      "model",
      "model_not_supported",
    )
  }
  const maxInputs = entry.capabilities.limits?.max_inputs
  if (
    maxInputs !== undefined
    && Array.isArray(input)
    && input.length > maxInputs
  ) {
    invalid(`This model accepts at most ${maxInputs} inputs.`, "input")
  }
  // An absent flag is not a refusal: Ada accepts dimensions without declaring it.
  if (
    dimensions !== undefined
    && entry.capabilities.supports.dimensions === false
  ) {
    invalid("This model does not support custom dimensions.", "dimensions")
  }
  return parsed.data
}

function encodeBase64(vector: Array<number>) {
  const bytes = Buffer.alloc(vector.length * 4)
  for (const [index, value] of vector.entries()) {
    bytes.writeFloatLE(value, index * 4)
  }
  return bytes.toString("base64")
}

export async function createEmbeddings(
  payload: EmbeddingRequest,
  signal?: AbortSignal,
) {
  if (!state.copilotToken) throw new Error("Copilot token not found")
  const { model, dimensions, encoding_format } = payload
  const input = Array.isArray(payload.input) ? payload.input : [payload.input]
  // Copilot always sends floats, even when asked for base64. Encode locally.
  const response = await fetchUpstream(`${copilotBaseUrl(state)}/embeddings`, {
    method: "POST",
    headers: copilotHeaders(state),
    body: JSON.stringify({ model, input, dimensions }),
    signal,
    retries: 0,
    redirect: "error",
  })
  if (!response.ok)
    throw new HTTPError("Copilot embeddings request failed", response)

  const result = responseSchema.parse(await response.json())
  const rows = result.data.sort((a, b) => a.index - b.index)
  const width = dimensions ?? rows[0].embedding.length
  if (
    (result.model !== undefined && result.model !== model)
    || rows.length !== input.length
    || rows.some((row, i) => row.index !== i || row.embedding.length !== width)
  ) {
    throw new Error("Unexpected embedding model, indices or dimensions")
  }
  return {
    ...result,
    object: "list",
    model,
    data: rows.map(({ index, embedding }) => ({
      object: "embedding",
      index,
      embedding:
        encoding_format === "base64" ? encodeBase64(embedding) : embedding,
    })),
  }
}
