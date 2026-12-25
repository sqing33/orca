// Wire shapes for MiniMax Code background bash tasks: status vocabulary, handles and parent-stream ids.

import type {
  AgentChildWorkOutcome,
  AgentChildWorkState
} from '../../../shared/agent-status/child-work/agent-status-child-work'
import type {
  AgentChildWorkEvidence,
  AgentChildWorkEvidenceHandle
} from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import { asRecord, asString, decodeJsonText, type McodeRecord } from '../app-server/protocol'
import type { McodeSubagentsConnection } from './mcode-subagents-types'

/** DesktopService task status: 0 queued, 1 running, 2 stopping, 3 succeeded, 4 failed, 5 canceled, 6 lost. */
export const MCODE_BACKGROUND_TASK_LIVE_STATES: Readonly<
  Record<number, Exclude<AgentChildWorkState, 'done'>>
> = {
  0: 'waiting',
  1: 'working',
  2: 'working'
}
export const MCODE_BACKGROUND_TASK_OUTCOMES: Readonly<Record<number, AgentChildWorkOutcome>> = {
  3: 'succeeded',
  4: 'failed',
  5: 'cancelled',
  6: 'unknown'
}

export type TrackedMcodeBackgroundTask = {
  id: string
  /** A bash tool result named it, so it is a command even before its detail says so. */
  fromBash: boolean
  ended: boolean
  /** Not a bash command: the subagent tracker owns it. */
  foreign: boolean
  refreshing: boolean
  refreshAgain: boolean
  publishedLive?: string
  pollTimer?: ReturnType<typeof setTimeout>
}

export type McodeBackgroundTaskDeps = {
  connection: McodeSubagentsConnection
  nativeSessionId: () => string
  onEvidence: (evidence: AgentChildWorkEvidence[]) => void
  onDiagnostic?: (message: string) => void
  now?: () => number
  pollIntervalMs?: number
}

export function mcodeBackgroundTaskHandle(id: string): AgentChildWorkEvidenceHandle {
  return { idKind: 'task_id', id }
}

export function isMcodeBackgroundTaskTerminal(
  status: number | undefined,
  endedAt: number | undefined
): boolean {
  return (
    endedAt !== undefined ||
    (status !== undefined && MCODE_BACKGROUND_TASK_OUTCOMES[status] !== undefined)
  )
}

/** The task ids a parent-stream bash result named, from its details or its `<bash_background>` text. */
export function bashBackgroundTaskIds(frame: McodeRecord): string[] {
  const container =
    frame.type === 2
      ? asRecord(frame.agent_message)
      : frame.type === 6
        ? asRecord(frame.agent_message_chunk)
        : undefined
  const calls = container?.tool_calls
  if (!Array.isArray(calls)) {
    return []
  }
  const ids: string[] = []
  for (const entry of calls) {
    const call = asRecord(entry)
    if (!call || asString(call.tool_name)?.toLowerCase() !== 'bash') {
      continue
    }
    const resultText = asString(call.tool_call_result_data)
    if (resultText === undefined) {
      continue
    }
    const details = asRecord(asRecord(decodeJsonText(resultText))?.details)
    const id =
      asString(details?.task_id) ??
      asString(details?.taskId) ??
      /<bash_background[^>]*\btask_id="([^"]+)"/u.exec(resultText)?.[1]
    if (id) {
      ids.push(id)
    }
  }
  return ids
}
