// Reads MiniMax Code global events: how a background task's wake-up turn is noticed without an Orca send.

import { asRecord, asString, decodeJsonText } from '../app-server/protocol'

export type McodeGlobalEvent = {
  type: string
  sessionId: string
  at: number
  turnId?: string
  source?: string
  taskId?: string
}

export function readMcodeGlobalEvent(
  record: Record<string, unknown>
): McodeGlobalEvent | undefined {
  if (asString(record.kind) !== 'event') {
    return undefined
  }
  const type = asString(record.type)
  if (!type) {
    return undefined
  }
  const payload = asRecord(decodeJsonText(record.payloadJson ?? record.payload_json))
  if (!payload) {
    return undefined
  }
  const sessionId = asString(payload.sessionId) ?? asString(payload.session_id)
  if (!sessionId) {
    return undefined
  }
  const turnId = asString(payload.turnId) ?? asString(payload.turn_id)
  const source = asString(payload.source)
  const taskId = asString(payload.taskId) ?? asString(payload.task_id)
  return {
    type,
    sessionId,
    at: typeof record.timestamp === 'number' ? record.timestamp : Date.now(),
    ...(turnId ? { turnId } : {}),
    ...(source ? { source } : {}),
    ...(taskId ? { taskId } : {})
  }
}

/** A resume stream frame that proves a provider turn exists (not a bare ping). */
export function hasMcodeProviderTurnContent(record: Record<string, unknown>): boolean {
  if (typeof record.type === 'string') {
    return record.type === 'session_status'
  }
  return record.type === 2 || record.type === 3 || record.type === 5 || record.type === 6
}
