import type { NativeChatBlock, NativeChatMessage } from '../../shared/native-chat/native-chat-types'
import { extractString } from '../../shared/text/trimmed-string'
import { asRecord } from '../ai-vault/parsing/session-record-fields'
import { parseJsonObject } from '../ai-vault/parsing/session-json-object'
import { timestampMs } from '../ai-vault/parsing/session-record-time'
import {
  blockText,
  toolResultOutput
} from '../native-chat/transcript-decoding/transcript-record-blocks'

function minimaxCodeBlocks(content: unknown): NativeChatBlock[] {
  if (typeof content === 'string') {
    const text = blockText(content)
    return text ? [{ type: 'text', text }] : []
  }
  if (!Array.isArray(content)) {
    return []
  }
  const blocks: NativeChatBlock[] = []
  for (const item of content) {
    const block = asRecord(item)
    if (!block) {
      continue
    }
    const type = extractString(block.type)
    if (type === 'text') {
      const text = blockText(block.text)
      if (text) {
        blocks.push({ type: 'text', text })
      }
    } else if (type === 'toolCall') {
      const callId = extractString(block.id)
      blocks.push({
        type: 'tool-call',
        name: extractString(block.name) ?? 'tool',
        input: block.arguments,
        ...(callId ? { callId } : {})
      })
    }
  }
  return blocks
}

/** MiniMax Code v2 `messages.jsonl` line -> one imported chat row (never its thinking block). */
export function decodeMinimaxCodeTranscriptLine(
  line: string,
  fallbackId = 'minimax-code-line'
): { recordId: string; message: NativeChatMessage } | null {
  const record = parseJsonObject(line)
  const message = asRecord(record?.message)
  if (!record || !message) {
    return null
  }
  const role = extractString(message.role)
  const recordId = extractString(record.message_id) ?? fallbackId
  const parsedTimestamp = timestampMs(message.timestamp)
  const timestamp = Number.isFinite(parsedTimestamp) ? parsedTimestamp : null

  if (role === 'user') {
    const blocks = minimaxCodeBlocks(message.content)
    return blocks.length > 0
      ? {
          recordId,
          message: { id: recordId, role: 'user', blocks, timestamp, source: 'transcript' }
        }
      : null
  }
  if (role === 'assistant') {
    const blocks = minimaxCodeBlocks(message.content)
    if (blocks.length === 0) {
      return null
    }
    const model = extractString(message.model)
    return {
      recordId,
      message: {
        id: recordId,
        role: 'assistant',
        blocks,
        timestamp,
        source: 'transcript',
        ...(model ? { model } : {})
      }
    }
  }
  if (role === 'toolResult') {
    const callId = extractString(message.toolCallId)
    const isError = message.isError === true
    return {
      recordId,
      message: {
        id: recordId,
        role: 'tool',
        blocks: [
          {
            type: 'tool-result',
            output: toolResultOutput(message.content),
            ...(callId ? { callId } : {}),
            ...(isError ? { isError: true } : {})
          }
        ],
        timestamp,
        source: 'transcript'
      }
    }
  }
  return null
}
