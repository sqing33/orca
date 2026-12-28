import { describe, expect, it } from 'vitest'
import type { AgentChildWorkEvidence } from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import { McodeBackgroundTasks } from './mcode-background-tasks'
import type { McodeSubagentsConnection } from './mcode-subagents-types'

async function waitFor(predicate: () => boolean): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > 2_000) {
      throw new Error('timed out waiting for condition')
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('McodeBackgroundTasks ownership', () => {
  it('emits no live or ended evidence for a non-bash subagent task even when its detail is terminal', async () => {
    const evidence: AgentChildWorkEvidence[] = []
    const calls: string[] = []
    const connection: McodeSubagentsConnection = {
      closed: false,
      call: async (input) => {
        calls.push(input.path)
        return {
          task: {
            task_id: 'bg_sub',
            display_name: '后台子代理',
            status: 3,
            ended_at: 123
          }
        }
      }
    }
    const tracker = new McodeBackgroundTasks({
      connection,
      nativeSessionId: () => 'mvs_parent',
      onEvidence: (batch) => evidence.push(...batch),
      pollIntervalMs: 5
    })

    tracker.noteUpdated('bg_sub')
    await waitFor(() => calls.some((path) => path.endsWith('/background-tasks/bg_sub')))
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(evidence).toEqual([])
    tracker.dispose()
  })

  it('still publishes live then ended evidence for a bash background task', async () => {
    const evidence: AgentChildWorkEvidence[] = []
    let polls = 0
    const connection: McodeSubagentsConnection = {
      closed: false,
      call: async () => {
        polls += 1
        return {
          task:
            polls === 1
              ? { task_id: 'bg_bash', display_name: '命令', status: 1, command: 'ls -la' }
              : {
                  task_id: 'bg_bash',
                  display_name: '命令',
                  status: 3,
                  ended_at: 456,
                  command: 'ls -la'
                }
        }
      }
    }
    const tracker = new McodeBackgroundTasks({
      connection,
      nativeSessionId: () => 'mvs_parent',
      onEvidence: (batch) => evidence.push(...batch),
      pollIntervalMs: 5
    })

    tracker.observeFrame({
      type: 2,
      agent_message: {
        tool_calls: [
          {
            tool_name: 'bash',
            tool_call_id: 'call_bash_bg',
            tool_call_status: 2,
            tool_call_result_data: JSON.stringify({ details: { task_id: 'bg_bash' } })
          }
        ]
      }
    })
    await waitFor(() => evidence.some((edge) => edge.type === 'ended'))

    expect(evidence[0]).toMatchObject({
      type: 'live',
      child: { kind: 'command', handle: { idKind: 'task_id', id: 'bg_bash' } }
    })
    expect(evidence.at(-1)).toMatchObject({ type: 'ended', outcome: 'succeeded' })
    tracker.dispose()
  })
})
