export type McodeModelSlugRoute = {
  provider_id?: string
  model_id: string
  variant?: string
}

/** Splits a `model:variant@provider` picker slug into route fields. */
export function parseMinimaxModelSlug(slug: string): McodeModelSlugRoute {
  const channelAt = slug.lastIndexOf('@')
  const providerId = channelAt === -1 ? undefined : slug.slice(channelAt + 1)
  const rest = channelAt === -1 ? slug : slug.slice(0, channelAt)
  const variantAt = rest.indexOf(':')
  const modelId = variantAt === -1 ? rest : rest.slice(0, variantAt)
  const variant = variantAt === -1 ? undefined : rest.slice(variantAt + 1)
  return {
    ...(providerId === undefined || providerId.length === 0 ? {} : { provider_id: providerId }),
    model_id: modelId,
    ...(variant === undefined || variant.length === 0 ? {} : { variant })
  }
}
