// Host-local store for Orca's preset providers. Secrets stay sealed here and never cross RPC.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  PRESET_PROVIDER_AGENTS,
  parsePresetProviderModelSlug,
  presetProviderModelSlug,
  type PresetAgentModel,
  type PresetClaudeEffort,
  type PresetProviderAgent,
  type PresetProviderBinding,
  type PresetProviderModel,
  type PresetProviderState,
  type PresetProviderSummary
} from '../../shared/preset-providers/preset-provider-types'
import {
  PersistedFileSchema,
  emptyFile,
  type PersistedFile,
  type StoredModel,
  type StoredProvider
} from './preset-provider-store-schema'
import type { PresetProviderUpsertParamsInput } from '../../shared/rpc-contract/preset-providers-params'
import {
  sealProjectSecretString,
  unsealProjectSecretString,
  writePrivateSecretStoreFile
} from '../credentials/project-secrets/project-secret-sealing'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'

const FILE_NAME = 'preset-providers.json'
const PROVIDER_ID_MAX_CHARS = 128

function filePath(): string {
  return join(getProfileUserDataPath(), FILE_NAME)
}

let writeQueue: Promise<unknown> = Promise.resolve()

function runSerialized<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task, task)
  writeQueue = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

async function readFileState(): Promise<PersistedFile> {
  const raw = await readFile(filePath(), 'utf8').catch(() => null)
  if (!raw) {
    return emptyFile()
  }
  try {
    const parsed = PersistedFileSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : emptyFile()
  } catch {
    return emptyFile()
  }
}

function writeFileState(data: PersistedFile): Promise<void> {
  return writePrivateSecretStoreFile(filePath(), JSON.stringify(data, null, 2))
}

function summarize(provider: StoredProvider): PresetProviderSummary {
  return {
    id: provider.id,
    name: provider.name,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    ...(provider.apiKeyField ? { apiKeyField: provider.apiKeyField } : {}),
    ...(provider.headers ? { headers: provider.headers } : {}),
    enabled: provider.enabled,
    hasApiKey: Boolean(provider.sealedKey),
    createdAt: provider.createdAt,
    updatedAt: provider.updatedAt
  }
}

function toAgentModel(model: StoredModel): PresetAgentModel {
  return {
    providerId: model.providerId,
    modelId: model.modelId,
    ...(model.name ? { name: model.name } : {}),
    ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
    ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens }),
    slug: presetProviderModelSlug(model.providerId, model.modelId)
  }
}

function toStoredModel(model: PresetProviderModel): StoredModel {
  return {
    providerId: model.providerId,
    modelId: model.modelId,
    ...(model.name ? { name: model.name } : {}),
    ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
    ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens })
  }
}

function agentModelsOf(data: PersistedFile, agent: PresetProviderAgent): PresetAgentModel[] {
  return (data.agentModels[agent] ?? [])
    .filter((model) => data.providers.some((provider) => provider.id === model.providerId))
    .map(toAgentModel)
}

function nextProviderId(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, PROVIDER_ID_MAX_CHARS)
      .replace(/-+$/g, '') || 'provider'
  for (let suffix = 1; ; suffix += 1) {
    const candidate =
      suffix === 1
        ? base
        : `${base.slice(0, PROVIDER_ID_MAX_CHARS - String(suffix).length - 1)}-${suffix}`
    if (!taken.has(candidate)) {
      return candidate
    }
  }
}

async function readSecret(provider: StoredProvider): Promise<string | undefined> {
  if (!provider.sealedKey) {
    return undefined
  }
  try {
    return unsealProjectSecretString(provider.sealedKey).trim() || undefined
  } catch {
    return undefined
  }
}

async function bindingOf(
  data: PersistedFile,
  model: StoredModel
): Promise<PresetProviderBinding | undefined> {
  const provider = data.providers.find((candidate) => candidate.id === model.providerId)
  if (!provider || !provider.enabled) {
    return undefined
  }
  return {
    provider: summarize(provider),
    model: toAgentModel(model),
    apiKey: await readSecret(provider)
  }
}

export async function readPresetProviderState(): Promise<PresetProviderState> {
  const data = await readFileState()
  const agentModels = Object.fromEntries(
    PRESET_PROVIDER_AGENTS.map((agent) => [agent, agentModelsOf(data, agent)])
  ) as Record<PresetProviderAgent, PresetAgentModel[]>
  const subagent = data.claudeSubagentModel
  const subagentProvider = subagent
    ? data.providers.find((provider) => provider.id === subagent.providerId)
    : undefined
  return {
    providers: data.providers.map(summarize),
    agentModels,
    claudeSubagentModel: subagent && subagentProvider?.enabled ? toAgentModel(subagent) : null,
    claudeSubagentEffort: subagent && subagentProvider?.enabled ? data.claudeSubagentEffort : null
  }
}

