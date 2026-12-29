import { z } from 'zod'
import {
  mcodeChannelShortName,
  mcodeModelDisplayName
} from '../../shared/agent-session/options/model-catalog/mcode-model-display'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { sliceAtCodeUnitLimit } from '#shared/text/surrogate-safe-text-slice'
import { isPlainRecord } from '#shared/validation/plain-record'
import type {
  AcpDialect,
  AcpListedModelChoice,
  AcpRequestPresentation
} from '../acp/acp-dialects/acp-dialect'
import type { ToolCallUpdate } from '../acp/generated/acp-protocol.generated'
import { readAcpPermissionRequest } from '../acp/protocol/acp-permission-requests'
import {
  afterMinimaxCodeDelegationNotification,
  minimaxCodeDelegationNotification
} from './minimax-code-delegation'
import { acpPermissionPresentation } from '../acp/requests/acp-timeline-requests'
import { AcpAgentError } from '../acp/transport/acp-errors'

const steerMethod = 'mcode/session/steer'
// mcode lists its skills among the available commands, tagging each description with this prefix.
const SKILL_DESCRIPTION_TAG = /^\[Skill\](?: |$)/
const extensions = lazyZodSchema(() => z.object({ methods: z.array(z.string()) }))
const steered = lazyZodSchema(() => z.object({ mode: z.literal('steered') }))
const modelInfo = lazyZodSchema(() =>
  z.object({
    thinking: z.object({
      effortOptions: z.array(z.string().min(1)).optional(),
      defaultEffort: z.string().optional()
    })
  })
)

const patchDetails = lazyZodSchema(() => z.object({ details: z.object({ patch: z.string() }) }))

// Named as the edit tools whose input Orca reads, so new files join the chat's changed files too.
function toolName({ name }: ToolCallUpdate): string | undefined {
  return name === 'edit' ? 'Edit' : name === 'write' ? 'Write' : undefined
}

// An edit's input shows only one match, and a write's input omits the lines it replaced.
// Use mcode's unified patch as Orca's Diff result instead of its numbered preview.
function normalizeToolUpdate(update: ToolCallUpdate): ToolCallUpdate {
  const input = update.rawInput
  if (update.status !== 'completed' || !isPlainRecord(input)) {
    return update
  }
  const edit = typeof input.file_path === 'string' && typeof input.old_string === 'string'
  const write = typeof input.path === 'string' && typeof input.content === 'string'
  if (!edit && !write) {
    return update
  }
  const patch = patchDetails.safeParse(update.rawOutput).data?.details.patch
  if (!patch || !/^@@ -\d+/m.test(patch)) {
    return update
  }
  return {
    ...update,
    name: 'Diff',
    content: [{ type: 'content', content: { type: 'text', text: patch } }]
  }
}

const APPROVAL_WORDS_MAX_CHARS = 200

// Inside run_code the title is only the model's own words; the input is the real call.
function approvalRequest(method: string, params: unknown): AcpRequestPresentation | undefined {
  const request =
    method === 'session/request_permission' ? readAcpPermissionRequest(params, () => {}) : null
  if (!request) {
    return undefined
  }
  const { toolCall } = request
  const { name = toolCall.kind ?? 'tool', rawInput: input } = toolCall
  const words = toolCall.title?.replace(/^PTC: /, '')
  if (!isPlainRecord(input)) {
    // Without a title the shared card shows the tracked call.
    return words
      ? acpPermissionPresentation(
          { ...request, toolCall: { ...toolCall, title: words } },
          undefined,
          undefined,
          MINIMAX_CODE_ACP_DIALECT
        )
      : undefined
  }
  // The model writes the words and the description, so neither may push what runs out of view.
  const { command, url } = input
  const about = [
    input.file_path ?? input.path,
    words && words !== name
      ? sliceAtCodeUnitLimit(words.replace(/\s+/g, ' '), APPROVAL_WORDS_MAX_CHARS)
      : ''
  ]
  return acpPermissionPresentation(
    {
      ...request,
      toolCall: { ...toolCall, name, title: '', rawInput: { command, url, ...input } }
    },
    about.filter((line) => typeof line === 'string' && line !== '').join('\n'),
    undefined,
    MINIMAX_CODE_ACP_DIALECT
  )
}

