// Tracks MiniMax Code child sessions from the parent stream, global task updates and hydration.

import type { AgentChildWorkOutcome } from '../../../shared/agent-status/child-work/agent-status-child-work'
import type { AgentChildWorkEvidence } from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import { asInt, type McodeRecord } from '../app-server/protocol'
import type { McodeTaskAppendInfo, McodeTaskInfo } from '../app-server/subagent-protocol'
import { isMcodeBackgroundTaskTerminal } from './mcode-background-task-frames'
import { McodeParentFrameDecoder } from './mcode-parent-frame-decoder'
import { McodeSubagentStore } from './mcode-subagent-store'
import { McodeChildPoller } from './mcode-subagent-poller'
import { fetchMcodeSubagentHydration } from './mcode-subagents-hydrate'
import { McodeChildProjector } from './mcode-child-projection'
import { mcodeChildLiveFingerprint, mcodeChildObservation } from './mcode-subagents-evidence'
import { requestMcodeChildStop, fetchMcodeTaskDetail } from './mcode-subagents-poll'
import type { McodeChild, McodeSubagentsDeps } from './mcode-subagents-types'

export type { McodeSubagentsConnection, McodeSubagentsDeps } from './mcode-subagents-types'

export class McodeSubagents {
  private readonly store = new McodeSubagentStore()
  private readonly decoder = new McodeParentFrameDecoder()
  private readonly projector: McodeChildProjector
  private readonly poller: McodeChildPoller
  private hydratePromise?: Promise<void>
  private hydrateTimer?: ReturnType<typeof setTimeout>
  private lastHydrateAt = 0
  private disposed = false

  constructor(private readonly deps: McodeSubagentsDeps) {
    this.projector = new McodeChildProjector(deps.apply)
    this.poller = new McodeChildPoller({
      connection: deps.connection,
      isDisposed: () => this.disposed,
      now: () => this.now(),
      ...(deps.pollIntervalMs !== undefined ? { pollIntervalMs: deps.pollIntervalMs } : {}),
      applyTimeline: (child, messages) => this.projector.project(child, messages),
      publishLive: (child) => this.publishLive(child),
      publishEvidence: (evidence) => this.publish(evidence)
    })
  }

  observeFrame(frame: McodeRecord, at = this.now()): void {
    if (this.disposed) {
      return
    }
    for (const decoded of this.decoder.decode(frame)) {
      if (decoded.kind === 'execution') {
        const child = this.store.observeExecution(
          decoded.execution,
          decoded.status,
          this.deps.nativeSessionId(),
          at
        )
        if (!child) {
          continue
        }
        if (decoded.status === 'started') {
          this.publishLive(child)
          this.poller.startPolling(child)
        } else {
          this.poller.triggerPoll(child)
        }
      } else if (decoded.kind === 'spawn') {
        const child = this.store.registerSpawn(decoded.spawn, at)
        if (child) {
          this.publishLive(child)
          this.poller.startPolling(child)
        }
      } else if (decoded.kind === 'task-append') {
        this.handleTaskAppend(decoded.append, at)
      } else {
        this.handleTaskInfo(decoded.task, at)
      }
    }
  }

  noteBackgroundTaskUpdated(taskId: string | undefined): void {
    if (this.disposed) {
      return
    }
    const childId = taskId ? this.store.taskChild(taskId) : undefined
    const child = childId ? this.store.get(childId) : undefined
    if (taskId && child && !child.ended && this.deps.nativeSessionId()) {
      void fetchMcodeTaskDetail(this.deps.connection, this.deps.nativeSessionId(), taskId).then(
        (detail) => {
          if (this.disposed || !detail || child.ended) {
            return
          }
          if (!isMcodeBackgroundTaskTerminal(asInt(detail.status), asInt(detail.ended_at))) {
            child.taskId = taskId
            this.store.bindTask(taskId, child.id)
          }
          this.poller.triggerPoll(child)
        }
      )
      return
    }
    this.scheduleHydrate()
  }

  hydrate(): Promise<void> {
    if (this.disposed || this.deps.connection.closed || !this.deps.nativeSessionId()) {
      return Promise.resolve()
    }
    if (!this.hydratePromise) {
      this.hydratePromise = this.runHydrate().finally(() => {
        this.hydratePromise = undefined
      })
    }
    return this.hydratePromise
  }

