// Text/reasoning stream state for MiniMax Code timeline projection.

import type {
  ProviderTimelineEvent,
  ProviderTimelineTextChannel
} from '../../native-chat/agent-session-timeline/provider-timeline-event'

type OpenTextStream = { channel: ProviderTimelineTextChannel }

export class McodeTextStreams {
  private readonly streams = new Map<string, OpenTextStream>()

  clear(): void {
    this.streams.clear()
  }

  emitDelta(
    key: string,
    channel: ProviderTimelineTextChannel,
    text: string,
    events: ProviderTimelineEvent[]
  ): void {
    if (text.length === 0) {
      return
    }
    this.streams.set(key, { channel })
    events.push({ type: 'text.delta', item: { stream: key }, channel, text })
  }

  emitFull(
    key: string,
    channel: ProviderTimelineTextChannel,
    text: string,
    events: ProviderTimelineEvent[]
  ): void {
    const open = this.streams.get(key)
    if (open) {
      this.streams.delete(key)
      events.push({
        type: 'text.close',
        item: { stream: key },
        ...(text.length > 0 ? { text } : {})
      })
      return
    }
    if (text.length === 0) {
      return
    }
    events.push({ type: 'text.delta', item: { stream: key }, channel, text })
    events.push({ type: 'text.close', item: { stream: key } })
  }

  closeAll(events: ProviderTimelineEvent[]): void {
    for (const key of this.streams.keys()) {
      events.push({ type: 'text.close', item: { stream: key } })
    }
    this.streams.clear()
  }
}
