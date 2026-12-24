// Tunneled HTTP request frames and SSE decoding for one app-server connection.

import { asRecord, asString, unwrapRuntimeEvent } from './protocol'
import {
  decodeChunk,
  errorDetail,
  frameUrl,
  MCODE_DEFAULT_REQUEST_TIMEOUT_MS,
  MCODE_MAX_RESPONSE_BYTES,
  McodeHttpError,
  type McodeCallInput,
  type McodeFrameEntry,
  type McodeFrameInput,
  type McodeStreamCallbacks,
  type McodeStreamHandle
} from './connection-wire'

export type McodeFrameExchangeDeps = {
  idPrefix: string
  sendTransport: (frame: Record<string, unknown>) => Promise<void>
  closedError: () => Error | undefined
}

export class McodeFrameExchange {
  private readonly inflight = new Map<string, McodeFrameEntry>()
  private nextFrameId = 0

  constructor(private readonly deps: McodeFrameExchangeDeps) {}

  async call(input: McodeCallInput): Promise<unknown> {
    const frame = this.openFrame({ ...input, accept: undefined })
    const [started, result] = await Promise.all([frame.started, frame.done])
    if (started.status < 200 || started.status >= 300) {
      throw new McodeHttpError(
        result.status,
        errorDetail(result.text) || `${input.method} ${input.path} failed`
      )
    }
    if (result.text.trim().length === 0) {
      return undefined
    }
    try {
      return JSON.parse(result.text)
    } catch {
      throw new McodeHttpError(result.status, 'MiniMax Code returned invalid JSON')
    }
  }

  openStream(input: McodeCallInput & McodeStreamCallbacks): McodeStreamHandle {
    return this.openFrame({ ...input, accept: 'text/event-stream' })
  }

  handleFrame(frame: Record<string, unknown>): void {
    const id = asString(frame.id)
    if (!id) {
      return
    }
    const entry = this.inflight.get(id)
    if (!entry) {
      return
    }
    const type = asString(frame.type)
    if (type === 'response-start') {
      const status = typeof frame.status === 'number' ? frame.status : 0
      const headers = this.readHeaders(frame.headers)
      entry.status = status
      entry.headers = headers
      if (!entry.startedSettled) {
        entry.startedSettled = true
        entry.resolveStarted({ status, ...(headers ? { headers } : {}) })
      }
      try {
        entry.onStart?.(status, headers)
      } catch (error) {
        this.rejectFrame(entry, error instanceof Error ? error : new Error(String(error)))
        return
      }
      if (entry.pendingRaw.length > 0) {
        const raw = entry.pendingRaw
        entry.pendingRaw = ''
        this.consumeFrameChunk(entry, raw)
      }
      return
    }
    if (type === 'stream-chunk') {
      const chunk = decodeChunk(frame.payload)
      if (!entry.startedSettled) {
        entry.pendingRaw += chunk
        if (Buffer.byteLength(entry.pendingRaw) > MCODE_MAX_RESPONSE_BYTES) {
          this.rejectFrame(entry, new McodeHttpError(0, 'MiniMax Code response exceeded the bound'))
        }
        return
      }
      this.consumeFrameChunk(entry, chunk)
      return
    }
    if (type === 'stream-done') {
      if (entry.acceptSse && entry.status === 200) {
        entry.carry += '\n'
        this.decodeSseLines(entry)
      }
      this.settleFrame(entry)
      return
    }
    if (type === 'stream-error') {
      const status = entry.status
      const detail = errorDetail(frame.error) || `${entry.method} ${entry.url} stream failed`
      this.rejectFrame(entry, new McodeHttpError(status ?? 0, detail))
    }
  }

  abortAll(error: Error): void {
    for (const entry of this.inflight.values()) {
      this.rejectFrame(entry, error)
    }
  }

