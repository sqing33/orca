// Session dependency contract shared by the MiniMax Code session state and its subagent factory.

import type { AgentChildWorkEvidence } from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import type { StructuredAgentSessionChildWorkProducer } from '../../native-chat/agent-session-wire/observations/structured-agent-session-subagent-rows'
import type { StructuredAgentSessionLifecycleEvent } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { AgentSessionProviderHandle } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'

export type McodeResumePointSaver = (input: {
  sessionId: string
  fence: number
  handle: AgentSessionProviderHandle
}) => Promise<void>

export type McodeSessionDeps = {
  logger: StructuredAgentSessionLogger
  onLifecycle: (event: StructuredAgentSessionLifecycleEvent) => void
  onChildWorkEvidence?: (
    sessionId: string,
    evidence: AgentChildWorkEvidence[],
    producer?: StructuredAgentSessionChildWorkProducer
  ) => void
  persistResumePoint?: McodeResumePointSaver
}
