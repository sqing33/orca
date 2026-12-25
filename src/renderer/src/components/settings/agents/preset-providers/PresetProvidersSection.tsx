import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { errorMessage } from '../../../../../../shared/errors/error-message'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  PRESET_PROVIDER_AGENTS,
  presetProviderClaudeSupported,
  type PresetAgentModel,
  type PresetProviderAgent,
  type PresetProviderState,
  type PresetProviderSummary
} from '../../../../../../shared/preset-providers/preset-provider-types'
import type {
  PresetProviderAgentModelsResult,
  PresetProviderListResult,
  PresetProviderRemoveResult,
  PresetProviderResult,
  PresetProviderUpsertParamsInput
} from '../../../../../../shared/rpc-contract/preset-providers-params'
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
import { Switch } from '../../../ui/switch'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { PresetProviderFormDialog } from './PresetProviderFormDialog'
import { PresetProviderModelsDialog } from './PresetProviderModelsDialog'
import {
  PRESET_AGENT_LABELS,
  presetProviderModelParam,
  presetProviderProtocolLabel
} from './preset-provider-section-helpers'

const LOCAL_TARGET = { kind: 'local' } as const

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; state: PresetProviderState }
  | { status: 'error'; error: string }

export function PresetProvidersSection({
  target = LOCAL_TARGET
}: {
  target?: RuntimeClientTarget
}): React.JSX.Element {
  const t = useTranslate()
  const environmentId = target.kind === 'environment' ? target.environmentId : null
  const requestTarget = useMemo<RuntimeClientTarget>(
    () => (environmentId ? { kind: 'environment', environmentId } : LOCAL_TARGET),
    [environmentId]
  )
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<PresetProviderSummary | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [formPending, setFormPending] = useState(false)
  const [modelsOpen, setModelsOpen] = useState(false)
  const [modelsProviderId, setModelsProviderId] = useState<string | null>(null)
  const [modelsAgent, setModelsAgent] = useState<PresetProviderAgent>('minimax-code')
  const [deleting, setDeleting] = useState<PresetProviderSummary | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const result = await callRuntimeRpc<PresetProviderListResult>(
        requestTarget,
        'presetProviders.list',
        null
      )
      setState({ status: 'ready', state: result })
    } catch (cause) {
      setState({ status: 'error', error: errorMessage(cause) })
    }
  }, [requestTarget])

  useEffect(() => {
    setState({ status: 'loading' })
    void load()
  }, [load])

  const saveProvider = async (value: PresetProviderUpsertParamsInput): Promise<void> => {
    setFormPending(true)
    setFormError(null)
    try {
      await callRuntimeRpc<PresetProviderResult>(requestTarget, 'presetProviders.save', value)
      setFormOpen(false)
      setEditing(null)
      toast.success(t('settings.agents.presetProviders.saved', 'Provider saved.'))
      await load()
    } catch (cause) {
      setFormError(errorMessage(cause))
    } finally {
      setFormPending(false)
    }
  }

  const toggleProvider = async (
    provider: PresetProviderSummary,
    enabled: boolean
  ): Promise<void> => {
    setActionError(null)
    try {
      await callRuntimeRpc<PresetProviderResult>(requestTarget, 'presetProviders.save', {
        id: provider.id,
        name: provider.name,
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        apiKey: '',
        enabled,
        ...(provider.apiKeyField ? { apiKeyField: provider.apiKeyField } : {}),
        ...(provider.headers ? { headers: provider.headers } : {})
      })
      await load()
    } catch (cause) {
      setActionError(errorMessage(cause))
    }
  }

  const removeProvider = async (): Promise<void> => {
    if (!deleting) {
      return
    }
    setDeletePending(true)
    setActionError(null)
    try {
      await callRuntimeRpc<PresetProviderRemoveResult>(requestTarget, 'presetProviders.remove', {
        providerId: deleting.id
      })
      setDeleting(null)
      toast.success(t('settings.agents.presetProviders.removed', 'Provider removed.'))
      await load()
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      setDeletePending(false)
    }
  }

  const removeModel = async (
    agent: PresetProviderAgent,
    model: PresetAgentModel
  ): Promise<void> => {
    if (state.status !== 'ready') {
      return
    }
    setActionError(null)
    try {
      const remaining = state.state.agentModels[agent].filter(
        (candidate) => candidate.slug !== model.slug
      )
      await callRuntimeRpc<PresetProviderAgentModelsResult>(
        requestTarget,
        'presetProviders.setAgentModels',
        { agent, models: remaining.map(presetProviderModelParam) }
      )
      await load()
    } catch (cause) {
      setActionError(errorMessage(cause))
    }
  }

  const openAddProvider = (): void => {
    setEditing(null)
    setFormError(null)
    setFormOpen(true)
  }
  const openEditProvider = (provider: PresetProviderSummary): void => {
    setEditing(provider)
    setFormError(null)
    setFormOpen(true)
  }
  const openModels = (
    providerId: string | null,
    agent: PresetProviderAgent = 'minimax-code'
  ): void => {
    setModelsProviderId(providerId)
    setModelsAgent(agent)
    setModelsOpen(true)
  }

  return (
    <>
      <SettingsGroup
        id="preset-providers"
        title={t('settings.agents.presetProviders.title', 'Preset providers')}
        description={t(
          'settings.agents.presetProviders.description',
          'Route MiniMax Code or Claude Code through your own Anthropic or OpenAI-compatible endpoints. Orca keeps the keys on this host and only injects them into agents it launches.'
        )}
        action={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => openModels(null)}>
              {t('settings.agents.presetProviders.addModels', 'Add models')}
            </Button>
            <Button size="sm" onClick={openAddProvider}>
              <Plus className="mr-1 size-3.5" />
              {t('settings.agents.presetProviders.add', 'Add provider')}
            </Button>
          </div>
        }
      >
        {state.status === 'loading' ? (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
            {t('settings.agents.presetProviders.loading', 'Loading providers…')}
          </div>
        ) : state.status === 'error' ? (
          <p role="alert" className="py-4 text-sm text-destructive">
            {state.error}
          </p>
        ) : state.state.providers.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            {t(
              'settings.agents.presetProviders.empty',
              'No preset providers yet. Add an endpoint and API key, then choose which models each agent can use.'
            )}
          </p>
        ) : (
          <div>
            {state.state.providers.map((provider) => (
              <div
                key={provider.id}
                className="border-b border-border py-4 first:pt-1 last:border-b-0 last:pb-1"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium">{provider.name}</span>
                      <Badge variant="outline">{presetProviderProtocolLabel(provider)}</Badge>
                      {!provider.enabled ? (
                        <Badge variant="secondary">
                          {t('settings.agents.presetProviders.disabled', 'Disabled')}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{provider.baseUrl}</p>
                    <p className="text-xs text-muted-foreground">
                      {provider.hasApiKey
                        ? t('settings.agents.presetProviders.keySaved', 'API key saved')
                        : t('settings.agents.presetProviders.noKey', 'No API key')}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Switch
                      size="compact"
                      aria-label={t('settings.agents.presetProviders.enabled', 'Enabled')}
                      checked={provider.enabled}
                      onCheckedChange={(checked) => void toggleProvider(provider, checked)}
                    />
                    <Button variant="outline" size="sm" onClick={() => openEditProvider(provider)}>
                      {t('settings.agents.presetProviders.edit', 'Edit')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setDeleting(provider)
                        setActionError(null)
                      }}
                    >
                      {t('settings.agents.presetProviders.remove', 'Remove')}
                    </Button>
                  </div>
                </div>
                <div className="mt-3 grid gap-2">
                  {PRESET_PROVIDER_AGENTS.map((agent) => {
                    const models = state.state.agentModels[agent].filter(
                      (model) => model.providerId === provider.id
                    )
                    const supported =
                      agent !== 'claude' || presetProviderClaudeSupported(provider.protocol)
                    return (
                      <div key={agent} className="flex flex-wrap items-center gap-2">
                        <span className="w-24 shrink-0 text-xs font-medium text-muted-foreground">
                          {t(PRESET_AGENT_LABELS[agent].key, PRESET_AGENT_LABELS[agent].fallback)}
                        </span>
                        {models.map((model) => (
                          <span
                            key={model.slug}
                            className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 py-0.5 pr-1 pl-2 text-xs"
                          >
                            {model.name ?? model.modelId}
                            <button
                              type="button"
                              className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                              aria-label={t(
                                'settings.agents.presetProviders.removeModel',
                                'Remove {{model}}',
                                { model: model.name ?? model.modelId }
                              )}
                              onClick={() => void removeModel(agent, model)}
                            >
                              <X className="size-3" />
                            </button>
                          </span>
                        ))}
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={!supported}
                          onClick={() => openModels(provider.id, agent)}
                        >
                          <Plus className="mr-1 size-3" />
                          {t('settings.agents.presetProviders.addModels', 'Add models')}
                        </Button>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        {actionError ? (
          <p role="alert" className="pt-3 text-xs text-destructive">
            {actionError}
          </p>
        ) : null}
      </SettingsGroup>
      <PresetProviderFormDialog
        open={formOpen}
        provider={editing}
        pending={formPending}
        error={formError}
        onOpenChange={(open) => {
          setFormOpen(open)
          if (!open) {
            setEditing(null)
            setFormError(null)
          }
        }}
        onSubmit={(value) => void saveProvider(value)}
      />
      {state.status === 'ready' ? (
        <PresetProviderModelsDialog
          open={modelsOpen}
          state={state.state}
          initialProviderId={modelsProviderId}
          initialAgent={modelsAgent}
          target={requestTarget}
          onOpenChange={setModelsOpen}
          onSaved={load}
        />
      ) : null}
      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleting(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('settings.agents.presetProviders.removeTitle', 'Remove provider?')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'settings.agents.presetProviders.removeDescription',
                'This deletes its saved API key and removes every model bound to it from both agents.'
              )}
            </DialogDescription>
          </DialogHeader>
          {actionError ? (
            <p role="alert" className="text-xs text-destructive">
              {actionError}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="ghost" disabled={deletePending} onClick={() => setDeleting(null)}>
              {t('settings.agents.presetProviders.cancel', 'Cancel')}
            </Button>
            <Button disabled={deletePending} onClick={() => void removeProvider()}>
              {deletePending
                ? t('settings.agents.presetProviders.removing', 'Removing…')
                : t('settings.agents.presetProviders.remove', 'Remove')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
