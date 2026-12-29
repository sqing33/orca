import { NativeChatCodeBlock } from '../../markdown/code/NativeChatCodeBlock'
import { NativeChatMarkdown } from '../../markdown/NativeChatMarkdown'
import { NativeChatPacedMarkdown } from '../../markdown/NativeChatPacedMarkdown'

/** Show the expanded reasoning in full instead of clipping it behind an invisible scrollbar. */
export function NativeChatReasoningBody({
  markdown,
  rowKey,
  streaming = false,
  savedRevision
}: {
  markdown: string
  /** The reasoning block's disclosure key, shared by its live line and finished row. */
  rowKey?: string
  /** The block is still arriving under the live activity line. */
  streaming?: boolean
  /** The block is known to be arriving, so its box follows the end; an unknown state is not enough. */
  growing?: boolean
  /** The reasoning row's saved journal revision, while it streams. */
  savedRevision?: number
}): React.JSX.Element {
  const markdownProps = {
    variant: 'document' as const,
    className: 'text-sm',
    renderCodeBlock: NativeChatCodeBlock,
    linkifyFilePaths: true
  }
  return (
    <div data-native-chat-message-tone="faint" className="mt-1 pl-5.5 text-chat-foreground-faint">
      {/* Reasoning steps on the reveal clock, so a slow-to-draw block backs off as replies do; it
          stays mounted as it ends, keeping a reader's selection. */}
      {rowKey !== undefined ? (
        <NativeChatPacedMarkdown
          {...markdownProps}
          rowKey={rowKey}
          content={markdown}
          streaming={streaming}
          savedRevision={savedRevision}
        />
      ) : (
        <NativeChatMarkdown {...markdownProps} content={markdown} streaming={streaming} />
      )}
    </div>
  )
}
