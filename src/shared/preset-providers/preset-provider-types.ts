// Orca-owned model providers. Nothing here is written into an agent's native configuration.

export const PRESET_PROVIDER_PROTOCOLS = ['anthropic', 'openai-chat', 'openai-responses'] as const

export type PresetProviderProtocol = (typeof PRESET_PROVIDER_PROTOCOLS)[number]

export const PRESET_PROVIDER_AGENTS = ['minimax-code', 'claude'] as const

export type PresetProviderAgent = (typeof PRESET_PROVIDER_AGENTS)[number]

export type PresetProviderSummary = {
  id: string
  name: string
  protocol: PresetProviderProtocol
  baseUrl: string
  apiKeyField?: string
  headers?: Record<string, string>
  enabled: boolean
  hasApiKey: boolean
  createdAt: string
  updatedAt: string
}

export type PresetProviderModel = {
  providerId: string
  modelId: string
  name?: string
  contextWindow?: number
  maxOutputTokens?: number
}

export type PresetAgentModel = PresetProviderModel & {
  /** Stable picker identity; never sent to an upstream as its model id. */
  slug: string
}

export type PresetProviderBinding = {
  provider: PresetProviderSummary
  model: PresetAgentModel
  /** Resolved on the host only; never crosses RPC. */
  apiKey: string | undefined
}

export type PresetProviderState = {
  providers: PresetProviderSummary[]
  agentModels: Record<PresetProviderAgent, PresetAgentModel[]>
  claudeSubagentModel: PresetAgentModel | null
  /** Claude Code's reasoning level for its native subagents; absent leaves the CLI's own default. */
  claudeSubagentEffort: PresetClaudeEffort | null
}

/** The reasoning levels Claude Code accepts for a subagent. */
export const PRESET_CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export type PresetClaudeEffort = (typeof PRESET_CLAUDE_EFFORTS)[number]

/** Claude Code only speaks the Anthropic wire protocol to a custom endpoint. */
export function presetProviderClaudeSupported(protocol: PresetProviderProtocol): boolean {
  return protocol === 'anthropic'
}

export const PRESET_PROVIDER_MODEL_SLUG_PREFIX = 'orca/'

export function presetProviderModelSlug(providerId: string, modelId: string): string {
  return `${PRESET_PROVIDER_MODEL_SLUG_PREFIX}${providerId}/${modelId}`
}

export function parsePresetProviderModelSlug(
  value: string
): { providerId: string; modelId: string } | undefined {
  if (!value.startsWith(PRESET_PROVIDER_MODEL_SLUG_PREFIX)) {
    return undefined
  }
  const rest = value.slice(PRESET_PROVIDER_MODEL_SLUG_PREFIX.length)
  const separator = rest.indexOf('/')
  if (separator <= 0 || separator === rest.length - 1) {
    return undefined
  }
  return { providerId: rest.slice(0, separator), modelId: rest.slice(separator + 1) }
}

/** The `custom_provider` key an Orca-owned MiniMax Code data directory carries. */
export function presetProviderMcodeId(providerId: string): string {
  return `orca-preset-${providerId}`
}

export function presetProviderMcodeApi(
  protocol: PresetProviderProtocol
): 'anthropic-messages' | 'openai-completions' | 'openai-responses' {
  switch (protocol) {
    case 'anthropic':
      return 'anthropic-messages'
    case 'openai-chat':
      return 'openai-completions'
    case 'openai-responses':
      return 'openai-responses'
  }
}

export function presetProviderDefaultKeyField(protocol: PresetProviderProtocol): string {
  return protocol === 'anthropic' ? 'ANTHROPIC_AUTH_TOKEN' : 'OPENAI_API_KEY'
}
