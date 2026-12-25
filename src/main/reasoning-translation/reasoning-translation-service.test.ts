import { afterEach, describe, expect, it, vi } from 'vitest'
import { setMainHttpClient, type MainHttpClient } from '../network/http-client'
import { parseTranslationReply, ReasoningTranslationError } from './reasoning-translation-prompts'
import { translateReasoning } from './reasoning-translation-service'

const provider = {
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'test-model',
  apiKey: 'local-key'
}

const settings = (
  overrides: Partial<Parameters<typeof translateReasoning>[1]['settings']> = {}
) => ({
  reasoningTranslationEnabled: true,
  reasoningTranslationEngine: 'google' as const,
  ...overrides
})

function installFetch(fetch: (url: string, init?: RequestInit) => Promise<Response>): void {
  setMainHttpClient({
    fetch: (url, init) => fetch(String(url), init),
    proxySession: () => null
  } satisfies MainHttpClient)
}

afterEach(() => {
  setMainHttpClient(null)
  vi.restoreAllMocks()
})

describe('translateReasoning', () => {
  it('fails without touching the network when disabled', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    installFetch(fetch as unknown as typeof fetch)
    await expect(
      translateReasoning(
        { text: 'Hello', targetLanguage: 'zh-CN' },
        { settings: settings({ reasoningTranslationEnabled: false }) }
      )
    ).rejects.toBeInstanceOf(ReasoningTranslationError)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('translates prose and keeps a code fence byte-for-byte', async () => {
    const seen: string[] = []
    installFetch(async (url) => {
      seen.push(new URL(url).searchParams.get('q') ?? '')
      return Response.json([[['译', 'source', null, null]], null, 'en'])
    })
    const result = await translateReasoning(
      {
        text: 'Some prose here.\n\n```ts\nconst a = 1\n```\n\nMore prose.',
        targetLanguage: 'zh-CN'
      },
      { settings: settings() }
    )
    expect(result).toEqual({
      text: '译\n\n```ts\nconst a = 1\n```\n\n译',
      engine: 'google'
    })
    expect(seen).toHaveLength(2)
    expect(seen.join('|')).not.toContain('const a = 1')
  })

  it('sends no request when the text has no prose', async () => {
    const fetch = vi.fn()
    installFetch(fetch as unknown as typeof fetch)
    const result = await translateReasoning(
      { text: '`render()` + `mount()`', targetLanguage: 'zh-CN' },
      { settings: settings() }
    )
    expect(result.text).toBe('`render()` + `mount()`')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('redacts secrets before an external request', async () => {
    const seen: string[] = []
    installFetch(async (url) => {
      seen.push(new URL(url).searchParams.get('q') ?? '')
      return Response.json([[['译', 'source', null, null]], null, 'en'])
    })
    await translateReasoning(
      { text: 'API_KEY=9f8e7d6c5b4a39281706f5e4d3c2b1a0', targetLanguage: 'zh-CN' },
      { settings: settings() }
    )
    expect(seen[0]).toContain('[REDACTED]')
    expect(seen[0]).not.toContain('9f8e7d6c5b4a39281706f5e4d3c2b1a0')
  })

  it('falls back to an OpenAI-compatible provider when Google fails', async () => {
    const urls: string[] = []
    installFetch(async (url) => {
      urls.push(url)
      if (url.includes('translate.google')) {
        return new Response('nope', { status: 500 })
      }
      return Response.json({ choices: [{ message: { content: '{"translation":"译文"}' } }] })
    })
    const result = await translateReasoning(
      { text: 'Hello world', targetLanguage: 'zh-CN' },
      { settings: settings(), readProvider: async () => provider }
    )
    expect(result).toEqual({ text: '译文', engine: 'openaiCompatible' })
    expect(urls.filter((url) => url.includes('translate.google'))).toHaveLength(2)
    expect(urls.at(-1)).toBe('http://127.0.0.1:11434/v1/chat/completions')
  })

  it('does not fall back to Google when the configured provider fails', async () => {
    const urls: string[] = []
    installFetch(async (url) => {
      urls.push(url)
      return new Response('nope', { status: 500 })
    })
    await expect(
      translateReasoning(
        { text: 'Hello world', targetLanguage: 'zh-CN' },
        {
          settings: settings({ reasoningTranslationEngine: 'openaiCompatible' }),
          readProvider: async () => provider
        }
      )
    ).rejects.toBeInstanceOf(ReasoningTranslationError)
    expect(urls).toHaveLength(1)
    expect(urls[0]).toContain('127.0.0.1:11434')
  })

  it('rejects a missing provider with an actionable message', async () => {
    installFetch(async () => new Response('nope', { status: 500 }))
    await expect(
      translateReasoning(
        { text: 'Hello world', targetLanguage: 'zh-CN' },
        {
          settings: settings({ reasoningTranslationEngine: 'openaiCompatible' }),
          readProvider: async () => null
        }
      )
    ).rejects.toThrow(/not configured/i)
  })

  it('batches multiple prose pieces into one provider request while keeping code local', async () => {
    const requests: string[] = []
    installFetch(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: [{ content: string }, { content: string }]
      }
      requests.push(body.messages[1].content)
      return Response.json({
        choices: [{ message: { content: '{"translation":"第一段\\nZXQ0QXZ\\n第二段"}' } }]
      })
    })
    const result = await translateReasoning(
      {
        text: 'First prose.\n\n```ts\nconst a = 1\n```\n\nSecond prose.',
        targetLanguage: 'zh-CN'
      },
      {
        settings: settings({ reasoningTranslationEngine: 'openaiCompatible' }),
        readProvider: async () => provider
      }
    )
    expect(requests).toHaveLength(1)
    expect(requests[0]).toContain('ZXQ0QXZ')
    expect(requests[0]).not.toContain('const a = 1')
    expect(result.text).toContain('第一段')
    expect(result.text).toContain('第二段')
    expect(result.text).toContain('const a = 1')
    expect(result.engine).toBe('openaiCompatible')
  })

  it('falls back to per-piece provider calls when a marker is not preserved', async () => {
    const requests: string[] = []
    installFetch(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: [{ content: string }, { content: string }]
      }
      requests.push(body.messages[1].content)
      const translation = requests.length === 1 ? '缺少分隔标记' : `第${requests.length}段`
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ translation }) } }]
      })
    })
    const result = await translateReasoning(
      {
        text: 'First prose.\n\n```ts\nconst a = 1\n```\n\nSecond prose.',
        targetLanguage: 'zh-CN'
      },
      {
        settings: settings({ reasoningTranslationEngine: 'openaiCompatible' }),
        readProvider: async () => provider
      }
    )
    expect(requests).toHaveLength(3)
    expect(result.text).toContain('第2段')
    expect(result.text).toContain('第3段')
    expect(result.text).toContain('const a = 1')
  })
})

describe('parseTranslationReply', () => {
  it('accepts a JSON object and rejects bare prose or empty values', () => {
    expect(parseTranslationReply('{"translation":"你好"}')).toBe('你好')
    expect(parseTranslationReply('```json\n{"translation":"你好"}\n```')).toBe('你好')
    expect(() => parseTranslationReply('你好')).toThrow(/JSON/)
    expect(() => parseTranslationReply('{"translation":""}')).toThrow(/empty/)
  })
})
