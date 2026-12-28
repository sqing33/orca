// MiniMax Code subagent wire shapes: `task` tool spawns, child-session messages, and lifecycle system frames.

import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { asRecord, asString, contentText, decodeJsonText, type McodeRecord } from './protocol'

const McodeMessageToolCallSchema = z.looseObject({
  tool_name: z.string().optional(),
  tool_call_id: z.string().optional(),
  tool_call_status: z.unknown().optional(),
  tool_call_args: z.unknown().optional(),
  tool_call_result_data: z.unknown().optional()
})

export const McodeSessionMessageSchema = z.looseObject({
  msg_id: z.string(),
  role: z.string().optional(),
  msg_type: z.unknown().optional(),
  msg_content: z.unknown().optional(),
  thinking_content: z.string().optional(),
  finish_reason: z.string().optional(),
  tool_calls: z.array(McodeMessageToolCallSchema).optional(),
  usage: z.unknown().optional(),
  timestamp: z.number().optional(),
  turn_id: z.string().optional()
})
export type McodeSessionMessage = z.infer<typeof McodeSessionMessageSchema>

export const McodeSessionMessagesSchema = lazyZodSchema(() =>
  z.looseObject({
    messages: z.array(McodeSessionMessageSchema)
  })
)

export const McodeSubagentExecutionSchema = z.looseObject({
  eventType: z.literal('subagent.execution'),
  parent_session_id: z.string(),
  child_session_id: z.string(),
  turn_id: z.string(),
  status: z.string(),
  agent_name: z.string(),
  agent_display_name: z.string().optional(),
  sub_model: z.string().optional(),
  parent_model: z.string().optional()
})
export type McodeSubagentExecution = z.infer<typeof McodeSubagentExecutionSchema>

/** The child-session lifecycle system message mcode writes into the parent stream. */
export function readMcodeSubagentExecution(
  message: McodeRecord
): McodeSubagentExecution | undefined {
  if (Number(message.msg_type) !== 3) {
    return undefined
  }
  const parsed = decodeJsonText(message.msg_content)
  const record = asRecord(parsed)
  if (record?.eventType !== 'subagent.execution') {
    return undefined
  }
  const result = McodeSubagentExecutionSchema.safeParse(record)
  return result.success && result.data.parent_session_id !== result.data.child_session_id
    ? result.data
    : undefined
}

export type McodeSubagentStatus = 'started' | 'completed' | 'failed' | 'aborted' | 'interrupted'

export function mcodeSubagentStatus(value: unknown): McodeSubagentStatus | undefined {
  switch (value) {
    case 'started':
    case 'completed':
    case 'failed':
    case 'aborted':
    case 'interrupted':
      return value
    default:
      return undefined
  }
}

/** The `task` tool call's result details naming the child session it started. */
export type McodeTaskSpawn = {
  toolCallId: string
  childSessionId: string
  subTurnId?: string
  taskId?: string
  agentName?: string
  agentDisplayName?: string
  description?: string
  model?: string
  effort?: string
}

export function readMcodeTaskSpawn(
  toolCallId: string,
  args: unknown,
  result: unknown
): McodeTaskSpawn | undefined {
  const record = asRecord(typeof result === 'string' ? decodeJsonText(result) : result)
  const details = taskResultDetails(result)
  const childSessionId = asString(details?.sub_session_id) ?? taskResultSessionId(result)
  if (!childSessionId) {
    return undefined
  }
  const input = asRecord(args)
  const subTurnId = asString(details?.sub_turn_id)
  const taskId =
    asString(details?.task_id) ?? asString(record?.task_id) ?? taskResultAttr(result, 'task_id')
  const agentName = asString(input?.agent_name) ?? asString(details?.agent_name)
  const agentDisplayName = asString(details?.agent_display_name)
  const description = asString(input?.description)
  const model = asString(input?.model)
  const effort = asString(input?.effort)
  return {
    toolCallId,
    childSessionId,
    ...(subTurnId ? { subTurnId } : {}),
    ...(taskId ? { taskId } : {}),
    ...(agentName ? { agentName } : {}),
    ...(agentDisplayName ? { agentDisplayName } : {}),
    ...(description ? { description } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {})
  }
}

export type McodeTaskAppendInfo = {
  toolCallId: string
  taskId: string
  parentTaskId?: string
  childSessionId?: string
  description?: string
  accepted: boolean
}

