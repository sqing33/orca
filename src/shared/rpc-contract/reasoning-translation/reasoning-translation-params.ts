import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import {
  REASONING_TRANSLATION_MAX_REQUEST_CHARS,
  REASONING_TRANSLATION_TARGET_LANGUAGES
} from '../../reasoning-translation/types'

export const ReasoningTranslationTranslateParams = lazyZodSchema(() =>
  z
    .object({
      text: z.string().trim().min(1).max(REASONING_TRANSLATION_MAX_REQUEST_CHARS),
      targetLanguage: z.enum(REASONING_TRANSLATION_TARGET_LANGUAGES)
    })
    .strict()
)

export const ReasoningTranslationProviderSetParams = lazyZodSchema(() =>
  z
    .object({
      baseUrl: z.string().trim().min(1).max(2_048),
      model: z.string().trim().min(1).max(256),
      /** Omitted/blank keeps the saved key only while the endpoint is unchanged. */
      apiKey: z.string().trim().max(4_096).optional()
    })
    .strict()
)
