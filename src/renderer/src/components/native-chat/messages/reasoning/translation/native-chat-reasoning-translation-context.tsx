import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { resolveHostOwnedSetting } from '../../../../../../../shared/settings/host-owned-settings'
import type {
  ReasoningTranslationProviderStatus,
  ReasoningTranslationSettings
} from '../../../../../../../shared/reasoning-translation/types'
import { subscribeReasoningTranslationConfigChanged } from './reasoning-translation-config-events'

export type NativeChatReasoningTranslationConfig = ReasoningTranslationSettings &
  ReasoningTranslationProviderStatus & {
    readonly fingerprint: string
  }

type ContextValue = {
  readonly target: RuntimeClientTarget
  readonly scopeKey: string
  readonly config: NativeChatReasoningTranslationConfig | null
  readonly refresh: () => void
}

const Context = createContext<ContextValue | null>(null)
const LOCAL_TARGET: RuntimeClientTarget = { kind: 'local' }
const SETTINGS_TIMEOUT_MS = 15_000

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

export function NativeChatReasoningTranslationProvider({
  target: requestedTarget,
  scopeKey,
  children
}: {
  target?: RuntimeClientTarget
  scopeKey: string
  children: ReactNode
}): React.JSX.Element {
  const hasTarget = requestedTarget !== undefined
  const environmentId =
    requestedTarget?.kind === 'environment' ? requestedTarget.environmentId : null
  const target = useMemo<RuntimeClientTarget>(
    () => (environmentId === null ? LOCAL_TARGET : { kind: 'environment', environmentId }),
    [environmentId]
  )
  const targetKey = environmentId === null ? 'local' : `environment:${environmentId}`
  const [revision, setRevision] = useState(0)
  const [configState, setConfigState] = useState<{
    targetKey: string
    config: NativeChatReasoningTranslationConfig
  } | null>(null)
  const config = configState?.targetKey === targetKey ? configState.config : null
  const refresh = useCallback(() => setRevision((value) => value + 1), [])

  useEffect(() => subscribeReasoningTranslationConfigChanged(refresh), [refresh])

  useEffect(() => {
    if (!hasTarget) {
      setConfigState(null)
      return
    }
    const abort = new AbortController()
    let cancelled = false
    setConfigState(null)
    void (async () => {
      try {
        const [settingsReply, provider] = await Promise.all([
          callRuntimeRpc<RpcResultByMethod['settings.get']>(target, 'settings.get', undefined, {
            timeoutMs: SETTINGS_TIMEOUT_MS,
            signal: abort.signal
          }),
          callRuntimeRpc<RpcResultByMethod['reasoningTranslation.provider.status']>(
            target,
            'reasoningTranslation.provider.status',
            undefined,
            { timeoutMs: SETTINGS_TIMEOUT_MS, signal: abort.signal }
          )
        ])
        if (cancelled) {
          return
        }
        const raw = recordOf(settingsReply.settings)
        const settings: ReasoningTranslationSettings = {
          reasoningTranslationEnabled: resolveHostOwnedSetting(raw, 'reasoningTranslationEnabled'),
          reasoningTranslationTargetLanguage: resolveHostOwnedSetting(
            raw,
            'reasoningTranslationTargetLanguage'
          ),
          reasoningTranslationDisplay: resolveHostOwnedSetting(raw, 'reasoningTranslationDisplay'),
          reasoningTranslationTiming: resolveHostOwnedSetting(raw, 'reasoningTranslationTiming'),
          reasoningTranslationEngine: resolveHostOwnedSetting(raw, 'reasoningTranslationEngine')
        }
        setConfigState({
          targetKey,
          config: {
            ...settings,
            ...provider,
            fingerprint: provider.configured ? `${provider.baseUrl}|${provider.model}` : ''
          }
        })
      } catch {
        if (!cancelled) {
          setConfigState(null)
        }
      }
    })()
    return () => {
      cancelled = true
      abort.abort()
    }
  }, [hasTarget, target, targetKey, revision])

  const value = useMemo(
    () => ({ target, scopeKey, config, refresh }),
    [target, scopeKey, config, refresh]
  )
  return <Context value={value}>{children}</Context>
}

export function useNativeChatReasoningTranslationHost(): ContextValue | null {
  return useContext(Context)
}
