import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../../../sqlite/sync-database'
import {
  clearMinimaxCodeSessionIndexCache,
  readMinimaxCodeSessionIndex
} from './session-scanner-minimax-code-index'
import {
  minimaxCodeSessionIdFromPath,
  parseMinimaxCodeSessionFile
} from './session-scanner-minimax-code-parser'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-minimax-code-vault-'))
  tempDirs.push(dir)
  return dir
}

function sessionDirName(sessionId: string): string {
  return `03-47-34-690-session_${Buffer.from(sessionId).toString('base64url')}`
}

type RuntimeStateRow = {
  session_id: string
  workspace_dir?: string | null
  project_workspace_dir?: string | null
  title?: string | null
  created_at_ms?: number | null
  updated_at_ms?: number | null
  visibility?: string
  session_kind?: string
}

function writeRuntimeStateDb(dbPath: string, rows: readonly RuntimeStateRow[]): void {
  const db = new SyncDatabase(dbPath)
  try {
    db.exec(`
      CREATE TABLE local_runtime_sessions (
        session_id TEXT PRIMARY KEY,
        workspace_dir TEXT,
        project_workspace_dir TEXT,
        title TEXT,
        created_at_ms INTEGER,
        updated_at_ms INTEGER,
        visibility TEXT NOT NULL DEFAULT 'visible',
        session_kind TEXT NOT NULL DEFAULT 'conversation'
      )
    `)
    const insert = db.prepare(
      `INSERT INTO local_runtime_sessions
         (session_id, workspace_dir, project_workspace_dir, title, created_at_ms, updated_at_ms, visibility, session_kind)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const row of rows) {
      insert.run(
        row.session_id,
        row.workspace_dir ?? null,
        row.project_workspace_dir ?? null,
        row.title ?? null,
        row.created_at_ms ?? null,
        row.updated_at_ms ?? null,
        row.visibility ?? 'visible',
        row.session_kind ?? 'conversation'
      )
    }
  } finally {
    db.close()
  }
}

function messagesJsonl(): string {
  const lines = [
    {
      message: {
        role: 'compactionSummary',
        summary: '## Goal\n\nBuild the dungeon survivor.',
        timestamp: 1797997655000
      }
    },
    {
      message: {
        role: 'user',
        content: [{ type: 'text', text: '继续《地牢幸存者》收尾' }],
        timestamp: 1797997656000
      }
    },
    {
      message: {
        role: 'assistant',
        model: 'MiniMax-M4',
        usage: { input: 100, output: 20, totalTokens: 150 },
        content: [
          { type: 'thinking', thinking: 'plan' },
          { type: 'text', text: 'Done!' }
        ],
        timestamp: 1797997660000
      }
    },
    {
      message: {
        role: 'toolResult',
        toolName: 'run_code',
        content: [{ type: 'text', text: 'tool output' }],
        timestamp: 1797997665000
      }
    }
  ]
  return `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`
}

afterEach(async () => {
  clearMinimaxCodeSessionIndexCache()
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('MiniMax Code AI Vault session scanner', () => {
  it('parses its v2 messages.jsonl and joins cwd/title/time from runtime-state.sqlite', async () => {
    const root = await makeTempDir()
    const sessionId = 'mvs_4bcfab3eee2a44ae9f57b0b87b50f4fc'
    const dir = join(root, 'v2', 'sessions', '2026', '12', '23', sessionDirName(sessionId))
    const file = join(dir, 'messages.jsonl')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, messagesJsonl())
    const dbPath = join(root, 'v2', 'sqlite', 'runtime-state.sqlite')
    await mkdir(dirname(dbPath), { recursive: true })
    writeRuntimeStateDb(dbPath, [
      {
        session_id: sessionId,
        workspace_dir: '/Users/minimax/Codes/地牢幸存者',
        title: '地牢幸存者 Phaser 3 游戏',
        created_at_ms: 1797997654690,
        updated_at_ms: 1798008865529
      }
    ])

    expect(minimaxCodeSessionIdFromPath(file)).toBe(sessionId)
    expect(readMinimaxCodeSessionIndex(dbPath).get(sessionId)?.workspaceDir).toBe(
      '/Users/minimax/Codes/地牢幸存者'
    )

    const parsed = await parseMinimaxCodeSessionFile({
      path: file,
      mtimeMs: 1798008865529,
      modifiedAt: new Date(1798008865529).toISOString()
    })

    expect(parsed).toMatchObject({
      agent: 'minimax-code',
      sessionId,
      cwd: '/Users/minimax/Codes/地牢幸存者',
      title: '地牢幸存者 Phaser 3 游戏',
      model: 'MiniMax-M4',
      messageCount: 2,
      totalTokens: 150
    })
    expect(parsed?.resumeCommand).toContain('--session')
    expect(parsed?.resumeCommand).toContain(sessionId)
  })

  it('hides task and hidden rows the runtime state marks non-visible', async () => {
    const root = await makeTempDir()
    const sessionId = 'mvs_hidden_task_session'
    const dir = join(root, 'v2', 'sessions', '2026', '12', '23', sessionDirName(sessionId))
    const file = join(dir, 'messages.jsonl')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, messagesJsonl())
    const dbPath = join(root, 'v2', 'sqlite', 'runtime-state.sqlite')
    await mkdir(dirname(dbPath), { recursive: true })
    writeRuntimeStateDb(dbPath, [
      { session_id: sessionId, workspace_dir: '/tmp/x', title: 'task', session_kind: 'task' }
    ])

    await expect(
      parseMinimaxCodeSessionFile({
        path: file,
        mtimeMs: 1798008865529,
        modifiedAt: new Date(1798008865529).toISOString()
      })
    ).resolves.toBeNull()
  })
})
