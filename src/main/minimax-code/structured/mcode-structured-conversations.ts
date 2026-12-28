import {
  resumeInvocationFromOptions,
  type StructuredAgentCliConversations
} from '../../native-chat/conversation-adoption/structured-agent-cli-conversations'
import { MCODE_TRANSCRIPT_IMPORT } from '../mcode-transcript-import'

// Terminal `mcode --session <id>` resumes the same app-server session this chat pins.
export const MCODE_CLI_CONVERSATIONS: StructuredAgentCliConversations = {
  transcriptImport: MCODE_TRANSCRIPT_IMPORT,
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
