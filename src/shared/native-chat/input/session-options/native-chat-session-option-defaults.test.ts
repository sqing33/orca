import { describe, expect, it } from 'vitest'
import { getAgentSessionOptionCatalog } from '../../../agent-session/options/agent-session-option-catalog'
import { createStructuredAgentSessionOptionState } from '../../../agent-session/options/structured-agent-session-options'
import { structuredAgentSessionOptionView } from '../../../agent-session/options/view/structured-agent-session-option-view'
import { agentPickerChoiceSeeds } from '../../../agent-launch/picker/agent-launch-picker-defaults'
import {
  applyNativeChatSessionOptionSettingsMutation,
  explicitStructuredLaunchSeedOptions,
  structuredLaunchModelSeedOptions,
  structuredLaunchSeedOptions
} from './native-chat-session-option-defaults'

it('leaves legacy Codex picks dormant, including old effort for a newly picked model', () => {
  const legacy = { model: 'retired', valuesByModel: { current: { effort: 'low' } } }
  const settings = { nativeChatSessionOptions: { codex: legacy } }
  expect(structuredLaunchSeedOptions(settings, 'codex', 'chat')).toEqual({ permissionMode: 'ask' })
  const saved = applyNativeChatSessionOptionSettingsMutation(settings.nativeChatSessionOptions, {
    type: 'apply-picks',
    agent: 'codex',
    picks: [{ modelId: 'current', optionId: 'model', value: 'current' }]
  })
  const reloaded = { nativeChatSessionOptions: saved ?? undefined }
  expect(saved?.codex).toMatchObject(legacy)
  expect(agentPickerChoiceSeeds('codex', reloaded, 'chat').structured.model).toBe('current')
  expect(structuredLaunchSeedOptions(reloaded, 'codex', 'chat')).toEqual({
    model: 'current',
    permissionMode: 'ask'
  })
  expect(agentPickerChoiceSeeds('codex', reloaded).structured.model).toBeUndefined()
})

it('keeps the last Codex pair across an independent utility launch and explicit model changes', () => {
  const pick = (model: string, effort: string) => [
    { modelId: model, optionId: 'model', value: model },
    { modelId: model, optionId: 'effort', value: effort }
  ]
  const settings = {
    nativeChatSessionOptions:
      applyNativeChatSessionOptionSettingsMutation(
        {},
        {
          type: 'apply-picks',
          agent: 'codex',
          picks: [
            ...pick('gpt-6-luna', 'low'),
            ...pick('gpt-6.3-astra', 'medium'),
            { modelId: 'utility', optionId: 'serviceTier', value: 'fast' }
          ]
        }
      ) ?? undefined
  }
  expect(structuredLaunchSeedOptions(settings, 'codex', 'configured')).toEqual({
    permissionMode: 'ask'
  })
  expect(structuredLaunchModelSeedOptions(settings, 'codex', { model: 'utility' })).toEqual({
    model: 'utility'
  })
  const seed = structuredLaunchSeedOptions(settings, 'codex', 'chat')
  const state = createStructuredAgentSessionOptionState(
    'codex',
    getAgentSessionOptionCatalog('codex')
  )
  expect(
    structuredAgentSessionOptionView(state, seed, { model: 'other' }).record.values.effort
  ).toBeUndefined()
  expect(seed).toEqual({
    model: 'gpt-6.3-astra',
    effort: 'medium',
    permissionMode: 'ask'
  })
  settings.nativeChatSessionOptions =
    applyNativeChatSessionOptionSettingsMutation(settings.nativeChatSessionOptions, {
      type: 'apply-picks',
      agent: 'codex',
      picks: [{ modelId: 'gpt-6-luna', optionId: 'model', value: 'gpt-6-luna' }]
    }) ?? undefined
  expect(structuredLaunchSeedOptions(settings, 'codex', 'chat')).toEqual({
    model: 'gpt-6-luna',
    effort: 'low',
    permissionMode: 'ask'
  })
})

describe('other agents ignore remembered chat picks', () => {
  const rememberedChatPick = {
    claude: {
      model: 'claude-opus-4-6',
      valuesByModel: {
        'claude-opus-4-6': { effort: 'max', fastMode: true },
        'claude-sonnet-4-6': { effort: 'high', fastMode: true }
      }
    }
  }

  it('preserves Agent default when no model is configured in Settings > Agents', () => {
    const settings = {
      nativeChatPermissionMode: 'ask' as const,
      nativeChatSessionOptions: rememberedChatPick
    }

    expect(structuredLaunchSeedOptions(settings, 'claude')).toEqual({ permissionMode: 'ask' })
    expect(explicitStructuredLaunchSeedOptions(settings, 'claude')).toBeUndefined()
    expect(agentPickerChoiceSeeds('claude', settings).structured).toEqual({
      options: {},
      permissionMode: 'ask'
    })
  })

  it('preserves Settings > Agents model and default effort without leaking remembered options', () => {
    const settings = {
      nativeChatPermissionMode: 'full-access' as const,
      agentLaunchChoices: {
        claude: { model: 'claude-sonnet-4-6' }
      },
      nativeChatSessionOptions: rememberedChatPick
    }

    expect(structuredLaunchSeedOptions(settings, 'claude')).toEqual({
      model: 'claude-sonnet-4-6',
      permissionMode: 'full-access'
    })
    expect(explicitStructuredLaunchSeedOptions(settings, 'claude')).toEqual({
      model: 'claude-sonnet-4-6'
    })
    expect(agentPickerChoiceSeeds('claude', settings).structured).toEqual({
      model: 'claude-sonnet-4-6',
      options: {},
      permissionMode: 'full-access'
    })
  })

  it('preserves model-agnostic Settings > Agents effort without adopting a remembered model', () => {
    const settings = {
      agentLaunchChoices: {
        claude: { options: { effort: 'medium' } }
      },
      nativeChatSessionOptions: rememberedChatPick
    }

    expect(structuredLaunchSeedOptions(settings, 'claude')).toEqual({
      effort: 'medium',
      permissionMode: 'ask'
    })
    expect(explicitStructuredLaunchSeedOptions(settings, 'claude')).toEqual({ effort: 'medium' })
    expect(
      structuredLaunchModelSeedOptions(settings, 'claude', { model: 'claude-sonnet-4-6' })
    ).toEqual({
      model: 'claude-sonnet-4-6',
      effort: 'medium'
    })
  })
})

