// Remembers which workspace/global files Orca added its `orca:begin/end` block to, so uninstall can
// take the block back out and leave each file as the user wrote it.

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'

export const INSTRUCTION_FILE_LEDGER = 'agent-instruction-files.json'

export type InstructionFileEntry = {
  /** The folder the agent runs in (real path); `path` is relative to it. */
  cwd: string
  path: string
  /** The agent name Orca wrote into the file header, needed to remove its own file whole. */
  agent: string
}

export function instructionFileLedgerPath(dataDirectory: string): string {
  return join(dataDirectory, INSTRUCTION_FILE_LEDGER)
}

function defaultDataDirectory(): string | null {
  try {
    return hasAppEnvironment() ? getProfileUserDataPath() : null
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isEntry(value: unknown): value is InstructionFileEntry {
  if (!isRecord(value)) {
    return false
  }
  return (
    typeof value.cwd === 'string' &&
    value.cwd.length > 0 &&
    typeof value.path === 'string' &&
    value.path.length > 0 &&
    typeof value.agent === 'string' &&
    value.agent.length > 0
  )
}

function entryKey(entry: InstructionFileEntry): string {
  const target = join(entry.cwd, entry.path)
  return process.platform === 'win32'
    ? `${entry.agent}\0${target.toLowerCase()}`
    : `${entry.agent}\0${target}`
}

/** Entries the ledger holds for `dataDirectory`; unreadable or malformed ledgers read as empty. */
export async function readInstructionFileLedger(
  dataDirectory: string | null = defaultDataDirectory()
): Promise<InstructionFileEntry[]> {
  if (!dataDirectory) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(
      await readFile(instructionFileLedgerPath(dataDirectory), 'utf8')
    )
    const entries = isRecord(parsed) && Array.isArray(parsed.entries) ? parsed.entries : []
    const seen = new Set<string>()
    const unique: InstructionFileEntry[] = []
    for (const entry of entries) {
      if (!isEntry(entry) || seen.has(entryKey(entry))) {
        continue
      }
      seen.add(entryKey(entry))
      unique.push({ cwd: entry.cwd, path: entry.path, agent: entry.agent })
    }
    return unique
  } catch {
    return []
  }
}

let queue: Promise<unknown> = Promise.resolve()

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const next = queue.then(operation, operation)
  queue = next.catch(() => undefined)
  return next
}

async function writeLedger(
  dataDirectory: string,
  entries: readonly InstructionFileEntry[]
): Promise<void> {
  const path = instructionFileLedgerPath(dataDirectory)
  if (entries.length === 0) {
    await rm(path, { force: true })
    return
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const staged = `${path}.${randomUUID()}`
  try {
    await writeFile(staged, `${JSON.stringify({ version: 1, entries }, null, 2)}\n`, {
      mode: 0o600
    })
    await rename(staged, path)
  } finally {
    await rm(staged, { force: true }).catch(() => undefined)
  }
}

/** Records a file Orca wrote its block into; best-effort, never fails the launch. */
export async function registerInstructionFile(
  entry: InstructionFileEntry,
  dataDirectory: string | null = defaultDataDirectory()
): Promise<void> {
  if (!dataDirectory) {
    return
  }
  try {
    await enqueue(async () => {
      const entries = await readInstructionFileLedger(dataDirectory)
      const key = entryKey(entry)
      const next = [...entries.filter((current) => entryKey(current) !== key), entry]
      await writeLedger(dataDirectory, next)
    })
  } catch (error) {
    console.warn('[instructions] could not record an instruction file for uninstall', error)
  }
}

/** Drops a file the ledger remembered once Orca's block is gone from it; best-effort. */
export async function unregisterInstructionFile(
  entry: InstructionFileEntry,
  dataDirectory: string | null = defaultDataDirectory()
): Promise<void> {
  if (!dataDirectory) {
    return
  }
  try {
    await enqueue(async () => {
      const entries = await readInstructionFileLedger(dataDirectory)
      const key = entryKey(entry)
      const next = entries.filter((current) => entryKey(current) !== key)
      if (next.length !== entries.length) {
        await writeLedger(dataDirectory, next)
      }
    })
  } catch (error) {
    console.warn('[instructions] could not update the instruction file ledger', error)
  }
}

/** Replaces the ledger with the entries still waiting for cleanup (uninstall). */
export async function replaceInstructionFileLedger(
  entries: readonly InstructionFileEntry[],
  dataDirectory: string
): Promise<void> {
  await enqueue(() => writeLedger(dataDirectory, entries))
}
