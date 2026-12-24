import type { AgentSessionModelChannel } from '../../../../shared/agent-session/options/model-catalog/agent-session-model-option'

/** Tab value for the channel that shows every channel's models. */
export const ALL_MODEL_CHANNELS = ''

/** Distinct channels in first-seen order (`label` is the host's display name). */
export function agentModelChannels<T extends { channel?: AgentSessionModelChannel }>(
  rows: readonly T[]
): AgentSessionModelChannel[] {
  const seen = new Map<string, AgentSessionModelChannel>()
  for (const row of rows) {
    if (row.channel && !seen.has(row.channel.id)) {
      seen.set(row.channel.id, row.channel)
    }
  }
  return [...seen.values()]
}

/** Undefined filters nothing; an unknown saved channel also falls back to every channel. */
export function filterModelChoicesByChannel<T extends { channel?: AgentSessionModelChannel }>(
  rows: readonly T[],
  channelId: string | undefined
): readonly T[] {
  return channelId === undefined ? rows : rows.filter((row) => row.channel?.id === channelId)
}
