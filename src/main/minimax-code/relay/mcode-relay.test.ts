import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderRelayAttachResult } from '../../daemon/protocol/daemon-provider-relay-protocol'
import {
  installProviderRelayRoute,
  providerRelayMayKeepChat
} from '../../provider-relay/app-provider-relays'
import { providerRelayAgentReattachable } from '../../provider-relay/provider-relay-agent-capabilities'
import type {
  ProviderRelayChannel,
  ProviderRelaySink
} from '../../provider-relay/provider-relay-channel'
import { isJsonRpcAnswerAbove } from '../../provider-relay/relayed-json-rpc-lines'
import { RelayedProviderChild } from '../../provider-relay/relayed-provider-child'
import { relayedManagedProcess } from '../../provider-relay/relayed-managed-process'
import type { StructuredAgentSessionEventSink } from '../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import { recordingStructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-logger.test-fixture'
import type {
  StructuredAgentSessionAcquireInput,
  StructuredAgentSessionLifecycleEvent
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { McodeConnection } from '../app-server/connection'
import { MCODE_API_PREFIX } from '../app-server/protocol'
import { McodeSession } from '../structured/mcode-structured-session-state'
import { startMcodeSession } from '../structured/mcode-structured-session-start'
import type { McodeResolvedLaunch } from '../structured/mcode-structured-launch'
import {
  MCODE_RELAY_AGENT,
  mcodeRelayOpenWork,
  registerMcodeRelayAgent
} from './mcode-relay-markers'
import type { McodeRelayedProcess } from './mcode-relay-launch'

const NATIVE_ID = 'mvs_relay_1'

function attachResult(over?: Partial<ProviderRelayAttachResult>): ProviderRelayAttachResult {
  return {
    replayThroughSeq: 0,
    pending: [],
    maxClientRequestId: null,
    initializeResultSent: false,
    stderrTail: '',
    exit: null,
    ...over
  }
}

function makeChannel(handlers: {
  attach: () => Promise<ProviderRelayAttachResult>
  onWrite: (data: string) => void
}) {
  let sink: ProviderRelaySink | null = null
  let closeCalls = 0
  const fake = {
    bind: (_id: string, s: ProviderRelaySink) => {
      sink = s
      return () => {}
    },
    attach: handlers.attach,
    write: async (_id: string, data: string) => {
      handlers.onWrite(data)
      return {}
    },
    ack: async () => ({}),
    scheduleAck: (run: () => void) => {
      const timer = setTimeout(run, 60_000)
      timer.unref?.()
      return () => clearTimeout(timer)
    },
    detach: async () => ({}),
    close: async () => {
      closeCalls++
      sink?.exit({ code: 0, signal: null })
      return { closed: true }
    },
    isBound: () => true,
    release: () => {},
    daemonPid: 1,
    client: { ensureConnected: async () => {} }
  }
  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test relay channel stub.
    channel: fake as unknown as ProviderRelayChannel,
    sink: () => {
      if (!sink) {
        throw new Error('relay child not bound')
      }
      return sink
    },
    closeCalls: () => closeCalls
  }
}

