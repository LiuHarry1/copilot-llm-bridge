import { afterEach, beforeEach, expect, mock, test } from "bun:test"

import type { Model } from "~/services/copilot/get-models"

import { state } from "~/lib/state"
import { server } from "~/server"
import { createEmbeddings } from "~/services/copilot/create-embeddings"

function embeddingModel(overrides: Partial<Model> = {}): Model {
  return {
    capabilities: {
      family: "text-embedding",
      limits: {},
      object: "model.capabilities",
      supports: {},
      tokenizer: "o200k_base",
      type: "embeddings",
      ...overrides.capabilities,
    },
    id: "text-embedding-3-small",
    model_picker_enabled: true,
    name: "Text Embedding 3 Small",
    object: "model",
    preview: false,
    vendor: "OpenAI",
    version: "1",
    ...overrides,
  }
}

const originalFetch = globalThis.fetch
const initial = { ...state }
const originalTimeout = process.env.EMBEDDING_TIMEOUT_MS
const model = "text-embedding-3-small"
const usage = { prompt_tokens: 3, total_tokens: 3 }
const first = { index: 0, embedding: [1, -0.5] }
const second = { index: 1, embedding: [0.1, 0.2] }
const fetchMock = mock((_url: string, _init: RequestInit) =>
  Promise.resolve(Response.json({ data: [first], usage })),
)

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(() =>
    Promise.resolve(Response.json({ data: [first], usage })),
  )
  globalThis.fetch = Object.assign(fetchMock, {
    preconnect: originalFetch.preconnect,
  }) as typeof fetch
  state.copilotToken = "test-token"
  state.models = { object: "list", data: [embeddingModel()] }
  delete process.env.EMBEDDING_TIMEOUT_MS
})

afterEach(() => {
  globalThis.fetch = originalFetch
  state.copilotToken = initial.copilotToken
  state.models = initial.models
  state.rateLimitSeconds = initial.rateLimitSeconds
  state.lastRequestTimestamp = initial.lastRequestTimestamp
  if (originalTimeout === undefined) delete process.env.EMBEDDING_TIMEOUT_MS
  else process.env.EMBEDDING_TIMEOUT_MS = originalTimeout
})

function request(fields: Record<string, unknown>, signal?: AbortSignal) {
  return server.request("/v1/embeddings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, input: "测试", ...fields }),
    signal,
  })
}

test("forwards catalog embedding model id unchanged and wraps string input", async () => {
  for (const modelId of [
    "text-embedding-3-small",
    "openai/text-embedding-3-small",
  ] as const) {
    fetchMock.mockClear()
    state.models = {
      object: "list",
      data: [embeddingModel({ id: modelId })],
    }

    const response = await request({ model: modelId, input: "how are you" })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      object: "list",
      model: modelId,
      data: [{ ...first, object: "embedding" }],
      usage,
    })

    expect(fetchMock).toHaveBeenCalled()
    const opts = fetchMock.mock.calls[0][1] as { body: string }
    const body = JSON.parse(opts.body) as {
      model: string
      input: Array<string>
    }
    expect(body.model).toBe(modelId)
    expect(body.input).toEqual(["how are you"])
  }
})

test("passes through array input and dimensions and returns input order", async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ data: [second, first], usage }),
  )
  const result = await createEmbeddings({
    model,
    input: ["a", "b"],
    dimensions: 2,
    encoding_format: "float",
  })
  const [url, options] = fetchMock.mock.calls[0]
  expect(url).toEndWith("/embeddings")
  expect(await new Request(url, options).json()).toEqual({
    model,
    input: ["a", "b"],
    dimensions: 2,
  })
  expect(result.data.map((row) => row.embedding)).toEqual([
    first.embedding,
    second.embedding,
  ])
})

