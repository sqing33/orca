// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.resetModules()
  window.localStorage.clear()
})

describe('remembered model channel', () => {
  it('remembers a channel per agent and forgets it when cleared', async () => {
    const store = await import('./agent-model-channel-store')
    expect(store.getRememberedModelChannel('minimax-code')).toBeUndefined()
    store.rememberModelChannel('minimax-code', 'minimax')
    expect(store.getRememberedModelChannel('minimax-code')).toBe('minimax')
    expect(store.getRememberedModelChannel('claude')).toBeUndefined()
    store.rememberModelChannel('minimax-code', undefined)
    expect(store.getRememberedModelChannel('minimax-code')).toBeUndefined()
  })

  it('reads the channel saved by an earlier window', async () => {
    window.localStorage.setItem(
      'orca.agentPicker.modelChannel.v1',
      JSON.stringify({ 'minimax-code': 'minimax' })
    )
    const store = await import('./agent-model-channel-store')
    expect(store.getRememberedModelChannel('minimax-code')).toBe('minimax')
  })
})
