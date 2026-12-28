import { describe, expect, it } from 'vitest'
import { McodeSubagents, type McodeSubagentsConnection } from './mcode-subagents'
import type { ProviderTimelineEvent } from '../../native-chat/agent-session-timeline/provider-timeline-event'
import type { AgentChildWorkEvidence } from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { McodeSessionMessage } from '../app-server/subagent-protocol'

function executionMessage(
  parentId: string,
  childId: string,
  status: string,
  runId = 'turn_task_bg_bg_1'
): Record<string, unknown> {
  return {
    type: 2,
    agent_message: {
      msg_id: `subagent-execution:${childId}:${runId}:${status === 'started' ? 'started' : 'terminal'}`,
      msg_type: 3,
      msg_content: JSON.stringify({
        eventType: 'subagent.execution',
        parent_session_id: parentId,
        child_session_id: childId,
        turn_id: runId,
        status,
        agent_name: 'explore',
        agent_display_name: 'Explore',
        sub_model: 'custom_provider:nas/deepseek-v4.1-flash'
      })
    }
  }
}

function taskResultFrame(
  toolCallId: string,
  childId: string,
  description: string
): Record<string, unknown> {
  return {
    type: 2,
    agent_message: {
      msg_id: 'msg-assistant-spawn',
      role: 'assistant',
      msg_type: 2,
      tool_calls: [
        {
          tool_name: 'task',
          tool_call_id: toolCallId,
          tool_call_status: 2,
          tool_call_args: JSON.stringify({
            description,
            agent_name: 'explore',
            model: 'custom_provider:nas/deepseek-v4.1-flash',
            effort: 'high'
          }),
          tool_call_result_data: JSON.stringify({
            content: [
              {
                type: 'text',
                text: `<task_background task_id="bg_1" session_id="${childId}">started</task_background>`
              }
            ],
            details: {
              agent_name: 'explore',
              agent_display_name: 'Explore',
              task_id: 'bg_1',
              sub_session_id: childId,
              sub_turn_id: 'turn_task_bg_bg_1'
            }
          })
        }
      ]
    }
  }
}

type Harness = {
  tracker: McodeSubagents
  evidence: AgentChildWorkEvidence[]
  events: ProviderTimelineEvent[]
  calls: { method: string; path: string }[]
  setMessages: (childId: string, messages: McodeSessionMessage[]) => void
  setStatus: (childId: string, statusType: number) => void
  setBackgroundTasks: (
    items: readonly Record<string, unknown>[],
    details: Readonly<Record<string, Record<string, unknown>>>
  ) => void
  setTreeChildren: (rootId: string, children: readonly unknown[]) => void
}

