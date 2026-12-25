// Resolves a structured launch's standing instructions: session instructions plus the host-wide
// global section appended after them.

import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  agentGlobalInstructionsSection,
  joinAgentInstructions
} from '../../../../shared/agent-instructions/agent-global-instructions'
import type { StructuredAgentLaunchSources } from './structured-agent-launch-composition'

export function launchInstructionsResolver(args: {
  sources: Pick<StructuredAgentLaunchSources, 'resolveInstructions' | 'resolveGlobalInstructions'>
  record: AgentSessionRecord
  launchDirectory: () => Promise<string>
  instructionsEachStart: boolean
}): (linkedSkills?: string | null) => Promise<string | null> {
  let read: Promise<string | null> | null = null
  return (linkedSkills: string | null = null) =>
    (read ??= (async () => {
      const own = args.sources.resolveInstructions
        ? await args.sources.resolveInstructions(
            args.record,
            await args.launchDirectory(),
            linkedSkills,
            args.instructionsEachStart
          )
        : linkedSkills
      return joinAgentInstructions(
        own,
        agentGlobalInstructionsSection(args.sources.resolveGlobalInstructions?.())
      )
    })())
}
