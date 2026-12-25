import { getMainHttpClient } from '../network/http-client'
import { openAiCompatibleChatUrl } from '../../shared/reasoning-translation/openai-compatible-endpoint'
import type { ReasoningTranslationTargetLanguage } from '../../shared/reasoning-translation/types'
import {
  parseTranslationReply,
  translationSystemPrompt,
  translationUserPrompt,
  TranslationClientError
} from './reasoning-translation-prompts'
import type { ReasoningTranslationProvider } from './reasoning-translation-provider-store'
import { translationFetchInit, translationTimeout } from './translation-http'

const OPENAI_COMPATIBLE_TIMEOUT_MS = 30_000

export async function translateWithOpenAiCompatible(
  text: string,
  targetLanguage: ReasoningTranslationTargetLanguage,
  provider: ReasoningTranslationProvider,
  signal?: AbortSignal
): Promise<string> {
  const url = openAiCompatibleChatUrl(provider.baseUrl)
  const timeout = translationTimeout(signal, OPENAI_COMPATIBLE_TIMEOUT_MS)
  try {
    const response = await getMainHttpClient().fetch(
      url,
      translationFetchInit({
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...(provider.apiKey ? { authorization: `Bearer ${provider.apiKey}` } : {})
        },
        body: JSON.stringify({
          model: provider.model,
          temperature: 0,
          messages: [
            { role: 'system', content: translationSystemPrompt(targetLanguage) },
            { role: 'user', content: translationUserPrompt(text) }
          ]
        }),
        signal: timeout.signal,
        beforeSend: () => {
          if (timeout.signal.aborted) {
            throw new Error(
              timeout.timedOut() ? 'Translation request timed out.' : 'Translation cancelled.'
            )
          }
        }
      })
    )
    if (response.status < 200 || response.status >= 300) {
      throw new TranslationClientError(`The translation provider returned HTTP ${response.status}.`)
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      throw new TranslationClientError('The translation provider returned a reply that isn’t JSON.')
    }
    const choices =
      typeof body === 'object' && body !== null && 'choices' in body && Array.isArray(body.choices)
        ? body.choices
        : []
    const first = choices[0]
    const content =
      typeof first === 'object' &&
      first !== null &&
      'message' in first &&
      typeof first.message === 'object' &&
      first.message !== null &&
      'content' in first.message &&
      typeof first.message.content === 'string'
        ? first.message.content
        : undefined
    if (content === undefined) {
      throw new TranslationClientError('The translation provider returned no message.')
    }
    return parseTranslationReply(content)
  } catch (error) {
    if (timeout.timedOut()) {
      throw new TranslationClientError('The translation provider took too long.')
    }
    if (signal?.aborted) {
      throw new TranslationClientError('Translation was cancelled.')
    }
    if (error instanceof TranslationClientError) {
      throw error
    }
    throw new TranslationClientError('Couldn’t reach the translation provider.')
  } finally {
    timeout.cleanup()
  }
}
