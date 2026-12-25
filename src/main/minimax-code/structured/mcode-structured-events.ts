// Projects MiniMax Code prompt-stream frames onto Orca journal timeline events.

import type { AgentJournalToolCallItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  boundToolInput,
  JOURNAL_RUNNING_PREVIEW_LIMITS,
  journalToolPayload
} from '../../native-chat/agent-session-journal/item-lifecycle/journal-payload-bounds'
import type { ProviderTimelineEvent } from '../../native-chat/agent-session-timeline/provider-timeline-event'
import { asInt, asRecord, asString, contentText, type McodeRecord } from '../app-server/protocol'
import { mcodeToolInput, mcodeToolOutput, mcodeToolStatus } from './mcode-structured-events-tools'
import {
  mcodeUsageEvent,
  readMcodeUsage,
  type McodeUsageState
} from './mcode-structured-events-usage'
import { McodeTextStreams } from './mcode-structured-events-text'
import { minimaxTurnStatus, type McodeTerminalStatus } from './mcode-structured-status'

const MESSAGE_KIND_SYSTEM = 3
const TOOL_STATUS_PREPARING = 4

export class McodeTimelineTranslator {
  private active = false
  private turnId: string | undefined
  private readonly text = new McodeTextStreams()
  private readonly tools = new Map<string, AgentJournalToolCallItem>()
  private readonly closedTools = new Map<string, string>()
  private readonly toolArgs = new Map<string, string>()
  private anonymousTools = 0
  private anonymousChunks = 0
  private lastUsage: McodeUsageState = {}

  constructor(private readonly now: () => number = Date.now) {}

  get isActive(): boolean {
    return this.active
  }

  get turn(): string | undefined {
    return this.turnId
  }

  /** Opens the host-owned turn. The caller applies these events before dispatching the prompt. */
  open(clientMessageId: string, requestedAt: number, turnId: string): ProviderTimelineEvent[] {
    this.beginTurn(turnId)
    return [
      { type: 'turn.open', turn: turnId, at: requestedAt },
      {
        type: 'input.accepted',
        clientMessageId,
        requestedAt,
        join: { turn: turnId }
      }
    ]
  }

  /** Opens a turn the provider started on its own (a finished background task woke the session). */
  openProviderTurn(turnId: string, at: number): ProviderTimelineEvent[] {
    this.beginTurn(turnId)
    return [{ type: 'turn.open', turn: turnId, at }]
  }

  /** Marks a turn the journal already has running as active without emitting `turn.open`. */
  adopt(turnId: string): void {
    this.beginTurn(turnId)
  }

  private beginTurn(turnId: string): void {
    this.active = true
    this.turnId = turnId
    this.text.clear()
    this.tools.clear()
    this.closedTools.clear()
    this.toolArgs.clear()
    this.anonymousTools = 0
    this.anonymousChunks = 0
    this.lastUsage = {}
  }

  /** Projects one decoded SSE frame; terminal frames close every streamed item and the turn. */
  projectFrame(frame: McodeRecord, at = this.now()): ProviderTimelineEvent[] {
    if (!this.active) {
      return []
    }
    const events = this.usageEvents(frame, at)
    const type = frame.type
    if (typeof type === 'string') {
      if (type === 'session_status') {
        const status = asRecord(frame.session_status)
        const terminal = minimaxTurnStatus(status?.type)
        if (terminal !== 'running') {
          events.push(...this.closeTurn(terminal, at))
        }
      }
      return events
    }
    switch (type) {
      case 2: {
        const message = asRecord(frame.agent_message)
        if (message) {
          events.push(...this.projectMessage(message, at))
        }
        break
      }
      case 6: {
        const chunk = asRecord(frame.agent_message_chunk)
        if (chunk) {
          events.push(...this.projectChunk(chunk, at))
        }
        break
      }
      case 3: {
        const payload = asRecord(frame.payload) ?? {}
        const text = asString(payload.message) ?? asString(asRecord(payload.trace)?.message)
        if (text) {
          events.push({ type: 'activity', text })
        }
        break
      }
      default:
        break
    }
    return events
  }

  /** Closes whatever is open when the provider process dies mid-turn. */
  abort(at = this.now()): ProviderTimelineEvent[] {
    if (!this.active) {
      return []
    }
    return this.closeTurn('interrupted', at)
  }

  private usageEvents(frame: McodeRecord, at: number): ProviderTimelineEvent[] {
    const next = readMcodeUsage(frame)
    if (!next) {
      return []
    }
    const changed =
      next.usedTokens !== this.lastUsage.usedTokens ||
      next.windowTokens !== this.lastUsage.windowTokens ||
      next.inputTokens !== this.lastUsage.inputTokens ||
      next.cacheReadTokens !== this.lastUsage.cacheReadTokens ||
      next.outputTokens !== this.lastUsage.outputTokens
    if (!changed) {
      return []
    }
    this.lastUsage = { ...this.lastUsage, ...next }
    const usage = mcodeUsageEvent(this.lastUsage, at)
    return usage
      ? [{ type: 'context.usage', usage, ...(this.turnId ? { join: { turn: this.turnId } } : {}) }]
      : []
  }

