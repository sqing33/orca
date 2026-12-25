import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import { providerTimelineTurnKeyPart } from '../../native-chat/agent-session-timeline/provider-timeline-identity'
import type { ProviderProcessCloseResult } from '../../provider-process/provider-process-close'
import { asRecord, asString } from '../app-server/protocol'
import type { McodeSessionAdapterDeps } from '../structured/mcode-structured-session-adapter-deps'
import type { McodeSession } from '../structured/mcode-structured-session-state'
import { mcodeRelayOpenWork } from './mcode-relay-markers'

export function mcodeSessionRelayOpenWork(
  session: McodeSession | undefined,
  working: boolean
): Record<string, string[][]> | null {
  return session
    ? mcodeRelayOpenWork(working || session.holdsDispatch() || session.providerTurns.active)
    : null
}

/** Local-only teardown for a session whose app-server stays with the daemon at quit. */
export function closeKeptMcodeSessionLocal(session: McodeSession): ProviderProcessCloseResult {
  session.providerTurns.stop()
  session.activeStream?.abort()
  session.permissions.close('agentEnded')
  session.lane.dispose()
  session.connection.detachLocal()
  session.publishedExit = true
  return { root: 'exited', tree: 'exited' }
}

/**
 * Rejoins a kept app-server: adopts the journal's running turn (or a native turn started while Orca
 * was closed) onto mcode's `/session/:id/resume` stream from the last durable message anchor, then
 * lets the relay's held spool drain (its old stream frame ids are ignored by this connection).
 */
export async function reattachMcodeTurn(
  session: McodeSession,
  keptWork: McodeSessionAdapterDeps['keptWork'],
  signal: AbortSignal
): Promise<void> {
  const relayed = session.relayed
  if (!relayed || !relayed.reattached || session.connection.closed) {
    return
  }
  const prev = session.launch.previous?.handle
  const anchor =
    prev && prev.nativeId === session.nativeSessionId && prev.resumeCursor
      ? prev.resumeCursor
      : undefined
  if (anchor && !session.resumeCursor.lastMsgId) {
    session.resumeCursor.lastMsgId = anchor
  }
  const work = keptWork
    ? await waitForPromiseWithSignal(
        keptWork(session.sessionId).catch(() => null),
        signal
      ).catch(() => null)
    : null
  signal.throwIfAborted()
  if (session.translator.isActive || session.connection.closed || session.failure) {
    relayed.child.releaseOutput()
    return
  }
  if (work?.turnId) {
    const part = providerTimelineTurnKeyPart(work.turnId)
    let turnKey: string | null = null
    try {
      turnKey = part ? decodeURIComponent(part) : null
    } catch {
      turnKey = null
    }
    if (turnKey) {
      const at = work.startedAt ?? Date.now()
      const userItemId = work.userItemId ?? work.turnItemId ?? turnKey
      if (session.lane.adoptTurn(turnKey, userItemId, at)) {
        session.translator.adopt(turnKey)
        session.permissions.startTurn(turnKey)
        session.providerTurns.attachKeptTurn(turnKey, at, session.resumeCursor.lastMsgId)
        relayed.child.releaseOutput()
        return
      }
    }
  }
  let running = false
  try {
    const raw = await session.connection.call({
      method: 'GET',
      path: `/session/${encodeURIComponent(session.nativeSessionId)}`,
      timeoutMs: 5_000
    })
    running = asString(asRecord(asRecord(raw)?.session)?.status) === 'started'
  } catch {
    running = false
  }
  if (running && !session.translator.isActive && !session.connection.closed) {
    session.providerTurns.attachKeptTurn(
      `mcode:${session.nativeSessionId}`,
      Date.now(),
      session.resumeCursor.lastMsgId
    )
  }
  relayed.child.releaseOutput()
}
