import {
  registerReattachableProviderRelayAgent,
  type ProviderRelayWorkMarkers
} from '../../provider-relay/app-provider-relays'

/** Recorded with each MiniMax Code relay; this build reattaches it. */
export const MCODE_RELAY_AGENT = 'minimax-code-app-server'

export function registerMcodeRelayAgent(): void {
  registerReattachableProviderRelayAgent(MCODE_RELAY_AGENT, { provider: 'minimax-code' })
}

/** Turn output lives inside tunneled SSE chunks, which daemon line markers cannot read. */
export const MCODE_RELAY_UNKNOWN_WORK = 'unknown'

export const MCODE_RELAY_WORK_MARKERS: ProviderRelayWorkMarkers = {
  agent: MCODE_RELAY_AGENT,
  markers: []
}

/** Open work at detach: an open turn is never idle-stopped; an idle chat keeps normal idle stop. */
export function mcodeRelayOpenWork(working: boolean): Record<string, string[][]> {
  return { [MCODE_RELAY_UNKNOWN_WORK]: working ? [['active']] : [] }
}
