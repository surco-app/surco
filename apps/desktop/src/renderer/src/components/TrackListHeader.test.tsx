// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import {
  DEFAULT_COLUMNS,
  fitWidth,
  gridTemplate,
  MENU_GROUPS,
  type PlayerColumnId,
  toggleColumn,
} from '../lib/playerColumns'
import type { TitleRow } from '../lib/titleMarks'
import { EMPTY_FILTER, initialSortDir, type TrackSort } from '../lib/triage'
import type { TrackItem } from '../types'
import { TrackListHeader } from './TrackListHeader'

afterEach(cleanup)

const track = { id: 't1' } as TrackItem

let changeHeader: (extra: Partial<Parameters<typeof TrackListHeader>[0]>) => void = () => {}

function renderHeader(over: Partial<Parameters<typeof TrackListHeader>[0]> = {}) {
  const handlers = {
    onAdd: vi.fn(),
    onSelectAllTracks: vi.fn(),
    scrollToSelected: vi.fn(),
    onFillAll: vi.fn(),
    onFindReplace: vi.fn(),
    onReviewList: vi.fn(),
    onClearAll: vi.fn(),
    onRemoveSelected: vi.fn(),
    onTrashSelected: vi.fn(),
    onTrashSuspects: vi.fn(),
    onToggleWaves: vi.fn(),
    onTogglePositions: vi.fn(),
    onToggleSidebar: vi.fn(),
    onOpenLocation: vi.fn(),
    onFocusList: vi.fn(),
    onColumnsChange: vi.fn(),
    holdSort: vi.fn(),
    restoreHeldSort: vi.fn(),
  }
  const element = (extra: Partial<Parameters<typeof TrackListHeader>[0]>) => (
    <TrackListHeader
      tr={i18n.t}
      hintFor={() => ''}
      search=""
      setSearch={() => {}}
      trackSearchRef={createRef()}
      qualityFilterRef={createRef()}
      filterSelection={EMPTY_FILTER}
      setFilterSelection={() => {}}
      librarySource="appleMusic"
      tab={null}
      qualityTally={{} as never}
      formatTally={[]}
      filterFacets={{ tally: {} as never, formats: {} }}
      sortBy="import"
      setSortBy={() => {}}
      sortDir="asc"
      toggleSortDir={() => {}}
      tracks={[track]}
      headCount={1}
      visibleRows={[track]}
      selectedId="t1"
      selectedIds={['t1']}
      selectedPosition={1}
      canReviewList
      reviewDetail="The 1 track in the list. Changes the file"
      listCommands={() => []}
      showWaves
      showPositions
      showSidebar
      fit={{
        on: true,
        onSwitch: () => {},
        mode: 'auto',
        onMode: () => {},
        following: 'a',
      }}
      columnTexts={() => []}
      titleRows={() => []}
      {...handlers}
      {...over}
      {...extra}
    />
  )
  const view = render(element({}))
  changeHeader = (extra) => view.rerender(element(extra))
  return handlers
}

const openMenu = (): HTMLElement => {
  fireEvent.click(screen.getByTestId('list-actions-more'))
  return screen.getByRole('menu')
}

// A search narrows the list to what the DJ is after; the next thing they want is that row,
// so the keys that finish typing take them there instead of reaching for the mouse or
// tabbing through the field's clear button.
describe('TrackListHeader search keys', () => {
  it('takes the focus to the list on ↓ while the search has text', () => {
    const { onFocusList } = renderHeader({ search: 'fuego' })
    const handled = fireEvent.keyDown(screen.getByTestId('track-search'), { key: 'ArrowDown' })
    expect(onFocusList).toHaveBeenCalledTimes(1)
    expect(handled).toBe(false)
  })

  it('takes the focus to the list on Return while the search has text', () => {
    const { onFocusList } = renderHeader({ search: 'fuego' })
    const handled = fireEvent.keyDown(screen.getByTestId('track-search'), { key: 'Enter' })
    expect(onFocusList).toHaveBeenCalledTimes(1)
    expect(handled).toBe(false)
  })

  it('leaves the Return that confirms an input method composition in the field', () => {
    const { onFocusList } = renderHeader({ search: 'fuego' })
    fireEvent.keyDown(screen.getByTestId('track-search'), { key: 'Enter', isComposing: true })
    expect(onFocusList).not.toHaveBeenCalled()
  })

  // Escape during a composition cancels the candidate; the search and the focus stay.
  it('leaves the Escape that cancels an input method composition in the field', () => {
    const setSearch = vi.fn()
    renderHeader({ search: 'fuego', setSearch })
    const box = screen.getByTestId('track-search')
    box.focus()
    fireEvent.keyDown(box, { key: 'Escape', isComposing: true })
    expect(setSearch).not.toHaveBeenCalled()
    expect(box).toHaveFocus()
  })

  it('stays in the field when the search finds nothing', () => {
    const { onFocusList } = renderHeader({ search: 'zz', visibleRows: [] })
    fireEvent.keyDown(screen.getByTestId('track-search'), { key: 'ArrowDown' })
    fireEvent.keyDown(screen.getByTestId('track-search'), { key: 'Enter' })
    expect(onFocusList).not.toHaveBeenCalled()
  })

  it('stays in the field with an empty search', () => {
    const { onFocusList } = renderHeader()
    fireEvent.keyDown(screen.getByTestId('track-search'), { key: 'ArrowDown' })
    expect(onFocusList).not.toHaveBeenCalled()
  })

  it('leaves ⌘Return to the global process shortcut', () => {
    const { onFocusList } = renderHeader({ search: 'fuego' })
    fireEvent.keyDown(screen.getByTestId('track-search'), { key: 'Enter', metaKey: true })
    expect(onFocusList).not.toHaveBeenCalled()
  })
})

// Files added from a library view land in Tracks, not in the playlist on screen, so the
// list there must not offer them; the Tracks tab keeps its button.
describe('TrackListHeader add files', () => {
  it('offers to add files only in Tracks, not beside a library playlist', () => {
    renderHeader({ tab: 'rekordbox' })
    expect(screen.queryByTestId('add-files')).toBeNull()
    expect(screen.getByTestId('list-actions-more')).toBeInTheDocument()
    cleanup()
    renderHeader({ tab: null })
    expect(screen.getByTestId('add-files')).toBeInTheDocument()
  })
})

