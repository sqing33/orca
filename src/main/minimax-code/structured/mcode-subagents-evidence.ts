// Evidence shapes and child record factories for MiniMax Code subagents.

import type { AgentChildWorkOutcome } from '../../../shared/agent-status/child-work/agent-status-child-work'
import type {
  AgentChildWorkEvidence,
  AgentChildWorkEvidenceHandle,
  AgentChildWorkLiveObservation
} from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import { boundedMcodeLabel, type McodeChild } from './mcode-subagents-types'

export function mcodeChildHandle(child: McodeChild): AgentChildWorkEvidenceHandle {
  return { idKind: 'task_id', id: child.id, ...(child.runId ? { runId: child.runId } : {}) }
}

export function mcodeChildObservation(child: McodeChild): AgentChildWorkLiveObservation {
  const description = child.description ?? child.agentDisplayName ?? child.agentName
  const agentType = child.agentDisplayName ?? child.agentName
  return {
    handle: mcodeChildHandle(child),
    kind: 'agent',
    residency: 'background',
    state: 'working',
    ...(child.agentName ? { name: child.agentName } : {}),
    ...(description ? { description: boundedMcodeLabel(description) } : {}),
    ...(agentType ? { agentType: boundedMcodeLabel(agentType) } : {}),
    ...(child.model ? { model: child.model } : {}),
    ...(child.effort ? { effort: child.effort } : {}),
    ...(child.totalTokens !== undefined ? { totalTokens: child.totalTokens } : {}),
    operation: child.operation,
    ...(child.lastMessage ? { lastMessage: child.lastMessage } : {}),
    stoppable: true
  }
}

export function mcodeChildLiveFingerprint(observation: AgentChildWorkLiveObservation): string {
  return JSON.stringify([
    observation.description,
    observation.agentType,
    observation.model,
    observation.effort,
    observation.operation?.toolName,
    observation.operation?.input,
    observation.lastMessage,
    observation.totalTokens,
    observation.handle.runId
  ])
}

export function mcodeChildEndedEvidence(
  child: McodeChild,
  outcome: AgentChildWorkOutcome,
  at: number
): AgentChildWorkEvidence {
  return {
    type: 'ended',
    observedAt: at,
    handle: mcodeChildHandle(child),
    outcome,
    ...(child.lastMessage ? { lastMessage: child.lastMessage } : {}),
    ...(child.totalTokens !== undefined ? { totalTokens: child.totalTokens } : {})
  }
}

export function emptyMcodeChild(id: string, runId: string | undefined, at: number): McodeChild {
  return {
    id,
    ...(runId ? { runId } : {}),
    startedAt: at,
    ended: false,
    polling: false,
    pollAgain: false,
    lastMessages: [],
    operation: null,
    streams: new Map(),
    tools: new Map(),
    statusObserved: false
  }
}
