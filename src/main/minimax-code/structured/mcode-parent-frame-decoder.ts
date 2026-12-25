// Decodes parent-stream frames into subagent spawns and execution facts.

import { asRecord, asString, type McodeRecord } from '../app-server/protocol'
import {
  mcodeSubagentStatus,
  readMcodeSubagentExecution,
  readMcodeTaskSpawn,
  type McodeSubagentExecution,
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

export class McodeParentFrameDecoder {
  private readonly toolCalls = new Map<string, { name?: string; args: string }>()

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
      const known = this.toolCalls.get(callId) ?? { args: '' }
      const name = asString(call.tool_name) ?? known.name
      const fullArgs = asString(call.tool_call_args)
      const delta = asString(call.tool_call_args_delta)
      const args = fullArgs ?? (delta === undefined ? known.args : `${known.args}${delta}`)
      this.toolCalls.set(callId, { ...(name ? { name } : {}), args })
      if (name?.toLowerCase() !== 'task') {
        continue
      }
      const status = mcodeToolStatus(call.tool_call_status)
      const result = call.tool_call_result_data
      if (status !== undefined && status !== 2 && status !== 3 && result === undefined) {
        continue
      }
      const spawn = readMcodeTaskSpawn(callId, mcodeToolInput(args), result)
      if (spawn) {
        frames.push({ kind: 'spawn', spawn })
      }
    }
    return frames
  }
}
