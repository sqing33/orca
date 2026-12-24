// Dependencies for the MiniMax Code structured session adapter.

import type {
  StructuredAgentSessionAcquireInput,
  StructuredAgentSessionLifecycleEvent
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentSessionAtRestCommands } from '../../native-chat/agent-session-wire/options/structured-agent-session-at-rest-commands'
import type { StructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import type { McodeConnection, McodeConnectionOptions } from '../app-server/connection'
import type { McodeResolvedLaunch } from './mcode-structured-launch'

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
  atRestCommands?: StructuredAgentSessionAtRestCommands
}
