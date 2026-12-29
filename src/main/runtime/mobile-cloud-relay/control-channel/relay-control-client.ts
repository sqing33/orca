import type { RelayControlClientOptions } from './relay-control-client-options'
import type { default as WebSocket, RawData } from 'ws'
import { MOBILE_RELAY_CLOSE_CODE } from '#shared/remote-runtime/relay/mobile-relay-close-codes'
import type { RelayHostCloseReason } from '#shared/remote-runtime/relay/relay-host-close-reason'
import {
  RelayHostInfoMessageSchema,
  parseRelayControlMessage,
  type RelayDeviceCredentialInstalledMessage,
  type RelayDeviceCredentialInstallStatusResultMessage,
  type RelayDeviceResumeConfirmedMessage,
  type RelayHostHelloAckMessage,
  type RelayHostInfoMessage,
  type RelayInviteCreatedMessage
} from './relay-control-protocol'
import { RelayControlRequests } from './relay-control-requests'
import type { DeviceCredentialInstallAuthorization } from './relay-control-requests'
import {
  createControlInvite,
  confirmControlResume,
  installControlCredential,
  readControlCredentialInstallStatus,
  revokeControlDevice
} from './relay-control-client-credentials'
import { RelayControlEnrollment } from './relay-control-client-enrollment'
import {
  dispatchActiveRelayControlMessage,
  isRelayControlLive,
  readRelayControlError,
  sendRelayControlPayload,
  sendRelayHostHello,
  type RelayControlState
} from './relay-control-client-dispatch'
import { handleRelayProofMessage } from './relay-control-client-proof'
import { RelayControlLiveness } from './relay-control-liveness'
import { closeRelayControlSocket } from './relay-control-socket-close'
import { createRelayControlSocket } from './relay-control-socket-factory'
import { controlWebSocketUrl } from './relay-control-url'

const RELAY_CONTROL_CONNECT_DEADLINE_MS = 15_000

/** The relay closed the control before it became active. */
export class RelayControlClosedError extends Error {
  constructor(
    readonly closeCode: number,
    message: string
  ) {
    super(message)
  }
}

export class RelayControlClient {
  private readonly relayOrigin: string
  private readonly controlUrl: string
  private readonly createSocket: NonNullable<RelayControlClientOptions['createSocket']>
  private readonly liveness: RelayControlLiveness
  private readonly requests: RelayControlRequests
  private readonly enrollment: RelayControlEnrollment
  private socket: WebSocket | null = null
  private state: RelayControlState = 'idle'
  private renewedWhileConnecting: string | null = null
  private connectResolve: ((ack: RelayHostHelloAckMessage) => void) | null = null
  private connectReject: ((error: Error) => void) | null = null
  private connectTimer: ReturnType<typeof setTimeout> | null = null
  private controlErrorCode: string | null = null
  // How far a failed connect got; phones see every one of these only as 4404.
  private handshakePhase: 'opening' | 'awaiting-challenge' | 'awaiting-ack' = 'opening'

  constructor(private readonly options: RelayControlClientOptions) {
    const endpoint = controlWebSocketUrl(options.cellUrl)
    this.relayOrigin = endpoint.origin
    this.controlUrl = endpoint.url
    this.liveness = new RelayControlLiveness({
      cellUrl: this.relayOrigin,
      ping: () => this.socket?.ping(),
      send: (frame) => this.socket?.send(frame),
      isLive: () => this.isLive(),
      terminate: () => this.socket?.terminate(),
      random: options.livenessRandom,
      onStall: options.onStall
    })
    this.requests = new RelayControlRequests(options.onPendingChanged, (timeout) =>
      this.liveness.noteRequestTimeout(timeout)
    )
    this.enrollment = new RelayControlEnrollment(
      options,
      () => this.socket !== null && (this.state === 'active' || this.state === 'draining'),
      (payload) => this.sendActive(payload)
    )
    this.createSocket = options.createSocket ?? createRelayControlSocket
  }

