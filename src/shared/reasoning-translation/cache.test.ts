import { describe, expect, it } from 'vitest'
import { ReasoningTranslationCache } from './cache'
import { reasoningTranslationCacheKey } from './cache-key'

describe('ReasoningTranslationCache', () => {
  it('evicts least-recently-used entries and keeps a bounded total size', () => {
    const cache = new ReasoningTranslationCache(2, 1_000)
    cache.set('a', 'one')
    cache.set('b', 'two')
    expect(cache.get('a')).toBe('one')
    cache.set('c', 'three')
    expect(cache.get('b')).toBeNull()
    expect(cache.get('a')).toBe('one')
    expect(cache.get('c')).toBe('three')
    expect(cache.size).toBe(2)
  })

  it('drops entries larger than the character budget instead of growing without bound', () => {
    const cache = new ReasoningTranslationCache(10, 12)
    cache.set('k', 'x'.repeat(12))
    expect(cache.get('k')).toBeNull()
  })
})

describe('reasoningTranslationCacheKey', () => {
  const base = {
    target: 'local',
    scope: 'claude:ses_1',
    messageId: 'm1',
    source: 'hello',
    engine: 'google',
    providerFingerprint: 'none',
    targetLanguage: 'zh-CN'
  }

  it('changes when source, engine, target language or provider fingerprint changes', () => {
    const key = reasoningTranslationCacheKey(base)
    expect(reasoningTranslationCacheKey({ ...base, source: 'hello!' })).not.toBe(key)
    expect(reasoningTranslationCacheKey({ ...base, engine: 'openaiCompatible' })).not.toBe(key)
    expect(reasoningTranslationCacheKey({ ...base, targetLanguage: 'ja' })).not.toBe(key)
    expect(reasoningTranslationCacheKey({ ...base, providerFingerprint: 'local|m' })).not.toBe(key)
  })
})
