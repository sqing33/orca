import { relayIdentityKey } from '../authentication/relay-auth-identity'
import type { RelayControlClient } from '../control-channel/relay-control-client'
import type {
  RelayEnrollBeginMessage,
  RelayEnrollBeginReply,
  RelayEnrollCompleteMessage,
  RelayEnrollCompleteReply,
  RelayEnrollmentContext
} from '../control-channel/relay-control-protocol'
import type { RelayControlOriginOptions } from './relay-control-origin-options'

export function countOriginPendingRequests(controls: Iterable<RelayControlClient>): number {
  let count = 0
  for (const control of controls) {
    count += control.pendingRequestCount
  }
  return count
}

export function relayEnrollmentCallbacks(options: RelayControlOriginOptions): {
  onEnrollBegin?: (request: RelayEnrollBeginMessage) => Promise<RelayEnrollBeginReply>
  onEnrollComplete?: (request: RelayEnrollCompleteMessage) => Promise<RelayEnrollCompleteReply>
} {
  const context: RelayEnrollmentContext = {
    relayHostId: options.relayHostId,
    ownerIdentityKey: relayIdentityKey(options.identity)
  }
  const begin = options.onEnrollBegin
  const complete = options.onEnrollComplete
  return {
    onEnrollBegin: begin ? (request) => begin(context, request) : undefined,
    onEnrollComplete: complete ? (request) => complete(context, request) : undefined
  }
}
