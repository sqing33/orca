import { minimaxCodeSessionIdFromPath } from '../../../ai-vault/scanners/minimax-code/session-scanner-minimax-code-parser'
import { minimaxCodeSessionIndexForFile } from '../../../ai-vault/scanners/minimax-code/session-scanner-minimax-code-index'
import { decodeMinimaxCodeTranscriptLine } from '../../../minimax-code/mcode-session-transcript'
import type { JournalPayloadLimits } from '../item-lifecycle/journal-payload-bounds'
import {
  assertAdoptedSourceIdentity,
  type AdoptedTranscriptSource
} from './adopted-transcript-source'
import {
  prepareRecordIdTranscriptImport,
  type RecordIdImportResult
} from './journal-record-id-import'

/** Imports a MiniMax Code v2 `messages.jsonl` by its directory-encoded session id. */
export async function prepareMinimaxCodeImport(
  sessionId: string,
  options: { filePath?: string; source?: AdoptedTranscriptSource; signal?: AbortSignal },
  limits: JournalPayloadLimits,
  retainedBytes: number
): Promise<RecordIdImportResult> {
  const { filePath, source } = options
  if (!filePath) {
    return { ok: false, error: `No transcript found for minimax-code session ${sessionId}` }
  }
  if (minimaxCodeSessionIdFromPath(filePath) !== sessionId) {
    return {
      ok: false,
      error: 'The saved conversation does not match the requested provider identity.'
    }
  }
  return prepareRecordIdTranscriptImport({
    agent: 'minimax-code',
    sessionId,
    filePath,
    decode: (line, fallbackId) => decodeMinimaxCodeTranscriptLine(line, fallbackId),
    validate: async () => {
      if (!source) {
        return
      }
      const metadata = minimaxCodeSessionIndexForFile(filePath)?.get(sessionId)
      await assertAdoptedSourceIdentity(
        source,
        { sessionId, cwd: metadata?.workspaceDir ?? null },
        true,
        options.signal,
        'minimax-code'
      )
    },
    signal: options.signal,
    limits,
    retainedBytes
  })
}
