import {
  resumeInvocationFromOptions,
  type StructuredAgentCliConversations
} from '../../native-chat/conversation-adoption/structured-agent-cli-conversations'

// Terminal `mcode --session <id>` resumes the same app-server session this chat pins.
export const MCODE_CLI_CONVERSATIONS: StructuredAgentCliConversations = {
  transcriptImport: null,
  sessionHistory: {
    rowAgents: ['minimax-code'],
    resumeAgents: ['minimax-code'],
    rowSessionId: (link) => link.handle.nativeId,
    parseResumeArgs: (args) =>
      resumeInvocationFromOptions(args, {
        targetless: ['-c', '--continue'],
        markers: ['--session']
      })
  }
}
