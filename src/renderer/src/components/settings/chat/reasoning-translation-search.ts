import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { searchKeywords } from '../search/settings-search-keywords'
import type { SettingsSearchEntry } from '../search/settings-search'

export const REASONING_TRANSLATION_ENABLED_SECTION_ID = 'chat-reasoning-translation-enabled'
export const REASONING_TRANSLATION_LANGUAGE_SECTION_ID = 'chat-reasoning-translation-language'
export const REASONING_TRANSLATION_DISPLAY_SECTION_ID = 'chat-reasoning-translation-display'
export const REASONING_TRANSLATION_TIMING_SECTION_ID = 'chat-reasoning-translation-timing'
export const REASONING_TRANSLATION_ENGINE_SECTION_ID = 'chat-reasoning-translation-engine'
export const REASONING_TRANSLATION_PROVIDER_BASE_URL_SECTION_ID =
  'chat-reasoning-translation-provider-base-url'
export const REASONING_TRANSLATION_PROVIDER_MODEL_SECTION_ID =
  'chat-reasoning-translation-provider-model'
export const REASONING_TRANSLATION_PROVIDER_KEY_SECTION_ID =
  'chat-reasoning-translation-provider-key'

export const getReasoningTranslationTitle = (t: Translate = translate): string =>
  t('components.settings.nativeChat.reasoningTranslationTitle', 'Reasoning translation')

export const getReasoningTranslationEntriesByKey = createLocalizedCatalog(
  () =>
    ({
      enabled: {
        targetSectionId: REASONING_TRANSLATION_ENABLED_SECTION_ID,
        title: translate(
          'components.settings.nativeChat.reasoningTranslationEnabledTitle',
          'Translate reasoning'
        ),
        description: translate(
          'components.settings.nativeChat.reasoningTranslationEnabledCopy',
          'Translate the agent’s reasoning blocks for display. Off sends no requests.'
        ),
        keywords: searchKeywords([
          ['components.settings.nativeChat.reasoningTranslationSearchReasoning', 'reasoning'],
          ['components.settings.nativeChat.reasoningTranslationSearchThinking', 'thinking']
        ])
      },
      language: {
        targetSectionId: REASONING_TRANSLATION_LANGUAGE_SECTION_ID,
        title: translate(
          'components.settings.nativeChat.reasoningTranslationLanguageTitle',
          'Target language'
        ),
        description: translate(
          'components.settings.nativeChat.reasoningTranslationLanguageCopy',
          'The language translated reasoning is shown in.'
        ),
        keywords: searchKeywords([
          ['components.settings.nativeChat.reasoningTranslationSearchLanguage', 'language']
        ])
      },
      display: {
        targetSectionId: REASONING_TRANSLATION_DISPLAY_SECTION_ID,
        title: translate(
          'components.settings.nativeChat.reasoningTranslationDisplayTitle',
          'Translation layout'
        ),
        description: translate(
          'components.settings.nativeChat.reasoningTranslationDisplayCopy',
          'How a translated reasoning block reads next to its original.'
        )
      },
      timing: {
        targetSectionId: REASONING_TRANSLATION_TIMING_SECTION_ID,
        title: translate(
          'components.settings.nativeChat.reasoningTranslationTimingTitle',
          'Translation timing'
        ),
        description: translate(
          'components.settings.nativeChat.reasoningTranslationTimingCopy',
          'Whether translation follows reasoning as it streams or waits until it finishes.'
        )
      },
      engine: {
        targetSectionId: REASONING_TRANSLATION_ENGINE_SECTION_ID,
        title: translate(
          'components.settings.nativeChat.reasoningTranslationEngineTitle',
          'Translation service'
        ),
        description: translate(
          'components.settings.nativeChat.reasoningTranslationEngineCopy',
          'Which service translates reasoning prose.'
        ),
        keywords: searchKeywords([
          ['components.settings.nativeChat.reasoningTranslationSearchGoogle', 'Google'],
          ['components.settings.nativeChat.reasoningTranslationSearchOpenAi', 'OpenAI']
        ])
      },
      providerBaseUrl: {
        targetSectionId: REASONING_TRANSLATION_PROVIDER_BASE_URL_SECTION_ID,
        title: translate(
          'components.settings.nativeChat.reasoningTranslationProviderBaseUrlTitle',
          'Provider base URL'
        ),
        description: translate(
          'components.settings.nativeChat.reasoningTranslationProviderBaseUrlCopy',
          'OpenAI-compatible chat completions endpoint. Use http:// for localhost only.'
        )
      },
      providerModel: {
        targetSectionId: REASONING_TRANSLATION_PROVIDER_MODEL_SECTION_ID,
        title: translate(
          'components.settings.nativeChat.reasoningTranslationProviderModelTitle',
          'Provider model'
        ),
        description: translate(
          'components.settings.nativeChat.reasoningTranslationProviderModelCopy',
          'Model name the translation endpoint expects.'
        )
      },
      providerKey: {
        targetSectionId: REASONING_TRANSLATION_PROVIDER_KEY_SECTION_ID,
        title: translate(
          'components.settings.nativeChat.reasoningTranslationProviderKeyTitle',
          'Provider API key'
        ),
        description: translate(
          'components.settings.nativeChat.reasoningTranslationProviderKeyCopy',
          'Optional key for the configured endpoint. Saved on this host; never shown again.'
        )
      }
    }) satisfies Record<string, SettingsSearchEntry>
)

export function getReasoningTranslationSearchEntries(t?: Translate): SettingsSearchEntry[] {
  return [
    { title: getReasoningTranslationTitle(t) },
    ...Object.values(getReasoningTranslationEntriesByKey())
  ]
}