function harness(): Harness {
  const evidence: AgentChildWorkEvidence[] = []
  const events: ProviderTimelineEvent[] = []
  const calls: { method: string; path: string }[] = []
  const messages = new Map<string, McodeSessionMessage[]>()
  const status = new Map<string, number>()
  let taskItems: readonly Record<string, unknown>[] = []
  const taskDetails = new Map<string, Record<string, unknown>>()
  const treeChildren = new Map<string, readonly unknown[]>()
  const connection: McodeSubagentsConnection = {
    closed: false,
    call: async (input) => {
      calls.push({ method: input.method, path: input.path })
      const url = new URL(input.path, 'http://fake')
      if (input.method === 'GET' && /^\/agent\/[^/]+\/session\/tree$/.test(url.pathname)) {
        const sessions = [...treeChildren.entries()].map(([rootId, children]) => ({
          session: { session_id: rootId, agent_name: 'mavis' },
          child_sessions: children
        }))
        return { sessions, has_more: false }
      }
      if (input.method === 'GET' && /^\/session\/[^/]+\/background-tasks$/.test(url.pathname)) {
        return { items: taskItems }
      }
      if (
        input.method === 'GET' &&
        /^\/session\/[^/]+\/background-tasks\/[^/]+$/.test(url.pathname)
      ) {
        const id = decodeURIComponent(url.pathname.split('/')[4] ?? '')
        return {
          task: taskDetails.get(id) ?? { task_id: id, status: 1, updated_at: 1 }
        }
      }
      if (input.method === 'GET' && /^\/session\/[^/]+$/.test(url.pathname)) {
        const id = decodeURIComponent(url.pathname.split('/')[2] ?? '')
        return { session: { session_id: id, status: { status_type: status.get(id) ?? 1 } } }
      }
      if (input.method === 'GET' && /^\/session\/[^/]+\/message$/.test(url.pathname)) {
        const id = decodeURIComponent(url.pathname.split('/')[2] ?? '')
        return { messages: messages.get(id) ?? [], has_more: false }
      }
      if (input.method === 'POST' && url.pathname.endsWith('/stop')) {
        return { task: { task_id: 'bg_1', status: 'canceled' } }
      }
      throw new Error(`unscripted ${input.method} ${input.path}`)
    }
  }
  const tracker = new McodeSubagents({
    connection,
    sessionId: 'orca-session',
    nativeSessionId: () => 'mvs_parent',
    apply: (batch) => events.push(...batch),
    onEvidence: (batch) => evidence.push(...batch),
    now: () => 100,
    pollIntervalMs: 5
  })
  return {
    tracker,
    evidence,
    events,
    calls,
    setMessages: (id, rows) => messages.set(id, rows),
    setStatus: (id, value) => status.set(id, value),
    setBackgroundTasks: (items, details) => {
      taskItems = items
      for (const [key, value] of Object.entries(details)) {
        taskDetails.set(key, value)
      }
    },
    setTreeChildren: (rootId, children) => {
      treeChildren.set(rootId, children)
    }
  }
}

async function waitFor(predicate: () => boolean): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const started = Date.now()
    const check = (): void => {
      if (predicate()) {
        resolve()
      } else if (Date.now() - started > 2_000) {
        reject(new Error('timed out waiting for condition'))
      } else {
        setTimeout(check, 5)
      }
    }
    check()
  })
}

const childRunning: McodeSessionMessage[] = [
  { msg_id: 'msg-user-child', role: 'user', msg_type: 1, msg_content: 'Inspect the workspace' },
  {
    msg_id: 'msg-child-1',
    role: 'assistant',
    msg_type: 2,
    thinking_content: 'Looking around.',
    msg_content: 'Checking files.',
    finish_reason: 'toolUse',
    tool_calls: [
      {
        tool_name: 'bash',
        tool_call_id: 'child_call_1',
        tool_call_status: 1,
        tool_call_args: JSON.stringify({ command: 'ls -la' })
      }
    ],
    usage: { total_tokens: 1200 }
  }
]

const childFinished: McodeSessionMessage[] = [
  childRunning[0]!,
  {
    msg_id: 'msg-child-1',
    role: 'assistant',
    msg_type: 2,
    thinking_content: 'Looking around.',
    msg_content: 'Checking files.',
    finish_reason: 'toolUse',
    tool_calls: [
      {
        tool_name: 'bash',
        tool_call_id: 'child_call_1',
        tool_call_status: 2,
        tool_call_args: JSON.stringify({ command: 'ls -la' }),
        tool_call_result_data: JSON.stringify({
          content: [{ type: 'text', text: 'README.md\n' }]
        })
      }
    ],
    usage: { total_tokens: 1200 }
  },
  {
    msg_id: 'msg-child-2',
    role: 'assistant',
    msg_type: 2,
    msg_content: 'Done: the workspace is healthy.',
    finish_reason: 'stop',
    usage: { total_tokens: 2400 }
  }
]

