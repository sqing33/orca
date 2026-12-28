// MiniMax Code `/runtime/skills` wire shape and slash-skill rows for Orca's reported commands.

import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { AgentSessionSlashCommand } from '../../../shared/agent-session/agent-session-wire'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { asString } from './protocol'

const McodeRuntimeSkillRowSchema = z.looseObject({
  name: z.string(),
  description: z.string().optional(),
  display_description: z.string().optional(),
  enabled: z.boolean().optional(),
  location_uri: z.string().optional()
})

const McodeRuntimeSkillsSchema = lazyZodSchema(() =>
  z.looseObject({ skills: z.array(McodeRuntimeSkillRowSchema) })
)

/** Matches the name group mcode's runtime slash-skill detector expands (`Irr`). */
const MCODE_SKILL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?$/u

/** Orca host/menu commands a reported skill must not shadow in the slash picker. */
export const MCODE_RESERVED_SLASH_NAMES: ReadonlySet<string> = new Set([
  'model',
  'effort',
  'compact',
  'clear',
  'mcp',
  'new',
  'resume',
  'btw',
  'plan',
  'default'
])

export function parseMcodeRuntimeSkills(
  raw: unknown,
  reservedNames: ReadonlySet<string> = MCODE_RESERVED_SLASH_NAMES
): AgentSessionSlashCommand[] | undefined {
  const parsed = McodeRuntimeSkillsSchema.safeParse(raw)
  if (!parsed.success) {
    return undefined
  }
  const seen = new Set<string>()
  const commands: AgentSessionSlashCommand[] = []
  for (const row of parsed.data.skills) {
    if (row.enabled === false) {
      continue
    }
    const name = row.name.trim()
    if (
      !name ||
      name.length > 128 ||
      !MCODE_SKILL_NAME_PATTERN.test(name) ||
      reservedNames.has(name.toLowerCase())
    ) {
      continue
    }
    const path = mcodeSkillLocationPath(row.location_uri)
    const key = path ?? name.toLowerCase()
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    const description = row.description ?? row.display_description
    commands.push({
      name,
      kind: 'skill',
      ...(description ? { description } : {}),
      ...(path ? { path } : {})
    })
  }
  return commands
}

export function mcodeSkillLocationPath(locationUri: string | undefined): string | undefined {
  if (!locationUri) {
    return undefined
  }
  if (locationUri.startsWith('files://')) {
    const rawPath = locationUri.slice('files://'.length)
    try {
      return decodeURIComponent(rawPath)
    } catch {
      return rawPath
    }
  }
  if (locationUri.startsWith('file://')) {
    try {
      return fileURLToPath(locationUri)
    } catch {
      return undefined
    }
  }
  return locationUri.startsWith('/') ? asString(locationUri) : undefined
}
