// Watches MiniMax Code's global event stream for provider-started turns (background task wake-ups).

import type { StructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { hasMcodeProviderTurnContent, readMcodeGlobalEvent } from './mcode-structured-global-events'
import type { McodeSession, McodeStreamHandleLike } from './mcode-structured-session-state'

/** Without an active message stream the runtime wakes a session after a background task ends. */
export class McodeProviderTurnWatcher {
  private globalEventsStream: McodeStreamHandleLike | undefined
  private providerTurnStream: McodeStreamHandleLike | undefined

  constructor(
    private readonly session: McodeSession,
    private readonly logger: StructuredAgentSessionLogger
  ) {}

  start(): void {
    if (this.globalEventsStream || this.session.connection.closed) {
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
    }
  }

  private startProviderTurn(providerTurnId: string, at: number): void {
    const session = this.session
    if (
      session.translator.isActive ||
      session.dispatchPending ||
      this.providerTurnStream ||
      session.connection.closed ||
      session.failure
    ) {
      return
    }
    const turnId = `mcode:${providerTurnId}`
    const handle = session.connection.openStream({
      method: 'POST',
      path: `/session/${encodeURIComponent(session.nativeSessionId)}/resume`,
      body: {},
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
      onEvent: (event) => this.handleProviderTurnFrame(turnId, at, event)
    })
    this.providerTurnStream = handle
    void handle.done
      .then(() => {
        this.settleProviderTurn(handle)
      })
      .catch((error: unknown) => {
        this.settleProviderTurn(handle)
        this.logger.warn('MiniMax Code background wake-up stream failed', {
          scope: 'minimax-code-background-turn',
          sessionId: session.sessionId,
          error
        })
        this.failOpenProviderTurn()
      })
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
    if (session.translator.isActive) {
      session.permissions.kick()
    } else {
      session.permissions.stopTurn('turnEnded')
    }
  }

  private settleProviderTurn(handle: McodeStreamHandleLike): void {
    if (this.providerTurnStream === handle) {
      this.providerTurnStream = undefined
    }
    this.failOpenProviderTurn()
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
