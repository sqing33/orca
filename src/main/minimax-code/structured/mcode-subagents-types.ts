// Shared types and small normalizers for MiniMax Code child-session tracking.

import type { AgentJournalToolCallItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  AGENT_CHILD_WORK_LAST_MESSAGE_MAX_LENGTH,
  type AgentChildWorkOperation,
  type AgentChildWorkOutcome
} from '../../../shared/agent-status/child-work/agent-status-child-work'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { ProviderTimelineEvent } from '../../native-chat/agent-session-timeline/provider-timeline-event'
import type { McodeSessionMessage, McodeSubagentStatus } from '../app-server/subagent-protocol'
import type { AgentChildWorkEvidence } from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'

export const MCODE_MESSAGE_KIND_SYSTEM = 3
export const MCODE_TOOL_STATUS_PREPARING = 4
export const MCODE_POLL_INTERVAL_MS = 1_000
export const MCODE_POLL_TIMEOUT_MS = 5_000
export const MCODE_POLL_PAGE_SIZE = 100
export const MCODE_POLL_MAX_PAGES = 5

export type McodeSubagentsConnection = {
  call(input: {
    method: string
    path: string
    body?: unknown
    timeoutMs?: number | null
  }): Promise<unknown>
  readonly closed: boolean
}

export type McodeSubagentsDeps = {
  connection: McodeSubagentsConnection
  sessionId: string
  nativeSessionId: () => string
  agentName?: () => string
  apply: (events: ProviderTimelineEvent[]) => void
  onEvidence: (evidence: AgentChildWorkEvidence[]) => void
  onDiagnostic?: (message: string) => void
  now?: () => number
  pollIntervalMs?: number
}

export type McodeChildTextSlot = { key: string; length: number; open: boolean }

export type McodeChildStreams = {
  reasoning: McodeChildTextSlot
  assistant: McodeChildTextSlot
}

export type McodeChildTool = {
  state: AgentJournalToolCallItem['state']
  body: AgentJournalToolCallItem
  signature: string
}

export type McodeChild = {
  id: string
  runId?: string
  taskId?: string
  agentName?: string
  agentDisplayName?: string
  description?: string
  model?: string
  effort?: string
  startedAt: number
  terminal?: AgentChildWorkOutcome
  ended: boolean
  pollTimer?: ReturnType<typeof setTimeout>
  polling: boolean
  pollAgain: boolean
  lastMessages: readonly McodeSessionMessage[]
  lastMessage?: string
  totalTokens?: number
  operation: AgentChildWorkOperation | null
  streams: Map<string, McodeChildStreams>
  tools: Map<string, McodeChildTool>
  publishedLive?: string
  statusObserved: boolean
  restartPending?: boolean
  baselineMsgIds?: ReadonlySet<string>
}

export const MCODE_SUBAGENT_OUTCOMES: Record<
  Exclude<McodeSubagentStatus, 'started'>,
  AgentChildWorkOutcome
> = {
  completed: 'succeeded',
  failed: 'failed',
  aborted: 'cancelled',
  interrupted: 'cancelled'
}

export function normalizedMcodeModel(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) {
    return undefined
  }
  const tail = trimmed.includes('/') ? trimmed.slice(trimmed.lastIndexOf('/') + 1) : trimmed
  return tail.trim() || undefined
}

export function boundedMcodeLastMessage(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed
    ? sliceAtCodeUnitLimit(trimmed, AGENT_CHILD_WORK_LAST_MESSAGE_MAX_LENGTH)
    : undefined
}

export function mcodeToolCallState(
  status: number | undefined,
  resultText: string | undefined
): AgentJournalToolCallItem['state'] {
  if (status === 2) {
    return 'completed'
  }
  if (status === 3) {
    return 'failed'
  }
  return resultText !== undefined ? 'completed' : 'running'
}

export function boundedMcodeLabel(value: string): string {
  const single = value.trim().replace(/\s+/g, ' ')
  const keep = 512
  return single.length <= keep ? single : `${sliceAtCodeUnitLimit(single, keep - 1)}…`
}

export function mcodeErrorStatus(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status
    return typeof status === 'number' ? status : undefined
  }
  return undefined
}
