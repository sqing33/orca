import type {
  PresetAgentModel,
  PresetProviderAgent,
  PresetProviderModel,
  PresetProviderSummary
} from '../../../../../../shared/preset-providers/preset-provider-types'

export const PRESET_AGENT_LABELS: Record<PresetProviderAgent, { key: string; fallback: string }> = {
  'minimax-code': { key: 'settings.agents.presetProviders.agentMcp', fallback: 'MiniMax Code' },
  claude: { key: 'settings.agents.presetProviders.agentClaude', fallback: 'Claude Code' }
}

export function presetProviderModelParam(model: PresetAgentModel): PresetProviderModel {
  return {
    providerId: model.providerId,
    modelId: model.modelId,
    ...(model.name ? { name: model.name } : {}),
    ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
    ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens })
  }
}

export function presetProviderProtocolLabel(provider: PresetProviderSummary): string {
  switch (provider.protocol) {
    case 'anthropic':
      return 'Anthropic Messages'
    case 'openai-chat':
      return 'OpenAI Chat Completions'
    case 'openai-responses':
      return 'OpenAI Responses'
  }
}
