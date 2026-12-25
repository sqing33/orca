import { describe, expect, it } from 'vitest'
import {
  BATCH_CHARS,
  MIN_BATCH_CHARS,
  STREAM_MARGIN,
  batchIsTooSmallForStreaming,
  nextBatch,
  planReasoningBatch,
  splitSentences
} from './segments'

describe('splitSentences', () => {
  it('splits on terminators and keeps the trailing fragment incomplete', () => {
    const segments = splitSentences('第一句。第二句！尾巴')
    expect(segments.map((segment) => segment.text)).toEqual(['第一句。', '第二句！', '尾巴'])
    expect(segments.map((segment) => segment.complete)).toEqual([true, true, false])
    expect(segments.map((segment) => [segment.start, segment.end])).toEqual([
      [0, 4],
      [4, 8],
      [8, 10]
    ])
  })

  it('treats a newline as a boundary', () => {
    const segments = splitSentences('a\nb')
    expect(segments.map((segment) => segment.text)).toEqual(['a\n', 'b'])
    expect(segments.map((segment) => segment.complete)).toEqual([true, false])
  })

  it('returns nothing for empty text', () => {
    expect(splitSentences('')).toEqual([])
  })
})

describe('nextBatch', () => {
  const text = '一二三四五。六七八九十。甲乙丙丁戊。己庚辛壬癸。'
  const segments = splitSentences(text)

  it('holds back the tail margin and incomplete sentences while streaming', () => {
    const result = nextBatch(segments, 0, text.length, true)
    expect(result.count).toBe(0)
    expect(result.nextIndex).toBe(0)
  })

  it('translates everything once settled', () => {
    const result = nextBatch(segments, 0, text.length, false)
    expect(result.count).toBe(segments.length)
    expect(result.nextIndex).toBe(segments.length)
    expect(result.batch).toBe(text)
  })

  it('stops at the batch size', () => {
    const long = '句。'.repeat(BATCH_CHARS)
    const result = nextBatch(splitSentences(long), 0, long.length, false)
    expect(result.count).toBeGreaterThan(0)
    expect(result.count).toBeLessThan(splitSentences(long).length)
    expect(result.batch.length).toBeGreaterThanOrEqual(BATCH_CHARS)
  })

  it('sends a finished block in one request when the cap is raised', () => {
    const text = '这一句到这里结束。'.repeat(120)
    const segments = splitSentences(text)
    expect(text.length).toBeGreaterThan(BATCH_CHARS)
    const result = nextBatch(segments, 0, text.length, false, 4_000)
    expect(result.batch).toBe(text)
    expect(result.nextIndex).toBe(segments.length)
  })

  it('stops before a sentence that reaches into the stream margin', () => {
    const padded = `${'字'.repeat(STREAM_MARGIN)}。收尾。`
    const result = nextBatch(splitSentences(padded), 0, padded.length, true)
    expect(result.count).toBe(0)
  })
})

describe('batchIsTooSmallForStreaming', () => {
  it('holds back a batch under the minimum', () => {
    expect(batchIsTooSmallForStreaming('短')).toBe(true)
    expect(batchIsTooSmallForStreaming('字'.repeat(MIN_BATCH_CHARS))).toBe(false)
  })
})

describe('planReasoningBatch', () => {
  it('never cuts a code span and advances through the whole fence', () => {
    const text = 'Before prose.\n\n```ts\nconst a = 1\n```\n\nAfter prose.'
    const first = planReasoningBatch(text, 0, false, 4_000)
    expect(first).not.toBeNull()
    expect(first?.text).toBe(text)
    expect(first?.skipTranslation).toBe(false)
    expect(planReasoningBatch(text, first!.end, false, 4_000)).toBeNull()
  })

  it('holds back an unclosed streaming code span', () => {
    const text = 'Before `render('
    expect(planReasoningBatch(text, 0, true, 900)).toBeNull()
  })

  it('does not split a large code block across 4000-character requests', () => {
    const code = `\`\`\`ts\n${'const x = 1\n'.repeat(800)}\`\`\`\n`
    const text = `Intro.\n\n${code}After.`
    const first = planReasoningBatch(text, 0, false, 4_000)
    expect(first).not.toBeNull()
    expect(first!.text).toContain('Intro.')
    expect(first!.end).toBeGreaterThan(7)
    // The next slice is the whole fence, never a continuation of its code body.
    const next = planReasoningBatch(text, first!.end, false, 4_000)
    if (first!.end < text.length) {
      expect(next).not.toBeNull()
      expect(next!.skipTranslation).toBe(true)
      expect(next!.text).toBe(code)
    }
  })

  it('skips code-only huge slices without requiring translation', () => {
    const code = `\`\`\`ts\n${'const x = 1\n'.repeat(500)}\`\`\`\n`
    const plan = planReasoningBatch(code, 0, false, 4_000)
    expect(plan).toEqual({ text: code, end: code.length, skipTranslation: true })
  })

  it('holds back a streaming tail and returns complete sentences only', () => {
    const text = `第一句。第二句。${'尾'.repeat(STREAM_MARGIN)}`
    const plan = planReasoningBatch(text, 0, true, 900)
    expect(plan).not.toBeNull()
    expect(plan!.text).toBe('第一句。第二句。')
    expect(plan!.end).toBe(8)
  })
})
