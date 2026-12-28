// Polls a tracked child session's transcript/status and settles it on finished facts.

import type { AgentChildWorkOutcome } from '../../../shared/agent-status/child-work/agent-status-child-work'
import type { AgentChildWorkEvidence } from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import type { McodeSessionMessage } from '../app-server/subagent-protocol'
import { mcodeChildEndedEvidence } from './mcode-subagents-evidence'
import {
  fetchMcodeChildMessages,
  fetchMcodeChildStatus,
  mcodeChildFinishedAnswer,
  readMcodeChildFacts
} from './mcode-subagents-poll'
import {
  MCODE_POLL_INTERVAL_MS,
  type McodeChild,
  type McodeSubagentsConnection
} from './mcode-subagents-types'

export type McodeChildPollerDeps = {
  connection: McodeSubagentsConnection
  isDisposed: () => boolean
  now: () => number
  pollIntervalMs?: number
  applyTimeline: (child: McodeChild, messages: readonly McodeSessionMessage[]) => void
  publishLive: (child: McodeChild) => void
  publishEvidence: (evidence: AgentChildWorkEvidence[]) => void
}

export class McodeChildPoller {
  constructor(private readonly deps: McodeChildPollerDeps) {}

  startPolling(child: McodeChild): void {
    if (!this.deps.isDisposed() && !child.ended && !child.pollTimer) {
      void this.poll(child)
    }
  }

  triggerPoll(child: McodeChild): void {
    if (this.deps.isDisposed() || child.ended) {
      return
    }
    if (child.polling) {
      child.pollAgain = true
      return
    }
    clearTimeout(child.pollTimer)
    child.pollTimer = undefined
    void this.poll(child)
  }

  clearTimer(child: McodeChild): void {
    clearTimeout(child.pollTimer)
    child.pollTimer = undefined
  }

  private schedule(child: McodeChild): void {
    if (this.deps.isDisposed() || child.ended || child.pollTimer) {
      return
    }
    const timer = setTimeout(() => {
      child.pollTimer = undefined
      void this.poll(child)
    }, this.deps.pollIntervalMs ?? MCODE_POLL_INTERVAL_MS)
    timer.unref?.()
    child.pollTimer = timer
  }

  private async poll(child: McodeChild): Promise<void> {
    if (this.deps.isDisposed() || child.ended || child.polling) {
      return
    }
    child.polling = true
    let messages = child.lastMessages
    let statusType: number | undefined
    try {
      if (!this.deps.connection.closed) {
        const [listed, status] = await Promise.all([
          fetchMcodeChildMessages(this.deps.connection, child.id).catch(() => undefined),
          fetchMcodeChildStatus(this.deps.connection, child.id).catch(() => undefined)
        ])
        messages = listed ?? messages
        statusType = status
      }
    } finally {
      child.polling = false
    }
    if (this.deps.isDisposed() || child.ended) {
      return
    }
    const at = this.deps.now()
    child.lastMessages = messages
    if (messages.length > 0) {
      this.deps.applyTimeline(child, messages)
      this.updateFacts(child, messages, at)
    }
    this.settleFromFacts(child, messages, statusType, at)
    if (child.ended) {
      return
    }
    if (child.pollAgain && !child.terminal) {
      child.pollAgain = false
      void this.poll(child)
      return
    }
    this.schedule(child)
  }

  private updateFacts(
    child: McodeChild,
    messages: readonly McodeSessionMessage[],
    at: number
  ): void {
    const facts = readMcodeChildFacts(messages, at)
    child.lastMessage = facts.lastMessage ?? child.lastMessage
    child.totalTokens = facts.totalTokens ?? child.totalTokens
    child.operation = facts.operation
    child.statusObserved ||= facts.messagesPresent
    this.deps.publishLive(child)
  }

  private settleFromFacts(
    child: McodeChild,
    messages: readonly McodeSessionMessage[],
    statusType: number | undefined,
    at: number
  ): void {
    if (!child.terminal) {
      const fresh = child.baselineMsgIds
        ? messages.filter((message) => !child.baselineMsgIds!.has(message.msg_id))
        : messages
      if (statusType === 2) {
        child.terminal = 'failed'
      } else if (statusType === 3) {
        child.terminal = 'cancelled'
      } else if (statusType === 0 && child.statusObserved && mcodeChildFinishedAnswer(fresh)) {
        child.terminal = 'succeeded'
      }
    }
    if (child.terminal) {
      this.finalize(child, child.terminal, at)
    }
  }

  private finalize(child: McodeChild, outcome: AgentChildWorkOutcome, at: number): void {
    if (child.ended) {
      return
    }
    child.ended = true
    this.clearTimer(child)
    this.deps.publishEvidence([mcodeChildEndedEvidence(child, outcome, at)])
  }
}
