// Orca's host-wide standing instructions, appended to every structured agent's instructions.

export const AGENT_GLOBAL_INSTRUCTIONS_MAX_LENGTH = 32_768

export const AGENT_GLOBAL_INSTRUCTIONS_HEADING = '## Global instructions (Orca)'

/** Normalizes a renderer or file value for saving; undefined keeps the stored value. */
export function normalizeAgentGlobalInstructions(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  return value.length > AGENT_GLOBAL_INSTRUCTIONS_MAX_LENGTH
    ? value.slice(0, AGENT_GLOBAL_INSTRUCTIONS_MAX_LENGTH)
    : value
}

/** The appended section for `text`; null when blank so callers keep their existing instructions as-is. */
export function agentGlobalInstructionsSection(text: string | null | undefined): string | null {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  return trimmed ? `${AGENT_GLOBAL_INSTRUCTIONS_HEADING}\n\n${trimmed}` : null
}

/** Joins non-empty instructions parts, keeping their order; null when none has text. */
export function joinAgentInstructions(
  ...parts: readonly (string | null | undefined)[]
): string | null {
  const kept = parts.filter(
    (part): part is string => typeof part === 'string' && part.trim().length > 0
  )
  return kept.length > 0 ? kept.join('\n\n') : null
}