test("short alias encodes floats as little-endian float32 for OpenAI SDKs", async () => {
  const response = await server.request("/embeddings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      input: "hello",
      dimensions: 2,
      encoding_format: "base64",
    }),
  })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    model,
    data: [{ index: 0, object: "embedding", embedding: "AACAPwAAAL8=" }],
  })
})

test("unsupported IDs and invalid requests never fall back or invoke Copilot", async () => {
  const chat = embeddingModel({ id: "chat-model" })
  chat.capabilities.type = "chat"
  state.models?.data.push(chat)
  for (const [param, value] of [
    ["model", "text-embedding-3-large"],
    ["model", "openai/text-embedding-3-small"],
    ["model", "chat-model"],
    ["input", "   "],
    ["input", []],
    ["input", ["a", ""]],
    ["input", [1, 2]],
    ["input", Array.from({ length: 513 }, () => "x")],
    ["dimensions", 0],
    ["dimensions", 1537],
    ["dimensions", 1.5],
    ["encoding_format", "binary"],
    ["unexpected", true],
  ] as const) {
    const res = await request({ [param]: value })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({
      error: { type: "invalid_request_error", param },
    })
  }
  expect(fetchMock).not.toHaveBeenCalled()
})

test("honors explicit limits and accepts omitted limits", async () => {
  const entry = embeddingModel()
  state.models = { object: "list", data: [entry] }
  entry.capabilities.limits = { max_inputs: 1 }
  entry.capabilities.supports.dimensions = false
  expect((await request({ input: ["a", "b"] })).status).toBe(400)
  expect((await request({ dimensions: 2 })).status).toBe(400)
  expect(fetchMock).not.toHaveBeenCalled()
  delete entry.capabilities.limits
  entry.capabilities.supports.dimensions = true
  expect((await request({ dimensions: 2 })).status).toBe(200)
})

test("does not send malformed JSON or rate limited requests upstream", async () => {
  const bad = await server.request("/embeddings", { method: "POST", body: "{" })
  expect(bad.status).toBe(400)
  state.rateLimitSeconds = 60
  state.lastRequestTimestamp = Date.now()
  expect((await request({})).status).toBe(429)
  expect(fetchMock).not.toHaveBeenCalled()
})

test("rejects mismatched vector shapes, models and indices", async () => {
  for (const data of [
    [first],
    [first, first],
    [first, { index: 1, embedding: [1] }],
    [first, { index: 1, embedding: [null, 1] }],
  ]) {
    fetchMock.mockResolvedValueOnce(Response.json({ data, usage }))
    expect((await request({ input: ["a", "b"] })).status).toBe(502)
  }
  expect((await request({ dimensions: 512 })).status).toBe(502)
  fetchMock.mockResolvedValueOnce(
    Response.json({ model: "different", data: [first], usage }),
  )
  expect((await request({})).status).toBe(502)
})

test("returns upstream errors in OpenAI format without a retry", async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ error: { message: "Not allowed" } }, { status: 403 }),
  )
  const res = await request({})
  expect(res.status).toBe(403)
  expect(await res.json()).toMatchObject({
    error: { type: "permission_error", message: "Not allowed" },
  })
  fetchMock.mockRejectedValueOnce(new Error("socket terminated"))
  expect((await request({})).status).toBe(502)
  expect(fetchMock).toHaveBeenCalledTimes(2)
})

test("aborts upstream on timeout or client disconnect", async () => {
  const started = Promise.withResolvers<undefined>()
  fetchMock.mockImplementation(
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        )
        if (fetchMock.mock.calls.length === 2) started.resolve(undefined)
      }),
  )
  process.env.EMBEDDING_TIMEOUT_MS = "25"
  expect((await request({})).status).toBe(504)
  process.env.EMBEDDING_TIMEOUT_MS = "5000"
  const client = new AbortController()
  const pending = request({}, client.signal)
  await started.promise
  client.abort()
  expect((await pending).status).toBe(499)
  expect(fetchMock.mock.calls.every(([, init]) => init.signal?.aborted)).toBe(
    true,
  )
})