  connect(): Promise<RelayHostHelloAckMessage> {
    if (this.state !== 'idle') {
      return Promise.reject(new Error('relay_control_already_started'))
    }
    this.state = 'opening'
    const socket = this.createSocket(this.controlUrl, this.options.relayJwt)
    this.socket = socket
    socket.once('open', () => this.sendHostHello())
    socket.on('pong', () => this.liveness.notePong())
    socket.on('message', (raw, isBinary) => {
      this.liveness.noteInbound()
      if (isBinary) {
        this.failProtocol('binary control message')
        return
      }
      this.handleMessage(raw)
    })
    socket.once('error', (error) => {
      if (this.state === 'opening' || this.state === 'proving') {
        this.logConnectFailure('error')
        this.connectReject?.(error)
        this.clearConnectPromise()
      }
    })
    socket.once('close', (code) => this.handleClose(code))
    // Arm with the socket to bound both opening/proving; a handshakeTimeout would duplicate opening's deadline.
    this.connectTimer = setTimeout(
      () => this.expireConnect(),
      this.options.connectDeadlineMs ?? RELAY_CONTROL_CONNECT_DEADLINE_MS
    )
    this.connectTimer.unref()
    return new Promise((resolve, reject) => {
      this.connectResolve = resolve
      this.connectReject = reject
    })
  }

  get pendingRequestCount(): number {
    return this.requests.size
  }

  isLive(): boolean {
    return isRelayControlLive(this.state, this.socket)
  }

  // A renewal that lands while this control is still connecting cannot be sent yet. Its hello
  // carried the older token, so it is sent on activation; otherwise the relay closes the control
  // with 4401 when that older token expires.
  refreshAuthorization(relayJwt: string): void {
    if (this.state === 'idle' || this.state === 'opening' || this.state === 'proving') {
      this.renewedWhileConnecting = relayJwt
      return
    }
    this.sendActive({ type: 'auth-refresh', relayJwt })
  }

  createInvite(relayDeviceId: string, reqId?: string): Promise<RelayInviteCreatedMessage> {
    return createControlInvite(
      this.requests,
      (payload) => this.sendActive(payload),
      relayDeviceId,
      reqId
    )
  }

  revokeDevice(relayDeviceId: string, reqId?: string): Promise<void> {
    return revokeControlDevice(
      this.requests,
      (payload) => this.sendActive(payload),
      relayDeviceId,
      reqId
    )
  }

  installCredential(input: {
    reqId: string
    relayDeviceId: string
    newResumeTokenHash: string
    expectedCurrentHash?: string
    authorization: DeviceCredentialInstallAuthorization
  }): Promise<RelayDeviceCredentialInstalledMessage> {
    return installControlCredential(this.requests, (payload) => this.sendActive(payload), input)
  }

  credentialInstallStatus(
    relayDeviceId: string,
    reqId: string
  ): Promise<RelayDeviceCredentialInstallStatusResultMessage> {
    return readControlCredentialInstallStatus(
      this.requests,
      (payload) => this.sendActive(payload),
      relayDeviceId,
      reqId
    )
  }

  confirmResume(basisConnId: string, reqId: string): Promise<RelayDeviceResumeConfirmedMessage> {
    return confirmControlResume(
      this.requests,
      (payload) => this.sendActive(payload),
      basisConnId,
      reqId
    )
  }

  sendHostInfo(info: RelayHostInfoMessage): void {
    const parsed = RelayHostInfoMessageSchema.parse(info)
    this.sendActive(parsed)
  }

  closeNow(hostCloseReason?: RelayHostCloseReason): void {
    const wasConnecting = this.state === 'opening' || this.state === 'proving'
    this.state = 'closed'
    this.liveness.stop()
    if (wasConnecting) {
      this.connectReject?.(new Error('relay_control_closed'))
      this.clearConnectPromise()
    }
    this.requests.rejectAll(new Error('relay_control_closed'))
    const socket = this.socket
    this.socket = null
    closeRelayControlSocket(socket, hostCloseReason)
  }

