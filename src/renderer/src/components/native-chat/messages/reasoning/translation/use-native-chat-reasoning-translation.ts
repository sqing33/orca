import { useCallback, useEffect, useRef, useState } from 'react'
import { useIntlLocale } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { ReasoningTranslationCache } from '../../../../../../../shared/reasoning-translation/cache'
import { reasoningTranslationCacheKey } from '../../../../../../../shared/reasoning-translation/cache-key'
import {
  BATCH_CHARS,
  MIN_BATCH_CHARS,
  planReasoningBatch
} from '../../../../../../../shared/reasoning-translation/segments'
import {
  REASONING_TRANSLATION_MAX_REQUEST_CHARS,
  resolveReasoningTranslationTargetLanguage,
  type ReasoningTranslationTargetLanguage
} from '../../../../../../../shared/reasoning-translation/types'
import {
  useNativeChatReasoningTranslationHost,
  type NativeChatReasoningTranslationConfig
} from './native-chat-reasoning-translation-context'

export type NativeChatReasoningTranslationStatus = 'idle' | 'translating' | 'done' | 'failed'

type TranslationState = {
  readonly translated: string
  readonly status: NativeChatReasoningTranslationStatus
  readonly error: string | null
}

type LatestInput = {
  readonly text: string
  readonly streaming: boolean
  readonly open: boolean
  readonly active: boolean
  readonly config: NativeChatReasoningTranslationConfig | null
  readonly target: RuntimeClientTarget
  readonly scopeKey: string
  readonly messageId: string
  readonly targetLanguage: ReasoningTranslationTargetLanguage
}

const INITIAL_STATE: TranslationState = { translated: '', status: 'idle', error: null }
const cache = new ReasoningTranslationCache()

