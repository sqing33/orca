import type WebSocket from 'ws'
import { proveRelayHostChallenge } from './relay-control-challenge'
import type { RelayControlClientOptions } from './relay-control-client-options'
import {
  RelayHostChallengeMessageSchema,
  RelayHostHelloAckMessageSchema,
  type RelayHostHelloAckMessage
} from './relay-control-protocol'

export type RelayControlProofOutcome =
  | { kind: 'failure'; reason: string | Error }
  | { kind: 'closed' }
  | { kind: 'challenge-ack'; challengeId: string; proofB64: string }
  | { kind: 'active'; ack: RelayHostHelloAckMessage }

export function readRelayControlProofMessage(
  message: Record<string, unknown>,
  options: RelayControlClientOptions,
  relayOrigin: string
): RelayControlProofOutcome {
  const challenge = RelayHostChallengeMessageSchema.safeParse(message)
  if (challenge.success) {
    const proof = proveRelayHostChallenge(challenge.data, options, relayOrigin)
    if ('failure' in proof) {
      return { kind: 'failure', reason: proof.failure }
    }
    // Connect race: only the first path to deliver a valid challenge answers; the rest close unanswered.
    if (options.claimChallenge?.() === false) {
      return { kind: 'closed' }
    }
    return {
      kind: 'challenge-ack',
      challengeId: challenge.data.challengeId,
      proofB64: proof.proofB64
    }
  }
  const ack = RelayHostHelloAckMessageSchema.safeParse(message)
  if (!ack.success) {
    return { kind: 'failure', reason: 'invalid host proof message' }
  }
  return { kind: 'active', ack: ack.data }
}

export function handleRelayProofMessage(input: {
  message: Record<string, unknown>
  options: RelayControlClientOptions
  relayOrigin: string
  socket: () => WebSocket | null
  onFailure: (reason: string | Error) => void
  onClose: () => void
  onChallengeAck: () => void
  accept: (ack: RelayHostHelloAckMessage) => void
}): void {
  const outcome = readRelayControlProofMessage(input.message, input.options, input.relayOrigin)
  if (outcome.kind === 'failure') {
    input.onFailure(outcome.reason)
    return
  }
  if (outcome.kind === 'closed') {
    input.onClose()
    return
  }
  if (outcome.kind === 'challenge-ack') {
    input.socket()?.send(
      JSON.stringify({
        type: 'host-challenge-ack',
        challengeId: outcome.challengeId,
        proofB64: outcome.proofB64
      })
    )
    input.onChallengeAck()
    return
  }
  input.accept(outcome.ack)
}
