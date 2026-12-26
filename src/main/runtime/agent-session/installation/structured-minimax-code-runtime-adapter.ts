// Builds the MiniMax Code structured session adapter from the shared runtime context.

import { readAgentJournalTurn } from '../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { journalSqlReads } from '../../../native-chat/agent-session-journal/journal-sql-reads'
import type { SavedProviderTurnReads } from '../../../native-chat/agent-session-journal/chat-reads/journal-provider-turn-saved'
import { MINIMAX_CODE_STRUCTURED_AGENT } from '../../../minimax-code/structured/mcode-structured-agent-definition'
import { mcodeLaunchPart } from '../../../minimax-code/structured/mcode-structured-launch'
import { McodeStructuredSessionAdapter } from '../../../minimax-code/structured/mcode-structured-session-adapter'
import { registerMcodeRelayAgent } from '../../../minimax-code/relay/mcode-relay-markers'
import {
  composeStructuredLaunch,
  structuredAgentLaunchSources
} from '../launch/structured-agent-launch-composition'
import type {
  StructuredAgentAdapterContext,
  StructuredAgentRuntimeAdapter
} from './structured-agent-runtime-registration-types'

registerMcodeRelayAgent()

export function createMinimaxCodeAdapter(
  context: StructuredAgentAdapterContext
): StructuredAgentRuntimeAdapter {
  const { deps } = context
  const savedSession: SavedProviderTurnReads = {
    hasProviderTurn: (sessionId, nativeId, sinceFence) =>
      journalSqlReads(context.journalDatabase.readers, sessionId).hasProviderTurn(
        nativeId,
        sinceFence
      )
  }
  return new McodeStructuredSessionAdapter({
    resolveLaunch: composeStructuredLaunch(
      MINIMAX_CODE_STRUCTURED_AGENT,
      structuredAgentLaunchSources(context),
      mcodeLaunchPart({ savedSession })
    ),
    ...(deps.readProcessStartTime ? { readProcessStartTime: deps.readProcessStartTime } : {}),
    onChildWorkEvidence: (sessionId, evidence, producer) =>
      context.host()?.publishChildWorkEvidence(sessionId, evidence, producer),
    logger: deps.logger,
    keptWork: async (sessionId) => {
      const work = await context.host()?.currentWork(sessionId)
      const turn = work?.activeTurn()
      const body = turn ? readAgentJournalTurn(turn.item.body) : null
      return {
        turnId: turn?.turnId ?? null,
        turnItemId: turn?.item.itemId ?? null,
        userItemId: body?.userItemId ?? turn?.item.itemId ?? null,
        startedAt: body?.startedAt ?? null
      }
    },
    persistResumePoint: async ({ sessionId, fence, handle }) => {
      await context.store.updateRecord(sessionId, {
        kind: 'resume-point',
        args: { fence, handle, now: Date.now() }
      })
    },
    onLifecycle: (event) => {
      if (event.type === 'options-reported' || (event.type === 'ended' && 'cause' in event)) {
        context.deliverLifecycle(event)
      }
    }
  })
}
