import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { directoryTranscriptImport } from '../native-chat/conversation-adoption/structured-agent-cli-conversations'
import { minimaxCodeSessionIdFromPath } from '../ai-vault/scanners/minimax-code/session-scanner-minimax-code-parser'
import { minimaxCodeDataDir } from '../ai-vault/scanners/minimax-code/session-scanner-minimax-code-source'

async function findMinimaxCodeSessionFile(
  dir: string,
  sessionId: string,
  depth: number
): Promise<string | null> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue
    }
    const path = join(dir, entry.name)
    if (entry.name.includes('-session_')) {
      const file = join(path, 'messages.jsonl')
      if (minimaxCodeSessionIdFromPath(file) === sessionId) {
        const fileStat = await stat(file).catch(() => null)
        if (fileStat?.isFile()) {
          return file
        }
      }
    } else if (depth > 0) {
      const hit = await findMinimaxCodeSessionFile(path, sessionId, depth - 1)
      if (hit) {
        return hit
      }
    }
  }
  return null
}

/** MiniMax Code stores transcripts as `<data>/v2/sessions/<YYYY>/<MM>/<DD>/<time>-session_<base64url>/messages.jsonl`. */
export const MCODE_TRANSCRIPT_IMPORT = directoryTranscriptImport({
  conversationStore: ({ accountHomePath }) => join(accountHomePath, 'v2', 'sessions'),
  accountHomeCandidates: ({ selectedAccountHomePath }) => [
    ...new Set([selectedAccountHomePath, minimaxCodeDataDir()])
  ],
  findTranscript: async ({ providerSessionId, store }) =>
    findMinimaxCodeSessionFile(store, providerSessionId, 3)
})
