// Live rows for MiniMax Code background bash tasks, which otherwise surface only when their wake-up turn arrives.

import type { StructuredAgentSessionAcquireInput } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { AgentChildWorkOutcome } from '../../../shared/agent-status/child-work/agent-status-child-work'
import type {
  AgentChildWorkEvidence,
  AgentChildWorkLiveObservation
} from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import {
  AGENT_CHILD_WORK_ID_MAX_LENGTH,
  isBoundedString
} from '../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import { asInt, asRecord, asString, type McodeRecord } from '../app-server/protocol'
import type { McodeConnection } from '../app-server/connection'
import type { McodeSessionDeps } from './mcode-structured-session-deps'
import { boundedMcodeLabel, mcodeErrorStatus } from './mcode-subagents-types'
import {
  MCODE_BACKGROUND_TASK_LIVE_STATES,
  MCODE_BACKGROUND_TASK_OUTCOMES,
  bashBackgroundTaskIds,
  isMcodeBackgroundTaskTerminal,
  mcodeBackgroundTaskHandle,
  type McodeBackgroundTaskDeps,
  type TrackedMcodeBackgroundTask
} from './mcode-background-task-frames'

const MCODE_BACKGROUND_TASK_TIMEOUT_MS = 5_000
const MCODE_BACKGROUND_TASK_POLL_MS = 5_000
const MCODE_BACKGROUND_TASK_ENDED_LIMIT = 256

export class McodeBackgroundTasks {
  private readonly tasks = new Map<string, TrackedMcodeBackgroundTask>()
  private disposed = false

  constructor(private readonly deps: McodeBackgroundTaskDeps) {}

  /** A parent-stream frame can name a task the moment bash backgrounds it. */
  observeFrame(frame: McodeRecord): void {
    if (this.disposed) {
      return
    }
    for (const id of bashBackgroundTaskIds(frame)) {
      if (this.track(id, true)) {
        void this.load(id)
      }
    }
  }

  /** The provider said a task changed; read its detail and republish. */
  noteUpdated(taskId: string | undefined): void {
    if (this.disposed) {
      return
    }
    if (!taskId) {
      void this.hydrate()
      return
    }
    if (this.track(taskId, false)) {
      void this.load(taskId)
    }
  }

  /** Adopt the tasks a resumed or reattached session already has running. */
  async hydrate(): Promise<void> {
    const sessionId = this.deps.nativeSessionId()
    if (this.disposed || !sessionId || this.deps.connection.closed) {
      return
    }
    let items: unknown
    try {
      const raw = await this.deps.connection.call({
        method: 'GET',
        path: `/session/${encodeURIComponent(sessionId)}/background-tasks`,
        timeoutMs: MCODE_BACKGROUND_TASK_TIMEOUT_MS
      })
      items = asRecord(raw)?.items
    } catch (error) {
      this.diagnose(`MiniMax Code background tasks could not be listed: ${message(error)}`)
      return
    }
    if (this.disposed || !Array.isArray(items)) {
      return
    }
    for (const entry of items) {
      const item = asRecord(entry)
      const id = asString(item?.task_id)
      if (!id || isMcodeBackgroundTaskTerminal(asInt(item?.status), asInt(item?.ended_at))) {
        continue
      }
      if (this.track(id, false)) {
        void this.load(id)
      }
    }
  }

  /** Whether a stop target names a tracked background command. */
  owns(taskId: string): boolean {
    const task = this.tasks.get(taskId)
    return task !== undefined && !task.ended && !task.foreign
  }

  async stop(
    taskIds: readonly string[],
    acknowledge?: (acknowledgement: { taskId: string; outcome?: AgentChildWorkOutcome }) => void
  ): Promise<{ cancelled: boolean; stillRunning?: true }> {
    let cancelled = false
    let stillRunning = false
    for (const id of taskIds) {
      const sessionId = this.deps.nativeSessionId()
      if (!this.owns(id) || !sessionId || this.deps.connection.closed) {
        continue
      }
      try {
        await this.deps.connection.call({
          method: 'POST',
          path: `/session/${encodeURIComponent(sessionId)}/background-tasks/${encodeURIComponent(id)}/stop`,
          timeoutMs: MCODE_BACKGROUND_TASK_TIMEOUT_MS
        })
        cancelled = true
        acknowledge?.({ taskId: id, outcome: 'cancelled' })
        void this.load(id)
      } catch (error) {
        stillRunning = true
        this.diagnose(`MiniMax Code could not stop ${id}: ${message(error)}`)
      }
    }
    return { cancelled, ...(stillRunning ? { stillRunning: true as const } : {}) }
  }

