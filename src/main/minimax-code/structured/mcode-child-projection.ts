// Projects a polled child session transcript onto journal timeline events under its own subagent thread.

import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalToolCallItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type {
  ProviderTimelineEvent,
  ProviderTimelineJoin
} from '../../native-chat/agent-session-timeline/provider-timeline-event'
import {
  boundToolInput,
  JOURNAL_RUNNING_PREVIEW_LIMITS,
  journalToolPayload
} from '../../native-chat/agent-session-journal/item-lifecycle/journal-payload-bounds'
import { asInt, asString } from '../app-server/protocol'
import type { McodeSessionMessage } from '../app-server/subagent-protocol'
import { mcodeToolInput, mcodeToolOutput, mcodeToolStatus } from './mcode-structured-events-tools'
import {
  MCODE_MESSAGE_KIND_SYSTEM,
  MCODE_TOOL_STATUS_PREPARING,
  mcodeToolCallState,
  type McodeChild
} from './mcode-subagents-types'

type ChildProducer = { agentId: string; producerKind: 'agent' }

export class McodeChildProjector {
  constructor(private readonly apply: (events: ProviderTimelineEvent[]) => void) {}

  project(child: McodeChild, messages: readonly McodeSessionMessage[]): void {
    const events: ProviderTimelineEvent[] = []
    const join: ProviderTimelineJoin = { thread: child.id, scope: AGENT_JOURNAL_THREAD_SCOPE }
    const producer: ChildProducer = { agentId: child.id, producerKind: 'agent' }
    for (const message of messages) {
      if (message.role !== 'assistant' || asInt(message.msg_type) === MCODE_MESSAGE_KIND_SYSTEM) {
        continue
      }
      const msgId = message.msg_id
      const finished = asString(message.finish_reason) !== undefined
      this.projectText(
        child,
        msgId,
        'reasoning',
        asString(message.thinking_content),
        finished,
        join,
        producer,
        events
      )
      this.projectTools(child, message, join, producer, events)
      this.projectText(
        child,
        msgId,
        'assistant',
        asString(message.msg_content),
        finished,
        join,
        producer,
        events
      )
    }
    if (events.length > 0) {
      this.apply(events)
    }
  }

  private projectText(
    child: McodeChild,
    msgId: string,
    channel: 'reasoning' | 'assistant',
    value: string | undefined,
    finished: boolean,
    join: ProviderTimelineJoin,
    producer: ChildProducer,
    events: ProviderTimelineEvent[]
  ): void {
    const slot = child.streams.get(msgId) ?? {
      reasoning: { key: `reasoning:${msgId}`, length: 0, open: false },
      assistant: { key: `assistant:${msgId}`, length: 0, open: false }
    }
    child.streams.set(msgId, slot)
    const state = slot[channel]
    if (value !== undefined && value.length > state.length) {
      events.push({
        type: 'text.delta',
        item: { stream: state.key },
        channel,
        text: value.slice(state.length),
        join,
        producer
      })
      state.length = value.length
      state.open = true
    }
    if (finished && state.open) {
      state.open = false
      events.push({ type: 'text.close', item: { stream: state.key }, join })
    }
  }

  private projectTools(
    child: McodeChild,
    message: McodeSessionMessage,
    join: ProviderTimelineJoin,
    producer: ChildProducer,
    events: ProviderTimelineEvent[]
  ): void {
    for (const call of message.tool_calls ?? []) {
      const name = asString(call.tool_name) ?? 'Tool'
      const callId = asString(call.tool_call_id)
      const itemId = `tool:${callId ?? `${name}:${message.msg_id}`}`
      const status = mcodeToolStatus(call.tool_call_status)
      if (status === MCODE_TOOL_STATUS_PREPARING) {
        continue
      }
      const resultText = asString(call.tool_call_result_data)
      const state = mcodeToolCallState(status, resultText)
      const input = mcodeToolInput(asString(call.tool_call_args))
      const output = resultText === undefined ? undefined : mcodeToolOutput(resultText)
      const previous = child.tools.get(itemId)
      const body: AgentJournalToolCallItem = {
        kind: 'tool-call',
        name,
        ...(callId ? { callId } : {}),
        input: state === 'running' ? boundToolInput(input, JOURNAL_RUNNING_PREVIEW_LIMITS) : input,
        state,
        ...(output === undefined
          ? previous?.body.output
            ? { output: previous.body.output }
            : {}
          : { output: journalToolPayload(output, state === 'running') })
      }
      const signature = JSON.stringify({ state, input, output })
      if (previous?.signature === signature) {
        continue
      }
      child.tools.set(itemId, { state, body, signature })
      events.push({
        type: state === 'running' ? (previous ? 'item.update' : 'item.open') : 'item.close',
        item: itemId,
        body,
        join,
        producer
      })
    }
  }
}
