import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import { validateEnrollmentPassword } from '../../../../../../shared/remote-runtime/pairing/enrollment-password'
import type { HostDirectoryEntry } from '../../../../../../shared/remote-runtime/relay/self-hosted-directory-contract'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SelfHostedRelayHostEnrollmentStatus } from '../../../../../../preload/api/self-hosted-relay-api'

import { SelfHostedRelayConfigCard } from './SelfHostedRelayConfigCard'
import type { SelfHostedRelaySelection } from './SelfHostedRelayConfigCard'
import { SelfHostedRelayHostEnrollmentCard } from './SelfHostedRelayHostEnrollmentCard'
import { SelfHostedRelayHostsPanel } from './SelfHostedRelayHostsPanel'
import { selfHostedRelayHostScopeNotice } from './self-hosted-relay-host-scope-notice'
import { useSelfHostedRelayHostScope } from './use-self-hosted-relay-host-scope'

type SelfHostedRelaySectionProps = {
  loadEnvironments: () => Promise<void>
  connectEnvironment: (environment: PublicKnownRuntimeEnvironment) => Promise<boolean>
  hostScope?: SettingsHostScope
}

function passwordFailureText(reason: string, t: ReturnType<typeof useTranslate>): string {
  switch (reason) {
    case 'too_short':
      return t('selfHostedRelay.passwordTooShort', 'Use at least 8 characters.')
    case 'too_long':
      return t('selfHostedRelay.passwordTooLong', 'Password is too long.')
    case 'needs_letter':
      return t('selfHostedRelay.passwordNeedsLetter', 'Include at least one letter.')
    case 'needs_digit':
      return t('selfHostedRelay.passwordNeedsDigit', 'Include at least one digit.')
    case 'whitespace':
      return t('selfHostedRelay.passwordWhitespace', 'Password cannot contain spaces.')
    default:
      return t('selfHostedRelay.passwordInvalid', 'Password is not valid.')
  }
}

