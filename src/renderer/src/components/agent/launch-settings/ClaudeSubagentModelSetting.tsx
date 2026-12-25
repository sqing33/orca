import { useCallback, useEffect, useMemo, useState } from 'react'
import { AgentChoiceMenu } from './AgentChoiceMenu'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  PRESET_CLAUDE_EFFORTS,
  type PresetAgentModel,
  type PresetClaudeEffort,
  type PresetProviderModel,
  type PresetProviderState
} from '../../../../../shared/preset-providers/preset-provider-types'
import type { PresetProviderClaudeSubagentModelResult } from '../../../../../shared/rpc-contract/preset-providers-params'

const DEFAULT_VALUE = '__subagent_default__'
// Preset providers are Orca's own store, whichever host runs the agent.
const LOCAL_TARGET = { kind: 'local' } as const

const EFFORT_LABELS: Record<PresetClaudeEffort, { key: string; fallback: string }> = {
  low: { key: 'settings.agents.claudeSubagentModel.effort.low', fallback: 'Low' },
  medium: { key: 'settings.agents.claudeSubagentModel.effort.medium', fallback: 'Medium' },
  high: { key: 'settings.agents.claudeSubagentModel.effort.high', fallback: 'High' },
  xhigh: { key: 'settings.agents.claudeSubagentModel.effort.xhigh', fallback: 'Extra high' },
  max: { key: 'settings.agents.claudeSubagentModel.effort.max', fallback: 'Max' }
}

function modelParam(model: PresetAgentModel): PresetProviderModel {
  return {
    providerId: model.providerId,
    modelId: model.modelId,
    ...(model.name ? { name: model.name } : {}),
    ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
    ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens })
  }
}

/** The model and reasoning level Claude Code's native subagents run on. */
export function ClaudeSubagentModelSetting({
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
  const [state, setState] = useState<PresetProviderState | null>(null)
  const [error, setError] = useState<'load' | 'save' | null>(null)
  const [pending, setPending] = useState(false)
  const reload = useCallback(async (): Promise<void> => {
    setState(await callRuntimeRpc<PresetProviderState>(requestTarget, 'presetProviders.list', null))
  }, [requestTarget])
  useEffect(() => {
    let active = true
    void reload()
      .then(() => {
        if (active) {
          setError(null)
        }
      })
      .catch(() => {
        if (active) {
          setError('load')
        }
      })
    return () => {
      active = false
    }
  }, [reload])
  const save = async (
    model: PresetProviderModel | null,
    effort: PresetClaudeEffort | null
  ): Promise<void> => {
    setPending(true)
    try {
      await callRuntimeRpc<PresetProviderClaudeSubagentModelResult>(
        requestTarget,
        'presetProviders.setClaudeSubagentModel',
        { model, effort }
      )
      // The host drops a selection whose provider is disabled.
      await reload()
      setError(null)
    } catch {
      setError('save')
    } finally {
      setPending(false)
    }
  }
  const models = state?.agentModels.claude ?? []
  const selected = state?.claudeSubagentModel ?? null
  const effort = state?.claudeSubagentEffort ?? null
  const modelLabel = (model: PresetAgentModel): string => {
    const provider = state?.providers.find(({ id }) => id === model.providerId)
    const name = model.name ?? model.modelId
    return provider ? `${provider.name} · ${name}` : name
  }
  const listed =
    selected && !models.some(({ slug }) => slug === selected.slug) ? [...models, selected] : models
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      <AgentChoiceMenu
        label={t('settings.agents.claudeSubagentModel.label', 'Subagent model')}
        row
        value={selected?.slug ?? DEFAULT_VALUE}
        disabled={pending || !state || models.length === 0}
        choices={[
          {
            value: DEFAULT_VALUE,
            label: t('settings.agents.claudeSubagentModel.modelDefault', 'Default (inherit)')
          },
          ...listed.map((model) => ({ value: model.slug, label: modelLabel(model) }))
        ]}
        onChange={(slug) => {
          const model = listed.find((candidate) => candidate.slug === slug)
          void save(model ? modelParam(model) : null, model ? effort : null)
        }}
      />
      <AgentChoiceMenu
        label={t('settings.agents.claudeSubagentModel.effortLabel', 'Subagent effort')}
        row
        value={effort ?? DEFAULT_VALUE}
        // The host keeps an effort only alongside a model, so there is nothing to set yet.
        disabled={pending || !selected}
        choices={[
          {
            value: DEFAULT_VALUE,
            label: t('settings.agents.claudeSubagentModel.effortDefault', 'Default')
          },
          ...PRESET_CLAUDE_EFFORTS.map((value) => ({
            value,
            label: t(EFFORT_LABELS[value].key, EFFORT_LABELS[value].fallback)
          }))
        ]}
        onChange={(next) => {
          if (!selected) {
            return
          }
          void save(
            modelParam(selected),
            next === DEFAULT_VALUE ? null : (next as PresetClaudeEffort)
          )
        }}
      />
      <p className="text-xs text-muted-foreground">
        {t(
          'settings.agents.claudeSubagentModel.hint',
          "Applies only when this chat's model comes from the same provider; otherwise subagents inherit the chat's model."
        )}
      </p>
      {state && models.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.agents.claudeSubagentModel.empty',
            'No Claude Code models are bound in Settings → Agents → Preset providers.'
          )}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error === 'load'
            ? t(
                'settings.agents.claudeSubagentModel.loadFailed',
                'Could not load preset providers.'
              )
            : t(
                'settings.agents.claudeSubagentModel.saveFailed',
                'Could not save the subagent model.'
              )}
        </p>
      ) : null}
    </div>
  )
}