export function useNativeChatReasoningTranslation(input: {
  messageId: string
  text: string
  streaming: boolean
  open: boolean
}): TranslationState & { translatedUntil: number; retry: () => void } {
  const host = useNativeChatReasoningTranslationHost()
  const intlLocale = useIntlLocale()
  const config = host?.config ?? null
  const target = host?.target ?? ({ kind: 'local' } as const)
  const scopeKey = host?.scopeKey ?? ''
  const active = config?.reasoningTranslationEnabled === true
  const targetLanguage: ReasoningTranslationTargetLanguage =
    config === null
      ? 'en'
      : resolveReasoningTranslationTargetLanguage(
          config.reasoningTranslationTargetLanguage,
          intlLocale
        )

  const [state, setState] = useState<TranslationState>(INITIAL_STATE)
  const latestRef = useRef<LatestInput>({
    text: input.text,
    streaming: input.streaming,
    open: input.open,
    active,
    config,
    target,
    scopeKey,
    messageId: input.messageId,
    targetLanguage
  })
  const offsetRef = useRef(0)
  const prefixRef = useRef('')
  const translatedRef = useRef('')
  const failedRef = useRef(false)
  const generationRef = useRef(0)
  const busyRef = useRef(false)
  const dirtyRef = useRef(false)
  const disposedRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const startDrainRef = useRef<() => void>(() => {})

  const pushState = useCallback(
    (status: NativeChatReasoningTranslationStatus, error: string | null = null): void => {
      setState({ translated: translatedRef.current, status, error })
    },
    []
  )

  const abortInFlight = useCallback((): void => {
    abortRef.current?.abort()
    abortRef.current = null
  }, [])

  const bumpGeneration = useCallback((): void => {
    generationRef.current++
  }, [])

  const startDrain = useCallback((): void => {
    if (disposedRef.current) {
      return
    }
    if (busyRef.current) {
      dirtyRef.current = true
      return
    }
    if (failedRef.current) {
      return
    }
    busyRef.current = true
    void (async () => {
      try {
        let resetCount = 0
        while (true) {
          const generation = generationRef.current
          const latest = latestRef.current
          if (disposedRef.current || !latest.active || !latest.open || latest.config === null) {
            break
          }
          const source = latest.text
          if (!source.startsWith(prefixRef.current)) {
            if (resetCount++ > 1) {
              break
            }
            abortRef.current?.abort()
            abortRef.current = null
            translatedRef.current = ''
            offsetRef.current = 0
            prefixRef.current = ''
            pushState('idle')
            continue
          }
          if (!source.trim()) {
            if (!latest.streaming) {
              pushState('idle')
            }
            break
          }

          const cacheKey = reasoningTranslationCacheKey({
            target:
              latest.target.kind === 'local'
                ? 'local'
                : `environment:${latest.target.environmentId}`,
            scope: latest.scopeKey,
            messageId: latest.messageId,
            source,
            engine: latest.config.reasoningTranslationEngine,
            providerFingerprint: latest.config.fingerprint,
            targetLanguage: latest.targetLanguage
          })
          if (offsetRef.current === 0) {
            const cached = cache.get(cacheKey)
            if (cached !== null) {
              translatedRef.current = cached
              offsetRef.current = source.length
              prefixRef.current = source
              pushState('done')
              break
            }
          }
          if (latest.config.reasoningTranslationTiming === 'settled' && latest.streaming) {
            break
          }
          if (offsetRef.current >= source.length) {
            if (!latest.streaming) {
              if (translatedRef.current) {
                cache.set(cacheKey, translatedRef.current)
              }
              pushState(translatedRef.current ? 'done' : 'idle')
            }
            break
          }

          const maxChars = latest.streaming ? BATCH_CHARS : REASONING_TRANSLATION_MAX_REQUEST_CHARS
          const plan = planReasoningBatch(source, offsetRef.current, latest.streaming, maxChars)
          if (plan === null) {
            break
          }
          if (latest.streaming && plan.text.trim().length < MIN_BATCH_CHARS) {
            break
          }
          if (plan.skipTranslation) {
            translatedRef.current += plan.text
            offsetRef.current = plan.end
            prefixRef.current = source.slice(0, plan.end)
            pushState('translating')
            continue
          }

          pushState('translating')
          const controller = new AbortController()
          abortRef.current = controller
          try {
            const result = await callRuntimeRpc<
              RpcResultByMethod['reasoningTranslation.translate']
            >(
              latest.target,
              'reasoningTranslation.translate',
              { text: plan.text, targetLanguage: latest.targetLanguage },
              {
                signal: controller.signal,
                timeoutMs: 60_000,
                ...(latest.target.kind === 'local' ? { abortableLocal: true } : {})
              }
            )
            if (abortRef.current === controller) {
              abortRef.current = null
            }
            if (
              generation !== generationRef.current ||
              controller.signal.aborted ||
              !latestRef.current.active ||
              !latestRef.current.open
            ) {
              break
            }
            translatedRef.current += result.text
            offsetRef.current = plan.end
            prefixRef.current = source.slice(0, plan.end)
            pushState('translating')
          } catch (error) {
            if (abortRef.current === controller) {
              abortRef.current = null
            }
            if (
              generation !== generationRef.current ||
              controller.signal.aborted ||
              !latestRef.current.active ||
              !latestRef.current.open
            ) {
              break
            }
            failedRef.current = true
            pushState('failed', error instanceof Error ? error.message : 'Translation failed.')
            break
          }
        }
      } finally {
        busyRef.current = false
        if (!disposedRef.current && dirtyRef.current) {
          dirtyRef.current = false
          startDrainRef.current()
        }
      }
    })()
  }, [pushState])

  useEffect(() => {
    latestRef.current = {
      text: input.text,
      streaming: input.streaming,
      open: input.open,
      active,
      config,
      target,
      scopeKey,
      messageId: input.messageId,
      targetLanguage
    }
  })

  useEffect(() => {
    startDrainRef.current = startDrain
  }, [startDrain])

  useEffect(() => {
    disposedRef.current = false
    return () => {
      disposedRef.current = true
      dirtyRef.current = false
      abortInFlight()
      bumpGeneration()
    }
  }, [abortInFlight, bumpGeneration])

  const identityKey = `${target.kind === 'local' ? 'local' : `environment:${target.environmentId}`}|${scopeKey}|${input.messageId}|${config?.reasoningTranslationEngine ?? ''}|${config?.fingerprint ?? ''}|${targetLanguage}|${config?.reasoningTranslationTiming ?? ''}|${active}`

  useEffect(() => {
    abortRef.current?.abort()
    abortRef.current = null
    generationRef.current++
    offsetRef.current = 0
    prefixRef.current = ''
    translatedRef.current = ''
    failedRef.current = false
    dirtyRef.current = false
    setState(INITIAL_STATE)
    if (latestRef.current.active && latestRef.current.open) {
      startDrainRef.current()
    }
  }, [identityKey])

  useEffect(() => {
    if (!input.open) {
      abortInFlight()
      return
    }
    if (active) {
      startDrainRef.current()
    }
  }, [input.text, input.streaming, input.open, active, identityKey, abortInFlight])

  const retry = useCallback((): void => {
    failedRef.current = false
    setState((previous) => ({
      ...previous,
      status: previous.translated ? 'translating' : 'idle',
      error: null
    }))
    startDrainRef.current()
  }, [])

  return { ...state, translatedUntil: offsetRef.current, retry }
}
