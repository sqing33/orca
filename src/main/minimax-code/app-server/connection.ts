// Drives `mcode app-server --stdio`: process lifetime, JSON-RPC channel and tunneled HTTP frames.

import { randomBytes } from 'node:crypto'
import type { ProviderProcessTree } from '../../provider-process/provider-process-close'
import { ProviderStdioWriteQueue } from '../../provider-process/provider-stdio-write-queue'
import { countedRelayRecords } from '../../provider-relay/relayed-provider-consumption'
import {
  spawnManagedProviderProcess,
  type ManagedProviderProcess
} from '../../provider-process/managed-provider-process'
import { createClaudeChildTreeReaper } from '../../claude/child-process/claude-agent-sdk-exit-proof'
import { awaitProviderChildSpawn } from '../../provider-process/provider-child'
import { afterProviderOutputDrains } from '../../provider-process/provider-exit-output-drain'
import { withProviderSpawnAbsence } from '../../provider-process/provider-executable-missing'
import {
  providerExitStatusText,
  withLostProviderOutcome
} from '../../provider-process/provider-process-exit-status'
import type { ProviderProcessCloseResult } from '../../provider-process/provider-process-close'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import {
  providerDiagnostic,
  withProviderDiagnostic
} from '../../../shared/agent-session/failures/agent-session-failure'
import {
  createIncrementalNdjsonFramer,
  encodeNdjson
} from '../../../shared/json-stream/main-process-ndjson-framer'
import type { McodeDesktopAuthContext } from './desktop-auth'
import { isMcodeDesktopAuthExpired } from './desktop-auth'
import { MCODE_TRANSPORT_METHOD, type McodeInitializeResult } from './protocol'
import { McodeFrameExchange } from './connection-frames'
import { McodeRpcChannel } from './connection-rpc'
import {
  MCODE_MAX_LINE_BYTES,
  MCODE_MAX_QUEUED_WRITE_BYTES,
  McodeExitError,
  McodeHttpError,
  type McodeCallInput,
  type McodeConnectionOptions,
  type McodeStreamCallbacks,
  type McodeStreamHandle
} from './connection-wire'

export {
  McodeExitError,
  McodeHttpError,
  McodeRpcError,
  type McodeCallInput,
  type McodeConnectionOptions,
  type McodeStreamCallbacks,
  type McodeStreamHandle
} from './connection-wire'

export class McodeConnection {
  private readonly managed: ManagedProviderProcess
  private readonly tree: ProviderProcessTree | undefined
  private readonly writer: ProviderStdioWriteQueue
  private readonly framer: ReturnType<typeof createIncrementalNdjsonFramer>
  private readonly exchange: McodeFrameExchange
  private readonly rpc: McodeRpcChannel
  private terminalError?: Error
  private closing = false
  private detachOutputDrain?: () => void
  private authContext?: McodeDesktopAuthContext

  constructor(
    launch: ProviderProcessLaunch,
    private readonly options: McodeConnectionOptions = {}
  ) {
    this.managed =
      options.managed ?? spawnManagedProviderProcess(launch, { site: 'minimax-code-app-server' })
    this.tree = options.managed
      ? undefined
      : createClaudeChildTreeReaper(this.managed.child, {
          site: 'minimax-code-app-server-child-close',
          exited: () => this.managed.rootVerdict === 'exited',
          supervised: this.managed.supervised
        })
    this.writer = new ProviderStdioWriteQueue(
      this.managed.child.stdin,
      MCODE_MAX_QUEUED_WRITE_BYTES,
      (error) => this.fail(error),
      {
        capacity: () => new Error('MiniMax Code RPC write queue capacity exceeded'),
        closed: () => new Error('MiniMax Code RPC output is not writable')
      }
    )
    this.exchange = new McodeFrameExchange({
      idPrefix: options.idPrefix ?? randomBytes(6).toString('hex'),
      sendTransport: (frame) => this.rpc.notify(MCODE_TRANSPORT_METHOD, { frame }),
      closedError: () => this.terminalError
    })
    this.rpc = new McodeRpcChannel({
      writeLine: (message) => this.writeLine(message),
      handleTransportFrame: (frame) => this.exchange.handleFrame(frame),
      closedError: () => this.terminalError,
      diagnose: (message) => this.diagnose(message),
      ...(options.initialRpcId !== undefined ? { initialRpcId: options.initialRpcId } : {})
    })
    const stdout = this.managed.child.stdout
    const counted = countedRelayRecords(
      stdout,
      (record) => this.rpc.dispatch(record),
      (rejected) => {
        if (rejected.kind === 'line-too-long') {
          this.diagnose(`Ignored oversized MiniMax Code line (${rejected.observedBytes} bytes)`)
          this.exchange.abortAll(
            new McodeHttpError(0, 'MiniMax Code response exceeded the line bound')
          )
        } else {
          this.diagnose('Ignored non-JSON MiniMax Code output')
        }
      }
    )
    this.framer = createIncrementalNdjsonFramer(counted.onRecord, counted.onRejected, {
      maxLineBytes: MCODE_MAX_LINE_BYTES
    })
    stdout.setEncoding('utf8')
    stdout.on('data', this.onStdoutData)
    stdout.on('error', this.onStdoutError)
    this.managed.onExit((exit) => {
      const error = withProviderSpawnAbsence(
        withProviderDiagnostic(
          new McodeExitError(
            exit.processless
              ? 'MiniMax Code app-server could not start'
              : `MiniMax Code app-server exited ${providerExitStatusText(exit)}`
          ),
          providerDiagnostic(this.managed.stderrTail(), 'person')
        ),
        this.managed.spawnAbsence
      )
      withLostProviderOutcome(error, exit)
      const finish = (): void => {
        this.detachOutputDrain = undefined
        this.finishProcess(error, exit)
      }
      if (this.closing || exit.processless || this.closed) {
        finish()
      } else {
        this.detachOutputDrain = afterProviderOutputDrains(stdout, finish, this.managed.child)
      }
    })
  }

