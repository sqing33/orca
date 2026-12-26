import { createHash } from 'node:crypto'
import type { EnrollChallenge, EnrollApproved } from '@orca-cloud/relay-contract/control-messages'
import type {
  EnrollBeginRequest,
  EnrollCompleteRequest
} from '@orca-cloud/relay-contract/self-hosted-directory'
import type { HostDirectoryRow } from '../directory/host-directory-store.js'

export type EnrollmentIdentity = { userId: string; relayHostId: string }

export type SelfHostedConnectionDetail = {
  relayHostId: string
  connId: string
  relayDeviceId: string
  credentialKind: 'invite' | 'resume'
  connectedAt: number
  deviceLabel?: string
}

export type EnrollmentErrorCode =
  | 'host_unavailable'
  | 'enrollment_unsupported'
  | 'enrollment_disabled'
  | 'invalid_proof'
  | 'enrollment_expired'
  | 'rate_limited'
  | 'host_timeout'
  | 'device_conflict'
  | 'invalid_request'
  | 'host_error'

export class RelayEnrollmentError extends Error {
  constructor(readonly code: EnrollmentErrorCode) {
    super(code)
  }
}

export type SelfHostedDirectoryOperations = {
  listHosts(userId: string): Promise<HostDirectoryRow[]>
  getHost(userId: string, relayHostId: string): Promise<HostDirectoryRow | null>
  isHostOnline(input: EnrollmentIdentity): boolean
  hostSupportsEnrollment(input: EnrollmentIdentity): boolean
  hostAssignmentEpoch(input: EnrollmentIdentity): number
  beginEnrollment(
    input: EnrollmentIdentity,
    request: EnrollBeginRequest,
    timeoutMs: number
  ): Promise<EnrollChallenge>
  completeEnrollment(
    input: EnrollmentIdentity,
    request: EnrollCompleteRequest,
    timeoutMs: number
  ): Promise<EnrollApproved>
  consumeEnrollmentRate(input: {
    scopeKey: string
    kind: string
    limit: number
    windowMs: number
  }): Promise<void>
  createInvite(
    input: EnrollmentIdentity,
    relayDeviceId: string
  ): Promise<{ inviteToken: string; expiresAt: number }>
  listConnections?: () => SelfHostedConnectionDetail[]
}

export function canonicalBase64Bytes(value: unknown, byteLength: number): Buffer | null {
  if (typeof value !== 'string') return null
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null
  const decoded = Buffer.from(value, 'base64')
  if (decoded.length !== byteLength || decoded.toString('base64') !== value) return null
  return decoded
}

export function hostIdFromPublicKey(publicKey: Buffer): string {
  return createHash('sha256').update(publicKey).digest('base64url').slice(0, 16)
}

export function sanitizeClientName(value: string): string {
  const cleaned = value
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64)
  return cleaned.length > 0 ? cleaned : 'Client'
}
