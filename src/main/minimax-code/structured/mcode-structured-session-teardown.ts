// Exit classification and process teardown for MiniMax Code chats.

import {
  agentSessionFailureFact,
  providerDiagnostic,
  providerDiagnosticOf,
  type SubmissionRejectionFact
} from '../../../shared/agent-session/failures/agent-session-failure'
import {
  agentSessionAcquireFailure,
  agentSessionStartFailure,
  type AgentSessionStartAnswer,
  type AgentSessionStartFailure
} from '../../native-chat/agent-session-wire/startup/structured-agent-session-start-failure'
import { AgentSessionAcquisitionRootExitObservedError } from '../../native-chat/agent-session-wire/acquisition/structured-agent-session-acquisition-errors'
import { providerStartupFailureFact } from '../../native-chat/agent-session-wire/startup/structured-agent-session-failure-text'
import type { AgentSessionCloseObserver } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-stop'
import { providerOutcomeLost } from '../../provider-process/provider-process-exit-status'
import { providerSpawnAbsent } from '../../provider-process/provider-executable-missing'
import { McodeExitError, McodeHttpError, McodeRpcError } from '../app-server/connection'
import type { McodeSession } from './mcode-structured-session-state'
import type { StructuredAgentSessionAtRestCommands } from '../../native-chat/agent-session-wire/options/structured-agent-session-at-rest-commands'
import type { AgentSessionStartEndings } from '../../native-chat/agent-session-wire/startup/structured-agent-session-start-failure'
import { stopAgentSessionProviderRoot } from '../../native-chat/agent-session-wire/termination/structured-agent-session-provider-exit-proof'

export const mcodeStartupAnswer: AgentSessionStartAnswer = (cause) => {
  if (cause instanceof McodeHttpError || cause instanceof McodeRpcError) {
    return 'final'
  }
  return cause instanceof McodeExitError ? 'exited' : undefined
}

export function mcodeStartFailure(error: unknown, exited = false): AgentSessionStartFailure {
  return agentSessionStartFailure(error, mcodeStartupAnswer, exited)
}

export function mcodeAcquireFailure(error: unknown): unknown {
  return agentSessionAcquireFailure(error, mcodeStartupAnswer)
}

export function mcodeExitFailure(error: Error, cause: Error): SubmissionRejectionFact {
  if (providerOutcomeLost(error) || providerOutcomeLost(cause)) {
    return agentSessionFailureFact('hostFault')
  }
  if (providerSpawnAbsent(error)) {
    return providerStartupFailureFact(error)
  }
  return agentSessionFailureFact('providerExited', {
    detail:
      providerDiagnosticOf(cause) ??
      providerDiagnosticOf(error) ??
      providerDiagnostic(cause.message, 'person')
  })
}

export async function closeMcodeSession(
  session: McodeSession | undefined,
  requested: boolean,
  observeClose?: AgentSessionCloseObserver
): Promise<boolean> {
  if (!session) {
    return true
  }
  const result = await session.close(requested)
  if (session.connection.outcomeLost) {
    observeClose?.({ outcomeLost: true })
  }
  if (result.root !== 'exited' && !result.killDelivered) {
    return false
  }
  if (result.root !== 'exited' || result.tree !== 'exited') {
    throw new AgentSessionAcquisitionRootExitObservedError(
      new Error('MiniMax Code writer stopped without descendant exit proof'),
      result.root === 'exited' ? 'exit-observed' : 'kill-delivered'
    )
  }
  return true
}

export function acknowledgeMcodeSessionRelease(
  sessions: Map<string, McodeSession>,
  id: string
): void {
  const session = sessions.get(id)
  if (
    !session?.connection.closed ||
    (session.connection.rootVerdict !== 'exited' &&
      !session.connection.lastCloseResult?.killDelivered)
  ) {
    return
  }
  sessions.delete(id)
}

export async function closeAllMcodeSessions(
  sessions: Map<string, McodeSession>,
  endings: AgentSessionStartEndings,
  atRestCommands?: StructuredAgentSessionAtRestCommands
): Promise<void> {
  endings.clear()
  await Promise.all([
    atRestCommands?.closeAll?.(),
    ...[...sessions.keys()].map((id) =>
      stopAgentSessionProviderRoot(() => closeMcodeSession(sessions.get(id), true))
    )
  ])
}
