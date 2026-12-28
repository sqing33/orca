// In-memory child and task-index state for MiniMax Code subagents; no timers or I/O.

import { asString } from '../app-server/protocol'
import type {
  McodeSubagentExecution,
  McodeSubagentStatus,
  McodeTaskSpawn
} from '../app-server/subagent-protocol'
import { emptyMcodeChild } from './mcode-subagents-evidence'
import type { McodeHydratedSubagent } from './mcode-subagents-hydrate'
import {
  MCODE_SUBAGENT_OUTCOMES,
  normalizedMcodeModel,
  type McodeChild
} from './mcode-subagents-types'

const MAX_TASK_INDEX = 256

export class McodeSubagentStore {
  private readonly children = new Map<string, McodeChild>()
  private readonly taskIndex = new Map<string, string>()

  get(id: string): McodeChild | undefined {
    return this.children.get(id)
  }

  values(): Iterable<McodeChild> {
    return this.children.values()
  }

  taskChild(taskId: string): string | undefined {
    return this.taskIndex.get(taskId)
  }

  bindTask(taskId: string, childId: string): void {
    this.taskIndex.set(taskId, childId)
    while (this.taskIndex.size > MAX_TASK_INDEX) {
      const oldest = this.taskIndex.keys().next().value
      if (!oldest || oldest === taskId) {
        break
      }
      this.taskIndex.delete(oldest)
    }
  }

  registerSpawn(spawn: McodeTaskSpawn, at: number): McodeChild | undefined {
    if (spawn.taskId) {
      this.bindTask(spawn.taskId, spawn.childSessionId)
    }
    const runId = spawn.subTurnId ?? spawn.taskId
    const existing = this.children.get(spawn.childSessionId)
    let child = existing ?? this.child(spawn.childSessionId, runId, at)
    if (existing) {
      const taskChanged =
        spawn.taskId !== undefined &&
        existing.taskId !== undefined &&
        spawn.taskId !== existing.taskId
      const runChanged =
        !spawn.taskId &&
        runId !== undefined &&
        existing.runId !== undefined &&
        runId !== existing.runId
      if (existing.ended) {
        if (!taskChanged && !runChanged) {
          return undefined
        }
        child = this.restart(existing, runId, at)
      } else if (taskChanged || runChanged) {
        child = this.restart(existing, runId, at)
      }
    }
    child.taskId = spawn.taskId ?? child.taskId
    child.description = spawn.description ?? child.description
    child.agentName = spawn.agentName ?? child.agentName
    child.agentDisplayName = spawn.agentDisplayName ?? child.agentDisplayName
    child.model = normalizedMcodeModel(spawn.model) ?? child.model
    child.effort = spawn.effort ?? child.effort
    return child
  }

  observeExecution(
    execution: McodeSubagentExecution,
    status: McodeSubagentStatus,
    parentSessionId: string,
    at: number
  ): McodeChild | undefined {
    const childId = asString(execution.child_session_id)
    if (asString(execution.parent_session_id) !== parentSessionId || !childId) {
      return undefined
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
    if (status !== 'started' && !child.ended) {
      child.terminal = MCODE_SUBAGENT_OUTCOMES[status]
    }
    return child
  }

  adoptHydrated(candidate: McodeHydratedSubagent, at: number): McodeChild {
    const existing = this.children.get(candidate.childId)
    if (existing && !existing.ended) {
      const newTask = Boolean(
        candidate.taskId && existing.taskId && candidate.taskId !== existing.taskId
      )
      const child = newTask
        ? this.restart(existing, candidate.runId ?? candidate.taskId, at)
        : existing
      this.applyCandidate(child, candidate)
      return child
    }
    const runId = candidate.runId ?? candidate.taskId ?? existing?.runId
    const fresh: McodeChild = {
      ...emptyMcodeChild(candidate.childId, runId, at),
      ...(existing?.lastMessages.length
        ? { baselineMsgIds: new Set(existing.lastMessages.map((message) => message.msg_id)) }
        : {}),
      restartPending: true
    }
    this.applyCandidate(fresh, candidate)
    this.children.set(fresh.id, fresh)
    return fresh
  }

  private applyCandidate(child: McodeChild, candidate: McodeHydratedSubagent): void {
    child.taskId = candidate.taskId ?? child.taskId
    child.description = candidate.description ?? child.description
    child.agentName = candidate.agentName ?? child.agentName
    child.agentDisplayName = candidate.agentDisplayName ?? child.agentDisplayName
    child.model = candidate.model ?? child.model
    child.effort = candidate.effort ?? child.effort
    if (candidate.taskId) {
      this.bindTask(candidate.taskId, child.id)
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

  private restart(child: McodeChild, runId: string | undefined, at: number): McodeChild {
    const baseline =
      child.lastMessages.length > 0
        ? new Set(child.lastMessages.map((message) => message.msg_id))
        : undefined
    const next: McodeChild = {
      ...emptyMcodeChild(child.id, runId, at),
      ...(child.taskId ? { taskId: child.taskId } : {}),
      ...(child.agentName ? { agentName: child.agentName } : {}),
      ...(child.agentDisplayName ? { agentDisplayName: child.agentDisplayName } : {}),
      ...(child.description ? { description: child.description } : {}),
      ...(child.model ? { model: child.model } : {}),
      ...(child.effort ? { effort: child.effort } : {}),
      restartPending: true,
      ...(baseline ? { baselineMsgIds: baseline } : {})
    }
    this.children.set(child.id, next)
    return next
  }
}
