// Starts one MiniMax Code chat: handshake, agent/session resolution, permission mode and identity.

import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import { mcodeSessionNotRestoredRows } from './mcode-session-not-restored-row'
import type {
  StructuredAgentSessionAcquireInput,
  StructuredAgentSessionAdapter
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentSessionProviderOpenInput } from '../../native-chat/agent-session-wire/startup/structured-agent-session-provider-open-contract'
import {
  AgentSessionAcquisitionRefusal,
  AgentSessionPreSpawnError,
  launchPreparationFailure
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import {
  AgentSessionAcquisitionExitProvenError,
  AgentSessionAcquisitionRootExitObservedError
} from '../../native-chat/agent-session-wire/acquisition/structured-agent-session-acquisition-errors'
import type { AgentSessionStartEndings } from '../../native-chat/agent-session-wire/startup/structured-agent-session-start-failure'
import { withProviderSpawnAbsence } from '../../provider-process/provider-executable-missing'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import type { StructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { McodeExitError, McodeHttpError, type McodeConnection } from '../app-server/connection'
import {
  minimaxModelSlug,
  readMcodeModelsOptions,
  resolveMcodeAgentName
} from '../app-server/model-catalog'
import {
  MCODE_DEFAULT_AGENT,
  McodeSessionCreateSchema,
  McodeSessionSchema
} from '../app-server/protocol'
import type { McodeResolvedLaunch } from './mcode-structured-launch'
import { mcodeAppServerLaunch } from './mcode-structured-launch'
import type { McodeSessionAdapterDeps } from './mcode-structured-session-adapter-deps'
import type { McodePermissionMode, McodeSession } from './mcode-structured-session-state'
import { reattachMcodeTurn } from '../relay/mcode-relay-reattach'
import { mcodeStartFailure } from './mcode-structured-session-teardown'
import { refreshMcodeSkills } from './mcode-structured-skills'

export async function resolveMcodeStartLaunch(
  resolveLaunch: (input: {
    [K in 'identity' | 'spawnToken']: StructuredAgentSessionAcquireInput[K]
  }) => Promise<McodeResolvedLaunch>,
  { identity, spawnToken }: StructuredAgentSessionAcquireInput,
  signal: AbortSignal
): Promise<{ launch: McodeResolvedLaunch; spec: ProviderProcessLaunch }> {
  let launch: McodeResolvedLaunch
  try {
    launch = await waitForPromiseWithSignal(resolveLaunch({ identity, spawnToken }), signal)
  } catch (error) {
    if (signal.aborted) {
      throw new AgentSessionPreSpawnError(error)
    }
    throw error instanceof AgentSessionAcquisitionRefusal ? error : launchPreparationFailure(error)
  }
  const spec = mcodeAppServerLaunch(launch)
  return {
    launch,
    spec: {
      command: spec.command,
      args: spec.args,
      cwd: spec.cwd,
      env: spec.env
    }
  }
}

function normalizedPermissionMode(value: unknown): McodePermissionMode {
  return value === 'full-access' ? 'full-access' : value === 'own' ? 'own' : 'ask'
}

function waitStart<T>(session: McodeSession, promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return waitForPromiseWithSignal(Promise.race([promise, session.startupFailure.promise]), signal)
}

/** Initialize the connection and create or resume the native session this chat pins. */
export async function startMcodeSession(
  session: McodeSession,
  input: StructuredAgentSessionAcquireInput,
  logger: StructuredAgentSessionLogger,
  keptWork?: McodeSessionAdapterDeps['keptWork']
): Promise<void> {
  const signal = input.signal ?? new AbortController().signal
  const connection = session.connection
  const reattached = session.relayed?.reattached === true
  if (!reattached) {
    await waitStart(session, connection.initialize(), signal)
    signal.throwIfAborted()
  }
  const agentName = await waitStart(session, resolveMcodeAgentName(connection), signal)
  session.agentName = agentName || MCODE_DEFAULT_AGENT
  await waitStart(session, resolveNativeSession(session, input, logger), signal)
  signal.throwIfAborted()
  const prev = session.launch.previous?.handle
  if (prev?.resumeCursor && prev.nativeId === session.nativeSessionId) {
    session.resumeCursor.lastMsgId = prev.resumeCursor
  }
  const mode = normalizedPermissionMode(input.permissionMode)
  if (mode !== 'own') {
    await waitStart(session, session.applyPermissionMode(mode), signal)
  } else {
    session.permissionMode = 'own'
  }
  signal.throwIfAborted()
  const listed = await waitStart(session, readMcodeModelsOptions(connection), signal)
  session.models = listed.models
  session.selectedModel = listed.selected ? minimaxModelSlug(listed.selected) : undefined
  const savedModel = session.options.get('model')
  if (
    savedModel !== undefined &&
    savedModel !== 'default' &&
    listed.models.length > 0 &&
    !listed.models.some((model) => model.id === savedModel)
  ) {
    // A removed preset provider leaves a stale saved slug; fall back to the app-server's own model.
    session.options.delete('model')
    session.options.delete('effort')
  }
  session.providerTurns.start()
  void session.backgroundTasks.hydrate()
  void session.subagents.hydrate()
  void refreshMcodeSkills(session)
  if (reattached) {
    await waitStart(session, reattachMcodeTurn(session, keptWork, signal), signal)
  }
}

async function resolveNativeSession(
  session: McodeSession,
  input: StructuredAgentSessionAcquireInput,
  logger: StructuredAgentSessionLogger
): Promise<void> {
  const connection = session.connection
  const resumeId = session.launch.resumeSessionId
  if (resumeId) {
    try {
      const raw = await connection.call({
        method: 'GET',
        path: `/session/${encodeURIComponent(resumeId)}`
      })
      const parsed = McodeSessionSchema.safeParse(raw)
      if (parsed.success) {
        session.nativeSessionId = parsed.data.session.session_id ?? resumeId
        session.resumed = true
        if (parsed.data.session.agent_name) {
          session.agentName = parsed.data.session.agent_name
        }
        return
      }
    } catch (error) {
      if (!(error instanceof McodeHttpError && error.status === 404)) {
        throw error
      }
      logger.warn('MiniMax Code could not find the session to resume; creating a new one', {
        scope: 'minimax-code-resume',
        sessionId: input.identity.sessionId,
        resumeSessionId: resumeId
      })
    }
  }
  const raw = await connection.call({
    method: 'POST',
    path: `/agent/${encodeURIComponent(session.agentName)}/session`,
    body: { workspace_dir: session.launch.workspace }
  })
  const created = McodeSessionCreateSchema.safeParse(raw)
  if (!created.success) {
    throw new Error('MiniMax Code returned an unreadable session')
  }
  session.nativeSessionId = created.data.session_id
  session.resumed = false
  session.resumeFallback = resumeId !== undefined
  if (created.data.agent_name) {
    session.agentName = created.data.agent_name
  }
}

export function watchMcodeStartExit(
  session: McodeSession,
  input: Pick<StructuredAgentSessionAcquireInput, 'events'>,
  endings: AgentSessionStartEndings
): void {
  const sessionId = session.input.identity.sessionId
  endings.admit(sessionId, session.generation)
  session.connection.onExit((requested) => {
    if (!requested) {
      input.events?.observeRootExit?.()
      const exited = withProviderSpawnAbsence(
        new McodeExitError('MiniMax Code exited while starting'),
        session.connection.spawnAbsence
      )
      endings.record(sessionId, session.generation, mcodeStartFailure([session.failure, exited]))
    }
  })
}

export async function openMcodeStart(
  sessions: Map<string, McodeSession>,
  endings: AgentSessionStartEndings,
  input: StructuredAgentSessionProviderOpenInput
): ReturnType<NonNullable<StructuredAgentSessionAdapter['open']>> {
  const session = sessions.get(input.sessionId)
  try {
    if (
      !session ||
      session.input.fence !== input.fence ||
      session.generation !== input.acquisitionGeneration
    ) {
      throw (
        endings.get(input.sessionId, input.acquisitionGeneration) ??
        new Error('MiniMax Code child changed before it opened')
      )
    }
    input.signal.throwIfAborted()
    if (session.connection.closed || session.failure) {
      throw (
        endings.get(input.sessionId, input.acquisitionGeneration) ??
        session.failure ??
        new Error('MiniMax Code child ended before it opened')
      )
    }
    if (!session.nativeSessionId) {
      throw new Error('MiniMax Code session was not created before opening')
    }
    if (session.openedLink === null && session.resumeFallback) {
      const warnings = mcodeSessionNotRestoredRows(session.launch.previous)
      if (warnings.length > 0) {
        session.lane.apply(warnings)
      }
    }
    return session.openResult()
  } catch (error) {
    throw mcodeStartFailure(
      error,
      session?.connection.rootVerdict === 'exited' && !session.requestedClose
    )
  }
}

export function mcodeStartExitError(
  error: unknown,
  connection: Pick<McodeConnection, 'processless' | 'spawnAbsence' | 'outcomeLost'>,
  result: Awaited<ReturnType<McodeConnection['close']>> | null
): Error | null {
  if (result?.killDelivered && result.root !== 'exited') {
    return new AgentSessionAcquisitionRootExitObservedError(error, 'kill-delivered')
  }
  if (result?.root !== 'exited') {
    return null
  }
  const cause = withProviderSpawnAbsence(
    error instanceof Error ? error : new Error(String(error)),
    connection.spawnAbsence
  )
  return connection.processless
    ? new AgentSessionAcquisitionExitProvenError(cause)
    : new AgentSessionAcquisitionRootExitObservedError(cause)
}

export async function awaitMcodeStoppedRequestEnd(
  session: McodeSession | undefined,
  id: string,
  at: number,
  logger: StructuredAgentSessionLogger
): Promise<void> {
  const turn = session?.lane.openTurnId
  if (!session) {
    return
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    if (turn) {
      await Promise.race([
        session.lane.whenTurnLeaves(turn),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, Math.max(0, at + 2_000 - Date.now()))
          timer.unref()
        })
      ])
    }
  } finally {
    clearTimeout(timer)
  }
  try {
    await session.connection.call({ method: 'GET', path: '/permission/requests', timeoutMs: 1_000 })
  } catch (error) {
    logger.warn('MiniMax Code checkpoint could not be read before stopping', {
      scope: 'minimax-code-stop-checkpoint',
      sessionId: id,
      error
    })
  }
}
