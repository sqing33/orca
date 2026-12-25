/** BCP 47 tags translation providers accept. UI language resolves to one of these. */
export const REASONING_TRANSLATION_TARGET_LANGUAGES = [
  'zh-CN',
  'zh-TW',
  'en',
  'ja',
  'ko',
  'es',
  'fr',
  'de',
  'ru',
  'pt',
  'tr'
] as const

export type ReasoningTranslationTargetLanguage =
  (typeof REASONING_TRANSLATION_TARGET_LANGUAGES)[number]

/** `ui` resolves to the client's current UI language before the RPC call. */
export const REASONING_TRANSLATION_TARGET_SETTINGS = [
  'ui',
  ...REASONING_TRANSLATION_TARGET_LANGUAGES
] as const

export type ReasoningTranslationTargetSetting =
  (typeof REASONING_TRANSLATION_TARGET_SETTINGS)[number]

export const REASONING_TRANSLATION_DISPLAYS = ['replace', 'below', 'sideBySide', 'toggle'] as const

export type ReasoningTranslationDisplay = (typeof REASONING_TRANSLATION_DISPLAYS)[number]

export const REASONING_TRANSLATION_ENGINES = ['google', 'openaiCompatible'] as const

export type ReasoningTranslationEngine = (typeof REASONING_TRANSLATION_ENGINES)[number]

export const REASONING_TRANSLATION_TIMINGS = ['streaming', 'settled'] as const

export type ReasoningTranslationTiming = (typeof REASONING_TRANSLATION_TIMINGS)[number]

export type ReasoningTranslationSettings = {
  reasoningTranslationEnabled: boolean
  reasoningTranslationTargetLanguage: ReasoningTranslationTargetSetting
  reasoningTranslationDisplay: ReasoningTranslationDisplay
  reasoningTranslationTiming: ReasoningTranslationTiming
  reasoningTranslationEngine: ReasoningTranslationEngine
}

export const DEFAULT_REASONING_TRANSLATION_SETTINGS: ReasoningTranslationSettings = {
  reasoningTranslationEnabled: false,
  reasoningTranslationTargetLanguage: 'ui',
  reasoningTranslationDisplay: 'toggle',
  reasoningTranslationTiming: 'streaming',
  reasoningTranslationEngine: 'google'
}

export type ReasoningTranslationProviderProtection = 'sealed' | 'plaintext'

export type ReasoningTranslationProviderStatus = {
  /** True when baseUrl and model are saved. A local no-key endpoint can still be configured. */
  configured: boolean
  baseUrl: string
  model: string
  hasApiKey: boolean
  protection: ReasoningTranslationProviderProtection | null
}

export type ReasoningTranslationResult = {
  text: string
  engine: ReasoningTranslationEngine
}

export const REASONING_TRANSLATION_MAX_REQUEST_CHARS = 4_000

const UI_LOCALE_TARGETS: readonly [RegExp, ReasoningTranslationTargetLanguage][] = [
  [/^zh-hant/i, 'zh-TW'],
  [/^zh-tw/i, 'zh-TW'],
  [/^zh/i, 'zh-CN'],
  [/^ja/i, 'ja'],
  [/^ko/i, 'ko'],
  [/^es/i, 'es'],
  [/^fr/i, 'fr'],
  [/^de/i, 'de'],
  [/^ru/i, 'ru'],
  [/^pt/i, 'pt'],
  [/^tr/i, 'tr'],
  [/^en/i, 'en']
]

/** Resolve the stored target setting against a renderer's current UI locale. */
export function resolveReasoningTranslationTargetLanguage(
  setting: ReasoningTranslationTargetSetting,
  uiLocale: string
): ReasoningTranslationTargetLanguage {
  if (setting !== 'ui') {
    return setting
  }
  const match = UI_LOCALE_TARGETS.find(([pattern]) => pattern.test(uiLocale))
  return match?.[1] ?? 'en'
}
