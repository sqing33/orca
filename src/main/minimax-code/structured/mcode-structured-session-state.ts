// One live MiniMax Code chat: its app-server connection, timeline lane, options and permission cards.

import { randomUUID } from 'node:crypto'
import type { AgentModelCatalogLiveListing } from '../../native-chat/agent-model-catalog/agent-model-catalog-entry'
import type { AgentSessionOptionsResult } from '../../../shared/agent-session/options/protocol/agent-session-options-result'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type { AgentSessionProviderHandleLink } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { AgentSessionPromptResponse } from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type { SubmissionRejectionFact } from '../../../shared/agent-session/failures/agent-session-failure'
import { AgentSessionOptionRejectedError } from '../../native-chat/agent-session-wire/options/structured-agent-session-option-error'
import type {
  StructuredAgentSessionAcquireInput,
  StructuredAgentSessionEndedEvent,
  StructuredAgentSessionLifecycleEvent
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentSessionProviderOpenResult } from '../../native-chat/agent-session-wire/startup/structured-agent-session-provider-open-contract'
import type { StructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { providerTimelineSink } from '../../native-chat/agent-session-timeline/provider-timeline-plan'
import { JsonlRpcTimelineLane } from '../../jsonl-rpc/timeline-lane'
import type { ProviderProcessCloseResult } from '../../provider-process/provider-process-close'
import type { McodeConnection } from '../app-server/connection'
import { MCODE_DEFAULT_AGENT } from '../app-server/protocol'
import type { McodeResolvedLaunch } from './mcode-structured-launch'
import { McodeTimelineTranslator } from './mcode-structured-events'
import { McodeProviderTurnWatcher } from './mcode-structured-provider-turns'
import { McodePermissions } from './mcode-permissions'
import { mcodeExitFailure } from './mcode-structured-session-teardown'

export type McodePermissionMode = 'ask' | 'full-access' | 'own'

export type McodeSessionDeps = {
  logger: StructuredAgentSessionLogger
  onLifecycle: (event: StructuredAgentSessionLifecycleEvent) => void
}

export type McodeStreamHandleLike = {
  started: Promise<{ status: number }>
  done: Promise<unknown>
  abort: (error?: Error) => void
}

export class McodeSession {
  readonly lane: JsonlRpcTimelineLane
  readonly translator = new McodeTimelineTranslator()
  readonly permissions: McodePermissions
  readonly options = new Map<string, string>()
  readonly startupFailure = Promise.withResolvers<never>()
  agentName = MCODE_DEFAULT_AGENT
  nativeSessionId = ''
  resumed = false
  models: AgentSessionModelOption[] = []
  selectedModel: string | undefined
  permissionMode: McodePermissionMode | undefined
  openedLink: AgentSessionProviderHandleLink | null = null
  requestedClose = false
  failure?: Error
  publishedExit = false
  endedAt?: number
  activeStream: McodeStreamHandleLike | undefined
  readonly providerTurns: McodeProviderTurnWatcher
  dispatchPending = false

  constructor(
    readonly input: StructuredAgentSessionAcquireInput,
    readonly generation: string,
    readonly launch: McodeResolvedLaunch,
    readonly connection: McodeConnection,
    private readonly deps: McodeSessionDeps
  ) {
    void this.startupFailure.promise.catch(() => {})
    const sink = input.events && providerTimelineSink(input.events)
    if (!sink) {
      throw new Error('MiniMax Code structured chat requires the shared timeline sink')
    }
    this.lane = new JsonlRpcTimelineLane({
      sink,
      sessionId: input.identity.sessionId,
      agent: 'minimax-code',
      generation,
      namespace: input.identity.sessionId,
      pauseReading: () => connection.pauseReading(),
      resumeReading: () => connection.resumeReading(),
      onFailed: (reason) => this.fail(new Error(`MiniMax Code timeline refused: ${reason}`)),
      onInputAccepted: () => {}
    })
    this.permissions = new McodePermissions({
      lane: this.lane,
      connection,
      nativeSessionId: () => this.nativeSessionId,
      agentName: () => this.agentName,
      permissionMode: () => this.permissionMode,
      onDiagnostic: (message) =>
        this.deps.logger.warn(message, {
          scope: 'minimax-code-permission',
          sessionId: input.identity.sessionId
        })
    })
    this.providerTurns = new McodeProviderTurnWatcher(this, deps.logger)
    for (const [key, value] of Object.entries(input.options ?? {})) {
      if ((key === 'model' || key === 'effort') && typeof value === 'string') {
        this.options.set(key, value)
      }
    }
  }

  get sessionId(): string {
    return this.input.identity.sessionId
  }

  get live(): boolean {
    return !this.connection.closed && !this.failure && !this.publishedExit
  }

  holdsDispatch(): boolean {
    return this.translator.isActive || this.dispatchPending
  }

  liveTurnId(): string | null {
    return this.translator.isActive ? (this.translator.turn ?? null) : null
  }

  openResult(): StructuredAgentSessionProviderOpenResult {
    const handle = {
      transport: 'mcode-app-server',
      agent: 'minimax-code' as const,
      nativeId: this.nativeSessionId
    }
    const link: AgentSessionProviderHandleLink = {
      linkId: randomUUID(),
      handle,
      origin: this.resumed ? 'resumed' : 'created',
      mintedAtFence: this.input.fence,
      observedAt: Date.now()
    }
    this.openedLink = link
    return {
      ...(this.resumed ? {} : { newConversation: true }),
      link,
      reportedOptions: this.reportedOptions(),
      catalogListing: { models: this.models }
    }
  }

  reportedOptions(): AgentSessionOptionsResult['current'] {
    const model = this.options.get('model') ?? this.selectedModel
    const effort = this.options.get('effort')
    return {
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      ...(model ? { confirmed: ['model', ...(effort ? ['effort'] : [])] } : {}),
      ...(this.permissionMode === 'ask' || this.permissionMode === 'full-access'
        ? { reportedPermissionMode: this.permissionMode }
        : {})
    }
  }

  liveOptions(): AgentSessionOptionsResult & { catalogListing?: AgentModelCatalogLiveListing } {
    return {
      models: this.models,
      ...(this.models.length > 0 ? { listedModelIds: this.models.map((model) => model.id) } : {}),
      current: this.reportedOptions(),
      acceptsImages: true,
      steering: 'queue',
      ...(this.models.length > 0 ? { catalogListing: { models: this.models } } : {})
    }
  }

  async setOption(key: string, value: string): Promise<Readonly<Record<string, string>>> {
    if (key !== 'model' && key !== 'effort') {
      throw new AgentSessionOptionRejectedError(
        new Error(`minimax-code has no option named ${key}`)
      )
    }
    if (
      key === 'model' &&
      value.trim().length > 0 &&
      value !== 'default' &&
      this.models.length > 0 &&
      !this.models.some((model) => model.id === value)
    ) {
      throw new AgentSessionOptionRejectedError(new Error(`Unknown MiniMax Code model: ${value}`))
    }
    if (key === 'effort' && value.trim().length > 0) {
      const model = this.options.get('model') ?? this.selectedModel
      const row = this.models.find((entry) => entry.id === model)
      if (row && row.efforts.length > 0 && !row.efforts.some((effort) => effort.value === value)) {
        throw new AgentSessionOptionRejectedError(
          new Error(`Unsupported effort for ${model}: ${value}`)
        )
      }
    }
    if (value.length === 0) {
      this.options.delete(key)
    } else {
      this.options.set(key, value)
    }
    return Object.fromEntries(this.options)
  }

  async applyPermissionMode(mode: McodePermissionMode): Promise<void> {
    if (mode === 'own') {
      this.permissionMode = 'own'
      return
    }
    const wireMode = mode === 'full-access' ? 'bypassPermissions' : 'default'
    const raw = await this.connection.call({
      method: 'PUT',
      path: '/permission/mode',
      body: { mode: wireMode }
    })
    const answer = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
    const applied = typeof answer.mode === 'string' ? answer.mode : wireMode
    this.permissionMode = applied === 'bypassPermissions' ? 'full-access' : 'ask'
  }

  async answerPrompt(input: {
    itemId: string
    response: AgentSessionPromptResponse
    commit: () => Promise<void>
    handedOff?: (itemIds: readonly string[]) => void
  }): Promise<void> {
    await this.permissions.respond(input)
  }

  async dismissPrompt(input: {
    itemId: string
    answer: boolean
    commit: () => Promise<void>
  }): Promise<void> {
    await this.permissions.respond({ ...input, response: null })
  }

  async abortTurn(): Promise<void> {
    if (this.connection.closed || !this.nativeSessionId) {
      return
    }
    await this.permissions.stopTurn('turnEnded')
    await this.connection.call({
      method: 'POST',
      path: `/session/${encodeURIComponent(this.nativeSessionId)}/abort`,
      timeoutMs: 2_000
    })
  }

  fail(error: Error): void {
    this.failure ??= error
    if (!this.connection.closed) {
      void this.connection.close(error).catch(() => {})
    }
  }

  async close(requested: boolean): Promise<ProviderProcessCloseResult> {
    if (requested) {
      this.requestedClose = true
    }
    if (this.translator.isActive && this.nativeSessionId && !this.connection.closed) {
      await this.connection
        .call({
          method: 'POST',
          path: `/session/${encodeURIComponent(this.nativeSessionId)}/abort`,
          timeoutMs: 1_500
        })
        .catch(() => {})
    }
    this.permissions.close(requested ? 'agentEnded' : 'agentEnded')
    return this.connection.close(
      new Error(requested ? 'MiniMax Code closed' : 'MiniMax Code event sink failed')
    )
  }

  handleExit(error: Error, exitInfo: { expected: boolean; exit: unknown }): void {
    if (this.publishedExit) {
      return
    }
    if (!this.requestedClose) {
      this.failure ??= error
    }
    const endedAt = Date.now()
    this.endedAt = endedAt
    if (!this.openedLink) {
      this.startupFailure.reject(error)
    }
    if (this.translator.isActive) {
      try {
        this.lane.apply(this.translator.abort(endedAt))
      } catch {
        /* Session-end settlement below still closes the turn. */
      }
    }
    this.permissions.close('agentEnded')
    try {
      this.lane.finalize({
        type: 'session.ended',
        verdict: { state: 'interrupted', completedAt: endedAt },
        endedAt
      })
    } catch {
      /* A refused timeline cannot keep the process exit from publishing. */
    }
    this.publishedExit = true
    const cause = error.cause instanceof Error ? error.cause : error
    const failure: SubmissionRejectionFact = mcodeExitFailure(this.failure ?? error, cause)
    const ended: StructuredAgentSessionEndedEvent = {
      type: 'ended',
      sessionId: this.sessionId,
      fence: this.input.fence,
      acquisitionGeneration: this.generation,
      observedAt: endedAt,
      cause: this.requestedClose ? 'requested-close' : 'unexpected-exit',
      reason: cause.message,
      failure,
      ...(this.connection.outcomeLost ? { outcomeLost: true as const } : {}),
      ...(this.connection.lastCloseResult?.killDelivered && this.connection.rootVerdict !== 'exited'
        ? { deathEvidenceKind: 'kill-delivered' as const }
        : {})
    }
    void exitInfo
    this.deps.onLifecycle(ended)
  }
}
