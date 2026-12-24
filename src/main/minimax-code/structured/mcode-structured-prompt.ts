// Prompt text/image-ref preparation for MiniMax Code turns.

import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import {
  agentSessionFailureFact,
  type SubmissionRejectionFact
} from '../../../shared/agent-session/failures/agent-session-failure'
import type { AgentSessionAttachmentProblem } from '../../../shared/agent-session/failures/agent-session-failure-details'
import {
  AGENT_SESSION_ATTACHMENT_MAX_BYTES,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES
} from '../../../shared/agent-session/agent-session-attachments'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentInlineImageMimeType } from '../../../shared/native-chat/input/composer/agent-inline-image-types'

export type McodeAttachment = {
  meta: {
    attachment_type: 'image'
    file_name: string
    mime_type: string
    size_bytes: number
  }
  local: { file_path: string }
}

export type PreparedMcodePrompt = {
  content: string
  attachments: McodeAttachment[]
}

export class McodePromptError extends Error {
  constructor(
    message: string,
    readonly failure: SubmissionRejectionFact
  ) {
    super(message)
    this.name = 'McodePromptError'
  }
}

function attachmentProblem(
  reason: AgentSessionAttachmentProblem['reason'],
  limit?: number
): SubmissionRejectionFact {
  return agentSessionFailureFact('attachmentInvalid', {
    attachment: limit === undefined ? { reason } : { reason, limit }
  })
}

export async function prepareMcodePrompt(
  body: AgentJournalMessageItem
): Promise<PreparedMcodePrompt> {
  if (body.role !== 'user') {
    throw new Error('MiniMax Code prompt must be a user message')
  }
  const texts: string[] = []
  const attachments: McodeAttachment[] = []
  let totalBytes = 0
  for (const block of body.blocks) {
    if (block.type === 'text' && block.text.length > 0) {
      texts.push(block.text)
      continue
    }
    if (block.type !== 'image-ref') {
      continue
    }
    if (block.url) {
      throw new McodePromptError(
        'MiniMax Code does not accept image URLs',
        attachmentProblem('unsupportedType')
      )
    }
    if (!block.path) {
      throw new McodePromptError(
        'MiniMax Code image needs a local path',
        attachmentProblem('noSource')
      )
    }
    if (attachments.length >= AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT) {
      throw new McodePromptError(
        'MiniMax Code prompt has too many images',
        attachmentProblem('tooMany', AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT)
      )
    }
    const mimeType = agentInlineImageMimeType(block.path)
    if (!mimeType) {
      throw new McodePromptError(
        'MiniMax Code image file type is unsupported',
        attachmentProblem('unsupportedType')
      )
    }
    let info: Awaited<ReturnType<typeof stat>>
    try {
      info = await stat(block.path)
    } catch {
      throw new McodePromptError(
        'MiniMax Code image could not be read',
        agentSessionFailureFact('attachmentUnreadable')
      )
    }
    if (!info.isFile()) {
      throw new McodePromptError('MiniMax Code image is not a file', attachmentProblem('notAFile'))
    }
    if (info.size === 0) {
      throw new McodePromptError('MiniMax Code image is empty', attachmentProblem('empty'))
    }
    if (info.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
      throw new McodePromptError(
        'MiniMax Code image is too large',
        attachmentProblem('tooLarge', AGENT_SESSION_ATTACHMENT_MAX_BYTES)
      )
    }
    totalBytes += info.size
    if (totalBytes > AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES) {
      throw new McodePromptError(
        'MiniMax Code images exceed the total size limit',
        attachmentProblem('totalTooLarge', AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES)
      )
    }
    attachments.push({
      meta: {
        attachment_type: 'image',
        file_name: basename(block.path),
        mime_type: mimeType,
        size_bytes: info.size
      },
      local: { file_path: block.path }
    })
  }
  if (texts.length === 0 && attachments.length === 0) {
    throw new McodePromptError(
      'MiniMax Code prompt is empty',
      agentSessionFailureFact('emptyMessage')
    )
  }
  return { content: texts.join('\n'), attachments }
}
