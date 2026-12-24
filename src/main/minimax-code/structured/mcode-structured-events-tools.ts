// Tool-call payload normalization for MiniMax Code stream frames.

import { asRecord, asString, contentText, decodeJsonText } from '../app-server/protocol'

export function mcodeToolStatus(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value)
  }
  return undefined
}

/** Text the row shows for a tool result: its content blocks, else its error or message. */
export function mcodeToolOutput(resultText: string): string | undefined {
  const parsed = decodeJsonText(resultText)
  const record = asRecord(parsed)
  if (!record) {
    return resultText
  }
  const content = contentText(record.content)
  return content ?? asString(record.error) ?? asString(record.message) ?? resultText
}

export function mcodeToolInput(argsText: string | undefined): unknown {
  if (argsText === undefined || argsText.length === 0) {
    return {}
  }
  const parsed = decodeJsonText(argsText)
  return parsed === undefined ? argsText : parsed
}
