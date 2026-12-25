import { getMarkdownFenceRanges } from '../../markdown/markdown-fence-scanner'
import { indexBacktickRuns } from '../transcript/images/native-chat-sent-image-prompt-markers'

export type NativeChatDeliverAssetItem = {
  path: string
  name?: string
  type?: string
  role?: 'deliverable' | 'evidence'
  deleted?: boolean
}

export type NativeChatDeliverAssetsView = {
  text: string
  groups: NativeChatDeliverAssetItem[][]
}

const BLOCK_OR_MEDIA_RE =
  /<(deliver-assets|deliver_assets)\b[^>]*>([\s\S]*?)<\/\1>|<media\s+([^>]*?)\/>/gi
const BLOCK_WRAPPER_RE = /^<(deliver-assets|deliver_assets)\b[^>]*>([\s\S]*)<\/\1>$/i
const ITEM_OR_MEDIA_RE = /<item>([\s\S]*?)<\/item>|<media\s+([^>]*?)\/>/gi
const BLOCK_INNER_TAG_RE = /<item>[\s\S]*?<\/item>|<media\s+[^>]*?\/>/gi
const ATTR_RE = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
const OPEN_DELIVER_TAG_RE = /<(?:deliver-assets|deliver_assets)\b[^>]*>/i

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/gu, '"')
    .replace(/&apos;|&#39;/gu, "'")
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&amp;/gu, '&')
}

function maskCodeRanges(text: string): string {
  const chars = text.split('')
  const blank = (start: number, end: number) => {
    for (let i = start; i < end; i += 1) {
      if (chars[i] !== '\n') {
        chars[i] = ' '
      }
    }
  }
  for (const [start, end] of getMarkdownFenceRanges(text)) {
    blank(start, end)
  }
  const runs = indexBacktickRuns(text)
  let pos = 0
  for (const { 0: ticks, index } of text.matchAll(/`+/g)) {
    const closeEnd = index >= pos ? runs.findClosing(index, ticks.length) : -1
    if (closeEnd !== -1) {
      blank(index, closeEnd)
      pos = closeEnd
    }
  }
  return chars.join('')
}

function readTag(body: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(body)
  const value = match?.[1] ? decodeEntities(match[1]).trim() : ''
  return value || undefined
}

function normalizeRole(value: string | undefined): 'deliverable' | 'evidence' | undefined {
  const role = value?.trim().toLowerCase()
  return role === 'deliverable' || role === 'evidence' ? role : undefined
}

function parseMediaItem(attrSource: string): NativeChatDeliverAssetItem | null {
  const attrs: Record<string, string> = {}
  for (const match of attrSource.matchAll(ATTR_RE)) {
    if (match[1]) {
      attrs[match[1]] = decodeEntities(match[2] ?? match[3] ?? '')
    }
  }
  const src = (attrs['src'] || attrs['path'] || '').trim()
  if (!src) {
    return null
  }
  const name = (attrs['name'] || attrs['caption'] || '').trim() || undefined
  const type = attrs['type']?.trim() || undefined
  const role = normalizeRole(attrs['role'])
  const status = attrs['status']?.trim().toLowerCase()
  const deleted = status === 'deleted' || attrs['deleted']?.trim().toLowerCase() === 'true'
  return {
    path: src,
    ...(name ? { name } : {}),
    ...(type ? { type } : {}),
    ...(role ? { role } : {}),
    ...(deleted ? { deleted: true } : {})
  }
}

function parseBlockItems(body: string): NativeChatDeliverAssetItem[] {
  const items: NativeChatDeliverAssetItem[] = []
  for (const match of body.matchAll(ITEM_OR_MEDIA_RE)) {
    if (typeof match[2] === 'string') {
      const item = parseMediaItem(match[2])
      if (item) {
        items.push(item)
      }
      continue
    }
    const bodyText = match[1] ?? ''
    const path = readTag(bodyText, 'path')
    if (!path) {
      continue
    }
    const name = readTag(bodyText, 'name')
    const type = readTag(bodyText, 'type')
    items.push({ path, ...(name ? { name } : {}), ...(type ? { type } : {}) })
  }
  return items
}

/**
 * Splits MiniMax deliverable markup out of assistant prose: `<deliver-assets>` blocks and standalone
 * `<media/>` tags outside Markdown code become card groups, the rest stays as Markdown text.
 */
export function parseNativeChatDeliverAssets(
  text: string,
  options: { hideIncompleteTail?: boolean } = {}
): NativeChatDeliverAssetsView {
  if (
    !text.includes('deliver-assets') &&
    !text.includes('deliver_assets') &&
    !text.includes('<media')
  ) {
    return { text, groups: [] }
  }
  const masked = maskCodeRanges(text)
  type RawSegment =
    | { type: 'text'; content: string }
    | { type: 'block'; items: NativeChatDeliverAssetItem[] }
    | { type: 'media'; item: NativeChatDeliverAssetItem }
  const raw: RawSegment[] = []
  const pushText = (content: string) => {
    const trimmed = content.trim()
    if (trimmed) {
      raw.push({ type: 'text', content: trimmed })
    }
  }
  let cursor = 0
  let sawMatch = false
  BLOCK_OR_MEDIA_RE.lastIndex = 0
  for (
    let match = BLOCK_OR_MEDIA_RE.exec(masked);
    match !== null;
    match = BLOCK_OR_MEDIA_RE.exec(masked)
  ) {
    const original = text.slice(match.index, match.index + match[0].length)
    if (typeof match[2] === 'string') {
      const wrapper = BLOCK_WRAPPER_RE.exec(original)
      const body = wrapper?.[2] ?? ''
      const items = parseBlockItems(body)
      if (items.length === 0) {
        continue
      }
      sawMatch = true
      pushText(text.slice(cursor, match.index))
      const leftover = body.replace(BLOCK_INNER_TAG_RE, '').trim()
      pushText(leftover)
      raw.push({ type: 'block', items })
    } else {
      const item = match[3] !== undefined ? parseMediaItem(match[3]) : null
      if (!item) {
        continue
      }
      sawMatch = true
      pushText(text.slice(cursor, match.index))
      raw.push({ type: 'media', item })
    }
    cursor = match.index + match[0].length
  }
  let tail = text.slice(cursor)
  let cutTail = false
  if (options.hideIncompleteTail) {
    const tailMasked = masked.slice(cursor)
    const open = OPEN_DELIVER_TAG_RE.exec(tailMasked)
    if (open?.index !== undefined) {
      tail = tail.slice(0, open.index)
      cutTail = true
    }
  }
  if (!sawMatch && !cutTail) {
    return { text, groups: [] }
  }
  pushText(tail)

  const groups: NativeChatDeliverAssetItem[][] = []
  const textParts: string[] = []
  let pendingMedia: NativeChatDeliverAssetItem[] = []
  const seen = new Set<string>()
  const fresh = (items: NativeChatDeliverAssetItem[]) =>
    items.filter((item) => {
      const key = item.path.trim()
      if (!key || seen.has(key)) {
        return false
      }
      seen.add(key)
      return true
    })
  const flushMedia = () => {
    if (pendingMedia.length > 0) {
      groups.push(pendingMedia)
      pendingMedia = []
    }
  }
  for (const segment of raw) {
    if (segment.type === 'media') {
      pendingMedia.push(...fresh([segment.item]))
      continue
    }
    flushMedia()
    if (segment.type === 'block') {
      const items = fresh(segment.items)
      if (items.length > 0) {
        groups.push(items)
      }
      continue
    }
    textParts.push(segment.content)
  }
  flushMedia()
  return { text: textParts.join('\n\n'), groups }
}
