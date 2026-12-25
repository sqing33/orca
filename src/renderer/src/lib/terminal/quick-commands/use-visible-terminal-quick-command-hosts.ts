import { useMemo } from 'react'
import { useProjectHostSetupProjection } from '@/store/projects/use-project-host-setup-projection'
import { terminalQuickCommandMatchesWorkspaceProject } from '../../../../../shared/terminal/quick-commands/terminal-quick-command-project-scope'
import {
  getTerminalQuickCommandScope,
  isTerminalQuickCommandComplete
} from '../../../../../shared/terminal/quick-commands/terminal-quick-commands'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type {
  TerminalQuickCommandHost,
  TerminalQuickCommandMenuHost
} from './use-terminal-quick-command-hosts'
import { useProjectScriptQuickCommands } from './use-project-script-candidates'

export function useVisibleTerminalQuickCommandHosts(
  hosts: TerminalQuickCommandHost[],
  executionHostId: ExecutionHostId,
  repoId: string | null,
  worktreeId?: string,
  runtimeEnvironmentId: string | null = null
): TerminalQuickCommandMenuHost[] {
  const projection = useProjectHostSetupProjection()
  const hostLabel = hosts.find((host) => host.hostId === executionHostId)?.label ?? ''
  const projectScripts = useProjectScriptQuickCommands(
    worktreeId ?? '',
    runtimeEnvironmentId,
    Boolean(worktreeId && repoId),
    executionHostId,
    hostLabel,
    repoId
  )
  const projectScriptCommands = projectScripts.commands.map((entry) => entry.command)
  return useMemo(
    () =>
      hosts.map((host) => {
        const commands = host.commands.filter(isTerminalQuickCommandComplete)
        return {
          hostId: host.hostId,
          label: host.label,
          globalCommands: commands.filter(
            (command) => getTerminalQuickCommandScope(command).type === 'global'
          ),
          repoCommands: commands.filter(
            (command) =>
              getTerminalQuickCommandScope(command).type === 'repo' &&
              terminalQuickCommandMatchesWorkspaceProject(command, {
                commandHostId: host.hostId,
                projectHostSetups: projection.setups,
                targetHostId: executionHostId,
                targetRepoId: repoId
              })
          ),
          projectScriptCommands: host.hostId === executionHostId ? projectScriptCommands : []
        }
      }),
    [hosts, executionHostId, repoId, projection.setups, projectScriptCommands]
  )
}
