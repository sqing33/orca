import type { Translate } from '@/i18n/use-translate'
import { SettingsHostScopeUnavailableNotice } from '../../host-scope/SettingsHostScopePicker'
import { getHostSettingUnsupportedNote } from '../../host-scope/use-host-setting'

export function selfHostedRelayHostScopeNotice(args: {
  remoteEnvironmentId: string | null
  available: boolean | undefined
  hostVerified: boolean
  hostCapable: boolean
  hostConnected: boolean
  hostLabel: string
  t: Translate
}): React.JSX.Element | null {
  const { remoteEnvironmentId, available, hostVerified, hostCapable, hostConnected, hostLabel, t } =
    args
  if (!remoteEnvironmentId) {
    return null
  }
  if (available === false) {
    return (
      <div data-settings-section="self-hosted-relay" className="scroll-mt-8 px-4 py-2">
        <SettingsHostScopeUnavailableNotice />
      </div>
    )
  }
  if (!hostVerified) {
    return (
      <div data-settings-section="self-hosted-relay" className="scroll-mt-8 px-4 py-2">
        <p className="text-sm text-muted-foreground">
          {t('auto.components.settings.RuntimeEnvironmentsPane.serverChecking', 'Checking…')}
        </p>
      </div>
    )
  }
  if (!hostCapable) {
    return (
      <div data-settings-section="self-hosted-relay" className="scroll-mt-8 px-4 py-2">
        <p className="text-sm text-muted-foreground">
          {getHostSettingUnsupportedNote(hostLabel, t)}
        </p>
      </div>
    )
  }
  if (!hostConnected) {
    return (
      <div data-settings-section="self-hosted-relay" className="scroll-mt-8 px-4 py-2">
        <p className="text-sm text-muted-foreground">
          {t(
            'selfHostedRelay.remoteHostOffline',
            '{{host}} is offline. Reconnect to {{host}} to change its relay settings.',
            { host: hostLabel }
          )}
        </p>
      </div>
    )
  }
  return null
}
