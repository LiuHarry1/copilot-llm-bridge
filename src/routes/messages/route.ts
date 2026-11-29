import { Hono } from "hono"

import { handleCountTokens } from "./count-tokens-handler"
import { forwardAnthropicError } from "./errors"
import { handleCompletion } from "./handler"

export const messageRoutes = new Hono()

messageRoutes.post("/", async (c) => {
  try {
    return await handleCompletion(c)
  } catch (error) {
    return await forwardAnthropicError(c, error)
  }
})

messageRoutes.post("/count_tokens", async (c) => {
  try {
    return await handleCountTokens(c)
  } catch (error) {
    return await forwardAnthropicError(c, error)
  }
})
