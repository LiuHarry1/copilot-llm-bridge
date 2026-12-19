import type { ServerRequest } from "srvx"

import { Hono, type Context } from "hono"
import { bodyLimit } from "hono/body-limit"

import { awaitApproval } from "~/lib/approval"
import { forwardError, HTTPError, openAIErrorBody } from "~/lib/error"
import { imageEndpoints } from "~/lib/image-capabilities"
import { checkRateLimit } from "~/lib/rate-limit"
import { state } from "~/lib/state"
import { availableModels } from "~/lib/utils"
import { createImage, imageTimeoutMs } from "~/services/copilot/create-image"

import { parseEdit, parseGeneration } from "./validation"

type ImageEnv = { Variables: { originalRequest: ServerRequest } }
export const imageRoutes = new Hono<ImageEnv>()

// bodyLimit wraps chunked uploads in a new Request without srvx's runtime.
imageRoutes.use(async (c, next) => {
  c.set("originalRequest", c.req.raw)
  await next()
})

function limit(maxSize: number) {
  return bodyLimit({
    maxSize,
    onError: (c) =>
      c.json(
        openAIErrorBody(413, {
          message: "Image request is too large.",
          code: "request_too_large",
        }),
        413,
      ),
  })
}

imageRoutes.post("/generations", limit(256 * 1024), (c) =>
  handleImage(c, "generations"),
)

imageRoutes.post("/edits", limit(21 * 1024 * 1024), (c) =>
  handleImage(c, "edits"),
)

async function handleImage(
  c: Context<ImageEnv>,
  operation: keyof typeof imageEndpoints,
) {
  const request = c.get("originalRequest")
  let timeout: AbortSignal | undefined
  try {
    const parse = operation === "generations" ? parseGeneration : parseEdit
    const { model, body } = await parse(c)
    const entry = (await availableModels()).find((item) => item.id === model)
    if (!entry?.supported_endpoints?.includes(imageEndpoints[operation])) {
      return c.json(
        openAIErrorBody(400, {
          message: `Model does not advertise ${imageEndpoints[operation]}.`,
          code: "model_not_supported",
          param: "model",
        }),
        400,
      )
    }

    // Bun's idle timeout is shorter than a non-streaming image request.
    request.runtime?.bun?.server.timeout(request, 0)
    await checkRateLimit(state)
    if (state.manualApprove) await awaitApproval()
    request.signal.throwIfAborted()
    timeout = AbortSignal.timeout(imageTimeoutMs())
    const signal = AbortSignal.any([request.signal, timeout])
    return c.json(await createImage(operation, body, signal))
  } catch (error) {
    if (request.signal.aborted) {
      return Response.json(
        openAIErrorBody(499, { message: "Image request cancelled." }),
        { status: 499 },
      )
    }
    if (timeout?.aborted) {
      return c.json(
        openAIErrorBody(504, { message: "Copilot image request timed out." }),
        504,
      )
    }
    if (error instanceof HTTPError) {
      return await forwardError(c, error, { logDetails: false })
    }
    return c.json(
      openAIErrorBody(502, { message: "Failed to receive a Copilot image." }),
      502,
    )
  }
}
