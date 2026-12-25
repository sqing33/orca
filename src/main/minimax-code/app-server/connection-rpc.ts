// JSON-RPC request/notification channel for one `mcode app-server` process.

import {
  MCODE_PROTOCOL_VERSION,
  MCODE_TRANSPORT_METHOD,
  MCODE_TRANSPORT_PROTOCOL_VERSION,
  McodeInitializeSchema,
  asRecord,
  asString,
  type McodeInitializeResult
} from './protocol'
import { MCODE_DEFAULT_REQUEST_TIMEOUT_MS, McodeRpcError } from './connection-wire'

type PendingRpc = {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer?: ReturnType<typeof setTimeout>
}

export type McodeRpcChannelDeps = {
  writeLine: (message: unknown) => Promise<void>
  handleTransportFrame: (frame: Record<string, unknown>) => void
  closedError: () => Error | undefined
  diagnose: (message: string) => void
  initialRpcId?: number
}

export class McodeRpcChannel {
  private readonly pendingRpc = new Map<string | number, PendingRpc>()
  private nextRpcId: number
  private initialized?: McodeInitializeResult

  constructor(private readonly deps: McodeRpcChannelDeps) {
    this.nextRpcId = deps.initialRpcId ?? 0
  }

  get initializeResult(): McodeInitializeResult | undefined {
    return this.initialized
  }

  async initialize(): Promise<McodeInitializeResult> {
    const raw = await this.request(
      'initialize',
      {
        protocolVersion: MCODE_PROTOCOL_VERSION,
        clientInfo: { name: 'orca', title: 'Orca', version: '1' },
        capabilities: {
          desktopService: { transportProtocolVersion: MCODE_TRANSPORT_PROTOCOL_VERSION }
        }
      },
      { timeoutMs: MCODE_DEFAULT_REQUEST_TIMEOUT_MS }
    )
    const parsed = McodeInitializeSchema.safeParse(raw)
    if (!parsed.success) {
      throw new Error('The MiniMax Code app-server returned an unreadable handshake')
    }
    const transport = parsed.data.capabilities?.desktopService?.transportProtocolVersion
    if (transport !== undefined && transport !== MCODE_TRANSPORT_PROTOCOL_VERSION) {
      throw new Error(`Unsupported MiniMax Code transport protocol ${transport}`)
    }
    this.initialized = parsed.data
    await this.notify('initialized', {})
    return parsed.data
  }

  request(
    method: string,
    params: Record<string, unknown>,
    options: { timeoutMs?: number | null } = {}
  ): Promise<unknown> {
    const terminalError = this.deps.closedError()
    if (terminalError) {
      return Promise.reject(terminalError)
    }
    const id = ++this.nextRpcId
    const timeoutMs =
      options.timeoutMs === undefined ? MCODE_DEFAULT_REQUEST_TIMEOUT_MS : options.timeoutMs
    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs === null
          ? undefined
          : setTimeout(() => {
              this.pendingRpc.delete(id)
              reject(new Error(`MiniMax Code did not answer ${method} in time`))
            }, timeoutMs)
      timer?.unref()
      this.pendingRpc.set(id, { method, resolve, reject, timer })
      this.deps.writeLine({ jsonrpc: '2.0', id, method, params }).catch((error: unknown) => {
        const pending = this.pendingRpc.get(id)
        if (!pending || this.deps.closedError()) {
          return
        }
        this.pendingRpc.delete(id)
        clearTimeout(pending.timer)
        pending.reject(error instanceof Error ? error : new Error(String(error)))
      })
    })
  }

  notify(method: string, params: Record<string, unknown>): Promise<void> {
    return this.deps.writeLine({ jsonrpc: '2.0', method, params })
  }

  dispatch(value: unknown): void {
    if (this.deps.closedError()) {
      return
    }
    const record = asRecord(value)
    if (!record) {
      this.deps.diagnose('Ignored invalid MiniMax Code RPC record')
      return
    }
    const id = record.id
    if ((typeof id === 'number' || typeof id === 'string') && this.pendingRpc.has(id)) {
      const pending = this.pendingRpc.get(id)!
      this.pendingRpc.delete(id)
      clearTimeout(pending.timer)
      const error = asRecord(record.error)
      if (error) {
        pending.reject(
          new McodeRpcError(
            asString(error.message) ?? `${pending.method} failed`,
            typeof error.code === 'number' ? error.code : undefined,
            error.data
          )
        )
      } else {
        pending.resolve(record.result)
      }
      return
    }
    const method = asString(record.method)
    if (!method) {
      if (
        this.deps.initialRpcId !== undefined &&
        typeof id === 'number' &&
        id <= this.deps.initialRpcId
      ) {
        return
      }
      this.deps.diagnose('Ignored MiniMax Code response with no pending caller')
      return
    }
    if (method === MCODE_TRANSPORT_METHOD) {
      const params = asRecord(record.params)
      const frame = asRecord(params?.frame)
      if (frame) {
        this.deps.handleTransportFrame(frame)
      }
      return
    }
    if (id !== undefined) {
      this.deps
        .writeLine({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32601,
            message: 'Orca does not serve MiniMax Code app-server requests.'
          }
        })
        .catch(() => {})
    }
  }

  abort(error: Error): void {
    for (const pending of this.pendingRpc.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pendingRpc.clear()
  }
}
