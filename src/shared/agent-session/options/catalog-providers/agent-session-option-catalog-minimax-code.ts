import type { AgentSessionOptionCatalog, CatalogOption } from './agent-session-option-catalog-types'

// `/models/list` lists `effort_options` per model; these are the levels MiniMax Code returns.
const MINIMAX_EFFORT_CHOICES = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra High' },
  { value: 'max', label: 'Max' },
  { value: 'default', label: 'Default' }
]

const MINIMAX_EFFORT: CatalogOption = {
  id: 'effort',
  label: 'Reasoning effort',
  category: 'thought_level',
  kind: { type: 'select', choices: MINIMAX_EFFORT_CHOICES, defaultValue: 'default' },
  apply: {}
}

// MiniMax Code's model choice only reaches its structured chat (app-server turn body), not a CLI launch.
export const MINIMAX_CODE_SESSION_OPTION_CATALOG: AgentSessionOptionCatalog = {
  models: [],
  modelApply: {},
  structuredModelChoice: true,
  unknownModelOptions: [MINIMAX_EFFORT],
  exposesOptionsWithoutModel: true
}
