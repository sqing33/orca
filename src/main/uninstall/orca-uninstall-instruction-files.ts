// Uninstall step for the workspace instruction files Orca wrote its `orca:begin/end` block into:
// takes Orca's block back out so each file matches what the user wrote before Orca touched it.

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { collapseHomePath } from '../../shared/skills/bundled/bundled-skill-locations'
import type { OrcaUninstallSimpleEntry } from '../../shared/uninstall/orca-uninstall-types'
import {
  readInstructionFileLedger,
  replaceInstructionFileLedger,
  type InstructionFileEntry
} from '../agent-instructions/instruction-file-ledger'
import { removeFolderContextFile } from '../acp/launch/acp-folder-context-file'
import { translateMain } from '../i18n/main-i18n'
import type { OrcaUninstallHost } from './orca-uninstall-cleanup'

async function ledgerRoots(userDataPath: string): Promise<string[]> {
  // Each Orca profile keeps its own settings and ledger under the same data folder.
  const profiles = await readdir(join(userDataPath, 'profiles'), { withFileTypes: true }).catch(
    () => []
  )
  return [
    userDataPath,
    ...profiles
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(userDataPath, 'profiles', entry.name))
  ]
}

async function readAll(
  userDataPath: string
): Promise<{ root: string; files: InstructionFileEntry[] }[]> {
  return Promise.all(
    (await ledgerRoots(userDataPath)).map(async (root) => ({
      root,
      files: await readInstructionFileLedger(root)
    }))
  )
}

function entryKey(entry: InstructionFileEntry): string {
  return `${entry.agent}\0${join(entry.cwd, entry.path)}`
}

/** The plan's instruction-files row, or null when the profile ledgers hold none. */
export async function instructionFilesEntry(
  host: OrcaUninstallHost
): Promise<OrcaUninstallSimpleEntry | null> {
  const seen = new Set<string>()
  const files = (await readAll(host.userDataPath))
    .flatMap((group) => group.files)
    .filter((entry) => {
      const key = entryKey(entry)
      if (seen.has(key)) {
        return false
      }
      seen.add(key)
      return true
    })
  if (files.length === 0) {
    return null
  }
  const locations = new Set(
    files.map((entry) => collapseHomePath(join(entry.cwd, entry.path), host.homeDir))
  )
  const shown = [...locations].slice(0, 3).join(', ')
  return {
    location: locations.size > 3 ? `${shown} +${locations.size - 3}` : shown,
    state: 'present',
    detail: null
  }
}

/** Removes Orca's block from every remembered file; failed entries stay for a Retry. */
export async function runInstructionFiles(
  entry: OrcaUninstallSimpleEntry | null,
  host: OrcaUninstallHost
): Promise<OrcaUninstallSimpleEntry | null> {
  if (!entry || entry.state === 'removed') {
    return entry
  }
  let failed = 0
  for (const { root, files } of await readAll(host.userDataPath)) {
    const remaining: InstructionFileEntry[] = []
    for (const file of files) {
      const cleaned = await removeFolderContextFile(file.cwd, file.path, file.agent).catch(
        () => false
      )
      if (!cleaned) {
        failed += 1
        remaining.push(file)
      }
    }
    await replaceInstructionFileLedger(remaining, root).catch(() => undefined)
  }
  return failed === 0
    ? { ...entry, state: 'removed', detail: null }
    : {
        ...entry,
        state: 'error',
        detail: translateInstructionFilesLeft(failed)
      }
}

function translateInstructionFilesLeft(count: number): string {
  return translateMain(
    'settings.uninstall.detail.instructionFilesLeft',
    '{{count}} instruction file(s) could not be cleaned.',
    { count }
  )
}
