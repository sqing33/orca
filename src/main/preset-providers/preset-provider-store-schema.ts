import { z } from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import {
  PRESET_CLAUDE_EFFORTS,
  PRESET_PROVIDER_PROTOCOLS
} from '../../shared/preset-providers/preset-provider-types'

export const StoredProviderSchema = lazyZodSchema(() =>
  z.looseObject({
    id: z.string(),
    name: z.string(),
    protocol: z.enum(PRESET_PROVIDER_PROTOCOLS),
    baseUrl: z.string(),
    apiKeyField: z.string().optional(),
    headers: z.record(z.string(), z.string()).optional(),
    enabled: z.boolean(),
    sealedKey: z.string().optional(),
    createdAt: z.string(),
    updatedAt: z.string()
  })
)

export const StoredModelSchema = lazyZodSchema(() =>
  z.looseObject({
    providerId: z.string(),
    modelId: z.string(),
    name: z.string().optional(),
    contextWindow: z.number().optional(),
    maxOutputTokens: z.number().optional()
  })
)

export const PersistedFileSchema = lazyZodSchema(() =>
  z.looseObject({
    version: z.literal(1),
    providers: z.array(StoredProviderSchema).default([]),
    agentModels: z.record(z.string(), z.array(StoredModelSchema)).default({}),
    claudeSubagentModel: StoredModelSchema.nullable().default(null),
    claudeSubagentEffort: z.enum(PRESET_CLAUDE_EFFORTS).nullable().default(null)
  })
)

export type StoredProvider = z.infer<typeof StoredProviderSchema>
export type StoredModel = z.infer<typeof StoredModelSchema>
export type PersistedFile = z.infer<typeof PersistedFileSchema>

export function emptyFile(): PersistedFile {
  return {
    version: 1,
    providers: [],
    agentModels: {},
    claudeSubagentModel: null,
    claudeSubagentEffort: null
  }
}
