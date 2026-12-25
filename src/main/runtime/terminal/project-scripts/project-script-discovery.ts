import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  PROJECT_SCRIPTS_DIRECTORY,
  PROJECT_SCRIPT_FILE_HEADER_MAX_BYTES,
  collectProjectScriptCandidates,
  projectScriptKindForFileName,
  type ProjectScriptCandidate,
  type ProjectScriptFileEntry
} from '../../../../shared/terminal/quick-commands/project-script-candidates'

async function readFileHeader(filePath: string): Promise<string | undefined> {
  let handle
  try {
    handle = await open(filePath, 'r')
    const buffer = Buffer.alloc(PROJECT_SCRIPT_FILE_HEADER_MAX_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return buffer.subarray(0, bytesRead).toString('utf8')
  } catch {
    return undefined
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

/** Lists top-level script files under `<worktreePath>/scripts`, sorted and capped by the shared collector. */
export async function listProjectScriptCandidates(
  worktreePath: string
): Promise<ProjectScriptCandidate[]> {
  const directory = join(worktreePath, PROJECT_SCRIPTS_DIRECTORY)
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    return []
  }
  const files: ProjectScriptFileEntry[] = []
  for (const entry of entries) {
    if (
      !entry.isFile() ||
      entry.name.startsWith('.') ||
      !projectScriptKindForFileName(entry.name)
    ) {
      continue
    }
    files.push({ fileName: entry.name, header: await readFileHeader(join(directory, entry.name)) })
  }
  return collectProjectScriptCandidates(files, process.platform)
}