export function readMcodeTaskAppend(
  toolCallId: string,
  args: unknown,
  result: unknown
): McodeTaskAppendInfo | undefined {
  const input = asRecord(args)
  const parentTaskId = asString(input?.task_id) ?? asString(input?.taskId)
  const record = asRecord(typeof result === 'string' ? decodeJsonText(result) : result)
  const details = asRecord(record?.details)
  const resultText = typeof result === 'string' ? result : contentText(record?.content)
  const xmlTaskId = resultText
    ? /<task_append[^>]*\btask_id="([^"]+)"/u.exec(resultText)?.[1]
    : undefined
  const taskId = asString(details?.task_id) ?? asString(details?.taskId) ?? xmlTaskId
  if (!taskId) {
    return undefined
  }
  const xmlRefused = resultText !== undefined && /accepted="false"/u.test(resultText)
  const accepted = details?.accepted !== false && !xmlRefused
  const childSessionId = asString(details?.sub_session_id) ?? asString(details?.session_id)
  const description = asString(input?.description)
  return {
    toolCallId,
    taskId,
    ...(parentTaskId ? { parentTaskId } : {}),
    ...(childSessionId ? { childSessionId } : {}),
    ...(description ? { description } : {}),
    accepted
  }
}

export type McodeTaskInfo = {
  taskId: string
  childSessionId?: string
  parentTaskId?: string
  status?: string
  description?: string
  agentName?: string
}

export function readMcodeTaskQueryInfo(args: unknown, result: unknown): McodeTaskInfo[] {
  const record = asRecord(typeof result === 'string' ? decodeJsonText(result) : result)
  const details = asRecord(record?.details)
  const rawRows = Array.isArray(details?.tasks)
    ? details.tasks
    : details?.task !== undefined
      ? [details.task]
      : []
  const rows: McodeTaskInfo[] = []
  for (const raw of rawRows) {
    const item = asRecord(raw)
    const taskId = asString(item?.task_id) ?? asString(item?.taskId)
    if (!taskId) {
      continue
    }
    const childSessionId =
      asString(item?.session_id) ?? asString(item?.sub_session_id) ?? asString(item?.sessionId)
    const kind = asString(item?.kind)
    if (!childSessionId && kind !== 'subagent') {
      continue
    }
    const parentTaskId = asString(item?.parent_task_id) ?? asString(item?.parentTaskId)
    const status = asString(item?.status)
    const description = asString(item?.description)
    const agentName = asString(item?.agent_name) ?? asString(item?.agentName)
    rows.push({
      taskId,
      ...(childSessionId ? { childSessionId } : {}),
      ...(parentTaskId ? { parentTaskId } : {}),
      ...(status ? { status } : {}),
      ...(description ? { description } : {}),
      ...(agentName ? { agentName } : {})
    })
  }
  if (rows.length > 0) {
    return rows
  }
  // Fallback for text-only task_query replies: pair the asked task_id with session_id="...".
  const input = asRecord(args)
  const askedTaskId = asString(input?.task_id) ?? asString(input?.taskId)
  const resultText = typeof result === 'string' ? result : contentText(record?.content)
  const childSessionId = resultText
    ? /session_id=([A-Za-z0-9_-]+)/u.exec(resultText)?.[1]
    : undefined
  const statusMatch = resultText ? /\[subagent\/([a-z_-]+)\]/u.exec(resultText)?.[1] : undefined
  return askedTaskId && childSessionId
    ? [
        {
          taskId: askedTaskId,
          childSessionId,
          ...(statusMatch ? { status: statusMatch } : {})
        }
      ]
    : []
}

function taskResultDetails(result: unknown): McodeRecord | undefined {
  const parsed = typeof result === 'string' ? decodeJsonText(result) : result
  const record = asRecord(parsed)
  const details = asRecord(record?.details)
  if (details && asString(details.sub_session_id)) {
    return details
  }
  return record && asString(record.sub_session_id) ? record : undefined
}

function taskResultSessionId(result: unknown): string | undefined {
  return taskResultAttr(result, 'session_id')
}

function taskResultAttr(result: unknown, attr: string): string | undefined {
  const record = asRecord(typeof result === 'string' ? decodeJsonText(result) : result)
  const text = typeof result === 'string' ? result : contentText(record?.content)
  const re = new RegExp(`<task_background[^>]*\\b${attr}="([^"]+)"`, 'u')
  return text ? re.exec(text)?.[1] : undefined
}
