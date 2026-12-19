import type { Context } from "hono"

import { z } from "zod"

import { HTTPError, openAIErrorBody } from "~/lib/error"
import {
  imageBackgrounds,
  imageFormats,
  imageQualities,
  imageSizes,
} from "~/lib/image-capabilities"

const imageOptions = z.strictObject({
  model: z.string().trim().min(1),
  prompt: z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0),
  size: z.enum(imageSizes).optional(),
  quality: z.enum(imageQualities).optional(),
  background: z.enum(imageBackgrounds).optional(),
  output_format: z.enum(imageFormats).optional(),
  n: z.literal(1).optional(),
  stream: z.literal(false).optional(),
})

function invalid(message: string, param?: string, status = 400): never {
  const body = openAIErrorBody(status, {
    message,
    param,
    code: status === 413 ? "request_too_large" : "invalid_value",
  })
  throw new HTTPError(message, Response.json(body, { status }))
}

function validateOptions(input: unknown) {
  const result = imageOptions.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    if (issue.code === "unrecognized_keys") {
      invalid("Unsupported image parameter.", issue.keys[0])
    }
    const key = issue.path.at(0)?.toString()
    if (key === "stream") invalid("Streaming images is not supported.", key)
    invalid(`${key ?? "body"}: ${issue.message}`, key)
  }
  const { stream: _stream, ...options } = result.data
  if (
    options.background === "transparent"
    && options.output_format === "jpeg"
  ) {
    invalid("Transparent backgrounds require PNG output.", "background")
  }
  return options
}

export async function parseGeneration(c: Context) {
  requireType(c, "application/json")
  const input = await c.req.json<unknown>().catch(invalidBody)
  const options = validateOptions(input)
  return { model: options.model, body: JSON.stringify(options) }
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

async function checkImage(file: Blob) {
  if (file.size > 10 * 1024 * 1024) {
    invalid("Each image must be at most 10 MiB.", "image", 413)
  }
  const bytes = Buffer.from(await file.arrayBuffer())
  if (!bytes.subarray(0, 8).equals(pngSignature)) {
    invalid("Reference images must be PNG files.", "image")
  }
}

export async function parseEdit(c: Context) {
  requireType(c, "multipart/form-data")
  const form = await c.req.formData().catch(invalidBody)
  const files: Array<Blob> = []
  const fields = new Map<string, string | number | boolean>()
  // eslint-disable-next-line unicorn/no-array-for-each -- Bun types FormData.entries() values as strings, even for files.
  form.forEach((value, key) => {
    if (key === "image" || key === "image[]") {
      if (typeof value === "string") invalid("Expected a PNG upload.", key)
      files.push(value)
      return
    }
    if (typeof value !== "string") invalid("Unsupported file field.", key)
    if (fields.has(key)) invalid("Duplicate image parameter.", key)
    if (key === "n" && value === "1") fields.set(key, 1)
    else if (key === "stream" && value === "false") fields.set(key, false)
    else fields.set(key, value)
  })

  const options = validateOptions(Object.fromEntries(fields))
  if (files.length === 0 || files.length > 2) {
    invalid("Provide one or two PNG reference images.", "image")
  }

  const body = new FormData()
  for (const [key, value] of Object.entries(options)) {
    body.set(key, String(value))
  }
  for (const [index, file] of files.entries()) {
    await checkImage(file)
    body.append(
      files.length === 1 ? "image" : "image[]",
      new Blob([file], { type: "image/png" }),
      `ref${index}.png`,
    )
  }
  return { model: options.model, body }
}

function requireType(c: Context, expected: string) {
  const type = c.req.header("content-type")?.split(";")[0].trim()
  if (type?.toLowerCase() !== expected) {
    invalid(`Expected Content-Type: ${expected}.`, undefined, 415)
  }
}

function invalidBody(error: unknown): never {
  if (error instanceof Error && error.name === "BodyLimitError") {
    invalid("Image request is too large.", undefined, 413)
  }
  invalid("Malformed image request body.")
}
