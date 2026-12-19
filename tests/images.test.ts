import { afterEach, beforeEach, expect, mock, test } from "bun:test"

import { state } from "~/lib/state"
import { server } from "~/server"
import { imageTimeoutMs } from "~/services/copilot/create-image"

const originalState = { ...state }
const originalFetch = globalThis.fetch
const originalTimeout = process.env.IMAGE_TIMEOUT_MS
const input = { model: "future-image", prompt: "A blue wing" }
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
)
const result = {
  created: 123,
  data: [{ b64_json: png.toString("base64") }],
  usage: { total_tokens: 7 },
}
const upstream = mock((_url: string, _init: RequestInit) =>
  Promise.resolve(Response.json(result)),
)

beforeEach(() => {
  upstream.mockReset()
  upstream.mockImplementation(() => Promise.resolve(Response.json(result)))
  globalThis.fetch = Object.assign(upstream, {
    preconnect: originalFetch.preconnect,
  }) as typeof fetch
  state.models = {
    object: "list",
    data: [
      {
        id: input.model,
        name: "Future Image",
        object: "model",
        model_picker_enabled: false,
        preview: false,
        vendor: "Example",
        version: "1",
        supported_endpoints: ["/v1/images/generations", "/v1/images/edits"],
        capabilities: {
          type: "image",
          family: "future",
          object: "model_capabilities",
          limits: {},
          supports: {},
          tokenizer: "o200k_base",
        },
      },
    ],
  }
  state.copilotToken = "test-token"
  delete process.env.IMAGE_TIMEOUT_MS
})

afterEach(() => {
  globalThis.fetch = originalFetch
  state.models = originalState.models
  state.copilotToken = originalState.copilotToken
  state.rateLimitSeconds = originalState.rateLimitSeconds
  state.lastRequestTimestamp = originalState.lastRequestTimestamp
  if (originalTimeout === undefined) delete process.env.IMAGE_TIMEOUT_MS
  else process.env.IMAGE_TIMEOUT_MS = originalTimeout
})

function generate(fields: Record<string, unknown> = {}, signal?: AbortSignal) {
  return server.request("/v1/images/generations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...input, ...fields }),
    signal,
  })
}

function formWithImages(count: number) {
  const body = new FormData()
  body.set("model", input.model)
  body.set("prompt", input.prompt)
  body.set("n", "1")
  for (let i = 0; i < count; i++) {
    body.append(count === 1 ? "image" : "image[]", new Blob([png]), "test.png")
  }
  return body
}

test("generation uses the exact catalog model and preserves b64_json and usage", async () => {
  const params = {
    ...input,
    n: 1,
    size: "1024x1024",
    quality: "high",
    output_format: "png",
    background: "transparent",
  }
  const response = await generate(params)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual(result)
  expect(upstream).toHaveBeenCalledTimes(1)
  const [url, init] = upstream.mock.calls[0]
  expect(url).toBe("https://api.githubcopilot.com/v1/images/generations")
  expect(await new Request(url, init).json()).toEqual(params)
  expect(init.redirect).toBe("error")
  expect(new Headers(init.headers).get("authorization")).toBe(
    "Bearer test-token",
  )
})

test("the short generation route only requires model and prompt", async () => {
  const response = await server.request("/images/generations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  })
  expect(response.status).toBe(200)
  expect(upstream.mock.calls[0][1].body).toBe(JSON.stringify(input))
})

for (const count of [1, 2]) {
  test(`multipart edit forwards ${count} reference(s) with a fresh boundary`, async () => {
    const response = await server.request(
      count === 1 ? "/images/edits" : "/v1/images/edits",
      { method: "POST", body: formWithImages(count) },
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(result)
    const [url, init] = upstream.mock.calls[0]
    expect(url).toEndWith("/v1/images/edits")
    expect(new Headers(init.headers).has("content-type")).toBe(false)
    expect(new Request(url, init).headers.get("content-type")).toContain(
      "boundary=",
    )
    const form = init.body as FormData
    const files = form.getAll(count === 1 ? "image" : "image[]")
    expect(files).toHaveLength(count)
    expect(form.get("n")).toBe("1")
    for (const file of files) {
      if (typeof file === "string") throw new Error("Expected a file")
      expect(Buffer.from(await file.arrayBuffer())).toEqual(png)
    }
  })
}

test("invalid or unverified options fail before inference", async () => {
  for (const [param, value] of Object.entries({
    model: "unknown",
    prompt: " ",
    quality: "max",
    output_format: "gif",
    size: "auto",
    background: "invalid",
    n: 2,
    stream: true,
    response_format: "url",
  })) {
    const response = await generate({ [param]: value })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: { type: "invalid_request_error", param },
    })
  }
  expect(
    (await generate({ background: "transparent", output_format: "jpeg" }))
      .status,
  ).toBe(400)
  expect(upstream).not.toHaveBeenCalled()
})

