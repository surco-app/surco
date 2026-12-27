import {
  Braces,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Folder,
  Globe,
  Link,
  Search,
  Undo2,
} from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { type MoreItemsContext, moreItems } from './metaMenu'

describe('moreItems', () => {
  const tr = i18n.getFixedT('en')
  const ctx = (over: Partial<MoreItemsContext> = {}): MoreItemsContext => ({
    isMulti: false,
    tr,
    revealKey: 'commands.reveal',
    icons: {
      Folder,
      Copy,
      Link,
      Globe,
      Search,
      ExternalLink,
      Braces,
      ClipboardCopy,
      ClipboardPaste,
      Undo2,
    },
    onReveal: vi.fn(),
    onCopyFilename: vi.fn(),
    onCopyPath: vi.fn(),
    searchTargets: ['google'],
    onSearchWeb: vi.fn(),
    onOpenDiscogs: undefined,
    onApplyTitleFormat: undefined,
    titleFormat: '',
    onCopyMeta: vi.fn(),
    onPasteMeta: vi.fn(),
    copiedMetaTitle: null,
    restorableRelease: {},
    restoreRelease: vi.fn(),
    ...over,
  })
  const ids = (c: MoreItemsContext) => moreItems(c).map((i) => i.id)

  it('lists the file actions, copy and paste for one track', () => {
    expect(ids(ctx())).toEqual([
      'reveal',
      'copy-filename',
      'copy-path',
      'search-web',
      'copy-meta',
      'paste-meta',
    ])
  })

  // A selection has no single file to reveal or copy, and no one set of tags to copy.
  it('keeps only paste for a selection', () => {
    expect(ids(ctx({ isMulti: true }))).toEqual(['paste-meta'])
  })

  // Without a configured format there is nothing to apply, so the row must not exist.
  it('adds the title format row only when a format is set and the handler exists', () => {
    const onApplyTitleFormat = vi.fn()
    expect(ids(ctx({ onApplyTitleFormat, titleFormat: ' ' }))).not.toContain('title-format')
    expect(ids(ctx({ titleFormat: '{title}' }))).not.toContain('title-format')
    expect(ids(ctx({ onApplyTitleFormat, titleFormat: '{title}' }))).toContain('title-format')
  })

  it('sets the web searches and the tag group apart, each behind one separator', () => {
    const onApplyTitleFormat = vi.fn()
    const sep = (c: MoreItemsContext) =>
      moreItems(c)
        .filter((i) => i.separatorBefore)
        .map((i) => i.id)
    expect(sep(ctx())).toEqual(['search-web', 'copy-meta'])
    expect(sep(ctx({ onApplyTitleFormat, titleFormat: '{title}' }))).toEqual([
      'search-web',
      'title-format',
    ])
    expect(sep(ctx({ isMulti: true }))).toEqual([])
    expect(sep(ctx({ isMulti: true, onApplyTitleFormat, titleFormat: '{title}' }))).toEqual([
      'paste-meta',
    ])
  })

  it('offers restore only when the release left something to restore', () => {
    expect(ids(ctx())).not.toContain('restore-release')
    const items = moreItems(ctx({ restorableRelease: { year: '2020' } }))
    expect(items.at(-1)?.id).toBe('restore-release')
    expect(items.at(-1)?.separatorBefore).toBe(true)
  })

  it('names the copied track on paste and disables it while nothing is copied', () => {
    const empty = moreItems(ctx()).find((i) => i.id === 'paste-meta')
    expect(empty?.disabled).toBe(true)
    expect(empty?.label).toBe(tr('trackList.context.pasteMeta'))
    const held = moreItems(ctx({ copiedMetaTitle: 'Song' })).find((i) => i.id === 'paste-meta')
    expect(held?.disabled).toBe(false)
    expect(held?.label).toBe(tr('editor.pasteMetaFrom', { title: 'Song' }))
  })

  it('wires each row to its own callback and label', () => {
    const c = ctx()
    const byId = (id: string) => moreItems(c).find((i) => i.id === id)
    byId('reveal')?.onSelect?.()
    byId('copy-filename')?.onSelect?.()
    byId('copy-path')?.onSelect?.()
    byId('search-web')?.onSelect?.()
    byId('copy-meta')?.onSelect?.()
    byId('paste-meta')?.onSelect?.()
    expect(c.onSearchWeb).toHaveBeenCalledWith('google')
    for (const fn of [
      c.onReveal,
      c.onCopyFilename,
      c.onCopyPath,
      c.onSearchWeb,
      c.onCopyMeta,
      c.onPasteMeta,
    ]) {
      expect(fn).toHaveBeenCalledTimes(1)
    }
    expect(byId('reveal')?.label).toBe(tr('commands.reveal'))
    expect(byId('reveal')?.testid).toBe('reveal-file-btn')
    expect(byId('copy-meta')?.Icon).toBe(ClipboardCopy)
  })

  // A few searches read best as rows of their own: Google and Discogs alone would make a
  // submenu of two, one click deeper for nothing.
  it('lists up to three searches as rows of their own', () => {
    const items = moreItems(ctx({ searchTargets: ['google', 'discogs', 'bandcamp'] }))
    const web = items.filter((i) => i.id.startsWith('search-web'))
    expect(web.map((i) => i.id)).toEqual([
      'search-web',
      'search-web-discogs',
      'search-web-bandcamp',
    ])
    expect(web.map((i) => i.label)).toEqual([
      'Search on Google',
      'Search on Discogs',
      'Search on Bandcamp',
    ])
    expect(web[1].testid).toBe('search-web-discogs-btn')
  })

  // Past three, the searches would outweigh the file's own actions, so they fold into one
  // row that opens them, Google first and set apart from the sources.
  it('folds four or more searches into one submenu', () => {
    const c = ctx({ searchTargets: ['google', 'discogs', 'bandcamp', 'deezer'] })
    const items = moreItems(c)
    expect(items.filter((i) => i.id.startsWith('search-web'))).toEqual([])
    const group = items.find((i) => i.id === 'search-on')
    expect(group?.label).toBe('Search on')
    expect(group?.separatorBefore).toBe(true)
    expect(group?.children?.map((i) => [i.label, !!i.separatorBefore])).toEqual([
      ['Google', false],
      ['Discogs', true],
      ['Bandcamp', false],
      ['Deezer', false],
    ])
    group?.children?.[2].onSelect?.()
    expect(c.onSearchWeb).toHaveBeenCalledWith('bandcamp')
  })

  // A track matched on Discogs already knows its release, so the page is one click away,
  // outside the searches; a track never matched has nothing to open.
  it('opens the Discogs release only when the track has one', () => {
    expect(ids(ctx())).not.toContain('open-discogs')
    const onOpenDiscogs = vi.fn()
    const items = moreItems(ctx({ onOpenDiscogs, searchTargets: ['google', 'discogs'] }))
    expect(items.map((i) => i.id).slice(3, 6)).toEqual([
      'open-discogs',
      'search-web',
      'search-web-discogs',
    ])
    const open = items[3]
    expect(open.label).toBe('Open on Discogs')
    expect(open.separatorBefore).toBe(true)
    expect(items[4].separatorBefore).toBeFalsy()
    open.onSelect?.()
    expect(onOpenDiscogs).toHaveBeenCalledTimes(1)
  })

  it('offers no search or Discogs page for a selection', () => {
    const items = moreItems(
      ctx({ isMulti: true, onOpenDiscogs: vi.fn(), searchTargets: ['google', 'discogs'] }),
    )
    expect(items.map((i) => i.id)).toEqual(['paste-meta'])
  })
})
