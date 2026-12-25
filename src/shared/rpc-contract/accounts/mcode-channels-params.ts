import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const MCODE_CHANNEL_API_FORMATS = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai'
] as const

export type McodeChannelApiFormat = (typeof MCODE_CHANNEL_API_FORMATS)[number]

export type McodeChannelModel = {
  id: string
  displayName?: string
}

export type McodeChannel = {
  id: string
  name: string
  baseUrl?: string
  apiFormat?: string
  enabled: boolean
  hasApiKey: boolean
  maskedApiKey?: string
  models: McodeChannelModel[]
}

export type McodeChannelListResult = { channels: McodeChannel[] }
export type McodeChannelResult = { channel: McodeChannel }
export type McodeChannelRemoveResult = { success: true }

const CHANNEL_NAME_MAX_CHARS = 200
const CHANNEL_URL_MAX_CHARS = 2048
const CHANNEL_API_KEY_MAX_CHARS = 4096
const CHANNEL_MODEL_ID_MAX_CHARS = 512
const CHANNEL_MODEL_DISPLAY_NAME_MAX_CHARS = 512
const CHANNEL_MODEL_LIMIT = 200

function httpUrl(): z.ZodString {
  return z
    .string()
    .trim()
    .min(1)
    .max(CHANNEL_URL_MAX_CHARS)
    .refine((value) => {
      try {
        const url = new URL(value)
        return url.protocol === 'http:' || url.protocol === 'https:'
      } catch {
        return false
      }
    }, 'Enter an http or https URL')
}

function channelModelSchema() {
  return z.object({
    id: z.string().trim().min(1).max(CHANNEL_MODEL_ID_MAX_CHARS),
    displayName: z.string().trim().max(CHANNEL_MODEL_DISPLAY_NAME_MAX_CHARS).optional()
  })
}

const channelModelsSchema = z.array(channelModelSchema()).min(1).max(CHANNEL_MODEL_LIMIT)

export const CreateMcodeChannelParams = lazyZodSchema(() =>
  z.object({
    name: z.string().trim().min(1).max(CHANNEL_NAME_MAX_CHARS),
    baseUrl: httpUrl(),
    apiKey: z.string().trim().min(1).max(CHANNEL_API_KEY_MAX_CHARS),
    apiFormat: z.enum(MCODE_CHANNEL_API_FORMATS),
    models: channelModelsSchema
  })
)

export const UpdateMcodeChannelParams = lazyZodSchema(() =>
  z.object({
    providerId: z.string().trim().min(1).max(CHANNEL_MODEL_ID_MAX_CHARS),
    name: z.string().trim().min(1).max(CHANNEL_NAME_MAX_CHARS).optional(),
    baseUrl: httpUrl().optional(),
    // Blank keeps the saved key; only a non-empty value replaces it.
    apiKey: z.string().trim().max(CHANNEL_API_KEY_MAX_CHARS).optional(),
    apiFormat: z.enum(MCODE_CHANNEL_API_FORMATS).optional(),
    enabled: z.boolean().optional(),
    models: channelModelsSchema.optional()
  })
)

export const RemoveMcodeChannelParams = lazyZodSchema(() =>
  z.object({
    providerId: z.string().trim().min(1).max(CHANNEL_MODEL_ID_MAX_CHARS)
  })
)

export type CreateMcodeChannelParamsInput = z.input<typeof CreateMcodeChannelParams>
export type UpdateMcodeChannelParamsInput = z.input<typeof UpdateMcodeChannelParams>
export type RemoveMcodeChannelParamsInput = z.input<typeof RemoveMcodeChannelParams>