describe('McodeSubagents', () => {
  it('publishes a child session as child work and projects its transcript into a subagent thread', async () => {
    const h = harness()
    h.setMessages('mvs_child_1', childRunning)
    h.setStatus('mvs_child_1', 1)

    h.tracker.observeFrame(taskResultFrame('call_task_1', 'mvs_child_1', 'Inspect workspace'))
    h.tracker.observeFrame(executionMessage('mvs_parent', 'mvs_child_1', 'started'))

    await waitFor(() => h.events.some((event) => event.type === 'text.delta'))

    const live = h.evidence.find(
      (edge) => edge.type === 'live' && edge.child.operation?.toolName === 'bash'
    )
    expect(live).toMatchObject({
      type: 'live',
      child: {
        handle: { idKind: 'task_id', id: 'mvs_child_1', runId: 'turn_task_bg_bg_1' },
        kind: 'agent',
        residency: 'background',
        state: 'working',
        description: 'Inspect workspace',
        name: 'explore',
        agentType: 'Explore',
        model: 'deepseek-v4.1-flash',
        effort: 'high',
        operation: { toolName: 'bash', input: 'ls -la' },
        stoppable: true
      }
    })

    const thread = { thread: 'mvs_child_1', scope: AGENT_JOURNAL_THREAD_SCOPE }
    const producer = { agentId: 'mvs_child_1', producerKind: 'agent' }
    expect(h.events).toContainEqual({
      type: 'text.delta',
      item: { stream: 'reasoning:msg-child-1' },
      channel: 'reasoning',
      text: 'Looking around.',
      join: thread,
      producer
    })
    expect(h.events).toContainEqual({
      type: 'text.delta',
      item: { stream: 'assistant:msg-child-1' },
      channel: 'assistant',
      text: 'Checking files.',
      join: thread,
      producer
    })
    expect(h.events).toContainEqual(
      expect.objectContaining({
        type: 'item.open',
        item: 'tool:child_call_1',
        body: expect.objectContaining({
          kind: 'tool-call',
          name: 'bash',
          state: 'running',
          input: { command: 'ls -la' }
        }),
        join: thread,
        producer
      })
    )

    h.setMessages('mvs_child_1', childFinished)
    h.setStatus('mvs_child_1', 0)
    h.tracker.observeFrame(executionMessage('mvs_parent', 'mvs_child_1', 'completed'))

    await waitFor(() => h.evidence.some((edge) => edge.type === 'ended'))
    const ended = h.evidence.find((edge) => edge.type === 'ended')
    expect(ended).toMatchObject({
      type: 'ended',
      handle: { idKind: 'task_id', id: 'mvs_child_1', runId: 'turn_task_bg_bg_1' },
      outcome: 'succeeded',
      totalTokens: 2400
    })
    expect(h.events).toContainEqual(
      expect.objectContaining({
        type: 'item.close',
        item: 'tool:child_call_1',
        body: expect.objectContaining({ state: 'completed' }),
        join: thread,
        producer
      })
    )

    const pollsAtEnd = h.calls.filter((call) => call.path.includes('/message')).length
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(h.calls.filter((call) => call.path.includes('/message')).length).toBe(pollsAtEnd)
    h.tracker.dispose()
  })

  it('settles a child that finished without a parent terminal frame and stops one named by id', async () => {
    const h = harness()
    h.setMessages('mvs_child_1', childRunning)
    h.setStatus('mvs_child_1', 1)
    h.tracker.observeFrame(taskResultFrame('call_task_1', 'mvs_child_1', 'Inspect workspace'))

    await waitFor(() =>
      h.calls.some((call) => call.method === 'GET' && call.path.includes('/message'))
    )

    h.setMessages('mvs_child_1', childFinished)
    h.setStatus('mvs_child_1', 0)
    await waitFor(() => h.evidence.some((edge) => edge.type === 'ended'))
    expect(h.evidence.find((edge) => edge.type === 'ended')).toMatchObject({
      outcome: 'succeeded',
      lastMessage: 'Done: the workspace is healthy.'
    })
    h.tracker.dispose()

    const stopped = harness()
    stopped.setMessages('mvs_child_2', childRunning)
    stopped.setStatus('mvs_child_2', 1)
    stopped.tracker.observeFrame(taskResultFrame('call_task_2', 'mvs_child_2', 'Long task'))
    const acknowledgements: string[] = []
    const result = await stopped.tracker.stop(['mvs_child_2'], (ack) =>
      acknowledgements.push(ack.taskId)
    )
    expect(result).toEqual({ cancelled: true })
    expect(acknowledgements).toEqual(['mvs_child_2'])
    expect(
      stopped.calls.some(
        (call) => call.method === 'POST' && call.path.endsWith('/background-tasks/bg_1/stop')
      )
    ).toBe(true)
    stopped.tracker.dispose()
  })

  it('restarts an ended child on task_append without settling on the prior run answer', async () => {
    const h = harness()
    h.setMessages('mvs_child_1', childRunning)
    h.setStatus('mvs_child_1', 1)
    h.tracker.observeFrame(taskResultFrame('call_task_1', 'mvs_child_1', 'Inspect workspace'))
    await waitFor(() => h.calls.some((call) => call.path.includes('/message')))

    h.setMessages('mvs_child_1', childFinished)
    h.setStatus('mvs_child_1', 0)
    await waitFor(() => h.evidence.some((edge) => edge.type === 'ended'))

    h.setMessages('mvs_child_1', childFinished)
    h.setStatus('mvs_child_1', 0)
    h.tracker.observeFrame(taskAppendFrame('call_append_1', 'bg_1', 'bg_2'))

    const restartedLive = h.evidence.find((edge) => edge.type === 'live' && edge.restart === true)
    expect(restartedLive).toMatchObject({
      type: 'live',
      restart: true,
      child: { handle: { idKind: 'task_id', id: 'mvs_child_1', runId: 'bg_2' } }
    })
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(h.evidence.filter((edge) => edge.type === 'ended')).toHaveLength(1)

    h.setMessages('mvs_child_1', [
      ...childFinished,
      {
        msg_id: 'msg-child-append-done',
        role: 'assistant',
        msg_type: 2,
        msg_content: 'Second run finished.',
        finish_reason: 'stop'
      }
    ])
    await waitFor(() => h.evidence.filter((edge) => edge.type === 'ended').length === 2)
    expect(h.evidence.filter((edge) => edge.type === 'ended')[1]).toMatchObject({
      outcome: 'succeeded',
      handle: { id: 'mvs_child_1', runId: 'bg_2' },
      lastMessage: 'Second run finished.'
    })

    h.tracker.observeFrame(taskResultFrame('call_task_1', 'mvs_child_1', 'Inspect workspace'))
    expect(h.evidence.filter((edge) => edge.type === 'live' && edge.restart === true)).toHaveLength(
      1
    )
    h.tracker.dispose()
  })

  it('hydrates running subagents after restart and stops their active task id while ignoring bash tasks', async () => {
    const h = harness()
    h.setMessages('mvs_parent', [
      {
        msg_id: 'm-parent-1',
        role: 'assistant',
        msg_type: 2,
        tool_calls: [
          {
            tool_name: 'task',
            tool_call_id: 'call_t1',
            tool_call_status: 2,
            tool_call_args: JSON.stringify({ description: '制作视频', agent_name: 'worker' }),
            tool_call_result_data:
              '<task_background task_id="bg_1" session_id="mvs_child_1">started</task_background>'
          }
        ]
      },
      {
        msg_id: 'm-parent-2',
        role: 'assistant',
        msg_type: 2,
        tool_calls: [
          {
            tool_name: 'task_append',
            tool_call_id: 'call_ta1',
            tool_call_status: 2,
            tool_call_args: JSON.stringify({ task_id: 'bg_1', content: '继续' }),
            tool_call_result_data: '<task_append task_id="bg_2" mode="activated" accepted="true" />'
          }
        ]
      }
    ])
    h.setBackgroundTasks(
      [
        { task_id: 'bg_bash', status: 1, created_at: 10 },
        { task_id: 'bg_2', status: 1, created_at: 20 }
      ],
      {
        bg_2: { task_id: 'bg_2', status: 1, display_name: '制作视频' },
        bg_bash: { task_id: 'bg_bash', status: 1, command: 'sleep 10' }
      }
    )
    h.setTreeChildren('mvs_parent', [
      {
        session_id: 'mvs_child_1',
        title: '制作视频',
        agent_name: 'worker',
        status: { status_type: 1 }
      }
    ])
    h.setMessages('mvs_child_1', childRunning)
    h.setStatus('mvs_child_1', 1)

    await h.tracker.hydrate()
    expect(
      h.evidence.some(
        (edge) =>
          edge.type === 'live' &&
          edge.restart === true &&
          edge.child.handle.id === 'mvs_child_1' &&
          edge.child.handle.runId === 'bg_2'
      )
    ).toBe(true)
    expect(
      h.evidence.every((edge) => edge.type !== 'live' || edge.child.handle.id === 'mvs_child_1')
    ).toBe(true)

    await h.tracker.hydrate()
    expect(h.evidence.filter((edge) => edge.type === 'live' && edge.restart === true)).toHaveLength(
      1
    )
    expect(h.evidence.some((edge) => edge.type === 'ended')).toBe(false)

    const stopped = await h.tracker.stop(['mvs_child_1'])
    expect(stopped.cancelled).toBe(true)
    expect(
      h.calls.some(
        (call) => call.method === 'POST' && call.path.endsWith('/background-tasks/bg_2/stop')
      )
    ).toBe(true)
    h.tracker.dispose()
  })

  it('uses task_query subagent mappings to resolve task_append without a hydrate round trip', () => {
    const h = harness()
    h.setMessages('mvs_child_q', childRunning)
    h.setStatus('mvs_child_q', 1)
    const queryFrame = {
      type: 2,
      agent_message: {
        msg_id: 'msg-query-1',
        role: 'assistant',
        msg_type: 2,
        tool_calls: [
          {
            tool_name: 'task_query',
            tool_call_id: 'call_query_1',
            tool_call_status: 2,
            tool_call_args: JSON.stringify({ task_id: 'bg_q1' }),
            tool_call_result_data: JSON.stringify({
              content: [
                {
                  type: 'text',
                  text: '- bg_q1 [subagent/running] 子任务 (session_id=mvs_child_q execution_mode=background)'
                }
              ],
              details: {
                task: {
                  task_id: 'bg_q1',
                  kind: 'subagent',
                  status: 'running',
                  session_id: 'mvs_child_q',
                  description: '子任务'
                }
              }
            })
          }
        ]
      }
    }
    h.tracker.observeFrame(queryFrame)
    h.tracker.observeFrame(queryFrame)
    expect(h.evidence.filter((edge) => edge.type === 'live')).toHaveLength(1)

    h.tracker.observeFrame(taskAppendFrame('call_append_q', 'bg_q1', 'bg_q2'))
    expect(
      h.evidence.some(
        (edge) =>
          edge.type === 'live' &&
          edge.restart === true &&
          edge.child.handle.id === 'mvs_child_q' &&
          edge.child.handle.runId === 'bg_q2'
      )
    ).toBe(true)
    h.tracker.dispose()
  })
})

function taskAppendFrame(
  toolCallId: string,
  oldTaskId: string,
  newTaskId: string
): Record<string, unknown> {
  return {
    type: 2,
    agent_message: {
      msg_id: `msg-${toolCallId}`,
      role: 'assistant',
      msg_type: 2,
      tool_calls: [
        {
          tool_name: 'task_append',
          tool_call_id: toolCallId,
          tool_call_status: 2,
          tool_call_args: JSON.stringify({ task_id: oldTaskId, content: '继续' }),
          tool_call_result_data: JSON.stringify({
            content: [
              {
                type: 'text',
                text: `<task_append task_id="${newTaskId}" mode="activated" accepted="true" />`
              }
            ],
            details: { task_id: newTaskId, mode: 'activated', accepted: true }
          })
        }
      ]
    }
  }
}
