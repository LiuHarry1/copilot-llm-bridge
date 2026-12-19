import { afterAll, beforeAll, expect, test } from "bun:test"

import { state } from "~/lib/state"
import { server } from "~/server"

const previousModels = state.models
const model = {
  id: "test-image",
  name: "Test Image",
  vendor: "Test",
  object: "model",
  version: "1",
  model_picker_enabled: false,
  preview: false,
  capabilities: {
    family: "test-image",
    limits: { max_prompt_tokens: 32000 },
    object: "model_capabilities",
    supports: {},
    tokenizer: "o200k_base",
    type: "image",
  },
  supported_endpoints: ["/v1/images/generations", "/v1/images/edits"],
  policy: { state: "enabled", terms: "test" },
  extra_catalog_field: true,
}

beforeAll(() => {
  state.models = { object: "list", data: [model] }
})

afterAll(() => {
  state.models = previousModels
})

for (const path of ["/models", "/v1/models"]) {
  test(`${path} keeps the list compact and derives image features from endpoints`, async () => {
    const detail = await server.request(`${path}/${model.id}`)
    expect(detail.status).toBe(200)
    expect(await detail.json()).toEqual({
      ...model,
      capabilities: {
        ...model.capabilities,
        supports: { image_generation: true, image_editing: true },
      },
      owned_by: model.vendor,
      display_name: model.name,
    })

    const list = await server.request(path)
    expect(await list.json()).toEqual({
      object: "list",
      has_more: false,
      data: [
        {
          id: model.id,
          display_name: model.name,
          owned_by: model.vendor,
          object: "model",
          type: "model",
          created: 0,
          created_at: "1970-01-01T00:00:00.000Z",
        },
      ],
    })
  })
}

test("model details don't infer editing or modalities from generation", async () => {
  const generationOnly = {
    ...model,
    id: "generation-only",
    supported_endpoints: ["/v1/images/generations"],
  }
  state.models?.data.push(generationOnly)
  const detail = await server.request("/v1/models/generation-only")
  const result = (await detail.json()) as typeof model
  expect(result.capabilities).toEqual({
    ...model.capabilities,
    supports: { image_generation: true },
  })
})

test("missing models return an OpenAI error", async () => {
  const response = await server.request("/v1/models/unknown")
  expect(response.status).toBe(404)
  expect(await response.json()).toMatchObject({
    error: {
      type: "not_found_error",
      code: "model_not_found",
      param: "model",
    },
  })
})
