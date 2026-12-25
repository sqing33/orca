import { defineMethod, notShared } from '../../core'
import {
  CreateMcodeChannelParams,
  RemoveMcodeChannelParams,
  UpdateMcodeChannelParams,
  type McodeChannelListResult,
  type McodeChannelRemoveResult,
  type McodeChannelResult
} from '../../../../../shared/rpc-contract/accounts/mcode-channels-params'
import { notifyAgentsRefreshedOnHost } from '../../../../preflight/agents-refreshed-on-host'

export const MCODE_CHANNEL_METHODS = [
  defineMethod({
    name: 'mcodeChannels.list',
    ...notShared('workspace'),
    params: null,
    handler: async (_, { runtime }): Promise<McodeChannelListResult> => ({
      channels: await runtime.minimaxCodeChannelAdmin().list()
    })
  }),
  defineMethod({
    name: 'mcodeChannels.create',
    ...notShared('accounts-admin'),
    params: CreateMcodeChannelParams,
    handler: async (params, { runtime }): Promise<McodeChannelResult> => {
      const channel = await runtime.minimaxCodeChannelAdmin().create(params)
      // The mcode config changed: drop cached catalogs so the picker re-lists it.
      notifyAgentsRefreshedOnHost(true)
      return { channel }
    }
  }),
  defineMethod({
    name: 'mcodeChannels.update',
    ...notShared('accounts-admin'),
    params: UpdateMcodeChannelParams,
    handler: async (params, { runtime }): Promise<McodeChannelResult> => {
      const channel = await runtime.minimaxCodeChannelAdmin().update(params)
      notifyAgentsRefreshedOnHost(true)
      return { channel }
    }
  }),
  defineMethod({
    name: 'mcodeChannels.remove',
    ...notShared('accounts-admin'),
    params: RemoveMcodeChannelParams,
    handler: async (params, { runtime }): Promise<McodeChannelRemoveResult> => {
      await runtime.minimaxCodeChannelAdmin().remove(params.providerId)
      notifyAgentsRefreshedOnHost(true)
      return { success: true }
    }
  })
]
