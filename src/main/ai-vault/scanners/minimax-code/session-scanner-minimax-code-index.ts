import { statSync } from 'node:fs'
import { columnExists, tableExists } from '../../../opencode-usage/schema-helpers'
import { asRecord } from '../../parsing/session-record-fields'
import { readOpenCodeDatabase } from '../opencode/sqlite/session-scanner-opencode-sqlite-open'
import { extractString } from '../../../../shared/text/trimmed-string'
import { minimaxCodeRuntimeStatePathForSessionFile } from './session-scanner-minimax-code-source'

export type MinimaxCodeSessionMetadata = {
  workspaceDir: string | null
  title: string | null
  createdAtMs: number | null
  updatedAtMs: number | null
  visible: boolean
}

export type MinimaxCodeSessionIndex = Map<string, MinimaxCodeSessionMetadata>

const SESSION_TABLE = 'local_runtime_sessions'
const OPTIONAL_COLUMNS = [
  'workspace_dir',
  'project_workspace_dir',
  'title',
  'created_at_ms',
  'updated_at_ms',
  'visibility',
  'session_kind'
] as const

type CachedIndex = { dbPath: string; stamp: string; index: MinimaxCodeSessionIndex }
let cachedIndex: CachedIndex | null = null

function dbStamp(dbPath: string): string | null {
  try {
    const db = statSync(dbPath)
    let stamp = `${db.mtimeMs}:${db.size}`
    try {
      const wal = statSync(`${dbPath}-wal`)
      stamp += `|${wal.mtimeMs}:${wal.size}`
    } catch {
      // No WAL is fine: the main file alone carries the change.
    }
    return stamp
  } catch {
    return null
  }
}

export function readMinimaxCodeSessionIndex(dbPath: string): MinimaxCodeSessionIndex {
  const index: MinimaxCodeSessionIndex = new Map()
  return readOpenCodeDatabase({
    dbPath,
    read: (db) => {
      if (!tableExists(db, SESSION_TABLE) || !columnExists(db, SESSION_TABLE, 'session_id')) {
        return index
      }
      const columns = OPTIONAL_COLUMNS.filter((column) => columnExists(db, SESSION_TABLE, column))
      const statement = db.prepare(
        `SELECT session_id${columns.map((column) => `, ${column}`).join('')} FROM ${SESSION_TABLE}`
      )
      for (const raw of statement.all()) {
        const record = asRecord(raw)
        const sessionId = record ? extractString(record.session_id) : null
        if (!record || !sessionId) {
          continue
        }
        index.set(sessionId, {
          workspaceDir:
            extractString(record.workspace_dir) ?? extractString(record.project_workspace_dir),
          title: extractString(record.title),
          createdAtMs: numericValue(record.created_at_ms),
          updatedAtMs: numericValue(record.updated_at_ms),
          visible: record.visibility !== 'hidden' && record.session_kind !== 'task'
        })
      }
      return index
    }
  })
}

function numericValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** A missing/unreadable state database leaves metadata unknown; the transcript still parses. */
export function minimaxCodeSessionIndexForFile(filePath: string): MinimaxCodeSessionIndex | null {
  const dbPath = minimaxCodeRuntimeStatePathForSessionFile(filePath)
  if (!dbPath) {
    return null
  }
  const stamp = dbStamp(dbPath)
  if (stamp === null) {
    return null
  }
  if (cachedIndex?.dbPath === dbPath && cachedIndex.stamp === stamp) {
    return cachedIndex.index
  }
  try {
    const index = readMinimaxCodeSessionIndex(dbPath)
    cachedIndex = { dbPath, stamp, index }
    return index
  } catch {
    return null
  }
}

export function clearMinimaxCodeSessionIndexCache(): void {
  cachedIndex = null
}
