import { useEffect, useMemo, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { errorMessage } from '../../../../../../shared/errors/error-message'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  PRESET_PROVIDER_AGENTS,
  presetProviderClaudeSupported,
  type PresetProviderAgent,
  type PresetProviderModel,
  type PresetProviderState
} from '../../../../../../shared/preset-providers/preset-provider-types'
import type {
  PresetProviderAgentModelsResult,
  PresetProviderModelsResult
} from '../../../../../../shared/rpc-contract/preset-providers-params'
import { Button } from '../../../ui/button'
import { Checkbox } from '../../../ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select'

const AGENT_LABELS: Record<PresetProviderAgent, { key: string; fallback: string }> = {
  'minimax-code': { key: 'settings.agents.presetProviders.agentMcp', fallback: 'MiniMax Code' },
  claude: { key: 'settings.agents.presetProviders.agentClaude', fallback: 'Claude Code' }
}

function boundModels(
  state: PresetProviderState,
  agent: PresetProviderAgent,
  providerId: string
): PresetProviderModel[] {
  return state.agentModels[agent]
    .filter((model) => model.providerId === providerId)
    .map((model) => ({
      providerId: model.providerId,
      modelId: model.modelId,
      ...(model.name ? { name: model.name } : {}),
      ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
      ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens })
    }))
}

