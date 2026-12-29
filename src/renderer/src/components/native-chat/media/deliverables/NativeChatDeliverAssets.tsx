import { useContext, useState, type MouseEvent } from 'react'
import { Ellipsis } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatDeliverAssetItem } from '../../../../../../shared/native-chat/deliverables/native-chat-deliver-assets'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import {
  NativeChatMarkdownImageOwnerContext,
  nativeChatImageFileLinkContext
} from '../images/native-chat-markdown-image-owner'
import { nativeChatLinkActions } from '../../links/actions/native-chat-link-target-actions'
import { useNativeChatFileOpen } from '../../links/actions/native-chat-link-click-context'
import { nativeChatFileType } from '#shared/native-chat/attachments/native-chat-text-attachment-references'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

function deliverItemHref(item: NativeChatDeliverAssetItem): string {
  return /^https?:\/\//i.test(item.path)
    ? item.path
    : createNativeChatFileHref(item.path, 'literal')
}

function deliverItemLabels(item: NativeChatDeliverAssetItem): { title: string; meta: string } {
  const isWeb = /^https?:\/\//i.test(item.path)
  if (isWeb) {
    return { title: item.name || item.path, meta: item.path }
  }
  const fileName = item.path.split(/[\\/]/).at(-1) || item.path
  const typeLabel = nativeChatFileType(item.path)
  return {
    title: item.name || fileName,
    meta: item.name && item.name !== fileName ? `${fileName} · ${typeLabel}` : item.path
  }
}

function DeliverAssetRow({ item }: { item: NativeChatDeliverAssetItem }) {
  const t = useTranslate()
  const imageOwner = useContext(NativeChatMarkdownImageOwnerContext)
  const fileLinkContext = nativeChatImageFileLinkContext(imageOwner)
  const fileOpen = useNativeChatFileOpen()
  const [menuOpen, setMenuOpen] = useState(false)
  const href = deliverItemHref(item)
  const { title, meta } = deliverItemLabels(item)
  const actions = menuOpen ? nativeChatLinkActions(href, fileLinkContext, t) : null

  const openPrimary = () => {
    const linkActions = nativeChatLinkActions(href, fileLinkContext, t)
    if (linkActions) {
      void linkActions.primary.run()
      return
    }
    if (fileOpen && !/^https?:\/\//i.test(item.path)) {
      fileOpen.open(href, { destination: fileOpen.destinationFor(href) })
      return
    }
    if (/^https?:\/\//i.test(item.path)) {
      openAppHttpLink(item.path)
    }
  }
  const onRowClick = (_event: MouseEvent<HTMLButtonElement>) => openPrimary()

  return (
    <div className="flex items-center border-b border-border pr-1.5 last:border-b-0">
      {item.deleted ? (
        <div className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-chat-code-surface">
            <FileTypeIcon filePath={item.path} className="size-4" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col text-left">
            <span className="truncate text-sm text-foreground">{title}</span>
            <span className="truncate text-xs text-muted-foreground">{meta}</span>
          </span>
          <span className="shrink-0 text-xs text-chat-warning">
            {t('components.native-chat.deliverAssetsDeleted', 'Deleted')}
          </span>
        </div>
      ) : (
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          title={item.path}
          onClick={onRowClick}
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-chat-code-surface">
            <FileTypeIcon filePath={item.path} className="size-4" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm text-foreground">{title}</span>
            <span className="truncate text-xs text-muted-foreground">{meta}</span>
          </span>
        </button>
      )}
      {!item.deleted ? (
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t('components.native-chat.deliverAssetsActions', 'File actions')}
              title={t('components.native-chat.deliverAssetsActions', 'File actions')}
              className="ml-1 shrink-0"
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {actions
              ? [actions.primary, actions.alternate, ...(actions.secondaryActions ?? [])].map(
                  (action) =>
                    action ? (
                      <DropdownMenuItem key={action.label} onSelect={() => void action.run()}>
                        {action.label}
                      </DropdownMenuItem>
                    ) : null
                )
              : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}

export function NativeChatDeliverAssets({
  groups
}: {
  groups: readonly (readonly NativeChatDeliverAssetItem[])[]
}): React.JSX.Element | null {
  const nonEmpty = groups.filter((group) => group.length > 0)
  if (nonEmpty.length === 0) {
    return null
  }
  return (
    <div className="mt-2 flex max-w-lg flex-col gap-2 select-none" data-deliver-assets-cards="">
      {nonEmpty.map((items) => (
        <div
          key={items.map((item) => item.path).join('\u0000')}
          className="overflow-hidden rounded-lg border border-border bg-card"
        >
          {items.map((item) => (
            <DeliverAssetRow key={`${item.path}:${item.name ?? ''}`} item={item} />
          ))}
        </div>
      ))}
    </div>
  )
}
