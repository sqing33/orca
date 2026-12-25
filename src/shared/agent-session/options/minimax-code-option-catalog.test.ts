import { expect, it } from 'vitest'
import {
  getAgentSessionOptionCatalog,
  getAgentSessionOptionLaunchCatalog
} from './agent-session-option-catalog'
import {
  sourceControlActionAgentPicksModel,
  sourceControlActionOptions
} from '../../source-control/ai/recipes/source-control-action-options'

it('registers MiniMax Code effort choices and lets Settings pick its model', () => {
  const catalog = getAgentSessionOptionLaunchCatalog('minimax-code')
  expect(catalog).toBe(getAgentSessionOptionCatalog('minimax-code'))
  expect(catalog?.structuredModelChoice).toBe(true)
  expect(sourceControlActionAgentPicksModel('minimax-code')).toBe(true)
  const effort = catalog?.unknownModelOptions?.find((option) => option.id === 'effort')
  expect(
    effort?.kind.type === 'select' && effort.kind.choices.map((choice) => choice.value)
  ).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'default'])
})

it('routes the MiniMax Code effort choice to chats only', () => {
  expect(
    sourceControlActionOptions('minimax-code', '').map(({ option, route }) => ({
      id: option.id,
      route
    }))
  ).toEqual([{ id: 'effort', route: 'chats' }])
})
