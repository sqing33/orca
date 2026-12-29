const CUSTOM_PROVIDER_PREFIX = 'custom_provider:'

/** Provider/channel short name for a MiniMax Code model id, e.g. `custom_provider:nas-mmx/x` → `nas-mmx`. */
export function mcodeChannelShortName(modelId: string | undefined): string | undefined {
  if (!modelId) {
    return undefined
  }
  const slash = modelId.indexOf('/')
  if (slash <= 0) {
    return undefined
  }
  const providerId = modelId.slice(0, slash)
  if (providerId.toLowerCase().startsWith(CUSTOM_PROVIDER_PREFIX)) {
    return providerId.slice(CUSTOM_PROVIDER_PREFIX.length) || undefined
  }
  return providerId === 'minimax' ? 'MiniMax' : providerId || undefined
}

/** Model-only display name for MiniMax Code: no channel prefix/parentheses, hyphenless, capitalized words. */
export function mcodeModelDisplayName(labelOrId: string): string {
  let text = labelOrId
    .trim()
    .replace(/\s*\(custom_provider:[^)]*\)\s*$/i, '')
    .trim()
  if (text.toLowerCase().startsWith(CUSTOM_PROVIDER_PREFIX)) {
    const rest = text.slice(CUSTOM_PROVIDER_PREFIX.length)
    const sep = rest.search(/[/\s]/)
    text = (sep >= 0 ? rest.slice(sep + 1) : rest).trim()
  } else if (text.startsWith('minimax/')) {
    text = text.slice('minimax/'.length)
  }
  return text
    .split('-')
    .map((part) => (part ? `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}` : ''))
    .filter(Boolean)
    .join(' ')
}
