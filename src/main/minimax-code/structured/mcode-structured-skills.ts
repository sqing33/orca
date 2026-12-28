// Per-session skill command cache backed by mcode's `/runtime/skills` endpoint.

import type { AgentSessionSlashCommand } from '../../../shared/agent-session/agent-session-wire'
import type { McodeConnection } from '../app-server/connection'
import { parseMcodeRuntimeSkills } from '../app-server/skill-protocol'
import { MCODE_POLL_TIMEOUT_MS } from './mcode-subagents-types'

type SkillSessionOwner = {
  nativeSessionId: string
  connection: Pick<McodeConnection, 'call' | 'closed'>
  input: { events?: { publish(): void } }
}

type SkillCacheEntry = {
  commands?: AgentSessionSlashCommand[]
  inflight?: Promise<void>
}

const caches = new WeakMap<SkillSessionOwner, SkillCacheEntry>()

function entryFor(owner: SkillSessionOwner): SkillCacheEntry {
  let entry = caches.get(owner)
  if (!entry) {
    entry = {}
    caches.set(owner, entry)
  }
  return entry
}

export function readMcodeSkills(
  owner: SkillSessionOwner | undefined
): AgentSessionSlashCommand[] | undefined {
  return owner ? caches.get(owner)?.commands : undefined
}

export const mcodeSkillReads = {
  read: readMcodeSkills,
  refresh: refreshMcodeSkills
}

export function updateMcodeSkillList(
  current: AgentSessionSlashCommand[] | undefined,
  next: AgentSessionSlashCommand[]
): AgentSessionSlashCommand[] {
  return current && JSON.stringify(current) === JSON.stringify(next) ? current : next
}

export async function fetchMcodeSkillCommands(
  connection: Pick<McodeConnection, 'call'>,
  nativeSessionId: string
): Promise<AgentSessionSlashCommand[] | undefined> {
  const sessionParam = `session_id=${encodeURIComponent(nativeSessionId)}&include_plugin_skills=true`
  const primary = await connection
    .call({
      method: 'GET',
      path: `/runtime/skills?${sessionParam}`,
      timeoutMs: MCODE_POLL_TIMEOUT_MS
    })
    .catch(() => undefined)
  const parsed = parseMcodeRuntimeSkills(primary)
  if (parsed) {
    return parsed
  }
  const fallback = await connection
    .call({
      method: 'GET',
      path: '/skills?include_plugin_skills=true',
      timeoutMs: MCODE_POLL_TIMEOUT_MS
    })
    .catch(() => undefined)
  return parseMcodeRuntimeSkills(fallback)
}

export function refreshMcodeSkills(owner: SkillSessionOwner | undefined): Promise<void> {
  if (!owner || !owner.nativeSessionId || owner.connection.closed) {
    return Promise.resolve()
  }
  const entry = entryFor(owner)
  if (!entry.inflight) {
    entry.inflight = fetchMcodeSkillCommands(owner.connection, owner.nativeSessionId)
      .then((next) => {
        if (!next || owner.connection.closed) {
          return
        }
        const updated = updateMcodeSkillList(entry.commands, next)
        if (updated !== entry.commands) {
          entry.commands = updated
          owner.input.events?.publish()
        }
      })
      .catch(() => undefined)
      .finally(() => {
        entry.inflight = undefined
      })
  }
  return entry.inflight
}
