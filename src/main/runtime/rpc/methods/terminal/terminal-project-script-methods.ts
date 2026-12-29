import { defineMethod, notShared } from '../../core'
import { WorktreeSelector } from '../../../../../shared/rpc-contract/workspaces/worktree-query-params'
import { listProjectScriptCandidates } from '../../../terminal/project-scripts/project-script-discovery'

export const TERMINAL_PROJECT_SCRIPT_METHODS = [
  defineMethod({
    name: 'terminal.listProjectScripts',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: WorktreeSelector,
    handler: async (params, { runtime }) => {
      const worktree = await runtime.parts.catalog.showManagedWorktree(params.worktree)
      return { scripts: await listProjectScriptCandidates(worktree.path) }
    }
  })
]
