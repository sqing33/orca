import { useTranslate } from '@/i18n/use-translate'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { HostDirectoryEntry } from '../../../../../../shared/remote-runtime/relay/self-hosted-directory-contract'
import { useBoundedHostRows } from '@/components/host-picker/use-bounded-host-rows'
import { HostListSearchField } from '@/components/host-picker/HostListSearchField'
import { HostListOverflowNote } from '@/components/host-picker/HostListOverflowNote'

type SelfHostedRelayHostsPanelProps = {
  hosts: HostDirectoryEntry[]
  loadingHosts: boolean
  enrollTarget: HostDirectoryEntry | null
  enrollPassword: string
  enrolling: boolean
  enrollError: string | null
  onRefresh: () => void
  onConnectClick: (host: HostDirectoryEntry) => void
  onEnrollPasswordChange: (value: string) => void
  onCloseDialog: () => void
  onCancelDialog: () => void
  onSubmitEnroll: () => void
}

export function SelfHostedRelayHostsPanel({
  hosts,
  loadingHosts,
  enrollTarget,
  enrollPassword,
  enrolling,
  enrollError,
  onRefresh,
  onConnectClick,
  onEnrollPasswordChange,
  onCloseDialog,
  onCancelDialog,
  onSubmitEnroll
}: SelfHostedRelayHostsPanelProps): React.JSX.Element {
  const t = useTranslate()
  const hostRows = hosts.map((host) => ({ host, id: host.relayHostId, label: host.displayName }))
  const hostList = useBoundedHostRows(hostRows)
  return (
    <>
      <div className="space-y-2 rounded-lg border border-border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-medium">
              {t('selfHostedRelay.hostsTitle', 'Hosts on this relay')}
            </h4>
            <p className="text-xs text-muted-foreground">
              {t(
                'selfHostedRelay.hostsDescription',
                'Enter a connection password or generated key to connect.'
              )}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={loadingHosts}
            onClick={onRefresh}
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
          <>
            {hostList.searchable ? (
              <HostListSearchField value={hostList.query} onChange={hostList.setQuery} />
            ) : null}
            <ul className="space-y-2">
              {hostList.shown.map(({ host }) => (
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
                              'Connection password is off on this host'
                            )
                          : undefined
                    }
                    onClick={() => onConnectClick(host)}
                  >
                    {t('selfHostedRelay.connect', 'Connect')}
                  </Button>
                </li>
              ))}
            </ul>
            <HostListOverflowNote hiddenCount={hostList.hiddenCount} />
          </>
        )}
      </div>

      <Dialog
        open={enrollTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            onCloseDialog()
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
                'Enter the connection password or generated key from that computer.'
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="self-hosted-enroll-password" variant="settings">
              {t('selfHostedRelay.passwordLabel', 'Connection password')}
            </Label>
            <Input
              id="self-hosted-enroll-password"
              type="password"
              autoComplete="off"
              autoFocus
              value={enrollPassword}
              onChange={(event) => onEnrollPasswordChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !enrolling) {
                  onSubmitEnroll()
                }
              }}
            />
            {enrollError ? <p className="text-xs text-destructive">{enrollError}</p> : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={enrolling} onClick={onCancelDialog}>
              {t('selfHostedRelay.cancel', 'Cancel')}
            </Button>
            <Button type="button" disabled={enrolling} onClick={onSubmitEnroll}>
              {enrolling
                ? t('selfHostedRelay.connecting', 'Connecting…')
                : t('selfHostedRelay.connect', 'Connect')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