  async stop(
    taskIds: readonly string[],
    acknowledge?: (acknowledgement: { taskId: string; outcome?: AgentChildWorkOutcome }) => void
  ): Promise<{ cancelled: boolean; stillRunning?: true }> {
    let cancelled = false
    let stillRunning = false
    for (const id of taskIds) {
      const child = this.store.get(id)
      if (!child || child.ended || this.deps.connection.closed) {
        continue
      }
      try {
        await requestMcodeChildStop(this.deps.connection, this.deps.nativeSessionId(), child)
        cancelled = true
        acknowledge?.({ taskId: id, outcome: 'cancelled' })
        if (!child.ended) {
          child.terminal = 'cancelled'
          this.poller.triggerPoll(child)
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

  dispose(sessionEnded = true): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    clearTimeout(this.hydrateTimer)
    this.hydrateTimer = undefined
    for (const child of this.store.values()) {
      this.poller.clearTimer(child)
    }
    if (sessionEnded && [...this.store.values()].some((child) => !child.ended)) {
      this.publish([{ type: 'session-ended', observedAt: this.now() }])
    }
    this.decoder.clear()
  }

  private handleTaskAppend(append: McodeTaskAppendInfo, at: number): void {
    if (!append.accepted || !append.taskId) {
      return
    }
    const resolveChildId = (): string | undefined =>
      append.childSessionId ??
      this.store.taskChild(append.taskId) ??
      (append.parentTaskId ? this.store.taskChild(append.parentTaskId) : undefined)
    const childId = resolveChildId()
    if (!childId) {
      void this.hydrate().then(
        () => {
          const resolved = resolveChildId()
          if (!this.disposed && resolved) {
            this.store.bindTask(append.taskId, resolved)
            this.handleTaskAppend({ ...append, childSessionId: resolved }, at)
          }
        },
        () => {}
      )
      return
    }
    this.store.bindTask(append.taskId, childId)
    const child = this.store.registerSpawn(
      {
        toolCallId: append.toolCallId,
        taskId: append.taskId,
        childSessionId: childId,
        ...(append.description ? { description: append.description } : {})
      },
      at
    )
    if (child) {
      this.publishLive(child)
      this.poller.startPolling(child)
    }
  }

  private handleTaskInfo(task: McodeTaskInfo, at: number): void {
    if (task.childSessionId) {
      this.store.bindTask(task.taskId, task.childSessionId)
      if (task.parentTaskId) {
        this.store.bindTask(task.parentTaskId, task.childSessionId)
      }
    }
    const status = task.status?.toLowerCase()
    if (
      task.childSessionId &&
      (status === 'running' || status === 'started' || status === 'queued')
    ) {
      const child = this.store.registerSpawn(
        {
          toolCallId: task.taskId,
          taskId: task.taskId,
          childSessionId: task.childSessionId,
          ...(task.description ? { description: task.description } : {}),
          ...(task.agentName ? { agentName: task.agentName } : {})
        },
        at
      )
      if (child) {
        this.publishLive(child)
        this.poller.startPolling(child)
      }
      return
    }
    if (
      task.childSessionId &&
      status &&
      ['canceled', 'failed', 'succeeded', 'completed'].includes(status)
    ) {
      const child = this.store.get(task.childSessionId)
      if (child && !child.ended) {
        this.poller.triggerPoll(child)
      }
    }
  }

  private scheduleHydrate(): void {
    if (this.disposed || this.hydrateTimer) {
      return
    }
    const delay = Math.max(2_000, this.lastHydrateAt + 15_000 - this.now())
    const timer = setTimeout(() => {
      this.hydrateTimer = undefined
      void this.hydrate()
    }, delay)
    timer.unref?.()
    this.hydrateTimer = timer
  }

  private async runHydrate(): Promise<void> {
    const parentId = this.deps.nativeSessionId()
    if (!parentId || this.deps.connection.closed) {
      return
    }
    this.lastHydrateAt = this.now()
    const snapshot = await fetchMcodeSubagentHydration(
      this.deps.connection,
      parentId,
      this.deps.agentName?.() ?? 'mavis'
    ).catch(() => undefined)
    if (this.disposed || this.deps.connection.closed || !snapshot) {
      return
    }
    for (const [taskId, childId] of snapshot.bindings) {
      this.store.bindTask(taskId, childId)
    }
    const at = this.now()
    for (const candidate of snapshot.active) {
      const child = this.store.adoptHydrated(candidate, at)
      this.publishLive(child)
      this.poller.triggerPoll(child)
    }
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
    const restart = child.restartPending === true
    child.restartPending = false
    this.publish([
      {
        type: 'live',
        observedAt: this.now(),
        child: observation,
        ...(restart ? { restart: true as const } : {})
      }
    ])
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
