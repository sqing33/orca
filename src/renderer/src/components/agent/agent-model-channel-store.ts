import { useSyncExternalStore } from 'react'
import { createListenerSet } from '../../../../shared/collections/listener-set'

/** Last model channel picked per agent, so opening the picker resumes on the same tab. */
export const AGENT_MODEL_CHANNEL_STORAGE_KEY = 'orca.agentPicker.modelChannel.v1'

type ChannelMemory = Record<string, string>

let cache: ChannelMemory | null = null
const listeners = createListenerSet()

function readAll(): ChannelMemory {
  if (cache !== null) {
    return cache
  }
  try {
    const raw =
      typeof window === 'undefined'
        ? null
        : window.localStorage.getItem(AGENT_MODEL_CHANNEL_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const memory: ChannelMemory = {}
      for (const [agent, channel] of Object.entries(parsed)) {
        if (typeof channel === 'string' && channel.length > 0) {
          memory[agent] = channel
        }
      }
      cache = memory
      return memory
    }
  } catch {
    /* storage unavailable or corrupt: fall through to an empty memory */
  }
  cache = {}
  return cache
}

function writeAll(memory: ChannelMemory): void {
  cache = memory
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(AGENT_MODEL_CHANNEL_STORAGE_KEY, JSON.stringify(memory))
    }
  } catch {
    /* memory stays in the module cache for this window */
  }
  listeners.notify()
}

export function getRememberedModelChannel(agent: string): string | undefined {
  return readAll()[agent]
}

export function rememberModelChannel(agent: string, channelId: string | undefined): void {
  const all = readAll()
  if (channelId === undefined || channelId.length === 0) {
    if (all[agent] === undefined) {
      return
    }
    const next = { ...all }
    delete next[agent]
    writeAll(next)
    return
  }
  if (all[agent] === channelId) {
    return
  }
  writeAll({ ...all, [agent]: channelId })
}

export function useRememberedModelChannel(agent: string | undefined): {
  channel: string | undefined
  remember: (channelId: string | undefined) => void
} {
  const channel = useSyncExternalStore(
    listeners.subscribe,
    () => (agent ? getRememberedModelChannel(agent) : undefined),
    () => undefined
  )
  return {
    channel,
    remember: (channelId) => {
      if (agent) {
        rememberModelChannel(agent, channelId)
      }
    }
  }
}
