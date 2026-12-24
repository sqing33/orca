import type { DirectoryAccountAgentDefinition } from '../../native-chat/agent-session-wire/providers/structured-agent-definition'

export const MCODE_HANDLE_TRANSPORT = 'mcode-app-server'

export const MINIMAX_CODE_STRUCTURED_AGENT: DirectoryAccountAgentDefinition = {
  agent: 'minimax-code',
  handleTransport: MCODE_HANDLE_TRANSPORT,
  accountHomeVariable: 'MINIMAX_DATA_DIR',
  instructionsEachStart: false,
  capabilities: {
    // Native rewind is not wired; portable rewind starts a fresh app-server session.
    rewind: true,
    portableRewind: true,
    compact: false,
    threadGoal: false,
    contextUsage: true,
    imagePrompts: true,
    // MiniMax Code queues mid-turn messages; Orca sends them after the running turn ends.
    steering: 'queue',
    // The app-server emits permission requests; Orca answers them from the chat's mode.
    approvalEnforcement: 'orca'
  },
  restingOptions: {
    acceptsKey: (key) => key === 'model' || key === 'effort',
    fallbackModels: () => null,
    effortDefaultsToModel: false
  }
}