function presentMiniMaxCodeListedModel(
  model: AcpListedModelChoice
): AcpListedModelChoice & { channelId?: string; channelLabel?: string } {
  const channelLabel = mcodeChannelShortName(model.id)
  const providerId = model.id.includes('/') ? model.id.slice(0, model.id.indexOf('/')) : undefined
  return {
    id: model.id,
    label: mcodeModelDisplayName(model.label),
    ...(model.levelVariants ? { levelVariants: true as const } : {}),
    ...(providerId ? { channelId: providerId } : {}),
    ...(channelLabel ? { channelLabel } : {})
  }
}

export const MINIMAX_CODE_ACP_DIALECT: AcpDialect = {
  permissionConfig: { category: '_permission', defaultId: 'permissionMode' },
  interactionModes: { default: 'default', plan: 'plan', useSetMode: true },
  skillDescription: ({ description }) =>
    SKILL_DESCRIPTION_TAG.test(description)
      ? description.replace(SKILL_DESCRIPTION_TAG, '').trim()
      : null,
  mapListedModel: presentMiniMaxCodeListedModel,
  modelEfforts: (model) => {
    const thinking = modelInfo.safeParse(model._meta?.['minimax-code/model']).data?.thinking
    if (!thinking) {
      return undefined
    }
    const levels = thinking.effortOptions ?? []
    const fallback = thinking.defaultEffort
    return {
      efforts: levels.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) })),
      ...(fallback && levels.includes(fallback)
        ? { defaultEffort: fallback, declaredDefaultEffort: fallback }
        : {})
    }
  },
  toolName,
  normalizeToolUpdate,
  request: approvalRequest,
  notification: minimaxCodeDelegationNotification,
  afterNotification: afterMinimaxCodeDelegationNotification,
  // mcode saves every answer as a rule: this chat's for "Allow once" and "Deny", every chat's for
  // "Always allow". The rule can cover a whole folder or more than the exact command.
  permissionOptionLabel: ({ optionId }, { kind }) => {
    const scope = kind === 'edit' ? 'edits in this folder' : 'similar in this chat'
    return optionId === 'allow-once'
      ? `Allow ${scope}`
      : optionId === 'deny'
        ? `Deny ${scope}`
        : optionId === 'allow-always'
          ? 'Always allow similar'
          : undefined
  },
  // mcode sends its extension notifications (the delegation roster among them) only to clients that opt in.
  clientCapabilities: {
    elicitation: { form: {} },
    plan: {},
    _meta: { 'minimax-code/extensions': { version: 1, notifications: true } }
  },
  structuredPlanTasks: true,
  steerMethod,
  sessionSteering: {
    live: true,
    injectsCommandsAsText: true,
    supported: ({ _meta }) =>
      extensions
        .safeParse(_meta?.['minimax-code/extensions'])
        .data?.methods.includes(steerMethod) === true,
    steer: async (connection, sessionId, { prompt, clientMessageId }) => {
      // The extension takes one text block. Keep attachments for a normal prompt.
      const [block] = prompt
      if (prompt.length !== 1 || block.type !== 'text') {
        return 'turnEndRequired'
      }
      try {
        const reply = await connection.requestExtension(steerMethod, {
          sessionId,
          text: block.text,
          clientRequestId: clientMessageId
        })
        // An invalid success reply must stay indeterminate, including for mail.
        steered.parse(reply)
        return 'injected'
      } catch (error) {
        if (error instanceof AcpAgentError) {
          return 'turnEndRequired'
        }
        throw error
      }
    }
  }
}
