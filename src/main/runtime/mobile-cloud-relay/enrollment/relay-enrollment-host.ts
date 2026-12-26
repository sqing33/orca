import { randomBytes } from 'node:crypto'
import {
  decodeCanonicalBase64,
  encodeEnrollmentTranscript
} from '../../../../shared/remote-runtime/pairing/enrollment-transcript'
import type {
  RelayEnrollBeginMessage,
  RelayEnrollBeginReply,
  RelayEnrollCompleteMessage,
  RelayEnrollCompleteReply,
  RelayEnrollErrorReply
} from '../control-channel/relay-control-protocol'
import type { HostEnrollmentService } from './relay-enrollment-service'

const PENDING_TTL_MS = 60_000
const MAX_PENDING = 8
const FAILURE_WINDOW_MS = 5 * 60_000
const MAX_FAILURES = 10

export type EnrolledDeviceInput = {
  deviceId: string
  devicePublicKeyB64: string
  name: string
  relayBinding: {
    relayHostId: string
    relayDeviceId: string
    ownerIdentityKey: string
  }
}

type EnrolledDeviceRegistry = {
  addEnrolledRuntimeDevice(input: EnrolledDeviceInput): unknown
}

type PendingEnrollment = {
  relayDeviceId: string
  clientPublicKeyB64: string
  clientName: string
  nonceB64: string
  expiresAt: number
}

type EnrollmentErrorCode =
  | 'enrollment_disabled'
  | 'invalid_request'
  | 'rate_limited'
  | 'enrollment_expired'
  | 'invalid_proof'
  | 'device_conflict'
  | 'enrollment_failed'

export class RelayEnrollmentHost {
  private readonly pending = new Map<string, PendingEnrollment>()
  private readonly failures = new Map<string, number[]>()

  handleBegin(input: {
    relayHostId: string
    ownerIdentityKey: string
    request: RelayEnrollBeginMessage
    service: HostEnrollmentService
  }): RelayEnrollBeginReply {
    const { relayHostId, ownerIdentityKey, request, service } = input
    const reqId = request.reqId
    const status = service.getStatus()
    if (!status.enabled || !status.hasPassword) {
      return error(reqId, 'enrollment_disabled')
    }
    this.sweep(relayHostId)
    if (this.isRateLimited(relayHostId)) {
      return error(reqId, 'rate_limited')
    }
    if (this.pending.size >= MAX_PENDING) {
      return error(reqId, 'rate_limited')
    }
    if (decodeCanonicalBase64(request.clientPublicKeyB64, 32) === null) {
      return error(reqId, 'invalid_request')
    }
    const relayDeviceId = request.relayDeviceId.trim()
    if (relayDeviceId.length === 0 || relayDeviceId.length > 128) {
      return error(reqId, 'invalid_request')
    }
    const store = service.getStore()
    const salt = store.getSalt()
    if (!salt || salt.length === 0) {
      return error(reqId, 'enrollment_disabled')
    }
    const nonceB64 = randomBytes(32).toString('base64')
    const clientName = sanitizeClientName(request.clientName)
    this.pending.set(pendingKey(ownerIdentityKey, relayHostId, reqId), {
      relayDeviceId,
      clientPublicKeyB64: request.clientPublicKeyB64,
      clientName,
      nonceB64,
      expiresAt: Date.now() + PENDING_TTL_MS
    })
    return {
      type: 'enroll-challenge',
      v: 1,
      reqId,
      saltB64: Buffer.from(salt).toString('base64'),
      kdf: store.getKdf(),
      nonceB64
    }
  }

  handleComplete(input: {
    relayHostId: string
    ownerIdentityKey: string
    request: RelayEnrollCompleteMessage
    registry: EnrolledDeviceRegistry
    service: HostEnrollmentService
  }): RelayEnrollCompleteReply {
    const { relayHostId, ownerIdentityKey, request, registry, service } = input
    const reqId = request.reqId
    const status = service.getStatus()
    if (!status.enabled || !status.hasPassword) {
      return error(reqId, 'enrollment_disabled')
    }
    this.sweep(relayHostId)
    if (this.isRateLimited(relayHostId)) {
      return error(reqId, 'rate_limited')
    }
    const key = pendingKey(ownerIdentityKey, relayHostId, reqId)
    const pending = this.pending.get(key)
    if (!pending) {
      return error(reqId, 'enrollment_expired')
    }
    this.pending.delete(key)
    if (pending.expiresAt <= Date.now()) {
      return error(reqId, 'enrollment_expired')
    }
    const transcript = encodeEnrollmentTranscript({
      relayHostId,
      relayDeviceId: pending.relayDeviceId,
      clientPublicKeyB64: pending.clientPublicKeyB64,
      nonceB64: pending.nonceB64
    })
    if (!service.getStore().verifyProof(request.proofB64, transcript)) {
      this.recordFailure(relayHostId)
      return error(reqId, 'invalid_proof')
    }
    try {
      registry.addEnrolledRuntimeDevice({
        deviceId: pending.relayDeviceId,
        devicePublicKeyB64: pending.clientPublicKeyB64,
        name: pending.clientName,
        relayBinding: {
          relayHostId,
          relayDeviceId: pending.relayDeviceId,
          ownerIdentityKey
        }
      })
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : ''
      if (code === 'enrolled_device_conflict' || code === 'invalid_enrolled_device') {
        return error(reqId, 'device_conflict')
      }
      console.error('[relay-enrollment] could not store enrolled device:', failure)
      return error(reqId, 'enrollment_failed')
    }
    return {
      type: 'enroll-approved',
      v: 1,
      reqId,
      relayDeviceId: pending.relayDeviceId
    }
  }

  private sweep(relayHostId: string): void {
    const now = Date.now()
    for (const [key, pending] of this.pending) {
      if (pending.expiresAt <= now) {
        this.pending.delete(key)
      }
    }
    const entries = this.failures.get(relayHostId)
    if (!entries) {
      return
    }
    const recent = entries.filter((at) => at > now - FAILURE_WINDOW_MS)
    if (recent.length === 0) {
      this.failures.delete(relayHostId)
    } else {
      this.failures.set(relayHostId, recent)
    }
  }

  private isRateLimited(relayHostId: string): boolean {
    const now = Date.now()
    const entries = this.failures.get(relayHostId) ?? []
    const recent = entries.filter((at) => at > now - FAILURE_WINDOW_MS)
    if (recent.length === 0) {
      this.failures.delete(relayHostId)
      return false
    }
    this.failures.set(relayHostId, recent)
    return recent.length >= MAX_FAILURES
  }

  private recordFailure(relayHostId: string): void {
    const now = Date.now()
    const entries = this.failures.get(relayHostId) ?? []
    entries.push(now)
    this.failures.set(relayHostId, entries.slice(-MAX_FAILURES * 2))
  }
}

function pendingKey(ownerIdentityKey: string, relayHostId: string, reqId: string): string {
  return `${ownerIdentityKey}\n${relayHostId}\n${reqId}`
}

function sanitizeClientName(value: string): string {
  const cleaned = value
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64)
  return cleaned.length > 0 ? cleaned : 'Client'
}

function error(reqId: string, code: EnrollmentErrorCode): RelayEnrollErrorReply {
  return { type: 'control-error', reqId, code }
}
