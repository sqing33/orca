// Polls MiniMax Code's pending permissions while a turn runs, shows approval cards, and replies.

import type { AgentJournalApprovalItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionPromptResponse } from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type { ProviderTimelineWithdrawalCause } from '../../native-chat/agent-session-timeline/provider-timeline-event'
import type { JsonlRpcTimelineLane } from '../../jsonl-rpc/timeline-lane'
import {
  AgentSessionPromptAnswerRejectedError,
  AgentSessionPromptUnavailableError
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type { McodeConnection } from '../app-server/connection'
import {
  McodeMessageReplySchema,
  McodePermissionRequestsSchema,
  type McodePermissionRequest
} from '../app-server/protocol'
import {
  MCODE_PERMISSION_REPLY_ALLOW_ALWAYS,
  MCODE_PERMISSION_REPLY_ALLOW_ONCE,
  MCODE_PERMISSION_REPLY_DENY,
  PENDING_RESOLUTION,
  permissionDescription,
  permissionOptions,
  permissionToolDetail,
  type OpenPermission
} from './mcode-permissions-format'

export type McodePermissionDeps = {
  lane: JsonlRpcTimelineLane
  connection: McodeConnection
  nativeSessionId: () => string
  agentName: () => string
  permissionMode: () => string | undefined
  onDiagnostic?: (message: string) => void
  pollIntervalMs?: number
}

export class McodePermissions {
  private readonly open = new Map<string, OpenPermission>()
  private readonly seen = new Set<string>()
  private activeTurnId: string | undefined
  private pollTimer: ReturnType<typeof setTimeout> | undefined
  private polling = false
  private closed = false

  constructor(private readonly deps: McodePermissionDeps) {}

  startTurn(turnId: string): void {
    if (this.closed) {
      return
    }
    this.activeTurnId = turnId
    this.kick()
  }

  stopTurn(cause: ProviderTimelineWithdrawalCause = 'turnEnded'): void {
    this.activeTurnId = undefined
    clearTimeout(this.pollTimer)
    this.pollTimer = undefined
    this.withdrawAll(cause)
  }

  close(cause: ProviderTimelineWithdrawalCause = 'agentEnded'): void {
    this.closed = true
    this.activeTurnId = undefined
    clearTimeout(this.pollTimer)
    this.pollTimer = undefined
    this.withdrawAll(cause)
  }

  /** Poll once now without waiting for the timer (called after stream frames). */
  kick(): void {
    if (this.closed || !this.activeTurnId || this.polling) {
      return
    }
    clearTimeout(this.pollTimer)
    this.pollTimer = undefined
    void this.pollOnce()
  }

  async respond(input: {
    itemId: string
    response: AgentSessionPromptResponse | null
    commit: () => Promise<void>
    answer?: boolean
    handedOff?: (itemIds: readonly string[]) => void
  }): Promise<void> {
    const found = [...this.open.entries()].find(
      ([key, entry]) => !entry.claimed && this.deps.lane.isRequestRow(input.itemId, key)
    )
    if (!found) {
      throw new AgentSessionPromptUnavailableError(input.itemId)
    }
    const [key, entry] = found
    const decision = this.readDecision(entry, input.response)
    entry.claimed = true
    try {
      await input.commit()
    } catch (error) {
      entry.claimed = false
      throw error
    }
    if (input.answer !== false) {
      try {
        await this.reply(entry, decision.reply, decision.message)
      } catch (error) {
        entry.claimed = false
        throw error
      }
    }
    if (this.open.get(key) === entry) {
      this.open.delete(key)
    }
    this.deps.lane.apply([{ type: 'request.withdrawn', request: key }])
    if (input.answer !== false) {
      input.handedOff?.([input.itemId])
    }
  }

  private readDecision(
    entry: OpenPermission,
    response: AgentSessionPromptResponse | null
  ): { reply: number; message?: string } {
    if (response === null) {
      return { reply: MCODE_PERMISSION_REPLY_DENY }
    }
    if (response.kind !== 'option') {
      throw new AgentSessionPromptAnswerRejectedError(
        'Permission answer must select an offered option'
      )
    }
    if (!entry.options.some((option) => option.id === response.optionId)) {
      throw new AgentSessionPromptAnswerRejectedError(
        'Permission answer must select an offered option'
      )
    }
    const reply =
      response.optionId === 'allow_once'
        ? MCODE_PERMISSION_REPLY_ALLOW_ONCE
        : response.optionId === 'allow_always'
          ? entry.allowAlwaysSupported
            ? MCODE_PERMISSION_REPLY_ALLOW_ALWAYS
            : MCODE_PERMISSION_REPLY_ALLOW_ONCE
          : MCODE_PERMISSION_REPLY_DENY
    const feedback = response.feedback?.trim()
    return {
      reply,
      ...(feedback && feedback.length > 0 ? { message: feedback } : {})
    }
  }

  private async reply(entry: OpenPermission, reply: number, message?: string): Promise<void> {
    let answer: unknown
    try {
      answer = await this.deps.connection.call({
        method: 'POST',
        path: `/agent/${encodeURIComponent(entry.agentName)}/permission/${encodeURIComponent(entry.request.request_id)}/reply`,
        body: { reply, ...(message ? { message } : {}) }
      })
    } catch (error) {
      throw new AgentSessionPromptAnswerRejectedError(
        error instanceof Error ? error.message : String(error)
      )
    }
    const parsed = McodeMessageReplySchema.safeParse(answer)
    if (!parsed.success || parsed.data.success !== true) {
      throw new AgentSessionPromptAnswerRejectedError(
        'MiniMax Code did not apply the permission answer'
      )
    }
  }

  private schedule(delay: number): void {
    clearTimeout(this.pollTimer)
    this.pollTimer = setTimeout(() => {
      void this.pollOnce()
    }, delay)
    this.pollTimer.unref?.()
  }

  private async pollOnce(): Promise<void> {
    if (this.closed || !this.activeTurnId || this.polling) {
      return
    }
    this.polling = true
    try {
      if (!this.deps.connection.closed) {
        await this.poll()
      }
    } catch (error) {
      this.diagnose(
        `MiniMax Code permission poll failed: ${error instanceof Error ? error.message : String(error)}`
      )
    } finally {
      this.polling = false
      if (!this.closed && this.activeTurnId) {
        this.schedule(this.deps.pollIntervalMs ?? 300)
      }
    }
  }

  private async poll(): Promise<void> {
    const raw = await this.deps.connection.call({ method: 'GET', path: '/permission/requests' })
    const parsed = McodePermissionRequestsSchema.safeParse(raw)
    if (!parsed.success) {
      return
    }
    const sessionId = this.deps.nativeSessionId()
    for (const request of parsed.data.requests) {
      if (this.seen.has(request.request_id)) {
        continue
      }
      if (request.session_id !== undefined && request.session_id !== sessionId) {
        continue
      }
      this.seen.add(request.request_id)
      const agentName = request.agent_name ?? this.deps.agentName()
      if (this.deps.permissionMode() === 'full-access') {
        const entry: OpenPermission = {
          key: `permission:${request.request_id}`,
          request,
          agentName,
          allowAlwaysSupported: request.allow_always_supported !== false,
          options: permissionOptions(request.allow_always_supported !== false),
          claimed: false
        }
        try {
          await this.reply(entry, MCODE_PERMISSION_REPLY_ALLOW_ONCE)
        } catch (error) {
          this.diagnose(
            `MiniMax Code could not auto-allow ${request.request_id}: ${error instanceof Error ? error.message : String(error)}`
          )
        }
        continue
      }
      this.openCard(request, agentName)
    }
  }

  private openCard(request: McodePermissionRequest, agentName: string): void {
    const key = `permission:${request.request_id}`
    const allowAlwaysSupported = request.allow_always_supported !== false
    const options = permissionOptions(allowAlwaysSupported)
    const toolName = request.tool_name ?? 'MiniMax Code'
    const description = permissionDescription(request)
    const body: AgentJournalApprovalItem = {
      kind: 'approval',
      title: `Allow ${toolName}?`,
      toolName,
      ...(description ? { description } : {}),
      detail: permissionToolDetail(request.tool_input),
      options,
      resolution: PENDING_RESOLUTION
    }
    const entry: OpenPermission = {
      key,
      request,
      agentName,
      allowAlwaysSupported,
      options,
      claimed: false
    }
    this.open.set(key, entry)
    this.deps.lane.apply([
      {
        type: 'request.open',
        request: key,
        body,
        ...(this.activeTurnId ? { join: { turn: this.activeTurnId } } : {}),
        onDropped: () => {
          if (this.open.get(key) === entry && !entry.claimed) {
            this.open.delete(key)
          }
        }
      }
    ])
  }

  private withdrawAll(cause?: ProviderTimelineWithdrawalCause): void {
    for (const [key, entry] of this.open) {
      if (entry.claimed) {
        continue
      }
      this.open.delete(key)
      this.deps.lane.apply([
        { type: 'request.withdrawn', request: key, ...(cause ? { cause } : {}) }
      ])
    }
  }

  private diagnose(message: string): void {
    this.deps.onDiagnostic?.(message)
  }
}
