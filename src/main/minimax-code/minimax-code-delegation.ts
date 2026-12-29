// MiniMax Code reports its delegated agents as a delegation roster; map it onto Orca's child rows.

import { z } from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { AGENT_CHILD_WORK_LAST_MESSAGE_MAX_LENGTH } from '#shared/agent-status/child-work/agent-status-child-work'
import { normalizeChildWorkText } from '#shared/agent-status/child-work/agent-status-child-work-value-guards'
import { BoundedMap } from '#shared/collections/bounded-map'
import type { NativeChatSubagentState } from '#shared/native-chat/native-chat-types'
import type { AcpDialectNotification, AcpSubagentUpdate } from '../acp/acp-dialects/acp-dialect'

export const MCODE_DELEGATION_UPDATE_METHOD = 'mcode/session/delegation_update'

const memberSchema = lazyZodSchema(() =>
  z.looseObject({
    sessionId: z.string().trim().min(1),
    parentSessionId: z.string().trim().min(1).optional(),
    agentName: z.string().nullish().catch(undefined),
    task: z.string().nullish().catch(undefined),
    status: z.string(),
    errorMessage: z.string().nullish().catch(undefined)
  })
)

const delegationSchema = lazyZodSchema(() =>
  z.looseObject({
    sessionId: z.string().trim().min(1),
    snapshot: z.looseObject({
      rootSessionId: z.string().trim().min(1).optional(),
      members: z.array(memberSchema)
    })
  })
)

type DelegationMember = z.infer<typeof memberSchema>

/** mcode normalizes its delegated statuses before reporting them. */
const MEMBER_STATES: ReadonlyMap<string, NativeChatSubagentState> = new Map([
  ['queued', 'working'],
  ['running', 'working'],
  ['waiting', 'working'],
  ['completed', 'completed'],
  ['failed', 'failed'],
  ['stopped', 'stopped'],
  ['unknown', 'unverifiable']
])

const ENDED_STATES: ReadonlySet<NativeChatSubagentState> = new Set([
  'completed',
  'failed',
  'stopped',
  'unverifiable'
])

type PublishedMember = {
  state: NativeChatSubagentState
  label: string | undefined
  error: string | undefined
}

/** What Orca already published per delegated child, so an unchanged roster entry stays silent. */
const publishedRoster = new BoundedMap<string, Map<string, PublishedMember>>({
  maxEntries: 64
})

function memberState(member: DelegationMember): NativeChatSubagentState {
  return MEMBER_STATES.get(member.status) ?? 'unverifiable'
}

function memberLabel(member: DelegationMember): string | undefined {
  return member.task?.trim() || member.agentName?.trim() || undefined
}

function memberError(member: DelegationMember): string | undefined {
  if (memberState(member) !== 'failed') {
    return undefined
  }
  return normalizeChildWorkText(
    member.errorMessage?.trim() || undefined,
    AGENT_CHILD_WORK_LAST_MESSAGE_MAX_LENGTH
  )
}

/** A child that ended and runs again is a new run under the same session id. */
function memberUpdates(
  rootSessionId: string,
  member: DelegationMember,
  previous: PublishedMember | undefined
): AcpSubagentUpdate | undefined {
  const state = memberState(member)
  if (member.sessionId === rootSessionId) {
    return undefined
  }
  const label = memberLabel(member)
  const error = memberError(member)
  if (
    previous &&
    previous.state === state &&
    previous.label === label &&
    previous.error === error
  ) {
    return undefined
  }
  const restarted =
    previous !== undefined && ENDED_STATES.has(previous.state) && !ENDED_STATES.has(state)
  return {
    id: member.sessionId,
    state,
    ...(label ? { label } : {}),
    ...(error ? { error } : {}),
    ...(restarted ? { restart: true as const } : {}),
    ...(member.parentSessionId && member.parentSessionId !== rootSessionId
      ? { ownerId: member.parentSessionId }
      : {})
  }
}

/** mcode's delegation roster: every delegated agent of the session, with its own status. */
export function minimaxCodeDelegationNotification(
  method: string,
  params: unknown
): AcpDialectNotification | undefined {
  if (method !== MCODE_DELEGATION_UPDATE_METHOD) {
    return undefined
  }
  const parsed = delegationSchema.safeParse(params)
  if (!parsed.success) {
    return { disposition: 'ignore' }
  }
  const { sessionId, snapshot } = parsed.data
  const rootSessionId = snapshot.rootSessionId ?? sessionId
  const previous = publishedRoster.get(rootSessionId) ?? new Map<string, PublishedMember>()
  const updates: AcpSubagentUpdate[] = []
  for (const member of snapshot.members) {
    const update = memberUpdates(rootSessionId, member, previous.get(member.sessionId))
    if (!update) {
      continue
    }
    updates.push(update)
    previous.set(member.sessionId, {
      state: memberState(member),
      label: update.label,
      error: update.error
    })
  }
  publishedRoster.set(rootSessionId, previous)
  if (updates.length === 0) {
    return { disposition: 'ignore' }
  }
  return { disposition: 'map', subagents: updates }
}
