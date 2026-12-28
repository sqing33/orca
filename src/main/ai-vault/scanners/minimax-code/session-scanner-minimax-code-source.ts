import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { resolveAbsoluteDirOverride } from '../../../../shared/file-access/absolute-dir-override'
import type { AiVaultAgentSource } from '../../discovery/session-scanner-agent-sources'

export function minimaxCodeDataDir(): string {
  return resolveAbsoluteDirOverride(process.env.MINIMAX_DATA_DIR, join(homedir(), '.minimax'))
}

export function minimaxCodeSessionsDir(): string {
  return join(minimaxCodeDataDir(), 'v2', 'sessions')
}

/** `<data>/v2/sessions/<YYYY>/<MM>/<DD>/<time>-session_<id>/messages.jsonl` -> `<data>/v2/sqlite/runtime-state.sqlite`. */
export function minimaxCodeRuntimeStatePathForSessionFile(filePath: string): string | null {
  let sessionsDir = dirname(filePath)
  for (let index = 0; index < 4; index += 1) {
    sessionsDir = dirname(sessionsDir)
  }
  if (basename(sessionsDir) !== 'sessions') {
    return null
  }
  return join(dirname(sessionsDir), 'sqlite', 'runtime-state.sqlite')
}

/** MiniMax Code stores each session as `<data>/v2/sessions/<date>/<time>-session_<id>/messages.jsonl`. */
export const MINIMAX_CODE_AGENT_SOURCE: AiVaultAgentSource = {
  rootDirs: (options, wslHomeDirs) => [
    options.minimaxCodeSessionsDir ?? minimaxCodeSessionsDir(),
    ...wslHomeDirs.map((home) => join(home, '.minimax', 'v2', 'sessions'))
  ],
  extensions: ['.jsonl'],
  filePredicate: (filePath) => basename(filePath) === 'messages.jsonl',
  directoryPredicate: (_name, depth) => depth <= 3,
  contentDependencyPath: (filePath) =>
    minimaxCodeRuntimeStatePathForSessionFile(filePath) ?? undefined
}
