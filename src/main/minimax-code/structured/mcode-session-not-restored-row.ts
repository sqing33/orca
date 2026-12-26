// Warning row for a MiniMax Code chat whose saved conversation could not be reopened.

import { agentSessionFailureFact } from '../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../shared/agent-session/failures/agent-session-failure-words'
import { agentSessionProviderHandleKey } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import type { AgentSessionProviderHandleLink } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { ProviderTimelineEvent } from '../../native-chat/agent-session-timeline/provider-timeline-event'

export function mcodeSessionNotRestoredRows(
  previous: AgentSessionProviderHandleLink | null
): ProviderTimelineEvent[] {
  if (!previous) {
    return []
  }
  const row = agentSessionFailureWords(agentSessionFailureFact('sessionNotRestored'), {
    agentName: 'MiniMax Code',
    surface: 'row'
  })
  return [
    {
      type: 'item.update',
      item: `session-not-restored:${agentSessionProviderHandleKey(previous.handle)}`,
      lossWarning: true,
      body: { kind: 'status', tone: 'warning', ...row }
    }
  ]
}
