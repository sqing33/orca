import { describe, expect, it } from 'vitest'
import { McodeTimelineTranslator } from './mcode-structured-events'
import { asRecord, asString, type McodeRecord } from '../app-server/protocol'

function chunk(chunkRecord: McodeRecord): McodeRecord {
  return { type: 6, agent_message_chunk: chunkRecord }
}

function assistantMessage(record: McodeRecord): McodeRecord {
  return { type: 2, agent_message: { role: 'assistant', msg_type: 1, ...record } }
}

function status(type: string): McodeRecord {
  return { type: 'session_status', session_status: { type } }
}

describe('McodeTimelineTranslator', () => {
  it('projects streamed text, reasoning, tool lifecycle, usage and completion from app-server frames', () => {
    const translator = new McodeTimelineTranslator(() => 100)
    expect(translator.open('client-1', 50, 'turn-1')).toEqual([
      { type: 'turn.open', turn: 'turn-1', at: 50 },
      {
        type: 'input.accepted',
        clientMessageId: 'client-1',
        requestedAt: 50,
        join: { turn: 'turn-1' }
      }
    ])

    expect(
      translator.projectFrame({
        type: 2,
        agent_message: { role: 'user', msg_content: 'hello', msg_type: 1 }
      })
    ).toEqual([])

    const reasoning = translator.projectFrame(
      chunk({ msg_id: 'm1', role: 'assistant', thinking_content: 'thinking' })
    )
    expect(reasoning).toEqual([
      {
        type: 'text.delta',
        item: { stream: 'reasoning:m1' },
        channel: 'reasoning',
        text: 'thinking'
      }
    ])
    const text = translator.projectFrame(
      chunk({ msg_id: 'm1', role: 'assistant', msg_content: 'po' })
    )
    expect(text).toEqual([
      { type: 'text.delta', item: { stream: 'assistant:m1' }, channel: 'assistant', text: 'po' }
    ])

    expect(
      translator.projectFrame(
        chunk({
          msg_id: 'm1',
          role: 'assistant',
          tool_calls: [{ tool_name: 'bash', tool_call_id: 'call_1', tool_call_status: 4 }]
        })
      )
    ).toEqual([])
    const prepared = translator.projectFrame(
      chunk({
        msg_id: 'm1',
        role: 'assistant',
        tool_calls: [
          {
            tool_name: 'bash',
            tool_call_id: 'call_1',
            tool_call_status: 5,
            tool_call_args_delta: '{"command":"echo ok"}'
          }
        ]
      })
    )
    expect(prepared).toHaveLength(1)
    expect(prepared[0]).toMatchObject({
      type: 'item.open',
      item: 'tool:call_1',
      body: { kind: 'tool-call', state: 'running', input: { command: 'echo ok' } }
    })

    const closed = translator.projectFrame(
      chunk({
        msg_id: 'm1',
        role: 'assistant',
        tool_calls: [
          {
            tool_name: 'bash',
            tool_call_id: 'call_1',
            tool_call_status: 2,
            tool_call_args: '{"command":"echo ok"}',
            tool_call_result_data: JSON.stringify({
              content: [{ type: 'text', text: 'ok\n' }]
            })
          }
        ]
      })
    )
    expect(closed).toHaveLength(1)
    expect(closed[0]).toMatchObject({
      type: 'item.close',
      item: 'tool:call_1',
      body: { kind: 'tool-call', state: 'completed', output: { head: 'ok\n' } }
    })

    const full = translator.projectFrame(
      assistantMessage({
        msg_id: 'm1',
        msg_content: 'pong',
        usage: { total_tokens: 100, context_window: 512000, input_tokens: 90, output_tokens: 10 },
        context_usage: { contextWindowTokens: 512000, usedTokens: 100 }
      })
    )
    expect(full).toContainEqual({
      type: 'text.close',
      item: { stream: 'assistant:m1' },
      text: 'pong'
    })
    const usage = full.find((event) => event.type === 'context.usage')
    expect(usage).toBeDefined()
    if (usage?.type === 'context.usage') {
      expect(usage.usage.window?.tokens).toBe(512000)
      expect(usage.usage.used?.kind).toBe('estimate')
    }

    const ended = translator.projectFrame(status('finished'))
    expect(ended).toContainEqual({
      type: 'text.close',
      item: { stream: 'reasoning:m1' }
    })
    expect(ended.at(-1)).toEqual({
      type: 'turn.end',
      turn: 'turn-1',
      at: 100,
      state: 'completed',
      outcome: 'success'
    })
    expect(translator.isActive).toBe(false)
  })

  it('closes a tool mid-flight as interrupted when the process dies and maps aborted status', () => {
    const translator = new McodeTimelineTranslator(() => 200)
    translator.open('client-2', 10, 'turn-2')
    translator.projectFrame(
      chunk({
        msg_id: 'm2',
        role: 'assistant',
        tool_calls: [
          { tool_name: 'bash', tool_call_id: 'call_2', tool_call_status: 1, tool_call_args: '{}' }
        ]
      })
    )
    const aborted = translator.abort(250)
    const closedTool = aborted.find((event) => event.type === 'item.close')
    expect(closedTool).toMatchObject({
      item: 'tool:call_2',
      body: { state: 'failed', endedAs: 'interrupted' }
    })
    expect(aborted.at(-1)).toEqual({
      type: 'turn.end',
      turn: 'turn-2',
      at: 250,
      state: 'interrupted'
    })

    translator.open('client-3', 20, 'turn-3')
    const cancelled = translator.projectFrame(status('aborted'), 300)
    expect(cancelled.at(-1)).toEqual({
      type: 'turn.end',
      turn: 'turn-3',
      at: 300,
      state: 'interrupted',
      outcome: 'cancellation'
    })
    translator.open('client-4', 30, 'turn-4')
    const failed = translator.projectFrame(status('failed'), 400)
    expect(failed.at(-1)).toEqual({
      type: 'turn.end',
      turn: 'turn-4',
      at: 400,
      state: 'completed',
      outcome: 'failure'
    })
  })

  it('ignores malformed tool calls without dropping adjacent valid fields', () => {
    const translator = new McodeTimelineTranslator(() => 500)
    translator.open('client-5', 1, 'turn-5')
    const events = translator.projectFrame(
      chunk({
        msg_id: 'm5',
        role: 'assistant',
        msg_content: 'ok',
        tool_calls: [
          null,
          'bad',
          { tool_name: 'read', tool_call_id: 'call_5', tool_call_status: 1 }
        ]
      })
    )
    expect(events.some((event) => event.type === 'text.delta')).toBe(true)
    const tool = events.find((event) => event.type === 'item.open')
    expect(tool).toBeDefined()
    if (tool?.type === 'item.open') {
      expect(asString(asRecord(tool.body)?.name)).toBe('read')
    }
  })
})