export function PresetProviderModelsDialog({
  open,
  state,
  initialProviderId,
  initialAgent = 'minimax-code',
  target,
  onOpenChange,
  onSaved
}: {
  open: boolean
  state: PresetProviderState
  initialProviderId: string | null
  initialAgent?: PresetProviderAgent
  target: RuntimeClientTarget
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const providers = useMemo(() => state.providers.filter((provider) => provider.enabled), [state])
  const [providerId, setProviderId] = useState('')
  const [agent, setAgent] = useState<PresetProviderAgent>('minimax-code')
  const [fetched, setFetched] = useState<PresetProviderModel[] | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [fetching, setFetching] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) {
      return
    }
    const preferred =
      initialProviderId && providers.some((provider) => provider.id === initialProviderId)
        ? initialProviderId
        : (providers[0]?.id ?? '')
    setProviderId(preferred)
    setAgent(initialAgent)
    setFetched(null)
    setError(null)
    setSelected(new Set(boundModels(state, initialAgent, preferred).map((model) => model.modelId)))
  }, [open, initialProviderId, initialAgent, providers, state])
  const provider = providers.find((candidate) => candidate.id === providerId)
  const claudeBlocked =
    agent === 'claude' &&
    provider !== undefined &&
    !presetProviderClaudeSupported(provider.protocol)
  const models = useMemo(() => {
    const byId = new Map<string, PresetProviderModel>()
    for (const model of fetched ?? []) {
      byId.set(model.modelId, model)
    }
    for (const model of boundModels(state, agent, providerId)) {
      if (!byId.has(model.modelId)) {
        byId.set(model.modelId, model)
      }
    }
    return [...byId.values()]
  }, [fetched, state, agent, providerId])
  const chooseProvider = (value: string): void => {
    setProviderId(value)
    setFetched(null)
    setError(null)
    setSelected(new Set(boundModels(state, agent, value).map((model) => model.modelId)))
  }
  const chooseAgent = (value: PresetProviderAgent): void => {
    setAgent(value)
    setError(null)
    setSelected(new Set(boundModels(state, value, providerId).map((model) => model.modelId)))
  }
  const fetchModels = async (): Promise<void> => {
    if (!providerId) {
      return
    }
    setFetching(true)
    setError(null)
    try {
      const result = await callRuntimeRpc<PresetProviderModelsResult>(
        target,
        'presetProviders.listModels',
        { providerId }
      )
      setFetched(result.models)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setFetching(false)
    }
  }
  const toggle = (modelId: string, checked: boolean): void => {
    setSelected((current) => {
      const next = new Set(current)
      if (checked) {
        next.add(modelId)
      } else {
        next.delete(modelId)
      }
      return next
    })
  }
  const save = async (): Promise<void> => {
    if (!providerId || claudeBlocked) {
      return
    }
    setSaving(true)
    setError(null)
    try {
      const others = state.agentModels[agent].filter((model) => model.providerId !== providerId)
      const keep = models.filter((model) => selected.has(model.modelId))
      await callRuntimeRpc<PresetProviderAgentModelsResult>(
        target,
        'presetProviders.setAgentModels',
        {
          agent,
          models: [
            ...others.map((model) => ({
              providerId: model.providerId,
              modelId: model.modelId,
              ...(model.name ? { name: model.name } : {}),
              ...(model.contextWindow === undefined ? { contextWindow: model.contextWindow } : {}),
              ...(model.maxOutputTokens === undefined
                ? { maxOutputTokens: model.maxOutputTokens }
                : {})
            })),
            ...keep
          ]
        }
      )
      await onSaved()
      onOpenChange(false)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t('settings.agents.presetProviders.modelsTitle', 'Add models from a provider')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'settings.agents.presetProviders.modelsHint',
              'Pick an existing provider, fetch its models, then choose which ones this agent can use.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {providers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t('settings.agents.presetProviders.noProviders', 'Add a preset provider first.')}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5">
                  <span className="text-xs text-muted-foreground">
                    {t('settings.agents.presetProviders.provider', 'Provider')}
                  </span>
                  <Select value={providerId} onValueChange={chooseProvider}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {providers.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <span className="text-xs text-muted-foreground">
                    {t('settings.agents.presetProviders.agent', 'Agent')}
                  </span>
                  <Select
                    value={agent}
                    onValueChange={(value) => chooseAgent(value as PresetProviderAgent)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PRESET_PROVIDER_AGENTS.map((id) => (
                        <SelectItem key={id} value={id}>
                          {t(AGENT_LABELS[id].key, AGENT_LABELS[id].fallback)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {claudeBlocked ? (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'settings.agents.presetProviders.claudeNeedsAnthropic',
                    'Claude Code can only route through providers using the Anthropic Messages protocol.'
                  )}
                </p>
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {fetched
                    ? t('settings.agents.presetProviders.fetched', '{{count}} models fetched.', {
                        count: fetched.length
                      })
                    : t(
                        'settings.agents.presetProviders.notFetched',
                        'Fetch the list from the provider to add new models.'
                      )}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={fetching || !providerId}
                  onClick={() => void fetchModels()}
                >
                  {fetching ? (
                    <Loader2 className="mr-1 size-3.5 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <RefreshCw className="mr-1 size-3.5" />
                  )}
                  {t('settings.agents.presetProviders.fetch', 'Fetch models')}
                </Button>
              </div>
              <div className="scrollbar-sleek max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {models.length === 0 ? (
                  <p className="px-3 py-4 text-sm text-muted-foreground">
                    {t(
                      'settings.agents.presetProviders.modelsEmpty',
                      'No models selected or fetched yet.'
                    )}
                  </p>
                ) : (
                  models.map((model) => (
                    <label
                      key={model.modelId}
                      className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/50"
                    >
                      <Checkbox
                        checked={selected.has(model.modelId)}
                        onCheckedChange={(checked) => toggle(model.modelId, checked === true)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{model.name ?? model.modelId}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {model.modelId}
                        </span>
                      </span>
                    </label>
                  ))
                )}
              </div>
              {error ? (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              ) : null}
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={saving} onClick={() => onOpenChange(false)}>
            {t('settings.agents.presetProviders.cancel', 'Cancel')}
          </Button>
          <Button disabled={saving || !providerId || claudeBlocked} onClick={() => void save()}>
            {saving
              ? t('settings.agents.presetProviders.saving', 'Saving…')
              : t('settings.agents.presetProviders.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
