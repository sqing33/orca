import { describe, expect, it } from 'vitest'
import {
  MINIMAX_DEFAULT_MODEL_SLUG,
  minimaxModelOptions,
  minimaxModelRoute,
  minimaxModelSlug,
  parseMinimaxModelSlug
} from './model-catalog'
import type { McodeModel } from './protocol'

const MODELS: McodeModel[] = [
  {
    provider_id: 'minimax',
    provider_name: 'MiniMax',
    model_id: 'MiniMax-M3',
    display_name: 'MiniMax M3',
    variant: 'highspeed',
    selected: true,
    context_limit: 512000,
    default_effort: 'medium',
    effort_options: ['low', 'medium', 'high']
  },
  {
    provider_id: 'anthropic',
    model_id: 'claude-sonnet',
    display_name: 'Claude Sonnet',
    enabled: false
  }
]

describe('MiniMax model catalog conversion', () => {
  it('round-trips picker slugs including provider and variant into a message route', () => {
    const slug = minimaxModelSlug(MODELS[0])
    expect(slug).toBe('MiniMax-M3:highspeed@minimax')
    expect(parseMinimaxModelSlug(slug)).toEqual({
      provider_id: 'minimax',
      model_id: 'MiniMax-M3',
      variant: 'highspeed'
    })
    expect(minimaxModelRoute({ model: slug, effort: 'high' })).toEqual({
      provider_id: 'minimax',
      model_id: 'MiniMax-M3',
      variant: 'highspeed',
      thinking: { effort: 'high' }
    })
    expect(minimaxModelRoute({ model: MINIMAX_DEFAULT_MODEL_SLUG, effort: 'high' })).toBeUndefined()
    expect(minimaxModelRoute({ effort: 'high' })).toBeUndefined()
  })

  it('lists enabled models with default model, efforts and context descriptions', () => {
    expect(minimaxModelOptions(MODELS)).toEqual([
      {
        id: 'MiniMax-M3:highspeed@minimax',
        channel: { id: 'minimax', label: 'MiniMax' },
        channelId: 'minimax',
        channelLabel: 'MiniMax',
        label: 'MiniMax M3 (highspeed) · MiniMax',
        description: 'Context window: 512K',
        isDefault: true,
        defaultEffort: 'medium',
        efforts: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' }
        ]
      }
    ])
  })

  it('hides the thinking variant from labels and offers on/off for switchable thinking', () => {
    expect(
      minimaxModelOptions([
        {
          provider_id: 'nas',
          provider_name: 'nas',
          model_id: 'MiniMax-M3',
          display_name: 'M3',
          variant: 'thinking',
          thinking_config: { mode: 'switchable', default_value: 'true' }
        }
      ])
    ).toEqual([
      {
        id: 'MiniMax-M3:thinking@nas',
        channel: { id: 'nas', label: 'nas' },
        channelId: 'nas',
        channelLabel: 'nas',
        label: 'M3 · nas',
        isDefault: false,
        defaultEffort: 'on',
        efforts: [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'On' }
        ]
      }
    ])
  })

  it('hides the thinking variant from the name while the slug still routes it', () => {
    const thinking: McodeModel = { ...MODELS[0], variant: 'thinking' }
    expect(minimaxModelSlug(thinking)).toBe('MiniMax-M3:thinking@minimax')
    expect(minimaxModelOptions([thinking])[0]).toMatchObject({
      id: 'MiniMax-M3:thinking@minimax',
      label: 'MiniMax M3 · MiniMax'
    })
    expect(
      minimaxModelOptions([{ ...thinking, model_id: 'MiniMax-M3-thinking' }])[0]
    ).toMatchObject({ label: 'MiniMax M3 · MiniMax' })
  })
})
