// Permission card formatting and reply codes for MiniMax Code.

import type { AgentJournalApprovalItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  formatToolInput,
  truncateToolDetail
} from '../../../shared/native-chat/tools/native-chat-tool-summary'
import type { McodePermissionRequest } from '../app-server/protocol'

export const PENDING_RESOLUTION = {
  state: 'pending',
  selectedOptionId: null,
  resolvedBy: null,
  resolvedAt: null
} as const

export type OpenPermission = {
  key: string
  request: McodePermissionRequest
  agentName: string
  allowAlwaysSupported: boolean
  options: AgentJournalApprovalItem['options']
  claimed: boolean
}

export function permissionToolDetail(input: unknown): string | null {
  const detail = truncateToolDetail(formatToolInput(input))
  return detail === '' || detail === '{}' || detail === '[]' ? null : detail
}

export function permissionOptions(
  allowAlwaysSupported: boolean
): AgentJournalApprovalItem['options'] {
  return [
    { id: 'allow_once', label: 'Allow once', intent: 'allow_once' },
    ...(allowAlwaysSupported
      ? [{ id: 'allow_always', label: 'Always allow', intent: 'allow_always' as const }]
      : []),
    { id: 'reject_once', label: 'Deny', intent: 'reject_once' }
  ]
}

export function permissionDescription(request: McodePermissionRequest): string | undefined {
  const details = [
    request.tool_description,
    request.reason,
    ...(request.rule_contents ?? [])
  ].filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
  return details.length > 0 ? details.join('\n') : undefined
}

export const MCODE_PERMISSION_REPLY_ALLOW_ONCE = 0
export const MCODE_PERMISSION_REPLY_ALLOW_ALWAYS = 1
export const MCODE_PERMISSION_REPLY_DENY = 2
