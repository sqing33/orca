// Rebuilds task-to-child bindings and running child candidates from mcode's live APIs after (re)open.

import { asInt, asRecord, asString } from '../app-server/protocol'
import type { McodeTaskSpawn } from '../app-server/subagent-protocol'
import { isMcodeBackgroundTaskTerminal } from './mcode-background-task-frames'
import { McodeParentFrameDecoder } from './mcode-parent-frame-decoder'
import { fetchMcodeParentMessages, fetchMcodeTaskDetail } from './mcode-subagents-poll'
import { MCODE_POLL_TIMEOUT_MS, type McodeSubagentsConnection } from './mcode-subagents-types'

export type McodeHydratedSubagent = {
  childId: string
  taskId?: string
  runId?: string
  description?: string
  agentName?: string
  agentDisplayName?: string
  model?: string
  effort?: string
}

export type McodeHydrationSnapshot = {
  bindings: (readonly [string, string])[]
  active: McodeHydratedSubagent[]
}

type ChildMeta = Partial<Omit<McodeTaskSpawn, 'childSessionId' | 'toolCallId'>>

export async function fetchMcodeSubagentHydration(
  connection: McodeSubagentsConnection,
  parentId: string,
  agentName: string
): Promise<McodeHydrationSnapshot> {
  const taskToChild = new Map<string, string>()
  const metaByChild = new Map<string, ChildMeta>()
  const historyDecoder = new McodeParentFrameDecoder()

  const mergeMeta = (childId: string, meta: ChildMeta): void => {
    const prev = metaByChild.get(childId) ?? {}
    metaByChild.set(childId, {
      ...prev,
      ...Object.fromEntries(Object.entries(meta).filter(([, value]) => value !== undefined))
    })
  }

  const bind = (taskId: string, childId: string): void => {
    taskToChild.set(taskId, childId)
  }

  const applyFrame = (frame: ReturnType<McodeParentFrameDecoder['decode']>[number]): void => {
    if (frame.kind === 'spawn') {
      if (frame.spawn.taskId) {
        bind(frame.spawn.taskId, frame.spawn.childSessionId)
      }
      mergeMeta(frame.spawn.childSessionId, frame.spawn)
      return
    }
    if (frame.kind === 'task-info') {
      if (frame.task.childSessionId) {
        bind(frame.task.taskId, frame.task.childSessionId)
        mergeMeta(frame.task.childSessionId, {
          ...(frame.task.description ? { description: frame.task.description } : {}),
          ...(frame.task.agentName ? { agentName: frame.task.agentName } : {})
        })
      }
      return
    }
    if (frame.kind === 'task-append') {
      const append = frame.append
      if (!append.accepted) {
        return
      }
      const childId =
        append.childSessionId ??
        taskToChild.get(append.taskId) ??
        (append.parentTaskId ? taskToChild.get(append.parentTaskId) : undefined)
      if (childId) {
        bind(append.taskId, childId)
      }
    }
  }

  const parentMessages = await fetchMcodeParentMessages(connection, parentId, 2)
  const historyFrames = (parentMessages ?? []).flatMap((message) =>
    historyDecoder.decode({ type: 2, agent_message: message })
  )
  // Second pass resolves chained task_append links whose target task-info arrived later in the list.
  for (let pass = 0; pass < 2; pass += 1) {
    for (const frame of historyFrames) {
      applyFrame(frame)
    }
  }

  const activeTaskByChild = new Map<string, string>()
  const rawBg = await connection
    .call({
      method: 'GET',
      path: `/session/${encodeURIComponent(parentId)}/background-tasks`,
      timeoutMs: MCODE_POLL_TIMEOUT_MS
    })
    .catch(() => undefined)
  const bgItems = Array.isArray(asRecord(rawBg)?.items) ? (asRecord(rawBg)!.items as unknown[]) : []
  const liveIds = bgItems
    .map((entry) => asRecord(entry))
    .filter(
      (item) =>
        item &&
        item.is_deleted !== true &&
        !isMcodeBackgroundTaskTerminal(asInt(item.status), asInt(item.ended_at)) &&
        asString(item.task_id) !== undefined
    )
    .sort((a, b) => (asInt(a?.created_at) ?? 0) - (asInt(b?.created_at) ?? 0))
    .slice(0, 24)
    .map((item) => asString(item?.task_id)!)

  const details = await Promise.all(
    liveIds.map((id) => fetchMcodeTaskDetail(connection, parentId, id))
  )
  for (let i = 0; i < liveIds.length; i += 1) {
    const taskId = liveIds[i]!
    const detail = details[i]
    if (!detail || asString(detail.command) !== undefined) {
      continue
    }
    const childId = taskToChild.get(taskId)
    if (childId) {
      activeTaskByChild.set(childId, taskId)
    }
  }

  const treeMetaByChild = new Map<string, { title?: string; agentName?: string }>()
  const treeRunningIds = new Set<string>()
  await collectTreeChildren(connection, agentName, parentId, treeRunningIds, treeMetaByChild)

  const activeIds = new Set<string>([...activeTaskByChild.keys(), ...treeRunningIds])
  const active: McodeHydratedSubagent[] = []
  for (const childId of activeIds) {
    const meta = metaByChild.get(childId)
    const treeMeta = treeMetaByChild.get(childId)
    const taskId = activeTaskByChild.get(childId)
    const runId = taskId ?? meta?.subTurnId
    active.push({
      childId,
      ...(taskId ? { taskId } : {}),
      ...(runId ? { runId } : {}),
      ...(meta?.description || treeMeta?.title
        ? { description: meta?.description ?? treeMeta?.title }
        : {}),
      ...(meta?.agentName || treeMeta?.agentName
        ? { agentName: meta?.agentName ?? treeMeta?.agentName }
        : {}),
      ...(meta?.agentDisplayName ? { agentDisplayName: meta.agentDisplayName } : {}),
      ...(meta?.model ? { model: meta.model } : {}),
      ...(meta?.effort ? { effort: meta.effort } : {})
    })
  }
  return {
    bindings: [...taskToChild.entries()].map(([taskId, childId]) => [taskId, childId] as const),
    active
  }
}

