import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  PRESET_CLAUDE_EFFORTS,
  PRESET_PROVIDER_AGENTS,
  PRESET_PROVIDER_PROTOCOLS,
  type PresetAgentModel,
  type PresetProviderModel,
  type PresetProviderState,
  type PresetProviderSummary
} from '../preset-providers/preset-provider-types'

const PROVIDER_ID_MAX_CHARS = 128
const PROVIDER_NAME_MAX_CHARS = 200
const PROVIDER_URL_MAX_CHARS = 2048
const PROVIDER_API_KEY_MAX_CHARS = 4096
const PROVIDER_HEADER_NAME_MAX_CHARS = 256
const PROVIDER_HEADER_VALUE_MAX_CHARS = 8192
const PROVIDER_HEADER_LIMIT = 64
const MODEL_ID_MAX_CHARS = 512
const MODEL_NAME_MAX_CHARS = 512
const MODEL_LIMIT = 2000

const providerId = lazyZodSchema(() => z.string().trim().min(1).max(PROVIDER_ID_MAX_CHARS))
const modelId = lazyZodSchema(() => z.string().trim().min(1).max(MODEL_ID_MAX_CHARS))

function httpUrl(): z.ZodString {
  return z
    .string()
    .trim()
    .min(1)
    .max(PROVIDER_URL_MAX_CHARS)
    .refine((value) => {
      try {
        const url = new URL(value)
        return (
          (url.protocol === 'http:' || url.protocol === 'https:') &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash
        )
      } catch {
        return false
      }
    }, 'Enter an http or https URL without credentials, query, or fragment')
}

const providerModelSchema = lazyZodSchema(() =>
  z.strictObject({
    providerId,
    modelId,
    name: z.string().trim().min(1).max(MODEL_NAME_MAX_CHARS).optional(),
    contextWindow: z.number().int().positive().optional(),
    maxOutputTokens: z.number().int().positive().optional()
  })
)

export const PresetProviderUpsertParams = lazyZodSchema(() =>
  z.strictObject({
    id: providerId.optional(),
    name: z.string().trim().min(1).max(PROVIDER_NAME_MAX_CHARS),
    protocol: z.enum(PRESET_PROVIDER_PROTOCOLS),
    baseUrl: httpUrl(),
    apiKeyField: z.string().trim().min(1).max(PROVIDER_HEADER_NAME_MAX_CHARS).optional(),
    headers: z
      .record(
        z.string().trim().min(1).max(PROVIDER_HEADER_NAME_MAX_CHARS),
        z.string().max(PROVIDER_HEADER_VALUE_MAX_CHARS)
      )
      .refine((headers) => Object.keys(headers).length <= PROVIDER_HEADER_LIMIT, 'Too many headers')
      .optional(),
    enabled: z.boolean(),
    // Blank keeps the saved key; only a non-empty value replaces it.
    apiKey: z.string().trim().max(PROVIDER_API_KEY_MAX_CHARS).optional()
  })
)

export const PresetProviderRemoveParams = lazyZodSchema(() =>
  z.strictObject({
    providerId
  })
)

export const PresetProviderListModelsParams = lazyZodSchema(() =>
  z.strictObject({
    providerId
  })
)

export const PresetProviderSetAgentModelsParams = lazyZodSchema(() =>
  z.strictObject({
    agent: z.enum(PRESET_PROVIDER_AGENTS),
    models: z.array(providerModelSchema).max(MODEL_LIMIT)
  })
)

export const PresetProviderSetClaudeSubagentModelParams = lazyZodSchema(() =>
  z.strictObject({
    model: providerModelSchema.nullable(),
    effort: z.enum(PRESET_CLAUDE_EFFORTS).nullable()
  })
)

export type PresetProviderUpsertParamsInput = z.input<typeof PresetProviderUpsertParams>
export type PresetProviderModelInput = z.input<typeof providerModelSchema>
export type PresetProviderListResult = PresetProviderState
export type PresetProviderResult = { provider: PresetProviderSummary }
export type PresetProviderRemoveResult = { success: true }
export type PresetProviderModelsResult = { models: PresetProviderModel[] }
export type PresetProviderAgentModelsResult = { models: PresetAgentModel[] }
export type PresetProviderClaudeSubagentModelResult = {
  model: PresetAgentModel | null
  effort: PresetProviderState['claudeSubagentEffort']
}
