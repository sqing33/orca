// Builds the per-session subagent tracker with its child-work evidence callback and timeline lane.

import type { StructuredAgentSessionAcquireInput } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { McodeConnection } from '../app-server/connection'
import { McodeSubagents, type McodeSubagentsConnection } from './mcode-subagents'
import type { McodeSessionDeps } from './mcode-structured-session-deps'
import type { JsonlRpcTimelineLane } from '../../jsonl-rpc/timeline-lane'

export type { McodeSubagents } from './mcode-subagents'

export function openMcodeSubagents(input: {
  connection: McodeConnection
  acquire: StructuredAgentSessionAcquireInput
  deps: Pick<McodeSessionDeps, 'logger' | 'onChildWorkEvidence'>
  nativeSessionId: () => string
  agentName?: () => string
  lane: JsonlRpcTimelineLane
}): McodeSubagents {
  const { connection, acquire, deps, nativeSessionId, lane } = input
  const sessionId = acquire.identity.sessionId
  const client: McodeSubagentsConnection = {
    call: (request) => connection.call(request),
    get closed() {
      return connection.closed
    }
  }
  return new McodeSubagents({
    connection: client,
    sessionId,
    nativeSessionId,
    ...(input.agentName ? { agentName: input.agentName } : {}),
    apply: (events) => lane.apply(events),
    onEvidence: (evidence) => deps.onChildWorkEvidence?.(sessionId, evidence, acquire.events),
    onDiagnostic: (message) =>
      deps.logger.warn(message, { scope: 'minimax-code-subagents', sessionId })
  })
}
