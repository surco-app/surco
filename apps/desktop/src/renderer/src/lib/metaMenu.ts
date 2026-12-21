import type { TFunction } from 'i18next'
import type { LucideIcon } from 'lucide-react'
import type { MetaTextKey } from '../../../shared/types'
import type { MetaMenuItem } from '../components/MetaMoreMenu'
import { INLINE_WEB_SEARCHES, type WebSearchTarget, webSearchSite } from './webSearch'

export type MoreItemsContext = {
  isMulti: boolean
  tr: TFunction
  revealKey: string
  icons: {
    Folder: LucideIcon
    Copy: LucideIcon
    Link: LucideIcon
    Globe: LucideIcon
    Search: LucideIcon
    ExternalLink: LucideIcon
    Braces: LucideIcon
    ClipboardCopy: LucideIcon
    ClipboardPaste: LucideIcon
    Undo2: LucideIcon
  }
  onReveal: () => void
  onCopyFilename: () => void
  onCopyPath: () => void
  searchTargets: WebSearchTarget[]
  onSearchWeb: (target: WebSearchTarget) => void
  onOpenDiscogs: (() => void) | undefined
  onApplyTitleFormat: (() => void) | undefined
  titleFormat: string
  onCopyMeta: () => void
  onPasteMeta: () => void
  copiedMetaTitle: string | null
  restorableRelease: Partial<Record<MetaTextKey, string>>
  restoreRelease: () => void
}

// The glyphs that used to run along the header, now one menu: the file's own actions
// first (reveal, copy the name, search it), then what works on the tags. "Rewrite titles"
// only exists when a title format is configured, since without one there is nothing to apply.
export function moreItems({
  isMulti,
  tr,
  revealKey,
  icons,
  onReveal,
  onCopyFilename,
  onCopyPath,
  searchTargets,
  onSearchWeb,
  onOpenDiscogs,
  onApplyTitleFormat,
  titleFormat,
  onCopyMeta,
  onPasteMeta,
  copiedMetaTitle,
  restorableRelease,
  restoreRelease,
}: MoreItemsContext): MetaMenuItem[] {
  const pasteMetaLabel = copiedMetaTitle
    ? tr('editor.pasteMetaFrom', { title: copiedMetaTitle })
    : tr('trackList.context.pasteMeta')
  return [
    ...(isMulti
      ? []
      : [
          {
            id: 'reveal',
            testid: 'reveal-file-btn',
            label: tr(revealKey),
            Icon: icons.Folder,
            onSelect: onReveal,
          },
          {
            id: 'copy-filename',
            testid: 'copy-filename-btn',
            label: tr('editor.copyFilename'),
            Icon: icons.Copy,
            onSelect: onCopyFilename,
          },
          {
            id: 'copy-path',
            testid: 'copy-path-btn',
            label: tr('trackList.context.copyPath'),
            Icon: icons.Link,
            onSelect: onCopyPath,
          },
          ...webItems(tr, icons, searchTargets, onSearchWeb, onOpenDiscogs),
        ]),
    ...(onApplyTitleFormat && titleFormat.trim() !== ''
      ? [
          {
            id: 'title-format',
            testid: 'apply-title-format-btn',
            label: tr('editor.applyTitleFormat'),
            Icon: icons.Braces,
            onSelect: onApplyTitleFormat,
            separatorBefore: !isMulti,
          },
        ]
      : []),
    ...(isMulti
      ? []
      : [
          {
            id: 'copy-meta',
            testid: 'copy-meta-btn',
            label: tr('trackList.context.copyMeta'),
            Icon: icons.ClipboardCopy,
            onSelect: onCopyMeta,
            separatorBefore: !(onApplyTitleFormat && titleFormat.trim() !== ''),
          },
        ]),
    {
      id: 'paste-meta',
      testid: 'paste-meta-btn',
      label: pasteMetaLabel,
      Icon: icons.ClipboardPaste,
      onSelect: onPasteMeta,
      disabled: copiedMetaTitle === null,
      separatorBefore: isMulti && !!onApplyTitleFormat && titleFormat.trim() !== '',
    },
    ...(Object.keys(restorableRelease).length > 0
      ? [
          {
            id: 'restore-release',
            testid: 'restore-release-btn',
            label: tr('editor.restoreRelease'),
            Icon: icons.Undo2,
            onSelect: restoreRelease,
            separatorBefore: true,
          },
        ]
      : []),
  ]
}

// The web group: the matched Discogs release first, since it needs no search, then the
// searches, as rows of their own while they are few and folded into "Search on" past that.
function webItems(
  tr: TFunction,
  icons: MoreItemsContext['icons'],
  targets: WebSearchTarget[],
  onSearchWeb: (target: WebSearchTarget) => void,
  onOpenDiscogs: (() => void) | undefined,
): MetaMenuItem[] {
  const idOf = (target: WebSearchTarget): string =>
    target === 'google' ? 'search-web' : `search-web-${target}`
  const open: MetaMenuItem[] = onOpenDiscogs
    ? [
        {
          id: 'open-discogs',
          testid: 'open-discogs-btn',
          label: tr('editor.openOnDiscogs'),
          Icon: icons.ExternalLink,
          onSelect: onOpenDiscogs,
        },
      ]
    : []
  const searches: MetaMenuItem[] =
    targets.length <= INLINE_WEB_SEARCHES
      ? targets.map((target) => ({
          id: idOf(target),
          testid: `${idOf(target)}-btn`,
          label: tr('editor.searchWeb', { site: webSearchSite(tr, target) }),
          Icon: target === 'google' ? icons.Globe : icons.Search,
          onSelect: () => onSearchWeb(target),
        }))
      : [
          {
            id: 'search-on',
            testid: 'search-on-btn',
            label: tr('editor.searchOn'),
            Icon: icons.Search,
            children: targets.map((target, i) => ({
              id: idOf(target),
              testid: `${idOf(target)}-btn`,
              label: webSearchSite(tr, target),
              onSelect: () => onSearchWeb(target),
              separatorBefore: i === 1,
            })),
          },
        ]
  return [...open, ...searches].map((item, i) =>
    i === 0 ? { ...item, separatorBefore: true } : item,
  )
}
