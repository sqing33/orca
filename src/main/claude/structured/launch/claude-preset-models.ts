// Orca-owned preset providers projected into Claude Code: picker rows, launch env and model mapping.

import {
  parsePresetProviderModelSlug,
  presetProviderClaudeSupported,
  presetProviderDefaultKeyField,
  presetProviderModelSlug,
  type PresetAgentModel,
  type PresetProviderSummary
} from '../../../../shared/preset-providers/preset-provider-types'
import {
  readClaudeSubagentBinding,
  readPresetProvidersForAgent
} from '../../../preset-providers/preset-provider-store'
import { applyClaudeEnvPatch } from '../../../claude-accounts/runtime-auth/environment'
import { AgentSessionOptionRejectedError } from '../../../native-chat/agent-session-wire/options/structured-agent-session-option-error'
import type { ClaudeSession } from '../claude-structured-session-state'
import type { ListedModel } from './claude-structured-model-catalog'
import type { ClaudeStructuredLaunch } from './claude-structured-launch-types'

export type ClaudeLaunchPresetProvider = NonNullable<ClaudeStructuredLaunch['presetProvider']>

type BoundClaudeProvider = {
  provider: PresetProviderSummary
  apiKey: string | undefined
  models: readonly PresetAgentModel[]
}

function presetModelRow(provider: PresetProviderSummary, model: PresetAgentModel): ListedModel {
  return {
    id: presetProviderModelSlug(provider.id, model.modelId),
    label: model.name?.trim() || model.modelId,
    description: provider.name,
    isDefault: false,
    efforts: [],
    effortsKnown: false,
    resolvedModel: null
  }
}

function claudeBoundProviders(): Promise<BoundClaudeProvider[]> {
  return readPresetProvidersForAgent('claude')
    .then((providers) =>
      providers.filter(({ provider }) => presetProviderClaudeSupported(provider.protocol))
    )
    .catch(() => [] as BoundClaudeProvider[])
}

function customHeaders(provider: PresetProviderSummary): string | undefined {
  const entries = Object.entries(provider.headers ?? {})
  return entries.length === 0
    ? undefined
    : entries.map(([name, value]) => `${name}: ${value}`).join('\n')
}

/** Picker rows and provider identities for every preset model currently bound to Claude. */
function presetModelState(bound: readonly BoundClaudeProvider[]): {
  rows: ListedModel[]
  providerIds: ReadonlySet<string>
} {
  return {
    rows: bound.flatMap(({ provider, models }) =>
      models.map((model) => presetModelRow(provider, model))
    ),
    providerIds: new Set(bound.map(({ provider }) => provider.id))
  }
}

export async function readClaudePresetModelState(): Promise<{
  rows: ListedModel[]
  providerIds: ReadonlySet<string>
}> {
  return presetModelState(await claudeBoundProviders())
}

/** Rewrites the launch to the preset provider the selected model names; leaves native launches alone. */
export async function applyClaudePresetProviderToLaunch(
  launch: ClaudeStructuredLaunch,
  sdkOptions: { model?: string },
  savedOptions: Map<string, string>
): Promise<{
  rows: ListedModel[]
  providerIds: ReadonlySet<string>
  presetProvider?: ClaudeLaunchPresetProvider
}> {
  const bound = await claudeBoundProviders()
  const state = presetModelState(bound)
  const model =
    savedOptions.get('model') ??
    (typeof sdkOptions.model === 'string' ? sdkOptions.model : undefined)
  const parsed = model ? parsePresetProviderModelSlug(model) : undefined
  if (!model || !parsed) {
    return state
  }
  const match = bound.find(
    ({ provider, models }) =>
      provider.id === parsed.providerId && models.some((entry) => entry.modelId === parsed.modelId)
  )
  if (!match) {
    // A stale saved choice must not reach Claude as a model id; fall back to Claude's own default.
    delete sdkOptions.model
    savedOptions.delete('model')
    return state
  }
  const { provider, apiKey } = match
  sdkOptions.model = parsed.modelId
  const env: Record<string, string> = { ...launch.env }
  const headers = customHeaders(provider)
  applyClaudeEnvPatch(env, headers === undefined ? {} : { ANTHROPIC_CUSTOM_HEADERS: headers }, {
    stripAuthEnv: true
  })
  if (headers === undefined) {
    delete env.ANTHROPIC_CUSTOM_HEADERS
  }
  delete env.CLAUDE_CODE_SUBAGENT_MODEL
  delete env.CLAUDE_CODE_SUBAGENT_EFFORT
  env.ANTHROPIC_BASE_URL = provider.baseUrl
  const key = apiKey?.trim()
  if (key) {
    env[provider.apiKeyField?.trim() || presetProviderDefaultKeyField(provider.protocol)] = key
  }
  const subagent = await readClaudeSubagentBinding().catch(() => undefined)
  if (subagent && subagent.binding.provider.id === provider.id) {
    env.CLAUDE_CODE_SUBAGENT_MODEL = subagent.binding.model.modelId
    if (subagent.effort) {
      env.CLAUDE_CODE_SUBAGENT_EFFORT = subagent.effort
    }
  }
  launch.env = env
  const presetProvider = { providerId: provider.id, slug: model, modelId: parsed.modelId }
  launch.presetProvider = presetProvider
  return { ...state, presetProvider }
}

