// MiniMax Code reports its delegated agents as a delegation roster; map it onto Orca's child rows.

import { z } from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { AGENT_CHILD_WORK_LAST_MESSAGE_MAX_LENGTH } from '#shared/agent-status/child-work/agent-status-child-work'
import { normalizeChildWorkText } from '#shared/agent-status/child-work/agent-status-child-work-value-guards'
import { BoundedMap } from '#shared/collections/bounded-map'
import type { NativeChatSubagentState } from '#shared/native-chat/native-chat-types'
import type {
  AcpDialectNotification,
  AcpNotificationFollowUp,
  AcpSubagentUpdate
} from '../acp/acp-dialects/acp-dialect'
import { readAcpSessionEvent } from '../acp/protocol/acp-session-events'

export const MCODE_DELEGATION_UPDATE_METHOD = 'mcode/session/delegation_update'
export const MCODE_DELEGATION_TRANSCRIPT_METHOD = 'mcode/session/delegation/transcript'
const MCODE_DELEGATION_TRANSCRIPT_EVENT = 'mcode/session/delegation_transcript_update'
const TRANSCRIPT_PAGE_LIMIT = 100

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
  if (method === MCODE_DELEGATION_TRANSCRIPT_EVENT) {
    return delegationTranscriptEvent(params)
  }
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

const transcriptReplySchema = lazyZodSchema(() =>
  z.looseObject({
    targetSessionId: z.string().optional(),
    updates: z.array(z.unknown())
  })
)

const transcriptEventSchema = lazyZodSchema(() =>
  z.looseObject({
    rootSessionId: z.string().trim().min(1),
    targetSessionId: z.string().trim().min(1),
    update: z.unknown().optional(),
    state: z.enum(['completed', 'failed', 'stopped']).optional()
  })
)

/** A transcript response's SessionUpdate, replayed as an update of the child's own session. */
function delegationTranscriptEvent(params: unknown): AcpDialectNotification | undefined {
  const parsed = transcriptEventSchema.safeParse(params)
  if (!parsed.success) {
    return { disposition: 'ignore' }
  }
  const { rootSessionId, targetSessionId, update, state } = parsed.data
  if (update !== undefined) {
    const event = readAcpSessionEvent({ sessionId: rootSessionId, update })
    if (event?.kind !== 'known') {
      return { disposition: 'ignore' }
    }
    return {
      disposition: 'map',
      child: {
        rootSessionId,
        agentId: targetSessionId,
        updateOnly: true,
        update: event.notification
      }
    }
  }
  return state === undefined
    ? { disposition: 'ignore' }
    : {
        disposition: 'map',
        child: { rootSessionId, agentId: targetSessionId, state }
      }
}

/** Subagent ids whose transcript was requested, keyed by root and state snapshot. */
const requestedTranscripts = new BoundedMap<string, true>({ maxEntries: 4096 })

/** A delegated agent ended: fetch its transcript so its own rows and final reply fill the subagent view. */
export function afterMinimaxCodeDelegationNotification(
  method: string,
  params: unknown,
  host: AcpNotificationFollowUp
): void {
  if (method !== MCODE_DELEGATION_UPDATE_METHOD) {
    return
  }
  const parsed = delegationSchema.safeParse(params)
  if (!parsed.success) {
    return
  }
  const { sessionId, snapshot } = parsed.data
  const rootSessionId = snapshot.rootSessionId ?? sessionId
  for (const member of snapshot.members) {
    if (member.sessionId === rootSessionId) {
      continue
    }
    const state = memberState(member)
    if (state !== 'completed' && state !== 'failed' && state !== 'stopped') {
      continue
    }
    const key = `${rootSessionId}|${member.sessionId}|${state}`
    if (requestedTranscripts.has(key)) {
      continue
    }
    requestedTranscripts.set(key, true)
    host.diagnose?.(`transcript request ${member.sessionId} ${state}`)
    void host
      .requestExtension(MCODE_DELEGATION_TRANSCRIPT_METHOD, {
        sessionId,
        targetSessionId: member.sessionId,
        limit: TRANSCRIPT_PAGE_LIMIT
      })
      .then((reply) => {
        const transcript = transcriptReplySchema.safeParse(reply)
        if (!transcript.success) {
          host.diagnose?.(`transcript reply invalid: ${JSON.stringify(reply).slice(0, 200)}`)
          return
        }
        host.diagnose?.(
          `transcript reply ${member.sessionId} updates=${transcript.data.updates.length}`
        )
        const probe = transcript.data.updates[0]
        host.diagnose?.(
          `transcript update kind=${readAcpSessionEvent({ sessionId: rootSessionId, update: probe })?.kind ?? 'null'} json=${JSON.stringify(probe).slice(0, 500)}`
        )
        for (const update of transcript.data.updates) {
          host.emit(MCODE_DELEGATION_TRANSCRIPT_EVENT, {
            rootSessionId,
            targetSessionId: member.sessionId,
            update
          })
        }
        host.emit(MCODE_DELEGATION_TRANSCRIPT_EVENT, {
          rootSessionId,
          targetSessionId: member.sessionId,
          state
        })
      })
      .catch((error: unknown) => {
        host.diagnose?.(`transcript request failed: ${String(error)}`)
      })
  }
}
