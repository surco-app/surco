// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The menu reads window.api.platform at render, so stub it before importing.
vi.hoisted(() => {
  ;(globalThis.window as unknown as { api: unknown }).api = { platform: 'darwin' }
})

import i18n from '../i18n'
import type { WebSearchTarget } from '../lib/webSearch'
import type { TrackItem } from '../types'
import { TrackContextMenu } from './TrackContextMenu'

afterEach(cleanup)

const track = {
  id: 't1',
  inputPath: '/m/t1.wav',
  fileName: 't1.wav',
  listLabel: 't1',
  query: '',
  status: 'idle',
  meta: {},
} as unknown as TrackItem

function renderMenu(over: Record<string, unknown> = {}) {
  const props = {
    track,
    x: 0,
    y: 0,
    onClose: vi.fn(),
    onSearch: vi.fn(),
    searchTargets: ['google'] as WebSearchTarget[],
    onSearchWeb: vi.fn(),
    onStartOver: vi.fn(),
    onCopyMeta: vi.fn(),
    onCopyPath: vi.fn(),
    onPasteMeta: vi.fn(),
    canPasteMeta: false,
    onRemove: vi.fn(),
    onTrash: vi.fn(),
    onInfo: vi.fn(),
    onPlay: vi.fn(),
    convertLabel: 'Convert',
    canConvert: true,
    onConvert: vi.fn(),
    ...over,
  }
  render(<TrackContextMenu {...props} />)
  return props
}

const openedFromKeyboard = () => fireEvent.keyDown(window, { key: 'F10', shiftKey: true })
const openedFromPointer = () => fireEvent.pointerDown(window)

const shownIds = () =>
  screen
    .getAllByRole('menuitem')
    .map((el) => el.getAttribute('data-testid'))
    .filter((id) => id !== 'track-menu-backdrop')

describe('TrackContextMenu layer', () => {
  // Rendered inside the list, the menu stayed in the list's stacking context, so the panel
  // divider beside the list (z-10 one level up) drew a line across it and ate clicks in its
  // 9 px grip. On the body the menu is above every panel, as a native menu is.
  it('opens on the body, out of the list it was opened from', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    render(
      <TrackContextMenu
        track={track}
        x={0}
        y={0}
        onClose={vi.fn()}
        onSearch={vi.fn()}
        searchTargets={['google']}
        onSearchWeb={vi.fn()}
        onStartOver={vi.fn()}
        onCopyMeta={vi.fn()}
        onCopyPath={vi.fn()}
        onPasteMeta={vi.fn()}
        canPasteMeta={false}
        onRemove={vi.fn()}
        onTrash={vi.fn()}
        onInfo={vi.fn()}
        onPlay={vi.fn()}
        convertLabel="Convert"
        canConvert
        onConvert={vi.fn()}
      />,
      { container: host },
    )
    const menu = screen.getByTestId('track-menu')
    expect(host).not.toContainElement(menu)
    expect(menu.parentElement?.parentElement).toBe(document.body)
    host.remove()
  })
})

describe('TrackContextMenu order', () => {
  // What a DJ does most with a row, play it and convert it, comes first; then the tag work,
  // the file utilities, and the destructive actions last, each group behind its divider.
  it('opens with play and the convert verb, then the searches, the work, the file and the removal groups', () => {
    renderMenu({ canPasteMeta: true })
    expect(shownIds()).toEqual([
      'track-menu-play',
      'track-menu-convert',
      'track-menu-search',
      'track-menu-search-web',
      'track-menu-copy-meta',
      'track-menu-paste-meta',
      'track-menu-startover',
      'track-menu-reveal',
      'track-menu-open',
      'track-menu-copy',
      'track-menu-info',
      'track-menu-remove',
      'track-menu-trash',
    ])
    expect(screen.getAllByRole('separator')).toHaveLength(4)
  })

  // Finding sound-alikes is a Matching-adjacent move, so it sits right under "Make a
  // Matching pair" rather than among the file utilities.
  it('puts Find similar right after the matching item', () => {
    renderMenu({ onMatch: vi.fn(), onFindSimilar: vi.fn() })
    const ids = shownIds()
    expect(ids.indexOf('track-menu-similar')).toBe(ids.indexOf('track-menu-matching') + 1)
  })

  it('offers no View submenu', () => {
    renderMenu()
    expect(screen.queryByTestId('track-menu-view')).toBeNull()
  })
})

// The same gesture as a double click on the row, from the place a Finder user looks first.
describe('TrackContextMenu play', () => {
  it('plays the right-clicked track and closes', () => {
    const props = renderMenu()
    expect(screen.getByTestId('track-menu-play')).toHaveTextContent(i18n.t('player.play'))
    fireEvent.click(screen.getByTestId('track-menu-play'))
    expect(props.onPlay).toHaveBeenCalledWith(track)
    expect(props.onClose).toHaveBeenCalled()
  })

  // The double click on the playing row stops it, so the menu names what it will do.
  it('says Pause on the track that is playing', () => {
    renderMenu({ playing: true })
    expect(screen.getByTestId('track-menu-play')).toHaveTextContent(i18n.t('player.pause'))
  })
})

// The menu's convert is the editor's button, so it says what that button says (Convert,
// Update, Replace…) and never promises a different action than the one that runs.
describe('TrackContextMenu convert', () => {
  it('runs the convert verb under the label the button shows', () => {
    const props = renderMenu({ convertLabel: 'Update' })
    expect(screen.getByTestId('track-menu-convert')).toHaveTextContent(/^Update$/)
    fireEvent.click(screen.getByTestId('track-menu-convert'))
    expect(props.onConvert).toHaveBeenCalledTimes(1)
    expect(props.onClose).toHaveBeenCalled()
  })

  it('greys out the verb when the convert button cannot run', () => {
    const props = renderMenu({ canConvert: false })
    expect(screen.getByTestId('track-menu-convert')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByTestId('track-menu-convert'))
    expect(props.onConvert).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
  })
})

// A right-click on a row is where a Finder user looks for Get Info, and it must show
// THAT row, not the selection.
describe('TrackContextMenu info', () => {
  it('opens the info window for the right-clicked track', () => {
    const props = renderMenu()
    fireEvent.click(screen.getByTestId('track-menu-info'))
    expect(props.onInfo).toHaveBeenCalledWith(track)
    expect(props.onClose).toHaveBeenCalled()
  })

  it('names the info entry as the Finder does on a Mac', () => {
    renderMenu()
    expect(screen.getByTestId('track-menu-info')).toHaveTextContent('Get Info')
  })

  it('names it as Explorer does on Windows', () => {
    const api = window.api as unknown as { platform: string }
    const original = api.platform
    api.platform = 'win32'
    try {
      renderMenu()
      expect(screen.getByTestId('track-menu-info')).toHaveTextContent('Properties')
    } finally {
      api.platform = original
    }
  })
})

