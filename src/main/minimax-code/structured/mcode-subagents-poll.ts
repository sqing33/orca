// Transport helpers for MiniMax Code child sessions: message pages, status, stop and transcript facts.

import { asInt, asRecord, asString, type McodeRecord } from '../app-server/protocol'
import {
  McodeSessionMessagesSchema,
  type McodeSessionMessage
} from '../app-server/subagent-protocol'
import { mcodeToolInput, mcodeToolStatus } from './mcode-structured-events-tools'
import {
  MCODE_MESSAGE_KIND_SYSTEM,
  MCODE_POLL_MAX_PAGES,
  MCODE_POLL_PAGE_SIZE,
  MCODE_POLL_TIMEOUT_MS,
  MCODE_TOOL_STATUS_PREPARING,
  boundedMcodeLastMessage,
  mcodeErrorStatus,
  mcodeToolCallState,
  type McodeChild,
  type McodeSubagentsConnection
} from './mcode-subagents-types'
import { deriveToolInputPreview } from '../../../shared/agent-hook-listener/tool-input-preview'
import type { AgentChildWorkOperation } from '../../../shared/agent-status/child-work/agent-status-child-work'

export function fetchMcodeChildMessages(
  connection: McodeSubagentsConnection,
  childId: string
): Promise<readonly McodeSessionMessage[] | undefined> {
  return fetchMcodeSessionMessages(connection, childId, MCODE_POLL_MAX_PAGES)
}

export function fetchMcodeParentMessages(
  connection: McodeSubagentsConnection,
  parentId: string,
  maxPages = 2
): Promise<readonly McodeSessionMessage[] | undefined> {
  return fetchMcodeSessionMessages(connection, parentId, maxPages).catch(() => undefined)
}

export async function fetchMcodeTaskDetail(
  connection: McodeSubagentsConnection,
  parentId: string,
  taskId: string
): Promise<McodeRecord | undefined> {
  try {
    const raw = await connection.call({
      method: 'GET',
      path: `/session/${encodeURIComponent(parentId)}/background-tasks/${encodeURIComponent(taskId)}`,
      timeoutMs: MCODE_POLL_TIMEOUT_MS
    })
    return asRecord(asRecord(raw)?.task)
  } catch {
    return undefined
  }
}

async function fetchMcodeSessionMessages(
  connection: McodeSubagentsConnection,
  sessionId: string,
  maxPages: number
): Promise<readonly McodeSessionMessage[] | undefined> {
  let before: string | undefined
  let messages: McodeSessionMessage[] = []
  for (let page = 0; page < maxPages; page += 1) {
    const query = `limit=${MCODE_POLL_PAGE_SIZE}${before ? `&before=${encodeURIComponent(before)}` : ''}`
    const raw = await connection.call({
      method: 'GET',
      path: `/session/${encodeURIComponent(sessionId)}/message?${query}`,
      timeoutMs: MCODE_POLL_TIMEOUT_MS
    })
    const parsed = McodeSessionMessagesSchema.safeParse(raw)
    if (!parsed.success) {
      return page === 0 ? undefined : messages
    }
    messages = [...parsed.data.messages, ...messages]
    const record = asRecord(raw)
    const hasMore = record?.has_more === true || record?.hasMore === true
    const cursor = asString(record?.next_cursor) ?? asString(record?.nextCursor)
    if (!hasMore || !cursor || cursor === before) {
      break
    }
    before = cursor
  }
  return messages
}

/** SessionInfoView status_type: 0 idle, 1 started, 2 error, 3 abort. */
export async function fetchMcodeChildStatus(
  connection: McodeSubagentsConnection,
  childId: string
): Promise<number | undefined> {
  const raw = await connection.call({
    method: 'GET',
    path: `/session/${encodeURIComponent(childId)}`,
    timeoutMs: MCODE_POLL_TIMEOUT_MS
  })
  const status = asRecord(asRecord(asRecord(raw)?.session)?.status)
  const value = status?.status_type ?? status?.statusType ?? status?.type
  return asInt(typeof value === 'string' ? Number(value) : value)
}