  dispose(sessionEnded = true): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    for (const task of this.tasks.values()) {
      clearTimeout(task.pollTimer)
      task.pollTimer = undefined
    }
    if (sessionEnded && [...this.tasks.values()].some((task) => !task.ended && !task.foreign)) {
      this.publish([{ type: 'session-ended', observedAt: this.now() }])
    }
    this.tasks.clear()
  }

  private track(id: string, fromBash: boolean): TrackedMcodeBackgroundTask | undefined {
    if (this.disposed || !isBoundedString(id, AGENT_CHILD_WORK_ID_MAX_LENGTH)) {
      return undefined
    }
    const existing = this.tasks.get(id)
    if (existing) {
      existing.fromBash ||= fromBash
      return existing.ended || existing.foreign ? undefined : existing
    }
    const task: TrackedMcodeBackgroundTask = {
      id,
      fromBash,
      ended: false,
      foreign: false,
      refreshing: false,
      refreshAgain: false
    }
    this.tasks.set(id, task)
    return task
  }

  private async load(id: string): Promise<void> {
    const task = this.tasks.get(id)
    if (!task || task.ended || task.foreign || this.disposed) {
      return
    }
    if (task.refreshing) {
      task.refreshAgain = true
      return
    }
    task.refreshing = true
    const sessionId = this.deps.nativeSessionId()
    let detail: McodeRecord | undefined
    try {
      if (sessionId && !this.deps.connection.closed) {
        const raw = await this.deps.connection.call({
          method: 'GET',
          path: `/session/${encodeURIComponent(sessionId)}/background-tasks/${encodeURIComponent(id)}`,
          timeoutMs: MCODE_BACKGROUND_TASK_TIMEOUT_MS
        })
        detail = asRecord(asRecord(raw)?.task)
      }
    } catch (error) {
      if (mcodeErrorStatus(error) !== 404) {
        this.diagnose(`MiniMax Code background task ${id} could not be read: ${message(error)}`)
      }
    } finally {
      task.refreshing = false
    }
    if (this.disposed || task.ended) {
      return
    }
    const watching = detail === undefined ? true : this.apply(task, detail)
    if (!watching || task.ended) {
      return
    }
    if (task.refreshAgain) {
      task.refreshAgain = false
      void this.load(id)
      return
    }
    this.schedule(task)
  }

  /** Returns whether the task stays worth watching. */
  private apply(task: TrackedMcodeBackgroundTask, detail: McodeRecord): boolean {
    const at = this.now()
    const status = asInt(detail.status)
    const outcome = status === undefined ? undefined : MCODE_BACKGROUND_TASK_OUTCOMES[status]
    if (outcome !== undefined || asInt(detail.ended_at) !== undefined) {
      this.end(task, outcome ?? 'unknown', at)
      return false
    }
    const command = asString(detail.command)
    // A task this tracker never saw start is a command only when its detail says so; subagent tasks stay with the subagent tracker.
    if (!task.fromBash && command === undefined) {
      task.foreign = true
      clearTimeout(task.pollTimer)
      task.pollTimer = undefined
      return false
    }
    const description = asString(detail.display_name)
    const observation: AgentChildWorkLiveObservation = {
      handle: mcodeBackgroundTaskHandle(task.id),
      kind: 'command',
      residency: 'background',
      state:
        (status === undefined ? undefined : MCODE_BACKGROUND_TASK_LIVE_STATES[status]) ?? 'working',
      ...(description ? { description: boundedMcodeLabel(description) } : {}),
      operation: {
        toolName: 'bash',
        ...(command ? { input: boundedMcodeLabel(command) } : {}),
        basis: 'open',
        observedAt: at
      },
      stoppable: true
    }
    const fingerprint = JSON.stringify([observation.state, observation.description, command])
    if (task.publishedLive !== fingerprint) {
      task.publishedLive = fingerprint
      this.publish([{ type: 'live', observedAt: at, child: observation }])
    }
    return true
  }

  private end(task: TrackedMcodeBackgroundTask, outcome: AgentChildWorkOutcome, at: number): void {
    task.ended = true
    clearTimeout(task.pollTimer)
    task.pollTimer = undefined
    this.publish([
      { type: 'ended', observedAt: at, handle: mcodeBackgroundTaskHandle(task.id), outcome }
    ])
    this.pruneEnded()
  }

  private pruneEnded(): void {
    const ended = [...this.tasks.values()].filter((task) => task.ended)
    for (const task of ended.slice(
      0,
      Math.max(0, ended.length - MCODE_BACKGROUND_TASK_ENDED_LIMIT)
    )) {
      this.tasks.delete(task.id)
    }
  }

  /** Events can be missed across a stream restart, so a live task keeps re-reading its own state. */
  private schedule(task: TrackedMcodeBackgroundTask): void {
    if (this.disposed || task.ended || task.pollTimer) {
      return
    }
    const timer = setTimeout(() => {
      task.pollTimer = undefined
      void this.load(task.id)
    }, this.deps.pollIntervalMs ?? MCODE_BACKGROUND_TASK_POLL_MS)
    timer.unref?.()
    task.pollTimer = timer
  }

  private publish(evidence: AgentChildWorkEvidence[]): void {
    if (evidence.length === 0) {
      return
    }
    try {
      this.deps.onEvidence(evidence)
    } catch (error) {
      this.diagnose(`MiniMax Code background task publication failed: ${message(error)}`)
    }
  }

  private diagnose(text: string): void {
    this.deps.onDiagnostic?.(text)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function openMcodeBackgroundTasks(input: {
  connection: McodeConnection
  acquire: StructuredAgentSessionAcquireInput
  deps: Pick<McodeSessionDeps, 'logger' | 'onChildWorkEvidence'>
  nativeSessionId: () => string
}): McodeBackgroundTasks {
  const { connection, acquire, deps, nativeSessionId } = input
  const sessionId = acquire.identity.sessionId
  return new McodeBackgroundTasks({
    connection: {
      call: (request) => connection.call(request),
      get closed() {
        return connection.closed
      }
    },
    nativeSessionId,
    onEvidence: (evidence) => deps.onChildWorkEvidence?.(sessionId, evidence, acquire.events),
    onDiagnostic: (text) =>
      deps.logger.warn(text, { scope: 'minimax-code-background-tasks', sessionId })
  })
}
