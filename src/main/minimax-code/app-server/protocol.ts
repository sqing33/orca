// MiniMax Code `mcode app-server --stdio` wire shapes and endpoint constants.

import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'

export const MCODE_PROTOCOL_VERSION = 1
export const MCODE_TRANSPORT_PROTOCOL_VERSION = 2
export const MCODE_TRANSPORT_METHOD = 'desktopService/transport'
export const MCODE_API_PREFIX = '/minimax-desktop/api/v1'

export const MCODE_MINIMUM_VERSIONS = ['0.7.4'] as const
export const MCODE_DEFAULT_AGENT = 'mavis'

export const McodeInitializeSchema = lazyZodSchema(() =>
  z.looseObject({
    protocolVersion: z.number(),
    serverInfo: z
      .looseObject({
        name: z.string().optional(),
        title: z.string().optional(),
        version: z.string().optional()
      })
      .optional(),
    workspaceDir: z.string().optional(),
    hostIdentity: z
      .looseObject({
        authMode: z.string().optional(),
        instanceId: z.string().optional(),
        protocolVersion: z.number().optional(),
        version: z.string().optional(),
        region: z.string().optional(),
        buildEnv: z.string().optional()
      })
      .optional(),
    capabilities: z
      .looseObject({
        desktopService: z
          .looseObject({
            contract: z.string().optional(),
            transportProtocolVersion: z.number().optional()
          })
          .optional(),
        auth: z
          .looseObject({
            mode: z.string().optional()
          })
          .optional()
      })
      .optional()
  })
)
export type McodeInitializeResult = z.infer<typeof McodeInitializeSchema>

export const McodeModelSchema = lazyZodSchema(() =>
  z.looseObject({
    provider_id: z.string().optional(),
    model_id: z.string(),
    display_name: z.string().optional(),
    variant: z.string().optional(),
    supported_variants: z.array(z.string()).optional(),
    context_limit: z.number().int().optional(),
    max_output_tokens: z.number().int().optional(),
    selected: z.boolean().optional(),
    provider_name: z.string().optional(),
    provider_source: z.string().optional(),
    provider_kind: z.string().optional(),
    model_config_id: z.string().optional(),
    enabled: z.boolean().optional(),
    effort_options: z.array(z.string()).optional(),
    default_effort: z.string().nullish(),
    context_window_options: z.array(z.number().int()).optional(),
    default_context_limit: z.number().int().nullish(),
    thinking_config: z
      .looseObject({
        mode: z.string().optional(),
        default_value: z.string().optional()
      })
      .optional(),
    thinking: z
      .looseObject({
        effort: z.string().optional()
      })
      .optional()
  })
)
export type McodeModel = z.infer<typeof McodeModelSchema>

export const McodeModelsSchema = lazyZodSchema(() =>
  z.looseObject({
    models: z.array(McodeModelSchema)
  })
)

export const McodeAgentSchema = lazyZodSchema(() =>
  z.looseObject({
    name: z.string(),
    display_name: z.string().optional(),
    agent_role: z.string().optional()
  })
)
export type McodeAgent = z.infer<typeof McodeAgentSchema>

export const McodeAgentsSchema = lazyZodSchema(() =>
  z.looseObject({
    agents: z.array(McodeAgentSchema)
  })
)

export const McodeSessionCreateSchema = lazyZodSchema(() =>
  z.looseObject({
    session_id: z.string(),
    agent_name: z.string().optional(),
    session: z
      .looseObject({
        session_id: z.string().optional(),
        agent_name: z.string().optional(),
        title: z.string().optional(),
        workspace_dir: z.string().optional()
      })
      .optional()
  })
)

export const McodeSessionSchema = lazyZodSchema(() =>
  z.looseObject({
    session: z.looseObject({
      session_id: z.string(),
      agent_name: z.string().optional(),
      title: z.string().optional(),
      workspace_dir: z.string().optional(),
      archived: z.boolean().optional()
    })
  })
)

export const McodePermissionRequestSchema = lazyZodSchema(() =>
  z.looseObject({
    request_id: z.string(),
    agent_name: z.string().optional(),
    session_id: z.string().optional(),
    tool_name: z.string().optional(),
    rule_contents: z.array(z.string()).optional(),
    tool_input: z.unknown().optional(),
    tool_description: z.string().optional(),
    reason: z.string().optional(),
    allow_always_supported: z.boolean().optional(),
    created_at: z.number().optional()
  })
)
export type McodePermissionRequest = z.infer<typeof McodePermissionRequestSchema>

export const McodePermissionRequestsSchema = lazyZodSchema(() =>
  z.looseObject({
    requests: z.array(McodePermissionRequestSchema)
  })
)

export const McodeMessageReplySchema = lazyZodSchema(() =>
  z.looseObject({
    success: z.boolean().optional()
  })
)

export const McodeUsageSchema = lazyZodSchema(() =>
  z.looseObject({
    summary: z
      .looseObject({
        input_tokens: z.number().optional(),
        output_tokens: z.number().optional(),
        reasoning_tokens: z.number().optional(),
        cache_read_tokens: z.number().optional(),
        cache_write_tokens: z.number().optional(),
        total_tokens: z.number().optional(),
        cost_usd: z.number().optional(),
        turns: z.number().optional()
      })
      .optional(),
    rows: z
      .array(
        z.looseObject({
          id: z.number().optional(),
          session_id: z.string().optional(),
          agent_name: z.string().optional(),
          turn_id: z.string().optional(),
          model: z.string().optional(),
          ts: z.number().optional(),
          input_tokens: z.number().optional(),
          output_tokens: z.number().optional(),
          reasoning_tokens: z.number().optional(),
          cache_read_tokens: z.number().optional(),
          cache_write_tokens: z.number().optional(),
          total_tokens: z.number().optional()
        })
      )
      .optional()
  })
)
export type McodeUsage = z.infer<typeof McodeUsageSchema>

export type McodeRecord = Record<string, unknown>

export function asRecord(value: unknown): McodeRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as McodeRecord)
    : undefined
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export function asInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function decodeJsonText(value: unknown): unknown {
  if (typeof value !== 'string') {
    return undefined
  }
  try {
    return JSON.parse(value) as unknown
  } catch {
    return undefined
  }
}

/** Text carried by an agent message, either a plain string or a block list. */
export function contentText(content: unknown): string | undefined {
  if (typeof content === 'string') {
    return content.length > 0 ? content : undefined
  }
  if (!Array.isArray(content)) {
    return undefined
  }
  const parts: string[] = []
  for (const entry of content) {
    const block = asRecord(entry)
    const text = asString(block?.text) ?? asString(block?.content)
    if (text !== undefined) {
      parts.push(text)
    }
  }
  return parts.length > 0 ? parts.join('') : undefined
}

/** The event stream's wire event, unwrapping the app-server's `data_json` envelope. */
export function unwrapRuntimeEvent(record: McodeRecord): McodeRecord | null {
  if (typeof record.data_json === 'string') {
    const parsed = decodeJsonText(record.data_json)
    if (parsed === '[DONE]' || parsed === undefined) {
      return null
    }
    return asRecord(parsed) ?? null
  }
  return record
}