test("model with no matching endpoint is never substituted", async () => {
  const model = state.models?.data[0]
  if (model) model.supported_endpoints = ["/v1/images/edits"]
  expect((await generate()).status).toBe(400)
  expect(upstream).not.toHaveBeenCalled()
})

test("wrong media type and malformed JSON produce OpenAI errors", async () => {
  for (const [type, status] of [
    ["text/plain", 415],
    ["application/json", 400],
  ] as const) {
    const response = await server.request("/images/generations", {
      method: "POST",
      headers: { "content-type": type },
      body: "{",
    })
    expect(response.status).toBe(status)
    expect(await response.json()).toMatchObject({
      error: { type: "invalid_request_error" },
    })
  }
  expect(upstream).not.toHaveBeenCalled()
})

test("edits reject missing, excess, malformed and masked uploads", async () => {
  const bad = formWithImages(0)
  bad.append("image", new Blob(["not a PNG"]), "a.png")
  const masked = formWithImages(1)
  masked.append("mask", new Blob([png]), "mask.png")
  for (const body of [bad, masked, formWithImages(0), formWithImages(3)]) {
    const response = await server.request("/images/edits", {
      method: "POST",
      body,
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: { type: "invalid_request_error" },
    })
  }
  expect(upstream).not.toHaveBeenCalled()
})

test("per-file and whole-body limits reject oversized requests", async () => {
  const body = formWithImages(0)
  body.append(
    "image",
    new Blob([new Uint8Array(10 * 1024 * 1024 + 1)]),
    "large.png",
  )
  const response = await server.request("/images/edits", {
    method: "POST",
    body,
  })
  expect(response.status).toBe(413)
  expect((await generate({ prompt: "x".repeat(270_000) })).status).toBe(413)
  expect(upstream).not.toHaveBeenCalled()
})

test("rate limit prevents billable requests", async () => {
  state.rateLimitSeconds = 60
  state.lastRequestTimestamp = Date.now()
  expect((await generate()).status).toBe(429)
  expect(upstream).not.toHaveBeenCalled()
})

test("preserves upstream errors and does not replay failed requests", async () => {
  upstream.mockResolvedValueOnce(
    Response.json(
      { error: { message: "Denied", code: "policy" } },
      { status: 403 },
    ),
  )
  const denied = await generate()
  expect(denied.status).toBe(403)
  expect(await denied.json()).toMatchObject({
    error: { code: "policy", message: "Denied" },
  })
  upstream.mockRejectedValueOnce(new Error("socket terminated"))
  expect((await generate()).status).toBe(502)
  expect(upstream).toHaveBeenCalledTimes(2)
})

test("the image timeout accepts positive integer milliseconds only", () => {
  expect(imageTimeoutMs()).toBe(180_000)
  process.env.IMAGE_TIMEOUT_MS = "240000"
  expect(imageTimeoutMs()).toBe(240_000)
  for (const value of ["0", "-1", "0.5", "invalid", "2147483648"]) {
    process.env.IMAGE_TIMEOUT_MS = value
    expect(imageTimeoutMs()).toBe(180_000)
  }
})

test("a success response without b64_json is not a valid image result", async () => {
  upstream.mockResolvedValueOnce(Response.json({ created: 123, data: [{}] }))
  const response = await generate()
  expect(response.status).toBe(502)
  expect(upstream).toHaveBeenCalledTimes(1)
})

test("timeout aborts upstream and cancellation does not replay", async () => {
  process.env.IMAGE_TIMEOUT_MS = "20"
  const started = Promise.withResolvers<undefined>()
  upstream.mockImplementation(
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        if (upstream.mock.calls.length === 2) started.resolve(undefined)
        init.signal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        )
      }),
  )
  expect((await generate()).status).toBe(504)
  expect(upstream.mock.calls[0][1].signal?.aborted).toBe(true)
  const client = new AbortController()
  process.env.IMAGE_TIMEOUT_MS = "10000"
  const pending = generate({}, client.signal)
  await started.promise
  client.abort()
  expect((await pending).status).toBe(499)
  expect(upstream.mock.calls[1][1].signal?.aborted).toBe(true)
  expect(upstream).toHaveBeenCalledTimes(2)
})
