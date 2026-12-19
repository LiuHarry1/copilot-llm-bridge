import { Hono } from "hono"

import { forwardError, openAIErrorBody } from "~/lib/error"
import { modelCapabilities } from "~/lib/image-capabilities"
import { availableModels } from "~/lib/utils"

export const modelRoutes = new Hono()

modelRoutes.get("/", async (c) => {
  try {
    const models = (await availableModels()).map((model) => ({
      id: model.id,
      object: "model",
      type: "model",
      created: 0, // No date available from source
      created_at: new Date(0).toISOString(), // No date available from source
      owned_by: model.vendor,
      display_name: model.name,
    }))

    return c.json({
      object: "list",
      data: models,
      has_more: false,
    })
  } catch (error) {
    return await forwardError(c, error)
  }
})

modelRoutes.get("/:id", async (c) => {
  try {
    const id = c.req.param("id")
    const model = (await availableModels()).find((entry) => entry.id === id)
    if (!model) {
      return c.json(
        openAIErrorBody(404, {
          message: `Model '${id}' is not available.`,
          code: "model_not_found",
          param: "model",
        }),
        404,
      )
    }

    // Preserve upstream metadata, including fields not yet in the local types.
    return c.json({
      ...model,
      capabilities: modelCapabilities(model),
      owned_by: model.vendor,
      display_name: model.name,
    })
  } catch (error) {
    return await forwardError(c, error)
  }
})
