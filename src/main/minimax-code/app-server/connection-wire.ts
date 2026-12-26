// Wire types, errors and payload helpers shared by the app-server connection and frame exchange.

import type { ManagedProviderProcess } from '../../provider-process/managed-provider-process'
import { MCODE_API_PREFIX, asRecord, asString } from './protocol'
import type { McodeDesktopAuthContext } from './desktop-auth'

export const MCODE_MAX_LINE_BYTES = 16 * 1024 * 1024
export const MCODE_MAX_QUEUED_WRITE_BYTES = 4 * MCODE_MAX_LINE_BYTES
export const MCODE_MAX_RESPONSE_BYTES = 32 * 1024 * 1024
export const MCODE_DEFAULT_REQUEST_TIMEOUT_MS = 60_000

export class McodeExitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'McodeExitError'
  }
}

export class McodeHttpError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
    message = status > 0 ? `${detail} (HTTP ${status})` : detail
  ) {
    super(message)
    this.name = 'McodeHttpError'
  }
}

export class McodeRpcError extends Error {
  constructor(
    message: string,
    readonly code: number | undefined,
    readonly data?: unknown
  ) {
    super(message)
    this.name = 'McodeRpcError'
  }
}

export type McodeConnectionOptions = {
  onExit?: (error: Error, context: { expected: boolean; exit: unknown }) => void
  onClose?: (error: Error) => void
  onDiagnostic?: (message: string) => void
  /** Runs over this managed process instead of spawning one (terminal daemon relay). */
  managed?: ManagedProviderProcess
  /** Frame-id prefix of a previous client kept so its spooled frames still match. */
  idPrefix?: string
  /** First JSON-RPC id floor from the relay attach; answers at or below it belong to an older client. */
  initialRpcId?: number
  /** Desktop-mode sign-in for an Orca-owned data directory; absent leaves the app-server's own. */
  authContext?: McodeDesktopAuthContext
  /** Rereads the desktop sign-in so an expired or rejected token can be pushed again. */
  refreshAuthContext?: () => Promise<McodeDesktopAuthContext | undefined>
}

export type McodeStreamCallbacks = {
  onStart?: (status: number, headers: Record<string, string> | undefined) => void
  onEvent?: (event: Record<string, unknown>) => void
}

export type McodeStreamHandle = {
  started: Promise<{ status: number; headers?: Record<string, string> }>
  done: Promise<{ status: number; headers?: Record<string, string>; text: string }>
  abort: (error?: Error) => void
}

export type McodeCallInput = {
  method: string
  path: string
  body?: unknown
  timeoutMs?: number | null
}

export type McodeFrameInput = McodeCallInput & { accept?: string } & McodeStreamCallbacks

export type McodeFrameEntry = {
  id: string
  method: string
  url: string
  acceptSse: boolean
  status?: number
  headers?: Record<string, string>
  startedSettled: boolean
  resolveStarted: (value: { status: number; headers?: Record<string, string> }) => void
  rejectStarted: (error: Error) => void
  resolveDone: (value: { status: number; headers?: Record<string, string>; text: string }) => void
  rejectDone: (error: Error) => void
  onEvent?: (event: Record<string, unknown>) => void
  onStart?: (status: number, headers: Record<string, string> | undefined) => void
  carry: string
  text: string
  pendingRaw: string
  bodyTooLarge: boolean
  timer?: ReturnType<typeof setTimeout>
}

export function frameUrl(path: string): string {
  return path.startsWith(MCODE_API_PREFIX)
    ? path
    : `${MCODE_API_PREFIX}${path.startsWith('/') ? path : `/${path}`}`
}

export function decodeChunk(payload: unknown): string {
  if (payload === undefined) {
    return ''
  }
  if (typeof payload === 'string') {
    return payload
  }
  const record = asRecord(payload)
  if (record?.encoding === 'base64' && typeof record.data === 'string') {
    return Buffer.from(record.data, 'base64').toString('utf8')
  }
  try {
    return JSON.stringify(payload)
  } catch {
    return ''
  }
}

export function errorDetail(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  const record = asRecord(value)
  const message = asString(record?.message) ?? asString(record?.detail)
  if (message) {
    return message
  }
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}
