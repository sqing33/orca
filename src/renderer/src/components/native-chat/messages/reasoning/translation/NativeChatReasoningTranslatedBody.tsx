import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { ReasoningTranslationDisplay } from '../../../../../../../shared/reasoning-translation/types'
import { NativeChatReasoningBody } from '../NativeChatReasoningDisclosure'
import { useNativeChatReasoningTranslationHost } from './native-chat-reasoning-translation-context'
import {
  useNativeChatReasoningTranslation,
  type NativeChatReasoningTranslationStatus
} from './use-native-chat-reasoning-translation'

type TranslatedBodyProps = {
  messageId: string
  markdown: string
  streaming: boolean
  open: boolean
  growing?: boolean
  rowKey?: string
  savedRevision?: number
}

function TranslationNotice({
  status,
  onRetry,
  t
}: {
  status: NativeChatReasoningTranslationStatus
  onRetry: () => void
  t: Translate
}): React.JSX.Element | null {
  if (status === 'failed') {
    return (
      <div className="mt-1 flex items-center gap-2 text-xs text-secondary-label">
        <span>
          {t(
            'components.native-chat.reasoningTranslation.failed',
            'Translation failed. Showing the original.'
          )}
        </span>
        <Button type="button" variant="ghost" size="xs" onClick={onRetry}>
          {t('components.native-chat.reasoningTranslation.retry', 'Retry')}
        </Button>
      </div>
    )
  }
  if (status === 'translating') {
    return (
      <div className="mt-1 text-xs text-secondary-label">
        {t('components.native-chat.reasoningTranslation.translating', 'Translating…')}
      </div>
    )
  }
  return null
}

export function NativeChatReasoningTranslatedBody({
  messageId,
  markdown,
  streaming,
  open,
  growing,
  rowKey,
  savedRevision
}: TranslatedBodyProps): React.JSX.Element {
  const t = useTranslate()
  const host = useNativeChatReasoningTranslationHost()
  const translation = useNativeChatReasoningTranslation({
    messageId,
    text: markdown,
    streaming,
    open
  })
  const [showOriginal, setShowOriginal] = useState(false)
  const display: ReasoningTranslationDisplay = host?.config?.reasoningTranslationDisplay ?? 'toggle'
  const hasTranslation = translation.translated.trim().length > 0
  const translatedMarkdown =
    translation.translated + markdown.slice(Math.min(translation.translatedUntil, markdown.length))

  const original = (
    <NativeChatReasoningBody
      growing={growing}
      rowKey={rowKey}
      markdown={markdown}
      streaming={streaming}
      savedRevision={savedRevision}
    />
  )
  const translated = (
    <NativeChatReasoningBody
      growing={growing}
      rowKey={rowKey === undefined ? undefined : `${rowKey}:translated`}
      markdown={translatedMarkdown}
      streaming={translation.status === 'translating'}
    />
  )

  if (!hasTranslation) {
    return (
      <div>
        {original}
        <TranslationNotice status={translation.status} onRetry={translation.retry} t={t} />
      </div>
    )
  }

  if (display === 'replace') {
    return (
      <div>
        {translated}
        <TranslationNotice status={translation.status} onRetry={translation.retry} t={t} />
      </div>
    )
  }
  if (display === 'below') {
    return (
      <div className="flex flex-col gap-2">
        {translated}
        <div className="opacity-70">{original}</div>
        <TranslationNotice status={translation.status} onRetry={translation.retry} t={t} />
      </div>
    )
  }
  if (display === 'sideBySide') {
    return (
      <div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="min-w-0">{translated}</div>
          <div className="min-w-0 opacity-70">{original}</div>
        </div>
        <TranslationNotice status={translation.status} onRetry={translation.retry} t={t} />
      </div>
    )
  }
  return (
    <div>
      {showOriginal ? original : translated}
      <div className="mt-1 flex items-center gap-2 text-xs">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label={
            showOriginal
              ? t('components.native-chat.reasoningTranslation.showTranslation', 'Show translation')
              : t('components.native-chat.reasoningTranslation.showOriginal', 'Show original')
          }
          onClick={() => setShowOriginal((value) => !value)}
        >
          {showOriginal
            ? t('components.native-chat.reasoningTranslation.showTranslation', 'Show translation')
            : t('components.native-chat.reasoningTranslation.showOriginal', 'Show original')}
        </Button>
      </div>
      <TranslationNotice status={translation.status} onRetry={translation.retry} t={t} />
    </div>
  )
}
