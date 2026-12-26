import type { RelayControlClientOptions } from './relay-control-client-options'
import {
  RelayEnrollBeginMessageSchema,
  RelayEnrollCompleteMessageSchema,
  type RelayEnrollBeginMessage,
  type RelayEnrollBeginReply,
  type RelayEnrollCompleteMessage,
  type RelayEnrollCompleteReply,
  type RelayEnrollErrorReply
} from './relay-control-protocol'

export class RelayControlEnrollment {
  constructor(
    private readonly options: Pick<RelayControlClientOptions, 'onEnrollBegin' | 'onEnrollComplete'>,
    private readonly canSend: () => boolean,
    private readonly sendActive: (payload: object) => void
  ) {}

  handleMessage(message: Record<string, unknown>): boolean {
    const begin = RelayEnrollBeginMessageSchema.safeParse(message)
    if (begin.success) {
      void this.handleBegin(begin.data)
      return true
    }
    const complete = RelayEnrollCompleteMessageSchema.safeParse(message)
    if (complete.success) {
      void this.handleComplete(complete.data)
      return true
    }
    return false
  }

  private async handleBegin(request: RelayEnrollBeginMessage): Promise<void> {
    const reply: RelayEnrollBeginReply = this.options.onEnrollBegin
      ? await this.options.onEnrollBegin(request).catch((): RelayEnrollErrorReply => ({
          type: 'control-error',
          reqId: request.reqId,
          code: 'enrollment_failed'
        }))
      : { type: 'control-error', reqId: request.reqId, code: 'enrollment_disabled' }
    this.sendReply(reply)
  }

  private async handleComplete(request: RelayEnrollCompleteMessage): Promise<void> {
    const reply: RelayEnrollCompleteReply = this.options.onEnrollComplete
      ? await this.options.onEnrollComplete(request).catch((): RelayEnrollErrorReply => ({
          type: 'control-error',
          reqId: request.reqId,
          code: 'enrollment_failed'
        }))
      : { type: 'control-error', reqId: request.reqId, code: 'enrollment_disabled' }
    this.sendReply(reply)
  }

  private sendReply(reply: RelayEnrollBeginReply | RelayEnrollCompleteReply): void {
    if (!this.canSend()) {
      return
    }
    try {
      this.sendActive(reply)
    } catch {
      // Control closed while the handler ran.
    }
  }
}
