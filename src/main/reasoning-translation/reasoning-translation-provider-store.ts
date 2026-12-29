import { z } from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { createEncryptedApiKeyFileStore } from '../credentials/encrypted-api-key-file-store'
import {
  isSameOpenAiCompatibleChatEndpoint,
  openAiCompatibleChatUrl
} from '../../shared/reasoning-translation/openai-compatible-endpoint'
import type { ReasoningTranslationProviderStatus } from '../../shared/reasoning-translation/types'

const store = createEncryptedApiKeyFileStore({
  fileName: 'reasoning-translation-provider.enc',
  envelopePrefix: 'orca-reasoning-translation-provider:v1:',
  providerLabel: 'Reasoning translation provider',
  logScope: 'reasoning-translation'
})

export type ReasoningTranslationProvider = {
  baseUrl: string
  model: string
  apiKey: string
}

const providerSchema = lazyZodSchema(() =>
  z.object({
    baseUrl: z.string().catch(''),
    model: z.string().catch(''),
    apiKey: z.string().catch('')
  })
)

export const clearReasoningTranslationProvider = store.clear
export const reasoningTranslationProviderEnvelopeFile = store.envelopeFile

export async function readReasoningTranslationProvider(): Promise<ReasoningTranslationProvider | null> {
  const raw = (await store.has()) ? await store.read() : null
  if (raw === null) {
    return null
  }
  try {
    return providerSchema.parse(JSON.parse(raw))
  } catch {
    throw new Error('The saved reasoning translation provider could not be read.')
  }
}

export async function summarizeReasoningTranslationProvider(): Promise<ReasoningTranslationProviderStatus> {
  const provider = await readReasoningTranslationProvider()
  if (provider === null) {
    return {
      configured: false,
      baseUrl: '',
      model: '',
      hasApiKey: false,
      protection: null
    }
  }
  return {
    configured: provider.baseUrl.trim().length > 0 && provider.model.trim().length > 0,
    baseUrl: provider.baseUrl,
    model: provider.model,
    hasApiKey: provider.apiKey.length > 0,
    protection: (await store.protection()) ?? null
  }
}

/** Validate endpoint/model and keep a saved key only while the endpoint is unchanged. */
export async function resolveReasoningTranslationProviderInput(input: {
  baseUrl: string
  model: string
  apiKey?: string
}): Promise<ReasoningTranslationProvider> {
  const baseUrl = openAiCompatibleChatUrl(input.baseUrl)
  const model = input.model.trim()
  if (!model) {
    throw new Error('Enter the model name the translation provider expects.')
  }
  const enteredKey = input.apiKey?.trim() ?? ''
  let apiKey = enteredKey
  if (!apiKey) {
    const saved = await readReasoningTranslationProvider().catch(() => null)
    if (saved !== null && isSameOpenAiCompatibleChatEndpoint(saved.baseUrl, baseUrl)) {
      apiKey = saved.apiKey
    }
  }
  return { baseUrl, model, apiKey }
}

export async function saveReasoningTranslationProvider(input: {
  baseUrl: string
  model: string
  apiKey?: string
}): Promise<ReasoningTranslationProviderStatus> {
  const provider = await resolveReasoningTranslationProviderInput(input)
  await store.save(JSON.stringify(provider))
  return summarizeReasoningTranslationProvider()
}
