// Permission-mode choices supported by MiniMax Code chats.

import type { AgentChatPermissionChoice } from '../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { AgentSessionOptionRejectedError } from '../../native-chat/agent-session-wire/options/structured-agent-session-option-error'
import type { McodePermissionMode, McodeSession } from './mcode-structured-session-state'

function supportsMcodePermissionMode(mode: AgentChatPermissionChoice): mode is McodePermissionMode {
  return mode === 'ask' || mode === 'full-access' || mode === 'own'
}

export function isUnsupportedMcodePermissionMode(
  _sessionId: string,
  mode: AgentChatPermissionChoice
): boolean {
  return !supportsMcodePermissionMode(mode)
}

export async function applyMcodePermissionMode(
  session: McodeSession,
  mode: AgentChatPermissionChoice
): Promise<void> {
  if (!supportsMcodePermissionMode(mode)) {
    throw new AgentSessionOptionRejectedError(
      new Error(`MiniMax Code does not support permission mode ${mode}`)
    )
  }
  await session.applyPermissionMode(mode)
}
