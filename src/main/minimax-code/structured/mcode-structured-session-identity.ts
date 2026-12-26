// Process identity capture for a MiniMax Code chat.

import type { StructuredAgentSessionAcquireInput } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { AgentSessionProcessIdentity } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { providerSpawnedProcessIdentity } from '../../provider-process/provider-spawned-process-identity'
import type { McodeSession } from './mcode-structured-session-state'

export async function captureMcodeProcessIdentity(
  session: McodeSession,
  input: StructuredAgentSessionAcquireInput,
  readStartTime?: (pid: number) => Promise<number | null>
): Promise<AgentSessionProcessIdentity> {
  await session.connection.spawned
  const spawned = providerSpawnedProcessIdentity(input, 'MiniMax Code app-server', readStartTime)
  const pid = session.connection.pid
  if (pid !== undefined) {
    await spawned.onSpawned(pid)
  }
  return spawned.read(pid)
}