describe('TrackListHeader actions row', () => {
  // Select all and remove each have a key (⌘A, ⌫) and a right-click path, and remove sits
  // greyed out until something is selected, so as icons they cost the row the width that
  // pushed the actions onto a second line. Add files keeps its icon: dragging is how most
  // add, but a first-time user has to see the button to find out they can.
  it('keeps the everyday actions one click away as icons and names the occasional list-wide ones in a ⋯ menu', () => {
    renderHeader()
    expect(screen.getByTestId('add-files')).toBeVisible()
    for (const id of [
      'select-all',
      'remove-selected',
      'list-review-open',
      'fill-all',
      'open-find-replace',
      'trash-selected',
      'clear-all',
    ]) {
      expect(screen.queryByTestId(id)).toBeNull()
    }
    const more = screen.getByTestId('list-actions-more')
    expect(more).toHaveAttribute('aria-haspopup', 'menu')
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more).toHaveAccessibleName(i18n.t('header.moreActions'))
  })

  it('lists the menu items in order, each named by its action', () => {
    renderHeader()
    const menu = openMenu()
    expect(screen.getByTestId('list-actions-more')).toHaveAttribute('aria-expanded', 'true')
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((el) => el.dataset.testid),
    ).toEqual([
      'select-all',
      'list-review-open',
      'fill-all',
      'open-find-replace',
      'remove-selected',
      'trash-selected',
      'clear-all',
    ])
    expect(within(menu).getByTestId('select-all')).toHaveTextContent(i18n.t('header.selectAll'))
    expect(within(menu).getByTestId('remove-selected')).toHaveTextContent(
      i18n.t('trackList.context.remove'),
    )
    expect(within(menu).getByTestId('list-review-open')).toHaveTextContent(
      i18n.t('header.menu.review'),
    )
    expect(within(menu).getByTestId('fill-all')).toHaveTextContent(i18n.t('header.menu.fill'))
    expect(within(menu).getByTestId('open-find-replace')).toHaveTextContent(
      i18n.t('header.menu.findReplace'),
    )
    expect(within(menu).getByTestId('trash-selected')).toHaveTextContent(
      i18n.t('header.menu.trash'),
    )
    expect(within(menu).getByTestId('clear-all')).toHaveTextContent(i18n.t('header.menu.clear'))
  })

  // Numbering, trimming, renaming and the exports lived only in ⌘K: whoever never opened
  // the palette never learned they existed. The menu lists them from the same registry, so
  // a command greys here exactly when it greys in the palette.
  it('lists the palette-only list tools between the edits and the destructive items', () => {
    const run = vi.fn()
    const command = (id: string, enabled = true) => ({
      id,
      title: `title ${id}`,
      enabled,
      group: 'tags' as const,
      run,
    })
    renderHeader({
      listCommands: () => [
        command('number-tracks'),
        command('strip-numbering', false),
        command('export'),
      ],
    })
    const menu = openMenu()
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((el) => el.dataset.testid),
    ).toEqual([
      'select-all',
      'list-review-open',
      'fill-all',
      'open-find-replace',
      'list-command-number-tracks',
      'list-command-strip-numbering',
      'list-command-export',
      'remove-selected',
      'trash-selected',
      'clear-all',
    ])
    expect(within(menu).getByTestId('list-command-number-tracks')).toHaveTextContent(
      'title number-tracks',
    )
    expect(within(menu).getByTestId('list-command-strip-numbering')).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    fireEvent.click(within(menu).getByTestId('list-command-export'))
    expect(run).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('marks clearing the list as destructive, since it is the one item that throws work away', () => {
    renderHeader()
    openMenu()
    expect(screen.getByTestId('clear-all')).toHaveAttribute('data-destructive', 'true')
    expect(screen.getByTestId('trash-selected')).toHaveAttribute('data-destructive', 'true')
    expect(screen.getByTestId('fill-all')).toHaveAttribute('data-destructive', 'false')
    expect(screen.getByTestId('remove-selected')).toHaveAttribute('data-destructive', 'false')
  })

  it.each([
    ['select-all', 'onSelectAllTracks'],
    ['remove-selected', 'onRemoveSelected'],
    ['list-review-open', 'onReviewList'],
    ['fill-all', 'onFillAll'],
    ['open-find-replace', 'onFindReplace'],
    ['trash-selected', 'onTrashSelected'],
    ['clear-all', 'onClearAll'],
  ] as const)('runs %s from the menu and closes it', (id, handler) => {
    const handlers = renderHeader()
    openMenu()
    fireEvent.click(screen.getByTestId(id))
    expect(handlers[handler]).toHaveBeenCalledTimes(1)
    for (const other of Object.keys(handlers) as (keyof typeof handlers)[]) {
      if (other !== handler) expect(handlers[other]).not.toHaveBeenCalled()
    }
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('shows the review disabled, never hidden, so a blocked action still reads as available later', () => {
    const handlers = renderHeader({ canReviewList: false })
    openMenu()
    const review = screen.getByTestId('list-review-open')
    expect(review).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(review)
    expect(handlers.onReviewList).not.toHaveBeenCalled()
    expect(screen.getByTestId('fill-all')).not.toHaveAttribute('aria-disabled')
  })

  it('keeps the trash item in the menu disabled while nothing is selected', () => {
    renderHeader({ selectedId: null, selectedIds: [] })
    openMenu()
    expect(screen.getByTestId('trash-selected')).toHaveAttribute('aria-disabled', 'true')
  })

  // Like a macOS menu, the arrows stop on the greyed trash so a keyboard user finds it, but
  // picking it, by Enter or by a click, trashes nothing and leaves the menu open.
  it('stops the arrows on the trash while nothing is selected, which does nothing when picked', () => {
    const handlers = renderHeader({ selectedId: null, selectedIds: [] })
    openMenu()
    const menu = screen.getByRole('menu')
    const trash = screen.getByTestId('trash-selected')
    screen.getByTestId('remove-selected').focus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(trash).toHaveFocus()
    // jsdom does not turn Enter into a click: this checks no menu key handler acts, and the click below is what guards activation.
    fireEvent.keyDown(trash, { key: 'Enter' })
    fireEvent.click(trash)
    expect(handlers.onTrashSelected).not.toHaveBeenCalled()
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('clear-all')).toHaveFocus()
  })

  it('offers the neutral remove-from-list item, never the red trash, so removing cannot delete files', () => {
    const handlers = renderHeader()
    openMenu()
    const remove = screen.getByTestId('remove-selected')
    expect(remove).toHaveAccessibleName(i18n.t('trackList.context.remove'))
    expect(remove).toHaveAttribute('data-destructive', 'false')
    fireEvent.click(remove)
    expect(handlers.onRemoveSelected).toHaveBeenCalledTimes(1)
    expect(handlers.onTrashSelected).not.toHaveBeenCalled()
  })

  it('disables remove-from-list while nothing is selected', () => {
    const handlers = renderHeader({ selectedId: null, selectedIds: [] })
    openMenu()
    const remove = screen.getByTestId('remove-selected')
    expect(remove).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(remove)
    expect(handlers.onRemoveSelected).not.toHaveBeenCalled()
  })

  it('walks the items with the arrow keys, stopping on a disabled one', () => {
    renderHeader({ canReviewList: false })
    const menu = openMenu()
    expect(screen.getByTestId('select-all')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('list-review-open')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('fill-all')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('open-find-replace')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('remove-selected')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('trash-selected')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('clear-all')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('select-all')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowUp' })
    expect(screen.getByTestId('clear-all')).toHaveFocus()
  })

  it('opens onto its first item, select all, which is always enabled', () => {
    renderHeader()
    openMenu()
    expect(screen.getByTestId('select-all')).toHaveFocus()
  })

  it('closes on Escape and returns the focus to the ⋯ button', () => {
    const handlers = renderHeader()
    const menu = openMenu()
    fireEvent.keyDown(menu, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    const more = screen.getByTestId('list-actions-more')
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more).toHaveFocus()
    expect(handlers.onClearAll).not.toHaveBeenCalled()
  })

  it('keeps the Escape that closes the menu from also clearing the selection through the window handler', () => {
    renderHeader()
    const menu = openMenu()
    const onWindowKey = vi.fn()
    window.addEventListener('keydown', onWindowKey)
    fireEvent.keyDown(menu, { key: 'Escape' })
    window.removeEventListener('keydown', onWindowKey)
    expect(onWindowKey).not.toHaveBeenCalled()
  })

  it('closes when the ⋯ button is pressed again or a click lands outside', () => {
    renderHeader()
    openMenu()
    fireEvent.click(screen.getByTestId('list-actions-more'))
    expect(screen.queryByRole('menu')).toBeNull()
    openMenu()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  // The same words now review a list, a rekordbox playlist or Apple Music; the second line
  // is what tells the user which, and that Apple Music, not a file, is what changes.
  it('says under Review metadata what it will touch, as its description', () => {
    renderHeader({ reviewDetail: 'The 70 tracks in “Factory”. Changes the files' })
    const menu = openMenu()
    const item = within(menu).getByTestId('list-review-open')
    expect(item).toHaveAccessibleName(i18n.t('header.menu.review'))
    expect(item).toHaveAccessibleDescription('The 70 tracks in “Factory”. Changes the files')
    expect(within(menu).getByTestId('list-review-open-detail')).toHaveTextContent(
      'The 70 tracks in “Factory”. Changes the files',
    )
  })

  it('offers duplicates right after the review only when an Apple Music playlist gives them', () => {
    const onShow = vi.fn()
    renderHeader({ duplicates: { detail: 'From “2K” across your whole Music library', onShow } })
    const menu = openMenu()
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((el) => el.dataset.testid),
    ).toEqual([
      'select-all',
      'list-review-open',
      'music-duplicates-open',
      'fill-all',
      'open-find-replace',
      'remove-selected',
      'trash-selected',
      'clear-all',
    ])
    const item = within(menu).getByTestId('music-duplicates-open')
    expect(item).toHaveAccessibleName(i18n.t('header.menu.showDuplicates'))
    expect(within(menu).getByTestId('music-duplicates-open-detail')).toHaveTextContent(
      'From “2K” across your whole Music library',
    )
    fireEvent.click(item)
    expect(onShow).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  // The duplicates review holds its writes like the metadata one, so it waits with it.
  it('holds Show duplicates with the review while the review cannot open', () => {
    renderHeader({
      canReviewList: false,
      duplicates: { detail: '“2K” has no tracks to review', onShow: vi.fn() },
    })
    const menu = openMenu()
    expect(within(menu).getByTestId('list-review-open')).toHaveAttribute('aria-disabled', 'true')
    expect(within(menu).getByTestId('music-duplicates-open')).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })
})

// The header is sticky with a layer of its own, to stay over the rows it scrolls past. A
// menu left inside it is trapped in that layer: with the player open its close button sat
// above the filter menu's backdrop and took the click meant to close the menu, and a short
// window cut the filter menu's last rows off behind the player. Every menu leaves it.
describe('TrackListHeader menus', () => {
  it('opens the sort menu outside the header', () => {
    renderHeader()
    fireEvent.click(screen.getByTestId('track-sort'))
    const header = screen.getByTestId('track-list-header')
    expect(header).not.toContainElement(screen.getByTestId('track-sort-listbox'))
    expect(header).not.toContainElement(screen.getByTestId('track-sort-backdrop'))
  })

  it('opens the filter menu outside the header', () => {
    renderHeader()
    fireEvent.click(screen.getByTestId('quality-filter-trigger'))
    const header = screen.getByTestId('track-list-header')
    expect(header).not.toContainElement(screen.getByTestId('quality-filter-menu'))
    expect(header).not.toContainElement(screen.getByTestId('quality-filter-backdrop'))
  })

  it('opens the more-actions menu outside the header', () => {
    renderHeader()
    fireEvent.click(screen.getByTestId('list-actions-more'))
    expect(screen.getByTestId('track-list-header')).not.toContainElement(screen.getByRole('menu'))
  })

  // The menu closes on a press outside it. Out of the header it is no longer inside the
  // wrapper that test looks in, and a real click starts with a press: the item would close
  // the menu before its click could run.
  it('runs an action pressed in the portaled menu', () => {
    const handlers = renderHeader()
    fireEvent.click(screen.getByTestId('list-actions-more'))
    fireEvent.mouseDown(screen.getByTestId('fill-all'))
    fireEvent.click(screen.getByTestId('fill-all'))
    expect(handlers.onFillAll).toHaveBeenCalledTimes(1)
  })
})

describe('TrackListHeader layout', () => {
  // The filters in use read under the toolbar across the header's full width, so a long
  // label never squeezes the filter trigger and the sort beside it.
  it('lists the filters in use under the toolbar, inside the sticky header', () => {
    renderHeader({ filterSelection: { ...EMPTY_FILTER, quality: 'good', format: 'WAV' } })
    const strip = screen.getByTestId('active-filters')
    expect(screen.getByTestId('track-list-header')).toContainElement(strip)
    expect(screen.getByTestId('track-list-toolbar')).not.toContainElement(strip)
  })

  // Moved off the row, select all and remove are only discoverable by their keys if the
  // menu shows them, the way the icons' tooltips did.
  it('shows the keys for select all and remove beside them in the menu', () => {
    renderHeader({ hintFor: (id) => `key:${id}` })
    const menu = openMenu()
    expect(within(menu).getByTestId('select-all')).toHaveTextContent('key:select-all')
    expect(within(menu).getByTestId('remove-selected')).toHaveTextContent('key:remove')
  })

  it('keeps the list actions on the filter and sort row so the header spends one line, not two, above the tracks', () => {
    renderHeader()
    const row = screen.getByTestId('track-list-toolbar')
    for (const id of ['add-files', 'quality-filter', 'track-sort', 'list-actions-more']) {
      expect(row).toContainElement(screen.getByTestId(id))
    }
  })

  it('puts what changes the view before what acts on the tracks, and breaks the row only between the two', () => {
    renderHeader({
      viewAction: <span data-testid="view-action" />,
      listAction: <span data-testid="list-action" />,
    })
    const row = screen.getByTestId('track-list-toolbar')
    const order = [
      'quality-filter-trigger',
      'track-sort',
      'track-sort-direction',
      'view-action',
      'track-position',
      'add-files',
      'list-action',
      'list-actions-more',
    ].map((id) => within(row).getByTestId(id))
    for (let i = 1; i < order.length; i++) {
      expect(
        order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
    const actions = screen.getByTestId('add-files').parentElement as HTMLElement
    expect(actions.parentElement).toBe(row)
    for (const id of ['list-action', 'list-actions-more']) {
      expect(actions).toContainElement(screen.getByTestId(id))
    }
    expect(actions).not.toContainElement(screen.getByTestId('track-position'))
  })

  it('still says which filter is on once a narrow panel leaves the filter as an icon', () => {
    renderHeader()
    const filter = screen.getByTestId('quality-filter-trigger')
    expect(filter).toHaveAccessibleName(/All/)
    expect(within(filter).getByText('All')).toBeInTheDocument()
  })

  it('still says which sort is on once a narrow panel leaves the sort as an icon', () => {
    renderHeader()
    const sort = screen.getByTestId('track-sort')
    expect(sort).toHaveAccessibleName(
      `${i18n.t('sidebar.sort.label')}: ${i18n.t('sidebar.sort.import')}`,
    )
    expect(within(sort).getByText(i18n.t('sidebar.sort.import'))).toBeInTheDocument()
  })

  it('sorts by album, the order a library of whole releases is browsed in', () => {
    const setSortBy = vi.fn()
    renderHeader({ setSortBy })
    fireEvent.click(screen.getByTestId('track-sort'))
    fireEvent.click(screen.getByTestId('track-sort-option-album'))
    expect(setSortBy).toHaveBeenCalledWith('album')
  })

  it('offers loudness as a sort, named Loudness, so a set can be built from the quietest to the hottest master', () => {
    const setSortBy = vi.fn()
    renderHeader({ setSortBy })
    fireEvent.click(screen.getByTestId('track-sort'))
    expect(screen.getByTestId('track-sort-option-loudness')).toHaveTextContent('Loudness')
    fireEvent.click(screen.getByTestId('track-sort-option-loudness'))
    expect(setSortBy).toHaveBeenCalledWith('loudness')
  })

  it('sorts by date added where the list has dates, and says it cannot where it has none', () => {
    const setSortBy = vi.fn()
    renderHeader({ setSortBy, hasAddedDates: true })
    fireEvent.click(screen.getByTestId('track-sort'))
    fireEvent.click(screen.getByTestId('track-sort-option-dateAdded'))
    expect(setSortBy).toHaveBeenCalledWith('dateAdded')
    cleanup()
    renderHeader({ setSortBy: vi.fn() })
    fireEvent.click(screen.getByTestId('track-sort'))
    expect(screen.getByTestId('track-sort-option-dateAdded')).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  // Without a single play the sort would leave the list as it was, so the option says beforehand
  // that there is nothing to rank by.
  it('sorts by plays where the list has them, and says it cannot where it has none', () => {
    const setSortBy = vi.fn()
    renderHeader({ setSortBy, hasPlays: true })
    fireEvent.click(screen.getByTestId('track-sort'))
    fireEvent.click(screen.getByTestId('track-sort-option-plays'))
    expect(setSortBy).toHaveBeenCalledWith('plays')
    cleanup()
    renderHeader({ setSortBy: vi.fn(), hasAddedDates: true })
    fireEvent.click(screen.getByTestId('track-sort'))
    expect(screen.getByTestId('track-sort-option-plays')).toHaveAttribute('aria-disabled', 'true')
  })

  // The stars are read like any rating column, so they sort the list too.
  it('sorts the list by stars', () => {
    const setSortBy = vi.fn()
    renderHeader({ setSortBy })
    fireEvent.click(screen.getByTestId('track-sort'))
    fireEvent.click(screen.getByRole('option', { name: 'Stars' }))
    expect(setSortBy).toHaveBeenCalledWith('rating')
  })

  it('names the sort by its short labels so the trigger fits beside the filter and the actions', () => {
    renderHeader()
    expect(screen.getByTestId('track-sort')).toHaveTextContent(/^Order$/)
  })
})

describe('the header shows an edge only while rows slide under it, so a list at rest has no line cutting it', () => {
  function scrollRoot(): HTMLDivElement {
    const root = document.createElement('div')
    document.body.appendChild(root)
    return root
  }

  it('draws no edge while the list sits at the top', () => {
    renderHeader({ scrollRootRef: { current: scrollRoot() } })
    expect(screen.getByTestId('track-list-header')).toHaveAttribute('data-scrolled', 'false')
  })

  it('raises the edge once rows scroll under the header and drops it back at the top', () => {
    const root = scrollRoot()
    renderHeader({ scrollRootRef: { current: root } })
    const header = screen.getByTestId('track-list-header')

    fireEvent.scroll(root, { target: { scrollTop: 40 } })
    expect(header).toHaveAttribute('data-scrolled', 'true')

    fireEvent.scroll(root, { target: { scrollTop: 0 } })
    expect(header).toHaveAttribute('data-scrolled', 'false')
  })
})

// What the list shows is changed where the list is: a right-click on its header, the way
// Finder's toolbar and Music's column headers take theirs. The tick says the state without
// looking at the rows.
describe('TrackListHeader view menu', () => {
  it('offers to hide the waveforms on a right-click and says they are shown now', () => {
    const { onToggleWaves } = renderHeader()

    fireEvent.contextMenu(screen.getByTestId('track-list-toolbar'))

    const item = screen.getByRole('menuitemcheckbox', { name: i18n.t('view.listWaves') })
    expect(item).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(item)
    expect(onToggleWaves).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menuitemcheckbox')).toBeNull()
  })

  it('offers to hide the playlist numbers and says they are shown now', () => {
    const { onTogglePositions } = renderHeader()

    fireEvent.contextMenu(screen.getByTestId('track-list-toolbar'))

    const item = screen.getByRole('menuitemcheckbox', { name: i18n.t('view.listPositions') })
    expect(item).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(item)
    expect(onTogglePositions).toHaveBeenCalledTimes(1)
  })

  it('leaves the search field its own text menu, so copy and paste still work there', () => {
    renderHeader()
    fireEvent.contextMenu(
      screen.getByTestId('track-search').querySelector('input') ??
        screen.getByTestId('track-search'),
    )
    expect(screen.queryByRole('menuitemcheckbox')).toBeNull()
  })

  it('closes on Escape without changing anything', () => {
    const { onToggleWaves } = renderHeader()
    fireEvent.contextMenu(screen.getByTestId('track-list-toolbar'))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menuitemcheckbox')).toBeNull()
    expect(onToggleWaves).not.toHaveBeenCalled()
  })
})

// With the sidebar hidden nothing on screen says which playlist the rows come from, so the
// header names it; with the sidebar showing, the tree already does.
describe('TrackListHeader location', () => {
  it('names where the rows come from only when it is given', () => {
    renderHeader({ location: 'rekordbox › Friday' })
    expect(screen.getByTestId('track-list-location')).toHaveTextContent('rekordbox › Friday')
    cleanup()
    renderHeader()
    expect(screen.queryByTestId('track-list-location')).toBeNull()
  })

  it('offers the sidebar back from the same right-click, ticked by its state', () => {
    const { onToggleSidebar } = renderHeader({ showSidebar: false })
    fireEvent.contextMenu(screen.getByTestId('track-list-toolbar'))
    const item = screen.getByRole('menuitemcheckbox', { name: i18n.t('view.sidebar') })
    expect(item).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(item)
    expect(onToggleSidebar).toHaveBeenCalledTimes(1)
  })
})

describe('TrackListHeader menu placement', () => {
  const { innerWidth, innerHeight } = window
  afterEach(() => {
    vi.restoreAllMocks()
    window.innerWidth = innerWidth
    window.innerHeight = innerHeight
  })

  // The track column sits right of the source rail, so the ⋯ trigger is far closer to the
  // window's left edge than the menu is wide, and a menu lined up with it ran off the edge.
  it('keeps the ⋯ menu fully inside the window when it is wider than the room left of its trigger', () => {
    window.innerWidth = 1280
    window.innerHeight = 800
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(420)
    renderHeader()
    const more = screen.getByTestId('list-actions-more')
    vi.spyOn(more, 'getBoundingClientRect').mockReturnValue({
      top: 96,
      bottom: 128,
      left: 377,
      right: 409,
      width: 32,
      height: 32,
    } as DOMRect)
    fireEvent.click(more)
    const right = Number.parseFloat(screen.getByRole('menu').style.right)
    expect(1280 - right - 420).toBeGreaterThanOrEqual(8)
  })
})

// In the Apple Music tab a row is its Music entry, so the list menu offers the same one Delete
// as the row's own menu: no list-only removal that leaves the entry, no Trash that leaves Music
// pointing at nothing.
describe('TrackListHeader in the Apple Music tab', () => {
  it('offers one Delete for the selection instead of remove and trash', () => {
    const handlers = renderHeader({ tab: 'appleMusic' })
    openMenu()
    expect(screen.queryByTestId('remove-selected')).toBeNull()
    expect(screen.queryByTestId('trash-selected')).toBeNull()
    const del = screen.getByTestId('delete-selected')
    expect(del).toHaveTextContent(i18n.t('trackList.context.delete'))
    fireEvent.click(del)
    expect(handlers.onTrashSelected).toHaveBeenCalledTimes(1)
    expect(handlers.onRemoveSelected).not.toHaveBeenCalled()
  })

  it('keeps remove and trash apart in any other tab', () => {
    renderHeader({ tab: 'rekordbox' })
    openMenu()
    expect(screen.getByTestId('remove-selected')).toBeInTheDocument()
    expect(screen.getByTestId('trash-selected')).toBeInTheDocument()
    expect(screen.queryByTestId('delete-selected')).toBeNull()
  })
})

// Space or Enter on the list's «…» expects the menu on the next frame: no pop there.
describe('TrackListHeader more menu entrance', () => {
  it('opens without the pop when a key opened it, and with it on a click', () => {
    renderHeader()
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(openMenu()).toHaveAttribute('data-bare', 'true')
    cleanup()
    renderHeader()
    fireEvent.pointerDown(window)
    expect(openMenu()).toHaveAttribute('data-bare', 'false')
  })
})

describe('TrackListHeader best with A', () => {
  // The two one-tap filters against A are gone: nothing narrows the list by A any more, the
  // order carries A's key and tempo instead.
  it('offers no filter against A, loaded or not, in the list or in the player', () => {
    for (const over of [
      {},
      { deckALoaded: true },
      { player: true },
      { player: true, deckALoaded: true },
    ]) {
      renderHeader(over)
      expect(screen.queryByTestId('filter-key-fits')).toBeNull()
      expect(screen.queryByTestId('filter-bpm-near')).toBeNull()
      cleanup()
    }
  })

  // On a 1280 × 800 window under the decks, a line of its own for the chip cost the list its
  // fifth row; the toolbar row has the room.
  it('keeps the Similar to chip on the toolbar row', () => {
    renderHeader({ similar: { title: 'Alpha', onClose: vi.fn() } })
    expect(screen.getByTestId('track-list-toolbar')).toContainElement(
      screen.getByTestId('active-filter-similar'),
    )
    expect(screen.queryByTestId('active-filters')).toBeNull()
    expect(screen.queryByTestId('similar-seed-a')).toBeNull()
  })
})

// Under the decks the list gets the room djay gives it: one header row with the playlist, its
// count, the filters and a small search at the end, and the column names over the rows.
describe('TrackListHeader in the player', () => {
  // The lost tracks are not rows of the list, so the head said "0 tracks" over them.
  it('counts the tracks with no file while those are the ones on show', () => {
    renderHeader({
      player: true,
      name: 'Lost ones',
      headCount: 0,
      lostCount: 3,
      filterSelection: { ...EMPTY_FILTER, attention: 'lostFiles' },
    })
    expect(screen.getByTestId('list-head-title')).toHaveTextContent(
      i18n.t('trackList.headCount', { count: 3, shown: '3' }),
    )
  })

  it('gives no count until the tracks with no file have been looked for', () => {
    renderHeader({
      player: true,
      name: 'Lost ones',
      headCount: 0,
      lostCount: undefined,
      filterSelection: { ...EMPTY_FILTER, attention: 'lostFiles' },
    })
    expect(screen.getByTestId('list-head-title').textContent?.trim()).toBe('Lost ones')
  })

  it('puts the playlist, its count, the filters and the search on one row', () => {
    renderHeader({
      player: true,
      name: 'Recently added',
      headCount: 2,
    })
    const toolbar = screen.getByTestId('track-list-toolbar')
    const head = within(toolbar).getByTestId('list-head-title')
    expect(head).toHaveTextContent('Recently added')
    expect(head).toHaveTextContent(i18n.t('trackList.headCount', { count: 2, shown: '2' }))
    expect(toolbar).toContainElement(screen.getByTestId('track-search'))
    expect(toolbar).toContainElement(screen.getByTestId('fit-reference'))
  })

  // Mixing needs the playlist, which deck it is compared with and the search, nothing else: the
  // filter, the order menu, the counter and the edit menu are for tidying a list, in Lista.
  it('holds only the title, the reference and the search', () => {
    renderHeader({ player: true, name: 'Recently added', selectedIds: ['t1', 't2'] })
    for (const id of [
      'quality-filter-trigger',
      'track-sort',
      'track-sort-direction',
      'track-selected-count',
      'track-position',
      'list-actions-more',
    ])
      expect(screen.queryByTestId(id)).toBeNull()
  })

  // Lista has no column names to click, so an order missing from this menu cannot be picked
  // there at all: a DJ who arranges playlists by genre had to go through the player for it.
  it("offers every order in Lista's menu, Genre included, whichever one is on", () => {
    const options = (sortBy: 'import' | 'genre') => {
      renderHeader({ sortBy })
      fireEvent.click(screen.getByTestId('track-sort'))
      const found = screen
        .getAllByRole('option')
        .map((o) => o.getAttribute('data-testid')?.replace('track-sort-option-', ''))
      cleanup()
      return found
    }
    const all = [
      'import',
      'name',
      'artist',
      'genre',
      'album',
      'duration',
      'format',
      'trackNumber',
      'bpm',
      'key',
      'year',
      'quality',
      'loudness',
      'rating',
      'dateAdded',
      'plays',
    ]
    expect(options('import')).toEqual(all)
    expect(options('genre')).toEqual(all)
  })

  // The player has no filter button to say a filter is on, so even one filter gets its chip:
  // without it the DJ would read a short playlist as the whole one, and the ✕ is the only way to
  // drop it without going back to Lista.
  it('shows a lone filter as a chip in the player row, whose ✕ drops just that filter', () => {
    const setFilterSelection = vi.fn()
    const filters = { ...EMPTY_FILTER, stars: 'stars5', tags: 'noCover' } as typeof EMPTY_FILTER
    renderHeader({
      player: true,
      filterSelection: { ...EMPTY_FILTER, stars: 'stars5' } as typeof EMPTY_FILTER,
      setFilterSelection,
    })
    const row = within(screen.getByTestId('track-list-toolbar')).getByTestId('player-filters')
    expect(within(row).getAllByRole('listitem')).toHaveLength(1)
    fireEvent.click(within(row).getByTestId('active-filter-stars-remove'))
    expect(setFilterSelection).toHaveBeenCalledWith(EMPTY_FILTER)
    cleanup()
    renderHeader({ player: true, filterSelection: filters, setFilterSelection })
    const both = screen.getByTestId('player-filters')
    expect(
      within(both)
        .getAllByRole('listitem')
        .map((chip) => chip.getAttribute('data-testid')),
    ).toEqual(['active-filter-stars', 'active-filter-tags'])
    fireEvent.click(within(both).getByTestId('active-filter-tags-remove'))
    expect(setFilterSelection).toHaveBeenLastCalledWith({ ...filters, tags: null })
    expect(screen.queryByTestId('active-filters')).toBeNull()
  })

  // The title says which playlist, the chips say what narrows it, so both come before the
  // controls; a Similar to list keeps its own chip first, as the list it names comes first.
  it('lays the filter chips after the title or the Similar to chip, before the search', () => {
    const filters = { ...EMPTY_FILTER, stars: 'stars5' } as typeof EMPTY_FILTER
    const order = () =>
      [...screen.getByTestId('track-list-toolbar').children].map((el) =>
        el.getAttribute('data-testid'),
      )
    renderHeader({ player: true, name: 'Saturday', filterSelection: filters })
    const plain = order()
    expect(plain.indexOf('list-head-title')).toBeLessThan(plain.indexOf('player-filters'))
    expect(plain.indexOf('player-filters')).toBeLessThan(plain.indexOf('fit-reference'))
    cleanup()
    renderHeader({
      player: true,
      filterSelection: filters,
      similar: { title: 'Alpha', onClose: vi.fn() },
    })
    const similar = order()
    expect(similar.indexOf('similar-lead')).toBeLessThan(similar.indexOf('player-filters'))
  })

  // With no filter on there is nothing to name, and an empty list would still take a gap.
  it('draws no filter row in the player while no filter is on', () => {
    renderHeader({ player: true })
    expect(screen.queryByTestId('player-filters')).toBeNull()
  })

  // Lista keeps the bar it has: the filter, the order menu with its direction, the counter, the
  // menu and the full-width search, and none of the player's controls.
  it('leaves Lista with its filter, order, counter and menu', () => {
    renderHeader({ name: 'Recently added' })
    for (const id of [
      'quality-filter-trigger',
      'track-sort',
      'track-sort-direction',
      'track-position',
      'list-actions-more',
    ])
      screen.getByTestId(id)
    expect(screen.queryByTestId('fit-reference')).toBeNull()
  })

  // The small search is too narrow for «Rechercher des morceaux»: it says just «search» and
  // keeps the whole name for a screen reader.
  it('gives the small search a short placeholder and its full name', () => {
    renderHeader({ player: true, name: 'Recently added' })
    const search = screen.getByTestId('track-search')
    expect(search).toHaveAttribute('placeholder', i18n.t('sidebar.search.short'))
    expect(search).toHaveAccessibleName(i18n.t('sidebar.search.placeholder'))
  })

  it('names the columns over the rows as buttons, the type column without a name', () => {
    renderHeader({ player: true, name: 'Recently added' })
    const columns = screen.getByTestId('list-columns')
    for (const [id, key] of [
      ['title', 'title'],
      ['artist', 'artist'],
      ['genre', 'genre'],
      ['time', 'time'],
      ['bpm', 'bpm'],
      ['key', 'key'],
      ['fit', 'fit'],
    ]) {
      const column = within(columns).getByTestId(`list-column-${id}`)
      expect(column.tagName).toBe('BUTTON')
      expect(column).toHaveTextContent(i18n.t(`trackList.columns.${key}`))
    }
    expect(within(columns).queryByTestId('list-column-type')).toBeNull()
    expect(columns).not.toHaveTextContent(i18n.t('sidebar.sort.format'))
    expect(columns).not.toHaveTextContent('vs A')
  })

  // A column name sorts by it, the way rekordbox does: the first click picks the column, the
  // second reverses it.
  it('sorts by a column on the first click and reverses it on the second', () => {
    const setSortBy = vi.fn()
    const toggleSortDir = vi.fn()
    renderHeader({ player: true, setSortBy, toggleSortDir })
    fireEvent.click(screen.getByTestId('list-column-bpm'))
    expect(setSortBy).toHaveBeenCalledWith('bpm')
    expect(toggleSortDir).not.toHaveBeenCalled()
    cleanup()
    renderHeader({ player: true, sortBy: 'bpm', sortDir: 'desc', toggleSortDir })
    fireEvent.click(screen.getByTestId('list-column-bpm'))
    expect(toggleSortDir).toHaveBeenCalledTimes(1)
  })

  it('maps each column to its sort', () => {
    const setSortBy = vi.fn()
    renderHeader({ player: true, setSortBy, deckALoaded: true })
    for (const id of ['title', 'artist', 'genre', 'time', 'bpm', 'key', 'fit'])
      fireEvent.click(screen.getByTestId(`list-column-${id}`))
    expect(setSortBy.mock.calls.map(([sort]) => sort)).toEqual([
      'name',
      'artist',
      'genre',
      'duration',
      'bpm',
      'key',
      'fit',
    ])
  })

  // With both decks empty there is nothing to fit against, and a click would throw away the order
  // the DJ has for one that cannot be built: the name is dimmed like Lista's menu option.
  it('dims the Fit column name and ignores its clicks while no deck is loaded', () => {
    const setSortBy = vi.fn()
    const toggleSortDir = vi.fn()
    renderHeader({ player: true, setSortBy, toggleSortDir, sortBy: 'fit' })
    const column = screen.getByTestId('list-column-fit')
    expect(column).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(column)
    expect(setSortBy).not.toHaveBeenCalled()
    expect(toggleSortDir).not.toHaveBeenCalled()
    expect(screen.getByTestId('list-column-bpm')).not.toHaveAttribute('aria-disabled')
  })

  it('lets the Fit column name sort once a deck is loaded', () => {
    const setSortBy = vi.fn()
    renderHeader({ player: true, setSortBy, deckALoaded: true })
    expect(screen.getByTestId('list-column-fit')).not.toHaveAttribute('aria-disabled')
  })

  // Vicent, 07/12: «echo en falta poder ordenar por la posición natural de rekordbox». Once a
  // column sorted the list, nothing in the player went back to the playlist's own order, which
  // is the DJ's set. A «#» over the covers does, as the first column of rekordbox does.
  it('goes back to the order of the playlist from the # over the covers', () => {
    const setSortBy = vi.fn()
    renderHeader({ player: true, sortBy: 'artist', sortDir: 'desc', setSortBy })
    const order = screen.getByTestId('list-column-order')
    expect(order).toHaveTextContent('#')
    expect(order).toHaveAccessibleName('Order')
    expect(order).toHaveAttribute('aria-sort', 'none')
    fireEvent.click(order)
    expect(setSortBy).toHaveBeenCalledWith('import')
  })

  // The playlist's order has one direction: a second click leaves it as it is.
  it('marks the # as the order in use and does not turn it round', () => {
    const setSortBy = vi.fn()
    const toggleSortDir = vi.fn()
    renderHeader({ player: true, sortBy: 'import', sortDir: 'desc', setSortBy, toggleSortDir })
    const order = screen.getByTestId('list-column-order')
    expect(order).toHaveAttribute('aria-sort', 'ascending')
    // No arrow: it would promise a direction to turn round.
    expect(screen.getByTestId('list-column-order-arrow')).toHaveAttribute('data-active', 'false')
    expect(order).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(order)
    expect(toggleSortDir).not.toHaveBeenCalled()
    expect(setSortBy).not.toHaveBeenCalled()
  })

  it('says which column sorts and which way with aria-sort', () => {
    renderHeader({ player: true, sortBy: 'artist', sortDir: 'asc' })
    expect(screen.getByTestId('list-column-artist')).toHaveAttribute('aria-sort', 'ascending')
    expect(screen.getByTestId('list-column-title')).toHaveAttribute('aria-sort', 'none')
    cleanup()
    renderHeader({ player: true, sortBy: 'artist', sortDir: 'desc' })
    expect(screen.getByTestId('list-column-artist')).toHaveAttribute('aria-sort', 'descending')
  })

  // Encaje reads high to low, so best first is the arrow down, even though the order stores it as
  // the ascending one (as stars do).
  it('shows best first on Fit as descending', () => {
    renderHeader({ player: true, sortBy: 'fit', sortDir: 'asc' })
    expect(screen.getByTestId('list-column-fit')).toHaveAttribute('aria-sort', 'descending')
    cleanup()
    renderHeader({ player: true, sortBy: 'fit', sortDir: 'desc' })
    expect(screen.getByTestId('list-column-fit')).toHaveAttribute('aria-sort', 'ascending')
  })

  // The arrow's room is always taken, so a click on a name never moves the names beside it.
  it('keeps the arrow slot in every column, shown only on the active one', () => {
    renderHeader({ player: true, sortBy: 'bpm', sortDir: 'desc' })
    for (const id of ['title', 'artist', 'genre', 'time', 'bpm', 'key', 'fit'])
      expect(screen.getByTestId(`list-column-${id}-arrow`)).toHaveAttribute(
        'data-active',
        String(id === 'bpm'),
      )
  })

  // A number column's name ends on its digits' edge, as the # does: an arrow after it would leave
  // the name hanging 14 px short of the numbers it heads, and closer to the next column's name.
  it('puts the arrow before the name in a right-aligned column and after it in a left-aligned one', () => {
    renderHeader({ player: true })
    const arrowFirst = (id: string) =>
      screen.getByTestId(`list-column-${id}`).firstElementChild ===
      screen.getByTestId(`list-column-${id}-arrow`)
    for (const id of ['time', 'bpm', 'fit']) expect(arrowFirst(id)).toBe(true)
    for (const id of ['title', 'artist', 'genre', 'key']) expect(arrowFirst(id)).toBe(false)
  })

  describe('reference control', () => {
    const fitProps = (
      over: Partial<NonNullable<Parameters<typeof TrackListHeader>[0]['fit']>> = {},
    ) => ({
      on: true,
      onSwitch: vi.fn(),
      mode: 'auto' as const,
      onMode: vi.fn(),
      following: 'a' as const,
      ...over,
    })
    const SEGMENTS = ['off', 'auto', 'a', 'b']

    it('is a radio group named after the reference deck, with Off, Auto, A and B', () => {
      renderHeader({ player: true, fit: fitProps() })
      const group = screen.getByTestId('fit-segments')
      expect(group).toHaveAttribute('role', 'radiogroup')
      expect(group).toHaveAccessibleName(i18n.t('player.fitDeck'))
      expect(screen.getByTestId('fit-reference-off')).toHaveTextContent(i18n.t('player.fitOff'))
      expect(screen.getByTestId('fit-reference-auto')).toHaveTextContent(i18n.t('player.fitAuto'))
      for (const id of SEGMENTS)
        expect(screen.getByTestId(`fit-reference-${id}`)).toHaveAttribute('role', 'radio')
    })

    it('checks the picked mode and fixes the mode on a click', () => {
      const props = fitProps({ mode: 'a' })
      renderHeader({ player: true, fit: props })
      expect(screen.getByTestId('fit-reference-a')).toHaveAttribute('aria-checked', 'true')
      expect(screen.getByTestId('fit-reference-auto')).toHaveAttribute('aria-checked', 'false')
      expect(screen.getByTestId('fit-reference-off')).toHaveAttribute('aria-checked', 'false')
      fireEvent.click(screen.getByTestId('fit-reference-b'))
      expect(props.onMode).toHaveBeenCalledWith('b')
      fireEvent.click(screen.getByTestId('fit-reference-auto'))
      expect(props.onMode).toHaveBeenCalledWith('auto')
      expect(props.onSwitch).not.toHaveBeenCalledWith(false)
    })

    // A radiogroup answers Up and Down like Left and Right, and Home and End jump to the ends.
    // The keys only travel the decks: an arrow that landed on Off would switch Encaje off on the
    // way past and throw away the order the DJ had picked while it was on.
    it('moves the choice over Auto, A and B with the arrow keys, Up and Down too, and Home and End', () => {
      const props = fitProps()
      renderHeader({ player: true, fit: props })
      const press = (id: string, key: string) =>
        fireEvent.keyDown(screen.getByTestId(`fit-reference-${id}`), { key })
      press('auto', 'ArrowDown')
      expect(props.onMode).toHaveBeenLastCalledWith('a')
      press('auto', 'ArrowLeft')
      expect(props.onMode).toHaveBeenLastCalledWith('b')
      press('auto', 'ArrowUp')
      expect(props.onMode).toHaveBeenLastCalledWith('b')
      press('b', 'ArrowRight')
      expect(props.onMode).toHaveBeenLastCalledWith('auto')
      press('a', 'End')
      expect(props.onMode).toHaveBeenLastCalledWith('b')
      press('b', 'Home')
      expect(props.onMode).toHaveBeenLastCalledWith('auto')
      expect(props.onSwitch).not.toHaveBeenCalledWith(false)
    })

    // Off, the first key that moves picks Auto, whichever way it points; Off is left with a
    // click or with Space or Enter on it, never by an arrow.
    it('picks Auto with any arrow, Home or End pressed on Off while off', () => {
      for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home']) {
        const props = fitProps({ on: false })
        renderHeader({ player: true, fit: props })
        fireEvent.keyDown(screen.getByTestId('fit-reference-off'), { key })
        expect(props.onMode).toHaveBeenLastCalledWith('auto')
        expect(props.onSwitch).toHaveBeenLastCalledWith(true)
        cleanup()
      }
      const props = fitProps({ on: false })
      renderHeader({ player: true, fit: props })
      fireEvent.keyDown(screen.getByTestId('fit-reference-off'), { key: 'End' })
      expect(props.onMode).toHaveBeenLastCalledWith('b')
      expect(props.onSwitch).toHaveBeenLastCalledWith(true)
    })

    // With Encaje on, Off is still one Tab away, so a keyboard can reach it without an arrow.
    it('keeps Off in the tab order next to the picked deck while on', () => {
      renderHeader({ player: true, fit: fitProps({ mode: 'a' }) })
      expect(screen.getByTestId('fit-reference-off')).toHaveAttribute('tabindex', '0')
      expect(screen.getByTestId('fit-reference-a')).toHaveAttribute('tabindex', '0')
      expect(screen.getByTestId('fit-reference-auto')).toHaveAttribute('tabindex', '-1')
      expect(screen.getByTestId('fit-reference-b')).toHaveAttribute('tabindex', '-1')
    })

    // In Auto the list follows the master, which changes under the DJ's hands: a line under the
    // letter says which deck it is now. Off, nothing follows anything.
    it('marks the deck Auto follows, only in Auto and only while on', () => {
      renderHeader({ player: true, fit: fitProps({ following: 'b' }) })
      expect(screen.getByTestId('fit-reference-b')).toHaveAttribute('data-following', 'true')
      expect(screen.getByTestId('fit-reference-a')).not.toHaveAttribute('data-following')
      cleanup()
      renderHeader({ player: true, fit: fitProps({ mode: 'b', following: 'b' }) })
      expect(screen.getByTestId('fit-reference-b')).not.toHaveAttribute('data-following')
      cleanup()
      renderHeader({ player: true, fit: fitProps({ on: false }) })
      expect(screen.getByTestId('fit-reference-a')).not.toHaveAttribute('data-following')
      expect(screen.getByTestId('fit-reference-a').querySelector('[aria-hidden]')).toBeNull()
    })

    // Nothing changes size when the first track lands on a deck: the control is there from the
    // start and takes clicks and keys, so the DJ can pick B before loading it. A dimmed segment
    // read as dead, and DJs did not find how to turn Encaje on, so nothing dims for want of a deck.
    it('stays in place, undimmed, and still takes picks, with no deck loaded', () => {
      const props = fitProps({ following: null })
      renderHeader({ player: true, fit: props })
      expect(screen.getByTestId('fit-reference')).not.toHaveAttribute('data-idle')
      expect(screen.getByTestId('fit-segments')).not.toHaveAttribute('data-idle')
      fireEvent.click(screen.getByTestId('fit-reference-b'))
      expect(props.onMode).toHaveBeenCalledWith('b')
      fireEvent.keyDown(screen.getByTestId('fit-reference-auto'), { key: 'ArrowRight' })
      expect(props.onMode).toHaveBeenCalledWith('a')
    })

    // Fit with is the words before the choice, not a second control: a screen reader lists one
    // group, named after the reference deck.
    it('says Fit with as plain words before the group, not as a button', () => {
      renderHeader({ player: true, fit: fitProps() })
      expect(screen.getByTestId('fit-reference')).toHaveTextContent(i18n.t('player.fitWith'))
      expect(screen.queryByRole('button', { name: i18n.t('player.fitWith') })).toBeNull()
      expect(screen.getByTestId('fit-segments')).toHaveAccessibleName(i18n.t('player.fitDeck'))
      expect(i18n.t('player.fitDeck')).not.toBe(i18n.t('player.fitWith'))
    })

    // Encaje is the DJ's to turn on, so a numbered playlist never reshuffles by a load: off is
    // Off checked, and Off is the one segment that switches it off.
    it('checks Off while Encaje is off and switches it off when Off is picked', () => {
      renderHeader({ player: true, fit: fitProps({ on: false }) })
      expect(screen.getByTestId('fit-reference-off')).toHaveAttribute('aria-checked', 'true')
      for (const id of ['auto', 'a', 'b'])
        expect(screen.getByTestId(`fit-reference-${id}`)).toHaveAttribute('aria-checked', 'false')
      cleanup()
      const props = fitProps()
      renderHeader({ player: true, fit: props })
      expect(screen.getByTestId('fit-reference-off')).toHaveAttribute('aria-checked', 'false')
      fireEvent.click(screen.getByTestId('fit-reference-off'))
      expect(props.onSwitch).toHaveBeenCalledWith(false)
      expect(props.onMode).not.toHaveBeenCalled()
    })

    // The old switch made DJs look for the way in: picking a deck while off is the way in, with
    // that deck, the same as switching on and then picking it.
    it('switches Encaje on with the picked deck when one is picked while off', () => {
      const props = fitProps({ on: false })
      renderHeader({ player: true, fit: props })
      fireEvent.click(screen.getByTestId('fit-reference-a'))
      expect(props.onMode).toHaveBeenLastCalledWith('a')
      expect(props.onSwitch).toHaveBeenLastCalledWith(true)
      fireEvent.keyDown(screen.getByTestId('fit-reference-off'), { key: 'ArrowRight' })
      expect(props.onMode).toHaveBeenLastCalledWith('auto')
      expect(props.onSwitch).toHaveBeenLastCalledWith(true)
    })

    // The segments looked dead while off and DJs did not know they could pick one: no segment
    // and not the group is ever marked unavailable, off or on, with decks or without.
    it('marks nothing unavailable, off or on, with or without a deck', () => {
      for (const over of [
        { on: false },
        { on: true },
        { on: false, following: null },
        { on: true, following: null },
      ]) {
        renderHeader({ player: true, fit: fitProps(over) })
        expect(screen.getByTestId('fit-segments')).not.toHaveAttribute('aria-disabled')
        for (const id of SEGMENTS)
          expect(screen.getByTestId(`fit-reference-${id}`)).not.toHaveAttribute('aria-disabled')
        cleanup()
      }
    })

    it('dims the Encaje column name and makes it inert while off, even with a deck loaded', () => {
      const setSortBy = vi.fn()
      renderHeader({
        player: true,
        setSortBy,
        deckALoaded: true,
        fit: fitProps({ on: false }),
      })
      const name = screen.getByTestId('list-column-fit')
      expect(name).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(name)
      expect(setSortBy).not.toHaveBeenCalled()
    })

    it('draws no control in Lista', () => {
      renderHeader({ fit: fitProps() })
      expect(screen.queryByTestId('fit-reference')).toBeNull()
    })
  })

  // Similar to names the list with its chip, which takes the title place on the one row.
  it('lets the Similar to chip take the title place on the one row', () => {
    renderHeader({
      player: true,
      name: 'Recently added',
      similar: { title: 'Parecidas a Alpha', onClose: vi.fn() },
    })
    const toolbar = screen.getByTestId('track-list-toolbar')
    for (const id of ['active-filter-similar', 'track-search', 'fit-reference'])
      expect(toolbar).toContainElement(screen.getByTestId(id))
    expect(screen.queryByTestId('list-head-title')).toBeNull()
  })

  // Lista keeps its full-width search over the toolbar and draws no column names.
  it('leaves Lista with its search row and no columns', () => {
    renderHeader({ name: 'Recently added' })
    expect(screen.getByTestId('track-list-toolbar')).not.toContainElement(
      screen.getByTestId('track-search'),
    )
    expect(screen.queryByTestId('list-head-title')).toBeNull()
    expect(screen.queryByTestId('list-columns')).toBeNull()
  })
})

// Renumbering writes the order on screen into the playlist, so it sits where rekordbox puts it,
// on the «#» that names that order, and works whether or not that order is the one in use.
// In Lista the sort menu is where a DJ is when the order is the one wanted, so Renumerar sits
// at its foot: hidden in the Player's # menu alone, nobody found it.
describe('TrackListHeader Renumerar in the Lista sort menu', () => {
  it('writes the order on screen into the playlist instead of sorting', () => {
    const onRun = vi.fn()
    const setSortBy = vi.fn()
    renderHeader({ sortBy: 'year', setSortBy, renumber: { reason: null, onRun } })
    fireEvent.click(screen.getByTestId('track-sort'))
    const item = screen.getByTestId('track-sort-option-renumber')
    expect(item).toHaveTextContent(i18n.t('trackList.renumber.label'))
    fireEvent.click(item)
    expect(onRun).toHaveBeenCalledTimes(1)
    expect(setSortBy).not.toHaveBeenCalled()
  })

  it('stays dimmed with its reason, and a click on it writes nothing', () => {
    const onRun = vi.fn()
    const setSortBy = vi.fn()
    renderHeader({ sortBy: 'year', setSortBy, renumber: { reason: 'search', onRun } })
    fireEvent.click(screen.getByTestId('track-sort'))
    const item = screen.getByTestId('track-sort-option-renumber')
    expect(item).toHaveAttribute('aria-disabled', 'true')
    expect(item).toHaveTextContent(i18n.t('trackList.renumber.search'))
    fireEvent.click(item)
    expect(onRun).not.toHaveBeenCalled()
    expect(setSortBy).not.toHaveBeenCalled()
  })

  it('is not offered outside a playlist', () => {
    renderHeader({ sortBy: 'year' })
    fireEvent.click(screen.getByTestId('track-sort'))
    expect(screen.queryByTestId('track-sort-option-renumber')).toBeNull()
  })
})

describe('TrackListHeader renumber menu', () => {
  const ready = { reason: null, onRun: vi.fn() } as const
  const order = () => screen.getByTestId('list-column-order')

  it('opens on a right click of the # and runs Renumerar', () => {
    const onRun = vi.fn()
    renderHeader({ player: true, sortBy: 'name', renumber: { reason: null, onRun } })
    fireEvent.contextMenu(order())
    const menu = screen.getByTestId('list-column-order-menu')
    expect(menu).toHaveAttribute('role', 'menu')
    expect(screen.queryByTestId('view-menu')).toBeNull()
    fireEvent.click(within(menu).getByTestId('renumber'))
    expect(onRun).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('list-column-order-menu')).toBeNull()
  })

  it.each([
    ['Shift+F10', { key: 'F10', shiftKey: true }],
    ['the menu key', { key: 'ContextMenu' }],
  ])('opens from the keyboard with %s', (_name, key) => {
    renderHeader({ player: true, sortBy: 'name', renumber: ready })
    order().focus()
    fireEvent.keyDown(order(), key)
    expect(screen.getByTestId('list-column-order-menu')).toBeInTheDocument()
  })

  // A ring drawn after a mouse click on a name reads as a stray selection; the keyboard keeps it
  // because that user needs to see where the focus went.
  it.each([
    ['a right click', false],
    ['the menu key', true],
  ])('returns the focus to the name %s with the ring only for the keyboard', (_n, keyboard) => {
    renderHeader({ player: true, sortBy: 'name' })
    const title = screen.getByTestId('list-column-title')
    title.focus()
    if (keyboard) fireEvent.keyDown(title, { key: 'ContextMenu' })
    else fireEvent.contextMenu(title)
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    fireEvent.keyDown(screen.getByTestId('view-menu'), { key: 'Escape' })
    const back = focus.mock.contexts.indexOf(title)
    expect(focus.mock.calls[back]).toEqual(keyboard ? [] : [{ focusVisible: false }])
    focus.mockRestore()
  })

  it('closes on Escape and gives the focus back to the #', () => {
    renderHeader({ player: true, renumber: ready })
    order().focus()
    fireEvent.keyDown(order(), { key: 'ContextMenu' })
    fireEvent.keyDown(screen.getByTestId('renumber'), { key: 'Escape' })
    expect(screen.queryByTestId('list-column-order-menu')).toBeNull()
    expect(order()).toHaveFocus()
  })

  it("stays available, dimmed with its reason, when the order is already the playlist's own", () => {
    const onRun = vi.fn()
    renderHeader({ player: true, renumber: { reason: 'inOrder', onRun } })
    fireEvent.contextMenu(order())
    const item = screen.getByTestId('renumber')
    expect(item).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('renumber-detail')).toHaveTextContent(
      i18n.t('trackList.renumber.inOrder'),
    )
    fireEvent.click(item)
    expect(onRun).not.toHaveBeenCalled()
  })

  it.each([
    ['search', 'trackList.renumber.search'],
    ['locked', 'trackList.renumber.locked'],
  ] as const)('says why it cannot run when the reason is %s', (reason, key) => {
    renderHeader({ player: true, sortBy: 'name', renumber: { reason, onRun: vi.fn() } })
    fireEvent.contextMenu(order())
    expect(screen.getByTestId('renumber')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('renumber-detail')).toHaveTextContent(i18n.t(key))
  })

  it('names the item Renumerar', () => {
    renderHeader({ player: true, renumber: ready })
    fireEvent.contextMenu(order())
    expect(screen.getByRole('menuitem', { name: i18n.t('trackList.renumber.label') })).toBe(
      screen.getByTestId('renumber'),
    )
  })

  // The position of the menu is state of the header: left behind when the action goes away, the
  // menu came back by itself on return and took the focus.
  it.each([
    ['the action is gone', { renumber: undefined }],
    ['the player is left', { player: false }],
  ])('does not come back by itself after %s', (_name, gone) => {
    renderHeader({ player: true, renumber: ready })
    fireEvent.contextMenu(order())
    expect(screen.getByTestId('list-column-order-menu')).toBeInTheDocument()
    changeHeader(gone)
    expect(screen.queryByTestId('list-column-order-menu')).toBeNull()
    changeHeader({ player: true, renumber: ready })
    expect(screen.queryByTestId('list-column-order-menu')).toBeNull()
  })

  it('keeps the # inert as the order in use while it opens the menu', () => {
    const setSortBy = vi.fn()
    renderHeader({ player: true, setSortBy, renumber: ready })
    fireEvent.click(order())
    expect(setSortBy).not.toHaveBeenCalled()
    expect(order()).toHaveAttribute('aria-disabled', 'true')
  })
})

// The numbers under the # are right-aligned against the covers, so the # is too: it names them
// from the same edge. The pixel alignment itself is only checked by eye in a capture.
describe('TrackListHeader # alignment', () => {
  it('right-aligns the # like the figures it heads', () => {
    renderHeader({ player: true })
    expect(screen.getByTestId('list-column-order')).toHaveAttribute('data-align', 'right')
    expect(screen.getByTestId('list-column-title')).toHaveAttribute('data-align', 'left')
  })
})

// A DJ picks what the player's list shows the way rekordbox lets them, from a right click on the
// column names, so the menu lives where the columns are and nowhere else.
describe('TrackListHeader columns menu', () => {
  const columnsMenu = () => screen.getByRole('menu', { name: i18n.t('trackList.columns.menu') })

  it('opens on a right click of a name with every column in rekordbox-like groups', () => {
    renderHeader({ player: true })
    fireEvent.contextMenu(screen.getByTestId('list-column-title'))
    const menu = columnsMenu()
    const items = within(menu).getAllByRole('menuitemcheckbox')
    expect(items.map((i) => i.getAttribute('data-testid'))).toEqual(
      MENU_GROUPS.flat().map((id) => `view-menu-${id}`),
    )
    for (const group of MENU_GROUPS.slice(1))
      expect(screen.getByTestId(`view-menu-${group[0]}`).previousElementSibling?.tagName).toBe('HR')
    for (const item of items) {
      const id = item.getAttribute('data-testid')?.replace('view-menu-', '') as PlayerColumnId
      expect(item).toHaveAttribute('aria-checked', String(DEFAULT_COLUMNS.includes(id)))
    }
    expect(screen.getByTestId('view-menu-year')).toHaveTextContent('Year')
    expect(screen.getByTestId('view-menu-fileType')).toHaveTextContent('File Type')
  })

  // The full word does not fit over a column of two digits, so the name is cut short there and
  // written whole in the menu, where the DJ looks for it. Its figures end on the right, so it does.
  it('names the plays in full in the menu and short over their figures', async () => {
    await i18n.changeLanguage('es')
    try {
      const { onColumnsChange } = renderHeader({
        player: true,
        playerColumns: { shown: toggleColumn(DEFAULT_COLUMNS, 'plays'), widths: {} },
      })
      const name = screen.getByTestId('list-column-plays')
      expect(name).toHaveTextContent(/^Reprod\.$/)
      expect(name).toHaveAttribute('data-align', 'right')
      fireEvent.contextMenu(name)
      const item = screen.getByTestId('view-menu-plays')
      expect(item).toHaveTextContent('Reproducciones')
      fireEvent.click(item)
      expect(onColumnsChange).toHaveBeenCalledWith({ shown: DEFAULT_COLUMNS, widths: {} })
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  // Without the title or the cover a row is no longer a track the DJ can recognise.
  it('keeps the title and the artwork on, dimmed and inert', () => {
    const { onColumnsChange } = renderHeader({ player: true })
    fireEvent.contextMenu(screen.getByTestId('list-column-title'))
    for (const id of ['title', 'cover']) {
      const item = screen.getByTestId(`view-menu-${id}`)
      expect(item).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(item)
    }
    expect(onColumnsChange).not.toHaveBeenCalled()
  })

  // DJs turn on several columns at once, so a pick leaves the menu open for the next one.
  it('adds a column and stays open for the next pick', () => {
    const { onColumnsChange } = renderHeader({
      player: true,
      playerColumns: { shown: DEFAULT_COLUMNS, widths: { artist: 140 } },
    })
    fireEvent.contextMenu(screen.getByTestId('list-column-artist'))
    fireEvent.click(screen.getByTestId('view-menu-year'))
    expect(onColumnsChange).toHaveBeenCalledWith({
      shown: toggleColumn(DEFAULT_COLUMNS, 'year'),
      widths: { artist: 140 },
    })
    expect(columnsMenu()).toBeInTheDocument()
  })

  // A way back from any set of columns and fitted widths to the list the player first had.
  it('restores the default columns and forgets the fitted widths', () => {
    const { onColumnsChange } = renderHeader({
      player: true,
      playerColumns: { shown: toggleColumn(DEFAULT_COLUMNS, 'year'), widths: { artist: 140 } },
    })
    fireEvent.contextMenu(screen.getByTestId('list-column-title'))
    const restore = screen.getByRole('menuitem', { name: i18n.t('trackList.columns.restore') })
    expect(restore).toHaveTextContent('Restore Default Columns')
    fireEvent.click(restore)
    expect(onColumnsChange).toHaveBeenCalledWith({ shown: DEFAULT_COLUMNS, widths: {} })
  })

  it.each([
    ['Shift+F10', { key: 'F10', shiftKey: true }],
    ['the menu key', { key: 'ContextMenu' }],
  ])('opens from the keyboard on a name with %s', (_name, key) => {
    renderHeader({ player: true })
    fireEvent.keyDown(screen.getByTestId('list-column-bpm'), key)
    expect(columnsMenu()).toBeInTheDocument()
  })

  // The row of names is the columns' place: a right click between two names means them too,
  // not the View menu the rest of the header opens.
  it('opens on a right click of the empty space between the names', () => {
    renderHeader({ player: true })
    fireEvent.contextMenu(screen.getByTestId('list-columns'))
    expect(columnsMenu()).toBeInTheDocument()
    expect(screen.queryByRole('menu', { name: i18n.t('view.menu') })).toBeNull()
  })

  // The # keeps its own menu, Renumerar, where rekordbox puts it.
  it('leaves the # with the renumber menu', () => {
    renderHeader({ player: true, sortBy: 'name', renumber: { reason: null, onRun: vi.fn() } })
    fireEvent.contextMenu(screen.getByTestId('list-column-order'))
    expect(screen.getByTestId('list-column-order-menu')).toBeInTheDocument()
    expect(screen.queryByRole('menu', { name: i18n.t('trackList.columns.menu') })).toBeNull()
  })

  // A name that is not over its cells points at the wrong figures: the names take the rows'
  // own grid and come in the rows' order, one per cell.
  it('names every shown column over its cell, in the rows grid and order', () => {
    let shown = DEFAULT_COLUMNS
    for (const id of ['preview', 'album', 'label', 'remixer', 'mixName', 'year', 'rating'] as const)
      shown = toggleColumn(shown, id)
    for (const id of [
      'comment',
      'fileType',
      'bitrate',
      'sampleRate',
      'dateAdded',
      'plays',
    ] as const)
      shown = toggleColumn(shown, id)
    const widths = { album: 160 }
    renderHeader({ player: true, playerColumns: { shown, widths } })
    const columns = screen.getByTestId('list-columns')
    expect(columns.style.gridTemplateColumns).toBe(gridTemplate(shown, widths))
    expect(columns.children).toHaveLength(shown.length)
    shown.forEach((id, i) => {
      const cell = columns.children[i]
      if (id === 'cover' || id === 'type') expect(cell).toHaveAttribute('aria-hidden', 'true')
      else expect(cell).toHaveAttribute('data-testid', `list-column-${id}`)
    })
  })

  // A name that cannot sort must not look like it can: it is plain text, never a button.
  it('draws the names of the columns that cannot sort as plain text', () => {
    let shown = DEFAULT_COLUMNS
    for (const id of ['label', 'remixer', 'mixName', 'comment', 'bitrate', 'sampleRate'] as const)
      shown = toggleColumn(shown, id)
    renderHeader({ player: true, playerColumns: { shown, widths: {} } })
    for (const id of [
      'label',
      'remixer',
      'mixName',
      'comment',
      'bitrate',
      'sampleRate',
      'preview',
    ]) {
      const name = screen.getByTestId(`list-column-${id}`)
      expect(name.tagName).toBe('SPAN')
      expect(name).toHaveTextContent(i18n.t(`trackList.columns.${id}`))
    }
    for (const id of ['album', 'year', 'rating', 'fileType', 'dateAdded', 'plays'] as const) {
      cleanup()
      renderHeader({
        player: true,
        playerColumns: { shown: toggleColumn(DEFAULT_COLUMNS, id), widths: {} },
      })
      expect(screen.getByTestId(`list-column-${id}`).tagName).toBe('BUTTON')
    }
  })

  // A right click on a plain-text name opens the menu too: every column name is the way in.
  it('opens on a right click of a name that cannot sort', () => {
    renderHeader({
      player: true,
      playerColumns: { shown: toggleColumn(DEFAULT_COLUMNS, 'label'), widths: {} },
    })
    fireEvent.contextMenu(screen.getByTestId('list-column-label'))
    expect(columnsMenu()).toBeInTheDocument()
  })
})

describe('TrackListHeader fits a column on a double-click', () => {
  const texts: Partial<Record<PlayerColumnId, string[]>> = {
    artist: ['Daft Punk', 'Kerri Chandler & Jerome Sydenham'],
    label: ['Defected Records', 'Nervous'],
    bpm: ['124'],
  }
  const columnTexts = (id: PlayerColumnId) => texts[id] ?? []
  const withLabel = { shown: toggleColumn(DEFAULT_COLUMNS, 'label'), widths: { title: 300 } }
  const fontOf = (font: string): number =>
    font.includes('20px') ? 10 : font.includes('13px') ? 7.3 : 7
  const longTitle = 'Around the World (Extended Mix)'
  let titleRows: TitleRow[] = []

  let measuredFonts: string[] = []
  let fontSets = 0
  afterEach(() => {
    vi.unstubAllGlobals()
    measuredFonts = []
    fontSets = 0
    titleRows = []
    for (const cell of document.querySelectorAll('[data-testid^="row-col-"]')) cell.remove()
  })

  function stubCanvas(): void {
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          let font = ''
          const ctx = {
            get font() {
              return font
            },
            set font(next: string) {
              fontSets++
              font = next
            },
            letterSpacing: '',
            measureText: (s: string) => {
              measuredFonts.push(ctx.font)
              return { width: s.length * fontOf(ctx.font) }
            },
          }
          return ctx
        }
      },
    )
  }

  function mountRowCell(id: PlayerColumnId): void {
    const cell = document.createElement('span')
    cell.dataset.testid = `row-col-${id}`
    cell.style.fontSize = '20px'
    document.body.append(cell)
  }

  // A fake of App's sort: picking a column resets its direction, as App does, and App holds the
  // order a name's first click found and puts it back when asked.
  function renderWithSort(start: { sortBy: TrackSort; sortDir: 'asc' | 'desc' }) {
    const state = { ...start }
    let held = { ...start }
    const holdSort = vi.fn(() => {
      held = { ...state }
    })
    const restoreHeldSort = vi.fn(() => {
      Object.assign(state, held)
      changeHeader({ ...state })
    })
    const setSortBy = vi.fn((v: TrackSort) => {
      state.sortBy = v
      state.sortDir = initialSortDir(v)
      changeHeader({ ...state })
    })
    const toggleSortDir = vi.fn(() => {
      state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc'
      changeHeader({ ...state })
    })
    const handlers = renderHeader({
      player: true,
      playerColumns: withLabel,
      columnTexts,
      titleRows: () => titleRows,
      setSortBy,
      toggleSortDir,
      holdSort,
      restoreHeldSort,
      ...start,
    })
    return { ...handlers, setSortBy, toggleSortDir, restoreHeldSort, state }
  }

  function doubleClick(el: HTMLElement): void {
    fireEvent.click(el, { detail: 1 })
    fireEvent.click(el, { detail: 2 })
    fireEvent.dblClick(el, { detail: 2 })
  }

  // The DJ widens a column to read its longest name, measured in the font the rows draw it in,
  // as Finder and rekordbox do on the divider; the other fitted widths stay as they were.
  it('fits the artist to its longest name in the rows font', () => {
    stubCanvas()
    mountRowCell('artist')
    const { onColumnsChange } = renderWithSort({ sortBy: 'name', sortDir: 'asc' })
    doubleClick(screen.getByTestId('list-column-artist'))
    const rowMeasure = (s: string) => s.length * 10
    const labelWidth = 'Artist'.length * 7 + 14
    expect(onColumnsChange).toHaveBeenCalledTimes(1)
    expect(onColumnsChange).toHaveBeenCalledWith({
      shown: withLabel.shown,
      widths: { title: 300, artist: fitWidth(texts.artist ?? [], rowMeasure, labelWidth) },
    })
    expect(measuredFonts.some((f) => f.includes('20px'))).toBe(true)
  })

  function mountTitleCell(fontSize: string): void {
    const cell = document.createElement('span')
    cell.dataset.testid = 'row-col-title'
    const title = document.createElement('span')
    title.dataset.testid = 'track-title'
    title.style.fontSize = fontSize
    cell.append(title)
    document.body.append(cell)
  }

  function fittedTitle(onColumnsChange: ReturnType<typeof vi.fn>): number {
    return onColumnsChange.mock.calls[0][0].widths.title
  }

  // The title draws larger than the cell around it, so it is measured in the title's own font,
  // and the cell's 8 px gap before its marks comes on top of the breathing room.
  it('fits the title in the font of the title text, past the gap before its marks', () => {
    stubCanvas()
    mountTitleCell('20px')
    titleRows = [{ text: longTitle, marks: { line: 0, tail: 0 } }]
    const { onColumnsChange } = renderWithSort({ sortBy: 'artist', sortDir: 'asc' })
    doubleClick(screen.getByTestId('list-column-title'))
    expect(onColumnsChange).toHaveBeenCalledWith({
      shown: withLabel.shown,
      widths: { title: longTitle.length * 10 + 8 + 8 },
    })
  })

  // Saving a width rounded down would cut the very title the DJ just fitted by a fraction.
  it('rounds a fractional fitted width up, never down', () => {
    stubCanvas()
    mountTitleCell('13px')
    titleRows = [{ text: longTitle, marks: { line: 0, tail: 0 } }]
    const { onColumnsChange } = renderWithSort({ sortBy: 'artist', sortDir: 'asc' })
    doubleClick(screen.getByTestId('list-column-title'))
    const exact = longTitle.length * 7.3 + 8 + 8
    expect(fittedTitle(onColumnsChange)).toBe(Math.ceil(exact))
    expect(fittedTitle(onColumnsChange)).toBeGreaterThanOrEqual(exact)
  })

  // A short title with a note, an Auto marcar chip and a row of marks can need more room than
  // the longest bare title; the widest row, marks included, sets the column.
  it('counts each row title marks and lets the widest row win', () => {
    stubCanvas()
    mountTitleCell('20px')
    titleRows = [
      { text: longTitle, marks: { line: 0, tail: 0 } },
      { text: 'Short', marks: { line: 36, tail: 134, note: '+12 ms', proposals: 2 } },
    ]
    const { onColumnsChange } = renderWithSort({ sortBy: 'artist', sortDir: 'asc' })
    doubleClick(screen.getByTestId('list-column-title'))
    const pill = i18n.t('trackList.autoMark.proposed', { count: 2 }).length * 10
    const wrapper = 134 + '+12 ms'.length * 10
    expect(fittedTitle(onColumnsChange)).toBe(5 * 10 + 36 + pill + 8 + wrapper + 8)
  })

  // The marks take at most half the cell, so a short title with many marks fits twice them.
  it('gives the marks twice their room when they would pass half the cell', () => {
    stubCanvas()
    mountTitleCell('20px')
    titleRows = [{ text: 'A', marks: { line: 0, tail: 200 } }]
    const { onColumnsChange } = renderWithSort({ sortBy: 'artist', sortDir: 'asc' })
    doubleClick(screen.getByTestId('list-column-title'))
    expect(fittedTitle(onColumnsChange)).toBe(2 * 200 + 8)
  })

  // The Order menu says a scope with no added dates cannot sort by them; the column's name must
  // say the same, or a click would sort by a field every row lacks.
  it('disables the Date Added name where the rows have no added dates', () => {
    const shown = toggleColumn(DEFAULT_COLUMNS, 'dateAdded')
    const { setSortBy } = renderWithSort({ sortBy: 'name', sortDir: 'asc' })
    changeHeader({ playerColumns: { shown, widths: {} }, hasAddedDates: false })
    const name = screen.getByTestId('list-column-dateAdded')
    expect(name).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(name, { detail: 1 })
    expect(setSortBy).not.toHaveBeenCalled()
    changeHeader({ playerColumns: { shown, widths: {} }, hasAddedDates: true })
    expect(screen.getByTestId('list-column-dateAdded')).not.toHaveAttribute('aria-disabled')
  })

  it('disables the plays name where no row has a count, and sorts from it where one does', () => {
    const shown = toggleColumn(DEFAULT_COLUMNS, 'plays')
    const { setSortBy } = renderWithSort({ sortBy: 'name', sortDir: 'asc' })
    changeHeader({ playerColumns: { shown, widths: {} }, hasPlays: false })
    expect(screen.getByTestId('list-column-plays')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByTestId('list-column-plays'), { detail: 1 })
    expect(setSortBy).not.toHaveBeenCalled()
    changeHeader({ playerColumns: { shown, widths: {} }, hasPlays: true })
    expect(screen.getByTestId('list-column-plays')).not.toHaveAttribute('aria-disabled')
    fireEvent.click(screen.getByTestId('list-column-plays'), { detail: 1 })
    expect(setSortBy).toHaveBeenCalledWith('plays')
  })

  // Setting a canvas font parses it: once per row made a fit over a long playlist pay that for
  // every title, when the column's rows share the one font.
  it('sets the measuring font once per font, not once per row', () => {
    stubCanvas()
    mountRowCell('artist')
    texts.artist = Array.from({ length: 50 }, (_, i) => `Artist ${i}`)
    try {
      renderWithSort({ sortBy: 'name', sortDir: 'asc' })
      doubleClick(screen.getByTestId('list-column-artist'))
      expect(fontSets).toBeLessThanOrEqual(2)
    } finally {
      texts.artist = ['Daft Punk', 'Kerri Chandler & Jerome Sydenham']
    }
  })

  // The two clicks of a double-click must not leave the list in another order: the DJ asked for
  // a wider column, not for the list to move under them.
  it('leaves the list in the order and direction it had before the double-click', () => {
    stubCanvas()
    const { setSortBy, restoreHeldSort, state } = renderWithSort({
      sortBy: 'name',
      sortDir: 'desc',
    })
    doubleClick(screen.getByTestId('list-column-artist'))
    expect(state).toEqual({ sortBy: 'name', sortDir: 'desc' })
    expect(setSortBy.mock.calls.filter(([v]) => v === 'artist').length).toBeLessThanOrEqual(1)
    expect(restoreHeldSort).toHaveBeenCalledTimes(1)
  })

  it('turns the direction back when the double-click lands on the column in use', () => {
    stubCanvas()
    const { state } = renderWithSort({ sortBy: 'artist', sortDir: 'asc' })
    doubleClick(screen.getByTestId('list-column-artist'))
    expect(state).toEqual({ sortBy: 'artist', sortDir: 'asc' })
  })

  // Label cannot sort, so its name is no button, yet the DJ fits it the same way.
  it('fits a column that cannot sort without touching the order', () => {
    stubCanvas()
    const { onColumnsChange, setSortBy, toggleSortDir } = renderWithSort({
      sortBy: 'name',
      sortDir: 'asc',
    })
    doubleClick(screen.getByTestId('list-column-label'))
    expect(onColumnsChange).toHaveBeenCalledWith({
      shown: withLabel.shown,
      widths: {
        title: 300,
        label: fitWidth(texts.label ?? [], (s) => s.length * 7, 'Label'.length * 7),
      },
    })
    expect(setSortBy).not.toHaveBeenCalled()
    expect(toggleSortDir).not.toHaveBeenCalled()
  })

  // Figures have fixed widths that line them up down the list, so a double-click there fits
  // nothing and each of its clicks is a turn of the order, as it always was: a DJ flipping BPM
  // twice quickly must land back on the first direction.
  it('sorts on both quick clicks of BPM and fits nothing', () => {
    stubCanvas()
    const { onColumnsChange, setSortBy, toggleSortDir, state } = renderWithSort({
      sortBy: 'name',
      sortDir: 'asc',
    })
    doubleClick(screen.getByTestId('list-column-bpm'))
    expect(setSortBy).toHaveBeenCalledTimes(1)
    expect(toggleSortDir).toHaveBeenCalledTimes(1)
    expect(state).toEqual({ sortBy: 'bpm', sortDir: 'asc' })
    expect(onColumnsChange).not.toHaveBeenCalled()
  })
})

describe('TrackListHeader plays by year', () => {
  const TODAY = [
    'import',
    'name',
    'artist',
    'genre',
    'album',
    'duration',
    'format',
    'trackNumber',
    'bpm',
    'key',
    'year',
    'quality',
    'loudness',
    'rating',
    'dateAdded',
    'plays',
  ]
  const TODAY_LABELS = () =>
    [
      'sidebar.sort.import',
      'sidebar.sort.name',
      'sidebar.sort.artist',
      'trackList.columns.genre',
      'sidebar.sort.album',
      'sidebar.sort.duration',
      'sidebar.sort.format',
      'sidebar.sort.trackNumber',
      'sidebar.sort.bpm',
      'sidebar.sort.key',
      'sidebar.sort.year',
      'sidebar.sort.quality',
      'sidebar.sort.loudness',
      'sidebar.sort.rating',
      'sidebar.sort.dateAdded',
      'sidebar.sort.plays',
    ].map((key) => i18n.t(key))

  const open = () => fireEvent.click(screen.getByTestId('track-sort'))
  const sortValueOf = (o: HTMLElement) =>
    o.getAttribute('data-testid')?.replace('track-sort-option-', '')
  const optionIds = () => screen.getAllByRole('option').map(sortValueOf)
  const checkedIds = () => screen.getAllByRole('option', { selected: true }).map(sortValueOf)
  const sizers = () =>
    [...screen.getByTestId('track-sort').querySelectorAll('[data-sizer]')].map((n) =>
      n.getAttribute('data-sizer'),
    )

  it('offers all time and each year under the plays, the latest first', () => {
    renderHeader({
      sortBy: 'plays',
      hasPlays: true,
      datedPlays: true,
      playYears: [2026, 2025],
      playsYears: [2026],
    })
    open()
    expect(optionIds().slice(-4)).toEqual(['plays', 'plays:always', 'plays:2026', 'plays:2025'])
    expect(checkedIds()).toEqual(['plays', 'plays:2026'])
    expect(screen.getAllByTestId('track-sort-separator')).toHaveLength(1)
    expect(screen.getByTestId('track-sort-label')).toHaveTextContent('Plays 2026')
  })

  it('adds and takes off years without touching the order or closing the menu, and all time gives them up', () => {
    const setPlaysYears = vi.fn()
    const setSortBy = vi.fn()
    renderHeader({
      sortBy: 'plays',
      hasPlays: true,
      datedPlays: true,
      playYears: [2026, 2025],
      playsYears: [2026],
      setPlaysYears,
      setSortBy,
    })
    open()
    fireEvent.click(screen.getByTestId('track-sort-option-plays:2025'))
    fireEvent.click(screen.getByTestId('track-sort-option-plays:2026'))
    fireEvent.click(screen.getByTestId('track-sort-option-plays:always'))
    expect(setPlaysYears).toHaveBeenNthCalledWith(1, [2026, 2025])
    expect(setPlaysYears).toHaveBeenNthCalledWith(2, [])
    expect(setPlaysYears).toHaveBeenNthCalledWith(3, [])
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    expect(setSortBy).not.toHaveBeenCalled()
  })

  it.each([
    [[2026, 2025], 'Plays 2025-2026'],
    [[2026, 2023], 'Plays 2 years'],
  ])('marks %j and says %s in the button', (playsYears, says) => {
    const playYears = [2026, 2025, 2023]
    renderHeader({ sortBy: 'plays', hasPlays: true, datedPlays: true, playYears, playsYears })
    expect(screen.getByTestId('track-sort-label')).toHaveTextContent(says)
    open()
    expect(checkedIds()).toEqual(['plays', ...playsYears.map((y) => `plays:${y}`)])
  })

  it('offers no year under another order', () => {
    renderHeader({ sortBy: 'bpm', hasPlays: true, datedPlays: true, playYears: [2026] })
    open()
    expect(optionIds()).toEqual(TODAY)
  })

  it("offers exactly today's options where the program has no years", () => {
    renderHeader({ sortBy: 'plays', hasPlays: true, playYears: [] })
    expect(sizers()).toEqual(TODAY_LABELS())
    open()
    expect(optionIds()).toEqual(TODAY)
  })

  it.each(['ca', 'de', 'en', 'es', 'fr', 'it', 'ja', 'pt-BR'])(
    'keeps room for the year before one is picked in %s',
    async (language) => {
      await i18n.changeLanguage(language)
      try {
        renderHeader({ datedPlays: true, playsYears: [] })
        const room = i18n.t('sidebar.sort.playsYear', { year: '2000-2000' })
        expect(room).toContain('2000-2000')
        expect(sizers()).toContain(room)
      } finally {
        await i18n.changeLanguage('en')
      }
    },
  )
})
