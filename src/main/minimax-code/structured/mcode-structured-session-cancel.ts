// Turns and background subagent tasks a MiniMax Code session can stop without closing it.

import type { AgentSessionCancelOutcome } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-stop'
import type { AgentChildWorkStopAcknowledgement } from '../../../shared/agent-status/child-work/agent-child-work-stop-targets'
import type { McodeSession } from './mcode-structured-session-state'

type McodeSessions = ReadonlyMap<string, McodeSession>

export async function cancelMcodeTurn(
  sessions: McodeSessions,
  input: {
    sessionId: string
    turnId?: string
    fence: number
    resolveLiveTurnId?: () => Promise<string | null>
  }
): Promise<AgentSessionCancelOutcome> {
  const session = sessions.get(input.sessionId)
  if (!session || session.input.fence !== input.fence) {
    return { cancelled: false }
  }
  const turnId = await (input.resolveLiveTurnId?.() ?? session.liveTurnId())
  if (input.turnId !== undefined && input.turnId !== turnId) {
    return { cancelled: false }
  }
  if (!turnId && !session.holdsDispatch()) {
    return { cancelled: false }
  }
  await session.abortTurn()
  return { cancelled: true, ...(turnId ? { turnId } : {}) }
}

export function mcodeBackgroundTaskStops(sessions: McodeSessions) {
  return (sessionId: string) =>
    sessions.has(sessionId) ? { supportsTaskStop: true, supportsStopAll: false } : undefined
}

export function stopMcodeBackgroundTasks(sessions: McodeSessions) {
  return async (input: {
    sessionId: string
    fence: number
    taskIds: readonly string[]
    acknowledge?: (acknowledgement: AgentChildWorkStopAcknowledgement) => void
  }) => {
    const session = sessions.get(input.sessionId)
    if (!session || session.input.fence !== input.fence) {
      return { cancelled: false }
    }
    const commands = input.taskIds.filter((id) => session.backgroundTasks.owns(id))
    const children = input.taskIds.filter((id) => !session.backgroundTasks.owns(id))
    const stoppedCommands = await session.backgroundTasks.stop(commands, input.acknowledge)
    const stoppedChildren = await session.subagents.stop(children, input.acknowledge)
    return {
      cancelled: stoppedCommands.cancelled || stoppedChildren.cancelled,
      ...(stoppedCommands.stillRunning || stoppedChildren.stillRunning
        ? { stillRunning: true as const }
        : {})
    }
  }
}
