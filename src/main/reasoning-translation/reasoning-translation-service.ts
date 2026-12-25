import {
  protectedTextParts,
  redactSecrets,
  type ProtectedTextPart
} from '../../shared/reasoning-translation/protection'
import type {
  ReasoningTranslationEngine,
  ReasoningTranslationResult,
  ReasoningTranslationSettings,
  ReasoningTranslationTargetLanguage
} from '../../shared/reasoning-translation/types'
import { translateWithGoogle } from './google-translation-client'
import { translateWithOpenAiCompatible } from './openai-compatible-translation-client'
import type { ReasoningTranslationProvider } from './reasoning-translation-provider-store'
import { readReasoningTranslationProvider } from './reasoning-translation-provider-store'
import { ReasoningTranslationError, TranslationClientError } from './reasoning-translation-prompts'

export type TranslateReasoningInput = {
  text: string
  targetLanguage: ReasoningTranslationTargetLanguage
}

export type TranslateReasoningDeps = {
  settings: Pick<
    ReasoningTranslationSettings,
    'reasoningTranslationEnabled' | 'reasoningTranslationEngine'
  >
  readProvider?: () => Promise<ReasoningTranslationProvider | null>
  signal?: AbortSignal
}

const MAX_CONCURRENT_REQUESTS = 2
let activeRequests = 0
const waiters: (() => void)[] = []

async function withTranslationSlot<T>(run: () => Promise<T>): Promise<T> {
  if (activeRequests >= MAX_CONCURRENT_REQUESTS) {
    const gate = Promise.withResolvers<void>()
    waiters.push(gate.resolve)
    await gate.promise
  }
  activeRequests++
  try {
    return await run()
  } finally {
    activeRequests--
    waiters.shift()?.()
  }
}

const splitEdges = (text: string): { leading: string; core: string; trailing: string } | null => {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)
  return match ? { leading: match[1] ?? '', core: match[2] ?? '', trailing: match[3] ?? '' } : null
}

function failureDetail(error: unknown): string {
  return error instanceof TranslationClientError || error instanceof ReasoningTranslationError
    ? error.detail
    : 'unknown error'
}

function throwIfCancelled(signal: AbortSignal | undefined, error?: unknown): void {
  if (
    signal?.aborted ||
    (error instanceof TranslationClientError && error.detail === 'Translation was cancelled.')
  ) {
    throw new ReasoningTranslationError('Translation was cancelled.')
  }
}

type LiteralTextPiece = { readonly kind: 'literal'; readonly text: string }
type ProsePiece = {
  readonly kind: 'prose'
  readonly leading: string
  readonly trailing: string
  readonly outgoing: string
}
type OutputPiece = LiteralTextPiece | ProsePiece

function collectOutputPieces(parts: readonly ProtectedTextPart[]): OutputPiece[] {
  return parts.map((part): OutputPiece => {
    if (part.code) {
      return { kind: 'literal', text: part.text }
    }
    const edges = splitEdges(part.text)
    if (!edges || !/\p{L}/u.test(edges.core)) {
      return { kind: 'literal', text: part.text }
    }
    return {
      kind: 'prose',
      leading: edges.leading,
      trailing: edges.trailing,
      outgoing: redactSecrets(edges.core)
    }
  })
}

function markedRequest(prose: readonly ProsePiece[]): { text: string; prefix: string } {
  let prefix = 'ZXQ'
  while (prose.some((piece) => piece.outgoing.includes(prefix))) {
    prefix += 'X'
  }
  if (prose.length <= 1) {
    return { text: prose[0]?.outgoing ?? '', prefix }
  }
  const parts: string[] = []
  prose.forEach((piece, index) => {
    parts.push(piece.outgoing)
    if (index < prose.length - 1) {
      parts.push(`\n${prefix}${index}QXZ\n`)
    }
  })
  return { text: parts.join(''), prefix }
}

function splitMarkedTranslation(
  translated: string,
  count: number,
  prefix: string
): string[] | null {
  if (count === 1) {
    return [translated]
  }
  const patterns = new RegExp(`${prefix}(\\d+)QXZ`, 'g')
  const segments: string[] = []
  let expected = 0
  let cursor = 0
  for (const match of translated.matchAll(patterns)) {
    if (Number(match[1]) !== expected) {
      return null
    }
    const index = match.index ?? 0
    segments.push(translated.slice(cursor, index))
    cursor = index + match[0].length
    expected++
  }
  if (expected !== count - 1) {
    return null
  }
  segments.push(translated.slice(cursor))
  return segments.length === count && segments.every((segment) => segment.trim()) ? segments : null
}