describe('TrackContextMenu keyboard', () => {
  // The menu can be opened from the keyboard (Shift+F10 / the context-menu key), so
  // focus must move into it or a keyboard user is stranded with no way to pick an item.
  it('focuses the first item when opened from the keyboard', () => {
    openedFromKeyboard()
    renderMenu()
    expect(screen.getByTestId('track-menu-play')).toHaveFocus()
  })

  // Opened with a right click, the first item came up painted in the accent as if picked,
  // which a macOS menu never does, and with it focused but unpainted Enter would still play
  // a track nobody chose. The menu holds the focus itself, so the keys still reach it and
  // the first arrow lands on the first item.
  it('holds the focus itself when opened with the pointer, with no item picked', () => {
    openedFromPointer()
    const props = renderMenu()
    const menu = screen.getByTestId('track-menu')
    expect(menu).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'Enter' })
    expect(props.onPlay).not.toHaveBeenCalled()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('track-menu-play')).toHaveFocus()
  })

  // The open menu owns its keys. Any that leak to the window-level shortcut handler
  // move the track selection behind the menu (remounting the editor) or toggle the
  // player when Space was meant to activate the focused item.
  it('keeps its keys from reaching window-level shortcut handlers', () => {
    renderMenu()
    const seen = vi.fn()
    window.addEventListener('keydown', seen)
    const menu = screen.getByTestId('track-menu')
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    fireEvent.keyDown(menu, { key: 'Enter' })
    fireEvent.keyDown(menu, { key: ' ' })
    fireEvent.keyDown(menu, { key: 'Escape' })
    expect(seen).not.toHaveBeenCalled()
    window.removeEventListener('keydown', seen)
  })

  it('moves focus between items with the arrow keys, wrapping at the ends', () => {
    openedFromKeyboard()
    renderMenu()
    const menu = screen.getByTestId('track-menu')
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('track-menu-convert')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowUp' })
    expect(screen.getByTestId('track-menu-play')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowUp' })
    expect(screen.getByTestId('track-menu-trash')).toHaveFocus()
  })

  // A menu is one Tab stop whose items the arrows walk. With every item tabbable, Tab
  // stepped through eleven entries, and leaving with it left the menu open and orphaned.
  it('keeps its items out of the Tab order and closes on Tab', () => {
    const { onClose } = renderMenu()
    for (const item of screen.getAllByRole('menuitem')) {
      expect(item).toHaveAttribute('tabindex', '-1')
    }
    fireEvent.keyDown(screen.getByTestId('track-menu'), { key: 'Tab' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // Opened over the list, the menu has no place in the Tab order: Shift+Tab closes it
  // just like Tab, and neither moves on, so focus goes back to the row it was opened on.
  it('closes on Shift+Tab too, without letting the move go on', () => {
    const { onClose } = renderMenu()
    const carriedOn = fireEvent.keyDown(screen.getByTestId('track-menu'), {
      key: 'Tab',
      shiftKey: true,
    })
    expect(carriedOn).toBe(false)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // VoiceOver announces "menu" with no name and reads the dividers as nothing at all; the
  // name says what the menu acts on and the separators mark where each group starts.
  it('names the menu and exposes its dividers as separators', () => {
    renderMenu()
    expect(screen.getByRole('menu')).toHaveAccessibleName(i18n.t('common.trackActions'))
    expect(screen.getAllByRole('separator')).toHaveLength(4)
  })

  it('returns focus to the element that opened it when it closes', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    renderMenu()
    expect(opener).not.toHaveFocus()
    cleanup()
    expect(opener).toHaveFocus()
    opener.remove()
  })
})

describe('TrackContextMenu search web', () => {
  // Delegated to App (not a window.open here) so the query is built from the same
  // Settings file-name pattern the ⌘K "Search on Google" command uses.
  it('delegates the Google search to App with the track, then closes', () => {
    const onSearchWeb = vi.fn()
    const onClose = vi.fn()
    const props = renderMenu({ onSearchWeb, onClose })
    fireEvent.click(screen.getByTestId('track-menu-search-web'))
    expect(onSearchWeb).toHaveBeenCalledWith(props.track, 'google')
    expect(onClose).toHaveBeenCalled()
  })

  // The same rule as the editor's «…» menu: a few searches are rows of their own.
  it('lists up to three searches as rows of their own', () => {
    const props = renderMenu({ searchTargets: ['google', 'discogs', 'bandcamp'] })
    expect(screen.getByTestId('track-menu-search-web')).toHaveTextContent('Search on Google')
    expect(screen.getByTestId('track-menu-search-web-discogs')).toHaveTextContent(
      'Search on Discogs',
    )
    fireEvent.click(screen.getByTestId('track-menu-search-web-bandcamp'))
    expect(props.onSearchWeb).toHaveBeenCalledWith(props.track, 'bandcamp')
    expect(screen.queryByTestId('track-menu-search-on')).toBeNull()
  })

  it('folds four or more searches into one submenu', () => {
    const props = renderMenu({ searchTargets: ['google', 'discogs', 'bandcamp', 'deezer'] })
    expect(screen.queryByTestId('track-menu-search-web')).toBeNull()
    const row = screen.getByTestId('track-menu-search-on')
    expect(row).toHaveTextContent('Search on')
    fireEvent.click(row)
    const sites = screen.getByTestId('track-menu-search-on-sites')
    expect(
      Array.from(sites.querySelectorAll('[role="menuitem"]')).map((el) => el.textContent),
    ).toEqual(['Google', 'Discogs', 'Bandcamp', 'Deezer'])
    fireEvent.click(screen.getByTestId('track-menu-search-web-deezer'))
    expect(props.onSearchWeb).toHaveBeenCalledWith(props.track, 'deezer')
  })

  // A selection has no one name to search, as the Google row already knew.
  it('offers no searches over a selection', () => {
    renderMenu({ multi: true, searchTargets: ['google', 'discogs', 'bandcamp', 'deezer'] })
    expect(screen.queryByTestId('track-menu-search-on')).toBeNull()
  })
})

describe('TrackContextMenu open on Discogs', () => {
  it('opens the release of a track matched on Discogs', () => {
    const onOpenDiscogs = vi.fn()
    const props = renderMenu({ onOpenDiscogs })
    expect(screen.getByTestId('track-menu-open-discogs')).toHaveTextContent('Open on Discogs')
    fireEvent.click(screen.getByTestId('track-menu-open-discogs'))
    expect(onOpenDiscogs).toHaveBeenCalledWith(props.track)
  })

  it('has no Discogs row for a track never matched there', () => {
    renderMenu()
    expect(screen.queryByTestId('track-menu-open-discogs')).toBeNull()
  })
})

describe('TrackContextMenu copy path', () => {
  // Copy path is delegated to App (not fired at window.api here) so App can confirm the
  // copy with a toast — the same feedback the other copies give.
  it('delegates copy path to App with the track, then closes', () => {
    const onCopyPath = vi.fn()
    const onClose = vi.fn()
    const props = renderMenu({ onCopyPath, onClose })
    fireEvent.click(screen.getByTestId('track-menu-copy'))
    expect(onCopyPath).toHaveBeenCalledWith(props.track)
    expect(onClose).toHaveBeenCalled()
  })
})

// The backup mark on a row is a pointer target; the menu is how a keyboard (Shift+F10)
// reaches the same backup. It is offered only for a track that has one, so the menu never
// holds an entry that opens onto nothing.
describe('TrackContextMenu backup entry', () => {
  it('offers the backup only for a track that has one, and opens it', () => {
    const onOpenBackup = vi.fn()
    renderMenu({ hasBackup: true, onOpenBackup })
    fireEvent.click(screen.getByTestId('track-menu-backup'))
    expect(onOpenBackup).toHaveBeenCalledWith(track)
    cleanup()
    renderMenu({ hasBackup: false, onOpenBackup })
    expect(screen.queryByTestId('track-menu-backup')).toBeNull()
  })
})

describe('TrackContextMenu playlist actions', () => {
  const FACTORY = { id: 'f', name: 'Factory', kind: 'playlist' as const, count: 3 }
  const HOUSE = { id: 'h', name: 'House', kind: 'playlist' as const, count: 2 }
  function playlist(over: Record<string, unknown> = {}) {
    return {
      targets: [
        { node: FACTORY, folders: ['COMBOS'] },
        { node: HOUSE, folders: [] },
      ],
      openName: 'Todas',
      canInsertSeparator: true,
      onAddTo: vi.fn(),
      onInsertSeparator: vi.fn(),
      onRemove: vi.fn(),
      ...over,
    }
  }

  // An empty "-----" playlist is a divider the DJ drew in rekordbox; listed as a place to add
  // to, it offered to put the track in a line.
  it('shows an empty line-named playlist as a divider in the submenu, not a place to add to', () => {
    const line = { id: 's', name: '- - - - -', kind: 'playlist' as const, count: 0 }
    renderMenu({
      playlist: playlist({
        targets: [
          { node: HOUSE, folders: [] },
          { node: line, folders: [] },
        ],
      }),
    })
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    expect(screen.getByTestId('track-menu-separator-s').tagName).toBe('HR')
    expect(screen.queryByTestId('track-menu-playlist-s')).toBeNull()
  })

  // "*****" is how DJs name their five-star playlist: empty at first, it is where the track goes.
  it('keeps an empty playlist named with stars as a place to add to', () => {
    const stars = { id: 'st', name: '*****', kind: 'playlist' as const, count: 0 }
    renderMenu({ playlist: playlist({ targets: [{ node: stars, folders: [] }] }) })
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    expect(screen.getByTestId('track-menu-playlist-st')).toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-separator-st')).toBeNull()
  })

  it('wraps a very long folder name in the playlist submenu instead of truncating', () => {
    const long = { id: 'l', name: 'Deep', kind: 'playlist' as const, count: 1 }
    const folder = 'F'.repeat(120)
    renderMenu({
      playlist: playlist({ targets: [{ node: long, folders: [folder] }] }),
    })
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    const label = screen.getByTestId(`track-menu-folder-${folder}-label`)
    expect(label).toHaveAttribute('data-wrap', 'true')
    expect(screen.getByTestId('track-menu-remove-from-label')).toHaveAttribute('data-wrap', 'false')
  })

  // A collection with a folder of forty dated playlists listed them all in one column,
  // each repeating the folder's name: the folder is one row and its playlists open from it.
  it('keeps a folder as one row and adds to the playlist picked inside it', () => {
    const p = playlist()
    const props = renderMenu({ playlist: p })
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    expect(screen.getByTestId('track-menu-playlist-h')).toHaveTextContent('House')
    expect(screen.queryByTestId('track-menu-playlist-f')).toBeNull()
    expect(screen.getByTestId('track-menu-folder-COMBOS')).toHaveTextContent('COMBOS ›')
    fireEvent.pointerEnter(screen.getByTestId('track-menu-folder-COMBOS'))
    expect(screen.getByTestId('track-menu-playlist-f')).toHaveTextContent(/^Factory$/)
    fireEvent.click(screen.getByTestId('track-menu-playlist-f'))
    expect(p.onAddTo).toHaveBeenCalledWith(FACTORY)
    expect(props.onClose).toHaveBeenCalled()
  })

  // Its own row, so the plain add keeps landing at the end without a question.
  it('asks where to add from a row of its own, only where the program lets rows be placed', () => {
    const onAddAt = vi.fn()
    const p = playlist({ onAddAt, targets: [{ node: HOUSE, folders: [] }] })
    renderMenu({ playlist: p })
    fireEvent.click(screen.getByTestId('track-menu-add-at'))
    fireEvent.click(screen.getByTestId('track-menu-playlist-h'))
    expect(onAddAt).toHaveBeenCalledWith(HOUSE)
    expect(p.onAddTo).not.toHaveBeenCalled()
    cleanup()
    renderMenu({ playlist: playlist() })
    expect(screen.queryByTestId('track-menu-add-at')).toBeNull()
  })

  // Once the pointer is among a folder's playlists nothing else says which folder they
  // belong to: the row that opened them stays marked as open, and so does the one above it.
  it('marks the rows whose submenus are open', () => {
    renderMenu({ playlist: playlist() })
    const addTo = screen.getByTestId('track-menu-add-to')
    expect(addTo).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(addTo)
    expect(addTo).toHaveAttribute('aria-expanded', 'true')
    const folder = screen.getByTestId('track-menu-folder-COMBOS')
    expect(folder).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(folder)
    expect(folder).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('track-menu-playlist-h')).not.toHaveAttribute('aria-expanded')
  })

  // The pointer opens a folder by resting on it, and the hand clicks it all the same.
  it('keeps a folder open when the row the pointer opened is clicked', () => {
    renderMenu({ playlist: playlist() })
    fireEvent.pointerEnter(screen.getByTestId('track-menu-add-to'))
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    fireEvent.pointerEnter(screen.getByTestId('track-menu-folder-COMBOS'))
    fireEvent.click(screen.getByTestId('track-menu-folder-COMBOS'))
    expect(screen.getByTestId('track-menu-playlist-f')).toBeInTheDocument()
  })

  // Two folders named "2026" under one parent each hold a "Todas": merged into one row
  // the track could go to the wrong one.
  it('keeps two folders with one name apart by their ids', () => {
    const a = { id: 'a', name: 'Todas', kind: 'playlist' as const, count: 1 }
    const b = { id: 'b', name: 'Todas', kind: 'playlist' as const, count: 1 }
    renderMenu({
      playlist: playlist({
        targets: [
          { node: a, folders: ['2026'], folderIds: ['x'] },
          { node: b, folders: ['2026'], folderIds: ['y'] },
        ],
      }),
    })
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    fireEvent.click(screen.getByTestId('track-menu-folder-y'))
    expect(screen.getByTestId('track-menu-playlist-b')).toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-playlist-a')).toBeNull()
    expect(screen.getByRole('menu', { name: '2026' })).toBeInTheDocument()
  })

  // Focus on a playlist whose folder closes would fall on nothing: no arrows, no Escape.
  it('hands the focus back to the folder when its playlists close under the keyboard', () => {
    vi.useFakeTimers()
    try {
      const props = renderMenu({ playlist: playlist() })
      fireEvent.click(screen.getByTestId('track-menu-add-to'))
      fireEvent.click(screen.getByTestId('track-menu-folder-COMBOS'))
      screen.getByTestId('track-menu-playlist-f').focus()
      fireEvent.pointerEnter(screen.getByTestId('track-menu-playlist-h'))
      act(() => vi.advanceTimersByTime(400))
      expect(screen.queryByTestId('track-menu-playlist-f')).toBeNull()
      expect(screen.getByTestId('track-menu-folder-COMBOS')).toHaveFocus()
      fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
      expect(props.onClose).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('lists a folder once however many playlists it holds', () => {
    const other = { id: 'o', name: 'Other', kind: 'playlist' as const, count: 1 }
    renderMenu({
      playlist: playlist({
        targets: [
          { node: FACTORY, folders: ['COMBOS'] },
          { node: other, folders: ['COMBOS'] },
        ],
      }),
    })
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    expect(screen.getAllByTestId('track-menu-folder-COMBOS')).toHaveLength(1)
    fireEvent.click(screen.getByTestId('track-menu-folder-COMBOS'))
    expect(screen.getByTestId('track-menu-playlist-f')).toBeInTheDocument()
    expect(screen.getByTestId('track-menu-playlist-o')).toBeInTheDocument()
  })

  // The same "Todas" or "Fijas" sits under several folders in the measured collection;
  // the folder it opens from is what tells the targets apart.
  it('tells two playlists with one name apart by the folder each opens from', () => {
    const a = { id: 'a', name: 'Todas', kind: 'playlist' as const, count: 1 }
    const b = { id: 'b', name: 'Todas', kind: 'playlist' as const, count: 1 }
    renderMenu({
      playlist: playlist({
        targets: [
          { node: a, folders: ['COMBOS'] },
          { node: b, folders: ['BOLOS'] },
        ],
      }),
    })
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    fireEvent.click(screen.getByTestId('track-menu-folder-BOLOS'))
    expect(screen.getByTestId('track-menu-playlist-b')).toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-playlist-a')).toBeNull()
  })

  it('names a playlist left without a name as the tree does, instead of an empty row', () => {
    const blank = { id: 'b', name: ' ', kind: 'playlist' as const, count: 1 }
    renderMenu({ playlist: playlist({ targets: [{ node: blank, folders: [] }] }) })
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    expect(screen.getByTestId('track-menu-playlist-b')).toHaveTextContent(
      i18n.t('sources.tree.unnamed'),
    )
  })

  it('opens a folder inside a folder one level at a time', () => {
    const p = playlist({ targets: [{ node: FACTORY, folders: ['COMBOS', '2026'] }] })
    renderMenu({ playlist: p })
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    fireEvent.click(screen.getByTestId('track-menu-folder-COMBOS'))
    expect(screen.queryByTestId('track-menu-playlist-f')).toBeNull()
    fireEvent.click(screen.getByTestId('track-menu-folder-COMBOS/2026'))
    fireEvent.click(screen.getByTestId('track-menu-playlist-f'))
    expect(p.onAddTo).toHaveBeenCalledWith(FACTORY)
  })

  // On the way from a folder to its playlists the pointer cuts across the rows below it:
  // those must not close the folder, or swap it for another, before the pointer arrives.
  it('keeps a folder open while the pointer crosses other rows on its way in', () => {
    vi.useFakeTimers()
    try {
      renderMenu({
        playlist: playlist({
          targets: [
            { node: FACTORY, folders: ['COMBOS'] },
            { node: HOUSE, folders: ['BOLOS'] },
            { node: { id: 'r', name: 'Root', kind: 'playlist' as const, count: 1 }, folders: [] },
          ],
        }),
      })
      fireEvent.click(screen.getByTestId('track-menu-add-to'))
      fireEvent.pointerEnter(screen.getByTestId('track-menu-folder-COMBOS'))
      fireEvent.pointerEnter(screen.getByTestId('track-menu-folder-BOLOS'))
      fireEvent.pointerEnter(screen.getByTestId('track-menu-playlist-r'))
      fireEvent.pointerEnter(screen.getByTestId('track-menu-folder-items-COMBOS'))
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByTestId('track-menu-playlist-f')).toBeInTheDocument()
      fireEvent.pointerEnter(screen.getByTestId('track-menu-folder-BOLOS'))
      act(() => vi.advanceTimersByTime(400))
      expect(screen.queryByTestId('track-menu-playlist-f')).toBeNull()
      expect(screen.getByTestId('track-menu-playlist-h')).toBeInTheDocument()
      fireEvent.pointerEnter(screen.getByTestId('track-menu-playlist-r'))
      act(() => vi.advanceTimersByTime(400))
      expect(screen.queryByTestId('track-menu-playlist-h')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('disables inserting a separator when the collection has none, and says why', () => {
    renderMenu({ playlist: playlist({ canInsertSeparator: false }) })
    expect(screen.getByTestId('track-menu-insert-separator')).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(screen.getByTestId('track-menu-insert-separator')).toHaveTextContent(
      'Your collection has no separator to copy',
    )
  })

  // Like a macOS menu, the arrows stop on an item that cannot be used, so a keyboard user
  // finds it and reads why under it; picking it, by Enter or by a click, does nothing.
  it('stops the arrow keys on a disabled item, which does nothing when picked', () => {
    const p = playlist({ canInsertSeparator: false })
    const props = renderMenu({ playlist: p })
    const menu = screen.getByTestId('track-menu')
    const item = screen.getByTestId('track-menu-insert-separator')
    screen.getByTestId('track-menu-add-to').focus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(item).toHaveFocus()
    // jsdom does not turn Enter into a click: this checks no menu key handler acts, and the click below is what guards activation.
    fireEvent.keyDown(item, { key: 'Enter' })
    fireEvent.click(item)
    expect(p.onInsertSeparator).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('track-menu-reveal')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowUp' })
    expect(item).toHaveFocus()
  })

  it('names the playlist a row is removed from', () => {
    const p = playlist()
    renderMenu({ playlist: p })
    expect(screen.getByTestId('track-menu-remove-from')).toHaveTextContent('Remove from “Todas”')
    fireEvent.click(screen.getByTestId('track-menu-remove-from'))
    expect(p.onRemove).toHaveBeenCalled()
  })

  it('offers one way to take a row out of an open playlist, the one that reaches the playlist', () => {
    renderMenu({ playlist: playlist() })
    const ids = [...screen.getByTestId('track-menu').querySelectorAll('[data-testid]')]
      .map((el) => el.getAttribute('data-testid'))
      .filter(
        (id) =>
          id === 'track-menu-remove' ||
          id === 'track-menu-remove-from' ||
          id === 'track-menu-trash',
      )
    expect(ids).toEqual(['track-menu-remove-from', 'track-menu-trash'])
  })

  it('removes from the list in Surco when no playlist is open', () => {
    renderMenu({ playlist: playlist({ openName: null }) })
    expect(screen.getByTestId('track-menu-remove')).toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-remove-from')).not.toBeInTheDocument()
  })

  it('offers only adding while no playlist is open', () => {
    renderMenu({ playlist: playlist({ openName: null }) })
    expect(screen.getByTestId('track-menu-add-to')).toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-insert-separator')).not.toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-remove-from')).not.toBeInTheDocument()
  })
})

// The submenu hangs off its row, so opened from a row low in the list it ran past the
// bottom of the window (y=923 in an 882 px window) and the last playlists were out of reach.
describe('TrackContextMenu playlist submenu placement', () => {
  const playlist = {
    targets: [
      { node: { id: 'f', name: 'Factory', kind: 'playlist' as const, count: 3 }, folders: [] },
    ],
    openName: null,
    canInsertSeparator: true,
    onAddTo: vi.fn(),
    onInsertSeparator: vi.fn(),
    onRemove: vi.fn(),
  }
  const size = { width: window.innerWidth, height: window.innerHeight }

  function openAt(rect: { top: number; left: number; width: number; height: number }) {
    Object.assign(window, { innerWidth: 1200, innerHeight: 882 })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.testid !== 'track-menu-playlists') return new DOMRect(0, 0, 0, 0)
      return new DOMRect(rect.left, rect.top, rect.width, rect.height)
    })
    renderMenu({ playlist })
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    const sub = screen.getByTestId('track-menu-playlists')
    const top = rect.top + Number.parseFloat(sub.style.top || '0')
    const maxHeight = Number.parseFloat(sub.style.maxHeight)
    return { sub, top, bottom: top + Math.min(rect.height, maxHeight) }
  }

  afterEach(() => {
    vi.restoreAllMocks()
    Object.assign(window, { innerWidth: size.width, innerHeight: size.height })
  })

  it('moves up to end inside the window when it would run past the bottom', () => {
    const { top, bottom } = openAt({ top: 500, left: 400, width: 220, height: 420 })
    expect(bottom).toBeLessThanOrEqual(882)
    expect(top).toBeGreaterThanOrEqual(0)
  })

  it('scrolls inside a window-high box when the list is taller than the window', () => {
    const { sub, top, bottom } = openAt({ top: 500, left: 400, width: 220, height: 1500 })
    expect(Number.parseFloat(sub.style.maxHeight)).toBeLessThanOrEqual(882)
    expect(top).toBeGreaterThanOrEqual(0)
    expect(bottom).toBeLessThanOrEqual(882)
  })

  it('stays where it is when it already fits', () => {
    const { sub } = openAt({ top: 100, left: 400, width: 220, height: 200 })
    expect(Number.parseFloat(sub.style.top || '0')).toBe(0)
    expect(sub).toHaveAttribute('data-side', 'right')
  })

  it('opens on the left of the menu when the right edge has no room', () => {
    const { sub } = openAt({ top: 100, left: 1100, width: 220, height: 200 })
    expect(sub).toHaveAttribute('data-side', 'left')
  })
})

describe('TrackContextMenu in a window shorter than the menu', () => {
  it('pins its top to the window edge margin instead of going above the window', () => {
    const size = { width: window.innerWidth, height: window.innerHeight }
    Object.assign(window, { innerWidth: 800, innerHeight: 620 })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.testid !== 'track-menu') return new DOMRect(0, 0, 0, 0)
      return new DOMRect(0, 0, 220, 700)
    })
    try {
      renderMenu({ x: 100, y: 300 })
      expect(screen.getByTestId('track-menu').style.top).toBe('8px')
    } finally {
      vi.restoreAllMocks()
      Object.assign(window, { innerWidth: size.width, innerHeight: size.height })
    }
  })
})

describe('TrackContextMenu starting a session from the track', () => {
  it('offers nothing when no DJ program can take a session', () => {
    renderMenu()
    expect(screen.queryByTestId('track-menu-start-session')).toBeNull()
  })

  it('starts a session from this track and closes the menu', () => {
    const onStartSession = vi.fn()
    const props = renderMenu({ onStartSession })
    fireEvent.click(screen.getByTestId('track-menu-start-session'))
    expect(onStartSession).toHaveBeenCalledExactlyOnceWith(track)
    expect(props.onClose).toHaveBeenCalled()
  })

  it('sits with the metadata actions, before the file utilities', () => {
    renderMenu({ onStartSession: vi.fn() })
    const ids = screen
      .getAllByRole('menuitem')
      .map((el) => el.getAttribute('data-testid'))
      .filter((id) => id !== 'track-menu-backdrop')
    expect(ids.indexOf('track-menu-start-session')).toBe(ids.indexOf('track-menu-startover') + 1)
  })
})

// A folder's playlists hang beside its row in a list that scrolls, where a box of its own
// would be cut at the list's edge: it is fixed to the window and placed from the row.
describe('TrackContextMenu folder placement', () => {
  const playlist = {
    targets: [
      { node: { id: 'f', name: 'Factory', kind: 'playlist' as const, count: 3 }, folders: ['A'] },
    ],
    openName: null,
    canInsertSeparator: true,
    onAddTo: vi.fn(),
    onInsertSeparator: vi.fn(),
    onRemove: vi.fn(),
  }
  const size = { width: window.innerWidth, height: window.innerHeight }

  // The list is 220 wide around a row its scrollbar leaves at 201. `listFlipped` is a list
  // that found no room on the menu's right and reports where it went once it turned left.
  function openAt(
    row: { top: number; left: number },
    box: { width: number; height: number },
    listFlipped = false,
  ) {
    Object.assign(window, { innerWidth: 1200, innerHeight: 882 })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.testid === 'track-menu-playlists')
        return new DOMRect(
          listFlipped && this.dataset.side === 'right' ? 1100 : row.left - 5,
          0,
          220,
          300,
        )
      if (this.dataset.testid === 'track-menu-folder-A')
        return new DOMRect(row.left, row.top, 201, 32)
      if (this.dataset.testid === 'track-menu-folder-items-A')
        return new DOMRect(0, 0, box.width, box.height)
      return new DOMRect(0, 0, 0, 0)
    })
    renderMenu({ playlist })
    fireEvent.click(screen.getByTestId('track-menu-add-to'))
    fireEvent.click(screen.getByTestId('track-menu-folder-A'))
    const sub = screen.getByTestId('track-menu-folder-items-A')
    const top = Number.parseFloat(sub.style.top)
    const left = Number.parseFloat(sub.style.left)
    const maxHeight = Number.parseFloat(sub.style.maxHeight)
    return { sub, top, left, bottom: top + Math.min(box.height, maxHeight) }
  }

  afterEach(() => {
    vi.restoreAllMocks()
    Object.assign(window, { innerWidth: size.width, innerHeight: size.height })
  })

  it('opens beside its row, clear of the list it hangs from', () => {
    const { top, left } = openAt({ top: 300, left: 400 }, { width: 220, height: 200 })
    expect(left).toBeGreaterThanOrEqual(395 + 220)
    expect(Math.abs(top - 300)).toBeLessThanOrEqual(8)
  })

  it('moves up to end inside the window from a row low in the list', () => {
    const { top, bottom } = openAt({ top: 800, left: 400 }, { width: 220, height: 420 })
    expect(bottom).toBeLessThanOrEqual(882)
    expect(top).toBeGreaterThanOrEqual(0)
  })

  it('scrolls inside a window-high box when the folder is taller than the window', () => {
    const { top, bottom } = openAt({ top: 300, left: 400 }, { width: 220, height: 1500 })
    expect(top).toBeGreaterThanOrEqual(0)
    expect(bottom).toBeLessThanOrEqual(882)
  })

  it('stays whole inside the window where neither side has room', () => {
    Object.assign(window, { innerWidth: 1200 })
    const { left } = openAt({ top: 300, left: 505 }, { width: 600, height: 200 })
    expect(left).toBeGreaterThanOrEqual(0)
    expect(left + 600).toBeLessThanOrEqual(1200)
  })

  it('finds its place again when the window is resized', () => {
    const { sub } = openAt({ top: 800, left: 400 }, { width: 220, height: 200 })
    Object.assign(window, { innerHeight: 500 })
    fireEvent(window, new Event('resize'))
    expect(Number.parseFloat(sub.style.top) + 200).toBeLessThanOrEqual(500)
  })

  it('opens on the left of its row when the right edge has no room', () => {
    const { left } = openAt({ top: 300, left: 900 }, { width: 220, height: 200 })
    expect(left + 220).toBeLessThanOrEqual(895)
  })

  // The list itself opened on the menu's left: a folder opening rightwards from it would
  // land on top of the menu the pointer came from.
  it('keeps going left when the list it hangs from opened on the left', () => {
    const { left } = openAt({ top: 300, left: 700 }, { width: 220, height: 200 }, true)
    expect(left + 220).toBeLessThanOrEqual(695)
  })

  it('follows its row when the list scrolls under it', () => {
    const { sub } = openAt({ top: 300, left: 400 }, { width: 220, height: 200 })
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.testid === 'track-menu-playlists') return new DOMRect(395, 0, 220, 300)
      if (this.dataset.testid === 'track-menu-folder-A') return new DOMRect(400, 200, 201, 32)
      if (this.dataset.testid === 'track-menu-folder-items-A') return new DOMRect(0, 0, 220, 200)
      return new DOMRect(0, 0, 0, 0)
    })
    fireEvent.scroll(screen.getByTestId('track-menu-playlists'))
    expect(Math.abs(Number.parseFloat(sub.style.top) - 200)).toBeLessThanOrEqual(8)
  })
})

