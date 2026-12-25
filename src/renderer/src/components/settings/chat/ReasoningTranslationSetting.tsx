import { useId } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { languageDisplayName } from '@/i18n/ui-intl-formatters'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import {
  REASONING_TRANSLATION_DISPLAYS,
  REASONING_TRANSLATION_ENGINES,
  REASONING_TRANSLATION_TARGET_SETTINGS,
  REASONING_TRANSLATION_TIMINGS,
  type ReasoningTranslationTargetSetting
} from '../../../../../shared/reasoning-translation/types'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SettingsRow, SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { matchesSettingsSearch } from '../search/settings-search'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import {
  getHostSettingUnsupportedNote,
  getHostSettingUpdateFailedMessage,
  useHostSetting,
  useSettingsHostLabel
} from '../host-scope/use-host-setting'
import { notifyReasoningTranslationConfigChanged } from '../../native-chat/messages/reasoning/translation/reasoning-translation-config-events'
import {
  getReasoningTranslationEntriesByKey,
  getReasoningTranslationTitle
} from './reasoning-translation-search'
import { ReasoningTranslationProviderSetting } from './ReasoningTranslationProviderSetting'

export function ReasoningTranslationSetting({
  settings,
  updateSettings,
  hostScope,
  forceVisible = false
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
  hostScope: SettingsHostScope
  forceVisible?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const query = useAppStoreKey('settingsSearchQuery')
  const entries = getReasoningTranslationEntriesByKey()
  const hostLabel = useSettingsHostLabel(hostScope.target)
  const labelId = useId()
  const updateFailedMessage = getHostSettingUpdateFailedMessage(hostLabel, t)
  const hostArgs = {
    owner: hostScope.target,
    available: hostScope.available,
    localSettings: settings,
    updateLocalSettings: updateSettings,
    updateFailedMessage
  }
  const enabled = useHostSetting({ ...hostArgs, settingKey: 'reasoningTranslationEnabled' })
  const language = useHostSetting({
    ...hostArgs,
    settingKey: 'reasoningTranslationTargetLanguage'
  })
  const display = useHostSetting({ ...hostArgs, settingKey: 'reasoningTranslationDisplay' })
  const timing = useHostSetting({ ...hostArgs, settingKey: 'reasoningTranslationTiming' })
  const engine = useHostSetting({ ...hostArgs, settingKey: 'reasoningTranslationEngine' })

  if (!forceVisible && !matchesSettingsSearch(query, Object.values(entries))) {
    return null
  }

  const unsupported =
    enabled.setting.state === 'unsupported' ||
    language.setting.state === 'unsupported' ||
    display.setting.state === 'unsupported' ||
    timing.setting.state === 'unsupported' ||
    engine.setting.state === 'unsupported'
  const readOnly =
    enabled.readOnly || language.readOnly || display.readOnly || timing.readOnly || engine.readOnly
  const enabledValue = enabled.setting.state === 'ready' ? enabled.setting.value : null
  const languageValue = language.setting.state === 'ready' ? language.setting.value : null
  const displayValue = display.setting.state === 'ready' ? display.setting.value : null
  const timingValue = timing.setting.state === 'ready' ? timing.setting.value : null
  const engineValue = engine.setting.state === 'ready' ? engine.setting.value : null
  const controlsDisabled = unsupported || readOnly || !hostScope.available

  const notify = (): void => notifyReasoningTranslationConfigChanged()
  const updateEnabled = (value: boolean): void => {
    void enabled.update(value).then(notify)
  }
  const updateEngine = (value: GlobalSettings['reasoningTranslationEngine']): void => {
    void engine.update(value).then(notify)
  }
  const description = (fallback: string): string =>
    unsupported ? getHostSettingUnsupportedNote(hostLabel, t) : fallback

  return (
    <SettingsGroup id="chat-reasoning-translation" title={getReasoningTranslationTitle(t)}>
      <SearchableSetting
        {...entries.enabled}
        id={entries.enabled.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.enabled.title}
          description={description(entries.enabled.description ?? '')}
          checked={enabledValue === true}
          ariaLabel={entries.enabled.title}
          disabled={controlsDisabled || enabledValue === null}
          setting="reasoningTranslationEnabled"
          onChange={updateEnabled}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.language}
        id={entries.language.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsRow
          label={entries.language.title}
          description={description(entries.language.description ?? '')}
          labelId={`${labelId}-language`}
          setting="reasoningTranslationTargetLanguage"
          control={
            <Select
              value={languageValue ?? ''}
              disabled={controlsDisabled || languageValue === null}
              onValueChange={(value) => {
                if (
                  value === 'ui' ||
                  REASONING_TRANSLATION_TARGET_SETTINGS.includes(
                    value as ReasoningTranslationTargetSetting
                  )
                ) {
                  void language.update(value as ReasoningTranslationTargetSetting).then(notify)
                }
              }}
            >
              <SelectTrigger size="sm" className="min-w-40" aria-labelledby={`${labelId}-language`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REASONING_TRANSLATION_TARGET_SETTINGS.map((tag) => (
                  <SelectItem key={tag} value={tag}>
                    {tag === 'ui'
                      ? t(
                          'components.settings.nativeChat.reasoningTranslationUseUiLanguage',
                          'Use app language'
                        )
                      : languageDisplayName(tag)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.display}
        id={entries.display.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsRow
          label={entries.display.title}
          description={entries.display.description}
          labelId={`${labelId}-display`}
          setting="reasoningTranslationDisplay"
          control={
            <Select
              value={displayValue ?? ''}
              disabled={controlsDisabled || displayValue === null}
              onValueChange={(value) => {
                if (
                  value === 'replace' ||
                  value === 'below' ||
                  value === 'sideBySide' ||
                  value === 'toggle'
                ) {
                  void display.update(value).then(notify)
                }
              }}
            >
              <SelectTrigger size="sm" className="min-w-40" aria-labelledby={`${labelId}-display`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REASONING_TRANSLATION_DISPLAYS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {value === 'replace'
                      ? t(
                          'components.settings.nativeChat.reasoningTranslationDisplayReplace',
                          'Translation only'
                        )
                      : value === 'below'
                        ? t(
                            'components.settings.nativeChat.reasoningTranslationDisplayBelow',
                            'Translation above original'
                          )
                        : value === 'sideBySide'
                          ? t(
                              'components.settings.nativeChat.reasoningTranslationDisplaySideBySide',
                              'Side by side'
                            )
                          : t(
                              'components.settings.nativeChat.reasoningTranslationDisplayToggle',
                              'Translation with a toggle'
                            )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.timing}
        id={entries.timing.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsRow
          label={entries.timing.title}
          description={entries.timing.description}
          labelId={`${labelId}-timing`}
          setting="reasoningTranslationTiming"
          control={
            <Select
              value={timingValue ?? ''}
              disabled={controlsDisabled || timingValue === null}
              onValueChange={(value) => {
                if (value === 'streaming' || value === 'settled') {
                  void timing.update(value).then(notify)
                }
              }}
            >
              <SelectTrigger size="sm" className="min-w-40" aria-labelledby={`${labelId}-timing`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REASONING_TRANSLATION_TIMINGS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {value === 'streaming'
                      ? t(
                          'components.settings.nativeChat.reasoningTranslationTimingStreaming',
                          'While thinking streams'
                        )
                      : t(
                          'components.settings.nativeChat.reasoningTranslationTimingSettled',
                          'After thinking finishes'
                        )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.engine}
        id={entries.engine.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsRow
          label={entries.engine.title}
          description={description(
            engineValue === 'google'
              ? t(
                  'components.settings.nativeChat.reasoningTranslationEngineGoogleCopy',
                  'Reasoning prose is sent to Google’s free translation endpoint.'
                )
              : t(
                  'components.settings.nativeChat.reasoningTranslationEngineProviderCopy',
                  'Reasoning prose is sent to the configured OpenAI-compatible endpoint.'
                )
          )}
          labelId={`${labelId}-engine`}
          setting="reasoningTranslationEngine"
          control={
            <Select
              value={engineValue ?? ''}
              disabled={controlsDisabled || engineValue === null}
              onValueChange={(value) => {
                if (value === 'google' || value === 'openaiCompatible') {
                  updateEngine(value)
                }
              }}
            >
              <SelectTrigger size="sm" className="min-w-40" aria-labelledby={`${labelId}-engine`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REASONING_TRANSLATION_ENGINES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {value === 'google'
                      ? t(
                          'components.settings.nativeChat.reasoningTranslationEngineGoogle',
                          'Google (free, no key)'
                        )
                      : t(
                          'components.settings.nativeChat.reasoningTranslationEngineProvider',
                          'OpenAI-compatible endpoint'
                        )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      </SearchableSetting>
      <ReasoningTranslationProviderSetting
        hostScope={hostScope}
        hostLabel={hostLabel}
        disabled={controlsDisabled}
        forceVisible={forceVisible}
      />
      {enabledValue === true ? (
        <p className="px-1 py-2 text-xs text-muted-foreground">
          {t(
            'components.settings.nativeChat.reasoningTranslationPrivacy',
            'Code, paths, URLs and commands stay on this host; credentials are redacted before prose is sent. Prefer a local endpoint for private reasoning.'
          )}
        </p>
      ) : null}
    </SettingsGroup>
  )
}
