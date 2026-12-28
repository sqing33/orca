// Watches MiniMax Code's global event stream for provider-started turns (background task wake-ups).

import type { StructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { asRecord, asString } from '../app-server/protocol'
import { hasMcodeProviderTurnContent, readMcodeGlobalEvent } from './mcode-structured-global-events'
import type { McodeSession, McodeStreamHandleLike } from './mcode-structured-session-state'

/** Without an active message stream the runtime wakes a session after a background task ends. */
export class McodeProviderTurnWatcher {
  private globalEventsStream: McodeStreamHandleLike | undefined
  private providerTurnStream: McodeStreamHandleLike | undefined
  private stopped = false

  constructor(
    private readonly session: McodeSession,
    private readonly logger: StructuredAgentSessionLogger
  ) {}

  get active(): boolean {
    return this.providerTurnStream !== undefined
  }

  /** Stops watching locally; never aborts a turn the provider is still running. */
  stop(): void {
    this.stopped = true
    this.globalEventsStream?.abort()
    this.providerTurnStream?.abort()
    this.globalEventsStream = undefined
    this.providerTurnStream = undefined
  }

  start(): void {
    if (this.stopped || this.globalEventsStream || this.session.connection.closed) {
      return
    }
    const handle = this.session.connection.openStream({
      method: 'GET',
      path: '/events',
      timeoutMs: null,
      onStart: (status) => {
        if (status !== 200) {
          this.logger.warn('MiniMax Code global event stream refused', {
            scope: 'minimax-code-global-events',
            sessionId: this.session.sessionId,
            status
          })
        }
      },
      onEvent: (record) => this.handleGlobalEvent(record)
    })
    this.globalEventsStream = handle
    void handle.done
      .catch(() => {})
      .then(() => {
        if (this.globalEventsStream === handle) {
          this.globalEventsStream = undefined
        }
      })
  }

  private handleGlobalEvent(record: Record<string, unknown>): void {
    const event = readMcodeGlobalEvent(record)
    if (!event || event.sessionId !== this.session.nativeSessionId) {
      return
    }
    if (event.type === 'session.start' && event.turnId) {
      this.startProviderTurn(event.turnId, event.at)
      return
    }
    if (event.type === 'background_task.updated') {
      this.session.backgroundTasks.noteUpdated(event.taskId)
      this.session.subagents.noteBackgroundTaskUpdated(event.taskId)
    }
  }

  private startProviderTurn(providerTurnId: string, at: number): void {
    const session = this.session
    if (
      this.stopped ||
      session.translator.isActive ||
      session.dispatchPending ||
      this.providerTurnStream ||
      session.connection.closed ||
      session.failure
    ) {
      return
    }
    this.openResumeStream(`mcode:${providerTurnId}`, at, {}, false, 0)
  }

  /** Reattaches to a native session whose turn may still be running on a kept app-server. */
  attachKeptTurn(turnId: string, at: number, afterMsgId?: string): void {
    if (
      this.stopped ||
      this.providerTurnStream ||
      this.session.connection.closed ||
      this.session.failure
    ) {
      return
    }
    this.openResumeStream(turnId, at, afterMsgId ? { after_msg_id: afterMsgId } : {}, true, 2)
  }

  private openResumeStream(
    turnId: string,
    at: number,
    body: Record<string, unknown>,
    kept: boolean,
    attemptsLeft: number
  ): void {
    const session = this.session
    const handle = session.connection.openStream({
      method: 'POST',
      path: `/session/${encodeURIComponent(session.nativeSessionId)}/resume`,
      body,
      timeoutMs: null,
      onStart: (status) => {
        if (status !== 200) {
          this.logger.warn('MiniMax Code background wake-up stream refused', {
            scope: 'minimax-code-background-turn',
            sessionId: session.sessionId,
            status
          })
        }
      },
      onEvent: (event) => {
        session.resumeCursor.note(event)
        this.handleProviderTurnFrame(turnId, at, event)
      }
    })
    this.providerTurnStream = handle
    void handle.done
      .then(() => {
        if (this.stopped || this.providerTurnStream !== handle) {
          return
        }
        this.providerTurnStream = undefined
        if (kept) {
          void this.settleKeptResume(turnId, at, attemptsLeft)
        } else {
          this.failOpenProviderTurn()
        }
      })
      .catch((error: unknown) => {
        if (this.stopped || this.providerTurnStream !== handle) {
          return
        }
        this.providerTurnStream = undefined
        if (kept) {
          void this.settleKeptResume(turnId, at, attemptsLeft)
          return
        }
        this.failOpenProviderTurn()
        if (!session.connection.closed) {
          this.logger.warn('MiniMax Code background wake-up stream failed', {
            scope: 'minimax-code-background-turn',
            sessionId: session.sessionId,
            error
          })
        }
      })
  }

  private async settleKeptResume(turnId: string, at: number, attemptsLeft: number): Promise<void> {
    const session = this.session
    if (
      this.stopped ||
      session.connection.closed ||
      session.failure ||
      !session.translator.isActive
    ) {
      return
    }
    let status: string | undefined
    try {
      const raw = await session.connection.call({
        method: 'GET',
        path: `/session/${encodeURIComponent(session.nativeSessionId)}`,
        timeoutMs: 5_000
      })
      const outer = asRecord(raw)
      status = asString(asRecord(outer?.session)?.status)
    } catch {
      status = undefined
    }
    if (
      this.stopped ||
      session.connection.closed ||
      session.failure ||
      !session.translator.isActive
    ) {
      return
    }
    if (status !== undefined && status !== 'started') {
      const terminal = status === 'failed' || status === 'error' ? 'failed' : 'finished'
      this.handleProviderTurnFrame(turnId, Date.now(), {
        type: 'session_status',
        session_status: { type: terminal }
      })
      return
    }
    if (attemptsLeft > 0 && !this.providerTurnStream) {
      this.openResumeStream(
        turnId,
        at,
        session.resumeCursor.lastMsgId ? { after_msg_id: session.resumeCursor.lastMsgId } : {},
        true,
        attemptsLeft - 1
      )
      return
    }
    this.failOpenProviderTurn()
  }

  private handleProviderTurnFrame(
    turnId: string,
    at: number,
    event: Record<string, unknown>
  ): void {
    const session = this.session
    if (!session.translator.isActive) {
      if (!hasMcodeProviderTurnContent(event)) {
        return
      }
      session.lane.apply(session.translator.openProviderTurn(turnId, at))
      session.permissions.startTurn(turnId)
    }
    const events = session.translator.projectFrame(event, Date.now())
    if (events.length > 0) {
      session.lane.apply(events)
    }
    session.backgroundTasks.observeFrame(event)
    session.subagents.observeFrame(event)
    if (session.translator.isActive) {
      session.permissions.kick()
    } else {
      session.permissions.stopTurn('turnEnded')
    }
  }

  private failOpenProviderTurn(): void {
    const session = this.session
    if (session.translator.isActive && !session.connection.closed) {
      session.lane.apply(
        session.translator.projectFrame(
          { type: 'session_status', session_status: { type: 'failed' } },
          Date.now()
        )
      )
      session.permissions.stopTurn('turnEnded')
    }
  }
}
