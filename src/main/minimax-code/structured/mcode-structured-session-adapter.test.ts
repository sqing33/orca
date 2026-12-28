import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { McodeStructuredSessionAdapter } from './mcode-structured-session-adapter'
import type { McodeResolvedLaunch } from './mcode-structured-launch'
import type { AgentSessionProviderHandleLink } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { agentSessionProviderHandleKey } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { asRecord, asString } from '../app-server/protocol'
import type { StructuredAgentSessionEventSink } from '../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type { StructuredAgentSessionTransition } from '../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-transition'
import type { StructuredAgentSessionLifecycleEvent } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { AgentChildWorkEvidence } from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import { recordingStructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-logger.test-fixture'
import { createLegacyProviderTimelineIdentityScheme } from '../../native-chat/agent-session-timeline/provider-timeline-identity'
import { agentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'

const fixture = fileURLToPath(new URL('../__fixtures__/fake-mcode-app-server.mjs', import.meta.url))
const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function recordingSink(): {
  events: StructuredAgentSessionEventSink
  transitions: StructuredAgentSessionTransition[]
  waitFor: (predicate: () => boolean) => Promise<void>
} {
  const transitions: StructuredAgentSessionTransition[] = []
  const waiters = new Set<() => void>()
  const events: StructuredAgentSessionEventSink = {
    tryAppendTransition: (transition) => {
      transitions.push(transition)
      for (const waiter of waiters) {
        waiter()
      }
      return { accepted: true }
    },
    appendItem: () => {},
    appendTombstone: () => {},
    publish: () => {}
  }
  return {
    events,
    transitions,
    waitFor: (predicate) => {
      if (predicate()) {
        return Promise.resolve()
      }
      return new Promise((resolve) => {
        const check = (): void => {
          if (!predicate()) {
            return
          }
          waiters.delete(check)
          resolve()
        }
        waiters.add(check)
      })
    }
  }
}

async function readFrames(path: string): Promise<Record<string, unknown>[]> {
  try {
    const text = await readFile(path, 'utf8')
    return text
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .flatMap((line) => {
        try {
          const record = asRecord(JSON.parse(line))
          return record ? [record] : []
        } catch {
          return []
        }
      })
  } catch {
    return []
  }
}

function requestFrames(frames: Record<string, unknown>[]): Record<string, unknown>[] {
  return frames.flatMap((entry) => {
    const frame = asRecord(entry.frame)
    return frame && frame.type === 'request' ? [frame] : []
  })
}

function frameBody(frame: Record<string, unknown>): Record<string, unknown> | undefined {
  const raw = asString(frame.body)
  if (!raw) {
    return undefined
  }
  try {
    return asRecord(JSON.parse(raw))
  } catch {
    return undefined
  }
}

function hasRequestOpen(transitions: StructuredAgentSessionTransition[]): boolean {
  return transitions.some((transition) =>
    transition.steps.some((step) => step.kind === 'item' && step.resolution.kind === 'request-open')
  )
}

async function until(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('timed out waiting for the background command evidence')
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function closeQuietly(adapter: McodeStructuredSessionAdapter): Promise<void> {
  // Windows teardown can report an unverifiable descendant tree after the root exited.
  await adapter.closeSession('session-1').catch(() => undefined)
}

function userMessage(text: string) {
  return {
    kind: 'message' as const,
    role: 'user' as const,
    blocks: [{ type: 'text' as const, text }]
  }
}

async function setup(
  scenario = 'basic',
  resumeSessionIdFor?: (sessionId: string) => string | undefined,
  launchOverrides?: {
    previous?: McodeResolvedLaunch['previous']
    resumeReplacement?: McodeResolvedLaunch['resumeReplacement']
    authContext?: McodeResolvedLaunch['authContext']
    refreshAuthContext?: McodeResolvedLaunch['refreshAuthContext']
  }
) {
  const dir = await mkdtemp(join(tmpdir(), 'orca-mcode-adapter-'))
  tempDirs.push(dir)
  const log = join(dir, 'requests.ndjson')
  const state = join(dir, 'sessions.json')
  const lifecycle: StructuredAgentSessionLifecycleEvent[] = []
  const evidence: AgentChildWorkEvidence[] = []
  const sink = recordingSink()
  const adapter = new McodeStructuredSessionAdapter({
    resolveLaunch: async ({ identity }) => {
      const resumeSessionId = resumeSessionIdFor?.(identity.sessionId)
      return {
        command: process.execPath,
        prefixArgs: [fixture],
        cwd: dir,
        env: {
          FAKE_MCODE_SCENARIO: scenario,
          FAKE_MCODE_LOG: log,
          FAKE_MCODE_STATE: state
        },
        region: 'cn',
        previous: null,
        ...(resumeSessionId ? { resumeSessionId } : {}),
        workspace: dir,
        ...launchOverrides
      }
    },
    logger: recordingStructuredAgentSessionLogger().logger,
    onLifecycle: (event) => lifecycle.push(event),
    onChildWorkEvidence: (_sessionId, items) => evidence.push(...items)
  })
  const identity = {
    sessionId: 'session-1',
    workspaceId: 'workspace-1',
    hostId: 'host-1',
    agent: 'minimax-code' as const,
    providerHandle: null
  }
  const acquisition = await adapter.acquire({
    identity,
    fence: 7,
    spawnToken: 'spawn-1',
    options: {},
    permissionMode: 'ask',
    events: sink.events
  })
  const opened = await adapter.open({
    sessionId: 'session-1',
    fence: 7,
    acquisitionGeneration: acquisition.acquisitionGeneration,
    signal: new AbortController().signal
  })
  return { adapter, dir, log, lifecycle, evidence, sink, identity, acquisition, opened }
}

describe('McodeStructuredSessionAdapter', () => {
  it('opens a chat, streams a prompt with chosen model/effort, and closes the child', async () => {
    const { adapter, log, lifecycle, sink, acquisition, opened } = await setup()
    expect(opened.newConversation).toBe(true)
    expect(opened.link?.handle).toEqual({
      transport: 'mcode-app-server',
      agent: 'minimax-code',
      nativeId: 'mvs_fake_1'
    })
    expect(opened.reportedOptions).toEqual({
      model: 'MiniMax-M3:highspeed@minimax',
      confirmed: ['model'],
      reportedPermissionMode: 'ask'
    })
    expect(opened.catalogListing?.models.map((model) => model.id)).toEqual([
      'MiniMax-M3:highspeed@minimax',
      'MiniMax-M2.5@minimax'
    ])

    const options = await adapter.readOptions({ sessionId: 'session-1', fence: 7 })
    expect(options?.current.model).toBe('MiniMax-M3:highspeed@minimax')
    await expect(
      adapter.setOption({ sessionId: 'session-1', fence: 7, key: 'model', value: 'missing' })
    ).rejects.toThrow('Unknown MiniMax Code model')
    await adapter.setOption({
      sessionId: 'session-1',
      fence: 7,
      key: 'model',
      value: 'MiniMax-M2.5@minimax'
    })
    await adapter.setOption({ sessionId: 'session-1', fence: 7, key: 'effort', value: 'high' })
    await adapter.applyPermissionMode({ sessionId: 'session-1', fence: 7, mode: 'ask' })
    expect(adapter.runningPermissionMode('session-1')).toBe('ask')

    const outcome = await adapter.dispatch({
      sessionId: 'session-1',
      clientMessageId: 'client-1',
      fence: 7,
      body: userMessage('ping')
    })
    expect(outcome).toEqual({
      state: 'accepted',
      providerIdentity: { provider: 'orca', clientMessageId: 'client-1' },
      ranOptions: { model: 'MiniMax-M2.5@minimax', effort: 'high' }
    })
    expect(adapter.liveTurnId('session-1')).toBe('mcode:client-1')
    await sink.waitFor(() => !adapter.holdsDispatch('session-1'))
    expect(adapter.liveTurnId('session-1')).toBeNull()

    const requests = requestFrames(await readFrames(log))
    const message = requests.find(
      (frame) =>
        asString(frame.method) === 'POST' &&
        String(frame.url).endsWith('/session/mvs_fake_1/message')
    )
    expect(frameBody(message ?? {})?.model).toEqual({
      provider_id: 'minimax',
      model_id: 'MiniMax-M2.5',
      thinking: { effort: 'high' }
    })
    expect(requests.some((frame) => String(frame.url).endsWith('/models/list'))).toBe(true)

    await closeQuietly(adapter)
    expect(
      lifecycle.some((event) => event.type === 'ended' && event.cause === 'requested-close')
    ).toBe(true)
    adapter.acknowledgeSessionRelease('session-1')
    expect(adapter.hasOwnedAcquisition('session-1')).toBe(false)
    expect(adapter.holdsLiveProviderProcess('session-1', acquisition.acquisitionGeneration)).toBe(
      false
    )
  })

  it('shows a permission request, applies the answer and finishes the turn', async () => {
    const { adapter, log, sink, acquisition } = await setup('permission')
    const outcome = await adapter.dispatch({
      sessionId: 'session-1',
      clientMessageId: 'client-1',
      fence: 7,
      body: userMessage('run echo mcode-probe-ok')
    })
    expect(outcome.state).toBe('accepted')
    await sink.waitFor(() => hasRequestOpen(sink.transitions))

    const scheme = createLegacyProviderTimelineIdentityScheme({
      agent: 'minimax-code',
      sessionId: 'session-1'
    })
    const itemId = agentJournalItemKey(
      scheme.request({
        generation: acquisition.acquisitionGeneration,
        key: 'permission:perm_1',
        incarnation: 1
      })
    )
    const handedOff: string[] = []
    await adapter.answerPrompt({
      sessionId: 'session-1',
      itemId,
      kind: 'approval',
      fence: 7,
      response: { kind: 'option', optionId: 'allow_once' },
      commit: async () => {},
      handedOff: (ids) => handedOff.push(...ids)
    })
    expect(handedOff).toEqual([itemId])
    await sink.waitFor(() => !adapter.holdsDispatch('session-1'))
    expect(adapter.liveTurnId('session-1')).toBeNull()

    const frames = await readFrames(log)
    expect(frames.some((entry) => asRecord(entry.permissionReply)?.reply === 0)).toBe(true)
    await closeQuietly(adapter)
  })

  it('aborts an in-flight turn and resumes a chat from its native session id', async () => {
    const { adapter, log, sink, opened } = await setup('basic', (sessionId) =>
      sessionId === 'session-2' ? 'mvs_fake_1' : undefined
    )
    expect(opened.newConversation).toBe(true)
    const outcome = await adapter.dispatch({
      sessionId: 'session-1',
      clientMessageId: 'client-hang',
      fence: 7,
      body: userMessage('HANG')
    })
    expect(outcome.state).toBe('accepted')
    expect(adapter.holdsDispatch('session-1')).toBe(true)
    const cancelled = await adapter.cancelTurn({ sessionId: 'session-1', fence: 7 })
    expect(cancelled).toEqual({ cancelled: true, turnId: 'mcode:client-hang' })
    await sink.waitFor(() => !adapter.holdsDispatch('session-1'))
    expect(
      requestFrames(await readFrames(log)).some((frame) =>
        String(frame.url).endsWith('/session/mvs_fake_1/abort')
      )
    ).toBe(true)

    const resumedSink = recordingSink()
    const resumedAcquire = await adapter.acquire({
      identity: {
        sessionId: 'session-2',
        workspaceId: 'workspace-1',
        hostId: 'host-1',
        agent: 'minimax-code',
        providerHandle: null
      },
      fence: 8,
      spawnToken: 'spawn-2',
      options: {},
      events: resumedSink.events
    })
    const resumed = await adapter.open({
      sessionId: 'session-2',
      fence: 8,
      acquisitionGeneration: resumedAcquire.acquisitionGeneration,
      signal: new AbortController().signal
    })
    expect(resumed.newConversation).toBeUndefined()
    expect(resumed.link?.origin).toBe('resumed')
    expect(resumed.link?.handle.nativeId).toBe('mvs_fake_1')
    expect(adapter.runningPermissionMode('session-2')).toBe('ask')
    await adapter.closeSession('session-2').catch(() => undefined)
    await closeQuietly(adapter)
  })

  it('follows a background task wake-up turn the provider starts after the dispatched turn ends', async () => {
    const { adapter, log, sink } = await setup('background')
    const outcome = await adapter.dispatch({
      sessionId: 'session-1',
      clientMessageId: 'client-bg',
      fence: 7,
      body: userMessage('start a background task')
    })
    expect(outcome.state).toBe('accepted')
    await sink.waitFor(() => !adapter.holdsDispatch('session-1'))

    let sawProviderTurn = false
    await sink.waitFor(() => {
      sawProviderTurn ||= adapter.liveTurnId('session-1') === 'mcode:turn_task_delivery_1'
      return sawProviderTurn
    })
    expect(sawProviderTurn).toBe(true)
    await sink.waitFor(() => !adapter.holdsDispatch('session-1'))
    expect(adapter.liveTurnId('session-1')).toBeNull()
    expect(JSON.stringify(sink.transitions)).toContain('turn_task_delivery_1')

    const requests = requestFrames(await readFrames(log))
    expect(requests.some((frame) => String(frame.url).endsWith('/events'))).toBe(true)
    expect(requests.some((frame) => String(frame.url).endsWith('/session/mvs_fake_1/resume'))).toBe(
      true
    )
    await closeQuietly(adapter)
  })

  it('replaces a saved conversation that could not be reopened with provenance for the failed resume', async () => {
    const missing = 'mvs_missing'
    const previous: AgentSessionProviderHandleLink = {
      linkId: 'link-missing',
      origin: 'resumed',
      mintedAtFence: 4,
      observedAt: 1,
      handle: { transport: 'mcode-app-server', agent: 'minimax-code', nativeId: missing }
    }
    const { adapter, opened } = await setup('basic', () => missing, {
      previous,
      resumeReplacement: {
        replaces: {
          key: agentSessionProviderHandleKey(previous.handle),
          reason: 'restore-failed',
          replacedAt: 1_000
        }
      }
    })
    expect(opened.newConversation).toBe(true)
    expect(opened.link?.origin).toBe('created')
    expect(opened.link?.handle.nativeId).not.toBe(missing)
    expect(opened.link?.replaces).toEqual({
      key: agentSessionProviderHandleKey(previous.handle),
      reason: 'restore-failed',
      replacedAt: 1_000
    })
    expect(opened.link?.supersedesKey).toBeUndefined()
    await closeQuietly(adapter)
  })

  it('supersedes an unsaved creation when its conversation cannot be reopened', async () => {
    const missing = 'mvs_unsaved'
    const previous: AgentSessionProviderHandleLink = {
      linkId: 'link-unsaved',
      origin: 'created',
      mintedAtFence: 7,
      observedAt: 1,
      handle: { transport: 'mcode-app-server', agent: 'minimax-code', nativeId: missing }
    }
    const { adapter, opened } = await setup('basic', () => missing, {
      previous,
      resumeReplacement: {
        supersedesKey: agentSessionProviderHandleKey(previous.handle)
      }
    })
    expect(opened.link?.supersedesKey).toBe(agentSessionProviderHandleKey(previous.handle))
    expect(opened.link?.replaces).toBeUndefined()
    await closeQuietly(adapter)
  })

  it('reports an expired desktop sign-in instead of the raw auth-pending payload', async () => {
    const { adapter } = await setup('auth-pending', undefined, {
      authContext: {
        authState: 'authenticated',
        accessToken: 'expired-token',
        realUserID: 'user-1'
      },
      refreshAuthContext: async () => undefined
    })
    const outcome = await adapter.dispatch({
      sessionId: 'session-1',
      clientMessageId: 'client-auth',
      fence: 7,
      body: userMessage('hello')
    })
    expect(outcome).toMatchObject({
      state: 'rejected',
      rejection: {
        kind: 'notSignedIn',
        detail: { text: 'MiniMax Code desktop sign-in has expired', audience: 'person' }
      }
    })
    await closeQuietly(adapter)
  })

  it('pushes a refreshed desktop token once and accepts the turn on the retry', async () => {
    let calls = 0
    const { adapter, log } = await setup('auth-refresh', undefined, {
      authContext: {
        authState: 'authenticated',
        accessToken: 'stale-token',
        realUserID: 'user-1'
      },
      refreshAuthContext: async () => {
        calls += 1
        return {
          authState: 'authenticated',
          accessToken: 'fresh-token',
          realUserID: 'user-1',
          expiresAtMs: Date.now() + 60 * 60_000
        }
      }
    })
    const outcome = await adapter.dispatch({
      sessionId: 'session-1',
      clientMessageId: 'client-refresh',
      fence: 7,
      body: userMessage('hello')
    })
    expect(outcome.state).toBe('accepted')
    expect(calls).toBe(1)
    const authNotifications = (await readFrames(log)).filter(
      (entry) => asRecord(entry.rpc)?.method === 'runtime/authContext'
    )
    expect(authNotifications).toHaveLength(2)
    await until(() => !adapter.holdsDispatch('session-1'))
    await closeQuietly(adapter)
  })

  it('shows a background command while it runs and ends it when the task settles', async () => {
    const { adapter, evidence } = await setup('background-command')
    const outcome = await adapter.dispatch({
      sessionId: 'session-1',
      clientMessageId: 'client-bg-command',
      fence: 7,
      body: userMessage('BACKGROUND-COMMAND')
    })
    expect(outcome.state).toBe('accepted')
    await until(() => evidence.some((item) => item.type === 'live'))
    expect(evidence.filter((item) => item.type === 'live')).toEqual([
      expect.objectContaining({
        type: 'live',
        child: expect.objectContaining({
          handle: { idKind: 'task_id', id: 'bg_cmd_1' },
          kind: 'command',
          residency: 'background',
          state: 'working',
          description: 'Build the desktop installer',
          stoppable: true
        })
      })
    ])
    await until(() => !adapter.holdsDispatch('session-1'))
    await until(() => evidence.some((item) => item.type === 'ended'))
    expect(evidence.filter((item) => item.type === 'ended')).toEqual([
      expect.objectContaining({
        type: 'ended',
        outcome: 'succeeded',
        handle: { idKind: 'task_id', id: 'bg_cmd_1' }
      })
    ])
    await closeQuietly(adapter)
  })
})

describe('McodeStructuredSessionAdapter skill commands', () => {
  it('reports enabled non-colliding skills from /runtime/skills through readCommands and refreshCommands', async () => {
    const { adapter } = await setup()
    try {
      await adapter.refreshCommands?.('session-1')
      const commands = adapter.readCommands?.('session-1')
      expect(commands).toHaveLength(1)
      expect(commands?.[0]).toMatchObject({
        name: 'fake-skill',
        kind: 'skill',
        description: 'Fake loaded skill',
        path: '/tmp/skills/fake-skill/SKILL.md'
      })
      const cached = adapter.readCommands?.('session-1')
      await adapter.refreshCommands?.('session-1')
      expect(adapter.readCommands?.('session-1')).toBe(cached)
    } finally {
      await closeQuietly(adapter)
    }
  })
})
