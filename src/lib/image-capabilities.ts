import type { Model } from "~/services/copilot/get-models"

export const imageEndpoints = {
  generations: "/v1/images/generations",
  edits: "/v1/images/edits",
} as const

// Verified proxy options, not a claim about every upstream model's limits.
export const imageSizes = ["1024x1024", "1280x720", "1536x1024"] as const
export const imageQualities = ["low", "medium", "high"] as const
export const imageFormats = ["png", "jpeg"] as const
export const imageBackgrounds = ["opaque", "transparent"] as const

export function modelCapabilities(model: Model) {
  const { capabilities, supported_endpoints: endpoints } = model
  const generation = endpoints?.includes(imageEndpoints.generations)
  const editing = endpoints?.includes(imageEndpoints.edits)
  if (!generation && !editing) return capabilities

  return {
    ...capabilities,
    supports: {
      ...(generation && { image_generation: true }),
      ...(editing && { image_editing: true }),
      ...capabilities.supports,
    },
  }
}
