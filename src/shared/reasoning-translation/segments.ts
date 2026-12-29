import { protectedTextParts } from './protection'

/** Tail left untranslated while a block streams, so a half-written sentence is never sent. */
export const STREAM_MARGIN = 120
/** A streaming batch below this is not worth a request. */
export const MIN_BATCH_CHARS = 24
/** A streaming batch stops here so translation keeps pace with the text as it arrives. */
export const BATCH_CHARS = 900

export type ReasoningSegment = {
  readonly text: string
  readonly start: number
  readonly end: number
  /** Ends on a terminator; the trailing fragment of a streaming block does not. */
  readonly complete: boolean
}

const SENTENCE_BOUNDARY =
  /[^\u3002\uff01\uff1f!?;\n]*[\u3002\uff01\uff1f!?;\n]+|[^\u3002\uff01\uff1f!?;\n]+/g

export function splitSentences(text: string): readonly ReasoningSegment[] {
  const segments: ReasoningSegment[] = []
  SENTENCE_BOUNDARY.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = SENTENCE_BOUNDARY.exec(text)) !== null) {
    if (match[0].length === 0) {
      SENTENCE_BOUNDARY.lastIndex++
      continue
    }
    const start = match.index
    const end = start + match[0].length
    segments.push({
      text: match[0],
      start,
      end,
      complete: /[\u3002\uff01\uff1f!?;\n]$/.test(match[0])
    })
  }
  return segments
}

export type ReasoningBatch = {
  readonly batch: string
  readonly nextIndex: number
  readonly count: number
}

/**
 * Collects the next run of whole sentences. `maxChars` bounds one request: a streaming block keeps
 * it at `BATCH_CHARS` so translation keeps pace, while a settled one passes the request limit so the
 * whole block costs one request instead of many.
 */
export function nextBatch(
  segments: readonly ReasoningSegment[],
  fromIndex: number,
  textLength: number,
  streaming: boolean,
  maxChars: number = BATCH_CHARS
): ReasoningBatch {
  let batch = ''
  let nextIndex = fromIndex
  let count = 0
  for (let index = fromIndex; index < segments.length; index++) {
    const segment = segments[index]
    if (segment === undefined) {
      break
    }
    if (streaming && (!segment.complete || segment.end > textLength - STREAM_MARGIN)) {
      break
    }
    batch += segment.text
    nextIndex = index + 1
    count++
    if (batch.length >= maxChars) {
      break
    }
  }
  return { batch, nextIndex, count }
}

/** A streaming batch this short is held back until more text arrives. */
export function batchIsTooSmallForStreaming(batch: string): boolean {
  return batch.trim().length < MIN_BATCH_CHARS
}

export type ReasoningBatchPlan = {
  readonly text: string
  readonly end: number
  /** True when the slice contains only code/prose without letters, so no RPC is needed. */
  readonly skipTranslation: boolean
}

/**
 * Plans the next translation slice without cutting a code span. A streaming block holds back
 * incomplete code spans and the trailing margin; code-only slices advance locally.
 */
export function planReasoningBatch(
  text: string,
  from: number,
  streaming: boolean,
  maxChars: number = BATCH_CHARS
): ReasoningBatchPlan | null {
  if (from >= text.length) {
    return null
  }
  const parts = protectedTextParts(text)
  let batch = ''
  let end = from
  let hasProse = false

  outer: for (const part of parts) {
    if (part.end <= from) {
      continue
    }
    if (part.code) {
      if (streaming && !part.complete) {
        break
      }
      const start = Math.max(from, part.start)
      const code = text.slice(start, part.end)
      if (batch.length > 0 && batch.length + code.length > maxChars) {
        break
      }
      if (batch.length === 0 && code.length > maxChars) {
        return { text: code, end: part.end, skipTranslation: true }
      }
      batch += code
      end = part.end
      continue
    }

    const start = Math.max(from, part.start)
    const prose = text.slice(start, part.end)
    const segments = splitSentences(prose)
    for (const segment of segments) {
      const absoluteStart = start + segment.start
      const absoluteEnd = start + segment.end
      if (streaming && (!segment.complete || absoluteEnd > text.length - STREAM_MARGIN)) {
        break outer
      }
      const hasLetter = /\p{L}/u.test(segment.text)
      if (hasLetter) {
        hasProse = true
      }
      if (batch.length > 0 && batch.length + segment.text.length > maxChars) {
        break outer
      }
      if (batch.length === 0 && segment.text.length > maxChars) {
        const cutEnd = absoluteStart + maxChars
        return {
          text: text.slice(absoluteStart, cutEnd),
          end: cutEnd,
          skipTranslation: !hasLetter
        }
      }
      batch += segment.text
      end = absoluteEnd
      if (batch.length >= maxChars) {
        break outer
      }
    }
    // A streaming prose tail may be incomplete; later parts must wait behind it.
    if (streaming && end < part.end) {
      break
    }
  }

  if (!batch) {
    return null
  }
  return { text: batch, end, skipTranslation: !hasProse }
}
