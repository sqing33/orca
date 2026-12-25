import type { AgentSessionOptionsResult } from '../../../shared/agent-session/options/protocol/agent-session-options-result'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type { AgentModelCatalogLiveListing } from '../../native-chat/agent-model-catalog/agent-model-catalog-entry'
import { AgentSessionOptionRejectedError } from '../../native-chat/agent-session-wire/options/structured-agent-session-option-error'
import type { McodePermissionMode } from './mcode-structured-session-state'

type McodeOptionsState = {
  options: Map<string, string>
  selectedModel: string | undefined
  permissionMode: McodePermissionMode | undefined
  models: AgentSessionModelOption[]
}

export function mcodeReportedOptions(s: McodeOptionsState): AgentSessionOptionsResult['current'] {
  const model = s.options.get('model') ?? s.selectedModel
  const effort = s.options.get('effort')
  return {
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(model ? { confirmed: ['model', ...(effort ? ['effort'] : [])] } : {}),
    ...(s.permissionMode === 'ask' || s.permissionMode === 'full-access'
      ? { reportedPermissionMode: s.permissionMode }
      : {})
  }
}

export function mcodeLiveOptions(
  s: McodeOptionsState
): AgentSessionOptionsResult & { catalogListing?: AgentModelCatalogLiveListing } {
  return {
    models: s.models,
    ...(s.models.length > 0 ? { listedModelIds: s.models.map((model) => model.id) } : {}),
    current: mcodeReportedOptions(s),
    acceptsImages: true,
    steering: 'queue',
    ...(s.models.length > 0 ? { catalogListing: { models: s.models } } : {})
  }
}

export async function setMcodeSessionOption(
  s: McodeOptionsState,
  key: string,
  value: string
): Promise<Readonly<Record<string, string>>> {
  if (key !== 'model' && key !== 'effort') {
    throw new AgentSessionOptionRejectedError(new Error(`minimax-code has no option named ${key}`))
  }
  if (
    key === 'model' &&
    value.trim().length > 0 &&
    value !== 'default' &&
    s.models.length > 0 &&
    !s.models.some((model) => model.id === value)
  ) {
    throw new AgentSessionOptionRejectedError(new Error(`Unknown MiniMax Code model: ${value}`))
  }
  if (key === 'effort' && value.trim().length > 0) {
    const model = s.options.get('model') ?? s.selectedModel
    const row = s.models.find((entry) => entry.id === model)
    if (row && row.efforts.length > 0 && !row.efforts.some((effort) => effort.value === value)) {
      throw new AgentSessionOptionRejectedError(
        new Error(`Unsupported effort for ${model}: ${value}`)
      )
    }
  }
  if (value.length === 0) {
    s.options.delete(key)
  } else {
    s.options.set(key, value)
  }
  return Object.fromEntries(s.options)
}
