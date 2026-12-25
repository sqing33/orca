import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import {
  MCODE_CHANNEL_API_FORMATS,
  type McodeChannel,
  type McodeChannelApiFormat
} from '../../../../../../shared/rpc-contract/accounts/mcode-channels-params'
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

export type McodeChannelFormValue = {
  name: string
  baseUrl: string
  apiFormat: McodeChannelApiFormat
  apiKey?: string
  enabled: boolean
  models: { id: string; displayName?: string }[]
}

type ModelRow = { key: string; id: string; displayName: string }

type ChannelForm = {
  name: string
  baseUrl: string
  apiFormat: McodeChannelApiFormat
  apiKey: string
  enabled: boolean
  models: ModelRow[]
}

let modelRowSequence = 0

function modelRow(id = '', displayName = ''): ModelRow {
  modelRowSequence += 1
  return { key: `mcode-channel-model-${modelRowSequence}`, id, displayName }
}

function emptyForm(): ChannelForm {
  return {
    name: '',
    baseUrl: '',
    apiFormat: MCODE_CHANNEL_API_FORMATS[0],
    apiKey: '',
    enabled: true,
    models: [modelRow()]
  }
}

function formForChannel(channel: McodeChannel): ChannelForm {
  return {
    name: channel.name,
    baseUrl: channel.baseUrl ?? '',
    apiFormat:
      MCODE_CHANNEL_API_FORMATS.find((format) => format === channel.apiFormat) ??
      MCODE_CHANNEL_API_FORMATS[0],
    apiKey: '',
    enabled: channel.enabled,
    models: channel.models.length
      ? channel.models.map((model) => modelRow(model.id, model.displayName ?? ''))
      : [modelRow()]
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

const FORMAT_LABEL_KEYS: Readonly<Record<McodeChannelApiFormat, string>> = {
  'openai-completions': 'accounts.mcodeChannels.formatOpenaiCompletions',
  'openai-responses': 'accounts.mcodeChannels.formatOpenaiResponses',
  'anthropic-messages': 'accounts.mcodeChannels.formatAnthropicMessages',
  'google-generative-ai': 'accounts.mcodeChannels.formatGoogleGenerativeAi'
}

const FORMAT_LABELS: Readonly<Record<McodeChannelApiFormat, string>> = {
  'openai-completions': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
  'google-generative-ai': 'Google Gemini'
}

export function McodeChannelFormDialog({
  open,
  channel,
  pending,
  error,
  onOpenChange,
  onSubmit
}: {
  open: boolean
  channel: McodeChannel | null
  pending: boolean
  error: string | null
  onOpenChange: (open: boolean) => void
  onSubmit: (value: McodeChannelFormValue) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [form, setForm] = useState<ChannelForm>(emptyForm)
  const [validationError, setValidationError] = useState<string | null>(null)
  const editing = channel !== null

  useEffect(() => {
    if (!open) {
      return
    }
    setForm(channel ? formForChannel(channel) : emptyForm())
    setValidationError(null)
  }, [open, channel])

  const updateModel = (key: string, patch: Partial<Pick<ModelRow, 'id' | 'displayName'>>) => {
    setForm((current) => ({
      ...current,
      models: current.models.map((model) => (model.key === key ? { ...model, ...patch } : model))
    }))
  }

  const removeModel = (key: string) => {
    setForm((current) => ({
      ...current,
      models:
        current.models.length > 1
          ? current.models.filter((model) => model.key !== key)
          : current.models
    }))
  }

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const name = form.name.trim()
    const baseUrl = form.baseUrl.trim()
    const apiKey = form.apiKey.trim()
    const models = form.models
      .map((model) => ({
        id: model.id.trim(),
        ...(model.displayName.trim() ? { displayName: model.displayName.trim() } : {})
      }))
      .filter((model) => model.id.length > 0)

    if (!name) {
      setValidationError(t('accounts.mcodeChannels.errorNameRequired', 'Enter a channel name.'))
      return
    }
    if (!isHttpUrl(baseUrl)) {
      setValidationError(
        t('accounts.mcodeChannels.errorBaseUrl', 'Enter a valid http or https base URL.')
      )
      return
    }
    if (!editing && !apiKey) {
      setValidationError(t('accounts.mcodeChannels.errorApiKeyRequired', 'Enter an API key.'))
      return
    }
    if (models.length === 0) {
      setValidationError(t('accounts.mcodeChannels.errorModelsRequired', 'Add at least one model.'))
      return
    }
    if (new Set(models.map((model) => model.id)).size !== models.length) {
      setValidationError(
        t('accounts.mcodeChannels.errorDuplicateModels', 'Model IDs must be unique.')
      )
      return
    }

    setValidationError(null)
    onSubmit({
      name,
      baseUrl,
      apiFormat: form.apiFormat,
      ...(apiKey ? { apiKey } : {}),
      enabled: form.enabled,
      models
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) {
          onOpenChange(next)
        }
      }}
    >
      <DialogContent size="form" scrollable busy={pending}>
        <DialogHeader>
          <DialogTitle>
            {editing
              ? t('accounts.mcodeChannels.formTitleEdit', 'Edit channel')
              : t('accounts.mcodeChannels.formTitleAdd', 'Add channel')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'accounts.mcodeChannels.formDescription',
              'MiniMax Code uses API key authentication for custom channels. Keys are stored in its own config on this host.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="mcode-channel-name">
              {t('accounts.mcodeChannels.name', 'Channel name')}
            </Label>
            <Input
              id="mcode-channel-name"
              value={form.name}
              onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
              placeholder={t('accounts.mcodeChannels.namePlaceholder', 'My relay')}
              disabled={pending}
              autoComplete="off"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mcode-channel-base-url">
              {t('accounts.mcodeChannels.baseUrl', 'Base URL')}
            </Label>
            <Input
              id="mcode-channel-base-url"
              value={form.baseUrl}
              onChange={(event) =>
                setForm((current) => ({ ...current, baseUrl: event.target.value }))
              }
              placeholder="https://example.com/v1"
              disabled={pending}
              inputMode="url"
              autoComplete="off"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mcode-channel-format">
              {t('accounts.mcodeChannels.apiFormat', 'API format')}
            </Label>
            <Select
              value={form.apiFormat}
              onValueChange={(apiFormat) =>
                setForm((current) => ({
                  ...current,
                  apiFormat:
                    MCODE_CHANNEL_API_FORMATS.find((format) => format === apiFormat) ??
                    MCODE_CHANNEL_API_FORMATS[0]
                }))
              }
              disabled={pending}
            >
              <SelectTrigger id="mcode-channel-format" className="h-8 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MCODE_CHANNEL_API_FORMATS.map((format) => (
                  <SelectItem key={format} value={format}>
                    {t(FORMAT_LABEL_KEYS[format], FORMAT_LABELS[format] ?? format)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="mcode-channel-api-key">
              {t('accounts.mcodeChannels.apiKey', 'API key')}
            </Label>
            <Input
              id="mcode-channel-api-key"
              type="password"
              value={form.apiKey}
              onChange={(event) =>
                setForm((current) => ({ ...current, apiKey: event.target.value }))
              }
              placeholder={
                editing
                  ? t(
                      'accounts.mcodeChannels.apiKeyPlaceholderEdit',
                      'Leave blank to keep the saved key'
                    )
                  : t('accounts.mcodeChannels.apiKeyPlaceholderCreate', 'sk-…')
              }
              disabled={pending}
              autoComplete="off"
            />
            {editing && (
              <p className="text-xs text-muted-foreground">
                {channel?.hasApiKey
                  ? `${t('accounts.mcodeChannels.apiKeySaved', 'API key saved')}${
                      channel.maskedApiKey ? ` · ${channel.maskedApiKey}` : ''
                    }`
                  : t('accounts.mcodeChannels.apiKeyMissing', 'No API key saved')}
              </p>
            )}
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="mcode-channel-enabled">
              {t('accounts.mcodeChannels.enabled', 'Enabled')}
            </Label>
            <Switch
              id="mcode-channel-enabled"
              checked={form.enabled}
              onCheckedChange={(enabled) => setForm((current) => ({ ...current, enabled }))}
              disabled={pending}
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label>{t('accounts.mcodeChannels.models', 'Models')}</Label>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={pending}
                onClick={() =>
                  setForm((current) => ({ ...current, models: [...current.models, modelRow()] }))
                }
              >
                <Plus />
                {t('accounts.mcodeChannels.addModel', 'Add model')}
              </Button>
            </div>
            <div className="space-y-2">
              {form.models.map((model, index) => (
                <div key={model.key} className="flex items-start gap-2">
                  <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
                    <Input
                      value={model.id}
                      onChange={(event) => updateModel(model.key, { id: event.target.value })}
                      placeholder={t('accounts.mcodeChannels.modelIdPlaceholder', 'Model ID')}
                      aria-label={`${t('accounts.mcodeChannels.modelId', 'Model ID')} ${index + 1}`}
                      disabled={pending}
                      autoComplete="off"
                    />
                    <Input
                      value={model.displayName}
                      onChange={(event) =>
                        updateModel(model.key, { displayName: event.target.value })
                      }
                      placeholder={t(
                        'accounts.mcodeChannels.modelDisplayNamePlaceholder',
                        'Display name (optional)'
                      )}
                      aria-label={`${t('accounts.mcodeChannels.modelDisplayName', 'Display name')} ${index + 1}`}
                      disabled={pending}
                      autoComplete="off"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={pending || form.models.length <= 1}
                    aria-label={t('accounts.mcodeChannels.removeModel', 'Remove model')}
                    onClick={() => removeModel(model.key)}
                  >
                    <X />
                  </Button>
                </div>
              ))}
            </div>
          </div>
          {(validationError || error) && (
            <p role="alert" className="text-xs text-destructive break-words">
              {validationError ?? error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              {t('accounts.mcodeChannels.cancel', 'Cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending
                ? t('accounts.mcodeChannels.saving', 'Saving…')
                : t('accounts.mcodeChannels.save', 'Save channel')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
