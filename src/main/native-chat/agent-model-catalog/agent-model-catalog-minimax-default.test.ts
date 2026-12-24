import { expect, it } from 'vitest'
import {
  agentReadsProjectModelConfig,
  workspaceMayOverrideDefaultModel
} from './agent-project-model-override'

it('names MiniMax Code its listing default in every workspace, as no project file picks its model', async () => {
  expect(agentReadsProjectModelConfig('minimax-code')).toBe(false)
  expect(
    await workspaceMayOverrideDefaultModel({
      agent: 'minimax-code',
      workspacePath: '/repo',
      accountHomePath: '/account'
    })
  ).toBe(false)
})