  private openFrame(input: McodeFrameInput): McodeStreamHandle {
    const id = `orca-mcode-${this.deps.idPrefix}-${++this.nextFrameId}`
    let resolveStarted!: McodeFrameEntry['resolveStarted']
    let rejectStarted!: McodeFrameEntry['rejectStarted']
    let resolveDone!: McodeFrameEntry['resolveDone']
    let rejectDone!: McodeFrameEntry['rejectDone']
    const started = new Promise<{ status: number; headers?: Record<string, string> }>(
      (resolve, reject) => {
        resolveStarted = resolve
        rejectStarted = reject
      }
    )
    const done = new Promise<{ status: number; headers?: Record<string, string>; text: string }>(
      (resolve, reject) => {
        resolveDone = resolve
        rejectDone = reject
      }
    )
    const closedError = this.deps.closedError()
    if (closedError) {
      rejectStarted(closedError)
      rejectDone(closedError)
      return { started, done, abort: () => {} }
    }
    const entry: McodeFrameEntry = {
      id,
      method: input.method,
      url: frameUrl(input.path),
      acceptSse: input.accept === 'text/event-stream',
      startedSettled: false,
      resolveStarted,
      rejectStarted,
      resolveDone,
      rejectDone,
      ...(input.onEvent ? { onEvent: input.onEvent } : {}),
      ...(input.onStart ? { onStart: input.onStart } : {}),
      carry: '',
      text: '',
      pendingRaw: '',
      bodyTooLarge: false
    }
    const timeoutMs =
      input.timeoutMs === undefined ? MCODE_DEFAULT_REQUEST_TIMEOUT_MS : input.timeoutMs
    if (timeoutMs !== null) {
      entry.timer = setTimeout(() => {
        if (!this.inflight.has(id)) {
          return
        }
        this.inflight.delete(id)
        const error = new McodeHttpError(
          0,
          `MiniMax Code did not answer ${input.method} ${input.path} in time`
        )
        this.rejectFrame(entry, error)
      }, timeoutMs)
      entry.timer.unref()
    }
    this.inflight.set(id, entry)
    const headers: Record<string, string> = {}
    if (input.body !== undefined) {
      headers['content-type'] = 'application/json'
    }
    if (input.accept) {
      headers.accept = input.accept
    }
    const frame = {
      type: 'request',
      id,
      method: input.method,
      url: entry.url,
      headers,
      ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) })
    }
    this.deps.sendTransport(frame).catch((error: unknown) => {
      this.rejectFrame(entry, error instanceof Error ? error : new Error(String(error)))
    })
    return {
      started,
      done,
      abort: (error = new McodeHttpError(0, 'MiniMax Code request aborted')) => {
        this.rejectFrame(entry, error)
      }
    }
  }

  private consumeFrameChunk(entry: McodeFrameEntry, chunk: string): void {
    if (chunk.length === 0) {
      return
    }
    if (entry.acceptSse && entry.status === 200) {
      entry.carry += chunk
      if (entry.carry.length > MCODE_MAX_RESPONSE_BYTES) {
        entry.carry = ''
        this.rejectFrame(
          entry,
          new McodeHttpError(200, 'MiniMax Code event stream exceeded the bound')
        )
        return
      }
      this.decodeSseLines(entry)
      return
    }
    entry.text += chunk
    if (Buffer.byteLength(entry.text) > MCODE_MAX_RESPONSE_BYTES) {
      entry.bodyTooLarge = true
      this.rejectFrame(
        entry,
        new McodeHttpError(entry.status ?? 0, 'MiniMax Code response exceeded the bound')
      )
    }
  }

  private decodeSseLines(entry: McodeFrameEntry): void {
    const lines = entry.carry.split('\n')
    entry.carry = lines.pop() ?? ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) {
        continue
      }
      const payload = trimmed.slice(5).trim()
      if (payload.length === 0 || payload === '[DONE]') {
        continue
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(payload)
      } catch {
        continue
      }
      const record = asRecord(parsed)
      if (!record) {
        continue
      }
      const event = unwrapRuntimeEvent(record)
      if (!event) {
        continue
      }
      try {
        entry.onEvent?.(event)
      } catch (error) {
        this.rejectFrame(entry, error instanceof Error ? error : new Error(String(error)))
        return
      }
    }
  }

  private readHeaders(value: unknown): Record<string, string> | undefined {
    const record = asRecord(value)
    if (!record) {
      return undefined
    }
    const headers: Record<string, string> = {}
    for (const [key, entry] of Object.entries(record)) {
      if (typeof entry === 'string') {
        headers[key] = entry
      }
    }
    return headers
  }

  private settleFrame(entry: McodeFrameEntry): void {
    if (!this.inflight.delete(entry.id)) {
      return
    }
    clearTimeout(entry.timer)
    const value = {
      status: entry.status ?? 0,
      ...(entry.headers ? { headers: entry.headers } : {}),
      text: entry.text
    }
    if (!entry.startedSettled) {
      entry.startedSettled = true
      entry.resolveStarted({
        status: value.status,
        ...(entry.headers ? { headers: entry.headers } : {})
      })
    }
    entry.resolveDone(value)
  }

  private rejectFrame(entry: McodeFrameEntry, error: Error): void {
    this.inflight.delete(entry.id)
    clearTimeout(entry.timer)
    if (!entry.startedSettled) {
      entry.startedSettled = true
      entry.rejectStarted(error)
    }
    entry.rejectDone(error)
  }
}
