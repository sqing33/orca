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
  const details = taskResultDetails(result)
  const childSessionId = asString(details?.sub_session_id) ?? taskResultSessionId(result)
  if (!childSessionId) {
    return undefined
  }
  const input = asRecord(args)
  const subTurnId = asString(details?.sub_turn_id)
  const taskId = asString(details?.task_id)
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
  const text = typeof result === 'string' ? result : contentText(asRecord(result)?.content)
  const match = text ? /<task_background[^>]*\bsession_id="([^"]+)"/u.exec(text) : null
  return match?.[1]
}
