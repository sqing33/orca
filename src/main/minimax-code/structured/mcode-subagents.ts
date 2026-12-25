// Tracks MiniMax Code child sessions from the parent stream and polls their transcripts for Orca's subagent views.

import type { AgentChildWorkOutcome } from '../../../shared/agent-status/child-work/agent-status-child-work'
import type { AgentChildWorkEvidence } from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import { asString, type McodeRecord } from '../app-server/protocol'
import type {
  McodeSubagentExecution,
  McodeSubagentStatus,
  McodeTaskSpawn
} from '../app-server/subagent-protocol'
import { McodeParentFrameDecoder } from './mcode-parent-frame-decoder'
import { McodeChildProjector } from './mcode-child-projection'
import {
  emptyMcodeChild,
  mcodeChildEndedEvidence,
  mcodeChildLiveFingerprint,
  mcodeChildObservation
} from './mcode-subagents-evidence'
import {
  fetchMcodeChildMessages,
  fetchMcodeChildStatus,
  mcodeChildFinishedAnswer,
  requestMcodeChildStop,
  readMcodeChildFacts
} from './mcode-subagents-poll'
import {
  MCODE_POLL_INTERVAL_MS,
  MCODE_SUBAGENT_OUTCOMES,
  normalizedMcodeModel,
  type McodeChild,
  type McodeSubagentsDeps
} from './mcode-subagents-types'

export type { McodeSubagentsConnection, McodeSubagentsDeps } from './mcode-subagents-types'

export class McodeSubagents {
  private readonly children = new Map<string, McodeChild>()
  private readonly decoder = new McodeParentFrameDecoder()
  private readonly projector: McodeChildProjector
  private disposed = false

  constructor(private readonly deps: McodeSubagentsDeps) {
    this.projector = new McodeChildProjector(deps.apply)
  }

  /** Consume one decoded parent-stream frame; parent text/tool rows stay the translator's. */
  observeFrame(frame: McodeRecord, at = this.now()): void {
    if (this.disposed) {
      return
    }
    for (const decoded of this.decoder.decode(frame)) {
      if (decoded.kind === 'execution') {
        this.observeExecution(decoded.execution, decoded.status, at)
      } else {
        this.registerSpawn(decoded.spawn, at)
      }
    }
  }

