import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectScriptCandidate } from '../../../../../shared/terminal/quick-commands/project-script-candidates'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import type { HostedTerminalQuickCommand } from './use-terminal-quick-command-hosts'

function defaultState(worktreeId: string): {
  worktreeId: string
  candidates: readonly ProjectScriptCandidate[]
} {
  return { worktreeId, candidates: [] }
}

/** Reads `<worktree>/scripts` from the worktree's runtime host; candidates are not saved settings. */
export function useProjectScriptCandidates(
  worktreeId: string,
  runtimeEnvironmentId: string | null,
  enabled = true
): {
  candidates: readonly ProjectScriptCandidate[]
  refresh: () => void
} {
  const [state, setState] = useState(() => defaultState(worktreeId))
  const requestId = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    if (!enabled || !worktreeId) {
      return
    }
    const current = ++requestId.current
    try {
      const reply = await callRuntimeRpc<RpcResultByMethod['terminal.listProjectScripts']>(
        runtimeEnvironmentId
          ? { kind: 'environment', environmentId: runtimeEnvironmentId }
          : { kind: 'local' },
        'terminal.listProjectScripts',
        { worktree: toRuntimeWorktreeSelector(worktreeId) },
        { timeoutMs: 5_000 }
      )
      if (current === requestId.current) {
        setState({ worktreeId, candidates: Array.isArray(reply?.scripts) ? reply.scripts : [] })
      }
    } catch {
      if (current === requestId.current) {
        setState(defaultState(worktreeId))
      }
    }
  }, [enabled, runtimeEnvironmentId, worktreeId])

  useEffect(() => {
    void load()
  }, [load])

  const candidates = state.worktreeId === worktreeId ? state.candidates : []
  return { candidates, refresh: () => void load() }
}

/** Combines the candidate fetch with the hosted quick-command entries the tab-bar menu renders. */
export function useProjectScriptQuickCommands(
  worktreeId: string,
  runtimeEnvironmentId: string | null,
  enabled: boolean,
  hostId: ExecutionHostId,
  hostLabel: string,
  repoId: string | null
): { commands: HostedTerminalQuickCommand[]; refresh: () => void } {
  const { candidates, refresh } = useProjectScriptCandidates(
    worktreeId,
    runtimeEnvironmentId,
    enabled
  )
  const commands = useMemo(
    () => (repoId ? hostedProjectScriptCommands(candidates, hostId, hostLabel, repoId) : []),
    [candidates, hostId, hostLabel, repoId]
  )
  return { commands, refresh }
}

/** Wraps a discovered candidate in the HostedTerminalQuickCommand shape the quick-command menu renders. */
export function hostedProjectScriptCommands(
  candidates: readonly ProjectScriptCandidate[],
  hostId: ExecutionHostId,
  hostLabel: string,
  repoId: string
): HostedTerminalQuickCommand[] {
  return candidates.map((candidate) => ({
    command: {
      id: candidate.id,
      label: candidate.label,
      action: 'terminal-command',
      command: candidate.command,
      appendEnter: true,
      scope: { type: 'repo', repoId }
    },
    hostId,
    hostLabel,
    key: `project-script:${hostId}:${candidate.relativePath}`,
    entryKind: 'project-script' as const
  }))
}