function createFakeServer(emit: (line: string) => void) {
  let emitCurrent = emit
  const httpRequests: { method: string; url: string; body?: unknown }[] = []
  const resumeStreams: { id: string; body: Record<string, unknown> }[] = []
  const messageStreams: string[] = []
  let initCount = 0
  let abortCalls = 0
  let nativeStatus = 'idle'

  const frameMsg = (frame: Record<string, unknown>) => {
    emitCurrent(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'desktopService/transport',
        params: { frame }
      })
    )
  }
  const respondJson = (frameId: string, value: unknown, status = 200) => {
    frameMsg({ type: 'response-start', id: frameId, status, headers: {} })
    frameMsg({ type: 'stream-chunk', id: frameId, payload: JSON.stringify(value) })
    frameMsg({ type: 'stream-done', id: frameId })
  }

  return {
    setEmit: (next: (line: string) => void) => {
      emitCurrent = next
    },
    sendSse: (frameId: string, event: Record<string, unknown>) => {
      const text = `data: ${JSON.stringify(event)}\n\n`
      const mid = Math.floor(text.length / 2)
      frameMsg({ type: 'stream-chunk', id: frameId, payload: text.slice(0, mid) })
      frameMsg({
        type: 'stream-chunk',
        id: frameId,
        payload: { encoding: 'base64', data: Buffer.from(text.slice(mid)).toString('base64') }
      })
    },
    finishStream: (frameId: string) => frameMsg({ type: 'stream-done', id: frameId }),
    httpRequests,
    resumeStreams,
    messageStreams,
    abortCalls: () => abortCalls,
    initCount: () => initCount,
    nativeStatus: (s: string) => {
      nativeStatus = s
    },
    receive: (data: string) => {
      for (const line of data.split('\n')) {
        if (!line.trim()) {
          continue
        }
        const msg = JSON.parse(line) as {
          id?: unknown
          method?: string
          params?: { frame?: Record<string, unknown> }
        }
        if (msg.method === 'initialize') {
          initCount++
          emitCurrent(
            JSON.stringify({
              jsonrpc: '2.0',
              id: msg.id,
              result: {
                protocolVersion: 1,
                serverInfo: { name: 'mcode-app-server', version: '0.7.4' },
                capabilities: { desktopService: { transportProtocolVersion: 2 } }
              }
            })
          )
          continue
        }
        if (msg.method !== 'desktopService/transport') {
          continue
        }
        const frame = msg.params?.frame
        if (!frame || frame.type !== 'request') {
          continue
        }
        const id = String(frame.id)
        const method = String(frame.method)
        const url = String(frame.url)
        const body = typeof frame.body === 'string' ? JSON.parse(frame.body) : undefined
        httpRequests.push({ method, url, ...(body !== undefined ? { body } : {}) })
        const path = url.startsWith(MCODE_API_PREFIX) ? url.slice(MCODE_API_PREFIX.length) : url
        if (method === 'GET' && path === '/agent') {
          respondJson(id, { agents: [{ name: 'mavis', agent_role: 'orchestrator' }] })
        } else if (method === 'POST' && path === '/agent/mavis/session') {
          respondJson(id, { session_id: NATIVE_ID, agent_name: 'mavis' })
        } else if (method === 'GET' && path === `/session/${NATIVE_ID}`) {
          respondJson(id, { session: { session_id: NATIVE_ID, status: nativeStatus } })
        } else if (method === 'PUT' && path === '/permission/mode') {
          respondJson(id, { mode: body?.mode ?? 'default' })
        } else if (method === 'GET' && path === '/models/list') {
          respondJson(id, { models: [] })
        } else if (method === 'GET' && path === '/permission/requests') {
          respondJson(id, { requests: [] })
        } else if (method === 'GET' && path === '/events') {
          frameMsg({
            type: 'response-start',
            id,
            status: 200,
            headers: { 'content-type': 'text/event-stream' }
          })
        } else if (method === 'POST' && path === `/session/${NATIVE_ID}/message`) {
          messageStreams.push(id)
          frameMsg({
            type: 'response-start',
            id,
            status: 200,
            headers: { 'content-type': 'text/event-stream' }
          })
        } else if (method === 'POST' && path === `/session/${NATIVE_ID}/resume`) {
          resumeStreams.push({ id, body: body ?? {} })
          frameMsg({
            type: 'response-start',
            id,
            status: 200,
            headers: { 'content-type': 'text/event-stream' }
          })
        } else if (method === 'POST' && path === `/session/${NATIVE_ID}/abort`) {
          abortCalls++
          respondJson(id, { success: true })
        } else {
          respondJson(id, { error: `unexpected ${method} ${path}` }, 500)
        }
      }
    }
  }
}

const logger = recordingStructuredAgentSessionLogger().logger
const processSpec: ProviderProcessLaunch = {
  command: 'mcode',
  args: ['app-server', '--stdio'],
  cwd: '/tmp',
  env: {}
}

function makeInput(sessionId: string, fence: number, steps: unknown[]) {
  const noop = (): void => {}
  const events: StructuredAgentSessionEventSink = {
    appendItem: noop,
    appendTombstone: noop,
    publish: noop,
    tryAppendTransition: (t) => {
      steps.push(...t.steps)
      return { accepted: true }
    }
  }
  return {
    identity: {
      sessionId,
      workspaceId: 'ws-1',
      hostId: 'local',
      agent: 'minimax-code',
      providerHandle: null
    },
    fence,
    spawnToken: `spawn-${fence}`,
    permissionMode: 'ask',
    events,
    signal: new AbortController().signal
  } as unknown as StructuredAgentSessionAcquireInput
}

