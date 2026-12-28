import { basename, dirname } from 'node:path'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { extractString } from '../../../../shared/text/trimmed-string'
import { WslTranscriptFsError } from '../../../native-chat/transcript-filesystem/wsl-transcript-fs-error'
import {
  accumulatorFoldResumeState,
  createAccumulator,
  sessionIdFromFileName,
  updateTimeline
} from '../../parsing/session-scanner-accumulator'
import { consumeCompleteJsonlLines } from '../../parsing/session-scanner-jsonl-reader'
import { addSessionContent } from '../../parsing/session-scanner-messages'
import { asRecord } from '../../parsing/session-record-fields'
import { parseJsonObject } from '../../parsing/session-json-object'
import { normalizeTitleText } from '../../parsing/session-scanner-text-normalization'
import { tokenTotal } from '../../parsing/session-scanner-token-values'
import { throwIfAiVaultScanCancelled } from '../../scan-lifecycle/ai-vault-scan-cancellation'
import type {
  FileWithMtime,
  ResumableSessionParseState,
  SessionAccumulator
} from '../../session-scanner-types'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'
import type { SkippedTranscriptRecord } from '../../transcripts/session-transcript-record-budget'
import { minimaxCodeSessionIndexForFile } from './session-scanner-minimax-code-index'

/** Directory names are `<time>-session_<base64url session id>`; the manifest repeats the same id. */
export function minimaxCodeSessionIdFromPath(filePath: string): string | null {
  const name = basename(dirname(filePath))
  const marker = '-session_'
  const at = name.indexOf(marker)
  if (at === -1) {
    return null
  }
  try {
    const decoded = Buffer.from(name.slice(at + marker.length), 'base64url').toString('utf8')
    return decoded.length > 0 ? decoded : null
  } catch {
    return null
  }
}

function textFromContent(content: unknown): string {
  if (typeof content === 'string') {
    return content
  }
  if (!Array.isArray(content)) {
    return ''
  }
  const texts: string[] = []
  for (const item of content) {
    const record = asRecord(item)
    if (record?.type === 'text' && typeof record.text === 'string' && record.text) {
      texts.push(record.text)
    }
  }
  return texts.join('\n')
}

function consumeMinimaxCodeRecordLine(accumulator: SessionAccumulator, line: string): void {
  const record = parseJsonObject(line)
  const message = record ? asRecord(record.message) : null
  if (!message) {
    return
  }
  const role = extractString(message.role)
  updateTimeline(accumulator, message.timestamp)

  if (role === 'compactionSummary') {
    if (!accumulator.fallbackTitle) {
      accumulator.fallbackTitle = normalizeTitleText(extractString(message.summary) ?? '')
    }
    return
  }
  if (role !== 'user' && role !== 'assistant') {
    return
  }
  accumulator.messageCount++
  if (role === 'assistant') {
    const model = extractString(message.model)
    if (model) {
      accumulator.model = model
    }
    accumulator.totalTokens += tokenTotal(message.usage)
  } else if (!accumulator.fallbackTitle) {
    accumulator.fallbackTitle = normalizeTitleText(textFromContent(message.content))
  }
  addSessionContent(accumulator, role, message.content, message.timestamp)
}

export function createMinimaxCodeSessionResumeState(
  file: FileWithMtime,
  messages?: TranscriptMessageSink
): ResumableSessionParseState {
  const sessionId = minimaxCodeSessionIdFromPath(file.path) ?? sessionIdFromFileName(file.path)
  const accumulator = createAccumulator({ agent: 'minimax-code', file, sessionId, messages })
  const metadata = minimaxCodeSessionIndexForFile(file.path)?.get(sessionId)
  if (metadata) {
    accumulator.cwd = metadata.workspaceDir ?? accumulator.cwd
    accumulator.title = metadata.title ?? accumulator.title
    if (metadata.createdAtMs !== null) {
      updateTimeline(accumulator, metadata.createdAtMs)
    }
    if (metadata.updatedAtMs !== null) {
      updateTimeline(accumulator, metadata.updatedAtMs)
    }
  }
  const state = accumulatorFoldResumeState(accumulator, consumeMinimaxCodeRecordLine)
  if (metadata?.visible === false) {
    return { ...state, finalize: () => null }
  }
  return state
}

/** Parses MiniMax Code's own v2 `messages.jsonl` (with cwd/title from its runtime-state.sqlite). */
export async function parseMinimaxCodeSessionFile(
  file: FileWithMtime,
  platform: NodeJS.Platform = process.platform,
  messages?: TranscriptMessageSink,
  signal?: AbortSignal,
  onSkippedRecords?: (records: SkippedTranscriptRecord[]) => void
): Promise<AiVaultSession | null> {
  const state = createMinimaxCodeSessionResumeState(file, messages)
  try {
    const read = await consumeCompleteJsonlLines({
      path: file.path,
      start: 0,
      onLine: (line) => state.consumeLine(line),
      signal
    })
    if (read.skippedRecords.length > 0) {
      onSkippedRecords?.(read.skippedRecords)
    }
    if (read.trailingPartialLine) {
      state.consumeLine(read.trailingPartialLine)
    }
  } catch (error) {
    throwIfAiVaultScanCancelled(signal)
    if (
      error instanceof WslTranscriptFsError ||
      (error instanceof Error && error.name === 'AbortError')
    ) {
      throw error
    }
    // Keep the lines already read; a torn tail cannot make a valid transcript disappear.
  }
  return state.finalize(platform)
}
