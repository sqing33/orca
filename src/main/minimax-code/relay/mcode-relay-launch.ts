import { randomBytes } from 'node:crypto'
import {
  launchRelayedProviderProcess,
  providerRelayRunOutlivesQuit,
  type ProviderRelayLaunch,
  type RelayedProviderProcess
} from '../../provider-relay/app-provider-relays'
import { directProviderSpawnAdmission } from '../../provider-relay/provider-relay-route'
import { isJsonRpcAnswerAbove } from '../../provider-relay/relayed-json-rpc-lines'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { readProcessStartTimeMs } from '../../runtime/agent-session/ownership/agent-session-process-identity-probe'
import { AgentSessionPreSpawnError } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type { StructuredAgentSessionAcquireInput } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { MCODE_RELAY_WORK_MARKERS } from './mcode-relay-markers'

export type McodeRelayedProcess = RelayedProviderProcess & {
  readonly agentExited: boolean
  readonly idPrefix: string
  readonly initialRpcId: number
}

export const keptMcodeStartTime =
  (relayed: McodeRelayedProcess | null, read = readProcessStartTimeMs) =>
  async (pid: number): Promise<number | null> =>
    relayed?.agentExited ? 0 : await read(pid)

export const mcodeSessionKeptForQuit = (s: {
  relayed?: { child: { handedOff: boolean }; reattached: boolean }
  openedLink: unknown
}): boolean =>
  s.relayed !== undefined &&
  (s.relayed.child.handedOff ||
    (providerRelayRunOutlivesQuit('relayed') && (s.openedLink !== null || s.relayed.reattached)))

/**
 * Starts the chat's mcode app-server under the terminal daemon, or reattaches the one it kept
 * running. Null: relaying isn't available here, and the caller spawns directly as before.
 */
export async function prepareMcodeRelayOrAdmit(
  input: Pick<StructuredAgentSessionAcquireInput, 'identity'>,
  processLaunch: ProviderProcessLaunch,
  openConnectionInjected: boolean,
  isAbandoned: () => boolean
): Promise<{ relayed: McodeRelayedProcess | null; releaseAdmission?: () => void }> {
  if (openConnectionInjected) {
    return { relayed: null }
  }
  const idPrefix = randomBytes(6).toString('hex')
  const framePrefix = `orca-mcode-${idPrefix}-`
  let floor = Number.POSITIVE_INFINITY
  const relay: ProviderRelayLaunch = {
    chatKey: input.identity.sessionId,
    markers: MCODE_RELAY_WORK_MARKERS,
    exclusive: true,
    keep: { answers: [], lines: [], outstanding: [] },
    passWhileHeld: (line) => isJsonRpcAnswerAbove(line, floor) || line.includes(framePrefix)
  }
  const relayed = await launchRelayedProviderProcess(processLaunch, relay).catch(
    (error: unknown) => {
      throw new AgentSessionPreSpawnError(error)
    }
  )
  if (!relayed) {
    const releaseAdmission = await directProviderSpawnAdmission()?.()
    if (isAbandoned()) {
      releaseAdmission?.()
      throw new AgentSessionPreSpawnError(new Error('MiniMax Code closed while starting'))
    }
    return { relayed: null, ...(releaseAdmission ? { releaseAdmission } : {}) }
  }
  const agentExited = (relayed.child.exited ?? relayed.child.attachResult?.exit ?? null) !== null
  const initialRpcId = relayed.child.attachResult?.maxClientRequestId ?? 0
  floor = initialRpcId
  if (relayed.reattached && agentExited) {
    if (relayed.child.exited === null) {
      await relayed.managed.close().catch(() => undefined)
    }
    throw new AgentSessionPreSpawnError(new Error('MiniMax Code kept agent already exited'))
  }
  if (isAbandoned()) {
    await relayed.managed.close().catch(() => undefined)
    throw new AgentSessionPreSpawnError(new Error('MiniMax Code closed while starting'))
  }
  return {
    relayed: { ...relayed, agentExited, idPrefix, initialRpcId }
  }
}
