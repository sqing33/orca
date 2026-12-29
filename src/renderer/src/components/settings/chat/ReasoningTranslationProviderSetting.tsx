import { useEffect, useMemo, useId, useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type {
  ReasoningTranslationEngine,
  ReasoningTranslationProviderStatus
} from '../../../../../shared/reasoning-translation/types'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroupDisclosure } from '../section-layout/SettingsGroupDisclosure'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { matchesSettingsSearch } from '../search/settings-search'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import { getHostSettingUnsupportedNote } from '../host-scope/use-host-setting'
import { notifyReasoningTranslationConfigChanged } from '../../native-chat/messages/reasoning/translation/reasoning-translation-config-events'
import { getReasoningTranslationEntriesByKey } from './reasoning-translation-search'

type ProviderStatus =
  | { state: 'loading' }
  | { state: 'unsupported' }
  | { state: 'ready'; value: ReasoningTranslationProviderStatus }

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Couldn’t update the translation provider.'
}

export function ReasoningTranslationProviderSetting({
  hostScope,
  hostLabel,
  engine,
  disabled,
  forceVisible
}: {
  hostScope: SettingsHostScope
  hostLabel: string
  engine: ReasoningTranslationEngine | null
  disabled: boolean
  forceVisible: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const query = useAppStoreKey('settingsSearchQuery')
  const entries = getReasoningTranslationEntriesByKey()
  const labelId = useId()
  const environmentId =
    hostScope.target.kind === 'environment' ? hostScope.target.environmentId : null
  const target = useMemo(
    () =>
      environmentId === null
        ? ({ kind: 'local' } as const)
        : ({ kind: 'environment', environmentId } as const),
    [environmentId]
  )
  const [expanded, setExpanded] = useState(engine === 'openaiCompatible')
  const searchQueryActive = query.trim().length > 0
  const providerSearchActive =
    searchQueryActive &&
    matchesSettingsSearch(query, [
      entries.providerBaseUrl,
      entries.providerModel,
      entries.providerKey
    ])
  const forceOpen = searchQueryActive && (forceVisible || providerSearchActive)
  useEffect(() => {
    if (engine !== null) {
      setExpanded(engine === 'openaiCompatible')
    }
  }, [engine])
  const [provider, setProvider] = useState<ProviderStatus>({ state: 'loading' })
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [providerError, setProviderError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setProvider({ state: 'loading' })
    setProviderError(null)
    void callRuntimeRpc<RpcResultByMethod['reasoningTranslation.provider.status']>(
      target,
      'reasoningTranslation.provider.status',
      undefined,
      { timeoutMs: 15_000 }
    ).then(
      (status) => {
        if (cancelled) {
          return
        }
        setProvider({ state: 'ready', value: status })
        setBaseUrl(status.baseUrl)
        setModel(status.model)
      },
      () => {
        if (!cancelled) {
          setProvider({ state: 'unsupported' })
        }
      }
    )
    return () => {
      cancelled = true
    }
  }, [target])

  const providerStatus = provider.state === 'ready' ? provider.value : null
  const unavailable = provider.state === 'unsupported'
  const controlsDisabled = disabled || unavailable
  const description = (fallback: string): string =>
    unavailable ? getHostSettingUnsupportedNote(hostLabel, t) : fallback

  const notify = (): void => notifyReasoningTranslationConfigChanged()
  const saveProvider = async (): Promise<void> => {
    setSaving(true)
    setProviderError(null)
    try {
      const status = await callRuntimeRpc<RpcResultByMethod['reasoningTranslation.provider.set']>(
        target,
        'reasoningTranslation.provider.set',
        {
          baseUrl: baseUrl.trim(),
          model: model.trim(),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {})
        },
        { timeoutMs: 15_000 }
      )
      setProvider({ state: 'ready', value: status })
      setApiKey('')
      notify()
    } catch (error) {
      setProviderError(errorText(error))
    } finally {
      setSaving(false)
    }
  }
  const clearProvider = async (): Promise<void> => {
    setSaving(true)
    setProviderError(null)
    try {
      const status = await callRuntimeRpc<RpcResultByMethod['reasoningTranslation.provider.clear']>(
        target,
        'reasoningTranslation.provider.clear',
        undefined,
        { timeoutMs: 15_000 }
      )
      setProvider({ state: 'ready', value: status })
      setApiKey('')
      notify()
    } catch (error) {
      setProviderError(errorText(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingsGroupDisclosure
      label={t(
        'components.settings.nativeChat.reasoningTranslationProviderDisclosureTitle',
        'Model configuration'
      )}
      open={expanded}
      onOpenChange={setExpanded}
      forceOpen={forceOpen}
    >
      <SearchableSetting
        {...entries.providerBaseUrl}
        id={entries.providerBaseUrl.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsRow
          label={entries.providerBaseUrl.title}
          description={description(entries.providerBaseUrl.description ?? '')}
          labelId={`${labelId}-provider-base-url`}
          note={
            providerError ? (
              <p className="text-xs text-destructive">{providerError}</p>
            ) : providerStatus?.configured ? (
              <p className="text-xs text-muted-foreground">
                {t(
                  'components.settings.nativeChat.reasoningTranslationProviderConfigured',
                  'Configured on this host'
                )}
              </p>
            ) : null
          }
          control={
            <Input
              aria-labelledby={`${labelId}-provider-base-url`}
              value={baseUrl}
              disabled={saving || controlsDisabled}
              placeholder="http://127.0.0.1:11434/v1"
              className="w-96 max-w-full"
              onChange={(event) => setBaseUrl(event.target.value)}
            />
          }
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.providerModel}
        id={entries.providerModel.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsRow
          label={entries.providerModel.title}
          description={entries.providerModel.description}
          labelId={`${labelId}-provider-model`}
          control={
            <Input
              aria-labelledby={`${labelId}-provider-model`}
              value={model}
              disabled={saving || controlsDisabled}
              placeholder="qwen2.5:7b"
              className="w-96 max-w-full"
              onChange={(event) => setModel(event.target.value)}
            />
          }
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.providerKey}
        id={entries.providerKey.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsRow
          label={entries.providerKey.title}
          description={entries.providerKey.description}
          labelId={`${labelId}-provider-key`}
          note={
            providerStatus?.protection === 'plaintext' ? (
              <p className="text-xs text-warning">
                {t(
                  'components.settings.nativeChat.reasoningTranslationProviderPlaintext',
                  'The host keyring is unavailable; the saved key is stored unencrypted.'
                )}
              </p>
            ) : providerStatus?.hasApiKey ? (
              <p className="text-xs text-muted-foreground">
                {t(
                  'components.settings.nativeChat.reasoningTranslationProviderKeySaved',
                  'A key is saved on this host'
                )}
              </p>
            ) : null
          }
          control={
            <div className="flex w-96 max-w-full items-center gap-2">
              <Input
                type="password"
                aria-labelledby={`${labelId}-provider-key`}
                value={apiKey}
                disabled={saving || controlsDisabled}
                placeholder={
                  providerStatus?.hasApiKey
                    ? t(
                        'components.settings.nativeChat.reasoningTranslationProviderKeyPlaceholderSaved',
                        'Leave blank to keep saved key'
                      )
                    : t(
                        'components.settings.nativeChat.reasoningTranslationProviderKeyPlaceholder',
                        'API key (optional)'
                      )
                }
                className="min-w-0 flex-1"
                onChange={(event) => setApiKey(event.target.value)}
              />
              <Button
                type="button"
                size="sm"
                className="shrink-0"
                disabled={saving || controlsDisabled || !baseUrl.trim() || !model.trim()}
                onClick={() => void saveProvider()}
              >
                {t('components.settings.nativeChat.reasoningTranslationProviderSave', 'Save')}
              </Button>
              {providerStatus?.configured ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="shrink-0"
                  disabled={saving || controlsDisabled}
                  onClick={() => void clearProvider()}
                >
                  {t('components.settings.nativeChat.reasoningTranslationProviderClear', 'Clear')}
                </Button>
              ) : null}
            </div>
          }
        />
      </SearchableSetting>
    </SettingsGroupDisclosure>
  )
}
