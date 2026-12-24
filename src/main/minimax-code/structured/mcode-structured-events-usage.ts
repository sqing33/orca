// Usage/context extraction from MiniMax Code prompt-stream frames.

import type { AgentSessionContextUsage } from '../../../shared/agent-session/conversation-context/agent-session-context-usage'
import { asRecord, type McodeRecord } from '../app-server/protocol'

export type McodeUsageState = {
  usedTokens?: number
  inputTokens?: number
  cacheReadTokens?: number
  outputTokens?: number
  windowTokens?: number
}

function finiteNonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : undefined
}

export function readMcodeUsage(frame: McodeRecord): McodeUsageState | undefined {
  const message = asRecord(frame.agent_message)
  const usage = asRecord(frame.usage) ?? asRecord(message?.usage)
  const contextUsage = asRecord(frame.context_usage) ?? asRecord(message?.context_usage)
  if (!usage && !contextUsage) {
    return undefined
  }
  const inputTokens = finiteNonNegative(usage?.input_tokens)
  const outputTokens = finiteNonNegative(usage?.output_tokens)
  const cacheReadTokens = finiteNonNegative(usage?.cache_read)
  const totalTokens = finiteNonNegative(usage?.total_tokens)
  const anchoredUsed = finiteNonNegative(contextUsage?.usedTokens)
  const contextWindow = finiteNonNegative(usage?.context_window)
  const anchoredWindow = finiteNonNegative(contextUsage?.contextWindowTokens)
  return {
    ...((anchoredUsed ?? totalTokens !== undefined)
      ? { usedTokens: anchoredUsed ?? totalTokens }
      : {}),
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...((anchoredWindow ?? contextWindow !== undefined)
      ? { windowTokens: anchoredWindow ?? contextWindow }
      : {})
  }
}

export function mcodeUsageEvent(
  state: McodeUsageState,
  at: number
): AgentSessionContextUsage | undefined {
  const usedTokens = state.usedTokens
  const windowTokens = state.windowTokens
  if (usedTokens === undefined && windowTokens === undefined) {
    return undefined
  }
  const cacheRead = state.cacheReadTokens ?? 0
  const output = state.outputTokens ?? 0
  const total = usedTokens ?? (state.inputTokens ?? 0) + cacheRead + output
  const contextInput = Math.max(0, total - cacheRead - output)
  return {
    ...(windowTokens !== undefined && windowTokens > 0
      ? { window: { tokens: windowTokens, capturedAt: at } }
      : {}),
    ...(usedTokens !== undefined || state.inputTokens !== undefined
      ? {
          used: {
            kind: 'estimate',
            usage: {
              inputTokens: contextInput,
              cacheCreationInputTokens: 0,
              cacheReadInputTokens: cacheRead,
              outputTokens: output
            },
            capturedAt: at
          }
        }
      : {})
  }
}
