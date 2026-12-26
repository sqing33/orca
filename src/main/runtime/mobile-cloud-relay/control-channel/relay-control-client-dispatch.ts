import type WebSocket from 'ws'
import type { RelayControlClientOptions } from './relay-control-client-options'
import type { RelayControlEnrollment } from './relay-control-client-enrollment'
import type { RelayControlRequests } from './relay-control-requests'
import {
  RelayConnectionOpenMessageSchema,
  RelayControlErrorMessageSchema,
  RelayDrainMessageSchema,
  encodeRelayHostHello
} from './relay-control-protocol'

export type RelayControlState = 'idle' | 'opening' | 'proving' | 'active' | 'draining' | 'closed'

export function isRelayControlLive(state: RelayControlState, socket: WebSocket | null): boolean {
  return (state === 'active' || state === 'draining') && socket !== null && socket.readyState === 1
}

export function sendRelayControlPayload(
  socket: WebSocket | null,
  state: RelayControlState,
  payload: object
): void {
  if (!socket || (state !== 'active' && state !== 'draining')) {
    throw new Error('relay_control_not_active')
  }
  socket.send(JSON.stringify(payload))
}

export function sendRelayHostHello(socket: WebSocket, options: RelayControlClientOptions): void {
  socket.send(
    encodeRelayHostHello({
      ...options,
      hostPublicKeyB64: options.keypair.publicKeyB64
    })
  )
}

export function readRelayControlError(
  message: Record<string, unknown>,
  resolve: (message: Record<string, unknown>) => boolean
): { handled: false } | { handled: true; code?: string } {
  const parsed = RelayControlErrorMessageSchema.safeParse(message)
  if (!parsed.success) {
    return { handled: false }
  }
  if (resolve(message)) {
    return { handled: true }
  }
  return {
    handled: true,
    code: /^[a-z0-9_]{1,48}$/.test(parsed.data.code) ? parsed.data.code : 'unrecognized'
  }
}

export function dispatchActiveRelayControlMessage(input: {
  message: Record<string, unknown>
  options: Pick<RelayControlClientOptions, 'onConnectionOpen' | 'onDrain'>
  requests: RelayControlRequests
  enrollment: RelayControlEnrollment
  setDraining: () => void
}): void {
  const { message, options, requests, enrollment } = input
  const connection = RelayConnectionOpenMessageSchema.safeParse(message)
  if (connection.success) {
    // Drain refuses new phones but still owns conn-opens issued earlier; dropping them strands pending attaches.
    options.onConnectionOpen(connection.data)
    return
  }
  const drain = RelayDrainMessageSchema.safeParse(message)
  if (drain.success) {
    input.setDraining()
    options.onDrain(drain.data)
    return
  }
  if (requests.resolveMessage(message)) {
    return
  }
  if (enrollment.handleMessage(message)) {
    return
  }
  // Remote-wire compatibility requires dropping unknown well-formed frames and late replies.
  // Closing control would orphan every phone through reconnect throttling.
  const messageType = typeof message.type === 'string' ? message.type : 'unknown'
  console.warn(`[relay] ignoring unrecognized control message type=${messageType}`)
}
