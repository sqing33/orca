// Fetches the model list a preset provider's upstream offers. Never returns or logs the key.

import { z } from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import type { PresetProviderModel } from '../../shared/preset-providers/preset-provider-types'
import { getMainHttpClient } from '../network/http-client'
import { readPresetProviderById } from './preset-provider-store'

const LIST_MODELS_TIMEOUT_MS = 25_000
const MAX_MODEL_PAGES = 10
const MAX_MODELS = 2000
const ANTHROPIC_VERSION = '2023-06-01'

const ModelEntrySchema = lazyZodSchema(() =>
  z.looseObject({
    id: z.unknown().optional(),
    name: z.unknown().optional(),
    display_name: z.unknown().optional(),
    context_window: z.unknown().optional(),
    context_length: z.unknown().optional(),
    max_output_tokens: z.unknown().optional(),
    max_tokens: z.unknown().optional()
  })
)

const ModelListSchema = lazyZodSchema(() =>
  z.looseObject({
    data: z.array(ModelEntrySchema).optional(),
    models: z.array(ModelEntrySchema).optional(),
    has_more: z.unknown().optional(),
    last_id: z.unknown().optional()
  })
)

const ApiErrorBodySchema = lazyZodSchema(() =>
  z.looseObject({
    error: z.union([z.string(), z.looseObject({ message: z.unknown().optional() })]).optional()
  })
)

type ModelEntry = z.infer<typeof ModelEntrySchema>
type ModelList = z.infer<typeof ModelListSchema>

type ListedModel = {
  id: string
  name?: string
  contextWindow?: number
  maxOutputTokens?: number
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : undefined
}

function listedModel(entry: ModelEntry): ListedModel | undefined {
  const fromName = typeof entry.id !== 'string'
  const rawId = typeof entry.id === 'string' ? entry.id : entry.name
  const id = typeof rawId === 'string' ? rawId.replace(/^models\//, '').trim() : ''
  if (id.length === 0) {
    return undefined
  }
  const displayName = typeof entry.display_name === 'string' ? entry.display_name : undefined
  const name = displayName ?? (fromName ? undefined : entry.name)
  const trimmedName = typeof name === 'string' ? name.trim() : undefined
  const contextWindow = positive(entry.context_window ?? entry.context_length)
  const maxOutputTokens = positive(entry.max_output_tokens ?? entry.max_tokens)
  return {
    id,
    ...(trimmedName && trimmedName !== id ? { name: trimmedName } : {}),
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens })
  }
}

function errorMessage(body: unknown): string | undefined {
  const parsed = ApiErrorBodySchema.safeParse(body)
  if (!parsed.success || parsed.data.error === undefined) {
    return undefined
  }
  return typeof parsed.data.error === 'string'
    ? parsed.data.error
    : typeof parsed.data.error.message === 'string'
      ? parsed.data.error.message
      : undefined
}

function statusReason(status: number): string {
  switch (status) {
    case 401:
    case 403:
      return 'rejected the API key'
    case 404:
      return 'has no model list at that path'
    case 429:
      return 'is rate-limiting requests'
    default:
      return `returned HTTP ${status}`
  }
}

function modelsUrl(
  baseUrl: string,
  protocol: 'anthropic' | 'openai-chat' | 'openai-responses'
): string {
  const base = baseUrl.replace(/\/+$/, '')
  // Anthropic bases are conventionally the host; the CLI appends its own version, so list calls add it.
  if (protocol === 'anthropic' && !new URL(base).pathname.replace(/\/+$/, '').endsWith('/v1')) {
    return `${base}/v1/models`
  }
  return `${base}/models`
}

async function readModelList(response: Response, label: string): Promise<ModelList> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    if (response.ok) {
      throw new Error(
        `${label} has no model list at that path: it answered with something other than JSON.`
      )
    }
    throw new Error(`${label} ${statusReason(response.status)}.`)
  }
  if (!response.ok) {
    const detail = errorMessage(body)?.trim().slice(0, 300)
    throw new Error(`${label} ${statusReason(response.status)}${detail ? `: ${detail}` : '.'}`)
  }
  const parsed = ModelListSchema.safeParse(body)
  if (!parsed.success) {
    throw new Error(`${label} returned a model list Orca couldn't read.`)
  }
  return parsed.data
}

/** The model list one preset provider offers, sorted by id. */
export async function listPresetProviderModels(providerId: string): Promise<PresetProviderModel[]> {
  const resolved = await readPresetProviderById(providerId)
  if (!resolved) {
    throw new Error('That provider no longer exists.')
  }
  const { provider, apiKey } = resolved
  const label = provider.name
  if (!provider.enabled) {
    throw new Error(`${label} is disabled. Enable it to fetch its models.`)
  }
  if (!apiKey) {
    throw new Error(`${label} has no API key saved, so its upstream would reject the request.`)
  }
  const headers: Record<string, string> = { ...provider.headers }
  const setHeader = (name: string, value: string): void => {
    const existing = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase())
    headers[existing ?? name] = value
  }
  if (provider.protocol === 'anthropic') {
    if (!Object.keys(headers).some((key) => key.toLowerCase() === 'anthropic-version')) {
      setHeader('anthropic-version', ANTHROPIC_VERSION)
    }
    if (provider.apiKeyField === 'ANTHROPIC_API_KEY') {
      setHeader('x-api-key', apiKey)
    } else {
      setHeader('Authorization', `Bearer ${apiKey}`)
    }
  } else {
    setHeader('Authorization', `Bearer ${apiKey}`)
  }

  const url = modelsUrl(provider.baseUrl, provider.protocol)
  const collected = new Map<string, ListedModel>()
  let after: string | undefined
  for (let page = 0; page < MAX_MODEL_PAGES; page += 1) {
    const pageUrl = new URL(url)
    if (provider.protocol === 'anthropic') {
      pageUrl.searchParams.set('limit', '1000')
      if (after) {
        pageUrl.searchParams.set('after_id', after)
      }
    }
    let response: Response
    try {
      // A redirect could carry the key to another origin.
      response = await getMainHttpClient().fetch(pageUrl.toString(), {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(LIST_MODELS_TIMEOUT_MS)
      })
    } catch {
      throw new Error(`Couldn't reach ${label}. Check the base URL and your connection.`)
    }
    const body = await readModelList(response, label)
    for (const entry of body.data ?? body.models ?? []) {
      const model = listedModel(entry)
      if (model && !collected.has(model.id)) {
        collected.set(model.id, model)
      }
    }
    if (provider.protocol !== 'anthropic' || body.has_more !== true) {
      break
    }
    const lastId = typeof body.last_id === 'string' ? body.last_id : undefined
    if (!lastId || lastId === after) {
      break
    }
    after = lastId
  }

  return [...collected.values()]
    .sort((left, right) => left.id.localeCompare(right.id))
    .slice(0, MAX_MODELS)
    .map((model) => ({
      providerId,
      modelId: model.id,
      ...(model.name ? { name: model.name } : {}),
      ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
      ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens })
    }))
}