  /** Stop named children; providerId is the child session id. */
  async stop(
    taskIds: readonly string[],
    acknowledge?: (acknowledgement: { taskId: string; outcome?: AgentChildWorkOutcome }) => void
  ): Promise<{ cancelled: boolean; stillRunning?: true }> {
    let cancelled = false
    let stillRunning = false
    for (const id of taskIds) {
      const child = this.children.get(id)
      if (!child || child.ended || this.deps.connection.closed) {
        continue
      }
      try {
        await requestMcodeChildStop(this.deps.connection, this.deps.nativeSessionId(), child)
        cancelled = true
        acknowledge?.({ taskId: id, outcome: 'cancelled' })
        if (!child.ended) {
          child.terminal = 'cancelled'
          this.triggerPoll(child)
        }
      } catch (error) {
        stillRunning = true
        this.diagnose(
          `MiniMax Code could not stop ${id}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
    return { cancelled, ...(stillRunning ? { stillRunning: true as const } : {}) }
  }

  /** Ends live children and stops polling; the host settles remaining rows on session end. */
  dispose(sessionEnded = true): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    for (const child of this.children.values()) {
      clearTimeout(child.pollTimer)
      child.pollTimer = undefined
    }
    if (sessionEnded && [...this.children.values()].some((child) => !child.ended)) {
      this.publish([{ type: 'session-ended', observedAt: this.now() }])
    }
    this.decoder.clear()
  }

  private registerSpawn(spawn: McodeTaskSpawn, at: number): void {
    const child = this.child(spawn.childSessionId, spawn.subTurnId, at)
    if (child.ended) {
      return
    }
    child.taskId = spawn.taskId ?? child.taskId
    child.description = spawn.description ?? child.description
    child.agentName = spawn.agentName ?? child.agentName
    child.agentDisplayName = spawn.agentDisplayName ?? child.agentDisplayName
    child.model = normalizedMcodeModel(spawn.model) ?? child.model
    child.effort = spawn.effort ?? child.effort
    this.publishLive(child)
    this.startPolling(child)
  }

  private observeExecution(
    execution: McodeSubagentExecution,
    status: McodeSubagentStatus,
    at: number
  ): void {
    const parent = asString(execution.parent_session_id)
    const childId = asString(execution.child_session_id)
    if (!status || !childId || parent !== this.deps.nativeSessionId()) {
      return
    }
    const runId = asString(execution.turn_id)
    let child = this.child(childId, runId, at)
    if (child.ended && status === 'started' && runId && child.runId !== runId) {
      child = this.restart(child, runId, at)
    }
    child.agentName = asString(execution.agent_name) ?? child.agentName
    child.agentDisplayName = asString(execution.agent_display_name) ?? child.agentDisplayName
    child.model = normalizedMcodeModel(asString(execution.sub_model)) ?? child.model
    child.description ??= child.agentDisplayName ?? child.agentName
    if (status === 'started') {
      if (!child.ended) {
        this.publishLive(child)
        this.startPolling(child)
      }
      return
    }
    if (!child.ended) {
      child.terminal = MCODE_SUBAGENT_OUTCOMES[status]
      this.triggerPoll(child)
    }
  }

  private child(id: string, runId: string | undefined, at: number): McodeChild {
    const existing = this.children.get(id)
    if (existing) {
      existing.runId ??= runId
      return existing
    }
    const child = emptyMcodeChild(id, runId, at)
    this.children.set(id, child)
    return child
  }

  private restart(child: McodeChild, runId: string, at: number): McodeChild {
    clearTimeout(child.pollTimer)
    const next: McodeChild = {
      ...emptyMcodeChild(child.id, runId, at),
      taskId: child.taskId,
      agentName: child.agentName,
      agentDisplayName: child.agentDisplayName,
      description: child.description,
      model: child.model,
      effort: child.effort
    }
    this.children.set(child.id, next)
    return next
  }

  private startPolling(child: McodeChild): void {
    if (!this.disposed && !child.ended && !child.pollTimer) {
      void this.poll(child)
    }
  }

  private triggerPoll(child: McodeChild): void {
    if (this.disposed || child.ended) {
      return
    }
    if (child.polling) {
      child.pollAgain = true
      return
    }
    clearTimeout(child.pollTimer)
    child.pollTimer = undefined
    void this.poll(child)
  }

  private schedule(child: McodeChild): void {
    if (this.disposed || child.ended || child.pollTimer) {
      return
    }
    const timer = setTimeout(() => {
      child.pollTimer = undefined
      void this.poll(child)
    }, this.deps.pollIntervalMs ?? MCODE_POLL_INTERVAL_MS)
    timer.unref?.()
    child.pollTimer = timer
  }

  private async poll(child: McodeChild): Promise<void> {
    if (this.disposed || child.ended || child.polling) {
      return
    }
    child.polling = true
    let messages = child.lastMessages
    let statusType: number | undefined
    try {
      if (!this.deps.connection.closed) {
        const [listed, status] = await Promise.all([
          fetchMcodeChildMessages(this.deps.connection, child.id).catch(() => undefined),
          fetchMcodeChildStatus(this.deps.connection, child.id).catch(() => undefined)
        ])
        messages = listed ?? messages
        statusType = status
      }
    } finally {
      child.polling = false
    }
    if (this.disposed || child.ended) {
      return
    }
    const at = this.now()
    child.lastMessages = messages
    if (messages.length > 0) {
      this.projector.project(child, messages)
      this.updateFacts(child, messages, at)
    }
    this.settleFromFacts(child, messages, statusType, at)
    if (child.ended) {
      return
    }
    if (child.pollAgain && !child.terminal) {
      child.pollAgain = false
      void this.poll(child)
      return
    }
    this.schedule(child)
  }

  private updateFacts(child: McodeChild, messages: McodeChild['lastMessages'], at: number): void {
    const facts = readMcodeChildFacts(messages, at)
    child.lastMessage = facts.lastMessage ?? child.lastMessage
    child.totalTokens = facts.totalTokens ?? child.totalTokens
    child.operation = facts.operation
    child.statusObserved ||= facts.messagesPresent
    this.publishLive(child)
  }

  private settleFromFacts(
    child: McodeChild,
    messages: McodeChild['lastMessages'],
    statusType: number | undefined,
    at: number
  ): void {
    if (!child.terminal) {
      if (statusType === 2) {
        child.terminal = 'failed'
      } else if (statusType === 3) {
        child.terminal = 'cancelled'
      } else if (statusType === 0 && child.statusObserved && mcodeChildFinishedAnswer(messages)) {
        child.terminal = 'succeeded'
      }
    }
    if (child.terminal) {
      this.finalize(child, child.terminal, at)
    }
  }

  private finalize(child: McodeChild, outcome: AgentChildWorkOutcome, at: number): void {
    if (child.ended) {
      return
    }
    child.ended = true
    clearTimeout(child.pollTimer)
    child.pollTimer = undefined
    this.publish([mcodeChildEndedEvidence(child, outcome, at)])
  }

  private publishLive(child: McodeChild): void {
    if (this.disposed || child.ended) {
      return
    }
    const observation = mcodeChildObservation(child)
    const fingerprint = mcodeChildLiveFingerprint(observation)
    if (child.publishedLive === fingerprint) {
      return
    }
    child.publishedLive = fingerprint
    this.publish([{ type: 'live', observedAt: this.now(), child: observation }])
  }

  private publish(evidence: AgentChildWorkEvidence[]): void {
    if (evidence.length === 0) {
      return
    }
    try {
      this.deps.onEvidence(evidence)
    } catch (error) {
      this.diagnose(
        `MiniMax Code child work publication failed: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  private diagnose(message: string): void {
    this.deps.onDiagnostic?.(message)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}