export function SelfHostedRelaySection({
  loadEnvironments,
  connectEnvironment,
  hostScope
}: SelfHostedRelaySectionProps): React.JSX.Element | null {
  const t = useTranslate()
  const localMountedRef = useMountedRef()
  const {
    remoteEnvironmentId,
    api,
    hostConnected,
    hostCapable,
    hostVerified,
    hostLabel,
    canUseHost
  } = useSelfHostedRelayHostScope(hostScope)
  const [selfHosted, setSelfHosted] = useState(false)
  const [relayUrl, setRelayUrl] = useState<string | null>(null)
  const [hostStatus, setHostStatus] = useState<SelfHostedRelayHostEnrollmentStatus | null>(null)
  const [password, setPassword] = useState('')
  const [generatedKey, setGeneratedKey] = useState<string | null>(null)
  const [savingPassword, setSavingPassword] = useState(false)
  const [hosts, setHosts] = useState<HostDirectoryEntry[]>([])
  const [loadingHosts, setLoadingHosts] = useState(false)
  const [enrollTarget, setEnrollTarget] = useState<HostDirectoryEntry | null>(null)
  const [enrollPassword, setEnrollPassword] = useState('')
  const [enrolling, setEnrolling] = useState(false)
  const [enrollError, setEnrollError] = useState<string | null>(null)
  const [selection, setSelection] = useState<SelfHostedRelaySelection>('official')
  const [configUrl, setConfigUrl] = useState('')
  const [configAccessKey, setConfigAccessKey] = useState('')
  const [savingConfig, setSavingConfig] = useState(false)
  const [configError, setConfigError] = useState<string | null>(null)

  const refreshStatus = useCallback(async (): Promise<void> => {
    if (!api) {
      return
    }
    try {
      const status = await api.getStatus()
      if (!localMountedRef.current) {
        return
      }
      setSelfHosted(status.selfHosted)
      setRelayUrl(status.url)
      setHostStatus(status.hostEnrollment)
      setSelection(status.selfHosted ? 'self-hosted' : 'official')
      setConfigUrl(status.url ?? '')
    } catch {
      /* Settings remains usable without the optional self-hosted relay bridge. */
    }
  }, [api, localMountedRef])

  const refreshHosts = useCallback(async (): Promise<void> => {
    if (!api) {
      return
    }
    setLoadingHosts(true)
    try {
      const result = await api.listHosts()
      if (!localMountedRef.current) {
        return
      }
      if (result.available && 'hosts' in result && !('error' in result)) {
        setHosts(result.hosts)
      } else if (result.available && 'error' in result) {
        setHosts([])
        toast.error(t('selfHostedRelay.listHostsFailed', 'Could not load self-hosted relay hosts.'))
      } else {
        setHosts([])
      }
    } catch (error) {
      if (localMountedRef.current) {
        toast.error(
          readIpcErrorDetail(error) ??
            t('selfHostedRelay.listHostsFailed', 'Could not load self-hosted relay hosts.')
        )
      }
    } finally {
      if (localMountedRef.current) {
        setLoadingHosts(false)
      }
    }
  }, [api, localMountedRef, t])

  useEffect(() => {
    if (!api || !canUseHost) {
      return
    }
    void refreshStatus()
  }, [api, canUseHost, refreshStatus])

  useEffect(() => {
    if (!api || !canUseHost || !selfHosted) {
      return
    }
    void refreshHosts()
  }, [api, canUseHost, selfHosted, refreshHosts])

  if (!api) {
    return null
  }

  const hostScopeNotice = selfHostedRelayHostScopeNotice({
    remoteEnvironmentId,
    available: hostScope?.available,
    hostVerified,
    hostCapable,
    hostConnected,
    hostLabel,
    t
  })
  if (hostScopeNotice) {
    return hostScopeNotice
  }

  const changeSelection = async (next: SelfHostedRelaySelection): Promise<void> => {
    setConfigError(null)
    if (next === selection) {
      return
    }
    if (next === 'self-hosted') {
      setSelection('self-hosted')
      return
    }
    if (!selfHosted) {
      setSelection('official')
      return
    }
    try {
      const status = await api.clearConfig()
      if (!localMountedRef.current) {
        return
      }
      setSelfHosted(status.selfHosted)
      setRelayUrl(status.url)
      setHostStatus(status.hostEnrollment)
      setSelection('official')
      setConfigAccessKey('')
      toast.success(t('selfHostedRelay.switchedToOfficial', 'Now using the official Orca service.'))
    } catch (error) {
      toast.error(
        readIpcErrorDetail(error) ??
          t('selfHostedRelay.switchModeFailed', 'Could not change the relay connection.')
      )
    }
  }

  const saveConfig = async (): Promise<void> => {
    setSavingConfig(true)
    setConfigError(null)
    try {
      const result = await api.setConfig({ url: configUrl, relayAccessKey: configAccessKey })
      if (!result.ok) {
        setConfigError(
          result.reason === 'invalid_url'
            ? t(
                'selfHostedRelay.invalidRelayUrl',
                'Enter a relay URL such as https://relay.example.internal.'
              )
            : t('selfHostedRelay.missingRelayAccessKey', 'Enter the Relay access key.')
        )
      } else if (localMountedRef.current) {
        setSelfHosted(result.status.selfHosted)
        setRelayUrl(result.status.url)
        setHostStatus(result.status.hostEnrollment)
        setSelection(result.status.selfHosted ? 'self-hosted' : 'official')
        setConfigAccessKey('')
        toast.success(
          t(
            'selfHostedRelay.configSavedRestart',
            'Saved. Restart Orca to use the self-hosted relay.'
          )
        )
      }
    } catch (error) {
      toast.error(
        readIpcErrorDetail(error) ??
          t('selfHostedRelay.configSaveFailed', 'Could not save the self-hosted relay settings.')
      )
    }
    if (localMountedRef.current) {
      setSavingConfig(false)
    }
  }

  const applyHostStatus = (status: SelfHostedRelayHostEnrollmentStatus): void => {
    if (localMountedRef.current) {
      setHostStatus(status)
    }
  }

  const savePassword = async (): Promise<void> => {
    const validation = validateEnrollmentPassword(password)
    if (!validation.ok) {
      toast.error(passwordFailureText(validation.reason, t))
      return
    }
    setSavingPassword(true)
    try {
      const result = await api.setHostPassword({ password })
      if (!result.ok) {
        toast.error(passwordFailureText(result.reason, t))
        return
      }
      applyHostStatus(result.status)
      setPassword('')
      setGeneratedKey(null)
      toast.success(t('selfHostedRelay.passwordSaved', 'Connection password saved.'))
    } catch (error) {
      toast.error(
        readIpcErrorDetail(error) ??
          t('selfHostedRelay.passwordSaveFailed', 'Could not save connection password.')
      )
    } finally {
      if (localMountedRef.current) {
        setSavingPassword(false)
      }
    }
  }

  const generateKey = async (): Promise<void> => {
    setSavingPassword(true)
    try {
      const result = await api.generateHostKey()
      applyHostStatus(result.status)
      if (localMountedRef.current) {
        setGeneratedKey(result.key)
        setPassword('')
      }
      toast.success(t('selfHostedRelay.keyGenerated', 'Connection key generated.'))
    } catch (error) {
      toast.error(
        readIpcErrorDetail(error) ??
          t('selfHostedRelay.keyGenerateFailed', 'Could not generate connection key.')
      )
    } finally {
      if (localMountedRef.current) {
        setSavingPassword(false)
      }
    }
  }

  const setEnabled = async (enabled: boolean): Promise<void> => {
    try {
      const result = await api.setHostEnrollmentEnabled({ enabled })
      applyHostStatus(result.status)
      if (enabled && !result.ok) {
        toast.error(
          t(
            'selfHostedRelay.enableNeedsPassword',
            'Set a connection password or generate a key first.'
          )
        )
      }
      void refreshHosts()
    } catch (error) {
      toast.error(
        readIpcErrorDetail(error) ??
          t('selfHostedRelay.enableToggleFailed', 'Could not change connection password setting.')
      )
    }
  }

  const clearPassword = async (): Promise<void> => {
    try {
      const status = await api.clearHostPassword()
      applyHostStatus(status)
      if (localMountedRef.current) {
        setGeneratedKey(null)
        setPassword('')
      }
      void refreshHosts()
    } catch (error) {
      toast.error(
        readIpcErrorDetail(error) ??
          t('selfHostedRelay.clearFailed', 'Could not clear connection password.')
      )
    }
  }

  const submitEnroll = async (): Promise<void> => {
    const target = enrollTarget
    if (!target) {
      return
    }
    if (!enrollPassword) {
      setEnrollError(t('selfHostedRelay.passwordRequired', 'Enter the connection password or key.'))
      return
    }
    setEnrolling(true)
    setEnrollError(null)
    try {
      const result = await api.enrollHost({
        relayHostId: target.relayHostId,
        hostPublicKeyB64: target.hostPublicKeyB64,
        name: target.displayName,
        password: enrollPassword
      })
      if (!result.ok) {
        setEnrollError(result.message)
        return
      }
      if (localMountedRef.current) {
        setEnrollTarget(null)
        setEnrollPassword('')
      }
      toast.success(
        result.updatedExisting
          ? t('selfHostedRelay.updatedHost', 'Updated connection to {{name}}.', {
              name: target.displayName
            })
          : t('selfHostedRelay.enrolledHost', 'Connected to {{name}}.', {
              name: target.displayName
            })
      )
      await loadEnvironments()
      await connectEnvironment(result.environment)
      void refreshHosts()
    } catch (error) {
      if (localMountedRef.current) {
        setEnrollError(
          readIpcErrorDetail(error) ??
            t('selfHostedRelay.enrollFailed', 'Could not connect to that host.')
        )
      }
    } finally {
      if (localMountedRef.current) {
        setEnrolling(false)
      }
    }
  }

  const resetEnrollDialog = (): void => {
    setEnrollTarget(null)
    setEnrollPassword('')
    setEnrollError(null)
  }

  const busy = savingPassword || enrolling
  const hasPassword = hostStatus?.hasPassword === true
  const enabled = hostStatus?.enabled === true

  return (
    <div data-settings-section="self-hosted-relay" className="scroll-mt-8 space-y-4">
      <div className="space-y-1 border-x border-transparent px-4">
        <h3 className="text-xs font-medium text-muted-foreground">
          {t('selfHostedRelay.sectionTitle', 'Self-hosted relay')}
        </h3>
        {relayUrl ? <p className="truncate text-xs text-muted-foreground">{relayUrl}</p> : null}
      </div>

      <SelfHostedRelayConfigCard
        selection={selection}
        url={configUrl}
        relayAccessKey={configAccessKey}
        savedUrl={selfHosted ? relayUrl : null}
        saving={savingConfig}
        error={configError}
        onSelectionChange={(next) => void changeSelection(next)}
        onUrlChange={setConfigUrl}
        onRelayAccessKeyChange={setConfigAccessKey}
        onSave={() => void saveConfig()}
      />

      {selfHosted ? (
        <>
          <SelfHostedRelayHostEnrollmentCard
            enabled={enabled}
            hasPassword={hasPassword}
            busy={busy}
            password={password}
            generatedKey={generatedKey}
            onPasswordChange={(value) => {
              setPassword(value)
              setGeneratedKey(null)
            }}
            onSavePassword={() => void savePassword()}
            onGenerateKey={() => void generateKey()}
            onClearPassword={() => void clearPassword()}
            onEnabledChange={(next) => void setEnabled(next)}
          />

          <SelfHostedRelayHostsPanel
            hosts={hosts}
            loadingHosts={loadingHosts}
            enrollTarget={enrollTarget}
            enrollPassword={enrollPassword}
            enrolling={enrolling}
            enrollError={enrollError}
            onRefresh={() => void refreshHosts()}
            onConnectClick={(host) => {
              setEnrollError(null)
              setEnrollPassword('')
              setEnrollTarget(host)
            }}
            onEnrollPasswordChange={setEnrollPassword}
            onCloseDialog={() => {
              if (!enrolling) {
                resetEnrollDialog()
              }
            }}
            onCancelDialog={resetEnrollDialog}
            onSubmitEnroll={() => void submitEnroll()}
          />
        </>
      ) : null}
    </div>
  )
}