describe('MiniMax Code provider relay', () => {
  afterEach(() => {
    installProviderRelayRoute(null)
  })

  it('registers minimax-code as a reattachable keepable provider and reports busy/idle open work', () => {
    expect(providerRelayMayKeepChat('minimax-code', true)).toBe(false)
    registerMcodeRelayAgent()
    installProviderRelayRoute({
      current: async () => null,
      all: async () => [],
      appVersion: '1.0.0',
      idleStopMs: () => null
    })
    expect(providerRelayAgentReattachable(MCODE_RELAY_AGENT)).toBe(true)
    expect(providerRelayMayKeepChat('minimax-code', true)).toBe(true)
    expect(providerRelayMayKeepChat('minimax-code', false)).toBe(false)
    expect(mcodeRelayOpenWork(true)).toEqual({ unknown: [['active']] })
    expect(mcodeRelayOpenWork(false)).toEqual({ unknown: [] })
  })

  it('hands a running turn to the daemon on quit and reattaches it once via anchored /resume', async () => {
    let seq = 0
    const runOneChannel = makeChannel({
      attach: async () => attachResult(),
      onWrite: (data) => server.receive(data)
    })
    const server = createFakeServer((line) => runOneChannel.sink().line('relayData', ++seq, line))
    const child1 = new RelayedProviderChild({
      channel: runOneChannel.channel,
      relayId: 'relay-mcode-1',
      pid: 4321,
      policy: () => ({ idleStopMs: null, markers: [] })
    })
    await child1.start(0)
    const relayed1: McodeRelayedProcess = {
      managed: relayedManagedProcess(child1),
      child: child1,
      reattached: false,
      agentExited: false,
      idPrefix: 'run1aaaa1111',
      initialRpcId: 0
    }
    const lifecycle1: StructuredAgentSessionLifecycleEvent[] = []
    const steps1: unknown[] = []
    const persistedCursors: string[] = []
    const launch1: McodeResolvedLaunch = {
      command: 'mcode',
      prefixArgs: [],
      cwd: '/tmp',
      env: {},
      region: 'cn',
      previous: null,
      workspace: '/tmp'
    }
    const input1 = makeInput('chat-mcode-1', 1, steps1)
    const conn1 = new McodeConnection(processSpec, {
      managed: relayed1.managed,
      idPrefix: relayed1.idPrefix,
      initialRpcId: 0
    })
    const session1 = new McodeSession(
      input1,
      'gen-1',
      launch1,
      conn1,
      {
        logger,
        onLifecycle: (e) => lifecycle1.push(e),
        persistResumePoint: async ({ handle }) => {
          if (handle.resumeCursor) {
            persistedCursors.push(handle.resumeCursor)
          }
        }
      },
      relayed1
    )
    await startMcodeSession(session1, input1, logger)
    expect(server.initCount()).toBe(1)
    expect(session1.nativeSessionId).toBe(NATIVE_ID)
    session1.openResult()

    // Open a message stream like dispatchMcodeMessage and stream partial text on it.
    const turnKey = 'mcode:cm-relay-1'
    let openedMessage = false
    const messageHandle = conn1.openStream({
      method: 'POST',
      path: `/session/${NATIVE_ID}/message`,
      body: { content: 'hi' },
      timeoutMs: null,
      onStart: (status) => {
        if (status === 200) {
          openedMessage = true
          session1.lane.apply(session1.translator.open('cm-relay-1', 1_000, turnKey))
          session1.permissions.startTurn(turnKey)
        }
      },
      onEvent: (event) => {
        session1.resumeCursor.note(event)
        session1.lane.apply(session1.translator.projectFrame(event, Date.now()))
      }
    })
    void messageHandle.done.catch(() => {})
    await vi.waitFor(() => expect(openedMessage && server.messageStreams.length === 1).toBe(true))
    server.nativeStatus('started')
    const msgFrame1 = server.messageStreams[0]!
    server.sendSse(msgFrame1, {
      type: 2,
      agent_message: { msg_id: 'm-step-1', role: 'assistant', msg_content: 'first step' }
    })
    server.sendSse(msgFrame1, {
      type: 6,
      agent_message_chunk: { msg_id: 'm-assist-1', role: 'assistant', msg_content: 'hello ' }
    })
    await vi.waitFor(() => expect(persistedCursors).toContain('m-step-1'))
    const openJournalTurnId = session1.lane.openTurnId
    expect(openJournalTurnId).not.toBeNull()

    // Simulate quit: detach hands the agent to the daemon, then adapter close must not abort or kill it.
    await child1.detach(() => ({
      idleStopMs: 1_800_000,
      markers: [],
      open: mcodeRelayOpenWork(session1.holdsDispatch())
    }))
    expect(child1.handedOff).toBe(true)
    const closeResult = await session1.close(true)
    expect(closeResult).toEqual({ root: 'exited', tree: 'exited' })
    expect(server.abortCalls()).toBe(0)
    expect(runOneChannel.closeCalls()).toBe(0)
    expect(lifecycle1.some((e) => e.type === 'ended')).toBe(false)

    // While Orca is closed, mcode keeps producing output on the OLD message stream (into spool).
    const linesBeforeQuitResume: string[] = []
    server.setEmit((line) => linesBeforeQuitResume.push(line))
    server.sendSse(msgFrame1, {
      type: 6,
      agent_message_chunk: {
        msg_id: 'm-assist-1',
        role: 'assistant',
        msg_content: 'STALE_WHILE_CLOSED'
      }
    })

    // Run 2: reattach a new RelayedProviderChild holding unacked output until session ready.
    const idPrefix2 = 'run2bbbb2222'
    let floor2 = Number.POSITIVE_INFINITY
    const runTwoChannel = makeChannel({
      attach: async () => attachResult({ replayThroughSeq: seq, maxClientRequestId: 10 }),
      onWrite: (data) => server.receive(data)
    })
    server.setEmit((line) => {
      runTwoChannel.sink().line('relayData', ++seq, line)
    })
    const child2 = new RelayedProviderChild({
      channel: runTwoChannel.channel,
      relayId: 'relay-mcode-1',
      pid: 4321,
      policy: () => ({ idleStopMs: null, markers: [] }),
      passWhileHeld: (line) =>
        isJsonRpcAnswerAbove(line, floor2) || line.includes(`orca-mcode-${idPrefix2}-`)
    })
    await child2.start(seq)
    floor2 = 10
    for (const line of linesBeforeQuitResume) {
      runTwoChannel.sink().line('relayData', ++seq, line)
    }

    const relayed2: McodeRelayedProcess = {
      managed: relayedManagedProcess(child2),
      child: child2,
      reattached: true,
      agentExited: false,
      idPrefix: idPrefix2,
      initialRpcId: 10
    }
    const steps2: unknown[] = []
    const lifecycle2: StructuredAgentSessionLifecycleEvent[] = []
    const prevLink = {
      linkId: 'link-1',
      handle: {
        transport: 'mcode-app-server',
        agent: 'minimax-code' as const,
        nativeId: NATIVE_ID,
        resumeCursor: 'm-step-1'
      },
      origin: 'created' as const,
      mintedAtFence: 1,
      observedAt: 1_000
    }
    const launch2: McodeResolvedLaunch = {
      command: 'mcode',
      prefixArgs: [],
      cwd: '/tmp',
      env: {},
      region: 'cn',
      previous: prevLink,
      resumeSessionId: NATIVE_ID,
      workspace: '/tmp'
    }
    const input2 = makeInput('chat-mcode-1', 2, steps2)
    const conn2 = new McodeConnection(processSpec, {
      managed: relayed2.managed,
      idPrefix: relayed2.idPrefix,
      initialRpcId: relayed2.initialRpcId
    })
    const session2 = new McodeSession(
      input2,
      'gen-2',
      launch2,
      conn2,
      { logger, onLifecycle: (e) => lifecycle2.push(e) },
      relayed2
    )
    const keptWork = async () => ({
      turnId: openJournalTurnId,
      turnItemId: 'ti-1',
      userItemId: 'u-1',
      startedAt: 1_000
    })
    await startMcodeSession(session2, input2, logger, keptWork)

    expect(server.initCount()).toBe(1)
    expect(session2.nativeSessionId).toBe(NATIVE_ID)
    expect(session2.translator.isActive).toBe(true)
    expect(session2.lane.openTurnId).toBe(openJournalTurnId)
    await vi.waitFor(() => expect(server.resumeStreams.length).toBeGreaterThan(0))
    expect(server.resumeStreams[0]!.body).toEqual({ after_msg_id: 'm-step-1' })

    const resumeId = server.resumeStreams[0]!.id
    server.sendSse(resumeId, {
      type: 2,
      agent_message: { msg_id: 'm-assist-1', role: 'assistant', msg_content: 'hello world' }
    })
    server.sendSse(resumeId, {
      type: 'session_status',
      session_status: { type: 'finished' }
    })
    server.finishStream(resumeId)
    server.nativeStatus('idle')

    await vi.waitFor(() => expect(session2.lane.openTurnId).toBe(null))
    await vi.waitFor(() => expect(session2.translator.isActive).toBe(false))

    const snapshots: { recordId: string; text: string }[] = []
    for (const s of [...steps1, ...steps2]) {
      const step = s as {
        kind?: string
        resolution?: {
          kind?: string
          identity?: { recordId: string }
          body?: { blocks?: { text?: string }[] }
        }
      }
      if (step.kind === 'item' && step.resolution?.kind === 'text-snapshot') {
        snapshots.push({
          recordId: step.resolution.identity!.recordId,
          text: step.resolution.body?.blocks?.map((b) => b.text ?? '').join('') ?? ''
        })
      }
    }
    const target = snapshots.filter((s) => s.text.includes('hello') || s.text.includes('STALE'))
    expect(target.length).toBeGreaterThan(0)
    expect(new Set(target.map((s) => s.recordId)).size).toBe(1)
    expect(target.at(-1)!.text).toBe('hello world')
    expect(snapshots.some((s) => s.text.includes('STALE_WHILE_CLOSED'))).toBe(false)
    expect(JSON.stringify(steps2)).toContain('"state":"completed"')
    expect(lifecycle2.some((e) => e.type === 'ended')).toBe(false)
    expect(server.abortCalls()).toBe(0)

    await session2.close(true)
    expect(runTwoChannel.closeCalls()).toBe(1)
  })
})