  private projectMessage(message: McodeRecord, at: number): ProviderTimelineEvent[] {
    if (asString(message.role) === 'user') {
      return []
    }
    if (asInt(message.msg_type) === MESSAGE_KIND_SYSTEM) {
      return []
    }
    if (asString(message.kind) === 'compaction') {
      return []
    }
    const events: ProviderTimelineEvent[] = []
    const key = asString(message.msg_id) ?? 'message'
    const thinking = asString(message.thinking_content)
    if (thinking !== undefined) {
      this.text.emitFull(`reasoning:${key}`, 'reasoning', thinking, events)
    }
    for (const call of this.toolCallsOf(message)) {
      this.projectToolCall(call, at, events)
    }
    if (message.msg_content_source === 'system_error') {
      return events
    }
    const text = asString(message.msg_content) ?? contentText(message.msg_content)
    if (text !== undefined) {
      this.text.emitFull(`assistant:${key}`, 'assistant', text, events)
    }
    return events
  }

  private projectChunk(chunk: McodeRecord, at: number): ProviderTimelineEvent[] {
    const role = asString(chunk.role)
    if (role === 'user' || role === 'system') {
      return []
    }
    if (asString(chunk.kind) === 'compaction') {
      return []
    }
    const events: ProviderTimelineEvent[] = []
    const key =
      asString(chunk.msg_id) ?? `chunk-${asInt(chunk.chunk_index) ?? this.anonymousChunks++}`
    const thinking = asString(chunk.thinking_content)
    if (thinking !== undefined) {
      this.text.emitDelta(`reasoning:${key}`, 'reasoning', thinking, events)
    }
    for (const call of this.toolCallsOf(chunk)) {
      this.projectToolCall(call, at, events)
    }
    const text = asString(chunk.msg_content)
    if (text !== undefined) {
      this.text.emitDelta(`assistant:${key}`, 'assistant', text, events)
    }
    return events
  }

  private toolCallsOf(message: McodeRecord): McodeRecord[] {
    const calls = message.tool_calls
    if (!Array.isArray(calls)) {
      return []
    }
    return calls.flatMap((entry) => {
      const call = asRecord(entry)
      return call ? [call] : []
    })
  }

  private projectToolCall(call: McodeRecord, _at: number, events: ProviderTimelineEvent[]): void {
    const name = asString(call.tool_name) ?? 'Tool'
    const callId = asString(call.tool_call_id)
    const itemId = `tool:${callId ?? `${name}:${this.anonymousTools++}`}`
    const delta = asString(call.tool_call_args_delta)
    if (delta !== undefined) {
      this.toolArgs.set(itemId, `${this.toolArgs.get(itemId) ?? ''}${delta}`)
    }
    const status = mcodeToolStatus(call.tool_call_status)
    if (status === TOOL_STATUS_PREPARING) {
      return
    }
    const argsText = asString(call.tool_call_args) ?? this.toolArgs.get(itemId)
    const resultText = asString(call.tool_call_result_data)
    const state: AgentJournalToolCallItem['state'] =
      status === 2
        ? 'completed'
        : status === 3
          ? 'failed'
          : resultText !== undefined
            ? 'completed'
            : 'running'
    const input = mcodeToolInput(argsText)
    const output = resultText === undefined ? undefined : mcodeToolOutput(resultText)
    const previous = this.tools.get(itemId)
    const body: AgentJournalToolCallItem = {
      kind: 'tool-call',
      name,
      ...(callId ? { callId } : {}),
      input: state === 'running' ? boundToolInput(input, JOURNAL_RUNNING_PREVIEW_LIMITS) : input,
      state,
      ...(output === undefined
        ? previous?.output
          ? { output: previous.output }
          : {}
        : { output: journalToolPayload(output, state === 'running') })
    }
    if (state === 'running') {
      events.push({ type: previous ? 'item.update' : 'item.open', item: itemId, body })
      this.tools.set(itemId, body)
      this.closedTools.delete(itemId)
      return
    }
    const signature = JSON.stringify({ state, input, output })
    if (this.closedTools.get(itemId) === signature) {
      return
    }
    this.closedTools.set(itemId, signature)
    this.tools.delete(itemId)
    this.toolArgs.delete(itemId)
    events.push({ type: 'item.close', item: itemId, body })
  }

  private closeTurn(terminal: McodeTerminalStatus, at: number): ProviderTimelineEvent[] {
    const events: ProviderTimelineEvent[] = []
    this.text.closeAll(events)
    for (const [itemId, body] of this.tools) {
      if (body.state !== 'running') {
        continue
      }
      const ended: AgentJournalToolCallItem =
        terminal === 'completed'
          ? { ...body, state: 'failed' }
          : { ...body, state: 'failed', endedAs: 'interrupted' }
      events.push({ type: 'item.close', item: itemId, body: ended })
    }
    this.tools.clear()
    this.toolArgs.clear()
    events.push({ type: 'activity', text: null })
    const turn = this.turnId
    if (terminal === 'completed') {
      events.push({
        type: 'turn.end',
        ...(turn ? { turn } : {}),
        at,
        state: 'completed',
        outcome: 'success'
      })
    } else if (terminal === 'failed') {
      events.push({
        type: 'turn.end',
        ...(turn ? { turn } : {}),
        at,
        state: 'completed',
        outcome: 'failure'
      })
    } else if (terminal === 'cancelled') {
      events.push({
        type: 'turn.end',
        ...(turn ? { turn } : {}),
        at,
        state: 'interrupted',
        outcome: 'cancellation'
      })
    } else {
      events.push({ type: 'turn.end', ...(turn ? { turn } : {}), at, state: 'interrupted' })
    }
    this.active = false
    return events
  }
}
