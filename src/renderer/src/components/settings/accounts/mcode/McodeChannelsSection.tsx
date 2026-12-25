import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { Loader2, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { errorMessage } from '../../../../../../shared/errors/error-message'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { McodeChannel } from '../../../../../../shared/rpc-contract/accounts/mcode-channels-params'
import { Badge } from '../../../ui/badge'
import { Button } from '../../../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'
import { AccountProvider, ProviderDirectory, useAccountFilter } from '../account-provider'
import { ACCOUNTS_MCODE_CHANNELS_SECTION_ID } from '../mcode-channels-search'
import { McodeChannelFormDialog, type McodeChannelFormValue } from './McodeChannelFormDialog'

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; channels: McodeChannel[] }
  | { status: 'error'; error: string }

export function McodeChannelsSection({
  target
}: {
  target: RuntimeClientTarget
}): React.JSX.Element {
  const t = useTranslate()
  const name = t('accounts.mcodeChannels.title', 'MiniMax Code channels')
  const directory = useContext(ProviderDirectory)
  const { query, match } = useAccountFilter(name)
  const active =
    !directory ||
    directory.expanded === ACCOUNTS_MCODE_CHANNELS_SECTION_ID ||
    directory.all ||
    directory.searchingSettings ||
    Boolean(query)
  const environmentId = target.kind === 'environment' ? target.environmentId : null
  const requestTarget = useMemo<RuntimeClientTarget>(
    () => (environmentId ? { kind: 'environment', environmentId } : { kind: 'local' }),
    [environmentId]
  )
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [editing, setEditing] = useState<McodeChannel | null | undefined>(undefined)
  const [deleting, setDeleting] = useState<McodeChannel | null>(null)
  const [pending, setPending] = useState<'form' | 'delete' | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const reload = useCallback(
    async (signal?: AbortSignal) => {
      const result = await callRuntimeRpc<{ channels: McodeChannel[] }>(
        requestTarget,
        'mcodeChannels.list',
        undefined,
        signal ? { signal } : undefined
      )
      if (!signal?.aborted) {
        setState({ status: 'ready', channels: result.channels })
      }
    },
    [requestTarget]
  )

  useEffect(() => {
    if (!active) {
      return
    }
    const controller = new AbortController()
    setState({ status: 'loading' })
    setActionError(null)
    void reload(controller.signal).catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        setState({ status: 'error', error: errorMessage(cause) })
      }
    })
    return () => controller.abort()
  }, [active, reload])

  const saveChannel = async (value: McodeChannelFormValue) => {
    setPending('form')
    setFormError(null)
    setActionError(null)
    try {
      await (editing
        ? callRuntimeRpc<{ channel: McodeChannel }>(requestTarget, 'mcodeChannels.update', {
            providerId: editing.id,
            name: value.name,
            baseUrl: value.baseUrl,
            apiFormat: value.apiFormat,
            enabled: value.enabled,
            models: value.models,
            ...(value.apiKey ? { apiKey: value.apiKey } : {})
          })
        : callRuntimeRpc<{ channel: McodeChannel }>(requestTarget, 'mcodeChannels.create', {
            name: value.name,
            baseUrl: value.baseUrl,
            apiKey: value.apiKey ?? '',
            apiFormat: value.apiFormat,
            models: value.models
          }))
      setEditing(undefined)
      toast.success(t('accounts.mcodeChannels.saved', 'Channel saved.'))
      await reload()
    } catch (cause) {
      setFormError(errorMessage(cause))
    } finally {
      setPending(null)
    }
  }

  const removeChannel = async () => {
    if (!deleting) {
      return
    }
    setPending('delete')
    setActionError(null)
    try {
      await callRuntimeRpc<{ success: true }>(requestTarget, 'mcodeChannels.remove', {
        providerId: deleting.id
      })
      setDeleting(null)
      toast.success(t('accounts.mcodeChannels.removed', 'Channel removed.'))
      await reload()
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      setPending(null)
    }
  }

  const channels =
    state.status === 'ready'
      ? state.channels.filter((channel) =>
          match(
            channel.name,
            channel.baseUrl,
            channel.apiFormat,
            ...channel.models.flatMap((model) => [model.id, model.displayName])
          )
        )
      : []
  const editingOpen = editing !== undefined

  return (
    <AccountProvider
      id={ACCOUNTS_MCODE_CHANNELS_SECTION_ID}
      name={name}
      count={state.status === 'ready' ? channels.length : undefined}
      title={
        <span className="flex items-center gap-2">
          <AgentIcon agent="minimax-code" size={16} />
          {t('accounts.mcodeChannels.title', 'MiniMax Code channels')}
        </span>
      }
      description={t(
        'accounts.mcodeChannels.description',
        'Add custom providers and models for MiniMax Code. Saved channels appear in the model picker.'
      )}
      headerAction={
        <Button
          size="xs"
          variant="outline"
          className="gap-1"
          onClick={() => {
            setFormError(null)
            setEditing(null)
          }}
        >
          <Plus />
          {t('accounts.mcodeChannels.add', 'Add channel')}
        </Button>
      }
    >
      {state.status === 'loading' ? (
        <p className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" />
          {t('accounts.mcodeChannels.loading', 'Loading channels…')}
        </p>
      ) : state.status === 'error' ? (
        <p role="alert" className="py-3 text-xs text-destructive break-words">
          {state.error}
        </p>
      ) : channels.length === 0 ? (
        <p className="py-3 text-xs text-muted-foreground">
          {t(
            'accounts.mcodeChannels.empty',
            'No custom channels yet. Add a base URL, API key, and models to use them in MiniMax Code.'
          )}
        </p>
      ) : (
        <div className="divide-y divide-border">
          {channels.map((channel) => (
            <div key={channel.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium break-words">{channel.name}</span>
                    <Badge variant={channel.enabled ? 'secondary' : 'outline'}>
                      {channel.enabled
                        ? t('accounts.mcodeChannels.enabledTag', 'Enabled')
                        : t('accounts.mcodeChannels.disabledTag', 'Disabled')}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground break-all">
                    {channel.baseUrl ?? '—'} · {channel.apiFormat ?? 'openai-completions'}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {channel.hasApiKey
                      ? `${t('accounts.mcodeChannels.apiKeySaved', 'API key saved')}${
                          channel.maskedApiKey ? ` · ${channel.maskedApiKey}` : ''
                        }`
                      : t('accounts.mcodeChannels.apiKeyMissing', 'No API key saved')}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={pending !== null}
                    onClick={() => {
                      setFormError(null)
                      setEditing(channel)
                    }}
                  >
                    {t('accounts.mcodeChannels.edit', 'Edit')}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    disabled={pending !== null}
                    onClick={() => {
                      setActionError(null)
                      setDeleting(channel)
                    }}
                  >
                    {t('accounts.mcodeChannels.remove', 'Remove')}
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {channel.models.map((model) => (
                  <Badge key={model.id} variant="compactMuted">
                    {model.displayName || model.id}
                  </Badge>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <McodeChannelFormDialog
        open={editingOpen}
        channel={editing ?? null}
        pending={pending === 'form'}
        error={formError}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(undefined)
            setFormError(null)
          }
        }}
        onSubmit={(value) => void saveChannel(value)}
      />
      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open && pending !== 'delete') {
            setDeleting(null)
            setActionError(null)
          }
        }}
      >
        <DialogContent size="confirm" busy={pending === 'delete'} initialFocus="cancel">
          <DialogHeader>
            <DialogTitle>{t('accounts.mcodeChannels.removeTitle', 'Remove channel?')}</DialogTitle>
            {deleting && <p className="text-sm font-medium break-words">{deleting.name}</p>}
            <DialogDescription>
              {t(
                'accounts.mcodeChannels.removeDescription',
                'This removes its saved API key and all models from MiniMax Code.'
              )}
            </DialogDescription>
          </DialogHeader>
          {actionError && (
            <p role="alert" className="text-xs text-destructive break-words">
              {actionError}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={pending === 'delete'}
              onClick={() => setDeleting(null)}
            >
              {t('accounts.mcodeChannels.cancel', 'Cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={pending === 'delete'}
              onClick={() => void removeChannel()}
            >
              {t('accounts.mcodeChannels.remove', 'Remove')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AccountProvider>
  )
}
