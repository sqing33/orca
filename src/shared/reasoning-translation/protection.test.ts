import { describe, expect, it } from 'vitest'
import { protectedTextParts, redactSecrets, type ProtectedTextPart } from './protection'

const codeParts = (text: string): string[] =>
  protectedTextParts(text)
    .filter((part: ProtectedTextPart) => part.code)
    .map((part: ProtectedTextPart) => part.text)

describe('protectedTextParts', () => {
  it('keeps a fenced block whole, including an unclosed one', () => {
    expect(codeParts('Before\n\n```ts\nconst a = 1\n```\n\nAfter')).toEqual([
      '```ts\nconst a = 1\n```\n'
    ])
    const fence = protectedTextParts('Before\n\n```ts\nconst a = 1\n').find((part) => part.code)
    expect(fence?.text).toBe('```ts\nconst a = 1\n')
    expect(fence?.complete).toBe(false)
  })

  it('marks indented blocks and shell lines as code', () => {
    expect(codeParts('Run it:\n\n    npm run build\n')).toEqual(['    npm run build\n'])
    expect(codeParts('Then run:\ngit status\n')).toEqual(['git status\n'])
  })

  it('protects inline code and an unfinished streaming span', () => {
    expect(codeParts('Call `render()` twice.')).toEqual(['`render()`'])
    expect(protectedTextParts('Call `render(').filter((part) => part.code)).toEqual([
      { text: '`render(', start: 5, end: 13, code: true, complete: false }
    ])
  })

  it('protects URLs, paths, file names and commands', () => {
    expect(codeParts('See https://example.com/a_(b) for more.')).toEqual([
      'https://example.com/a_(b)'
    ])
    expect(codeParts('Open ./src/index.ts, then read.')).toEqual(['./src/index.ts'])
    expect(codeParts('Edit C:\\Users\\me\\file.txt please.')).toEqual(['C:\\Users\\me\\file.txt'])
    expect(codeParts('Run npm run build --watch now.')).toEqual(['npm run build --watch'])
  })

  it('leaves prose alone, including CJK slash pairs', () => {
    const cjk = '输入/输出 和/或 入力/出力 都保持散文。'
    expect(protectedTextParts(cjk)).toEqual([
      { text: cjk, start: 0, end: cjk.length, code: false, complete: true }
    ])
    expect(codeParts('This is ordinary prose about the build.')).toEqual([])
  })
})

describe('redactSecrets', () => {
  it('replaces credential-shaped text', () => {
    expect(redactSecrets('key sk-proj-abcdefghijklmnopqrstuvwxyz012345')).toBe('key [REDACTED]')
    expect(redactSecrets('Authorization: Bearer abcdefghijklmnopqrstuvwxyz')).toBe(
      'Authorization: Bearer [REDACTED]'
    )
    expect(redactSecrets('ghp_abcdefghijklmnopqrstuvwxyz0123456789')).toBe('[REDACTED]')
    expect(redactSecrets('AKIAIOSFODNN7EXAMPLE')).toBe('[REDACTED]')
    expect(redactSecrets('API_KEY=9f8e7d6c5b4a39281706f5e4d3c2b1a0')).toBe('API_KEY=[REDACTED]')
  })

  it('leaves ordinary prose and identifiers alone', () => {
    const prose = 'The build reads configuration from the environment before it compiles.'
    expect(redactSecrets(prose)).toBe(prose)
    expect(redactSecrets('MAX_RETRY_COUNT=3')).toBe('MAX_RETRY_COUNT=3')
  })
})