async function collectTreeChildren(
  connection: McodeSubagentsConnection,
  agentName: string,
  parentId: string,
  runningIds: Set<string>,
  metaByChild: Map<string, { title?: string; agentName?: string }>
): Promise<void> {
  let cursor: string | undefined
  for (let page = 0; page < 4; page += 1) {
    const query = `limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    const raw = await connection
      .call({
        method: 'GET',
        path: `/agent/${encodeURIComponent(agentName)}/session/tree?${query}`,
        timeoutMs: MCODE_POLL_TIMEOUT_MS
      })
      .catch(() => undefined)
    const sessions = asRecord(raw)?.sessions
    if (!Array.isArray(sessions)) {
      return
    }
    for (const entry of sessions) {
      const node = asRecord(entry)
      const rootSession = asRecord(node?.session)
      if (asString(rootSession?.session_id) !== parentId) {
        continue
      }
      const children = Array.isArray(node?.child_sessions) ? node.child_sessions : []
      for (const childEntry of children) {
        const child = asRecord(childEntry)
        const childId = asString(child?.session_id)
        if (!childId) {
          continue
        }
        const title = asString(child?.title)
        const childAgent = asString(child?.agent_name)
        metaByChild.set(childId, {
          ...(title ? { title } : {}),
          ...(childAgent ? { agentName: childAgent } : {})
        })
        const statusType = asInt(asRecord(child?.status)?.status_type)
        if (statusType === 1) {
          runningIds.add(childId)
        }
      }
      return
    }
    const record = asRecord(raw)
    const next = asString(record?.next_cursor) ?? asString(record?.nextCursor)
    const hasMore = record?.has_more === true || record?.hasMore === true
    if (!hasMore || !next || next === cursor) {
      return
    }
    cursor = next
  }
}