  get pid(): number | undefined {
    return this.managed.child.pid
  }

  get spawned(): Promise<void> {
    return awaitProviderChildSpawn(this.managed.child)
  }

  get closed(): boolean {
    return this.terminalError !== undefined
  }

  get rootVerdict(): ManagedProviderProcess['rootVerdict'] {
    return this.managed.rootVerdict
  }

  get processless(): boolean {
    return this.managed.processless
  }

  get spawnAbsence(): ManagedProviderProcess['spawnAbsence'] {
    return this.managed.spawnAbsence
  }

  get outcomeLost(): boolean {
    return this.managed.child.outcomeLost === true
  }

  get lastCloseResult(): ProviderProcessCloseResult | null {
    return this.managed.lastCloseResult
  }

  onExit(listener: (requested?: boolean) => void): void {
    this.managed.onExit(() => listener(this.closing))
  }

  async initialize(): Promise<McodeInitializeResult> {
    const result = await this.rpc.initialize()
    if (this.options.authContext) {
      this.authContext = this.options.authContext
      await this.notify('runtime/authContext', { context: this.authContext })
    }
    return result
  }

  /** Desktop chats only: reread the sign-in and push a newer token the app-server has not seen. */
  async refreshDesktopAuth(): Promise<'refreshed' | 'current' | 'expired' | 'inactive'> {
    if (!this.options.authContext) {
      return 'inactive'
    }
    const next = await this.options.refreshAuthContext?.().catch(() => undefined)
    if (!next || isMcodeDesktopAuthExpired(next)) {
      return 'expired'
    }
    if (
      this.authContext?.accessToken === next.accessToken &&
      this.authContext.expiresAtMs === next.expiresAtMs
    ) {
      return 'current'
    }
    await this.notify('runtime/authContext', { context: next })
    this.authContext = next
    return 'refreshed'
  }

  get initializeResult(): McodeInitializeResult | undefined {
    return this.rpc.initializeResult
  }

  request(
    method: string,
    params: Record<string, unknown>,
    options: { timeoutMs?: number | null } = {}
  ): Promise<unknown> {
    return this.rpc.request(method, params, options)
  }

  notify(method: string, params: Record<string, unknown>): Promise<void> {
    return this.rpc.notify(method, params)
  }

  call(input: McodeCallInput): Promise<unknown> {
    return this.exchange.call(input)
  }

  openStream(input: McodeCallInput & McodeStreamCallbacks): McodeStreamHandle {
    return this.exchange.openStream(input)
  }

  close(
    error: Error = new McodeExitError('MiniMax Code connection closed')
  ): Promise<ProviderProcessCloseResult> {
    this.closing = true
    this.detachOutputDrain?.()
    this.detachOutputDrain = undefined
    this.rpc.abort(error)
    this.exchange.abortAll(error)
    return this.managed.close(this.tree)
  }

  /** Stops this client's local reading and pending calls without touching a kept managed process. */
  detachLocal(error: Error = new McodeExitError('MiniMax Code connection handed off')): void {
    this.closing = true
    this.terminalError ??= error
    this.detachOutputDrain?.()
    this.detachOutputDrain = undefined
    const stdout = this.managed.child.stdout
    stdout.removeListener('data', this.onStdoutData)
    stdout.removeListener('error', this.onStdoutError)
    this.framer.reset()
    this.writer.close(error)
    this.rpc.abort(error)
    this.exchange.abortAll(error)
  }

  pauseReading(): void {
    this.managed.child.stdout.pause()
  }

  resumeReading(): void {
    if (!this.closed) {
      this.managed.child.stdout.resume()
    }
  }

  private writeLine(message: unknown): Promise<void> {
    if (this.terminalError) {
      return Promise.reject(this.terminalError)
    }
    let line: string
    try {
      line = encodeNdjson(message, MCODE_MAX_LINE_BYTES)
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
    return this.writer.write(line)
  }

  private onStdoutData = (chunk: string): void => {
    try {
      this.framer.feed(chunk)
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)))
    }
  }

  private onStdoutError = (error: Error): void => this.fail(error)

  private fail(error: Error): void {
    this.finishProcess(error, undefined)
  }

  private finishProcess(error: Error, exit: unknown): void {
    if (this.terminalError) {
      return
    }
    this.terminalError = error
    this.managed.child.stdout.removeListener('data', this.onStdoutData)
    this.managed.child.stdout.removeListener('error', this.onStdoutError)
    this.framer.reset()
    this.writer.close(error)
    this.rpc.abort(error)
    this.exchange.abortAll(error)
    try {
      this.options.onClose?.(error)
    } catch {
      this.diagnose('MiniMax Code close observer failed')
    }
    try {
      this.options.onExit?.(error, { expected: this.closing, exit })
    } catch {
      this.diagnose('MiniMax Code exit observer failed')
    }
  }

  private diagnose(message: string): void {
    try {
      this.options.onDiagnostic?.(message)
    } catch {
      /* Diagnostics cannot break the transport. */
    }
  }
}

export type McodeRequester = Pick<McodeConnection, 'call'>
