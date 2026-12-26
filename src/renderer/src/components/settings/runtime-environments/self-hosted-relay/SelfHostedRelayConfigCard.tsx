import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'

export type SelfHostedRelaySelection = 'official' | 'self-hosted'

type SelfHostedRelayConfigCardProps = {
  selection: SelfHostedRelaySelection
  url: string
  relayAccessKey: string
  savedUrl: string | null
  saving: boolean
  error: string | null
  onSelectionChange: (selection: SelfHostedRelaySelection) => void
  onUrlChange: (value: string) => void
  onRelayAccessKeyChange: (value: string) => void
  onSave: () => void
}

export function SelfHostedRelayConfigCard({
  selection,
  url,
  relayAccessKey,
  savedUrl,
  saving,
  error,
  onSelectionChange,
  onUrlChange,
  onRelayAccessKeyChange,
  onSave
}: SelfHostedRelayConfigCardProps): React.JSX.Element {
  const t = useTranslate()
  const showConfig = selection === 'self-hosted'
  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="space-y-1">
        <h4 className="text-sm font-medium">
          {t('selfHostedRelay.modeTitle', 'Relay connection')}
        </h4>
        <p className="text-xs text-muted-foreground">
          {t(
            'selfHostedRelay.modeDescription',
            'Uses the official Orca service by default. Choose Self-hosted relay to use your own relay server.'
          )}
        </p>
      </div>
      <RadioGroup
        aria-label={t('selfHostedRelay.modeTitle', 'Relay connection')}
        value={selection}
        onValueChange={(value) => {
          if (value === 'official' || value === 'self-hosted') {
            onSelectionChange(value)
          }
        }}
      >
        <label
          htmlFor="self-hosted-relay-mode-official"
          className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-3"
        >
          <RadioGroupItem value="official" id="self-hosted-relay-mode-official" />
          <span>
            <span className="block text-sm font-medium">
              {t('selfHostedRelay.modeOfficialLabel', 'Official Orca (default)')}
            </span>
            <span className="block text-xs text-muted-foreground">
              {t(
                'selfHostedRelay.modeOfficialDescription',
                'Sign in with an Orca account and use the official Orca Relay.'
              )}
            </span>
          </span>
        </label>
        <label
          htmlFor="self-hosted-relay-mode-self-hosted"
          className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-3"
        >
          <RadioGroupItem value="self-hosted" id="self-hosted-relay-mode-self-hosted" />
          <span>
            <span className="block text-sm font-medium">
              {t('selfHostedRelay.modeSelfHostedLabel', 'Self-hosted relay')}
            </span>
            <span className="block text-xs text-muted-foreground">
              {t(
                'selfHostedRelay.modeSelfHostedDescription',
                'Connect through your own relay server.'
              )}
            </span>
          </span>
        </label>
      </RadioGroup>

      {savedUrl ? (
        <p className="truncate text-xs text-muted-foreground">
          {t('selfHostedRelay.currentRelayUrl', 'Current relay: {{url}}', { url: savedUrl })}
        </p>
      ) : null}

      {showConfig ? (
        <div className="space-y-2 border-t border-border pt-3">
          <div className="space-y-1.5">
            <Label htmlFor="self-hosted-relay-url" variant="settings">
              {t('selfHostedRelay.relayUrlLabel', 'Relay URL')}
            </Label>
            <Input
              id="self-hosted-relay-url"
              type="url"
              autoComplete="off"
              value={url}
              placeholder={t(
                'selfHostedRelay.relayUrlPlaceholder',
                'https://relay.example.internal'
              )}
              onChange={(event) => onUrlChange(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="self-hosted-relay-access-key" variant="settings">
              {t('selfHostedRelay.relayAccessKeyLabel', 'Relay access key')}
            </Label>
            <Input
              id="self-hosted-relay-access-key"
              type="password"
              autoComplete="off"
              value={relayAccessKey}
              onChange={(event) => onRelayAccessKeyChange(event.target.value)}
            />
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          <Button type="button" variant="outline" disabled={saving} onClick={onSave}>
            {saving
              ? t('selfHostedRelay.savingConfig', 'Saving…')
              : t('selfHostedRelay.saveConfig', 'Save')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
