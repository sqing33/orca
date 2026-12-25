// Dependencies for the MiniMax Code structured session adapter.

import type {
  StructuredAgentSessionAcquireInput,
  StructuredAgentSessionLifecycleEvent
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentSessionAtRestCommands } from '../../native-chat/agent-session-wire/options/structured-agent-session-at-rest-commands'
import type { StructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import type { McodeConnection, McodeConnectionOptions } from '../app-server/connection'
import type { AgentChildWorkEvidence } from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import type { StructuredAgentSessionChildWorkProducer } from '../../native-chat/agent-session-wire/observations/structured-agent-session-subagent-rows'
import type { McodeResolvedLaunch } from './mcode-structured-launch'
import type { McodeResumePointSaver } from './mcode-structured-session-deps'

export type McodeKeptWork = {
  turnId: string | null
  turnItemId: string | null
  userItemId: string | null
  startedAt: number | null
}

export type McodeSessionAdapterDeps = {
  resolveLaunch: (input: {
    [K in 'identity' | 'spawnToken']: StructuredAgentSessionAcquireInput[K]
  }) => Promise<McodeResolvedLaunch>
  openConnection?: (
    launch: ProviderProcessLaunch,
    options: McodeConnectionOptions
  ) => McodeConnection
  readProcessStartTime?: (pid: number) => Promise<number | null>
  logger: StructuredAgentSessionLogger
  onLifecycle: (event: StructuredAgentSessionLifecycleEvent) => void
  onChildWorkEvidence?: (
    sessionId: string,
    evidence: AgentChildWorkEvidence[],
    producer?: StructuredAgentSessionChildWorkProducer
  ) => void
  atRestCommands?: StructuredAgentSessionAtRestCommands
  keptWork?: (sessionId: string) => Promise<McodeKeptWork | null>
  persistResumePoint?: McodeResumePointSaver
}
