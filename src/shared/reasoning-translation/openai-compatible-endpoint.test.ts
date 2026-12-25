import { describe, expect, it } from 'vitest'
import {
  isSameOpenAiCompatibleChatEndpoint,
  openAiCompatibleChatUrl
} from './openai-compatible-endpoint'

describe('openAiCompatibleChatUrl', () => {
  it('accepts local http and remote https base URLs, with or without chat/completions', () => {
    expect(openAiCompatibleChatUrl('http://127.0.0.1:11434/v1/')).toBe(
      'http://127.0.0.1:11434/v1/chat/completions'
    )
    expect(openAiCompatibleChatUrl('https://api.example.com/v1/chat/completions')).toBe(
      'https://api.example.com/v1/chat/completions'
    )
  })

  it('rejects credentials, query strings, non-http schemes and remote plain http', () => {
    expect(() => openAiCompatibleChatUrl('https://user:pass@example.com/v1')).toThrow()
    expect(() => openAiCompatibleChatUrl('https://example.com/v1?key=1')).toThrow()
    expect(() => openAiCompatibleChatUrl('file:///tmp/model')).toThrow()
    expect(() => openAiCompatibleChatUrl('http://example.com/v1')).toThrow()
  })

  it('compares normalized endpoints', () => {
    expect(
      isSameOpenAiCompatibleChatEndpoint(
        'http://127.0.0.1:11434/v1',
        'http://127.0.0.1:11434/v1/chat/completions'
      )
    ).toBe(true)
    expect(
      isSameOpenAiCompatibleChatEndpoint('http://127.0.0.1:11434/v1', 'http://127.0.0.1:1234/v1')
    ).toBe(false)
  })
})
