import { randomUUID } from 'node:crypto'
import {
  EnrollApprovedSchema,
  EnrollChallengeSchema,
  HostInfoSchema,
  RELAY_HOST_CAPABILITY_ENROLLMENT,
  RELAY_HOST_CAPABILITY_HOST_INFO,
  type EnrollApproved,
  type EnrollChallenge
} from '@orca-cloud/relay-contract/control-messages'
import type { RawData } from 'ws'
import type { HostDirectoryStore } from '../directory/host-directory-store.js'
import {
  RelayEnrollmentError,
  sanitizeClientName,
  type EnrollmentIdentity,
  type SelfHostedConnectionDetail
} from '../self-hosted/contracts.js'
import { sendFrame } from '../connections/host-session/control-frames.js'
import type { HostCapabilities } from '../connections/host-session/host-capabilities.js'
import type { HostSession } from '../connections/host-session/host-session.js'
import type { HostSessions } from '../connections/host-session/host-sessions.js'

type ActiveConnectionInfo = Omit<SelfHostedConnectionDetail, 'relayHostId'>

type PendingEnrollment = {
  reqId: string
  userId: string
  relayHostId: string
  phase: 'awaiting-challenge' | 'awaiting-approved'
  relayDeviceId: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

const MAX_PENDING_ENROLLMENTS = 1024
const MAX_PENDING_PER_HOST = 4
const ENROLLMENT_TTL_MS = 120_000

function mapHostControlError(code: string): RelayEnrollmentError {
  switch (code) {
    case 'enrollment_disabled':
    case 'invalid_proof':
    case 'enrollment_expired':
    case 'rate_limited':
    case 'device_conflict':
    case 'enrollment_unsupported':
    case 'host_unavailable':
      return new RelayEnrollmentError(code)
    default:
      return new RelayEnrollmentError('host_error')
  }
}

/** Bridges self-hosted host directory and enrollment onto the host-session owners. */
export class SelfHostedHostBridge {
  private readonly pendingEnrollments = new Map<string, PendingEnrollment>()
  private readonly directorySeenWrites = new Map<string, Promise<void>>()
  private readonly activeConns = new Map<string, Map<string, ActiveConnectionInfo>>()
  private readonly deviceLabels = new Map<string, Map<string, string>>()

  constructor(
    private readonly deps: {
      sessions: HostSessions
      capabilities: HostCapabilities
      directoryStore?: HostDirectoryStore
      now: () => number
    }
  ) {}

  onSessionActive(
    session: HostSession,
    hostPublicKeyB64: string | undefined,
    appVersion: string
  ): void {
    const store = this.deps.directoryStore
    if (!store || !hostPublicKeyB64) {
      return
    }
    const key = session.key
    const write = store
      .upsertSeen({
        userId: session.identity.sub,
        relayHostId: session.relayHostId,
        hostPublicKeyB64,
        appVersion,
        now: this.deps.now()
      })
      .catch((error: unknown) => {
        console.warn(
          '[orca-relay] host directory upsert failed:',
          error instanceof Error ? error.message : 'unknown'
        )
      })
    this.directorySeenWrites.set(key, write)
    const cleanup = (): void => {
      if (this.directorySeenWrites.get(key) === write) {
        this.directorySeenWrites.delete(key)
      }
    }
    void write.then(cleanup, cleanup)
  }

  onControlDetached(session: HostSession): void {
    this.rejectPendingEnrollmentsForKey(session.key)
  }

  onSpliceOpen(session: HostSession, info: ActiveConnectionInfo): void {
    let map = this.activeConns.get(session.key)
    if (!map) {
      map = new Map()
      this.activeConns.set(session.key, map)
    }
    map.set(info.connId, info)
  }

  onSpliceClose(connId: string): void {
    for (const map of this.activeConns.values()) {
      if (map.delete(connId)) {
        return
      }
    }
  }

  connectionDetails(): SelfHostedConnectionDetail[] {
    const details: SelfHostedConnectionDetail[] = []
    for (const session of this.deps.sessions.all()) {
      const conns = this.activeConns.get(session.key)
      if (!conns) {
        continue
      }
      const labels = this.deviceLabels.get(session.key)
      for (const connection of conns.values()) {
        const deviceLabel = labels?.get(connection.relayDeviceId)
        details.push({
          relayHostId: session.relayHostId,
          ...connection,
          ...(deviceLabel ? { deviceLabel } : {})
        })
      }
    }
    return details
  }

  async handleCommand(session: HostSession, type: string, raw: RawData): Promise<boolean> {
    if (type !== 'host-info') {
      return false
    }
    if (session.state !== 'active' || !session.socket) {
      throw new Error('authorization_expired')
    }
    const request = HostInfoSchema.parse(JSON.parse(raw.toString()))
    this.deviceLabels.set(
      session.key,
      new Map((request.deviceLabels ?? []).map((entry) => [entry.relayDeviceId, entry.label]))
    )
    if (this.deps.directoryStore) {
      await this.directorySeenWrites.get(session.key)
      await this.deps.directoryStore.updateHostInfo({
        userId: session.identity.sub,
        relayHostId: session.relayHostId,
        displayName: request.displayName,
        platform: request.platform,
        appVersion: request.appVersion ?? session.appVersion,
        enrollEnabled: request.enrollEnabled,
        now: this.deps.now()
      })
    }
    return true
  }

  handleIncomingMessage(session: HostSession, message: Record<string, unknown>): boolean {
    return this.resolvePendingEnrollment(session, message)
  }

  hostSupportsEnrollment(input: EnrollmentIdentity): boolean {
    const session = this.deps.sessions.get(input)
    if (!session || session.state !== 'active' || !session.socket) {
      return false
    }
    if (session.socket.readyState !== session.socket.OPEN) {
      return false
    }
    return this.deps.capabilities.has(session.socket, RELAY_HOST_CAPABILITY_ENROLLMENT)
  }

  hostSupportsHostInfo(input: EnrollmentIdentity): boolean {
    const session = this.deps.sessions.get(input)
    if (!session || session.state !== 'active' || !session.socket) {
      return false
    }
    return this.deps.capabilities.has(session.socket, RELAY_HOST_CAPABILITY_HOST_INFO)
  }

  beginEnrollment(
    input: EnrollmentIdentity,
    request: { relayDeviceId: string; clientPublicKeyB64: string; clientName: string },
    timeoutMs: number
  ): Promise<EnrollChallenge> {
    const session = this.deps.sessions.get(input)
    if (
      !session ||
      session.state !== 'active' ||
      !session.socket ||
      session.socket.readyState !== session.socket.OPEN
    ) {
      return Promise.reject(new RelayEnrollmentError('host_unavailable'))
    }
    if (!this.deps.capabilities.has(session.socket, RELAY_HOST_CAPABILITY_ENROLLMENT)) {
      return Promise.reject(new RelayEnrollmentError('enrollment_unsupported'))
    }
    if (this.pendingEnrollments.size >= MAX_PENDING_ENROLLMENTS) {
      return Promise.reject(new RelayEnrollmentError('rate_limited'))
    }
    let perHost = 0
    for (const pending of this.pendingEnrollments.values()) {
      if (pending.userId === input.userId && pending.relayHostId === input.relayHostId) {
        perHost += 1
      }
    }
    if (perHost >= MAX_PENDING_PER_HOST) {
      return Promise.reject(new RelayEnrollmentError('rate_limited'))
    }
    const reqId = randomUUID()
    const { promise, resolve, reject } = Promise.withResolvers<EnrollChallenge>()
    const timer = setTimeout(() => {
      this.pendingEnrollments.delete(reqId)
      reject(new RelayEnrollmentError('host_timeout'))
    }, timeoutMs)
    timer.unref?.()
    this.pendingEnrollments.set(reqId, {
      reqId,
      userId: input.userId,
      relayHostId: input.relayHostId,
      phase: 'awaiting-challenge',
      relayDeviceId: request.relayDeviceId,
      resolve: (value) => resolve(value as EnrollChallenge),
      reject,
      timer
    })
    try {
      sendFrame(session.socket, 'enroll-begin', {
        v: 1,
        reqId,
        relayDeviceId: request.relayDeviceId,
        clientPublicKeyB64: request.clientPublicKeyB64,
        clientName: sanitizeClientName(request.clientName)
      })
    } catch {
      clearTimeout(timer)
      this.pendingEnrollments.delete(reqId)
      reject(new RelayEnrollmentError('host_unavailable'))
    }
    return promise
  }

  completeEnrollment(
    input: EnrollmentIdentity,
    request: { reqId: string; proofB64: string },
    timeoutMs: number
  ): Promise<EnrollApproved> {
    const pending = this.pendingEnrollments.get(request.reqId)
    if (
      !pending ||
      pending.phase !== 'awaiting-challenge' ||
      pending.userId !== input.userId ||
      pending.relayHostId !== input.relayHostId
    ) {
      return Promise.reject(new RelayEnrollmentError('enrollment_expired'))
    }
    const session = this.deps.sessions.get(input)
    if (
      !session ||
      session.state !== 'active' ||
      !session.socket ||
      session.socket.readyState !== session.socket.OPEN
    ) {
      this.finishPendingEnrollment(pending, new RelayEnrollmentError('host_unavailable'))
      return Promise.reject(new RelayEnrollmentError('host_unavailable'))
    }
    clearTimeout(pending.timer)
    pending.phase = 'awaiting-approved'
    const { promise, resolve, reject } = Promise.withResolvers<EnrollApproved>()
    pending.resolve = (value) => resolve(value as EnrollApproved)
    pending.reject = reject
    pending.timer = setTimeout(() => {
      this.pendingEnrollments.delete(pending.reqId)
      reject(new RelayEnrollmentError('host_timeout'))
    }, timeoutMs)
    pending.timer.unref?.()
    try {
      sendFrame(session.socket, 'enroll-complete', {
        v: 1,
        reqId: request.reqId,
        proofB64: request.proofB64
      })
    } catch {
      clearTimeout(pending.timer)
      this.pendingEnrollments.delete(pending.reqId)
      reject(new RelayEnrollmentError('host_unavailable'))
    }
    return promise
  }

  private resolvePendingEnrollment(
    session: HostSession,
    message: Record<string, unknown>
  ): boolean {
    const reqId = typeof message.reqId === 'string' ? message.reqId : null
    if (!reqId) {
      return false
    }
    const pending = this.pendingEnrollments.get(reqId)
    if (!pending) {
      return false
    }
    if (pending.userId !== session.identity.sub || pending.relayHostId !== session.relayHostId) {
      return false
    }
    if (message.type === 'control-error') {
      const code = typeof message.code === 'string' ? message.code : 'host_error'
      this.finishPendingEnrollment(pending, mapHostControlError(code))
      return true
    }
    if (pending.phase === 'awaiting-challenge' && message.type === 'enroll-challenge') {
      const parsed = EnrollChallengeSchema.safeParse(message)
      if (!parsed.success || parsed.data.reqId !== reqId) {
        this.finishPendingEnrollment(pending, new RelayEnrollmentError('host_error'))
        return true
      }
      clearTimeout(pending.timer)
      pending.resolve(parsed.data)
      pending.timer = setTimeout(() => {
        this.pendingEnrollments.delete(reqId)
      }, ENROLLMENT_TTL_MS)
      pending.timer.unref?.()
      return true
    }
    if (pending.phase === 'awaiting-approved' && message.type === 'enroll-approved') {
      const parsed = EnrollApprovedSchema.safeParse(message)
      if (
        !parsed.success ||
        parsed.data.reqId !== reqId ||
        parsed.data.relayDeviceId !== pending.relayDeviceId
      ) {
        this.finishPendingEnrollment(pending, new RelayEnrollmentError('host_error'))
        return true
      }
      clearTimeout(pending.timer)
      this.pendingEnrollments.delete(reqId)
      pending.resolve(parsed.data)
      return true
    }
    return false
  }

  private rejectPendingEnrollmentsForKey(key: string): void {
    for (const pending of this.pendingEnrollments.values()) {
      if (`${pending.userId}\0${pending.relayHostId}` === key) {
        this.finishPendingEnrollment(pending, new RelayEnrollmentError('host_unavailable'))
      }
    }
  }

  private finishPendingEnrollment(pending: PendingEnrollment, error: Error): void {
    clearTimeout(pending.timer)
    this.pendingEnrollments.delete(pending.reqId)
    pending.reject(error)
  }
}
