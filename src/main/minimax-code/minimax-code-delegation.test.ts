import { describe, expect, it } from 'vitest'
import { acpInitializeRequest } from '../acp/protocol/acp-session-runtime-options'
import { withAcpUrlElicitation } from '../acp/requests/acp-url-elicitation'
import { AcpTimelineTranslator } from '../acp/timeline/acp-timeline-translator'
import { MINIMAX_CODE_ACP_DIALECT } from './minimax-code-acp-dialect'
import {
  afterMinimaxCodeDelegationNotification,
  MCODE_DELEGATION_TRANSCRIPT_METHOD,
  MCODE_DELEGATION_UPDATE_METHOD
} from './minimax-code-delegation'

const ROOT = 'mvs_root'

function delegation(members: readonly Record<string, unknown>[], rootSessionId = ROOT) {
  return {
    sessionId: rootSessionId,
    snapshot: { schemaVersion: 1, rootSessionId, members }
  }
}

function translator() {
  return new AcpTimelineTranslator({
    sessionId: ROOT,
    dialect: MINIMAX_CODE_ACP_DIALECT
  })
}

describe('MiniMax Code delegation roster', () => {
  it('opts into the extension notifications mcode sends the delegation roster on', () => {
    const req = acpInitializeRequest({
      clientCapabilities: withAcpUrlElicitation(MINIMAX_CODE_ACP_DIALECT.clientCapabilities)
    })
    expect(req.clientCapabilities?._meta).toEqual({
      'minimax-code/extensions': { version: 1, notifications: true }
    })
  })

  it('publishes a running delegated agent as a child row', () => {
    const acp = translator()
    acp.notification(
      MCODE_DELEGATION_UPDATE_METHOD,
      delegation([
        {
          sessionId: 'mvs_child',
          parentSessionId: ROOT,
          agentName: 'explore',
          task: 'Search the Ubuntu host',
          status: 'running'
        }
      ]),
      100
    )
    expect(acp.subagents.drainEvidence()).toEqual([
      {
        type: 'live',
        observedAt: 100,
        child: {
          handle: { idKind: 'task_id', id: 'mvs_child' },
          kind: 'agent',
          residency: 'background',
          state: 'working',
          description: 'Search the Ubuntu host',
          stoppable: true
        }
      }
    ])
  })

  it('settles a finished delegated agent and reports a failure reason', () => {
    const acp = translator()
    acp.notification(
      MCODE_DELEGATION_UPDATE_METHOD,
      delegation([
        { sessionId: 'mvs_done', parentSessionId: ROOT, task: 'Done work', status: 'completed' },
        {
          sessionId: 'mvs_failed',
          parentSessionId: ROOT,
          task: 'Failed work',
          status: 'failed',
          errorMessage: 'ssh refused'
        }
      ]),
      110
    )
    expect(acp.subagents.drainEvidence()).toEqual([
      {
        type: 'ended',
        observedAt: 110,
        handle: { idKind: 'task_id', id: 'mvs_done' },
        outcome: 'succeeded'
      },
      {
        type: 'ended',
        observedAt: 110,
        handle: { idKind: 'task_id', id: 'mvs_failed' },
        outcome: 'failed',
        lastMessage: 'ssh refused'
      }
    ])
  })

  it('publishes a delegated agent that runs again as a new run', () => {
    const acp = translator()
    acp.notification(
      MCODE_DELEGATION_UPDATE_METHOD,
      delegation([
        { sessionId: 'mvs_again', parentSessionId: ROOT, task: 'Second pass', status: 'running' }
      ]),
      120
    )
    acp.notification(
      MCODE_DELEGATION_UPDATE_METHOD,
      delegation([
        { sessionId: 'mvs_again', parentSessionId: ROOT, task: 'Second pass', status: 'completed' }
      ]),
      130
    )
    expect(acp.subagents.drainEvidence().at(-1)).toMatchObject({
      type: 'ended',
      outcome: 'succeeded'
    })
    acp.notification(
      MCODE_DELEGATION_UPDATE_METHOD,
      delegation([
        { sessionId: 'mvs_again', parentSessionId: ROOT, task: 'Second pass', status: 'running' }
      ]),
      140
    )
    expect(acp.subagents.drainEvidence()).toMatchObject([
      {
        type: 'live',
        observedAt: 140,
        restart: true,
        child: { handle: { idKind: 'task_id', id: 'mvs_again' }, state: 'working' }
      }
    ])
  })

  it('keeps a nested delegated agent under its owner', () => {
    const acp = translator()
    acp.notification(
      MCODE_DELEGATION_UPDATE_METHOD,
      delegation([
        { sessionId: 'mvs_parent', parentSessionId: ROOT, task: 'Parent work', status: 'running' },
        {
          sessionId: 'mvs_grandchild',
          parentSessionId: 'mvs_parent',
          task: 'Nested work',
          status: 'queued'
        }
      ]),
      150
    )
    expect(acp.subagents.drainEvidence().at(-1)).toMatchObject({
      type: 'live',
      child: {
        handle: { idKind: 'task_id', id: 'mvs_grandchild' },
        state: 'working',
        ownerId: 'mvs_parent'
      }
    })
  })

  it('stays silent while the roster did not change', () => {
    const acp = translator()
    const roster = delegation([
      { sessionId: 'mvs_same', parentSessionId: ROOT, task: 'Same work', status: 'running' }
    ])
    acp.notification(MCODE_DELEGATION_UPDATE_METHOD, roster, 170)
    expect(acp.subagents.drainEvidence()).toHaveLength(1)
    acp.notification(MCODE_DELEGATION_UPDATE_METHOD, roster, 180)
    expect(acp.subagents.drainEvidence()).toEqual([])
  })

  it('fetches a delegated agent transcript once it ends', async () => {
    const requests: [string, unknown][] = []
    afterMinimaxCodeDelegationNotification(
      MCODE_DELEGATION_UPDATE_METHOD,
      delegation([
        { sessionId: 'mvs_transcript', parentSessionId: ROOT, task: 'Read me', status: 'completed' }
      ]),
      {
        requestExtension: async (method, params) => {
          requests.push([method, params])
          return { updates: [] }
        },
        emit: () => {}
      }
    )
    expect(requests).toEqual([
      [
        MCODE_DELEGATION_TRANSCRIPT_METHOD,
        { sessionId: ROOT, targetSessionId: 'mvs_transcript', limit: 200 }
      ]
    ])
  })

  it('replays a delegated agent transcript into its subagent view and reply', async () => {
    const acp = translator()
    const completed = delegation([
      { sessionId: 'mvs_view', parentSessionId: ROOT, task: 'See me', status: 'completed' }
    ])
    acp.notification(
      MCODE_DELEGATION_UPDATE_METHOD,
      delegation([
        { sessionId: 'mvs_view', parentSessionId: ROOT, task: 'See me', status: 'running' }
      ]),
      200
    )
    acp.notification(MCODE_DELEGATION_UPDATE_METHOD, completed, 210)
    acp.subagents.drainEvidence()

    const produced: unknown[] = []
    let requests = 0
    afterMinimaxCodeDelegationNotification(MCODE_DELEGATION_UPDATE_METHOD, completed, {
      requestExtension: async () => {
        requests += 1
        return {
          targetSessionId: 'mvs_view',
          updates: [
            {
              sessionUpdate: 'agent_message_chunk',
              messageId: 'm1',
              content: { type: 'text', text: '42' }
            }
          ]
        }
      },
      emit: (method, params) => {
        produced.push(...acp.notification(method, params, 220))
      }
    })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(requests).toBe(1)
    expect(JSON.stringify(produced)).toContain('42')
    expect(acp.subagents.drainEvidence().at(-1)).toMatchObject({
      type: 'ended',
      outcome: 'succeeded',
      lastMessage: '42'
    })
  })

  it('ignores other notifications and an unreadable snapshot', () => {
    const acp = translator()
    acp.notification(
      'session/update',
      { sessionId: ROOT, update: { sessionUpdate: 'agent_message_chunk' } },
      160
    )
    acp.notification(MCODE_DELEGATION_UPDATE_METHOD, { sessionId: ROOT, snapshot: {} }, 165)
    expect(acp.subagents.drainEvidence()).toEqual([])
  })
})