export async function requestMcodeChildStop(
  connection: McodeSubagentsConnection,
  parentId: string,
  child: McodeChild
): Promise<void> {
  if (child.taskId && parentId) {
    try {
      await connection.call({
        method: 'POST',
        path: `/session/${encodeURIComponent(parentId)}/background-tasks/${encodeURIComponent(child.taskId)}/stop`,
        timeoutMs: MCODE_POLL_TIMEOUT_MS
      })
      return
    } catch (error) {
      const status = mcodeErrorStatus(error)
      if (status !== 404 && status !== 400) {
        throw error
      }
    }
  }
  await connection.call({
    method: 'POST',
    path: `/session/${encodeURIComponent(child.id)}/abort`,
    body: { reason: 'Canceled by user' },
    timeoutMs: MCODE_POLL_TIMEOUT_MS
  })
}

export type McodeChildFacts = {
  lastMessage?: string
  totalTokens?: number
  operation: AgentChildWorkOperation | null
  messagesPresent: boolean
}

export function readMcodeChildFacts(
  messages: readonly McodeSessionMessage[],
  at: number
): McodeChildFacts {
  let lastMessage: string | undefined
  let totalTokens: number | undefined
  let messagesPresent = false
  for (const message of messages) {
    if (message.role !== 'assistant' || asInt(message.msg_type) === MCODE_MESSAGE_KIND_SYSTEM) {
      continue
    }
    messagesPresent = true
    const usage = asRecord(message.usage)
    const tokens = asInt(usage?.total_tokens) ?? asInt(usage?.totalTokens)
    if (tokens !== undefined) {
      totalTokens = totalTokens === undefined ? tokens : Math.max(totalTokens, tokens)
    }
    const text = asString(message.msg_content)?.trim()
    if (text) {
      lastMessage = text
    }
  }
  return {
    ...(boundedMcodeLastMessage(lastMessage)
      ? { lastMessage: boundedMcodeLastMessage(lastMessage) }
      : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    operation: runningChildOperation(messages, at),
    messagesPresent
  }
}

function runningChildOperation(
  messages: readonly McodeSessionMessage[],
  at: number
): AgentChildWorkOperation | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (
      !message ||
      message.role !== 'assistant' ||
      asInt(message.msg_type) === MCODE_MESSAGE_KIND_SYSTEM
    ) {
      continue
    }
    for (const call of message.tool_calls ?? []) {
      const state = mcodeToolCallState(
        mcodeToolStatus(call.tool_call_status),
        asString(call.tool_call_result_data)
      )
      const toolName = asString(call.tool_name)
      if (state !== 'running' || !toolName) {
        continue
      }
      const preview = deriveToolInputPreview(
        toolName,
        mcodeToolInput(asString(call.tool_call_args))
      )
      return {
        toolName,
        ...(preview ? { input: preview } : {}),
        basis: 'open',
        observedAt: at
      }
    }
  }
  return null
}

/** Idle child whose last answer finished with no open tool call is a completed run. */
export function mcodeChildFinishedAnswer(messages: readonly McodeSessionMessage[]): boolean {
  let last: McodeSessionMessage | undefined
  for (const message of messages) {
    if (message.role === 'assistant' && asInt(message.msg_type) !== MCODE_MESSAGE_KIND_SYSTEM) {
      last = message
    }
  }
  if (!last || asString(last.finish_reason) !== 'stop') {
    return false
  }
  return !(last.tool_calls ?? []).some(
    (call) =>
      mcodeToolStatus(call.tool_call_status) === MCODE_TOOL_STATUS_PREPARING ||
      mcodeToolCallState(
        mcodeToolStatus(call.tool_call_status),
        asString(call.tool_call_result_data)
      ) === 'running'
  )
}