async function translatePiecesWithProvider(
  pieces: readonly OutputPiece[],
  targetLanguage: ReasoningTranslationTargetLanguage,
  selected: ReasoningTranslationProvider,
  signal: AbortSignal | undefined
): Promise<string> {
  const prose = pieces.filter((piece): piece is ProsePiece => piece.kind === 'prose')
  const request = markedRequest(prose)
  let translations: string[] | null = null
  try {
    const translated = await withTranslationSlot(() =>
      translateWithOpenAiCompatible(request.text, targetLanguage, selected, signal)
    )
    translations = splitMarkedTranslation(translated, prose.length, request.prefix)
  } catch (error) {
    throwIfCancelled(signal, error)
    throw new ReasoningTranslationError(
      `The translation provider couldn't answer: ${failureDetail(error)}`
    )
  }
  if (translations === null) {
    translations = []
    for (const piece of prose) {
      try {
        const translated = await withTranslationSlot(() =>
          translateWithOpenAiCompatible(piece.outgoing, targetLanguage, selected, signal)
        )
        translations.push(translated)
      } catch (error) {
        throwIfCancelled(signal, error)
        throw new ReasoningTranslationError(
          `The translation provider couldn't answer: ${failureDetail(error)}`
        )
      }
    }
  }
  let proseIndex = 0
  return pieces
    .map((piece) => {
      if (piece.kind === 'literal') {
        return piece.text
      }
      const translated = translations?.[proseIndex++]?.trim() ?? ''
      return piece.leading + translated + piece.trailing
    })
    .join('')
}

/**
 * Translates only prose parts for display; code spans and technical tokens stay byte-for-byte.
 * The host's enabled flag and chosen engine are authoritative.
 */
export async function translateReasoning(
  input: TranslateReasoningInput,
  deps: TranslateReasoningDeps
): Promise<ReasoningTranslationResult> {
  if (!deps.settings.reasoningTranslationEnabled) {
    throw new ReasoningTranslationError('Reasoning translation is off. Turn it on in Settings.')
  }
  if (deps.signal?.aborted) {
    throw new ReasoningTranslationError('Translation was cancelled.')
  }
  const readProvider = deps.readProvider ?? readReasoningTranslationProvider
  const preferred = deps.settings.reasoningTranslationEngine
  const parts = protectedTextParts(input.text)
  const pieces: string[] = []
  let engine: ReasoningTranslationEngine | undefined
  let attempted = false
  let provider: ReasoningTranslationProvider | null | undefined

  const getProvider = async (): Promise<ReasoningTranslationProvider | null> => {
    if (provider === undefined) {
      provider = await readProvider().catch(() => null)
    }
    return provider
  }

  if (preferred === 'openaiCompatible') {
    const outputPieces = collectOutputPieces(parts)
    if (!outputPieces.some((piece) => piece.kind === 'prose')) {
      return { text: input.text, engine: preferred }
    }
    const selected = await getProvider()
    if (selected === null || !selected.baseUrl.trim() || !selected.model.trim()) {
      throw new ReasoningTranslationError(
        'The OpenAI-compatible translation provider is not configured.'
      )
    }
    const text = await translatePiecesWithProvider(
      outputPieces,
      input.targetLanguage,
      selected,
      deps.signal
    )
    return { text, engine: 'openaiCompatible' }
  }

  for (const part of parts) {
    if (part.code) {
      pieces.push(part.text)
      continue
    }
    const edges = splitEdges(part.text)
    if (!edges || !/\p{L}/u.test(edges.core)) {
      pieces.push(part.text)
      continue
    }
    const outgoing = redactSecrets(edges.core)
    attempted = true

    let googleDetail: string | undefined
    if (preferred === 'google') {
      try {
        const translated = await withTranslationSlot(() =>
          translateWithGoogle(outgoing, input.targetLanguage, deps.signal)
        )
        engine ??= 'google'
        pieces.push(edges.leading + translated.trim() + edges.trailing)
        continue
      } catch (error) {
        throwIfCancelled(deps.signal, error)
        googleDetail = failureDetail(error)
      }
    }

    const selected = await getProvider()
    if (selected === null || !selected.baseUrl.trim() || !selected.model.trim()) {
      throw new ReasoningTranslationError(
        googleDetail === undefined
          ? 'The OpenAI-compatible translation provider is not configured.'
          : `Google translation failed (${googleDetail}) and no OpenAI-compatible translation provider is configured.`
      )
    }
    try {
      const translated = await withTranslationSlot(() =>
        translateWithOpenAiCompatible(outgoing, input.targetLanguage, selected, deps.signal)
      )
      engine ??= 'openaiCompatible'
      pieces.push(edges.leading + translated + edges.trailing)
    } catch (error) {
      throwIfCancelled(deps.signal, error)
      const modelDetail = failureDetail(error)
      throw new ReasoningTranslationError(
        googleDetail === undefined
          ? `The translation provider couldn't answer: ${modelDetail}`
          : `Google translation failed (${googleDetail}) and the translation provider couldn't answer: ${modelDetail}`
      )
    }
  }

  if (!attempted || engine === undefined) {
    return { text: input.text, engine: preferred }
  }
  return { text: pieces.join(''), engine }
}

export { ReasoningTranslationError }
