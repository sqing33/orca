import { expect, it } from 'vitest'
import { agentModelChannels, filterModelChoicesByChannel } from './agent-model-channels'

const rows = [
  { id: 'a', channel: { id: 'p1', label: 'Provider One' } },
  { id: 'b' },
  { id: 'c', channel: { id: 'p2', label: 'P2' } },
  { id: 'd', channel: { id: 'p1', label: 'Provider One' } }
]

it('lists distinct channels in first-seen order', () => {
  expect(agentModelChannels(rows)).toEqual([
    { id: 'p1', label: 'Provider One' },
    { id: 'p2', label: 'P2' }
  ])
})

it('filtering by an unknown or absent channel leaves the whole list', () => {
  expect(filterModelChoicesByChannel(rows, undefined)).toBe(rows)
  expect(filterModelChoicesByChannel(rows, 'p1').map((row) => row.id)).toEqual(['a', 'd'])
})
