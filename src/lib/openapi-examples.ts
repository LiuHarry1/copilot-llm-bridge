/** Shown in Swagger UI; replace with an `id` from `GET /v1/models`. */
const swaggerModelPlaceholder = "<paste model id from GET /v1/models>"

export const responsesRequestExample = {
  model: swaggerModelPlaceholder,
  input: "Your prompt here",
}

export const chatCompletionsRequestExample = {
  model: swaggerModelPlaceholder,
  messages: [{ role: "user", content: "Your prompt here" }],
}

export const embeddingsRequestExample = {
  model: "text-embedding-3-small",
  input: ["How do I reset my password?", "I forgot my login credentials."],
  dimensions: 512,
  encoding_format: "float",
}

export const anthropicMessagesRequestExample = {
  model: swaggerModelPlaceholder,
  max_tokens: 1024,
  messages: [{ role: "user", content: "Your prompt here" }],
}
