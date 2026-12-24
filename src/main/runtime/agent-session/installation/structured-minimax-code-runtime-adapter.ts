// Builds the MiniMax Code structured session adapter from the shared runtime context.

import { MINIMAX_CODE_STRUCTURED_AGENT } from '../../../minimax-code/structured/mcode-structured-agent-definition'
import { mcodeLaunchPart } from '../../../minimax-code/structured/mcode-structured-launch'
import { McodeStructuredSessionAdapter } from '../../../minimax-code/structured/mcode-structured-session-adapter'
import {
  composeStructuredLaunch,
  structuredAgentLaunchSources
} from '../launch/structured-agent-launch-composition'
import type {
  StructuredAgentAdapterContext,
  StructuredAgentRuntimeAdapter
} from './structured-agent-runtime-registration-types'

export function createMinimaxCodeAdapter(
  context: StructuredAgentAdapterContext
): StructuredAgentRuntimeAdapter {
  const { deps } = context
  return new McodeStructuredSessionAdapter({
    resolveLaunch: composeStructuredLaunch(
      MINIMAX_CODE_STRUCTURED_AGENT,
      structuredAgentLaunchSources(context),
      mcodeLaunchPart()
    ),
    ...(deps.readProcessStartTime ? { readProcessStartTime: deps.readProcessStartTime } : {}),
    onChildWorkEvidence: (sessionId, evidence, producer) =>
      context.host()?.publishChildWorkEvidence(sessionId, evidence, producer),
    logger: deps.logger,
    onLifecycle: (event) => {
      if (event.type === 'options-reported' || (event.type === 'ended' && 'cause' in event)) {
        context.deliverLifecycle(event)
      }
    }
  })
}
