import { getMainHttpClient } from '../network/http-client'
import type { ReasoningTranslationTargetLanguage } from '../../shared/reasoning-translation/types'
import { TranslationClientError } from './reasoning-translation-prompts'
import { translationFetchInit, translationTimeout } from './translation-http'

const GOOGLE_TIMEOUT_MS = 15_000
const GOOGLE_HOSTS = ['https://translate.google.com/', 'https://translate.googleapis.com/'] as const
// Google rejects requests that arrive without a browser User-Agent.
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

const requestUrl = (
  host: string,
  text: string,
  targetLanguage: ReasoningTranslationTargetLanguage
): string =>
  `${host}translate_a/single?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(targetLanguage)}&dt=t&q=${encodeURIComponent(text)}`

async function fetchOne(
  host: string,
  text: string,
  targetLanguage: ReasoningTranslationTargetLanguage,
  signal: AbortSignal | undefined
): Promise<string> {
  const timeout = translationTimeout(signal, GOOGLE_TIMEOUT_MS)
  try {
    const response = await getMainHttpClient().fetch(
      requestUrl(host, text, targetLanguage),
      translationFetchInit({
        method: 'GET',
        headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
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
      throw new TranslationClientError(`${host} returned HTTP ${response.status}.`)
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      throw new TranslationClientError(`${host} returned a reply that isn't JSON.`)
    }
    const segments: unknown = Array.isArray(body) ? body[0] : undefined
    if (!Array.isArray(segments)) {
      throw new TranslationClientError(`${host} returned an unexpected shape.`)
    }
    const translated = segments
      .map((segment: unknown) => (Array.isArray(segment) ? segment[0] : undefined))
      .filter((value: unknown): value is string => typeof value === 'string')
      .join('')
    if (!translated.trim()) {
      throw new TranslationClientError(`${host} returned an empty translation.`)
    }
    return translated
  } catch (error) {
    if (timeout.timedOut()) {
      throw new TranslationClientError(`${host} took too long.`)
    }
    if (signal?.aborted) {
      throw new TranslationClientError('Translation was cancelled.')
    }
    if (error instanceof TranslationClientError) {
      throw error
    }
    throw new TranslationClientError(`Couldn't reach ${host}.`)
  } finally {
    timeout.cleanup()
  }
}

export async function translateWithGoogle(
  text: string,
  targetLanguage: ReasoningTranslationTargetLanguage,
  signal?: AbortSignal
): Promise<string> {
  try {
    return await fetchOne(GOOGLE_HOSTS[0], text, targetLanguage, signal)
  } catch (first) {
    if (signal?.aborted) {
      throw first
    }
    try {
      return await fetchOne(GOOGLE_HOSTS[1], text, targetLanguage, signal)
    } catch (second) {
      const detail = (error: unknown): string =>
        error instanceof TranslationClientError ? error.detail : 'unknown error'
      throw new TranslationClientError(`${detail(first)} ${detail(second)}`)
    }
  }
}
