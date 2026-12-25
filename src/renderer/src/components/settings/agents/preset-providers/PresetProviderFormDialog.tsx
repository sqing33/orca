import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  PRESET_PROVIDER_PROTOCOLS,
  type PresetProviderProtocol,
  type PresetProviderSummary
} from '../../../../../../shared/preset-providers/preset-provider-types'
import type { PresetProviderUpsertParamsInput } from '../../../../../../shared/rpc-contract/preset-providers-params'
import { Button } from '../../../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'
import { Input } from '../../../ui/input'
import { Label } from '../../../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select'
import { Switch } from '../../../ui/switch'

type FormState = {
  name: string
  protocol: PresetProviderProtocol
  baseUrl: string
  apiKey: string
  apiKeyField: string
  headers: string
  enabled: boolean
}

const PROTOCOL_LABELS: Record<PresetProviderProtocol, { key: string; fallback: string }> = {
  anthropic: {
    key: 'settings.agents.presetProviders.protocolAnthropic',
    fallback: 'Anthropic Messages'
  },
  'openai-chat': {
    key: 'settings.agents.presetProviders.protocolOpenaiChat',
    fallback: 'OpenAI Chat Completions'
  },
  'openai-responses': {
    key: 'settings.agents.presetProviders.protocolOpenaiResponses',
    fallback: 'OpenAI Responses'
  }
}

function formFor(provider: PresetProviderSummary | null): FormState {
  return {
    name: provider?.name ?? '',
    protocol: provider?.protocol ?? 'anthropic',
    baseUrl: provider?.baseUrl ?? '',
    apiKey: '',
    apiKeyField: provider?.apiKeyField ?? '',
    headers: Object.entries(provider?.headers ?? {})
      .map(([name, value]) => `${name}: ${value}`)
      .join('\n'),
    enabled: provider?.enabled ?? true
  }
}

function parseHeaders(text: string): Record<string, string> | undefined {
  const headers: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    const colon = trimmed.indexOf(':')
    if (colon <= 0) {
      return undefined
    }
    headers[trimmed.slice(0, colon).trim()] = trimmed.slice(colon + 1).trim()
  }
  return Object.keys(headers).length === 0 ? undefined : headers
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.search && !url.hash
  } catch {
    return false
  }
}

export function PresetProviderFormDialog({
  open,
  provider,
  pending,
  error,
  onOpenChange,
  onSubmit
}: {
  open: boolean
  provider: PresetProviderSummary | null
  pending: boolean
  error: string | null
  onOpenChange: (open: boolean) => void
  onSubmit: (value: PresetProviderUpsertParamsInput) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [form, setForm] = useState(() => formFor(provider))
  const [validationError, setValidationError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) {
      return
    }
    setForm(formFor(provider))
    setValidationError(null)
  }, [open, provider])
  const submit = (): void => {
    if (!form.name.trim()) {
      setValidationError(t('settings.agents.presetProviders.nameRequired', 'Enter a name.'))
      return
    }
    if (!isHttpUrl(form.baseUrl.trim())) {
      setValidationError(
        t(
          'settings.agents.presetProviders.urlInvalid',
          'Enter an http or https URL without query parameters.'
        )
      )
      return
    }
    const headers = parseHeaders(form.headers)
    if (headers === undefined && form.headers.trim()) {
      setValidationError(
        t(
          'settings.agents.presetProviders.headersInvalid',
          'Write each header as Name: value on its own line.'
        )
      )
      return
    }
    setValidationError(null)
    onSubmit({
      ...(provider ? { id: provider.id } : {}),
      name: form.name.trim(),
      protocol: form.protocol,
      baseUrl: form.baseUrl.trim(),
      enabled: form.enabled,
      apiKey: form.apiKey.trim(),
      ...(form.apiKeyField.trim() ? { apiKeyField: form.apiKeyField.trim() } : {}),
      ...(headers ? { headers } : {})
    })
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {provider
              ? t('settings.agents.presetProviders.edit', 'Edit provider')
              : t('settings.agents.presetProviders.add', 'Add provider')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'settings.agents.presetProviders.formHint',
              'Orca keeps these settings on this host and only injects them into agents it launches.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="preset-provider-name">
              {t('settings.agents.presetProviders.name', 'Name')}
            </Label>
            <Input
              id="preset-provider-name"
              value={form.name}
              placeholder={t('settings.agents.presetProviders.namePlaceholder', 'My relay')}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label>{t('settings.agents.presetProviders.protocol', 'Protocol')}</Label>
            <Select
              value={form.protocol}
              onValueChange={(value) =>
                setForm({ ...form, protocol: value as PresetProviderProtocol })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRESET_PROVIDER_PROTOCOLS.map((protocol) => (
                  <SelectItem key={protocol} value={protocol}>
                    {t(PROTOCOL_LABELS[protocol].key, PROTOCOL_LABELS[protocol].fallback)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="preset-provider-url">
              {t('settings.agents.presetProviders.baseUrl', 'Base URL')}
            </Label>
            <Input
              id="preset-provider-url"
              value={form.baseUrl}
              placeholder="https://api.example.com/v1"
              onChange={(event) => setForm({ ...form, baseUrl: event.target.value })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="preset-provider-key">
              {t('settings.agents.presetProviders.apiKey', 'API key')}
            </Label>
            <Input
              id="preset-provider-key"
              type="password"
              autoComplete="off"
              value={form.apiKey}
              placeholder={
                provider?.hasApiKey
                  ? t(
                      'settings.agents.presetProviders.apiKeyKeep',
                      'Leave blank to keep the saved key'
                    )
                  : 'sk-…'
              }
              onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="preset-provider-key-field">
              {t('settings.agents.presetProviders.apiKeyField', 'API key field (optional)')}
            </Label>
            <Input
              id="preset-provider-key-field"
              value={form.apiKeyField}
              placeholder={
                form.protocol === 'anthropic' ? 'ANTHROPIC_AUTH_TOKEN' : 'OPENAI_API_KEY'
              }
              onChange={(event) => setForm({ ...form, apiKeyField: event.target.value })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="preset-provider-headers">
              {t('settings.agents.presetProviders.headers', 'Request headers (optional)')}
            </Label>
            <textarea
              id="preset-provider-headers"
              rows={2}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              value={form.headers}
              placeholder="X-Custom-Header: value"
              onChange={(event) => setForm({ ...form, headers: event.target.value })}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="preset-provider-enabled">
              {t('settings.agents.presetProviders.enabled', 'Enabled')}
            </Label>
            <Switch
              id="preset-provider-enabled"
              checked={form.enabled}
              onCheckedChange={(checked) => setForm({ ...form, enabled: checked })}
            />
          </div>
          {validationError || error ? (
            <p role="alert" className="text-xs text-destructive">
              {validationError ?? error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={pending} onClick={() => onOpenChange(false)}>
            {t('settings.agents.presetProviders.cancel', 'Cancel')}
          </Button>
          <Button disabled={pending} onClick={submit}>
            {pending
              ? t('settings.agents.presetProviders.saving', 'Saving…')
              : t('settings.agents.presetProviders.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
