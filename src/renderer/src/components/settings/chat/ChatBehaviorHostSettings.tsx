import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import type { SettingsSearchEntry } from '../search/settings-search'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { NativeChatShellEnvironmentSetting } from './NativeChatShellEnvironmentSetting'
import { ChatGlobalInstructionsSetting } from './ChatGlobalInstructionsSetting'

type ChatBehaviorHostSettingsProps = {
  entries: {
    shellEnvironment: SettingsSearchEntry
    globalInstructions: SettingsSearchEntry
  }
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  hostScope: SettingsHostScope
  forceVisible: boolean
}

export function ChatBehaviorHostSettings({
  entries,
  settings,
  updateSettings,
  hostScope,
  forceVisible
}: ChatBehaviorHostSettingsProps): React.JSX.Element {
  return (
    <>
      <SearchableSetting
        {...entries.shellEnvironment}
        id={entries.shellEnvironment.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <NativeChatShellEnvironmentSetting
          settings={settings}
          updateSettings={updateSettings}
          hostScope={hostScope}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.globalInstructions}
        id={entries.globalInstructions.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <ChatGlobalInstructionsSetting settings={settings} hostScope={hostScope} />
      </SearchableSetting>
    </>
  )
}
