import { z } from "zod"

import { copilotBaseUrl, copilotHeaders } from "~/lib/api-config"
import { HTTPError } from "~/lib/error"
import { imageEndpoints } from "~/lib/image-capabilities"
import { state } from "~/lib/state"
import { fetchUpstream } from "~/lib/upstream"

const imageResponse = z.looseObject({
  created: z.number(),
  data: z.array(z.looseObject({ b64_json: z.string().min(1) })).min(1),
})

export function imageTimeoutMs() {
  const ms = Number(process.env.IMAGE_TIMEOUT_MS)
  return Number.isInteger(ms) && ms > 0 && ms <= 2_147_483_647 ? ms : 180_000
}

export async function createImage(
  operation: keyof typeof imageEndpoints,
  body: string | FormData,
  signal: AbortSignal,
) {
  const headers = copilotHeaders(state)
  // Let fetch generate a boundary that matches the serialized form.
  if (body instanceof FormData) delete headers["content-type"]

  const response = await fetchUpstream(
    `${copilotBaseUrl(state)}${imageEndpoints[operation]}`,
    {
      method: "POST",
      headers,
      body,
      signal,
      // Replaying a POST could charge a second image to the account.
      retries: 0,
      redirect: "error",
    },
  )
  if (!response.ok)
    throw new HTTPError("Copilot image request failed", response)
  return imageResponse.parse(await response.json())
}
