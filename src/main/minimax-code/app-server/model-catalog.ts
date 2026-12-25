// MiniMax Code model rows: slug identity, picker rows, and the route a turn sends.

import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type { AgentSessionOptionChoice } from '../../../shared/agent-session/agent-session-wire'
import {
  MCODE_DEFAULT_AGENT,
  McodeAgentsSchema,
  McodeModelsSchema,
  type McodeModel
} from './protocol'
import type { McodeRequester } from './connection'

export const MINIMAX_DEFAULT_MODEL_SLUG = 'default'

export type McodeModelRoute = {
  provider_id?: string
  model_id: string
  variant?: string
  thinking?: { effort: string }
  context_limit?: number
}

const EFFORT_LABELS: Readonly<Record<string, string>> = {
  default: 'Default',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max',
  on: 'On',
  off: 'Off'
}

export function minimaxEffortLabel(effort: string): string {
  return EFFORT_LABELS[effort] ?? `${effort.charAt(0).toUpperCase()}${effort.slice(1)}`
}

/** One row per (channel, model, variant). `model_id` repeats across channels, so the channel joins it. */
export function minimaxModelSlug(
  model: Pick<McodeModel, 'model_id' | 'variant' | 'provider_id'>
): string {
  const variant = model.variant
  const base =
    variant === undefined || variant.length === 0 ? model.model_id : `${model.model_id}:${variant}`
  return model.provider_id === undefined || model.provider_id.length === 0
    ? base
    : `${base}@${model.provider_id}`
}

/** `thinking` is the default variant for most MiniMax Code rows, so it adds nothing but noise. */
function minimaxShowsVariant(model: McodeModel): boolean {
  const variant = model.variant
  if (variant === undefined || variant.length === 0) {
    return false
  }
  if (variant.toLowerCase() === 'thinking') {
    return false
  }
  return !/-thinking$/i.test(model.model_id)
}

export function minimaxModelName(model: McodeModel): string {
  const variant = model.variant
  const rawName = model.display_name ?? model.model_id
  const displayName = minimaxShowsVariant(model) ? rawName : rawName.replace(/-thinking$/i, '')
  const withVariant =
    variant === undefined || variant.length === 0 || !minimaxShowsVariant(model)
      ? displayName
      : `${displayName} (${variant})`
  const provider = model.provider_name?.trim()
  return provider ? `${withVariant} · ${provider}` : withVariant
}

function minimaxModelChannel(model: McodeModel): AgentSessionModelOption['channel'] {
  const id = model.provider_id?.trim() || model.provider_name?.trim()
  if (id === undefined || id.length === 0) {
    return undefined
  }
  const label = model.provider_name?.trim() || model.provider_id?.trim()
  return {
    id,
    ...(label ? { label } : {})
  }
}

/** Splits a picker slug back into the fields `POST /session/:id/message` expects. */
export function parseMinimaxModelSlug(slug: string): McodeModelRoute {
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

/** The `model` body a turn sends, or undefined when the app-server should pick. */
export function minimaxModelRoute(
  selection: { model?: string; effort?: string } | undefined
): McodeModelRoute | undefined {
  const slug = selection?.model?.trim()
  if (slug === undefined || slug.length === 0 || slug === MINIMAX_DEFAULT_MODEL_SLUG) {
    return undefined
  }
  const effort = selection?.effort?.trim()
  return {
    ...parseMinimaxModelSlug(slug),
    ...(effort === undefined || effort.length === 0 ? {} : { thinking: { effort } })
  }
}

function effortChoices(model: McodeModel): AgentSessionOptionChoice[] {
  if (model.effort_options) {
    return model.effort_options.map((effort) => ({
      value: effort,
      label: minimaxEffortLabel(effort)
    }))
  }
  if (model.thinking_config?.mode === 'switchable') {
    return ['off', 'on'].map((effort) => ({ value: effort, label: minimaxEffortLabel(effort) }))
  }
  return []
}

function modelDefaultEffort(model: McodeModel): string | undefined {
  if (model.default_effort) {
    return model.default_effort
  }
  if (model.thinking_config?.mode === 'switchable') {
    return model.thinking_config.default_value === 'false' ? 'off' : 'on'
  }
  return undefined
}

export function minimaxModelOptions(models: readonly McodeModel[]): AgentSessionModelOption[] {
  return models
    .filter((model) => model.enabled !== false)
    .map((model) => {
      const id = minimaxModelSlug(model)
      const defaultEffort = modelDefaultEffort(model)
      const channel = minimaxModelChannel(model)
      const channelId = channel?.id
      const channelLabel = channel?.label ?? channel?.id
      const effortsKnown =
        model.effort_options !== undefined || model.thinking_config?.mode === 'switchable'
      return {
        id,
        ...(channel ? { channel } : {}),
        label: minimaxModelName(model),
        ...(model.context_limit !== undefined
          ? { description: `Context window: ${formatContextWindow(model.context_limit)}` }
          : {}),
        ...(channelId ? { channelId, channelLabel: channelLabel ?? channelId } : {}),
        isDefault: model.selected === true,
        ...(defaultEffort ? { defaultEffort } : {}),
        efforts: effortChoices(model),
        ...(!effortsKnown ? { effortsKnown: false as const } : {})
      }
    })
}

function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`
  }
  return `${Math.round(tokens / 1000)}K`
}

export async function readMcodeModels(
  requester: McodeRequester,
  options: { timeoutMs?: number | null } = {}
): Promise<McodeModel[]> {
  const raw = await requester.call({
    method: 'GET',
    path: '/models/list',
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs })
  })
  const parsed = McodeModelsSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error('MiniMax Code returned an unreadable model list')
  }
  return parsed.data.models
}

export async function readMcodeModelsOptions(
  requester: McodeRequester,
  options: { timeoutMs?: number | null } = {}
): Promise<{
  models: AgentSessionModelOption[]
  selected?: McodeModel
}> {
  const models = await readMcodeModels(requester, options)
  return {
    models: minimaxModelOptions(models),
    ...(models.find((model) => model.selected === true)
      ? { selected: models.find((model) => model.selected === true)! }
      : {})
  }
}

export async function resolveMcodeAgentName(requester: McodeRequester): Promise<string> {
  try {
    const raw = await requester.call({ method: 'GET', path: '/agent' })
    const parsed = McodeAgentsSchema.safeParse(raw)
    if (!parsed.success) {
      return MCODE_DEFAULT_AGENT
    }
    const agents = parsed.data.agents
    const orchestrator = agents.find((agent) => agent.agent_role === 'orchestrator')
    return orchestrator?.name ?? agents[0]?.name ?? MCODE_DEFAULT_AGENT
  } catch {
    return MCODE_DEFAULT_AGENT
  }
}
