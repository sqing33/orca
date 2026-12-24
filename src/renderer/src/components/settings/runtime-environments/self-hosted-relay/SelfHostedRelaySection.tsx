import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { copyLinkText } from '@/lib/clipboard/copy-link-text'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { validateEnrollmentPassword } from '../../../../../../shared/remote-runtime/pairing/enrollment-password'
import type { HostDirectoryEntry } from '../../../../../../shared/remote-runtime/relay/self-hosted-directory-contract'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SelfHostedRelayHostEnrollmentStatus } from '../../../../../../preload/api/self-hosted-relay-api'

type SelfHostedRelaySectionProps = {
  loadEnvironments: () => Promise<void>
  connectEnvironment: (environment: PublicKnownRuntimeEnvironment) => Promise<boolean>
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
  connectEnvironment
}: SelfHostedRelaySectionProps): React.JSX.Element | null {
  const t = useTranslate()
  const localMountedRef = useMountedRef()
  const api = window.api.selfHostedRelay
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
    if (!api) {
      return
    }
    void refreshStatus()
  }, [api, refreshStatus])

  useEffect(() => {
    if (!api || !selfHosted) {
      return
    }
    void refreshHosts()
  }, [api, selfHosted, refreshHosts])

  if (!api || !selfHosted) {
    return null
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
      toast.success(t('selfHostedRelay.passwordSaved', 'Enrollment password saved.'))
    } catch (error) {
      toast.error(
        readIpcErrorDetail(error) ??
          t('selfHostedRelay.passwordSaveFailed', 'Could not save enrollment password.')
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
      toast.success(t('selfHostedRelay.keyGenerated', 'Enrollment key generated.'))
    } catch (error) {
      toast.error(
        readIpcErrorDetail(error) ??
          t('selfHostedRelay.keyGenerateFailed', 'Could not generate enrollment key.')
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
          t('selfHostedRelay.enableNeedsPassword', 'Set a password or generate a key first.')
        )
      }
      void refreshHosts()
    } catch (error) {
      toast.error(
        readIpcErrorDetail(error) ??
          t('selfHostedRelay.enableToggleFailed', 'Could not change enrollment setting.')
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
          t('selfHostedRelay.clearFailed', 'Could not clear enrollment password.')
      )
    }
  }

  const submitEnroll = async (): Promise<void> => {
    const target = enrollTarget
    if (!target) {
      return
    }
    if (!enrollPassword) {
      setEnrollError(t('selfHostedRelay.passwordRequired', 'Enter the host password or key.'))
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

      <div className="space-y-3 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 className="text-sm font-medium">
              {t('selfHostedRelay.hostEnrollmentTitle', 'Allow new devices to join this computer')}
            </h4>
            <p className="text-xs text-muted-foreground">
              {t(
                'selfHostedRelay.hostEnrollmentDescription',
                'Set a password or generate a one-time key. Devices that join with it get their own credential.'
              )}
            </p>
          </div>
          <Switch
            checked={enabled}
            disabled={!hasPassword || busy}
            aria-label={t('selfHostedRelay.enableEnrollmentLabel', 'Allow password enrollment')}
            onCheckedChange={(next) => void setEnabled(next)}
          />
        </div>

        {hasPassword ? (
          <p className="text-xs text-muted-foreground">
            {t('selfHostedRelay.passwordConfigured', 'Enrollment is configured.')}
          </p>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="self-hosted-enrollment-password" variant="settings">
            {t('selfHostedRelay.passwordLabel', 'Enrollment password')}
          </Label>
          <div className="flex gap-2">
            <Input
              id="self-hosted-enrollment-password"
              type="password"
              autoComplete="new-password"
              value={password}
              placeholder={t(
                'selfHostedRelay.passwordPlaceholder',
                'At least 8 characters with a letter and a digit'
              )}
              onChange={(event) => {
                setPassword(event.target.value)
                setGeneratedKey(null)
              }}
            />
            <Button
              type="button"
              variant="outline"
              disabled={busy || password.length === 0}
              onClick={() => void savePassword()}
            >
              {t('selfHostedRelay.savePassword', 'Save')}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void generateKey()}
          >
            {t('selfHostedRelay.generateKey', 'Generate key')}
          </Button>
          {hasPassword ? (
            <Button
              type="button"
              variant="ghost-muted-destructive"
              disabled={busy}
              onClick={() => void clearPassword()}
            >
              {t('selfHostedRelay.clearPassword', 'Clear password')}
            </Button>
          ) : null}
        </div>

        {generatedKey ? (
          <div className="space-y-1.5 rounded-md border border-border bg-muted/40 p-3">
            <Label htmlFor="self-hosted-generated-key" variant="settings">
              {t('selfHostedRelay.generatedKeyLabel', 'Generated key')}
            </Label>
            <p className="text-xs text-muted-foreground">
              {t(
                'selfHostedRelay.generatedKeyHint',
                'Copy this key to the other device now. It cannot be shown again.'
              )}
            </p>
            <div className="flex gap-2">
              <Input
                id="self-hosted-generated-key"
                readOnly
                variant="code"
                value={generatedKey}
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => void copyLinkText(generatedKey)}
              >
                {t('selfHostedRelay.copyKey', 'Copy')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="space-y-2 rounded-lg border border-border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-medium">
              {t('selfHostedRelay.hostsTitle', 'Hosts on this relay')}
            </h4>
            <p className="text-xs text-muted-foreground">
              {t(
                'selfHostedRelay.hostsDescription',
                'Enter a host password or generated key to connect.'
              )}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={loadingHosts}
            onClick={() => void refreshHosts()}
          >
            {loadingHosts
              ? t('selfHostedRelay.refreshing', 'Refreshing…')
              : t('selfHostedRelay.refresh', 'Refresh')}
          </Button>
        </div>
        {hosts.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t('selfHostedRelay.noHosts', 'No hosts are registered on this relay yet.')}
          </p>
        ) : (
          <ul className="space-y-2">
            {hosts.map((host) => (
              <li
                key={host.relayHostId}
                className="flex items-center gap-2 rounded-md border border-border px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{host.displayName}</span>
                    <Badge variant={host.online ? 'success' : 'compactMuted'}>
                      {host.online
                        ? t('selfHostedRelay.online', 'Online')
                        : t('selfHostedRelay.offline', 'Offline')}
                    </Badge>
                  </div>
                  <div className="truncate font-mono text-xs text-muted-foreground">
                    {host.relayHostId}
                    {host.platform ? ` · ${host.platform}` : ''}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={!host.online || !host.enrollEnabled}
                  title={
                    !host.online
                      ? t('selfHostedRelay.hostOfflineHint', 'Host is offline')
                      : !host.enrollEnabled
                        ? t(
                            'selfHostedRelay.hostEnrollmentDisabledHint',
                            'Password enrollment is off on this host'
                          )
                        : undefined
                  }
                  onClick={() => {
                    setEnrollError(null)
                    setEnrollPassword('')
                    setEnrollTarget(host)
                  }}
                >
                  {t('selfHostedRelay.connect', 'Connect')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Dialog
        open={enrollTarget !== null}
        onOpenChange={(open) => {
          if (!open && !enrolling) {
            setEnrollTarget(null)
            setEnrollPassword('')
            setEnrollError(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('selfHostedRelay.connectDialogTitle', 'Connect to {{name}}', {
                name: enrollTarget?.displayName ?? ''
              })}
            </DialogTitle>
            <DialogDescription>
              {t(
                'selfHostedRelay.connectDialogDescription',
                'Enter the enrollment password or generated key from that computer.'
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="self-hosted-enroll-password" variant="settings">
              {t('selfHostedRelay.passwordLabel', 'Enrollment password')}
            </Label>
            <Input
              id="self-hosted-enroll-password"
              type="password"
              autoComplete="off"
              autoFocus
              value={enrollPassword}
              onChange={(event) => setEnrollPassword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !enrolling) {
                  void submitEnroll()
                }
              }}
            />
            {enrollError ? <p className="text-xs text-destructive">{enrollError}</p> : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={enrolling}
              onClick={() => {
                setEnrollTarget(null)
                setEnrollPassword('')
                setEnrollError(null)
              }}
            >
              {t('selfHostedRelay.cancel', 'Cancel')}
            </Button>
            <Button type="button" disabled={enrolling} onClick={() => void submitEnroll()}>
              {enrolling
                ? t('selfHostedRelay.connecting', 'Connecting…')
                : t('selfHostedRelay.connect', 'Connect')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
