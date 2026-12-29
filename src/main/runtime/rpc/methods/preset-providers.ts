import { defineMethod, notShared } from '../core'
import {
  PresetProviderListModelsParams,
  PresetProviderRemoveParams,
  PresetProviderSetAgentModelsParams,
  PresetProviderSetClaudeSubagentModelParams,
  PresetProviderUpsertParams,
  type PresetProviderAgentModelsResult,
  type PresetProviderClaudeSubagentModelResult,
  type PresetProviderListResult,
  type PresetProviderModelsResult,
  type PresetProviderRemoveResult,
  type PresetProviderResult
} from '../../../../shared/rpc-contract/preset-providers-params'
import { notifyAgentsRefreshedOnHost } from '../../../preflight/agents-refreshed-on-host'
import { listPresetProviderModels } from '../../../preset-providers/preset-provider-model-list'
import {
  readPresetProviderState,
  removePresetProvider,
  setClaudeSubagentModel,
  setPresetAgentModels,
  upsertPresetProvider
} from '../../../preset-providers/preset-provider-store'

export const PRESET_PROVIDER_METHODS = [
  defineMethod({
    name: 'presetProviders.list',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: (): Promise<PresetProviderListResult> => readPresetProviderState()
  }),
  defineMethod({
    callers: { phone: 'refused', teammate: 'refused' },
    name: 'presetProviders.save',
    ...notShared('accounts-admin'),
    params: PresetProviderUpsertParams,
    handler: async (params): Promise<PresetProviderResult> => {
      const provider = await upsertPresetProvider(params)
      // The launch overlay and both model catalogs read this store.
      notifyAgentsRefreshedOnHost(true)
      return { provider }
    }
  }),
  defineMethod({
    callers: { phone: 'refused', teammate: 'refused' },
    name: 'presetProviders.remove',
    ...notShared('accounts-admin'),
    params: PresetProviderRemoveParams,
    handler: async (params): Promise<PresetProviderRemoveResult> => {
      await removePresetProvider(params.providerId)
      notifyAgentsRefreshedOnHost(true)
      return { success: true }
    }
  }),
  defineMethod({
    name: 'presetProviders.listModels',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: PresetProviderListModelsParams,
    handler: async (params): Promise<PresetProviderModelsResult> => ({
      models: await listPresetProviderModels(params.providerId)
    })
  }),
  defineMethod({
    callers: { phone: 'refused', teammate: 'refused' },
    name: 'presetProviders.setAgentModels',
    ...notShared('accounts-admin'),
    params: PresetProviderSetAgentModelsParams,
    handler: async (params): Promise<PresetProviderAgentModelsResult> => {
      const models = await setPresetAgentModels(params.agent, params.models)
      notifyAgentsRefreshedOnHost(true)
      return { models }
    }
  }),
  defineMethod({
    callers: { phone: 'refused', teammate: 'refused' },
    name: 'presetProviders.setClaudeSubagentModel',
    ...notShared('accounts-admin'),
    params: PresetProviderSetClaudeSubagentModelParams,
    handler: async (params): Promise<PresetProviderClaudeSubagentModelResult> => {
      const { model, effort } = await setClaudeSubagentModel(params.model, params.effort)
      notifyAgentsRefreshedOnHost(true)
      return { model, effort }
    }
  })
]