  private sendHostHello(): void {
    if (!this.socket || this.state !== 'opening') {
      return
    }
    this.state = 'proving'
    this.handshakePhase = 'awaiting-challenge'
    sendRelayHostHello(this.socket, this.options)
  }

  private handleMessage(raw: RawData): void {
    const message = parseRelayControlMessage(raw)
    if (!message) {
      this.failProtocol('invalid control JSON')
      return
    }
    const controlError = readRelayControlError(message, (m) => this.requests.resolveMessage(m))
    // Control errors in proving must retain their cause instead of becoming credential failure 4401.
    if (controlError.handled) {
      if (controlError.code) {
        this.controlErrorCode = controlError.code
        console.warn(`[relay] control-error code=${this.controlErrorCode} state=${this.state}`)
      }
      return
    }
    if (this.state === 'proving') {
      this.handleProofMessage(message)
      return
    }
    if (this.state !== 'active' && this.state !== 'draining') {
      this.failProtocol('control message before activation')
      return
    }
    if (this.liveness.handleLivenessMessage(message)) {
      return
    }
    dispatchActiveRelayControlMessage({
      message,
      options: this.options,
      requests: this.requests,
      enrollment: this.enrollment,
      setDraining: () => {
        this.state = 'draining'
      }
    })
  }

  private handleProofMessage(message: Record<string, unknown>): void {
    handleRelayProofMessage({
      message,
      options: this.options,
      relayOrigin: this.relayOrigin,
      socket: () => this.socket,
      onFailure: (reason) => this.failProtocol(reason),
      onClose: () => this.closeNow(),
      onChallengeAck: () => {
        this.handshakePhase = 'awaiting-ack'
      },
      accept: (ack) => {
        this.state = 'active'
        this.liveness.start()
        this.connectResolve?.(ack)
        this.clearConnectPromise()
        if (this.renewedWhileConnecting) {
          this.sendActive({ type: 'auth-refresh', relayJwt: this.renewedWhileConnecting })
          this.renewedWhileConnecting = null
        }
      }
    })
  }

  private sendActive(payload: object): void {
    sendRelayControlPayload(this.socket, this.state, payload)
  }

  private failProtocol(reason: string | Error): void {
    this.connectReject?.(reason instanceof Error ? reason : new Error(reason))
    this.clearConnectPromise()
    this.socket?.close(MOBILE_RELAY_CLOSE_CODE.BAD_OUTER_CREDENTIAL, String(reason))
  }

  private handleClose(code: number): void {
    const wasConnecting = this.state === 'opening' || this.state === 'proving'
    this.state = 'closed'
    this.liveness.stop()
    if (wasConnecting) {
      this.logConnectFailure(`closed_${code}`)
      this.connectReject?.(
        new RelayControlClosedError(
          code,
          this.controlErrorCode
            ? `relay_control_error_${this.controlErrorCode}`
            : `relay_control_closed_${code}`
        )
      )
      this.clearConnectPromise()
    }
    this.requests.rejectAll(new Error(`relay_control_closed_${code}`))
    this.options.onClose(code)
  }

  private expireConnect(): void {
    if (this.state !== 'opening' && this.state !== 'proving') {
      return
    }
    this.logConnectFailure('timeout')
    this.connectReject?.(new Error('relay_control_connect_timeout'))
    this.clearConnectPromise()
    this.socket?.terminate()
  }

  private logConnectFailure(cause: string): void {
    if (this.connectReject) {
      console.warn(`[relay] control connect failed phase=${this.handshakePhase} cause=${cause}`)
    }
  }

  private clearConnectPromise(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer)
      this.connectTimer = null
    }
    this.connectResolve = null
    this.connectReject = null
  }
}
