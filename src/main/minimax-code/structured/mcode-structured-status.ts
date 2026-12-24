// Terminal status vocabulary for MiniMax Code session_status frames.

export type McodeTerminalStatus = 'completed' | 'failed' | 'cancelled' | 'interrupted'

export function minimaxTurnStatus(status: unknown): McodeTerminalStatus | 'running' {
  switch (status) {
    case 'finished':
    case 'completed':
      return 'completed'
    case 'failed':
    case 'error':
      return 'failed'
    case 'aborted':
    case 'cancelled':
      return 'cancelled'
    case 'interrupted':
      return 'interrupted'
    default:
      return 'running'
  }
}
