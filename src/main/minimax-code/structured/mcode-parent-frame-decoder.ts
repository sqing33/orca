// Decodes parent-stream frames into subagent spawns, task continuations and execution facts.

import { asRecord, asString, type McodeRecord } from '../app-server/protocol'
import {
  mcodeSubagentStatus,
  readMcodeSubagentExecution,
  readMcodeTaskAppend,
  readMcodeTaskQueryInfo,
  readMcodeTaskSpawn,
  type McodeSubagentExecution,
  type McodeTaskAppendInfo,
  type McodeTaskInfo,
  type McodeTaskSpawn
} from '../app-server/subagent-protocol'
import { mcodeToolInput, mcodeToolStatus } from './mcode-structured-events-tools'

export type McodeSubagentParentFrame =
  | {
      kind: 'execution'
      execution: McodeSubagentExecution
      status: 'started' | 'completed' | 'failed' | 'aborted' | 'interrupted'
    }
  | { kind: 'spawn'; spawn: McodeTaskSpawn }
  | { kind: 'task-append'; append: McodeTaskAppendInfo }
  | { kind: 'task-info'; task: McodeTaskInfo }

export class McodeParentFrameDecoder {
  private readonly toolCalls = new Map<string, { name?: string; args: string; emitted?: boolean }>()

  decode(frame: McodeRecord): McodeSubagentParentFrame[] {
    if (frame.type === 2) {
      const message = asRecord(frame.agent_message)
      if (!message) {
        return []
      }
      const execution = readMcodeSubagentExecution(message)
      if (execution) {
        const status = mcodeSubagentStatus(execution.status)
        return status ? [{ kind: 'execution', execution, status }] : []
      }
      if (asString(message.role) === 'user') {
        return []
      }
      return this.decodeToolCalls(message.tool_calls)
    }
    if (frame.type === 6) {
      return this.decodeToolCalls(asRecord(frame.agent_message_chunk)?.tool_calls)
    }
    return []
  }

  clear(): void {
    this.toolCalls.clear()
  }

  private decodeToolCalls(calls: unknown): McodeSubagentParentFrame[] {
    if (!Array.isArray(calls)) {
      return []
    }
    const frames: McodeSubagentParentFrame[] = []
    for (const entry of calls) {
      const call = asRecord(entry)
      const callId = asString(call?.tool_call_id)
      if (!call || !callId) {
        continue
      }
      const known = this.toolCalls.get(callId)
      const name = asString(call.tool_name) ?? known?.name
      const fullArgs = asString(call.tool_call_args)
      const delta = asString(call.tool_call_args_delta)
      const args =
        fullArgs ?? (delta === undefined ? (known?.args ?? '') : `${known?.args ?? ''}${delta}`)
      this.toolCalls.set(callId, {
        ...(name ? { name } : {}),
        args,
        ...(known?.emitted ? { emitted: true } : {})
      })
      const lowerName = name?.toLowerCase()
      if (lowerName !== 'task' && lowerName !== 'task_append' && lowerName !== 'task_query') {
        continue
      }
      if (known?.emitted) {
        continue
      }
      const status = mcodeToolStatus(call.tool_call_status)
      const result = call.tool_call_result_data
      if (status !== undefined && status !== 2 && status !== 3 && result === undefined) {
        continue
      }
      const parsedArgs = mcodeToolInput(args)
      let emitted: McodeSubagentParentFrame[] = []
      if (lowerName === 'task') {
        const spawn = readMcodeTaskSpawn(callId, parsedArgs, result)
        if (spawn) {
          emitted = [{ kind: 'spawn', spawn }]
        }
      } else if (lowerName === 'task_append') {
        const append = readMcodeTaskAppend(callId, parsedArgs, result)
        if (append?.accepted) {
          emitted = [{ kind: 'task-append', append }]
        }
      } else {
        emitted = readMcodeTaskQueryInfo(parsedArgs, result).map((task) => ({
          kind: 'task-info' as const,
          task
        }))
      }
      if (emitted.length > 0 || result !== undefined || status === 2 || status === 3) {
        this.toolCalls.set(callId, { ...(name ? { name } : {}), args, emitted: true })
      }
      frames.push(...emitted)
    }
    return frames
  }
}
