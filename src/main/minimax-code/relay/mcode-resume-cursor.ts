import type { AgentSessionProviderHandle } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { asRecord, asString } from '../app-server/protocol'
import type { McodeResumePointSaver } from '../structured/mcode-structured-session-adapter-deps'

/** Tracks the latest committed message id as mcode's durable `/resume` anchor across restarts. */
export class McodeResumeCursor {
  lastMsgId?: string
  private persistedMsgId?: string
  private timer?: ReturnType<typeof setTimeout>

  constructor(
    private readonly state: () => {
      sessionId: string
      nativeSessionId: string
      fence: number
      opened: boolean
    },
    private readonly persist?: McodeResumePointSaver
  ) {}

  note(frame: Record<string, unknown>): void {
    if (frame.type !== 2) {
      return
    }
    const id = asString(asRecord(frame.agent_message)?.msg_id)
    if (!id || id === this.lastMsgId) {
      return
    }
    this.lastMsgId = id
    const target = this.state()
    if (!this.persist || !target.opened || !target.nativeSessionId || id === this.persistedMsgId) {
      return
    }
    this.cancel()
    this.timer = setTimeout(() => {
      this.timer = undefined
      const current = this.state()
      if (!current.opened || !current.nativeSessionId || id === this.persistedMsgId) {
        return
      }
      this.persistedMsgId = id
      const handle: AgentSessionProviderHandle = {
        transport: 'mcode-app-server',
        agent: 'minimax-code',
        nativeId: current.nativeSessionId,
        resumeCursor: id
      }
      void this.persist?.({
        sessionId: current.sessionId,
        fence: current.fence,
        handle
      }).catch(() => {})
    }, 250)
    this.timer.unref()
  }

  cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }
}
