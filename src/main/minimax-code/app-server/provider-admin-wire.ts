// Wire shapes and pure mapping for MiniMax Code custom providers.

import { z } from 'zod'
import type { McodeChannel } from '../../../shared/rpc-contract/accounts/mcode-channels-params'

const McodeModalitiesSchema = z.looseObject({
  input: z.array(z.string()).optional(),
  output: z.array(z.string()).optional()
})

const McodeThinkingConfigSchema = z.looseObject({
  mode: z.string().optional(),
  default_value: z.string().optional()
})

export const McodeModelStatusSchema = z.looseObject({
  state: z.string().optional(),
  last_tested_at: z.union([z.string(), z.number()]).optional(),
  last_error_code: z.string().optional(),
  last_error_message: z.string().optional()
})

export const McodeModelInfoSchema = z.looseObject({
  model_id: z.string(),
  display_name: z.string().optional(),
  enabled: z.boolean().optional(),
  selected: z.boolean().optional(),
  context_limit: z.number().optional(),
  max_output_tokens: z.number().optional(),
  effort_options: z.array(z.string()).optional(),
  thinking_config: McodeThinkingConfigSchema.optional(),
  modalities: McodeModalitiesSchema.optional(),
  configuration_source: z.string().optional(),
  api: z.string().optional(),
  attachment: z.boolean().optional(),
  reasoning: z.boolean().optional(),
  tool_call: z.boolean().optional(),
  temperature: z.number().optional(),
  cost: z.number().optional()
})

export const McodeProviderInfoSchema = z.looseObject({
  provider_id: z.string(),
  name: z.string().optional(),
  kind: z.string().optional(),
  enabled: z.boolean().optional(),
  base_url: z.string().optional(),
  api_format: z.string().optional(),
  has_api_key: z.boolean().optional(),
  masked_api_key: z.string().optional(),
  config_revision: z.union([z.string(), z.number()]).optional(),
  models: z.array(McodeModelInfoSchema).optional(),
  status: McodeModelStatusSchema.optional()
})

export const McodeProviderListSchema = z.looseObject({
  providers: z.array(McodeProviderInfoSchema)
})

export const McodeMutationSchema = z.looseObject({
  success: z.boolean().optional(),
  provider: McodeProviderInfoSchema.optional(),
  status: McodeModelStatusSchema.optional(),
  base_resp: z
    .looseObject({
      code: z.union([z.string(), z.number()]).optional(),
      message: z.string().optional()
    })
    .optional()
})

export type McodeModelInfo = z.infer<typeof McodeModelInfoSchema>
export type McodeProviderInfo = z.infer<typeof McodeProviderInfoSchema>

export function mapMcodeProvider(raw: McodeProviderInfo): McodeChannel {
  const models = (raw.models ?? []).map((model) => ({
    id: model.model_id,
    ...(model.display_name?.trim() ? { displayName: model.display_name.trim() } : {})
  }))
  return {
    id: raw.provider_id,
    name: raw.name?.trim() || raw.provider_id,
    ...(raw.base_url?.trim() ? { baseUrl: raw.base_url.trim() } : {}),
    ...(raw.api_format?.trim() ? { apiFormat: raw.api_format.trim() } : {}),
    enabled: raw.enabled !== false,
    hasApiKey: raw.has_api_key === true || Boolean(raw.masked_api_key?.trim()),
    ...(raw.masked_api_key?.trim() ? { maskedApiKey: raw.masked_api_key.trim() } : {}),
    models
  }
}

function wireModelInput(model: { id: string; displayName?: string }, prior?: McodeModelInfo) {
  const input: Record<string, unknown> = { model_id: model.id }
  const displayName = model.displayName?.trim() || prior?.display_name?.trim()
  if (displayName) {
    input.display_name = displayName
  }
  if (prior) {
    if (prior.modalities) {
      input.modalities = prior.modalities
    }
    if (prior.context_limit !== undefined || prior.max_output_tokens !== undefined) {
      input.limit = {
        ...(prior.context_limit !== undefined ? { context: prior.context_limit } : {}),
        ...(prior.max_output_tokens !== undefined ? { output: prior.max_output_tokens } : {})
      }
    }
    if (prior.thinking_config) {
      input.thinking_config = prior.thinking_config
    }
    if (prior.effort_options) {
      input.effort_options = prior.effort_options
    }
    if (prior.enabled !== undefined) {
      input.enabled = prior.enabled
    }
    if (prior.configuration_source) {
      input.configuration_source = prior.configuration_source
    }
    for (const key of [
      'api',
      'attachment',
      'reasoning',
      'tool_call',
      'temperature',
      'cost'
    ] as const) {
      if (prior[key] !== undefined) {
        input[key] = prior[key]
      }
    }
  } else {
    input.enabled = true
    input.configuration_source = 'manual'
  }
  return input
}

/** Replaces only the requested model set while carrying forward settings the editor does not show. */
export function mergeMcodeModelInputs(
  existing: readonly McodeModelInfo[],
  requested: readonly { id: string; displayName?: string }[]
) {
  const priorById = new Map(existing.map((model) => [model.model_id, model]))
  const seen = new Set<string>()
  const merged: Record<string, unknown>[] = []
  for (const model of requested) {
    const id = model.id.trim()
    if (!id || seen.has(id)) {
      continue
    }
    seen.add(id)
    merged.push(wireModelInput({ ...model, id }, priorById.get(id)))
  }
  return merged
}

export function mcodeErrorText(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined
  }
  const record = raw as Record<string, unknown>
  const status = record.status
  if (status && typeof status === 'object') {
    const message = (status as Record<string, unknown>).last_error_message
    if (typeof message === 'string' && message.trim()) {
      return message.trim()
    }
  }
  const baseResp = record.base_resp
  if (baseResp && typeof baseResp === 'object') {
    const message = (baseResp as Record<string, unknown>).message
    if (typeof message === 'string' && message.trim()) {
      return message.trim()
    }
  }
  return typeof record.message === 'string' && record.message.trim()
    ? record.message.trim()
    : undefined
}
