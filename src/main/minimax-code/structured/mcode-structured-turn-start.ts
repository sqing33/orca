// Prepares a prompt and starts one MiniMax Code turn over the prompt's SSE stream.

import {
  agentSessionFailureFact,
  providerDiagnostic,
  type SubmissionRejectionFact
} from '../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../shared/agent-session/failures/agent-session-failure-words'
import type {
  AgentSessionDispatchOutcome,
  StructuredAgentSessionAdapter
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { minimaxModelRoute, type McodeModelRoute } from '../app-server/model-catalog'
import { McodeHttpError, type McodeStreamHandle } from '../app-server/connection'
import type { McodeSession } from './mcode-structured-session-state'
import {
  McodePromptError,
  prepareMcodePrompt,
  type PreparedMcodePrompt
} from './mcode-structured-prompt'

type DispatchInput = Parameters<StructuredAgentSessionAdapter['dispatch']>[0]

function rejection(failure: SubmissionRejectionFact): AgentSessionDispatchOutcome {
  return {
    state: 'rejected',
    ...agentSessionFailureWords(failure, { agentName: 'MiniMax Code', surface: 'rejection' })
  }
}

function exited(): AgentSessionDispatchOutcome {
  return rejection(agentSessionFailureFact('providerExited'))
}

function mcodeAuthPending(detail: string): boolean {
  return detail.includes('local_runtime_auth_pending')
}

function appliedOptions(
  session: McodeSession,
  input: DispatchInput
): { model?: string; effort?: string; ran: Record<string, string> } {
  const execution = input.executionOptions
  if (execution?.model !== undefined) {
    session.options.set('model', execution.model)
  }
  if (execution?.effort !== undefined) {
    session.options.set('effort', execution.effort)
  }
  return {
    model: session.options.get('model'),
    effort: session.options.get('effort'),
    ran: Object.fromEntries(session.options)
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}

export async function dispatchMcodeMessage(
  session: McodeSession,
  input: DispatchInput,
  logger: StructuredAgentSessionLogger,
  isCurrent: () => boolean
): Promise<AgentSessionDispatchOutcome> {
  if (session.dispatchPending || session.translator.isActive) {
    return rejection(agentSessionFailureFact('notDelivered'))
  }
  session.dispatchPending = true
  try {
    let prompt: PreparedMcodePrompt
    try {
      prompt = await prepareMcodePrompt(input.body)
    } catch (error) {
      logger.warn('MiniMax Code prompt could not be prepared', {
        scope: 'minimax-code-prompt',
        sessionId: input.sessionId,
        error
      })
      return rejection(
        error instanceof McodePromptError
          ? error.failure
          : agentSessionFailureFact('attachmentUnreadable')
      )
    }
    input.signal?.throwIfAborted()
    if (!isCurrent() || session.connection.closed || session.failure) {
      return exited()
    }
    input.onInputPreparation?.()
    const { model, effort, ran } = appliedOptions(session, input)
    // An effort alone still names the model whose levels it was chosen for; the listing's model stands in.
    const route: McodeModelRoute | undefined = minimaxModelRoute({
      model: model ?? (effort ? session.selectedModel : undefined),
      effort
    })
    const requestedAt = input.requestedAt ?? Date.now()
    const turnId = `mcode:${input.clientMessageId}`
    await input.beforeDispatch?.()
    input.onExecutionSnapshot?.()
    input.signal?.throwIfAborted()
    if (!isCurrent() || session.connection.closed || session.failure) {
      return exited()
    }

    const body = {
      content: prompt.content,
      ...(route === undefined ? {} : { model: route }),
      ...(prompt.attachments.length > 0 ? { attachments: prompt.attachments } : {})
    }
    let lastError: unknown
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let handle: McodeStreamHandle | undefined
      let opened = false
      try {
        handle = session.connection.openStream({
          method: 'POST',
          path: `/session/${encodeURIComponent(session.nativeSessionId)}/message`,
          body,
          timeoutMs: null,
          onStart: (status) => {
            if (status !== 200 || opened) {
              return
            }
            opened = true
            session.lane.apply(session.translator.open(input.clientMessageId, requestedAt, turnId))
            session.permissions.startTurn(turnId)
          },
          onEvent: (event) => {
            session.resumeCursor.note(event)
            if (!session.translator.isActive) {
              return
            }
            const at = Date.now()
            session.subagents.observeFrame(event, at)
            session.backgroundTasks.observeFrame(event)
            const events = session.translator.projectFrame(event, at)
            if (events.length > 0) {
              session.lane.apply(events)
            }
            if (session.translator.isActive) {
              session.permissions.kick()
            } else {
              session.permissions.stopTurn('turnEnded')
            }
          }
        })
        session.activeStream = handle
        // A stream error before response-start rejects `started`; keep `done` observed.
        void handle.done.catch(() => {})
        const started = await handle.started
        if (started.status === 200) {
          void handle.done
            .then(() => {
              if (session.activeStream === handle) {
                session.activeStream = undefined
              }
              if (!opened) {
                return
              }
              if (session.translator.isActive && !session.connection.closed) {
                session.lane.apply(
                  session.translator.projectFrame(
                    { type: 'session_status', session_status: { type: 'failed' } },
                    Date.now()
                  )
                )
                session.permissions.stopTurn('turnEnded')
              }
            })
            .catch((error: unknown) => {
              if (session.activeStream === handle) {
                session.activeStream = undefined
              }
              if (!opened) {
                return
              }
              logger.warn('MiniMax Code turn stream failed', {
                scope: 'minimax-code-stream',
                sessionId: input.sessionId,
                error
              })
              if (session.translator.isActive && !session.connection.closed) {
                session.lane.apply(
                  session.translator.projectFrame(
                    { type: 'session_status', session_status: { type: 'failed' } },
                    Date.now()
                  )
                )
                session.permissions.stopTurn('turnEnded')
              }
            })
          return {
            state: 'accepted',
            providerIdentity: { provider: 'orca', clientMessageId: input.clientMessageId },
            ranOptions: ran
          }
        }
        const result = await handle.done
        if (session.activeStream === handle) {
          session.activeStream = undefined
        }
        lastError = new McodeHttpError(
          started.status,
          result.text || `MiniMax Code rejected the prompt (HTTP ${started.status})`
        )
        if (started.status !== 503) {
          break
        }
      } catch (error) {
        if (session.activeStream === handle) {
          session.activeStream = undefined
        }
        lastError = error
        if (
          opened ||
          (error instanceof McodeHttpError && error.status !== 0 && error.status !== 503)
        ) {
          break
        }
        if (session.connection.closed) {
          return exited()
        }
      }
      if (attempt < 3 && lastError instanceof McodeHttpError && lastError.status === 503) {
        if (mcodeAuthPending(lastError.detail)) {
          const refreshed = await session.connection.refreshDesktopAuth().catch(() => 'expired')
          if (refreshed !== 'refreshed') {
            break
          }
        } else {
          await sleep(250 * 2 ** attempt)
        }
        if (!isCurrent() || session.connection.closed || session.failure) {
          return exited()
        }
        continue
      }
      break
    }
    if (session.connection.closed || session.failure) {
      return exited()
    }
    const detail =
      lastError instanceof McodeHttpError
        ? lastError.detail
        : lastError instanceof Error
          ? lastError.message
          : String(lastError)
    if (mcodeAuthPending(detail)) {
      return rejection(
        agentSessionFailureFact('notSignedIn', {
          detail: providerDiagnostic('MiniMax Code desktop sign-in has expired', 'person')
        })
      )
    }
    return rejection(
      detail
        ? agentSessionFailureFact('providerRejected', {
            detail: providerDiagnostic(detail, 'person')
          })
        : agentSessionFailureFact('providerRejected')
    )
  } finally {
    session.dispatchPending = false
  }
}
