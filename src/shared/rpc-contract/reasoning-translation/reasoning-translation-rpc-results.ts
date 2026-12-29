import type {
  ReasoningTranslationProviderStatus,
  ReasoningTranslationResult
} from '../../reasoning-translation/types'

export type ReasoningTranslationRpcResults = {
  'reasoningTranslation.provider.clear': ReasoningTranslationProviderStatus
  'reasoningTranslation.provider.set': ReasoningTranslationProviderStatus
  'reasoningTranslation.provider.status': ReasoningTranslationProviderStatus
  'reasoningTranslation.translate': ReasoningTranslationResult
}
