import { useTranslate } from '@/i18n/use-translate'
import { copyLinkText } from '@/lib/clipboard/copy-link-text'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

type SelfHostedRelayHostEnrollmentCardProps = {
  enabled: boolean
  hasPassword: boolean
  busy: boolean
  password: string
  generatedKey: string | null
  onPasswordChange: (value: string) => void
  onSavePassword: () => void
  onGenerateKey: () => void
  onClearPassword: () => void
  onEnabledChange: (enabled: boolean) => void
}

export function SelfHostedRelayHostEnrollmentCard({
  enabled,
  hasPassword,
  busy,
  password,
  generatedKey,
  onPasswordChange,
  onSavePassword,
  onGenerateKey,
  onClearPassword,
  onEnabledChange
}: SelfHostedRelayHostEnrollmentCardProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-sm font-medium">
            {t('selfHostedRelay.hostEnrollmentTitle', 'Allow new devices to join this computer')}
          </h4>
          <p className="text-xs text-muted-foreground">
            {t(
              'selfHostedRelay.hostEnrollmentDescription',
              'Set a connection password or generate a one-time key. Devices that join with it get their own credential.'
            )}
          </p>
        </div>
        <Switch
          checked={enabled}
          disabled={!hasPassword || busy}
          aria-label={t('selfHostedRelay.enableEnrollmentLabel', 'Allow connection password')}
          onCheckedChange={onEnabledChange}
        />
      </div>

      {hasPassword ? (
        <p className="text-xs text-muted-foreground">
          {t('selfHostedRelay.passwordConfigured', 'Connection password is set.')}
        </p>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="self-hosted-enrollment-password" variant="settings">
          {t('selfHostedRelay.passwordLabel', 'Connection password')}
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
            onChange={(event) => onPasswordChange(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            disabled={busy || password.length === 0}
            onClick={onSavePassword}
          >
            {t('selfHostedRelay.savePassword', 'Save')}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onGenerateKey}>
          {t('selfHostedRelay.generateKey', 'Generate key')}
        </Button>
        {hasPassword ? (
          <Button
            type="button"
            variant="ghost-muted-destructive"
            disabled={busy}
            onClick={onClearPassword}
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
            <Button type="button" variant="outline" onClick={() => void copyLinkText(generatedKey)}>
              {t('selfHostedRelay.copyKey', 'Copy')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