type ClaudeSessionPreset = Pick<ClaudeStructuredLaunch, 'presetProvider' | 'presetProviderIds'>

const sessionPresets = new WeakMap<object, ClaudeSessionPreset>()

export function noteClaudeSessionPreset(
  session: object,
  preset: ClaudeSessionPreset | undefined
): void {
  if (preset) {
    sessionPresets.set(session, preset)
  } else {
    sessionPresets.delete(session)
  }
}

/** The picker identity for a bare model id Claude reported for this process. */
export function claudePickerModel(
  session: ClaudeSession,
  raw: string | undefined
): string | undefined {
  const provider = sessionPresets.get(session)?.presetProvider
  if (!raw || !provider) {
    return raw
  }
  const held = session.options.get('model')
  const parsed = held ? parsePresetProviderModelSlug(held) : undefined
  if (!held || !parsed) {
    return raw
  }
  return parsed.providerId === provider.providerId && parsed.modelId === raw ? held : raw
}

/** The model id that reaches Claude's wire for a picked value, refusing provider changes a live child cannot make. */
export function claudePresetWireModel(session: ClaudeSession, value: string): string {
  const preset = sessionPresets.get(session)
  const parsed = parsePresetProviderModelSlug(value)
  if (!parsed) {
    if (preset?.presetProvider) {
      throw new AgentSessionOptionRejectedError(
        'This chat is routed to a preset provider; start a new chat to use a Claude model.'
      )
    }
    return value
  }
  if (!preset?.presetProviderIds?.has(parsed.providerId)) {
    throw new AgentSessionOptionRejectedError('That preset provider model is no longer configured.')
  }
  if (preset.presetProvider?.providerId !== parsed.providerId) {
    throw new AgentSessionOptionRejectedError(
      'Start a new chat to switch this chat to another provider.'
    )
  }
  return parsed.modelId
}

/** A stale saved preset slug falls back to the live model instead of failing the turn. */
export function claudeModelOptionNeedsWrite(session: ClaudeSession, model: string): boolean {
  const parsed = parsePresetProviderModelSlug(model)
  if (parsed && sessionPresets.get(session)?.presetProviderIds?.has(parsed.providerId) !== true) {
    return false
  }
  const fallback = session.modelFallback
  return (
    fallback?.picked === true ||
    (session.appliedInputOptions.get('model') !== model && model !== fallback?.replaced)
  )
}

/** The catalog input stamp part that changes with preset model bindings. */
export async function claudePresetCatalogStamp(): Promise<string> {
  const preset = await readClaudePresetModelState().catch(() => undefined)
  return `\npreset-providers:${
    preset?.rows
      .map((row) => row.id)
      .sort()
      .join('\n') ?? ''
  }`
}

/** Whether a picked model needs a new process because its endpoint/auth differs from the live one. */
export function claudePresetTransitionRequiresRestart(
  session: ClaudeSession,
  model: string
): boolean {
  const preset = sessionPresets.get(session)
  const parsed = parsePresetProviderModelSlug(model)
  if (parsed) {
    return (
      preset?.presetProviderIds?.has(parsed.providerId) === true &&
      parsed.providerId !== preset.presetProvider?.providerId
    )
  }
  return preset?.presetProvider !== undefined && model !== session.launchIntent?.model
}