describe('Kimi interactive chat model memory', () => {
  const pickModelWithEffort = (model: string, effort: string) => [
    { modelId: model, optionId: 'model', value: model },
    { modelId: model, optionId: 'effort', value: effort }
  ]

  it('persists only model and effort picks under kimi.interactive and seeds chat launches with them', () => {
    const saved = applyNativeChatSessionOptionSettingsMutation(
      {},
      {
        type: 'apply-picks',
        agent: 'kimi',
        picks: [
          ...pickModelWithEffort('kimi-code/k3.2-flash', 'max'),
          { modelId: 'nas-mmx/kimi-k3.1-pro', optionId: 'fastMode', value: true },
          ...pickModelWithEffort('nas-mmx/kimi-k3.1-pro', 'low')
        ]
      }
    )
    const settings = { nativeChatSessionOptions: saved ?? undefined }
    expect(saved?.kimi?.interactive).toMatchObject({ model: 'nas-mmx/kimi-k3.1-pro' })
    expect(
      saved?.kimi?.interactive?.valuesByModel?.['nas-mmx/kimi-k3.1-pro']?.fastMode
    ).toBeUndefined()
    expect(structuredLaunchSeedOptions(settings, 'kimi', 'chat')).toEqual({
      model: 'nas-mmx/kimi-k3.1-pro',
      effort: 'low',
      permissionMode: 'ask'
    })
    expect(structuredLaunchSeedOptions(settings, 'kimi', 'configured')).toEqual({
      permissionMode: 'ask'
    })
    expect(agentPickerChoiceSeeds('kimi', settings, 'chat').structured.model).toBe(
      'nas-mmx/kimi-k3.1-pro'
    )
  })

  it('prefers an explicit Settings > Agents model and skips remembered models missing from the catalog', () => {
    const saved = applyNativeChatSessionOptionSettingsMutation(
      {},
      {
        type: 'apply-picks',
        agent: 'kimi',
        picks: pickModelWithEffort('nas-mmx/kimi-k3.1-pro', 'low')
      }
    )
    const settings = {
      nativeChatSessionOptions: saved ?? undefined,
      agentLaunchChoices: { kimi: { model: 'kimi-code/k3.2-flash', options: { effort: 'high' } } }
    }
    expect(structuredLaunchSeedOptions(settings, 'kimi', 'chat')).toEqual({
      model: 'kimi-code/k3.2-flash',
      effort: 'high',
      permissionMode: 'ask'
    })

    const openSettings = {
      nativeChatSessionOptions: saved ?? undefined,
      agentLaunchChoices: { kimi: { options: { effort: 'medium' } } }
    }
    expect(
      structuredLaunchSeedOptions(
        openSettings,
        'kimi',
        'chat',
        (model) => model !== 'nas-mmx/kimi-k3.1-pro'
      )
    ).toEqual({ effort: 'medium', permissionMode: 'ask' })
    expect(
      structuredLaunchSeedOptions(
        openSettings,
        'kimi',
        'chat',
        (model) => model === 'nas-mmx/kimi-k3.1-pro'
      )
    ).toEqual({ model: 'nas-mmx/kimi-k3.1-pro', effort: 'medium', permissionMode: 'ask' })
  })

  it.each([
    ['omp', 'provider/omp-model'],
    ['opencode', 'provider/oc-model'],
    ['minimax-code', 'minimax-model:high@channel-a']
  ] as const)(
    'remembers model and effort for %s new chats when Settings leaves model open',
    (agent, model) => {
      const saved = applyNativeChatSessionOptionSettingsMutation(
        {},
        {
          type: 'apply-picks',
          agent,
          picks: [
            { modelId: model, optionId: 'model', value: model },
            { modelId: model, optionId: 'effort', value: 'high' }
          ]
        }
      )
      expect(saved?.[agent]?.interactive?.model).toBe(model)
      expect(
        structuredLaunchSeedOptions({ nativeChatSessionOptions: saved ?? undefined }, agent, 'chat')
      ).toEqual({
        model,
        effort: 'high',
        permissionMode: 'ask'
      })
    }
  )

  it('leaves non-whitelist agents off the interactive record', () => {
    const saved = applyNativeChatSessionOptionSettingsMutation(
      {},
      {
        type: 'apply-picks',
        agent: 'kilo',
        picks: pickModelWithEffort('provider/model-x', 'high')
      }
    )
    expect(saved?.kilo?.interactive).toBeUndefined()
    expect(
      structuredLaunchSeedOptions({ nativeChatSessionOptions: saved ?? undefined }, 'kilo', 'chat')
    ).toEqual({ permissionMode: 'ask' })
  })
})
