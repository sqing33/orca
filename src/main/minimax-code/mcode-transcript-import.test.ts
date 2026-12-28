import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  LEGACY_IMPORT_BLOCK_LIMITS,
  MAX_LEGACY_IMPORT_RETAINED_BYTES
} from '../native-chat/agent-session-journal/history-import/journal-transcript-import-limits'
import { prepareMinimaxCodeImport } from '../native-chat/agent-session-journal/history-import/journal-minimax-code-import'
import { decodeMinimaxCodeTranscriptLine } from './mcode-session-transcript'
import { MCODE_TRANSCRIPT_IMPORT } from './mcode-transcript-import'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-minimax-code-transcript-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function record(message: Record<string, unknown>, id: string): Record<string, unknown> {
  return { message_id: id, turn_id: 'turn-1', message }
}

function messages(): Record<string, unknown>[] {
  return [
    record(
      {
        role: 'user',
        content: [{ type: 'text', text: '修复小地图' }],
        timestamp: 1798006917640
      },
      'msg-1'
    ),
    record(
      {
        role: 'assistant',
        model: 'MiniMax-M4',
        content: [
          { type: 'thinking', thinking: 'plan' },
          { type: 'text', text: '开始修。' },
          { type: 'toolCall', id: 'call-1', name: 'run_code', arguments: { code: 'x' } }
        ],
        timestamp: 1798006918000
      },
      'msg-2'
    ),
    record(
      {
        role: 'toolResult',
        toolCallId: 'call-1',
        toolName: 'run_code',
        content: [{ type: 'text', text: 'ok' }],
        isError: false,
        timestamp: 1798006919000
      },
      'msg-3'
    )
  ]
}

describe('MiniMax Code transcript import', () => {
  it('decodes its v2 messages.jsonl into chat rows', () => {
    const [, assistant, toolResult] = messages().map((line) => JSON.stringify(line))
    const decodedAssistant = decodeMinimaxCodeTranscriptLine(assistant)
    expect(decodedAssistant?.recordId).toBe('msg-2')
    expect(decodedAssistant?.message.role).toBe('assistant')
    expect(decodedAssistant?.message.model).toBe('MiniMax-M4')
    expect(decodedAssistant?.message.blocks.map((block) => block.type)).toEqual([
      'text',
      'tool-call'
    ])
    expect(decodedAssistant?.message.blocks[1]).toMatchObject({
      type: 'tool-call',
      name: 'run_code',
      callId: 'call-1'
    })
    expect(decodeMinimaxCodeTranscriptLine(toolResult)?.message).toMatchObject({
      role: 'tool',
      blocks: [{ type: 'tool-result', callId: 'call-1', output: 'ok' }]
    })
  })

  it('finds the session file by its directory-encoded id and imports its conversation', async () => {
    const root = await makeTempDir()
    const sessionId = 'mvs_test_session'
    const dir = join(
      root,
      'v2',
      'sessions',
      '2026',
      '12',
      '23',
      `03-47-34-690-session_${Buffer.from(sessionId).toString('base64url')}`
    )
    const file = join(dir, 'messages.jsonl')
    await mkdir(dir, { recursive: true })
    await writeFile(
      file,
      `${messages()
        .map((line) => JSON.stringify(line))
        .join('\n')}\n`
    )
    const store = join(root, 'v2', 'sessions')

    await expect(
      MCODE_TRANSCRIPT_IMPORT.findTranscript({
        providerSessionId: sessionId,
        store,
        launchEnv: {},
        workspaceCwd: root
      })
    ).resolves.toBe(file)

    const imported = await prepareMinimaxCodeImport(
      sessionId,
      { filePath: file },
      LEGACY_IMPORT_BLOCK_LIMITS,
      MAX_LEGACY_IMPORT_RETAINED_BYTES
    )
    expect(imported.ok).toBe(true)
    if (imported.ok) {
      expect(imported.items).toHaveLength(3)
    }
    const wrong = await prepareMinimaxCodeImport(
      'mvs_other',
      { filePath: file },
      LEGACY_IMPORT_BLOCK_LIMITS,
      MAX_LEGACY_IMPORT_RETAINED_BYTES
    )
    expect(wrong.ok).toBe(false)
  })
})