export function upsertPresetProvider(
  input: PresetProviderUpsertParamsInput
): Promise<PresetProviderSummary> {
  return runSerialized(async () => {
    const data = await readFileState()
    const now = new Date().toISOString()
    const existing = input.id
      ? data.providers.find((provider) => provider.id === input.id)
      : undefined
    if (input.id && !existing) {
      throw new Error('That provider no longer exists.')
    }
    const id = existing?.id ?? nextProviderId(input.name, new Set(data.providers.map((p) => p.id)))
    const apiKey = input.apiKey?.trim()
    const sealedKey = apiKey ? await sealProjectSecretString(apiKey) : existing?.sealedKey
    const next: StoredProvider = {
      id,
      name: input.name.trim(),
      protocol: input.protocol,
      baseUrl: input.baseUrl.trim(),
      ...(input.apiKeyField?.trim() ? { apiKeyField: input.apiKeyField.trim() } : {}),
      ...(input.headers ? { headers: input.headers } : {}),
      enabled: input.enabled,
      ...(sealedKey ? { sealedKey } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
    data.providers = [...data.providers.filter((provider) => provider.id !== id), next]
    await writeFileState(data)
    return summarize(next)
  })
}

export function removePresetProvider(providerId: string): Promise<void> {
  return runSerialized(async () => {
    const data = await readFileState()
    data.providers = data.providers.filter((provider) => provider.id !== providerId)
    for (const agent of PRESET_PROVIDER_AGENTS) {
      data.agentModels[agent] = (data.agentModels[agent] ?? []).filter(
        (model) => model.providerId !== providerId
      )
    }
    if (data.claudeSubagentModel?.providerId === providerId) {
      data.claudeSubagentModel = null
    }
    await writeFileState(data)
  })
}

export function setPresetAgentModels(
  agent: PresetProviderAgent,
  models: readonly PresetProviderModel[]
): Promise<PresetAgentModel[]> {
  return runSerialized(async () => {
    const data = await readFileState()
    const known = new Set(data.providers.map((provider) => provider.id))
    const seen = new Set<string>()
    data.agentModels[agent] = models
      .filter((model) => known.has(model.providerId))
      .filter((model) => {
        const key = `${model.providerId}/${model.modelId}`
        if (seen.has(key)) {
          return false
        }
        seen.add(key)
        return true
      })
      .map(toStoredModel)
    await writeFileState(data)
    return agentModelsOf(data, agent)
  })
}

export function setClaudeSubagentModel(
  model: PresetProviderModel | null,
  effort: PresetClaudeEffort | null
): Promise<{ model: PresetAgentModel | null; effort: PresetClaudeEffort | null }> {
  return runSerialized(async () => {
    const data = await readFileState()
    data.claudeSubagentModel = model ? toStoredModel(model) : null
    data.claudeSubagentEffort = model ? effort : null
    await writeFileState(data)
    const stored = data.claudeSubagentModel
    return { model: stored ? toAgentModel(stored) : null, effort: data.claudeSubagentEffort }
  })
}

/** The provider a selected model names, or undefined when it is the agent's own model. */
export async function resolvePresetProviderBinding(
  agent: PresetProviderAgent,
  model: string | undefined
): Promise<PresetProviderBinding | undefined> {
  const parsed = model ? parsePresetProviderModelSlug(model) : undefined
  if (!parsed) {
    return undefined
  }
  const data = await readFileState()
  const bound = (data.agentModels[agent] ?? []).find(
    (candidate) =>
      candidate.providerId === parsed.providerId && candidate.modelId === parsed.modelId
  )
  return bound ? bindingOf(data, bound) : undefined
}

export async function readClaudeSubagentBinding(): Promise<
  { binding: PresetProviderBinding; effort: PresetClaudeEffort | null } | undefined
> {
  const data = await readFileState()
  if (!data.claudeSubagentModel) {
    return undefined
  }
  const binding = await bindingOf(data, data.claudeSubagentModel)
  return binding ? { binding, effort: data.claudeSubagentEffort } : undefined
}

export async function readPresetProviderById(
  providerId: string
): Promise<{ provider: PresetProviderSummary; apiKey: string | undefined } | undefined> {
  const data = await readFileState()
  const stored = data.providers.find((provider) => provider.id === providerId)
  if (!stored) {
    return undefined
  }
  return { provider: summarize(stored), apiKey: await readSecret(stored) }
}

/** Every enabled provider with the models bound to one agent, for a launch overlay. */
export async function readPresetProvidersForAgent(
  agent: PresetProviderAgent
): Promise<
  { provider: PresetProviderSummary; apiKey: string | undefined; models: PresetAgentModel[] }[]
> {
  const data = await readFileState()
  const byProvider = new Map<string, PresetAgentModel[]>()
  for (const model of agentModelsOf(data, agent)) {
    byProvider.set(model.providerId, [...(byProvider.get(model.providerId) ?? []), model])
  }
  const providers: {
    provider: PresetProviderSummary
    apiKey: string | undefined
    models: PresetAgentModel[]
  }[] = []
  for (const [providerId, models] of byProvider) {
    const stored = data.providers.find((provider) => provider.id === providerId)
    if (!stored || !stored.enabled) {
      continue
    }
    providers.push({ provider: summarize(stored), apiKey: await readSecret(stored), models })
  }
  return providers
}
