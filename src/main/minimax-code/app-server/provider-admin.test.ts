import { describe, expect, it } from 'vitest'
import { createMcodeProviderAdmin, type McodeProviderConnection } from './provider-admin'
import { mergeMcodeModelInputs } from './provider-admin-wire'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'

const launch: ProviderProcessLaunch = { command: 'mcode', args: ['app-server'] }

function connectionFor(
  respond: (input: Parameters<McodeProviderConnection['call']>[0]) => unknown
): {
  connection: McodeProviderConnection
  calls: Parameters<McodeProviderConnection['call']>[0][]
} {
  const calls: Parameters<McodeProviderConnection['call']>[0][] = []
  const connection: McodeProviderConnection = {
    initialize: async () => undefined,
    call: async (input) => {
      calls.push(input)
      return respond(input)
    },
    close: async () => undefined
  }
  return { connection, calls }
}

const workProvider = {
  provider_id: 'work',
  name: 'Work',
  kind: 'custom',
  enabled: true,
  base_url: 'https://example.com/v1',
  api_format: 'openai-completions',
  has_api_key: true,
  masked_api_key: 'sk-***',
  models: [
    {
      model_id: 'deep',
      display_name: 'Deep',
      enabled: true,
      context_limit: 128000,
      max_output_tokens: 8192,
      effort_options: ['low', 'high'],
      thinking_config: { mode: 'forced_on' },
      modalities: { input: ['text', 'image'] },
      configuration_source: 'discovered'
    }
  ]
}

describe('MiniMax Code custom provider admin', () => {
  it('lists custom providers without leaking credentials or OAuth entries', async () => {
    const { connection, calls } = connectionFor(() => ({
      providers: [
        workProvider,
        { provider_id: 'minimax_oauth', name: 'MiniMax OAuth', kind: 'oauth' }
      ]
    }))
    const admin = createMcodeProviderAdmin({
      resolveLaunch: async () => launch,
      connect: () => connection
    })

    expect(await admin.list()).toEqual([
      {
        id: 'work',
        name: 'Work',
        baseUrl: 'https://example.com/v1',
        apiFormat: 'openai-completions',
        enabled: true,
        hasApiKey: true,
        maskedApiKey: 'sk-***',
        models: [{ id: 'deep', displayName: 'Deep' }]
      }
    ])
    expect(calls[0]).toEqual({ method: 'GET', path: '/model-providers/user/list' })
  })

  it('creates providers with API key auth and snake_case wire models', async () => {
    const { connection, calls } = connectionFor(() => ({
      success: true,
      provider: {
        ...workProvider,
        models: [{ model_id: 'new-model', display_name: 'New model', enabled: true }]
      }
    }))
    const admin = createMcodeProviderAdmin({
      resolveLaunch: async () => launch,
      connect: () => connection
    })

    const created = await admin.create({
      name: 'Work',
      baseUrl: 'https://example.com/v1',
      apiKey: 'secret',
      apiFormat: 'openai-completions',
      models: [{ id: 'new-model', displayName: 'New model' }]
    })

    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/model-providers/user/create',
      body: {
        name: 'Work',
        base_url: 'https://example.com/v1',
        api_key: 'secret',
        api_format: 'openai-completions',
        models: [
          {
            model_id: 'new-model',
            display_name: 'New model',
            enabled: true,
            configuration_source: 'manual'
          }
        ],
        save_and_use: false
      }
    })
    expect(created).not.toHaveProperty('apiKey')
  })

  it('keeps saved model settings on update and omits a blank API key', async () => {
    const { connection, calls } = connectionFor((input) => {
      if (input.method === 'GET') {
        return { providers: [workProvider] }
      }
      return { success: true, provider: { ...workProvider, name: 'Renamed' } }
    })
    const admin = createMcodeProviderAdmin({
      resolveLaunch: async () => launch,
      connect: () => connection
    })

    await admin.update({
      providerId: 'work',
      name: 'Renamed',
      apiKey: '',
      models: [{ id: 'deep', displayName: 'Deep' }, { id: 'fresh' }]
    })

    expect(calls[0]).toEqual({ method: 'GET', path: '/model-providers/user/list' })
    expect(calls[1]).toEqual({
      method: 'POST',
      path: '/model-providers/user/work/update',
      body: {
        name: 'Renamed',
        models: [
          {
            model_id: 'deep',
            display_name: 'Deep',
            enabled: true,
            limit: { context: 128000, output: 8192 },
            effort_options: ['low', 'high'],
            thinking_config: { mode: 'forced_on' },
            modalities: { input: ['text', 'image'] },
            configuration_source: 'discovered'
          },
          { model_id: 'fresh', enabled: true, configuration_source: 'manual' }
        ]
      }
    })
  })

  it('deletes providers by encoded id', async () => {
    const { connection, calls } = connectionFor(() => ({ success: true }))
    const admin = createMcodeProviderAdmin({
      resolveLaunch: async () => launch,
      connect: () => connection
    })

    await admin.remove('work/house')

    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/model-providers/user/work%2Fhouse/delete'
    })
  })

  it('dedupes models and preserves existing fields', () => {
    expect(
      mergeMcodeModelInputs(
        [
          {
            model_id: 'deep',
            display_name: 'Deep',
            context_limit: 128000,
            configuration_source: 'discovered'
          }
        ],
        [{ id: 'deep', displayName: '' }, { id: 'deep', displayName: 'Other' }, { id: 'fresh' }]
      )
    ).toEqual([
      {
        model_id: 'deep',
        display_name: 'Deep',
        limit: { context: 128000 },
        configuration_source: 'discovered'
      },
      { model_id: 'fresh', enabled: true, configuration_source: 'manual' }
    ])
  })
})
