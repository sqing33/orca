import { defineMethod, InvalidArgumentError } from '../../core'
import {
  ReasoningTranslationProviderSetParams,
  ReasoningTranslationTranslateParams
} from '../../../../../shared/rpc-contract/reasoning-translation/reasoning-translation-params'
import { isAgentRpcCaller } from '../../callers/rpc-caller-identity'
import { DEFAULT_REASONING_TRANSLATION_SETTINGS } from '../../../../../shared/reasoning-translation/types'
import { translateReasoning } from '../../../../reasoning-translation/reasoning-translation-service'
import {
  clearReasoningTranslationProvider,
  saveReasoningTranslationProvider,
  summarizeReasoningTranslationProvider
} from '../../../../reasoning-translation/reasoning-translation-provider-store'

function assertProviderWriter(
  caller: Parameters<typeof isAgentRpcCaller>[0],
  plugin: unknown
): void {
  if (plugin !== undefined || isAgentRpcCaller(caller)) {
    throw new InvalidArgumentError('Change the translation provider from Orca Settings.')
  }
}

export const REASONING_TRANSLATION_METHODS = [
  defineMethod({
    name: 'reasoningTranslation.translate',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: ReasoningTranslationTranslateParams,
    handler: async (params, { runtime, signal }) =>
      translateReasoning(params, {
        settings: {
          ...DEFAULT_REASONING_TRANSLATION_SETTINGS,
          ...runtime.parts.host.requireStore().getSettings()
        },
        signal
      })
  }),
  defineMethod({
    name: 'reasoningTranslation.provider.status',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: async () => summarizeReasoningTranslationProvider()
  }),
  defineMethod({
    name: 'reasoningTranslation.provider.set',
    permission: 'settings-write',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: ReasoningTranslationProviderSetParams,
    handler: async (params, { caller, plugin }) => {
      assertProviderWriter(caller, plugin)
      return saveReasoningTranslationProvider(params)
    }
  }),
  defineMethod({
    name: 'reasoningTranslation.provider.clear',
    permission: 'settings-write',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: async (_params, { caller, plugin }) => {
      assertProviderWriter(caller, plugin)
      await clearReasoningTranslationProvider()
      return summarizeReasoningTranslationProvider()
    }
  })
]