// A submenu that waits for a click reads as broken on a Mac: it opens under the pointer,
// and a pointer cutting across another item on its way in must not snap it shut.
describe('TrackContextMenu submenus on hover', () => {
  const playlist = {
    targets: [
      { node: { id: 'h', name: 'House', kind: 'playlist' as const, count: 2 }, folders: [] },
    ],
    openName: null,
    canInsertSeparator: true,
    onAddTo: vi.fn(),
    onInsertSeparator: vi.fn(),
    onRemove: vi.fn(),
  }

  it('opens the playlists as soon as the pointer rests on their item', () => {
    renderMenu({ playlist })
    fireEvent.pointerEnter(screen.getByTestId('track-menu-add-to'))
    expect(screen.getByTestId('track-menu-playlists')).toBeInTheDocument()
  })

  it('closes it a beat after the pointer moves to another item, unless it reaches the submenu', () => {
    vi.useFakeTimers()
    try {
      renderMenu({ playlist })
      fireEvent.pointerEnter(screen.getByTestId('track-menu-add-to'))
      fireEvent.pointerEnter(screen.getByTestId('track-menu-trash'))
      fireEvent.pointerEnter(screen.getByTestId('track-menu-playlists'))
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByTestId('track-menu-playlists')).toBeInTheDocument()
      fireEvent.pointerEnter(screen.getByTestId('track-menu-trash'))
      act(() => vi.advanceTimersByTime(400))
      expect(screen.queryByTestId('track-menu-playlists')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('TrackContextMenu Matching block', () => {
  it('reverses the pair from the row', () => {
    const onReverseMatch = vi.fn()
    renderMenu({ onReverseMatch, onLeaveMatch: vi.fn() })
    expect(screen.getByTestId('track-menu-reverse-match')).toHaveTextContent('Reverse order')
    fireEvent.click(screen.getByTestId('track-menu-reverse-match'))
    expect(onReverseMatch).toHaveBeenCalledTimes(1)
  })

  it('takes the track out of its block from the row', () => {
    const onLeaveMatch = vi.fn()
    renderMenu({ onReverseMatch: vi.fn(), onLeaveMatch })
    expect(screen.getByTestId('track-menu-leave-match')).toHaveTextContent('Remove from block')
    fireEvent.click(screen.getByTestId('track-menu-leave-match'))
    expect(onLeaveMatch).toHaveBeenCalledTimes(1)
  })

  it('merges the selected blocks into one from the row', () => {
    const onMergeMatch = vi.fn()
    renderMenu({ onMergeMatch })
    expect(screen.getByTestId('track-menu-merge-match')).toHaveTextContent('Merge blocks')
    fireEvent.click(screen.getByTestId('track-menu-merge-match'))
    expect(onMergeMatch).toHaveBeenCalledTimes(1)
  })

  it('offers neither where the row sits in no Matching block', () => {
    renderMenu()
    expect(screen.queryByTestId('track-menu-reverse-match')).not.toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-leave-match')).not.toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-merge-match')).not.toBeInTheDocument()
  })
})

describe('TrackContextMenu with several tracks selected', () => {
  const everything = {
    canPasteMeta: true,
    onStartSession: vi.fn(),
    onUnmatch: vi.fn(),
    hasBackup: true,
    onOpenBackup: vi.fn(),
    playlist: {
      targets: [],
      openName: 'Factory',
      canInsertSeparator: true,
      onAddTo: vi.fn(),
      onInsertSeparator: vi.fn(),
      onRemoveSeparatorAbove: vi.fn(),
      onRemove: vi.fn(),
    },
  }
  const singleIds = [
    'track-menu-play',
    'track-menu-convert',
    'track-menu-search',
    'track-menu-search-web',
    'track-menu-copy-meta',
    'track-menu-paste-meta',
    'track-menu-startover',
    'track-menu-add-to',
    'track-menu-insert-separator',
    'track-menu-remove-separator',
    'track-menu-start-session',
    'track-menu-unmatch',
    'track-menu-reveal',
    'track-menu-open',
    'track-menu-copy',
    'track-menu-info',
    'track-menu-backup',
    'track-menu-remove-from',
    'track-menu-trash',
  ]

  // Looking a track up and editing its tags are two jobs: run together, the three searches
  // and the copy read as one list.
  it('draws a line between the searches and the metadata items', () => {
    renderMenu(everything)
    expect(screen.getByTestId('track-menu-search-web').nextElementSibling?.tagName).toBe('HR')
    expect(screen.getByTestId('track-menu-copy-meta').previousElementSibling?.tagName).toBe('HR')
  })

  it('keeps every item for a single track', () => {
    renderMenu(everything)
    expect(shownIds()).toEqual(singleIds)
    for (const id of singleIds) expect(screen.getByTestId(id)).not.toHaveAttribute('aria-disabled')
  })

  // Greyed items over a selection had to be read past every time; what is left acts on every
  // selected track, so nothing in the menu needs explaining.
  it('shows over a selection only what acts on every selected track, so nothing greyed has to be read past', () => {
    renderMenu({ ...everything, multi: true })
    const expected = [
      'track-menu-convert',
      'track-menu-paste-meta',
      'track-menu-add-to',
      'track-menu-unmatch',
      'track-menu-remove-from',
      'track-menu-trash',
    ]
    expect(shownIds()).toEqual(expected)
    for (const id of expected) expect(screen.getByTestId(id)).not.toHaveAttribute('aria-disabled')
  })

  it('keeps matching over a selection, because it works on every selected track', () => {
    renderMenu({ ...everything, onMatch: vi.fn(), multi: true })
    expect(screen.getByTestId('track-menu-matching')).not.toHaveAttribute('aria-disabled')
  })

  it('keeps merging blocks, because it joins every selected block and not just the clicked row', () => {
    renderMenu({ ...everything, onMergeMatch: vi.fn(), multi: true })
    expect(screen.getByTestId('track-menu-merge-match')).not.toHaveAttribute('aria-disabled')
  })
})

// In the Apple Music tab the row is its Music entry: removing it only from Surco's list left the
// entry, and the Trash left Music pointing at nothing. One Delete takes it out of Music and the
// DJ libraries along with the file, for one row and for a selection alike.
describe('TrackContextMenu in the Apple Music tab', () => {
  it('offers one Delete instead of removing the row and trashing the file', () => {
    const props = renderMenu({ musicTab: true })
    expect(screen.queryByTestId('track-menu-remove')).not.toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-trash')).not.toBeInTheDocument()
    const del = screen.getByTestId('track-menu-delete')
    expect(del).toHaveTextContent(i18n.t('trackList.context.delete'))
    fireEvent.click(del)
    expect(props.onTrash).toHaveBeenCalledWith(track)
    expect(props.onRemove).not.toHaveBeenCalled()
  })

  it('offers the same Delete for a selection', () => {
    renderMenu({ musicTab: true, multi: true })
    expect(screen.getByTestId('track-menu-delete')).toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-remove')).not.toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-trash')).not.toBeInTheDocument()
  })

  it('keeps remove and trash apart in any other tab', () => {
    renderMenu()
    expect(screen.getByTestId('track-menu-remove')).toBeInTheDocument()
    expect(screen.getByTestId('track-menu-trash')).toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-delete')).not.toBeInTheDocument()
  })
})

describe('TrackContextMenu dividers', () => {
  const isDivider = (el: Element | null | undefined) => el?.tagName === 'HR'
  const menuChildren = () => Array.from(screen.getByTestId('track-menu').children)

  it('never opens with a divider over a selection with nothing to paste or match', () => {
    renderMenu({ multi: true })
    expect(isDivider(menuChildren()[0])).toBe(false)
    expect(screen.getAllByRole('separator')).toHaveLength(1)
  })

  // A divider that opens, closes or doubles up a menu marks a group that is not there, so
  // every mix of visible groups is checked and not just the ones the screens happen to reach.
  it('puts dividers only between groups, whichever groups are shown', () => {
    const playlist = (openName: string | null, onRemoveSeparatorAbove?: () => void) => ({
      targets: [],
      openName,
      canInsertSeparator: true,
      onAddTo: vi.fn(),
      onInsertSeparator: vi.fn(),
      onRemoveSeparatorAbove,
      onRemove: vi.fn(),
    })
    let combinations = 0
    for (const multi of [false, true])
      for (const canPasteMeta of [false, true])
        for (const matching of [{}, { onMatch: vi.fn() }, { onUnmatch: vi.fn() }])
          for (const pl of [undefined, playlist(null), playlist('Factory', vi.fn())])
            for (const backup of [false, true])
              for (const musicTab of [false, true]) {
                renderMenu({
                  multi,
                  canPasteMeta,
                  ...matching,
                  playlist: pl,
                  hasBackup: backup,
                  onOpenBackup: backup ? vi.fn() : undefined,
                  musicTab,
                })
                const children = menuChildren()
                const label = JSON.stringify({
                  multi,
                  canPasteMeta,
                  matching: Object.keys(matching),
                  playlist: pl?.openName,
                  backup,
                  musicTab,
                })
                expect(isDivider(children[0]), `first ${label}`).toBe(false)
                expect(isDivider(children[children.length - 1]), `last ${label}`).toBe(false)
                children.forEach((el, i) => {
                  expect(isDivider(el) && isDivider(children[i - 1]), `double ${label}`).toBe(false)
                })
                expect(screen.getAllByRole('separator'), `count ${label}`).toHaveLength(
                  multi ? (canPasteMeta || Object.keys(matching).length > 0 || pl ? 2 : 1) : 4,
                )
                combinations += 1
                cleanup()
              }
    expect(combinations).toBe(2 * 2 * 3 * 3 * 2 * 2)
  })
})

describe('TrackContextMenu find similar', () => {
  it('runs the handler and closes', () => {
    const onFindSimilar = vi.fn()
    const props = renderMenu({ onFindSimilar })
    fireEvent.click(screen.getByTestId('track-menu-similar'))
    expect(onFindSimilar).toHaveBeenCalledTimes(1)
    expect(props.onClose).toHaveBeenCalled()
  })

  // The list is for one seed track; with several selected there is no single track to compare.
  it('is not offered with several tracks selected', () => {
    renderMenu({ onFindSimilar: vi.fn(), multi: true })
    expect(screen.queryByTestId('track-menu-similar')).not.toBeInTheDocument()
  })

  // While the engine downloads there is nothing to rank with, and nothing to ask either.
  it('is disabled while the host says so, keeping its label', () => {
    const onFindSimilar = vi.fn()
    renderMenu({ onFindSimilar, findSimilarDisabled: true })
    fireEvent.click(screen.getByTestId('track-menu-similar'))
    expect(screen.getByTestId('track-menu-similar')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('track-menu-similar-label')).toHaveTextContent('Find similar')
    expect(onFindSimilar).not.toHaveBeenCalled()
  })

  it('is absent when the host gives no handler', () => {
    renderMenu()
    expect(screen.queryByTestId('track-menu-similar')).toBeNull()
  })
})

// The player's rows lost their →A, →B and pencil to give the title its width: the menu is
// where the mouse loads a row or takes it to the editor, each item naming its key so the DJ
// learns it.
describe('TrackContextMenu in the player', () => {
  const decks = (over: Record<string, unknown> = {}) => ({
    onLoad: vi.fn(),
    onEdit: vi.fn(),
    keys: { a: '⇧←', b: '⇧→', edit: '⌘↩' },
    ...over,
  })

  it('the row menu loads the row on A or B and opens it in the editor', () => {
    const first = decks()
    const props = renderMenu({ decks: first })
    expect(shownIds().slice(0, 3)).toEqual([
      'track-menu-load-a',
      'track-menu-load-b',
      'track-menu-edit',
    ])
    expect(screen.getByTestId('track-menu-load-a')).toHaveTextContent(i18n.t('player.loadA'))
    expect(screen.getByTestId('track-menu-load-a-key')).toHaveTextContent('⇧←')
    expect(screen.getByTestId('track-menu-load-b-key')).toHaveTextContent('⇧→')
    expect(screen.getByTestId('track-menu-edit')).toHaveTextContent(i18n.t('player.edit'))
    expect(screen.getByTestId('track-menu-edit-key')).toHaveTextContent('⌘↩')
    fireEvent.click(screen.getByTestId('track-menu-load-a'))
    expect(first.onLoad).toHaveBeenCalledWith('a')
    expect(props.onClose).toHaveBeenCalledOnce()
    cleanup()
    const next = decks()
    renderMenu({ decks: next })
    fireEvent.click(screen.getByTestId('track-menu-load-b'))
    fireEvent.click(screen.getByTestId('track-menu-edit'))
    expect(next.onLoad).toHaveBeenCalledWith('b')
    expect(next.onEdit).toHaveBeenCalledOnce()
  })

  // A row the decks cannot take keeps its items in place, dimmed with the reason; it is still
  // a track to edit.
  it("the row menu dims loading for a row the decks can't take", () => {
    const off = decks({ off: i18n.t('player.offMissing') })
    renderMenu({ decks: off })
    for (const id of ['track-menu-load-a', 'track-menu-load-b']) {
      const item = screen.getByTestId(id)
      expect(item).toHaveAttribute('aria-disabled', 'true')
      expect(item).toHaveTextContent(i18n.t('player.offMissing'))
      fireEvent.click(item)
    }
    expect(off.onLoad).not.toHaveBeenCalled()
    expect(screen.getByTestId('track-menu-edit')).not.toHaveAttribute('aria-disabled')
  })

  // Outside the player there are no decks to load.
  it('offers no deck items in Lista', () => {
    renderMenu()
    expect(screen.queryByTestId('track-menu-load-a')).toBeNull()
    expect(screen.queryByTestId('track-menu-edit')).toBeNull()
  })
})

describe('TrackContextMenu Llevar a', () => {
  // One track or a selection goes the same way, so the DJ never meets two menus for one job.
  it('one track and several tracks get the same item', () => {
    for (const multi of [false, true]) {
      const onTake = vi.fn()
      const props = renderMenu({ multi, takeTo: { targets: ['rekordbox', 'engine'], onTake } })
      const item = screen.getByTestId('track-menu-take-to')
      expect(item).not.toHaveAttribute('aria-disabled')
      fireEvent.click(item)
      expect(
        screen
          .getAllByRole('menuitem')
          .map((el) => el.getAttribute('data-testid'))
          .filter((id) => id?.startsWith('track-menu-take-to-')),
      ).toEqual(['track-menu-take-to-rekordbox', 'track-menu-take-to-engine'])
      fireEvent.click(screen.getByTestId('track-menu-take-to-engine'))
      expect(onTake).toHaveBeenCalledWith('engine')
      expect(props.onClose).toHaveBeenCalled()
      cleanup()
    }
  })

  it('offers no Llevar a without a program to take to', () => {
    renderMenu()
    expect(screen.queryByTestId('track-menu-take-to')).not.toBeInTheDocument()
  })
})

describe('TrackContextMenu split into tracks', () => {
  it.each(['wav', 'flac', 'aif', 'aiff'])('offers to split a single %s', (ext) => {
    const onSplitSide = vi.fn()
    const { onClose } = renderMenu({
      onSplitSide,
      track: { ...track, inputPath: `/m/Side A.${ext}` },
    })
    fireEvent.click(screen.getByTestId('track-menu-split-side'))
    expect(onSplitSide).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalled()
  })

  it('stands with playing and converting, which also make something of the file', () => {
    renderMenu({ onSplitSide: vi.fn() })
    const ids = shownIds()
    expect(ids.indexOf('track-menu-split-side')).toBe(ids.indexOf('track-menu-convert') + 1)
  })

  // One recording at a time, and never a file that would lose quality being cut.
  it('is not there for several tracks nor for a lossy file', () => {
    renderMenu({ onSplitSide: vi.fn(), multi: true })
    expect(screen.queryByTestId('track-menu-split-side')).toBeNull()
    cleanup()
    renderMenu({ onSplitSide: vi.fn(), track: { ...track, inputPath: '/m/Side A.mp3' } })
    expect(screen.queryByTestId('track-menu-split-side')).toBeNull()
  })
})

describe('TrackContextMenu Prepare', () => {
  const playlist = {
    targets: [],
    openName: null,
    canInsertSeparator: false,
    onAddTo: vi.fn(),
  }

  it.each([false, true])(
    'puts Add to Prepare right above Add to playlist, with its key (multi %s)',
    (multi) => {
      const onPick = vi.fn()
      const { onClose } = renderMenu({
        multi,
        playlist,
        prepare: { inside: false, shortcut: 'P', onPick },
      })
      const ids = shownIds()
      expect(ids.indexOf('track-menu-prepare')).toBe(ids.indexOf('track-menu-add-to') - 1)
      expect(screen.getByTestId('track-menu-prepare-label')).toHaveTextContent(
        i18n.t('commands.addToPrepare'),
      )
      expect(screen.getByTestId('track-menu-prepare-key')).toHaveTextContent('P')
      fireEvent.click(screen.getByTestId('track-menu-prepare'))
      expect(onPick).toHaveBeenCalledOnce()
      expect(onClose).toHaveBeenCalled()
    },
  )

  it('has no Prepare entry where the view has no program', () => {
    renderMenu({ playlist })
    expect(screen.queryByTestId('track-menu-prepare')).toBeNull()
  })

  it('does not offer to add a track that Prepare is showing', () => {
    renderMenu({ playlist, prepare: { inside: true, shortcut: 'P', onPick: vi.fn() } })
    expect(screen.queryByTestId('track-menu-prepare-key')).toBeNull()
  })

  it('says Remove from Prepare inside it, once and with no key', () => {
    const onPick = vi.fn()
    renderMenu({ playlist, prepare: { inside: true, shortcut: 'P', onPick } })
    expect(screen.getByTestId('track-menu-prepare-label')).toHaveTextContent(
      i18n.t('sources.menu.removeFromPrepare'),
    )
    expect(screen.queryByTestId('track-menu-prepare-key')).toBeNull()
    expect(screen.queryByTestId('track-menu-remove')).toBeNull()
    fireEvent.click(screen.getByTestId('track-menu-prepare'))
    expect(onPick).toHaveBeenCalledOnce()
  })
})
