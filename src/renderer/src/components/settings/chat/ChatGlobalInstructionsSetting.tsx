import { useId, useState } from 'react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { AGENT_GLOBAL_INSTRUCTIONS_MAX_LENGTH } from '../../../../../shared/agent-instructions/agent-global-instructions'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import { Label } from '../../ui/label'
import { Textarea } from '../../ui/textarea'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import {
  getHostSettingUnsupportedNote,
  getHostSettingUpdateFailedMessage,
  useHostSetting,
  useSettingsHostLabel
} from '../host-scope/use-host-setting'
import { appStoreActions } from '@/store/actions'
import { getChatGlobalInstructionsSearchEntry } from './chat-global-instructions-search'

export function ChatGlobalInstructionsSetting({
  settings,
  hostScope
}: {
  settings: GlobalSettings
  hostScope: SettingsHostScope
}): React.JSX.Element {
  const t = useTranslate()
  const fieldId = useId()
  const hostLabel = useSettingsHostLabel(hostScope.target)
  const entry = getChatGlobalInstructionsSearchEntry()
  const { setting, readOnly, update } = useHostSetting({
    owner: hostScope.target,
    available: hostScope.available,
    settingKey: 'agentGlobalInstructions',
    localSettings: settings,
    updateLocalSettings: appStoreActions.updateSettingsOrThrow,
    updateFailedMessage: getHostSettingUpdateFailedMessage(hostLabel, t)
  })
  const saved = setting.state === 'ready' ? setting.value : ''
  const [draft, setDraft] = useState(saved)
  const [base, setBase] = useState(saved)
  const [saving, setSaving] = useState(false)
  // Follow the host's value when it arrives or the host changes, unless an edit is in progress.
  if (base !== saved && draft === base) {
    setBase(saved)
    setDraft(saved)
  }
  const disabled = setting.state !== 'ready' || readOnly
  const dirty = draft !== saved && !disabled
  const save = (): void => {
    if (!dirty || saving) {
      return
    }
    setSaving(true)
    void update(draft).finally(() => setSaving(false))
  }
  return (
    <div data-settings-row="" className="space-y-2 py-3">
      <div className="space-y-1">
        <Label htmlFor={fieldId}>{entry.title}</Label>
        <p className="text-xs text-muted-foreground">
          {setting.state === 'unsupported'
            ? getHostSettingUnsupportedNote(hostLabel, t)
            : entry.description}
        </p>
      </div>
      <Textarea
        id={fieldId}
        value={draft}
        rows={4}
        spellCheck={false}
        disabled={disabled}
        maxLength={AGENT_GLOBAL_INSTRUCTIONS_MAX_LENGTH}
        onChange={(event) => setDraft(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" disabled={!dirty || saving} onClick={save}>
          {t('components.settings.nativeChat.globalInstructionsSave', 'Save')}
        </Button>
      </div>
    </div>
  )
}
