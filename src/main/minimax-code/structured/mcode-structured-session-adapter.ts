// Thin adapter facade for MiniMax Code: acquisitions, dispatch, options, permissions and teardown.

import { randomUUID } from 'node:crypto'
import type {
  AgentSessionAcquisition,
  StructuredAgentSessionAcquireInput,
  StructuredAgentSessionAdapter
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { McodeSessionAdapterDeps } from './mcode-structured-session-adapter-deps'
import * as provider from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import * as acquisition from '../../native-chat/agent-session-wire/acquisition/structured-agent-session-acquisition-errors'
import { AgentSessionStartEndings } from '../../native-chat/agent-session-wire/startup/structured-agent-session-start-failure'
import { ProviderAcquisitionStarts } from '../../provider-process/provider-acquisition-starts'
import { supportsSupervisedProviderChildLocation } from '../../provider-process/supervised-provider-child-location'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { McodeConnection, type McodeConnectionOptions } from '../app-server/connection'
import { McodeSession, type McodeSessionDeps } from './mcode-structured-session-state'
import {
  awaitMcodeStoppedRequestEnd,
  mcodeStartExitError,
  openMcodeStart,
  resolveMcodeStartLaunch,
  startMcodeSession,
  watchMcodeStartExit
} from './mcode-structured-session-start'
import { captureMcodeProcessIdentity } from './mcode-structured-session-identity'
import {
  acknowledgeMcodeSessionRelease,
  closeAllMcodeSessions,
  closeMcodeSession,
  mcodeAcquireFailure
} from './mcode-structured-session-teardown'
import { dispatchMcodeMessage } from './mcode-structured-turn-start'
import { mcodeSkillReads } from './mcode-structured-skills'
import {
  applyMcodePermissionMode,
  isUnsupportedMcodePermissionMode
} from './mcode-structured-permission-mode'
import {
  keptMcodeStartTime,
  prepareMcodeRelayOrAdmit,
  type McodeRelayedProcess
} from '../relay/mcode-relay-launch'
import { mcodeSessionRelayOpenWork } from '../relay/mcode-relay-reattach'
import {
  cancelMcodeTurn,
  mcodeBackgroundTaskStops,
  stopMcodeBackgroundTasks
} from './mcode-structured-session-cancel'

export class McodeStructuredSessionAdapter implements StructuredAgentSessionAdapter {
  private readonly sessions = new Map<string, McodeSession>()
  private readonly acquiring = new Set<string>()
  private readonly starts = new ProviderAcquisitionStarts<McodeConnection>()
  private readonly endings = new AgentSessionStartEndings()
  readonly atRestCommands: McodeSessionAdapterDeps['atRestCommands']

  constructor(private readonly deps: McodeSessionAdapterDeps) {
    this.atRestCommands = deps.atRestCommands
  }

  supportsLocation = supportsSupervisedProviderChildLocation

  supportsCreate: NonNullable<StructuredAgentSessionAdapter['supportsCreate']> = (
    location,
    agent
  ) => agent === 'minimax-code' && this.supportsLocation(location)

  async acquire(input: StructuredAgentSessionAcquireInput): Promise<AgentSessionAcquisition> {
    const id = input.identity.sessionId
    if (this.acquiring.has(id)) {
      throw new provider.AgentSessionPreSpawnError(
        new Error('MiniMax Code session already owns a child')
      )
    }
    this.acquiring.add(id)
    const attempt = this.starts.begin(input.signal)
    let session: McodeSession | undefined
    let connection: McodeConnection | undefined
    let relayed: McodeRelayedProcess | null = null
    let releaseAdmission: (() => void) | undefined
    try {
      if (attempt.signal.aborted) {
        throw new provider.AgentSessionPreSpawnError(
          new Error('MiniMax Code closed while starting')
        )
      }
      if (!(await this.starts.stopFailed(id))) {
        throw new acquisition.AgentSessionAcquisitionExitUnprovenError(
          new Error('Previous MiniMax Code start has not exited')
        )
      }
      this.acknowledgeSessionRelease(id)
      if (this.sessions.has(id)) {
        throw new provider.AgentSessionPreSpawnError(
          new Error('MiniMax Code session already owns a child')
        )
      }
      const { launch, spec } = await resolveMcodeStartLaunch(
        this.deps.resolveLaunch,
        input,
        attempt.signal
      )
      if (attempt.signal.aborted) {
        throw new provider.AgentSessionPreSpawnError(
          new Error('MiniMax Code closed while starting')
        )
      }
      ;({ relayed, releaseAdmission } = await prepareMcodeRelayOrAdmit(
        input,
        spec,
        this.deps.openConnection !== undefined,
        () => attempt.signal.aborted
      ))
      const exitRef: {
        handler?: (error: Error, info: { expected: boolean; exit: unknown }) => void
      } = {}
      const openConnection =
        this.deps.openConnection ??
        ((launchSpec: ProviderProcessLaunch, options: McodeConnectionOptions) =>
          new McodeConnection(launchSpec, options))
      connection = openConnection(spec, {
        ...(relayed
          ? {
              managed: relayed.managed,
              idPrefix: relayed.idPrefix,
              initialRpcId: relayed.initialRpcId
            }
          : {}),
        onExit: (error, info) => exitRef.handler?.(error, info),
        onDiagnostic: (message) =>
          this.deps.logger.warn(message, {
            scope: 'minimax-code-app-server',
            sessionId: id
          }),
        ...(launch.authContext ? { authContext: launch.authContext } : {}),
        ...(launch.refreshAuthContext ? { refreshAuthContext: launch.refreshAuthContext } : {})
      })
      const generation = randomUUID()
      const sessionDeps: McodeSessionDeps = {
        logger: this.deps.logger,
        onLifecycle: this.deps.onLifecycle,
        ...(this.deps.persistResumePoint
          ? { persistResumePoint: this.deps.persistResumePoint }
          : {}),
        ...(this.deps.onChildWorkEvidence
          ? { onChildWorkEvidence: this.deps.onChildWorkEvidence }
          : {})
      }
      session = new McodeSession(
        input,
        generation,
        launch,
        connection,
        sessionDeps,
        relayed ?? undefined
      )
      exitRef.handler = (error, info) => session?.handleExit(error, info)
      this.sessions.set(id, session)
      watchMcodeStartExit(session, input, this.endings)
      this.starts.track(attempt, connection)
      void Promise.resolve(connection.spawned).then(
        () => releaseAdmission?.(),
        () => releaseAdmission?.()
      )
      releaseAdmission = undefined
      await startMcodeSession(session, input, this.deps.logger, this.deps.keptWork)
      if (session.connection.closed || attempt.signal.aborted) {
        const ending = attempt.signal.aborted ? undefined : this.endings.get(id, session.generation)
        throw ending ?? new Error('MiniMax Code exited while starting')
      }
      const process = await captureMcodeProcessIdentity(
        session,
        input,
        keptMcodeStartTime(relayed, this.deps.readProcessStartTime)
      )
      if (session.connection.closed || attempt.signal.aborted) {
        const ending = attempt.signal.aborted ? undefined : this.endings.get(id, session.generation)
        throw ending ?? new Error('MiniMax Code exited while starting')
      }
      return {
        process,
        acquisitionGeneration: session.generation,
        launchAccount: { kind: 'untracked' }
      }
    } catch (error) {
      releaseAdmission?.()
      if (!session) {
        await relayed?.managed.close().catch(() => undefined)
        if (connection) {
          await connection.close().catch(() => {})
        }
        throw error instanceof provider.AgentSessionPreSpawnError ||
          error instanceof acquisition.AgentSessionAcquisitionExitUnprovenError
          ? error
          : new provider.AgentSessionPreSpawnError(error)
      }
      this.endings.retire(id, session.generation)
      const result = await session.close(false).catch(() => null)
      const exited = mcodeStartExitError(error, session.connection, result)
      if (exited) {
        throw mcodeAcquireFailure(exited)
      }
      this.starts.retainFailed(id, session.connection)
      throw new acquisition.AgentSessionAcquisitionExitUnprovenError(error)
    } finally {
      releaseAdmission?.()
      this.starts.end(attempt)
      this.acquiring.delete(id)
    }
  }

  open: NonNullable<StructuredAgentSessionAdapter['open']> = (input) =>
    openMcodeStart(this.sessions, this.endings, input)

  dispatch: StructuredAgentSessionAdapter['dispatch'] = async (input) => {
    const session = this.session(input.sessionId, input.fence)
    return dispatchMcodeMessage(
      session,
      input,
      this.deps.logger,
      () => this.sessions.get(input.sessionId) === session
    )
  }

  cancelTurn: StructuredAgentSessionAdapter['cancelTurn'] = (input) =>
    cancelMcodeTurn(this.sessions, input)

  supportsTurnInterrupt = (sessionId: string): boolean => this.sessions.has(sessionId)
  readCommands = (id: string) => mcodeSkillReads.read(this.sessions.get(id))
  refreshCommands = (id: string) => mcodeSkillReads.refresh(this.sessions.get(id))

  backgroundTaskStops = mcodeBackgroundTaskStops(this.sessions)
  stopBackgroundTasks = stopMcodeBackgroundTasks(this.sessions)
  awaitStoppedRequestEnd: NonNullable<StructuredAgentSessionAdapter['awaitStoppedRequestEnd']> = (
    id,
    at
  ) => awaitMcodeStoppedRequestEnd(this.sessions.get(id), id, at, this.deps.logger)
  routePromptCancel = (): { kind: 'dismiss' } => ({ kind: 'dismiss' })

  answerPrompt: StructuredAgentSessionAdapter['answerPrompt'] = (input) =>
    this.session(input.sessionId, input.fence).answerPrompt(input)

  dismissPrompt: NonNullable<StructuredAgentSessionAdapter['dismissPrompt']> = (input) =>
    this.session(input.sessionId, input.fence).dismissPrompt(input)

  setOption: StructuredAgentSessionAdapter['setOption'] = (input) =>
    this.session(input.sessionId, input.fence).setOption(input.key, input.value)

  readOptions: NonNullable<StructuredAgentSessionAdapter['readOptions']> = async (input) =>
    this.session(input.sessionId, input.fence).liveOptions()

  canSetOptionWhileIdle: NonNullable<StructuredAgentSessionAdapter['canSetOptionWhileIdle']> = (
    input
  ) => input.key === 'model' || input.key === 'effort'

  applyPermissionMode: NonNullable<StructuredAgentSessionAdapter['applyPermissionMode']> = (
    input
  ) => applyMcodePermissionMode(this.session(input.sessionId, input.fence), input.mode)

  permissionModeRequiresAcquisition: NonNullable<
    StructuredAgentSessionAdapter['permissionModeRequiresAcquisition']
  > = isUnsupportedMcodePermissionMode

  runningPermissionMode: NonNullable<StructuredAgentSessionAdapter['runningPermissionMode']> = (
    sessionId
  ) => {
    const mode = this.sessions.get(sessionId)?.permissionMode
    return mode === 'ask' || mode === 'full-access' ? mode : undefined
  }

  permissionModePickRefused: NonNullable<
    StructuredAgentSessionAdapter['permissionModePickRefused']
  > = isUnsupportedMcodePermissionMode

  holdsDispatch = (id: string): boolean => this.sessions.get(id)?.holdsDispatch() ?? false
  relayOpenWork = (id: string, working: boolean) =>
    mcodeSessionRelayOpenWork(this.sessions.get(id), working)
  liveTurnId = (id: string): string | null | undefined => this.sessions.get(id)?.liveTurnId()
  steeringMode = (): 'queue' => 'queue'
  takesSendNow = (): boolean => false
  startupEnding = (id: string, generation: string) => this.endings.get(id, generation)
  retireStartup = (id: string, generation: string) => this.endings.retire(id, generation)
  holdsLiveProviderProcess = (id: string, generation: string): boolean => {
    const session = this.sessions.get(id)
    return (
      session?.generation === generation &&
      !session.connection.closed &&
      !session.publishedExit &&
      !session.failure
    )
  }

  closeSession: NonNullable<StructuredAgentSessionAdapter['closeSession']> = (id, observeClose) => {
    this.endings.retire(id)
    return closeMcodeSession(this.sessions.get(id), true, observeClose)
  }

  releaseAcquisition = (input: { sessionId: string }): Promise<boolean> =>
    this.closeSession(input.sessionId)

  hasOwnedAcquisition = (sessionId: string): boolean => this.sessions.has(sessionId)

  forceCloseSession: NonNullable<StructuredAgentSessionAdapter['forceCloseSession']> = (
    id,
    observeClose
  ) => {
    const session = this.sessions.get(id)
    session?.fail(new Error('MiniMax Code event sink failed'))
    return closeMcodeSession(session, false, observeClose)
  }

  disposeSession: NonNullable<StructuredAgentSessionAdapter['disposeSession']> = this.closeSession
  acknowledgeSessionRelease = (id: string): void => {
    acknowledgeMcodeSessionRelease(this.sessions, id)
  }
  closeAll = async (): Promise<void> => {
    await closeAllMcodeSessions(this.sessions, this.endings, this.atRestCommands)
  }

  private session(id: string, fence: number): McodeSession {
    const session = this.sessions.get(id)
    if (!session || session.input.fence !== fence || !session.live || !session.openedLink) {
      throw new Error('MiniMax Code session is not live under this fence')
    }
    return session
  }
}
