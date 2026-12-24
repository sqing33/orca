// MiniMax Code app-server takes no system-prompt flags or session `_meta`; it rebuilds its prompt
// from the folder's CLAUDE.md (else AGENTS.md) on every turn. Orca writes its text into that file
// with its own removable `orca:begin/end` block, leaving the user's text in place.

import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFolderContextFile } from '../../acp/launch/acp-folder-context-file'

const AGENT_NAME = 'MiniMax Code'

async function hasTextClaudeMd(cwd: string): Promise<boolean> {
  try {
    return (
      (await readFile(join(await realpath(cwd).catch(() => cwd), 'CLAUDE.md'), 'utf8')).trim()
        .length > 0
    )
  } catch {
    return false
  }
}

/** The file MiniMax reads for this folder: CLAUDE.md when it has text, otherwise AGENTS.md. */
export async function mcodeInstructionsFile(cwd: string): Promise<'CLAUDE.md' | 'AGENTS.md'> {
  return (await hasTextClaudeMd(cwd)) ? 'CLAUDE.md' : 'AGENTS.md'
}

/** Writes Orca's standing text where MiniMax will read it; a linked or non-UTF-8 file is left alone. */
export async function deliverMcodeInstructions(cwd: string, text: string): Promise<void> {
  const file = await mcodeInstructionsFile(cwd)
  await writeFolderContextFile(cwd, file, AGENT_NAME, text)
}
