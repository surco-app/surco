// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { cloneElement } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// TrackContextMenu reads window.api at render; install a stub before importing it.
const api = {
  platform: 'darwin',
  reveal: vi.fn(),
  openFile: vi.fn(),
  copyText: vi.fn(),
  startTrackDrag: vi.fn(),
  pathAliases: vi.fn(async (paths: string[]) => paths),
  getPathForFile: vi.fn((f: File) => `/music/${f.name}`),
  rowWaves: vi.fn<Api['rowWaves']>(async () => ({})),
  properties: vi.fn<Api['properties']>(async () => null),
}
vi.hoisted(() => {
  ;(globalThis.window as unknown as { api: unknown }).api = {}
})

import type { Api } from '../../../preload/api'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { ReplaceShift } from '../../../shared/replaceShift'
import { resolveBindings } from '../../../shared/shortcutDefaults'
import type { Chord } from '../../../shared/shortcuts'
import type { Density, KeyNotation, TrackMetadata } from '../../../shared/types'
import type { Verification } from '../../../shared/verification'
import type { RowFit } from '../hooks/useFitScores'
import { fitOverflow } from '../hooks/useMiddleTruncatedTitle'
import i18n from '../i18n'
import type { AutoMark } from '../lib/cueSession'
import { trackSignature } from '../lib/dirty'
import type { DuplicateRank } from '../lib/duplicateRanks'
import type { GridNote } from '../lib/gridNote'
import { gridTemplate, type PlayerColumnId, shownColumns } from '../lib/playerColumns'
import { createQueryClient } from '../lib/queryClient'
import { clearDraggedRows, draggedRows, grabbedRow } from '../lib/reorderDrag'
import { resetRowWaves } from '../lib/rowWaves'
import { SettingsProvider } from '../lib/settingsContext'
import type { SideRowInfo } from '../lib/sideRows'
import {
  CHIP_FRAME_PX,
  MARK_DOT_PX,
  MARK_GAP_PX,
  MARK_ICON_PX,
  NOTE_ARROW_GAP_PX,
  SPARK_ROOM_PX,
  type TitleMark,
  type TitleMarkFacts,
  titleCellWidth,
  titleMarksIn,
  titleMarksOf,
} from '../lib/titleMarks'
import type { TrackOutcome } from '../lib/trackOutcomes'
import * as triage from '../lib/triage'
import { fakeDataTransfer, installDragEvent } from '../test/drag'
import { hoverTooltip } from '../test/tooltip'
import type { TrackItem } from '../types'
import {
  COLUMN_GAP_PX,
  COLUMN_ROW,
  COVER_SIZE,
  estimatedRowPx,
  rowBox,
  rowTextHeight,
} from './ListRow'
import { TrackContextMenu } from './TrackContextMenu'
import { TrackList } from './TrackList'
import { TrackListSkeleton } from './TrackListSkeleton'

const bindings = resolveBindings()

beforeEach(() => {
  Object.assign(window, { api })
  api.platform = 'darwin'
  vi.clearAllMocks()
})
const fitMarkRenders: (number | null | undefined)[] = []
vi.mock('./FitCells', async (original) => {
  const cells = await original<typeof import('./FitCells')>()
  return {
    ...cells,
    FitMark: (props: Parameters<typeof cells.FitMark>[0]) => {
      fitMarkRenders.push(props.fit?.score)
      return cells.FitMark(props)
    },
  }
})

afterEach(cleanup)
afterEach(resetRowWaves)
beforeAll(installDragEvent)
afterEach(clearDraggedRows)

// A track row's draggable wrapper, or a separator line, by its test id.
const wrapperOf = (key: string): HTMLElement =>
  screen.queryByTestId(`track-drag-${key}`) ?? screen.getByTestId(`track-separator-${key}`)

// Drag start, hover over the target (upper half when above), drop.
function drag(from: string, onto: string, above: boolean) {
  const dt = fakeDataTransfer()
  fireEvent.dragStart(wrapperOf(from), { dataTransfer: dt })
  fireEvent.dragOver(wrapperOf(onto), { dataTransfer: dt, clientY: above ? -1 : 1 })
  fireEvent.drop(wrapperOf(onto), { dataTransfer: dt })
  return dt
}

// jsdom lays nothing out, so a row's height is built here the way the browser builds it: from
// the classes the row wears, Tailwind's 4 px spacing step or an arbitrary [Npx].
function classPx(classes: string, utility: 'h' | 'py', compact: boolean): number {
  const tokens = classes.split(' ')
  const value = (variant: string) =>
    tokens.find((c) => c.startsWith(`${variant}${utility}-`))?.slice(`${variant}${utility}-`.length)
  const v = (compact && value('compact:')) || value('') || ''
  const arbitrary = v.match(/^\[(\d+)px\]$/)
  return arbitrary ? Number(arbitrary[1]) : Number(v) * 4
}
// A row with waves is not tight (rowBox(!showWaves), as listRowClass is called).
function rowPxFromClasses(waves: boolean, compact: boolean): number {
  return classPx(rowTextHeight(waves), 'h', compact) + 2 * classPx(rowBox(!waves), 'py', compact)
}
// A row in columns is one line as tall as its cover, plus its padding and the gap under it.
const columnRowPx = (compact: boolean): number =>
  classPx(COVER_SIZE.row, 'h', compact) + 2 * classPx(COLUMN_ROW, 'py', compact) + COLUMN_GAP_PX
const ROW_SIZES = [
  { waves: true, compact: false },
  { waves: true, compact: true },
  { waves: false, compact: false },
  { waves: false, compact: true },
]

// A full TrackItem so the list renders exactly as it does in the app; callers
// override only the fields the assertion cares about.
function track(
  over: Partial<Omit<TrackItem, 'meta'>> & { id: string; meta?: Partial<TrackMetadata> },
): TrackItem {
  const fileName = over.fileName ?? `${over.id}.wav`
  return {
    inputPath: `/music/${over.id}.wav`,
    fileName,
    query: '',
    status: 'idle',
    listLabel: over.meta?.title || fileName,
    ...over,
    meta: {
      title: '',
      artist: '',
      album: '',
      albumArtist: '',
      year: '',
      genre: '',
      grouping: '',
      comment: '',
      trackNumber: '',
      discNumber: '',
      bpm: '',
      key: '',
      publisher: '',
      catalogNumber: '',
      remixArtist: '',
      ...over.meta,
    },
  }
}

function renderList(
  tracks: TrackItem[],
  selectedId: string | null = null,
  selectedIds: string[] = selectedId ? [selectedId] : [],
  {
    canPasteMeta = false,
    bindings: overrideBindings = bindings,
    duplicateRankById,
    separatorBefore,
    trailingSeparators,
    reorder,
    pendingCuePaths,
    unsavedCueIds,
    autoMarkById,
    playedPaths,
    keyNotation,
    density,
    showWaves,
    scrollRootRef,
    stickyHeaderRef,
    positions,
    replacedShifts,
    gridReviews,
    musicTab,
    swipe = true,
    fitsKey,
    player = false,
    columns = false,
    onDeckA,
    onDeckB,
    offDeck,
    reference,
    fitOf,
    removesRows,
    playerColumns,
    addedOf,
    playsOf,
    backupAtByPath,
    matchingIds,
    noteOf,
    otherAudioOf,
    reviewProgram,
    sortBy,
    sortDir,
    sideInfo,
    onFoldSide,
    rowRegistry,
  }: {
    canPasteMeta?: boolean
    bindings?: Map<string, Chord>
    duplicateRankById?: ReadonlyMap<string, DuplicateRank>
    separatorBefore?: ReadonlyMap<string, readonly string[]>
    trailingSeparators?: readonly string[]
    reorder?: {
      onMove: (keys: string[], beforeKey: string | null) => void
      onRemoveSeparator: (key: string) => void
      onInsertSeparator?: (beforeKey: string) => void
    }
    pendingCuePaths?: ReadonlySet<string>
    unsavedCueIds?: ReadonlySet<string>
    autoMarkById?: ReadonlyMap<string, AutoMark>
    playedPaths?: ReadonlySet<string>
    keyNotation?: KeyNotation
    density?: Density
    showWaves?: boolean
    scrollRootRef?: { current: HTMLElement | null }
    stickyHeaderRef?: { current: HTMLElement | null }
    positions?: readonly (number | undefined)[]
    replacedShifts?: ReadonlyMap<string, ReplaceShift>
    gridReviews?: ReadonlyMap<string, GridReviewEntry['state']>
    musicTab?: boolean
    swipe?: boolean
    fitsKey?: string
    player?: boolean
    columns?: boolean
    onDeckA?: string
    onDeckB?: string
    offDeck?: ReadonlySet<string>
    reference?: { bpm?: number; key?: string }
    fitOf?: ReadonlyMap<string, RowFit>
    removesRows?: boolean
    playerColumns?: {
      shown: PlayerColumnId[]
      widths: Partial<Record<PlayerColumnId, number>>
    }
    addedOf?: ReadonlyMap<string, number>
    playsOf?: ReadonlyMap<string, number>
    backupAtByPath?: ReadonlyMap<string, number>
    matchingIds?: ReadonlySet<string>
    noteOf?: (t: TrackItem) => GridNote | GridNote[] | undefined
    otherAudioOf?: (t: TrackItem) => boolean
    reviewProgram?: string
    sortBy?: triage.TrackSort
    sortDir?: triage.SortDir
    sideInfo?: ReadonlyMap<string, SideRowInfo>
    onFoldSide?: (recordingId: string, collapsed: boolean) => void
    rowRegistry?: { current: Map<string, HTMLButtonElement> }
  } = {},
) {
  const onSelect = vi.fn()
  const onActivate = vi.fn()
  const onPlayKey = vi.fn()
  const onRemove = vi.fn((_id: string, onRemoved?: () => void) => onRemoved?.())
  const onSwipeRemove = vi.fn()
  const onAcceptReview = vi.fn()
  const onPrefetch = vi.fn()
  const onSearch = vi.fn()
  const onSearchWeb = vi.fn()
  const onStartOver = vi.fn()
  const onTrash = vi.fn()
  const onCopyMeta = vi.fn()
  const onCopyPath = vi.fn()
  const onPasteMeta = vi.fn()
  const onLoadA = vi.fn()
  const onLoadB = vi.fn()
  const element = (
    <TrackList
      tracks={tracks}
      selectedId={selectedId}
      selectedIds={new Set(selectedIds)}
      outputFormat="aiff"
      bindings={overrideBindings}
      onSelect={onSelect}
      onActivate={onActivate}
      onPlayKey={onPlayKey}
      onRemove={onRemove}
      removesRows={removesRows}
      onSwipeRemove={swipe ? onSwipeRemove : undefined}
      onAcceptReview={onAcceptReview}
      onPrefetch={onPrefetch}
      duplicateRankById={duplicateRankById}
      separatorBefore={separatorBefore}
      trailingSeparators={trailingSeparators}
      positions={positions}
      reorder={reorder}
      scrollRootRef={scrollRootRef}
      stickyHeaderRef={stickyHeaderRef}
      pendingCuePaths={pendingCuePaths}
      replacedShifts={replacedShifts}
      gridReviews={gridReviews}
      unsavedCueIds={unsavedCueIds}
      autoMarkById={autoMarkById}
      playedPaths={playedPaths}
      showWaves={showWaves}
      musicTab={musicTab}
      fitsKey={fitsKey}
      onLoadA={player ? onLoadA : undefined}
      onLoadB={player ? onLoadB : undefined}
      columns={columns}
      onDeckA={onDeckA}
      onDeckB={onDeckB}
      offDeck={offDeck}
      reference={reference}
      fitOf={fitOf}
      playerColumns={playerColumns}
      addedOf={addedOf}
      playsOf={playsOf}
      backupAtByPath={backupAtByPath}
      matchingIds={matchingIds}
      noteOf={noteOf}
      otherAudioOf={otherAudioOf}
      reviewProgram={reviewProgram}
      sortBy={sortBy}
      sortDir={sortDir}
      sideInfo={sideInfo}
      onFoldSide={onFoldSide}
      rowRegistry={rowRegistry}
      // Composed here exactly as App composes it: the list owns when/where the menu
      // opens, the caller owns what it offers.
      renderMenu={(menu, close) => (
        <TrackContextMenu
          track={menu.track}
          x={menu.x}
          y={menu.y}
          onClose={close}
          onPlay={onActivate}
          convertLabel="Convert"
          canConvert
          onConvert={vi.fn()}
          onSearch={onSearch}
          searchTargets={['google']}
          onSearchWeb={onSearchWeb}
          onStartOver={onStartOver}
          onCopyMeta={onCopyMeta}
          onCopyPath={onCopyPath}
          onPasteMeta={onPasteMeta}
          canPasteMeta={canPasteMeta}
          onRemove={onRemove}
          onTrash={onTrash}
          onInfo={vi.fn()}
        />
      )}
    />
  )
  const client = createQueryClient()
  const view = render(element, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        {keyNotation || density ? (
          <SettingsProvider settings={{ keyNotation, density }}>{children}</SettingsProvider>
        ) : (
          children
        )}
      </QueryClientProvider>
    ),
  })
  return {
    rerender: (next: Partial<React.ComponentProps<typeof TrackList>>) =>
      view.rerender(cloneElement(element, next)),
    onSelect,
    onActivate,
    onPlayKey,
    onLoadA,
    onLoadB,
    onRemove,
    onSwipeRemove,
    onAcceptReview,
    onPrefetch,
    onSearch,
    onSearchWeb,
    onStartOver,
    onTrash,
    onCopyMeta,
    onCopyPath,
    onPasteMeta,
  }
}

describe('TrackList', () => {
  it('renders one row per track', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })])
    expect(screen.getAllByTestId('track-row')).toHaveLength(3)
  })

  it('marks each row as a list row so it shows the arrow cursor', () => {
    renderList([track({ id: 'a' })])
    expect(screen.getByTestId('track-row')).toHaveAttribute('data-list-row')
  })

  // A DJ splits a set inside one playlist with blank separator tracks; drawing the break
  // where it falls keeps the sections the DJ built readable in Surco's list. The dashed line
  // says it alone, so it carries no word.
  it('draws a wordless separator line above the rows a playlist breaks before', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
      separatorBefore: new Map([['b', ['s1']]]),
    })
    expect(screen.getByTestId('track-separator-s1')).toHaveTextContent(/^$/)
    expect(
      wrapperOf('s1').compareDocumentPosition(wrapperOf('b')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // A playlist is read by its numbers ("the third one"), so each row carries its place on
  // the cover, where it costs the row no width.
  it('shows each row its place in the playlist on the cover', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], { positions: [7, 128] })
    const shown = screen.getAllByTestId('track-row')
    expect(within(shown[0]).getByTestId('track-number')).toHaveTextContent(/^7$/)
    expect(within(shown[1]).getByTestId('track-number')).toHaveTextContent(/^128$/)
  })

  it('shows no number outside a playlist, or on a row the playlist does not hold', () => {
    renderList([track({ id: 'a' })])
    expect(screen.queryByTestId('track-number')).not.toBeInTheDocument()
    cleanup()
    renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], { positions: [undefined, 2] })
    expect(screen.getAllByTestId('track-number')).toHaveLength(1)
  })

  // The player's list is read by the numbers over its rows, as rekordbox's is, and a list with
  // none keeps the room so the titles do not slide when a playlist is opened.
  it('shows each player row its place in a number cell left of the cover', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
      player: true,
      columns: true,
      positions: [7, 128],
    })
    const rows = screen.getAllByTestId('track-row')
    const first = within(rows[0]).getByTestId('list-position')
    expect(first).toHaveTextContent(/^7$/)
    expect(within(rows[1]).getByTestId('list-position')).toHaveTextContent(/^128$/)
    expect(
      first.compareDocumentPosition(within(rows[0]).getByTestId('track-status')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(within(rows[0]).queryByTestId('track-number')).toBeNull()
  })

  // jsdom measures no pixels: this only pins that the digits sit in an inner box of their own, which
  // does not shrink, so a long position overflows to the left of the cell instead of being cut.
  it('keeps the full text of a five digit position in a box that does not clip it', () => {
    renderList([track({ id: 'a' })], null, [], { player: true, columns: true, positions: [10000] })
    const cell = screen.getByTestId('list-position')
    expect(cell).toHaveTextContent(/^10000$/)
    expect(cell.firstElementChild).toHaveTextContent(/^10000$/)
  })

  it('keeps an empty number cell in a player row outside a playlist', () => {
    renderList([track({ id: 'a' })], null, [], { player: true, columns: true })
    expect(screen.getByTestId('list-position')).toBeEmptyDOMElement()
  })

  describe('a track in two Matching blocks', () => {
    const rows = () => [
      track({ id: 'a' }),
      track({ id: 'c' }),
      track({ id: 'c' }),
      track({ id: 'd' }),
    ]
    const breaks = new Map([['c~1', ['s1']]])

    it('draws both rows with the block break between them, with no clashing React keys', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        renderList(rows(), null, [], { separatorBefore: breaks })
        const shown = screen.getAllByTestId('track-row')
        expect(shown).toHaveLength(4)
        const line = screen.getByTestId('track-separator-s1')
        expect(
          shown[1].compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
        expect(
          line.compareDocumentPosition(shown[2]) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
        expect(error.mock.calls.flat().join(' ')).not.toMatch(/same key/)
      } finally {
        error.mockRestore()
      }
    })

    // In Matching a removal or a merge takes the track out of every block it is in, so both
    // rows light up: one row highlighted while two lose their pairs hid half of what ⌫ does.
    it('marks both rows selected, since they are one track', () => {
      renderList(rows(), 'c', ['c'], { separatorBefore: breaks })
      const shown = screen.getAllByTestId('track-row')
      expect(shown[1]).toHaveAttribute('aria-selected', 'true')
      expect(shown[2]).toHaveAttribute('aria-selected', 'true')
    })

    it('marks both rows selected when the second one is the row picked', () => {
      renderList(rows(), 'c~1', ['c~1'], { separatorBefore: breaks })
      const shown = screen.getAllByTestId('track-row')
      expect(shown.map((r) => r.getAttribute('aria-selected'))).toEqual([
        'false',
        'true',
        'true',
        'false',
      ])
    })

    // In a playlist of a DJ program each row is removed, moved and dragged on its own:
    // lighting both up read as two rows picked, and those gestures had to guess which was meant.
    it('marks only the row picked of a track that is there twice where rows are removed one by one', () => {
      renderList(rows(), 'c~1', ['c~1'], { separatorBefore: breaks, removesRows: true })
      const shown = screen.getAllByTestId('track-row')
      expect(shown.map((r) => r.getAttribute('aria-selected'))).toEqual([
        'false',
        'false',
        'true',
        'false',
      ])
    })

    it('marks the first row alone when that is the one picked where rows are removed one by one', () => {
      renderList(rows(), 'c', ['c'], { separatorBefore: breaks, removesRows: true })
      const shown = screen.getAllByTestId('track-row')
      expect(shown[1]).toHaveAttribute('aria-selected', 'true')
      expect(shown[2]).toHaveAttribute('aria-selected', 'false')
    })

    it('selects the row clicked by its own key, so the second copy is not taken for the first', () => {
      const { onSelect } = renderList(rows(), null, [], { separatorBefore: breaks })
      fireEvent.click(screen.getAllByTestId('track-row')[2])
      expect(onSelect).toHaveBeenLastCalledWith('c~1', { meta: false, shift: false })
    })

    it('ends a Shift-click on the second copy, so the range can stop on either row', () => {
      const { onSelect } = renderList(rows(), 'a', ['a'], { separatorBefore: breaks })
      fireEvent.click(screen.getAllByTestId('track-row')[2], { shiftKey: true })
      expect(onSelect).toHaveBeenLastCalledWith('c~1', { meta: false, shift: true })
    })

    it('selects the second copy on a right click where rows are removed one by one, the row its menu is about', () => {
      const { onSelect } = renderList(rows(), 'c', ['c'], {
        separatorBefore: breaks,
        removesRows: true,
      })
      fireEvent.contextMenu(screen.getAllByTestId('track-row')[2])
      expect(onSelect).toHaveBeenLastCalledWith('c~1', {})
    })

    // The other row of a selected track is shown selected, and a right click on a selected
    // row keeps the selection: collapsing it there would drop the other tracks picked with it.
    it('keeps the selection on a right click on the other row of a selected track', () => {
      const { onSelect } = renderList(rows(), 'c', ['a', 'c'], { separatorBefore: breaks })
      fireEvent.contextMenu(screen.getAllByTestId('track-row')[2])
      expect(onSelect).not.toHaveBeenCalled()
    })

    // Both rows of a selected track are shown selected, so a gesture on either is a gesture
    // on the selection: asked by the key of the row alone, ⌘-click on the other row added a
    // second key and nothing changed on screen, and a drag from it left the selection behind.
    describe('with the row gestured on being the other row of a selected track', () => {
      it('takes the track out on ⌘-click, by the row of it the selection holds', () => {
        const { onSelect } = renderList(rows(), 'c', ['a', 'c'], { separatorBefore: breaks })
        fireEvent.click(screen.getAllByTestId('track-row')[2], { metaKey: true })
        expect(onSelect).toHaveBeenCalledTimes(1)
        expect(onSelect).toHaveBeenCalledWith('c', { meta: true, shift: false })
      })

      it('takes out every row of the track the selection holds, so none is left highlighting it', () => {
        const { onSelect } = renderList(rows(), 'c', ['a', 'c', 'c~1'], { separatorBefore: breaks })
        fireEvent.click(screen.getAllByTestId('track-row')[1], { metaKey: true })
        expect(onSelect.mock.calls).toEqual([
          ['c', { meta: true, shift: false }],
          ['c~1', { meta: true, shift: false }],
        ])
      })

      it('takes the track out with the toggle key too', () => {
        const { onSelect } = renderList(rows(), 'c', ['a', 'c'], { separatorBefore: breaks })
        fireEvent.keyDown(screen.getAllByTestId('track-row')[2], { key: ' ', shiftKey: true })
        expect(onSelect.mock.calls).toEqual([['c', { meta: true }]])
      })

      it('adds the row ⌘-clicked when its track is not selected, by its own key', () => {
        const { onSelect } = renderList(rows(), 'a', ['a'], { separatorBefore: breaks })
        fireEvent.click(screen.getAllByTestId('track-row')[2], { metaKey: true })
        expect(onSelect.mock.calls).toEqual([['c~1', { meta: true, shift: false }]])
      })

      // A plain click picks a row: the one clicked takes the Tab stop and the editor's mark.
      it('picks the row clicked by its own key on a plain click', () => {
        const { onSelect } = renderList(rows(), 'c', ['a', 'c'], { separatorBefore: breaks })
        fireEvent.click(screen.getAllByTestId('track-row')[2])
        expect(onSelect.mock.calls).toEqual([['c~1', { meta: false, shift: false }]])
      })

      // A Shift-click ranges from the anchor to the row clicked, whichever rows are selected.
      it('still ends a range on the row Shift-⌘-clicked', () => {
        const { onSelect } = renderList(rows(), 'c', ['a', 'c'], { separatorBefore: breaks })
        fireEvent.click(screen.getAllByTestId('track-row')[2], { metaKey: true, shiftKey: true })
        expect(onSelect.mock.calls).toEqual([['c~1', { meta: true, shift: true }]])
      })

      it('drags the selection, each selected row once', () => {
        renderList(rows(), 'c', ['a', 'c'], { separatorBefore: breaks })
        fireEvent.dragStart(screen.getAllByTestId('track-drag-c')[1], {
          dataTransfer: fakeDataTransfer(),
        })
        expect(draggedRows()).toEqual(['a', 'c'])
        expect(api.startTrackDrag).toHaveBeenCalledWith(['/music/a.wav', '/music/c.wav'], undefined)
      })

      // In a playlist of a DJ program only the row picked is selected, so the other copy is
      // a row of its own to every gesture.
      it('adds the other copy on ⌘-click where rows are removed one by one', () => {
        const { onSelect } = renderList(rows(), 'c', ['a', 'c'], {
          separatorBefore: breaks,
          removesRows: true,
        })
        fireEvent.click(screen.getAllByTestId('track-row')[2], { metaKey: true })
        expect(onSelect.mock.calls).toEqual([['c~1', { meta: true, shift: false }]])
      })
    })

    it('moves the Tab stop onto the second copy when that is the row selected', () => {
      renderList(rows(), 'c~1', ['c~1'], { separatorBefore: breaks })
      const shown = screen.getAllByTestId('track-row')
      expect(shown.map((r) => r.tabIndex)).toEqual([-1, -1, 0, -1])
    })

    // The solid fill and aria-current say which row the editor follows: one row, not both.
    it('marks the second copy alone as the current row when it is the one the editor follows', () => {
      renderList(rows(), 'c~1', ['c', 'c~1'], { separatorBefore: breaks })
      const shown = screen.getAllByTestId('track-row')
      expect(shown[1]).not.toHaveAttribute('aria-current')
      expect(shown[2]).toHaveAttribute('aria-current', 'true')
    })

    // In Matching ⌫ removes by track, so every row of a removed track leaves with it: the
    // row that takes the selection afterwards must be one the removal leaves on screen.
    it('steps past every selected track after ⌫ on a selected second copy', () => {
      const { onSelect } = renderList(rows(), 'c~1', ['c~1', 'd'], { separatorBefore: breaks })
      fireEvent.keyDown(screen.getAllByTestId('track-row')[2], { key: 'Backspace' })
      expect(onSelect).toHaveBeenLastCalledWith('a', {})
    })

    it('steps past the other row of the track after ⌫ on its first row, which leaves with it', () => {
      const { onSelect, onRemove } = renderList(rows(), 'c', ['c'], { separatorBefore: breaks })
      fireEvent.keyDown(screen.getAllByTestId('track-row')[1], { key: 'Backspace' })
      expect(onRemove).toHaveBeenCalledWith('c', expect.any(Function))
      expect(onSelect).toHaveBeenLastCalledWith('d', {})
    })

    it('keeps one Tab stop for a selected repeated track, on its first row', () => {
      renderList(rows(), 'c', ['c'], { separatorBefore: breaks })
      const shown = screen.getAllByTestId('track-row')
      expect(shown.map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1])
    })

    // Each row is a stop of its own, as in rekordbox: a range grown with the keyboard takes
    // the second copy as its next row instead of jumping over it to the next track.
    it('extends the range one row at a time with Shift+Down, onto the second copy and then past it', () => {
      const { onSelect } = renderList(rows(), 'c', ['c'], { separatorBefore: breaks })
      const shown = screen.getAllByTestId('track-row')
      fireEvent.keyDown(shown[1], { key: 'ArrowDown', shiftKey: true })
      expect(onSelect).toHaveBeenLastCalledWith('c~1', { shift: true })
      fireEvent.keyDown(shown[2], { key: 'ArrowDown', shiftKey: true })
      expect(onSelect).toHaveBeenLastCalledWith('d', { shift: true })
      expect(onSelect).toHaveBeenCalledTimes(2)
    })

    it('extends the range one row at a time with Shift+Up, from the second copy onto the first', () => {
      const { onSelect } = renderList(rows(), 'd', ['d'], { separatorBefore: breaks })
      const shown = screen.getAllByTestId('track-row')
      fireEvent.keyDown(shown[3], { key: 'ArrowUp', shiftKey: true })
      expect(onSelect).toHaveBeenLastCalledWith('c~1', { shift: true })
      fireEvent.keyDown(shown[2], { key: 'ArrowUp', shiftKey: true })
      expect(onSelect).toHaveBeenLastCalledWith('c', { shift: true })
    })

    it('claims Shift+Down on the last row without extending, though its track has an earlier copy', () => {
      const { onSelect } = renderList(
        [track({ id: 'a' }), track({ id: 'c' }), track({ id: 'a' })],
        'a~1',
        ['a~1'],
      )
      const last = screen.getAllByTestId('track-row')[2]
      const event = createEvent.keyDown(last, { key: 'ArrowDown', shiftKey: true })
      fireEvent(last, event)
      expect(onSelect).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(true)
    })

    it('leaves a plain Down on the repeat to the list navigation, which steps over the rows', () => {
      const { onSelect } = renderList(rows(), 'c', ['c'], { separatorBefore: breaks })
      fireEvent.keyDown(screen.getAllByTestId('track-row')[1], { key: 'ArrowDown' })
      expect(onSelect).not.toHaveBeenCalled()
    })

    describe('the registry the keyboard focuses rows through', () => {
      // One set of handlers for every render: fresh ones would re-render each memoized row,
      // which registers it again and hides an entry lost when its other copy left.
      const handlers = {
        onSelect: vi.fn(),
        onActivate: vi.fn(),
        onPlayKey: vi.fn(),
        onRemove: (_id: string, onRemoved?: () => void) => onRemoved?.(),
        onSwipeRemove: vi.fn(),
        onAcceptReview: vi.fn(),
        onPrefetch: vi.fn(),
        renderMenu: () => null,
        selectedIds: new Set<string>(),
      }
      const listWith = (
        tracks: TrackItem[],
        rowRegistry: { current: Map<string, HTMLButtonElement> },
      ) => (
        <TrackList
          tracks={tracks}
          selectedId={null}
          outputFormat="aiff"
          bindings={bindings}
          rowRegistry={rowRegistry}
          {...handlers}
        />
      )

      // Both copies used to register under the track id: the last one mounted took the entry,
      // so focus meant for the track landed on its second row, off the Tab stop.
      it('focuses the first row of a repeated track after the row above is removed, where its Tab stop is', () => {
        const rowRegistry = { current: new Map<string, HTMLButtonElement>() }
        render(listWith(rows(), rowRegistry))
        const shown = screen.getAllByTestId('track-row')
        fireEvent.keyDown(shown[0], { key: 'Backspace' })
        expect(shown[1]).toHaveFocus()
      })

      // A copy that leaves the list (removed, or scrolled out of a long list's window) used
      // to take the shared entry with it, and the copy still mounted could not be focused.
      it('keeps the first copy reachable when the second one leaves the list', () => {
        const rowRegistry = { current: new Map<string, HTMLButtonElement>() }
        const [a, c, , d] = rows()
        const { rerender } = render(listWith([a, c, c, d], rowRegistry))
        rerender(listWith([a, c, d], rowRegistry))
        expect(rowRegistry.current.get('c')).toBe(screen.getAllByTestId('track-row')[1])
        expect(rowRegistry.current.has('c~1')).toBe(false)
      })
    })

    // In a playlist of a DJ program each copy is removed on its own, as in rekordbox: the
    // rows that go are the ones selected, and the other copy is a row to land on.
    describe('where a removal takes rows, not tracks', () => {
      it('names the second copy to ⌫ on it and steps to the row below', () => {
        const { onSelect, onRemove } = renderList(rows(), 'c~1', ['c~1'], { removesRows: true })
        fireEvent.keyDown(screen.getAllByTestId('track-row')[2], { key: 'Backspace' })
        expect(onRemove).toHaveBeenCalledWith('c~1', expect.any(Function))
        expect(onSelect).toHaveBeenLastCalledWith('d', {})
      })

      // The copy below takes the place and the key of the one removed.
      it('stays on the copy that is left after ⌫ on the first of two copies in a row', () => {
        const { onSelect, onRemove } = renderList(rows(), 'c', ['c'], { removesRows: true })
        fireEvent.keyDown(screen.getAllByTestId('track-row')[1], { key: 'Backspace' })
        expect(onRemove).toHaveBeenCalledWith('c', expect.any(Function))
        expect(onSelect).toHaveBeenLastCalledWith('c', {})
      })

      it('lands on the first copy when the second one and the rows under it are the selection removed', () => {
        const { onSelect } = renderList(rows(), 'c~1', ['c~1', 'd'], { removesRows: true })
        fireEvent.keyDown(screen.getAllByTestId('track-row')[2], { key: 'Backspace' })
        expect(onSelect).toHaveBeenLastCalledWith('c', {})
      })

      // Focus on a copy that is not selected says that row alone, though its other copy is
      // part of the selection.
      it('takes the focused copy alone when it is the other copy that is selected', () => {
        const { onSelect, onRemove } = renderList(rows(), 'c~1', ['c~1', 'a'], {
          removesRows: true,
        })
        fireEvent.keyDown(screen.getAllByTestId('track-row')[1], { key: 'Backspace' })
        expect(onRemove).toHaveBeenCalledWith('c', expect.any(Function))
        expect(onSelect).toHaveBeenLastCalledWith('c', {})
      })
    })

    it('hands the menu the row it was opened on, so an action can tell the two blocks apart', () => {
      const renderMenu = vi.fn(() => null)
      render(
        <TrackList
          tracks={rows()}
          selectedId={null}
          selectedIds={new Set()}
          outputFormat="aiff"
          bindings={bindings}
          onSelect={vi.fn()}
          onActivate={vi.fn()}
          onPlayKey={vi.fn()}
          onRemove={vi.fn()}
          onSwipeRemove={vi.fn()}
          onAcceptReview={vi.fn()}
          onPrefetch={vi.fn()}
          renderMenu={renderMenu}
          separatorBefore={breaks}
        />,
      )
      fireEvent.contextMenu(screen.getAllByTestId('track-row')[2])
      expect(renderMenu).toHaveBeenLastCalledWith(
        expect.objectContaining({ rowKey: 'c~1' }),
        expect.any(Function),
      )
    })
  })

  it('shows the track title and artist', () => {
    renderList([track({ id: 'a', meta: { title: 'Song A', artist: 'Artist A' } })])
    expect(screen.getByText('Song A')).toBeInTheDocument()
    expect(screen.getByTestId('track-artist')).toHaveTextContent('Artist A')
  })

  // A high-confidence auto-match shows the applied sparkle; a review-tier one shows a
  // distinct flag so the user knows to confirm it in the editor before trusting the tags.
  it('flags a review-tier auto-match for the user to confirm', () => {
    renderList([track({ id: 'a', matchReview: true, matchConfidence: 0.7 })])
    expect(screen.getByTestId('track-match-review')).toBeInTheDocument()
    expect(screen.queryByTestId('track-automatched')).not.toBeInTheDocument()
  })

  // The sweep falls back from Discogs to Bandcamp and Deezer, so a sparkle claiming
  // "from Discogs" on a Bandcamp hit sends the user to verify the wrong catalog. A row
  // restored without its provider must not guess one either.
  it('names the source that actually auto-matched the row, and none when unknown', () => {
    renderList([
      track({ id: 'a', autoMatched: true, matchProvider: 'bandcamp', matchConfidence: 0.96 }),
      track({ id: 'b', autoMatched: true, matchConfidence: 0.9 }),
    ])
    const sparks = screen.getAllByTestId('track-automatched')
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.focusIn(sparks[0])
    expect(screen.getByRole('tooltip')).toHaveTextContent('Auto-matched from Bandcamp · 96%')
    fireEvent.focusOut(sparks[0])
    fireEvent.focusIn(sparks[1])
    expect(screen.getByRole('tooltip')).toHaveTextContent(/^Auto-matched · 90%$/)
  })

  // The spark is the click the sweep promised: useAutoMatch stores the release so the
  // suggestion can be accepted "in one action (shortcut or click)", but the click never
  // existed — the spark was inert, accept-review ships with no default chord, and the
  // only path was hunting the command palette while the release sat loaded and unused.
  it('accepts the review suggestion when its spark is clicked', () => {
    const { onAcceptReview, onSelect } = renderList([
      track({ id: 'a', matchReview: true, matchConfidence: 0.7 }),
    ])
    fireEvent.click(screen.getByTestId('track-match-review'))
    expect(onAcceptReview).toHaveBeenCalledWith('a')
    // The click must not double as a row select: accepting 40 sparks in a sweep should
    // not drag the editor through 40 remounts.
    expect(onSelect).not.toHaveBeenCalled()
  })

  // Once the user (or a later high match) actually tags the track, the pending-review flag
  // is moot — the row must not keep nagging to confirm an already-applied match.
  it('hides the review flag once the track has been matched', () => {
    renderList([track({ id: 'a', matchReview: true, matched: true })])
    expect(screen.queryByTestId('track-match-review')).not.toBeInTheDocument()
  })

  // A file whose tag read failed shows only its file-name parse — without a mark, that row
  // is indistinguishable from a file that simply has no tags, and the user would retag by
  // hand data that was actually there. The mark must vanish once a re-read succeeds.
  it('marks a row whose metadata read failed, and only that row', () => {
    renderList([track({ id: 'a', metaReadFailed: true }), track({ id: 'b' })])
    expect(screen.getAllByTestId('track-meta-failed')).toHaveLength(1)
  })

  // A Tracks row whose file is gone since (its folder deleted or renamed) can't be played,
  // converted or analysed; the row says so by itself, dimmed as rekordbox dims its own,
  // instead of a notice that counted them without saying which.
  it('dims the row of a track whose file is gone, and only that row', () => {
    renderList([
      track({ id: 'a', metaReadFailed: true, metaFileMissing: true }),
      track({ id: 'b' }),
    ])
    const [a, b] = screen.getAllByTestId('track-row')
    expect(a).toHaveAttribute('data-file-missing', 'true')
    expect(b).not.toHaveAttribute('data-file-missing')
  })

  it('says the file is no longer there rather than unreadable when it was moved or deleted', () => {
    renderList([track({ id: 'a', metaReadFailed: true, metaFileMissing: true })])
    expect(screen.getByTestId('track-meta-failed')).toBeInTheDocument()
    expect(screen.getAllByRole('option')[0]).toHaveTextContent(i18n.t('errors.fileMissing'))
    expect(screen.getAllByRole('option')[0]).not.toHaveTextContent(
      i18n.t('trackList.metaReadFailed'),
    )
  })

  it('says a file it may not open needs permission rather than calling it unreadable', () => {
    renderList([track({ id: 'a', metaReadFailed: true, metaDenied: true })])
    expect(screen.getAllByRole('option')[0]).toHaveTextContent(i18n.t('errors.fileDenied'))
  })

  it('marks a row whose audio could not be read, so the files the quality sweep skipped can be found in a long list', () => {
    renderList([track({ id: 'a', analyzeFailed: true }), track({ id: 'b' })])
    expect(screen.getAllByTestId('track-audio-failed')).toHaveLength(1)
    expect(screen.getAllByRole('option')[0]).toHaveTextContent(i18n.t('trackList.audioReadFailed'))
  })

  it('shows a single mark naming the audio when both the tags and the audio failed, so the row never stacks two warnings', () => {
    renderList([track({ id: 'a', analyzeFailed: true, metaReadFailed: true })])
    expect(screen.getAllByTestId('track-audio-failed')).toHaveLength(1)
    expect(screen.queryByTestId('track-meta-failed')).not.toBeInTheDocument()
  })

  it('shows the stable list label, not in-progress metadata edits', () => {
    // The label freezes what the row was when imported (or last applied a match), so typing
    // a new title into the editor on the right never renames the pill on the left mid-edit.
    renderList([track({ id: 'a', listLabel: 'Frozen Name', meta: { title: 'Edited Title' } })])
    expect(screen.getByText('Frozen Name')).toBeInTheDocument()
    expect(screen.queryByText('Edited Title')).not.toBeInTheDocument()
  })

  it('falls back to the file name and a no-artist label when metadata is empty', () => {
    renderList([track({ id: 'untitled' })])
    expect(screen.getByText('untitled.wav')).toBeInTheDocument()
    expect(screen.getByTestId('track-artist')).toHaveTextContent('No artist')
  })

  // Title and artist truncate in the narrow column, but they shared the row through two
  // separate tooltips that could both show as the pointer crossed between the stacked
  // lines. Title and artist now carry the same tooltip, each copy scoped to its text — not
  // the flex-1 layout slot, which stretches past a short title and used to fire the tooltip
  // across the empty tail. Like Finder, the name is only repeated when the row cannot read
  // it whole: with everything visible the tooltip would just echo the row.
  it('names the row on hover only when its title or artist is cut', () => {
    const cut = (el: HTMLElement) => {
      Object.defineProperty(el, 'scrollWidth', { value: 300, configurable: true })
      Object.defineProperty(el, 'clientWidth', { value: 100, configurable: true })
    }
    renderList([
      track({
        id: 'a',
        listLabel: 'Frozen Name',
        meta: { title: 'Edited Title', artist: 'Boards of Canada' },
      }),
    ])
    expect(hoverTooltip(screen.getByTestId('track-title'))).toBeNull()
    cut(screen.getByTestId('track-artist'))
    expect(hoverTooltip(screen.getByTestId('track-title'))).toBe('Frozen Name · Boards of Canada')
    expect(hoverTooltip(screen.getByTestId('track-artist'))).toBe('Frozen Name · Boards of Canada')
  })

  it('drags a row out to external apps using its source file and cover', () => {
    // DJs drop a track straight onto Spek to eyeball its spectrum without exporting
    // first, so the row hands the OS the untouched source path on dragstart. The
    // draggable element is the row wrapper, not the button: Chromium won't start a native
    // drag from a <button>, so dragging it must lift the whole row. The cover rides
    // along so the OS drag thumbnail is the track's art, not a generic icon.
    renderList([track({ id: 'a', embeddedCover: 'data:image/jpeg;base64,AAA' })])
    const li = screen.getByTestId('track-row').closest('[draggable]')
    expect(li).toHaveAttribute('draggable', 'true')
    expect(screen.getByTestId('track-row')).not.toHaveAttribute('draggable')
    fireEvent.dragStart(li as Element)
    expect(api.startTrackDrag).toHaveBeenCalledWith(['/music/a.wav'], 'data:image/jpeg;base64,AAA')
  })

  // The OS drag has to start on the gesture; resolving the files' other spellings in main
  // goes after it, never in front of it.
  it('starts the OS drag before asking main for the dragged files spellings', () => {
    renderList([track({ id: 'a' })])
    fireEvent.dragStart(screen.getByTestId('track-row').closest('[draggable]') as Element)
    expect(api.startTrackDrag.mock.invocationCallOrder[0]).toBeLessThan(
      api.pathAliases.mock.invocationCallOrder[0],
    )
  })

  it('drags every selected file out when the dragged row is part of the selection', () => {
    // Dragging one of several selected rows lifts the whole selection (Finder's rule),
    // so a DJ can drop a batch onto another app at once. List order is preserved.
    renderList([track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })], 'a', ['a', 'b'])
    const li = screen.getAllByTestId('track-row')[0].closest('[draggable]')
    fireEvent.dragStart(li as Element)
    expect(api.startTrackDrag).toHaveBeenCalledWith(['/music/a.wav', '/music/b.wav'], undefined)
  })

  it('drags only the row under the cursor when it is not part of the selection', () => {
    // Dragging an unselected row must not sweep up the current selection — it lifts just
    // that one file, matching how Finder treats a drag that starts off the selection.
    renderList([track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })], 'a', ['a', 'b'])
    const li = screen.getAllByTestId('track-row')[2].closest('[draggable]')
    fireEvent.dragStart(li as Element)
    expect(api.startTrackDrag).toHaveBeenCalledWith(['/music/c.wav'], undefined)
  })

  it('shows the album art so a crate can be scanned by cover, not just by name', () => {
    renderList([track({ id: 'a', embeddedCover: 'file:///cover.jpg' })])
    expect(screen.getByTestId('track-cover')).toHaveAttribute('src', 'file:///cover.jpg')
    expect(screen.queryByTestId('track-cover-placeholder')).toBeNull()
  })

  it('falls back to a placeholder thumbnail when the track has no cover', () => {
    renderList([track({ id: 'a' })])
    expect(screen.queryByTestId('track-cover')).toBeNull()
    expect(screen.getByTestId('track-cover-placeholder')).toBeInTheDocument()
  })

  // In the 32 px compact box the number badge covers half of the centred note, so the
  // two glyphs read as a smudge; the number already fills the box and says "no cover".
  it('drops the empty cover note in compact density when the row shows its number', () => {
    renderList([track({ id: 'a' })], null, [], {
      positions: [3],
      showWaves: false,
      density: 'compact',
    })
    expect(screen.getByTestId('track-cover-placeholder')).toBeInTheDocument()
    expect(screen.queryByTestId('track-cover-placeholder-note')).toBeNull()
  })

  it('keeps the empty cover note with the number in normal density, where the box holds both', () => {
    renderList([track({ id: 'a' })], null, [], { positions: [3], showWaves: false })
    expect(screen.getByTestId('track-cover-placeholder-note')).toBeInTheDocument()
  })

  it('keeps the empty cover note in compact density when the row shows no number', () => {
    renderList([track({ id: 'a' })], null, [], { showWaves: false, density: 'compact' })
    expect(screen.getByTestId('track-cover-placeholder-note')).toBeInTheDocument()
  })

  it('keeps the empty cover note with waves, where the 48 px compact box holds both glyphs', () => {
    renderList([track({ id: 'a' })], null, [], {
      positions: [3],
      showWaves: true,
      density: 'compact',
    })
    expect(screen.getByTestId('track-cover-placeholder-note')).toBeInTheDocument()
  })

  it('keeps the empty cover note while converting, when the number is not drawn', () => {
    renderList([track({ id: 'a', status: 'processing', stage: 'converting' })], null, [], {
      positions: [3],
      showWaves: false,
      density: 'compact',
    })
    expect(screen.getByTestId('track-cover-placeholder-note')).toBeInTheDocument()
  })

  // The row is a view of the file on disk, so it shows the cover embedded in the file —
  // never the one the user dropped into the editor form. coverUrl is the live/edited
  // field (the form and a release match write it); the row reads embeddedCover, the art
  // captured once at import and never overwritten, so editing the artwork can't repaint
  // the crate behind the user's back.
  it('shows the embedded cover, not the edited one the form wrote', () => {
    renderList([track({ id: 'a', embeddedCover: 'file:///original.jpg', coverUrl: 'blob:edited' })])
    expect(screen.getByTestId('track-cover')).toHaveAttribute('src', 'file:///original.jpg')
  })

  // Art fetched from Apple Music at import belongs on the row for the same reason the
  // file's own does: it was captured once, at import, and describes the track rather than
  // anything the user edited. Over half a real library carries no embedded picture (almost
  // all WAVs) while Music holds the art, and those rows showed the placeholder while the
  // editor showed the cover — reported with a screenshot of exactly that.
  it('shows art captured from the library at import', () => {
    renderList([track({ id: 'a', embeddedCover: 'data:image/jpeg;base64,FROMMUSIC' })])
    expect(screen.getByTestId('track-cover')).toHaveAttribute(
      'src',
      'data:image/jpeg;base64,FROMMUSIC',
    )
  })

  // A file with no embedded art shows the placeholder even after the user drops a cover
  // in the form — the row must not borrow the edited coverUrl to fill the gap, or the
  // form would leak into the crate for exactly those tracks.
  it('keeps the placeholder when the file has no embedded art, ignoring an edited cover', () => {
    renderList([track({ id: 'a', coverUrl: 'blob:edited' })])
    expect(screen.queryByTestId('track-cover')).toBeNull()
    expect(screen.getByTestId('track-cover-placeholder')).toBeInTheDocument()
  })

  it('shows the stage progress only while a track is processing', () => {
    renderList([
      track({ id: 'busy', status: 'processing', stage: 'converting' }),
      track({ id: 'idle' }),
    ])
    const stages = screen.getAllByTestId('track-stage')
    expect(stages).toHaveLength(1)
    expect(stages[0]).toHaveTextContent(/AIFF/)
  })

  // A track converted via the Export menu carries its own chosen format; the
  // stage label must show that, not the Settings default, or it lies about what
  // the user picked.
  // The bar is a bare coloured span, so a screen reader heard the stage but never how far
  // the conversion had come. The option flattens any role inside it, so the amount is
  // spoken as text rather than as a nested progressbar.
  it('speaks how far a processing track has come', () => {
    renderList([track({ id: 'busy', status: 'processing', stage: 'converting' })])
    expect(screen.getByRole('option')).toHaveTextContent(
      i18n.t('trackList.progress', { percent: 55 }),
    )
  })

  // The ring round the cover is the only visual measure of how far a conversion has come,
  // so it has to advance with each phase; a ring stuck at one value would read as a stall.
  it('fills the ring round the cover as the conversion moves through its phases', () => {
    renderList([
      track({ id: 'a', status: 'processing', stage: 'cover' }),
      track({ id: 'b', status: 'processing', stage: 'converting' }),
      track({ id: 'c', status: 'processing', stage: 'appleMusic' }),
    ])
    const rings = screen.getAllByTestId('track-progress-ring')
    expect(rings.map((r) => r.style.getPropertyValue('--progress'))).toEqual([
      '0.2',
      '0.55',
      '0.85',
    ])
  })

  // The stage used to be a line of words where the wave goes. The row now shows the
  // conversion as the wave filling in, and the words are only spoken, so nothing on screen
  // is text the DJ has to read while it runs.
  it('shows a converting track as its wave filling in, and only speaks the stage', () => {
    renderList([track({ id: 'busy', status: 'processing', stage: 'appleMusic' })])
    const stage = screen.getByTestId('track-stage')
    expect(stage).toContainElement(screen.getByTestId('track-convert-fill'))
    expect(screen.getByTestId('track-convert-fill').style.clipPath).toBe('inset(0px 15% 0px 0px)')
    expect(screen.getByTestId('track-stage-spoken')).toHaveTextContent('Adding to Apple Music…')
    expect(stage.textContent).toBe(screen.getByTestId('track-stage-spoken').textContent)
  })

  it('labels the stage with the track’s own format over the default', () => {
    renderList([track({ id: 'busy', status: 'processing', stage: 'converting', format: 'mp3' })])
    expect(screen.getByTestId('track-stage')).toHaveTextContent(/MP3/)
  })

  it('shows the track length so similar takes can be told apart by time', () => {
    // Vinyl rips of one title differ mostly by length (radio edit vs extended
    // mix); surfacing the duration on the row lets the user pick by time.
    renderList([track({ id: 'a', duration: 287 })])
    expect(screen.getByTestId('track-duration')).toHaveTextContent('4:47')
  })

  // A key lands while an analysis sweeps the list: a pill that appeared from nothing pushed the
  // marks and cut the artist shorter, row after row. Its place is as wide as the widest key of
  // the notation from the start, with a key or without one yet.
  it('keeps the key place on a row before its key is known', () => {
    renderList([
      track({ id: 'a', meta: { title: 'A', artist: 'B' } as TrackMetadata }),
      track({ id: 'b', meta: { title: 'C', artist: 'D', key: '8A' } as TrackMetadata }),
    ])
    const [bare, keyed] = screen.getAllByTestId('track-key-slot')
    expect(within(bare).queryByTestId('track-key')).toBeNull()
    expect(within(keyed).getByTestId('track-key')).toHaveTextContent(/^8A$/)
    for (const slot of [bare, keyed]) {
      const sizers = within(slot).getAllByTestId('track-key-sizer')
      expect(sizers.map((sizer) => sizer.textContent)).toContain('12A')
      for (const sizer of sizers) expect(sizer).toHaveAttribute('aria-hidden', 'true')
    }
  })

  it('shows the key as a pill before the format, on the artist line, so it reads as part of the track and the title keeps its width', () => {
    renderList([
      track({
        id: 'a',
        inputPath: '/m/a.mp3',
        duration: 287,
        meta: { title: 'A', artist: 'B', key: ' 11A ' } as TrackMetadata,
      }),
    ])
    const key = screen.getByTestId('track-key')
    expect(key).toHaveTextContent(/^11A$/)
    expect(screen.getByTestId('track-detail-line')).toContainElement(key)
    expect(screen.getByTestId('track-title-line')).not.toContainElement(key)
    expect(
      key.compareDocumentPosition(screen.getByTestId('track-format-slot')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // In a Similar to list the DJ is looking for the next track to mix in: a key that mixes
  // with the starting one has to stand out without reading each pill.
  it('marks the key pills that mix with the given key and leaves the others plain', () => {
    renderList(
      [
        track({ id: 'fits', meta: { title: 'A', artist: 'B', key: 'F#' } as TrackMetadata }),
        track({ id: 'clash', meta: { title: 'C', artist: 'D', key: 'Cm' } as TrackMetadata }),
      ],
      null,
      [],
      { fitsKey: 'C#' },
    )
    const [fits, clash] = screen.getAllByTestId('track-key')
    expect(fits).toHaveAttribute('data-fits')
    expect(clash).not.toHaveAttribute('data-fits')
  })

  it('marks no key pill outside a Similar to list', () => {
    renderList([track({ id: 'a', meta: { title: 'A', artist: 'B', key: 'F#' } as TrackMetadata })])
    expect(screen.getByTestId('track-key')).not.toHaveAttribute('data-fits')
  })

  it('lets the DJ read a free-text key tag the pill had to cut, on hover', () => {
    renderList([
      track({
        id: 'a',
        duration: 287,
        meta: { title: 'A', artist: 'B', key: 'F#m (11A) Energy 7' } as TrackMetadata,
      }),
    ])
    expect(hoverTooltip(screen.getByTestId('track-key'))).toEqual('F#m (11A) Energy 7')
  })

  it('raises no tooltip on a key the pill shows whole, so hovering the column stays quiet', () => {
    renderList([
      track({
        id: 'a',
        duration: 287,
        meta: { title: 'A', artist: 'B', key: '8A' } as TrackMetadata,
      }),
    ])
    expect(hoverTooltip(screen.getByTestId('track-key'))).toBeNull()
  })

  it('writes the key in the notation chosen in Settings, so the list reads like the DJ software', () => {
    renderList(
      [
        track({
          id: 'a',
          duration: 287,
          meta: { title: 'A', artist: 'B', key: '8A' } as TrackMetadata,
        }),
      ],
      null,
      [],
      { keyNotation: 'musical' },
    )
    expect(screen.getByTestId('track-key')).toHaveTextContent(/^Am$/)
  })

  it('draws no pill on a track without key, so an empty one never reads as a missing value', () => {
    renderList([
      track({
        id: 'a',
        inputPath: '/m/a.mp3',
        duration: 287,
        meta: { title: 'A', artist: 'B', key: '8A' } as TrackMetadata,
      }),
      track({
        id: 'b',
        inputPath: '/m/b.mp3',
        duration: 300,
        meta: { title: 'C', artist: 'D' } as TrackMetadata,
      }),
    ])
    expect(screen.getAllByTestId('track-key')).toHaveLength(1)
    expect(within(screen.getAllByTestId('track-key-slot')[1]).queryByTestId('track-key')).toBeNull()
  })

  // The program's cues of a track analysed on another audio sit on that audio's timeline: drawn
  // on the row's wave of this file, they show moments the file does not have.
  // The words of a state do not fit the row's slot in every language: the state is a mark,
  // named in full for the screen reader and the tooltip, and the numbers of other notes stay.
  it('draws a note given as a mark as its icon alone, named by its sentence', () => {
    const sentence = 'rekordbox analysed other audio. Analyse it again there.'
    renderList([track({ id: 'a', inputPath: '/music/a.mp3', fileName: 'a' })], null, [], {
      noteOf: () => [{ text: sentence, title: sentence, icon: true }],
    })
    const note = screen.getByTestId('track-note')
    expect(note).toHaveAccessibleName(sentence)
    expect(note).not.toHaveTextContent(sentence)
  })

  // Which end the seconds are cut from is the whole point of the note, and the arrow alone says it.
  it('puts the arrow of the end each silence note is about on its outer side, and names the end', () => {
    renderList([track({ id: 'a', inputPath: '/music/a.mp3', fileName: 'a' })], null, [], {
      noteOf: () => [
        { text: '2,1 s', title: '2,1 s de silencio al inicio', side: 'start', soft: true },
        { text: '8,4 s', title: '8,4 s de silencio al final', side: 'end', soft: true },
      ],
    })
    const [start, end] = screen.getAllByTestId('track-note')
    expect(start).toHaveAccessibleName('2,1 s de silencio al inicio')
    expect(end).toHaveAccessibleName('8,4 s de silencio al final')
    expect(within(start).getByTestId('note-side-start').nextSibling).toHaveTextContent('2,1 s')
    expect(within(end).getByTestId('note-side-end').previousSibling).toHaveTextContent('8,4 s')
  })

  // The silence of both ends is wider than the room a list at its narrowest leaves, 300 px, and
  // the format was pushed out of the row. The figures are what the filter is asked for, so the
  // format is what steps aside, and only on the rows with two notes.
  it('lets the format give way to the notes of both ends in a narrow list', () => {
    const side = (end: 'start' | 'end') => ({
      text: '9,9 s',
      title: end,
      side: end,
      soft: true as const,
    })
    renderList(
      ['both', 'one'].map((id) => track({ id, inputPath: `/music/${id}.mp3`, fileName: id })),
      null,
      [],
      { noteOf: (t) => (t.id === 'both' ? [side('start'), side('end')] : [side('start')]) },
    )
    const [both, one] = screen.getAllByTestId('track-format-slot')
    expect(both).toHaveClass('@max-[16.5rem]:hidden')
    expect(both.closest('.\\@container')).not.toBeNull()
    expect(one).not.toHaveClass('@max-[16.5rem]:hidden')
  })

  it('draws no cue flags on the wave of a row whose program analysed another audio', () => {
    const cued = (id: string) =>
      track({
        id,
        inputPath: `/music/${id}.mp3`,
        fileName: id,
        duration: 287,
        meta: { title: id, artist: 'DJ' } as TrackMetadata,
        sourcePreview: {
          title: id,
          artist: 'DJ',
          durationSec: 287,
          cues: [{ ms: 1000, kind: 1, color: null }],
        },
      })
    renderList([cued('other'), cued('same')], null, [], {
      otherAudioOf: (t) => t.id === 'other',
    })
    expect(screen.getAllByTestId('track-hot-cue')).toHaveLength(1)
  })

  it('gives the artist its own line under the title so it fits a narrow list, with the wave below and the cover beside all three', () => {
    renderList([
      track({
        id: 'a',
        inputPath: '/music/a.mp3',
        fileName: 'a',
        duration: 287,
        meta: { title: 'Dance 4 Me', artist: 'DJ Miguel' } as TrackMetadata,
        sourcePreview: {
          title: 'Dance 4 Me',
          artist: 'DJ Miguel',
          durationSec: 287,
          cues: [{ ms: 1000, kind: 1, color: null }],
        },
      }),
    ])
    const titleLine = screen.getByTestId('track-title-line')
    const detailLine = screen.getByTestId('track-detail-line')
    const waveLine = screen.getByTestId('track-wave-line')
    expect(titleLine).toContainElement(screen.getByTestId('track-duration'))
    expect(titleLine).not.toContainElement(screen.getByTestId('track-artist'))
    expect(detailLine).toContainElement(screen.getByTestId('track-artist'))
    expect(detailLine).toContainElement(screen.getByTestId('track-format'))
    expect(screen.getByTestId('track-artist')).toHaveTextContent(/^DJ Miguel$/)
    expect(waveLine).toContainElement(screen.getByTestId('track-hot-cue'))
    expect(
      titleLine.compareDocumentPosition(detailLine) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      detailLine.compareDocumentPosition(waveLine) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const column = waveLine.parentElement as HTMLElement
    expect(column).toContainElement(titleLine)
    expect(column).toContainElement(detailLine)
    expect(column.parentElement).toBe(screen.getByTestId('track-status').parentElement)
  })

  it('keeps the wave line for a row with no wave, so the list does not jump', () => {
    renderList([track({ id: 'a' })])
    expect(screen.getByTestId('track-wave-line')).toBeInTheDocument()
    expect(screen.queryByTestId('track-wave-bars')).toBeNull()
  })

  it('says which Engine DJ tracks Engine has not analysed yet, in Engine’s name', () => {
    const preview = { title: 'A', artist: '', durationSec: 200, cues: [] }
    renderList([
      track({
        id: 'new',
        programs: ['engine'],
        previewOf: 'engine',
        sourcePreview: { ...preview, unanalysed: true },
      }),
      track({ id: 'done', programs: ['engine'], previewOf: 'engine', sourcePreview: preview }),
    ])
    const rows = screen.getAllByTestId('track-wave-line')
    expect(within(rows[0]).getByTestId('track-unanalyzed')).toBeInTheDocument()
    expect(
      within(rows[0]).getByRole('img', { name: 'Not analyzed in Engine DJ' }),
    ).toBeInTheDocument()
    expect(within(rows[1]).queryByTestId('track-unanalyzed')).toBeNull()
  })

  it('says which rekordbox tracks still need analysing, and says nothing for files outside rekordbox', () => {
    const preview = { title: 'A', artist: '', durationSec: 200, cues: [] }
    renderList([
      track({ id: 'new', programs: ['rekordbox'], previewOf: 'rekordbox', sourcePreview: preview }),
      track({
        id: 'done',
        programs: ['rekordbox'],
        previewOf: 'rekordbox',
        sourcePreview: { ...preview, analysisPath: '/share/ANLZ0000.DAT' },
      }),
      track({ id: 'file' }),
      track({ id: 'engine', previewOf: 'engine', sourcePreview: preview }),
    ])
    const rows = screen.getAllByTestId('track-wave-line')
    expect(within(rows[0]).getByTestId('track-unanalyzed')).toBeInTheDocument()
    expect(within(rows[1]).queryByTestId('track-unanalyzed')).toBeNull()
    expect(within(rows[2]).queryByTestId('track-unanalyzed')).toBeNull()
    expect(within(rows[3]).queryByTestId('track-unanalyzed')).toBeNull()
  })

  it('draws the cues of a track waiting for rekordbox hollow', () => {
    const t = track({
      id: 'a',
      inputPath: '/music/a.mp3',
      duration: 200,
      sourcePreview: {
        title: 'A',
        artist: '',
        durationSec: 200,
        cues: [{ ms: 1000, kind: 1, color: null }],
      },
    })
    renderList([t], null, [], { pendingCuePaths: new Set(['/music/a.mp3']) })
    expect(screen.getByTestId('track-wave')).toHaveAttribute('data-pending', 'true')
  })

  it('marks the row of a track with unsaved cues, so a forgotten Guardar shows in the list', () => {
    renderList([track({ id: 'a', duration: 200 }), track({ id: 'b', duration: 200 })], null, [], {
      unsavedCueIds: new Set(['b']),
    })
    const rows = screen.getAllByTestId('track-wave-line')
    expect(within(rows[0]).queryByTestId('track-cues-unsaved')).toBeNull()
    expect(within(rows[1]).getByTestId('track-cues-unsaved')).toHaveTextContent('Cues not saved')
  })

  // Working through a long crate over several days, the eye finds where it got to.
  it('marks the row of a track already heard', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
      playedPaths: new Set(['/music/b.wav']),
    })
    const rows = screen.getAllByTestId('track-row')
    expect(within(rows[0]).queryByTestId('track-played')).toBeNull()
    expect(within(rows[1]).getByTestId('track-played')).toHaveTextContent('Played')
  })

  // Only proposals are something to act on, so only they take a visible chip; "no analysis",
  // "already marked" and "no proposals" are nothing to do, and printing them on every row
  // buried the rows that need a look. They stay spoken for a screen reader.
  it('shows a chip only on rows with proposals to look at, and only speaks what Auto marcar left on the rest', () => {
    renderList(
      ['a', 'b', 'c', 'd', 'e'].map((id) => track({ id, duration: 200 })),
      null,
      [],
      {
        autoMarkById: new Map<string, AutoMark>([
          [
            'a',
            {
              kind: 'proposed',
              proposals: [50000, 100000].map((ms) => ({ ms, sure: true, quietBars: 8 })),
            },
          ],
          ['b', { kind: 'unanalysed' }],
          ['c', { kind: 'marked' }],
          ['d', { kind: 'none' }],
        ]),
      },
    )
    const chips = screen
      .getAllByTestId('track-wave-line')
      .map((row) => within(row).queryByTestId('track-auto-mark')?.textContent ?? null)
    expect(chips).toEqual(['2 proposals', null, null, null, null])
    const spoken = screen
      .getAllByTestId('track-wave-line')
      .map((row) => within(row).queryByTestId('track-auto-mark-status')?.textContent ?? null)
    expect(spoken).toEqual([null, 'No analysis', 'Already marked', 'No proposals', null])
  })

  // Proposals land after a sweep: the chip set beside the wave shrank it and slid every cue
  // and proposal sideways. It sits over the wave's end instead, so the wave keeps its width.
  it('lays the proposals chip over the wave, never beside it', () => {
    renderList([track({ id: 'a', duration: 200 })], null, [], {
      autoMarkById: new Map<string, AutoMark>([
        [
          'a',
          { kind: 'proposed', proposals: [50000].map((ms) => ({ ms, sure: true, quietBars: 8 })) },
        ],
      ]),
    })
    expect(screen.getByTestId('track-wave-box')).toContainElement(
      screen.getByTestId('track-auto-mark'),
    )
  })

  it('keeps the unsaved dot next to the chip once some proposals are accepted', () => {
    renderList([track({ id: 'a', duration: 200 })], null, [], {
      unsavedCueIds: new Set(['a']),
      autoMarkById: new Map<string, AutoMark>([
        [
          'a',
          { kind: 'proposed', proposals: [50000].map((ms) => ({ ms, sure: true, quietBars: 8 })) },
        ],
      ]),
    })
    const row = screen.getByTestId('track-wave-line')
    expect(within(row).getByTestId('track-cues-unsaved')).toBeInTheDocument()
    expect(within(row).getByTestId('track-auto-mark')).toHaveTextContent('1 proposal')
    expect(within(row).getAllByTestId('track-wave-proposal')).toHaveLength(1)
  })

  it('shrinks the cover with the row when the waves are off in Compact, or a 40 px cover would hold the row at its old height', () => {
    renderList([track({ id: 'a', embeddedCover: 'file:///cover.jpg' })], null, [], {
      showWaves: false,
    })
    expect(screen.getByTestId('track-cover')).toHaveAttribute('data-waves', 'false')
    expect(screen.getByTestId('track-row')).toHaveAttribute('data-waves', 'false')
  })

  // Hiding the waves is asking for short rows: the cue marks go with them, and what still
  // needs the user (unsaved cues, Auto's proposals) moves up to the artist line.
  it('drops the cue marks with the waves and keeps what still needs a look on the artist line', () => {
    renderList(
      [
        track({
          id: 'a',
          duration: 200,
          sourcePreview: {
            title: 'A',
            artist: 'B',
            durationSec: 200,
            cues: [{ ms: 1000, kind: 1, color: null }],
          },
        }),
      ],
      null,
      [],
      {
        showWaves: false,
        unsavedCueIds: new Set(['a']),
        autoMarkById: new Map<string, AutoMark>([
          [
            'a',
            {
              kind: 'proposed',
              proposals: [50000].map((ms) => ({ ms, sure: true, quietBars: 8 })),
            },
          ],
        ]),
      },
    )
    expect(screen.queryByTestId('track-wave-line')).toBeNull()
    expect(screen.queryByTestId('track-hot-cue')).toBeNull()
    const detail = screen.getByTestId('track-detail-line')
    expect(within(detail).getByTestId('track-cues-unsaved')).toBeInTheDocument()
    expect(within(detail).getByTestId('track-auto-mark')).toHaveTextContent('1 proposal')
  })

  it('omits the duration until it has been probed', () => {
    renderList([track({ id: 'a' })])
    expect(screen.queryByTestId('track-duration')).toBeNull()
  })

  // Sorted by BPM, a list that hides each track's BPM leaves the DJ guessing where the 124s
  // end. The value the list is sorted on takes the duration's place beside the title.
  it('shows the sorted value where the duration goes', () => {
    renderList([track({ id: 'a', duration: 287, meta: { bpm: '124' } })], null, [], {
      sortBy: 'bpm',
      sortDir: 'desc',
    })
    expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(/^124$/)
  })

  it('shows the genre, the album or the track number a list is sorted on', () => {
    const meta = { genre: 'Deep House', album: 'Strings of Life', trackNumber: 'A2' }
    for (const sortBy of ['genre', 'album', 'trackNumber'] as const) {
      renderList([track({ id: 'a', duration: 287, meta })], null, [], { sortBy, sortDir: 'asc' })
      expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(meta[sortBy])
      cleanup()
    }
  })

  it('names the order on the dash of a track without that value', () => {
    for (const [sortBy, name] of [
      ['genre', 'Genre'],
      ['album', 'Album'],
      ['trackNumber', 'Track No.'],
    ] as const) {
      renderList([track({ id: 'a' })], null, [], { sortBy, sortDir: 'asc' })
      expect(hoverTooltip(screen.getByTestId('track-figure'))).toBe(name)
      cleanup()
    }
  })

  // A long genre is cut so the title keeps its room: hovering it says it whole.
  it('tells a genre too long for its slot in its tooltip', () => {
    renderList([track({ id: 'a', meta: { genre: 'Melodic House & Techno' } })], null, [], {
      sortBy: 'genre',
      sortDir: 'asc',
    })
    expect(hoverTooltip(screen.getByTestId('track-figure'))).toBe('Melodic House & Techno')
  })

  // A tag that is not a year is kept as the file holds it, and one of a sentence left the title
  // a couple of letters.
  it('cuts a year or a track number of any length, and tells it whole in the tooltip', () => {
    const meta = { year: 'Late 1980s (recorded), 2019 (issued)', trackNumber: 'Side A, track 3' }
    for (const sortBy of ['year', 'trackNumber'] as const) {
      renderList([track({ id: 'a', meta })], null, [], { sortBy, sortDir: 'asc' })
      expect(screen.getByTestId('track-duration-slot')).toHaveClass('max-w-[88px]')
      expect(screen.getByText(meta[sortBy])).toHaveClass('truncate')
      expect(hoverTooltip(screen.getByTestId('track-figure'))).toBe(meta[sortBy])
      cleanup()
    }
  })

  it('still names the figure on a plain year', () => {
    renderList([track({ id: 'a', meta: { year: '1998' } })], null, [], {
      sortBy: 'year',
      sortDir: 'asc',
    })
    expect(hoverTooltip(screen.getByTestId('track-figure'))).toBe('Year')
  })

  // Without a direction of its own an Arabic genre is cut at its start.
  it('lets the genre and the album take the direction of their own script', () => {
    const meta = { genre: 'موسيقى إلكترونية شرقية', album: 'ليالي القاهرة' }
    for (const sortBy of ['genre', 'album'] as const) {
      renderList([track({ id: 'a', meta })], null, [], { sortBy, sortDir: 'asc' })
      expect(screen.getByText(meta[sortBy])).toHaveAttribute('dir', 'auto')
      cleanup()
    }
  })

  // Programs write 0 for a year they do not know, and a tag of spaces drew a figure with
  // nothing to read or click.
  it('marks a year of 0 and a blank album as missing', () => {
    for (const [sortBy, meta] of [
      ['year', { year: '0' }],
      ['album', { album: '   ' }],
    ] as const) {
      renderList([track({ id: 'a', meta })], null, [], { sortBy, sortDir: 'asc' })
      expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(/^–$/)
      cleanup()
    }
    renderList([track({ id: 'a', meta: { year: '0' } })], null, [], {
      player: true,
      columns: true,
      playerColumns: { shown: ['title', 'year'], widths: {} },
    })
    expect(screen.getByTestId('row-col-year')).toBeEmptyDOMElement()
  })

  it('keeps the duration for a sort with no figure of its own', () => {
    renderList([track({ id: 'a', duration: 287, meta: { bpm: '124' } })], null, [], {
      sortBy: 'artist',
      sortDir: 'asc',
    })
    expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(/^4:47$/)
  })

  // Any order can leave the DJ wanting another figure on screen: a click on the selected
  // row's figure moves every row to the next one, as the iPhone's Stocks app does.
  it('moves every row to the next figure when the selected row’s figure is clicked', () => {
    const { onSelect } = renderList(
      [
        track({ id: 'a', duration: 287, meta: { bpm: '124', year: '1998' } }),
        track({ id: 'b', duration: 300, meta: { bpm: '128', year: '2019' } }),
      ],
      'a',
      ['a'],
      { sortBy: 'bpm', sortDir: 'desc' },
    )
    const [first, second] = screen.getAllByTestId('track-duration-slot')
    fireEvent.click(within(first).getByTestId('track-figure'))
    expect(first).toHaveTextContent(/^1998$/)
    expect(second).toHaveTextContent(/^2019$/)
    expect(onSelect).not.toHaveBeenCalled()
  })

  // Vicent could not find how to change the figure while it only answered on the selected row.
  // As in the iPhone's Stocks app, the figure of any row is the switch: a click on it moves
  // every row on and leaves the selection where it was.
  it('moves every row on from the figure of a row not selected, without selecting it', () => {
    const { onSelect } = renderList(
      [
        track({ id: 'a', duration: 287, meta: { bpm: '124', year: '1998' } }),
        track({ id: 'b', duration: 300, meta: { bpm: '128', year: '2019' } }),
      ],
      'a',
      ['a'],
      { sortBy: 'bpm', sortDir: 'desc' },
    )
    const [first, second] = screen.getAllByTestId('track-duration-slot')
    expect(within(first).getByTestId('track-figure')).toBeInTheDocument()
    fireEvent.click(within(second).getByTestId('track-figure'))
    expect(first).toHaveTextContent(/^1998$/)
    expect(second).toHaveTextContent(/^2019$/)
    expect(onSelect).not.toHaveBeenCalled()
  })

  // Only the figure is the switch: the rest of a row not selected still picks the track.
  it('selects a row not selected when the click lands beside its figure', () => {
    const { onSelect } = renderList(
      [
        track({ id: 'a', duration: 287, meta: { bpm: '124' } }),
        track({ id: 'b', duration: 300, meta: { bpm: '128' } }),
      ],
      'a',
      ['a'],
      { sortBy: 'bpm', sortDir: 'desc' },
    )
    fireEvent.click(screen.getAllByTestId('track-title-line')[1])
    expect(onSelect).toHaveBeenCalledWith('b', { meta: false, shift: false })
    expect(screen.getAllByTestId('track-duration-slot')[1]).toHaveTextContent(/^128$/)
  })

  // Sorted by a value a track lacks, an empty slot left nothing to click and read as a row
  // still loading. The dash says the value is missing and is the switch all the same.
  it('marks a missing figure with a dash that still moves every row on', () => {
    renderList(
      [
        track({ id: 'a', duration: 287, meta: { year: '1998', rating: '3' } }),
        track({ id: 'b', duration: 300, meta: { year: '' } }),
      ],
      null,
      [],
      { sortBy: 'year', sortDir: 'asc' },
    )
    const [first, second] = screen.getAllByTestId('track-duration-slot')
    expect(second).toHaveTextContent(/^–$/)
    fireEvent.click(within(second).getByTestId('track-figure'))
    expect(within(first).getByRole('img', { name: '3 stars' })).toBeInTheDocument()
    expect(second).toHaveTextContent(/^–$/)
  })

  // A duration not read yet is on its way, not missing: a dash on every row of a playlist
  // being read would flicker in and out as the probes land.
  it('leaves the slot empty while the duration is still being read', () => {
    renderList([track({ id: 'a' })], null, [], { sortBy: 'name', sortDir: 'asc' })
    expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(/^$/)
  })

  // A quick double click on the figure is two taps on the switch, not "play this": it must
  // neither load the track nor jump two figures at once.
  it('neither plays the track nor skips a figure on a double click of the figure', () => {
    const { onActivate } = renderList(
      [track({ id: 'a', duration: 287, meta: { bpm: '124', year: '1998' } })],
      null,
      [],
      { sortBy: 'bpm', sortDir: 'desc' },
    )
    const figure = screen.getByTestId('track-figure')
    fireEvent.click(figure, { detail: 1 })
    fireEvent.click(figure, { detail: 2 })
    fireEvent.doubleClick(figure)
    expect(onActivate).not.toHaveBeenCalled()
    expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(/^1998$/)
  })

  // Vicent: «si re-ordenamos, coge el valor del orden». A new order shows its own value
  // again, whatever figure the clicks had reached.
  it('goes back to the sorted value when the order changes', () => {
    const { rerender } = renderList(
      [track({ id: 'a', duration: 287, meta: { bpm: '124', year: '1998' } })],
      'a',
      ['a'],
      { sortBy: 'bpm', sortDir: 'desc' },
    )
    fireEvent.click(screen.getByTestId('track-figure'))
    fireEvent.click(screen.getByTestId('track-figure'))
    rerender({ sortBy: 'year', sortDir: 'asc' })
    expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(/^1998$/)
    rerender({ sortBy: 'bpm', sortDir: 'desc' })
    expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(/^124$/)
  })

  // Picking the order already in use is how a DJ who has lost track of the clicks gets the
  // sorted value back, so the pick counts even when the order itself stays the same.
  it('goes back to the sorted value when the same order is picked again', () => {
    const { rerender } = renderList(
      [track({ id: 'a', duration: 287, meta: { bpm: '124', year: '1998' } })],
      'a',
      ['a'],
      { sortBy: 'bpm', sortDir: 'desc' },
    )
    fireEvent.click(screen.getByTestId('track-figure'))
    expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(/^1998$/)
    rerender({ sortBy: 'bpm', sortDir: 'desc', sortPicks: 1 })
    expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(/^124$/)
  })

  // A click on one playlist must not leave the next one, opened under the same sort, with a dash
  // on every row because its program gives no such value.
  it.each([
    ['plays', { playsOf: new Map([['a', 41]]) }, { playsOf: new Map() }, /^41×$/],
    [
      'date added',
      { addedOf: new Map([['a', new Date(2026, 11, 12).getTime()]]) },
      { addedOf: new Map() },
      /26$/,
    ],
  ])('drops the clicked %s in a playlist without any', (_name, having, lacking, shown) => {
    const sorted = { sortBy: 'loudness', sortDir: 'desc' } as const
    const { rerender } = renderList([track({ id: 'a', duration: 287, lufs: -8 })], 'a', ['a'], {
      ...sorted,
      ...having,
    })
    const slot = () => screen.getByTestId('track-duration-slot')
    const sortedValue = slot().textContent
    fireEvent.click(screen.getByTestId('track-figure'))
    expect(slot()).toHaveTextContent(shown)
    rerender({ ...sorted, ...lacking })
    expect(slot().textContent).toBe(sortedValue)
  })

  it('draws the rating as stars and the date added from the playlist', () => {
    const added = new Date(2026, 11, 12).getTime()
    renderList([track({ id: 'a', meta: { rating: '4' } })], null, [], {
      sortBy: 'rating',
      sortDir: 'asc',
    })
    expect(screen.getByRole('img', { name: '4 stars' })).toBeInTheDocument()
    cleanup()
    renderList([track({ id: 'a' })], null, [], {
      sortBy: 'dateAdded',
      sortDir: 'desc',
      addedOf: new Map([['a', added]]),
    })
    expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(
      new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short' }).format(added),
    )
  })

  // Sorted by plays, the number beside each title is what explains the order. A track without a
  // count shows the dash, since a 0 would claim something its program never said.
  it('draws the plays beside each title, named in full, and a dash without a count', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })], null, [], {
      sortBy: 'plays',
      sortDir: 'asc',
      playsOf: new Map([
        ['a', 41],
        ['b', 1],
      ]),
    })
    const [many, one, none] = screen.getAllByTestId('track-duration-slot')
    expect(many).toHaveTextContent(/^41×$/)
    expect(within(many).getByRole('img', { name: '41 plays' })).toBeInTheDocument()
    expect(one).toHaveTextContent(/^1×$/)
    expect(within(one).getByRole('img', { name: '1 play' })).toBeInTheDocument()
    expect(none).toHaveTextContent(/^–$/)
    expect(hoverTooltip(within(many).getByTestId('track-figure'))).toBe('Plays')
  })

  it('groups the thousands of a count, beside the title and in its column', () => {
    const playsOf = new Map([['a', 12843]])
    renderList([track({ id: 'a' })], null, [], { sortBy: 'plays', sortDir: 'asc', playsOf })
    expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(/^12,843×$/)
    cleanup()
    renderList([track({ id: 'a' })], null, [], {
      player: true,
      columns: true,
      playerColumns: { shown: ['title', 'plays'], widths: {} },
      playsOf,
    })
    expect(screen.getByTestId('row-col-plays')).toHaveTextContent(/^12,843$/)
  })

  it('draws a zero for a track that did not sound that year', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
      sortBy: 'plays',
      sortDir: 'asc',
      playsOf: new Map([
        ['a', 3],
        ['b', 0],
      ]),
    })
    expect(screen.getAllByTestId('track-duration-slot')[1]).toHaveTextContent(/^0×$/)
    cleanup()
    renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
      player: true,
      columns: true,
      playerColumns: { shown: ['title', 'plays'], widths: {} },
      playsOf: new Map([
        ['a', 3],
        ['b', 0],
      ]),
    })
    const rowB = screen.getAllByTestId('track-row')[1]
    expect(within(rowB).getByTestId('row-col-plays')).toHaveTextContent(/^0$/)
  })

  it('leaves the plays out of the figures a click walks when no track has any', () => {
    renderList([track({ id: 'a', duration: 287, lufs: -8 })], null, [], {
      sortBy: 'loudness',
      sortDir: 'desc',
      playsOf: new Map(),
    })
    fireEvent.click(screen.getByTestId('track-figure'))
    expect(screen.getByTestId('track-duration-slot')).toHaveTextContent(/^4:47$/)
  })

  it('paints a row opened from rekordbox complete while its file is still being read', () => {
    renderList([
      track({
        id: 'a',
        loadingMeta: true,
        sourcePreview: {
          title: 'Night Train (Extended Mix)',
          artist: 'Rebel Vision',
          durationSec: 256,
          coverUrl: 'surco://media/x',
          cues: [],
        },
      }),
    ])
    expect(screen.getByTestId('track-row')).toHaveTextContent('Night Train (Extended Mix)')
    expect(screen.getByTestId('track-row')).toHaveTextContent('Rebel Vision')
    expect(screen.getByTestId('track-duration')).toHaveTextContent('4:16')
    expect(screen.getByTestId('track-cover')).toHaveAttribute('src', 'surco://media/x')
    expect(screen.queryByTestId('track-loading')).toBeNull()
  })

  // A converted track edited afterwards would look identical to an untouched done
  // one (green dot), making it unsafe to defer Updates: the user could never tell
  // which tracks still carry unapplied changes. The amber dot makes batching
  // Updates for later a workflow the list actually supports.
  it('flags a done track edited after conversion as having unapplied changes', () => {
    const untouched = track({ id: 'a', status: 'done', meta: { title: 'Same' } })
    const edited = track({ id: 'b', status: 'done', meta: { title: 'New title' } })
    renderList([
      { ...untouched, processedSignature: trackSignature(untouched) },
      {
        ...edited,
        processedSignature: trackSignature({
          ...edited,
          meta: { ...edited.meta, title: 'Old title' },
        }),
      },
    ])
    const dots = screen.getAllByTestId('track-status')
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.focusIn(dots[0])
    expect(screen.getByRole('tooltip')).toHaveTextContent('Done')
    fireEvent.focusOut(dots[0])
    fireEvent.focusIn(dots[1])
    expect(screen.getByRole('tooltip')).toHaveTextContent('Unapplied changes')
  })

  // Amber means "this needs you": a doubtful file, a match to confirm, a failed tag read,
  // changes not yet applied. A conversion in progress needs nothing from the user, so it
  // pulses in the accent instead of wearing the same amber as the rows that do.
  it('keeps amber for unapplied changes and marks a running conversion as busy', () => {
    const edited = track({ id: 'b', status: 'done', meta: { title: 'New title' } })
    renderList([
      track({ id: 'a', status: 'processing' }),
      {
        ...edited,
        processedSignature: trackSignature({
          ...edited,
          meta: { ...edited.meta, title: 'Old title' },
        }),
      },
      track({ id: 'c', status: 'error' }),
    ])
    const badges = screen.getAllByTestId('track-status-badge')
    expect(badges.map((b) => b.dataset.tone)).toEqual(['busy', 'attention', 'danger'])
  })

  it('selects a track when its row is clicked', () => {
    const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })])
    fireEvent.click(screen.getAllByTestId('track-row')[1])
    expect(onSelect).toHaveBeenCalledWith('b', { meta: false, shift: false })
  })

  // Double-click is the "play this" gesture: it hands the whole track up so the player
  // can open straight on it, independent of the click-to-select that fires alongside.
  it('activates a track for playback on double-click', () => {
    const { onActivate } = renderList([track({ id: 'a' }), track({ id: 'b' })])
    fireEvent.doubleClick(screen.getAllByTestId('track-row')[1])
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
  })

  // Double-click and Space are the only other ways to play and neither is visible, so the
  // hover ▶ over the cover is the discoverable path — it must activate the same track.
  it('activates a track for playback from the hover play overlay', () => {
    const { onActivate } = renderList([track({ id: 'a' }), track({ id: 'b' })])
    fireEvent.click(screen.getAllByTestId('track-play')[1])
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
  })

  // Cmd/Shift reach the reducer so it can toggle or range-extend; without forwarding
  // the modifiers every click would collapse to a single selection.
  it('forwards the Cmd modifier so the click can toggle the selection', () => {
    const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })])
    fireEvent.click(screen.getAllByTestId('track-row')[1], { metaKey: true })
    expect(onSelect).toHaveBeenCalledWith('b', { meta: true, shift: false })
  })

  it('forwards the Shift modifier so the click can extend a range', () => {
    const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })])
    fireEvent.click(screen.getAllByTestId('track-row')[1], { shiftKey: true })
    expect(onSelect).toHaveBeenCalledWith('b', { meta: false, shift: true })
  })

  it('marks every selected row, including ones that are not the primary', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })], 'a', ['a', 'b'])
    const rows = screen.getAllByTestId('track-row')
    expect(rows[0]).toHaveAttribute('aria-selected', 'true')
    expect(rows[1]).toHaveAttribute('aria-selected', 'true')
    expect(rows[2]).toHaveAttribute('aria-selected', 'false')
  })

  // The list is a multi-select listbox of options, so a screen reader announces it as one
  // and the rows as selectable — not a stack of unrelated buttons.
  it('exposes a multi-select listbox of option rows', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], 'a')
    expect(screen.getByRole('listbox')).toHaveAttribute('aria-multiselectable', 'true')
    expect(screen.getAllByRole('option')).toHaveLength(2)
  })

  // Roving tabindex: only the active (primary) row is a tab stop, so Tab lands on the list
  // once and the arrow keys move within it — instead of Tab walking through 500 rows.
  it('keeps a single tab stop on the primary row', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })], 'b')
    const rows = screen.getAllByTestId('track-row')
    expect(rows[0]).toHaveAttribute('tabindex', '-1')
    expect(rows[1]).toHaveAttribute('tabindex', '0')
    expect(rows[2]).toHaveAttribute('tabindex', '-1')
  })

  // With nothing selected yet the list must still be reachable by Tab, so the first row
  // holds the tab stop until a selection takes over.
  it('puts the tab stop on the first row when nothing is selected', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })])
    const rows = screen.getAllByTestId('track-row')
    expect(rows[0]).toHaveAttribute('tabindex', '0')
    expect(rows[1]).toHaveAttribute('tabindex', '-1')
  })

  // A search can hide the selected track and the selection is kept on purpose; the list
  // still has to be reachable by Tab, ⌘1 and F6, which all land on the one tab stop.
  it('moves the tab stop to the first shown row while the selected track is hidden', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], 'z')
    const rows = screen.getAllByTestId('track-row')
    expect(rows.map((r) => r.tabIndex)).toEqual([0, -1])
  })

  it('gives the tab stop back to the selected track once it is shown again', () => {
    const list = (tracks: TrackItem[]) => (
      <TrackList
        tracks={tracks}
        selectedId="b"
        selectedIds={new Set(['b'])}
        outputFormat="aiff"
        bindings={bindings}
        onSelect={vi.fn()}
        onActivate={vi.fn()}
        onPlayKey={vi.fn()}
        onRemove={vi.fn()}
        onSwipeRemove={vi.fn()}
        onAcceptReview={vi.fn()}
        onPrefetch={vi.fn()}
        renderMenu={() => null}
      />
    )
    const { rerender } = render(list([track({ id: 'a' })]))
    rerender(list([track({ id: 'a' }), track({ id: 'b' })]))
    const rows = screen.getAllByTestId('track-row')
    expect(rows.map((r) => r.tabIndex)).toEqual([-1, 0])
  })

  // Plain ⌫/Supr on a focused row is the keyboard ✕ — the list is a no-typing surface,
  // so the bare key is unambiguous there (the global ⌘⌫ chord stays for everywhere
  // else). Removal deselects, which would strand the keyboard: selection and focus
  // must hop to a neighbour so ⌫ ⌫ ⌫ can walk down the list.
  it('removes the focused row with plain Backspace and moves selection to the next row', () => {
    const { onSelect, onRemove } = renderList(
      [track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })],
      'b',
    )
    fireEvent.keyDown(screen.getAllByTestId('track-row')[1], { key: 'Backspace' })
    expect(onRemove).toHaveBeenCalledWith('b', expect.any(Function))
    expect(onSelect).toHaveBeenCalledWith('c', {})
  })

  it('falls back to the previous row when the last row is removed with Delete', () => {
    const { onSelect, onRemove } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'b')
    fireEvent.keyDown(screen.getAllByTestId('track-row')[1], { key: 'Delete' })
    expect(onRemove).toHaveBeenCalledWith('b', expect.any(Function))
    expect(onSelect).toHaveBeenCalledWith('a', {})
  })

  // With the row part of a multi-selection, onRemove routes through App's selection-aware
  // removal — the neighbour must be the first row OUTSIDE the doomed set, or selection
  // would land on a row that is about to vanish.
  it('hops selection past the rest of a multi-selection being removed', () => {
    const { onSelect, onRemove } = renderList(
      [track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })],
      'a',
      ['a', 'b'],
    )
    fireEvent.keyDown(screen.getAllByTestId('track-row')[0], { key: 'Backspace' })
    expect(onRemove).toHaveBeenCalledWith('a', expect.any(Function))
    expect(onSelect).toHaveBeenCalledWith('c', {})
  })

  // ⌘⌫ is the global remove command's chord; the row must leave it alone or the same
  // press would remove two tracks.
  it('ignores Backspace with a modifier held', () => {
    const { onRemove } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a')
    fireEvent.keyDown(screen.getAllByTestId('track-row')[0], { key: 'Backspace', metaKey: true })
    expect(onRemove).not.toHaveBeenCalled()
  })

  // Chromium turns Enter on a focused button into a click with no modifiers, which the row
  // reads as a plain select and collapses the whole multi-selection to one track. jsdom
  // doesn't synthesise that click, so it is replayed here when the keydown isn't prevented.
  it('keeps a multi-selection when Enter is pressed on a row of it', () => {
    const { onSelect } = renderList(
      [track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' }), track({ id: 'd' })],
      'b',
      ['a', 'b', 'c', 'd'],
    )
    const row = screen.getAllByTestId('track-row')[1]
    const notPrevented = fireEvent.keyDown(row, { key: 'Enter' })
    if (notPrevented) fireEvent.click(row)
    expect(onSelect).not.toHaveBeenCalled()
  })

  // Return sounds the focused row even when it isn't the editor's track.
  it('plays the focused row on Enter without touching the selection', () => {
    const { onPlayKey, onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a', ['a'])
    const row = screen.getAllByTestId('track-row')[1]
    const notPrevented = fireEvent.keyDown(row, { key: 'Enter' })
    if (notPrevented) fireEvent.click(row)
    expect(onPlayKey).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
    expect(onSelect).not.toHaveBeenCalled()
  })

  // Holding Return fires keydown repeatedly, and the row is asked to play once, on the press.
  it('ignores a held Enter so the row is asked to play only once', () => {
    const { onPlayKey, onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a', ['a'])
    const row = screen.getAllByTestId('track-row')[1]
    const notPrevented = fireEvent.keyDown(row, { key: 'Enter', repeat: true })
    if (notPrevented) fireEvent.click(row)
    expect(onPlayKey).not.toHaveBeenCalled()
    expect(onSelect).not.toHaveBeenCalled()
  })

  // In the player the list is where the next track is found: Return tries the row on B, the
  // deck being auditioned, and Shift-Return swaps the track it is tried against.
  it('loads a row on B with Return and on A with Shift-Return', () => {
    const { onLoadA, onLoadB, onPlayKey, onSelect } = renderList(
      [track({ id: 'a' }), track({ id: 'b' })],
      'a',
      ['a'],
      { player: true },
    )
    const row = screen.getAllByTestId('track-row')[1]
    expect(fireEvent.keyDown(row, { key: 'Enter' })).toBe(false)
    expect(onLoadB).toHaveBeenCalledWith('b')
    expect(fireEvent.keyDown(row, { key: 'Enter', shiftKey: true })).toBe(false)
    expect(onLoadA).toHaveBeenCalledWith('b')
    expect(onPlayKey).not.toHaveBeenCalled()
    expect(onSelect).not.toHaveBeenCalled()
  })

  // The double click is the mouse's way to try a row, so in the player it goes on B and never
  // starts the mini player under the decks.
  it('loads a row on B with a double click in the player', () => {
    const { onLoadB, onActivate } = renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
      player: true,
    })
    fireEvent.doubleClick(screen.getAllByTestId('track-row')[1])
    expect(onLoadB).toHaveBeenCalledWith('b')
    expect(onActivate).not.toHaveBeenCalled()
  })

  // Walking a playlist the DJ has to see which rows are already up, so the one on B is not
  // tried again. A word at the far end of the row sat away from where the eye scans, so the
  // whole row takes its deck's colour, blue for A and amber for B as on the decks, and the
  // word stays only for a screen reader. A's blue tint is close to the selected row's fill, so
  // the row's number gives way to the deck's letter and the two never read the same.
  it('tints the rows on each deck in its colour', () => {
    renderList(
      [track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c', metaFileMissing: true })],
      null,
      [],
      { player: true, columns: true, onDeckA: 'a', onDeckB: 'b', positions: [1, 2, 3] },
    )
    const rows = screen.getAllByTestId('track-row')
    expect(rows[0]).toHaveAttribute('data-on-deck', 'a')
    expect(rows[1]).toHaveAttribute('data-on-deck', 'b')
    expect(rows[2]).not.toHaveAttribute('data-on-deck')
    expect(rows[0].className).toContain('bg-[var(--color-accent)]/15')
    expect(rows[1].className).toContain('bg-[var(--color-warn)]/15')
    expect(rows[2].className).not.toMatch(/color-(accent|warn)\)\/15/)
    expect(within(rows[0]).getByTestId('list-position')).toHaveTextContent(/^A$/)
    expect(within(rows[1]).getByTestId('list-position')).toHaveTextContent(/^B$/)
    expect(within(rows[2]).getByTestId('list-position')).toHaveTextContent(/^3$/)
    expect(within(rows[1]).getByTestId('row-on-b')).toHaveTextContent(i18n.t('player.onB'))
    expect(within(rows[1]).getByTestId('row-on-b')).toHaveClass('sr-only')
    expect(within(rows[0]).queryByTestId('row-on-b')).toBeNull()
    expect(screen.queryByTestId('row-col-deck')).toBeNull()
  })

  // Vicent found the three buttons ate the title on a narrow list: a row loads by dragging, by
  // its keys or from its menu, so it keeps no buttons and no room for them.
  it('a player row has no load or edit buttons, so the title has the width', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], 'a', ['a'], {
      player: true,
      onDeckB: 'b',
    })
    for (const id of ['row-load-a', 'row-load-b', 'row-edit', 'row-deck-slot'])
      expect(screen.queryByTestId(id)).toBeNull()
  })

  // A row the decks cannot take (no file to play, or not a track of the program's library)
  // loads with no gesture.
  it('loads no row the decks cannot take, by key or double click', () => {
    const { onLoadA, onLoadB } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'b', ['b'], {
      player: true,
      offDeck: new Set(['b']),
    })
    const row = screen.getAllByTestId('track-row')[1]
    fireEvent.keyDown(row, { key: 'Enter' })
    fireEvent.keyDown(row, { key: 'Enter', shiftKey: true })
    fireEvent.doubleClick(row)
    expect(onLoadA).not.toHaveBeenCalled()
    expect(onLoadB).not.toHaveBeenCalled()
  })

  // Half or double tempo is a different question than pitching, but the real figure still tells
  // the rows apart: it shows rounded from 100 % on, and ends at 999+ so it keeps inside the slot
  // instead of spilling into the duration.
  it('shows the real tempo shift past 100 % and ends at 999+ in the slot', () => {
    renderList(
      [track({ id: 'slow', meta: { bpm: '60' } }), track({ id: 'crawl', meta: { bpm: '8' } })],
      null,
      [],
      { player: true, columns: true, reference: { bpm: 128 } },
    )
    const [slow, crawl] = screen.getAllByTestId('row-tempo-shift')
    expect(slow.textContent).toMatch(/^\+113 ?%$/)
    expect(crawl.textContent).toMatch(/^\+999\+ ?%$/)
  })

  // Outside the player the decks are not on screen, so Return keeps sounding the row in the
  // mini player.
  it('keeps Return playing in the mini player outside the player', () => {
    const { onPlayKey, onActivate } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a', [
      'a',
    ])
    const row = screen.getAllByTestId('track-row')[1]
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(onPlayKey).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
    fireEvent.doubleClick(row)
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
  })

  // The global ⌘Enter (process) skips events already prevented, so the row must not
  // prevent it or processing would stop working with the focus on a row.
  it('leaves ⌘Enter on a row unprevented for the global process shortcut', () => {
    renderList([track({ id: 'a' })], 'a')
    const row = screen.getAllByTestId('track-row')[0]
    expect(fireEvent.keyDown(row, { key: 'Enter', metaKey: true })).toBe(true)
  })

  // The context menu otherwise only opens with a right click; Shift+F10 is its only
  // other door, and four of its actions (copy/paste metadata, start over, copy path)
  // have no other path at all.
  it('opens the track menu with the keyboard', () => {
    renderList([track({ id: 'a' })])
    const row = screen.getAllByTestId('track-row')[0]
    row.focus()
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true })
    expect(screen.getByTestId('track-menu')).toBeInTheDocument()
  })

  // Opening the menu from an unselected row must select it first, exactly like a right
  // click does, so the single-track actions in the menu are unambiguous.
  it('selects an unselected row before opening the menu with the keyboard', () => {
    const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a', ['a'])
    const row = screen.getAllByTestId('track-row')[1]
    row.focus()
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true })
    expect(onSelect).toHaveBeenCalledWith('b', {})
  })

  // The row must read the chord from the bindings, never compare F10 literally: djotas's
  // macro keyboard almost certainly doesn't emit F10, so a rebind is this feature's real
  // safety net. Both halves matter — a hardcoded `e.key === 'F10'` would still pass the
  // second assertion.
  it('opens the track menu on its rebound chord instead of the default', () => {
    const rebound = resolveBindings({ 'track-menu': ['shift', 'k'] })
    renderList([track({ id: 'a' })], null, [], { bindings: rebound })
    const row = screen.getAllByTestId('track-row')[0]
    row.focus()
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true })
    expect(screen.queryByTestId('track-menu')).toBeNull()
    fireEvent.keyDown(row, { key: 'K', shiftKey: true })
    expect(screen.getByTestId('track-menu')).toBeInTheDocument()
  })

  // El ámbito vive en la fila, que es quien maneja la tecla. Si estuviera en un contenedor
  // de la lista entera, capturaría el chord sobre los controles que no lo manejan y lo
  // dejaría muerto — el error que ya se corrigió en el editor de silencios.
  it('declara el ámbito de atajos en la fila que maneja la tecla', () => {
    renderList([track({ id: 'a' })])
    expect(screen.getByTestId('track-row')).toHaveAttribute('data-shortcut-scope', 'track-list')
  })

  it('removes a track without selecting it when the remove control is clicked', () => {
    vi.useFakeTimers()
    const { onSelect, onSwipeRemove } = renderList([track({ id: 'a' }), track({ id: 'b' })])
    fireEvent.wheel(screen.getAllByTestId('track-row')[0].parentElement as Element, { deltaX: 70 })
    act(() => vi.advanceTimersByTime(500))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    act(() => vi.advanceTimersByTime(200))
    vi.useRealTimers()
    expect(onSwipeRemove).toHaveBeenCalledWith('a')
    expect(onSelect).not.toHaveBeenCalled()
  })

  // Hovering a row signals intent to open it; the app warms that track's spectrum
  // (and, with a token, its Discogs match) so opening it feels instant.
  it('asks to prefetch a track when its row is hovered', () => {
    const { onPrefetch } = renderList([track({ id: 'a' }), track({ id: 'b' })])
    fireEvent.mouseEnter(screen.getAllByTestId('track-row')[1])
    expect(onPrefetch).toHaveBeenCalledWith('b')
  })

  // Keyboard users never fire mouseenter, so focusing a row by tabbing warms it too.
  it('asks to prefetch a track when its row receives focus', () => {
    const { onPrefetch } = renderList([track({ id: 'a' })])
    fireEvent.focus(screen.getByTestId('track-row'))
    expect(onPrefetch).toHaveBeenCalledWith('a')
  })
})

// Under the decks the list reads like djay's: one line per track in columns, so the DJ scans
// tempo, key and how each row sits with A down a column instead of hunting them on two lines,
// and more rows fit in the little room the decks leave.
describe('TrackList in columns', () => {
  const cell = (row: HTMLElement, column: string): HTMLElement =>
    within(row).getByTestId(`row-col-${column}`)

  // With the full release date on, a cell this narrow cut the date to «2004-0…», which is
  // neither the date nor the year.
  it('draws only the year of a full release date in its column', () => {
    renderList([track({ id: 'a', meta: { year: '2004-03-12' } })], null, [], {
      player: true,
      columns: true,
      playerColumns: { shown: ['title', 'year'], widths: {} },
    })
    expect(screen.getByTestId('row-col-year')).toHaveTextContent(/^2004$/)
  })

  // The optional figure columns give way in a narrow list, so their text must cut inside the cell
  // instead of spilling over the next column.
  it('lets the optional cells shrink and cut their text', () => {
    renderList([track({ id: 'a' })], null, [], {
      player: true,
      columns: true,
      playerColumns: {
        shown: shownColumns(['year', 'rating', 'fileType', 'dateAdded', 'plays', 'preview']),
        widths: {},
      },
    })
    const row = screen.getByTestId('track-row')
    for (const column of ['year', 'fileType', 'dateAdded', 'plays'])
      expect(cell(row, column)).toHaveClass('min-w-0', 'truncate')
    expect(cell(row, 'rating')).toHaveClass('min-w-0', 'overflow-hidden')
    expect(cell(row, 'preview')).toHaveClass('min-w-0', 'overflow-hidden')
  })

  it('draws each row as one line with a cell per column', () => {
    renderList(
      [
        track({
          id: 'a',
          meta: { title: 'Rock 2 The Rhythm', artist: 'NeckBreakaz', genre: 'Breaks' },
          duration: 403,
        }),
      ],
      null,
      [],
      { player: true, columns: true },
    )
    const row = screen.getByTestId('track-row')
    expect(cell(row, 'title')).toHaveTextContent('Rock 2 The Rhythm')
    expect(cell(row, 'artist')).toHaveTextContent('NeckBreakaz')
    expect(cell(row, 'genre')).toHaveTextContent('Breaks')
    for (const column of ['time', 'bpm', 'key', 'type', 'fit']) cell(row, column)
    expect(within(row).queryByTestId('track-title-line')).toBeNull()
    expect(within(row).queryByTestId('track-detail-line')).toBeNull()
  })

  it('keeps BPM, key and time in their own columns, with no format column', () => {
    renderList([track({ id: 'a', meta: { bpm: '128', key: '8A' }, duration: 347 })], null, [], {
      player: true,
      columns: true,
    })
    const row = screen.getByTestId('track-row')
    expect(cell(row, 'bpm')).toHaveTextContent('128')
    expect(within(cell(row, 'key')).getByTestId('track-key')).toHaveTextContent('8A')
    expect(within(cell(row, 'time')).getByTestId('track-duration')).toHaveTextContent('5:47')
    expect(within(row).queryByTestId('track-format')).toBeNull()
    expect(within(row).queryByTestId('row-col-format')).toBeNull()
  })

  const fitOfRows = (rows: Record<string, RowFit>): ReadonlyMap<string, RowFit> =>
    new Map(Object.entries(rows))

  // The tempo shift rides beside the BPM, small and muted, and the key pill itself says whether it
  // mixes, both against the reference deck; the row on B wears its deck's tint.
  it('shows the shift beside the BPM and the fit on the key pill', () => {
    renderList(
      [
        track({ id: 'fast', meta: { bpm: '148', key: '9A' } }),
        track({ id: 'onb', meta: { bpm: '144', key: '3B' } }),
      ],
      null,
      [],
      { player: true, columns: true, onDeckB: 'onb', reference: { bpm: 144.44, key: '8A' } },
    )
    const [fast, onb] = screen.getAllByTestId('track-row')
    expect(within(cell(fast, 'bpm')).getByTestId('row-tempo-shift').textContent).toMatch(
      /^[−-]2[.,]4 ?%$/,
    )
    expect(cell(fast, 'bpm')).toHaveTextContent('148')
    expect(within(cell(fast, 'key')).getByTestId('track-key')).toHaveAttribute('data-fit', 'fits')
    expect(onb).toHaveAttribute('data-on-deck', 'b')
  })

  // A DJ scanning for the next track hunts the keys that mix with the one playing. A small dot on
  // every row, green or amber at the same brightness, made them read each row; only the fitting
  // pills light up now, filled, and the clashing ones fade, so the eye lands on them at once.
  it('fills the key pills that mix with the reference and fades the rest, with no dot beside', () => {
    renderList(
      [track({ id: 'fits', meta: { key: '9A' } }), track({ id: 'clash', meta: { key: '3B' } })],
      null,
      [],
      { player: true, columns: true, reference: { key: '8A' } },
    )
    const [fits, clash] = screen.getAllByTestId('track-key')
    expect(fits).toHaveAttribute('data-fit', 'fits')
    expect(fits).toHaveAccessibleName(`9A, ${i18n.t('editor.matchingMixFits')}`)
    expect(clash).toHaveAttribute('data-fit', 'clashes')
    expect(clash).toHaveAccessibleName(`3B, ${i18n.t('editor.matchingMixClashes')}`)
    expect(screen.queryByTestId('row-key-fit')).toBeNull()
  })

  describe('Encaje cell', () => {
    const sung: RowFit = {
      score: 91,
      vocal: true,
      referenceVocal: false,
      shift: -0.7,
      keyFit: 'fits',
    }

    it('shows the score as a bar and a percentage, with the parts in words', () => {
      renderList([track({ id: 'a' })], null, [], {
        player: true,
        columns: true,
        reference: {},
        fitOf: fitOfRows({ a: sung }),
      })
      const fit = screen.getByTestId('row-fit')
      expect(fit).toHaveAttribute('data-score', '91')
      expect(fit).toHaveTextContent('91%')
      expect(fit).toHaveAccessibleName(
        'Fit 91% · Vocal over your instrumental · the key fits · −0.7% tempo',
      )
      expect(hoverTooltip(fit)).toContain(i18n.t('trackList.fit.keyFits'))
    })

    // The saved pair is the DJ's own word and the played mark says they have mixed them: both
    // sit inside the cell so the bar keeps its place down the column.
    it('marks a saved pair and a pair played together', () => {
      renderList([track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })], null, [], {
        player: true,
        columns: true,
        reference: {},
        fitOf: fitOfRows({
          a: { ...sung, history: 'saved' },
          b: { ...sung, history: 'played' },
          c: sung,
        }),
      })
      const [a, b, c] = screen.getAllByTestId('row-fit')
      expect(within(a).getByTestId('row-fit-history')).toHaveAttribute('data-history', 'saved')
      expect(within(a).getByTestId('row-fit-history')).toHaveAccessibleName(
        i18n.t('player.reasonSaved'),
      )
      expect(within(b).getByTestId('row-fit-history')).toHaveAttribute('data-history', 'played')
      expect(within(c).queryByTestId('row-fit-history')).toBeNull()
    })

    // The reference's own row, and a row with nothing to judge, have no score: a dash, not 0 %.
    // A new score for one row must not draw the rows beside it: they are memoised on what they
    // are given, and the fit map keeps the object of a row that did not change.
    it('draws only the row whose score changed', () => {
      const rows = [track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })]
      const unchanged = { b: sung, c: { ...sung, score: 40 } }
      const { rerender } = renderList(rows, null, [], {
        player: true,
        columns: true,
        reference: {},
        fitOf: fitOfRows({ a: sung, ...unchanged }),
      })
      fitMarkRenders.length = 0
      rerender({ fitOf: fitOfRows({ a: { ...sung, score: 12 }, ...unchanged }) })
      expect(fitMarkRenders).toEqual([12])
    })

    it('shows a dash when the row has no score', () => {
      renderList([track({ id: 'self' })], null, [], {
        player: true,
        columns: true,
        reference: {},
        fitOf: fitOfRows({ self: { score: null, shift: null, keyFit: null } }),
      })
      const fit = screen.getByTestId('row-fit')
      expect(fit).toHaveAttribute('data-score', '')
      expect(fit).toHaveTextContent('–')
      expect(fit).not.toHaveTextContent('%')
    })

    // With no deck loaded the slots hold their place, empty, so nothing moves when one loads.
    it('keeps the Encaje, type and shift slots, empty, with no reference', () => {
      renderList([track({ id: 'a', meta: { bpm: '128', key: '8A' } })], null, [], {
        player: true,
        columns: true,
      })
      const row = screen.getByTestId('track-row')
      expect(within(row).getByTestId('row-fit')).toBeEmptyDOMElement()
      expect(within(row).getByTestId('row-type')).toBeEmptyDOMElement()
      expect(within(row).getByTestId('row-type')).not.toHaveAttribute('data-type')
      expect(within(row).getByTestId('row-fit')).not.toHaveAttribute('data-score')
      expect(cell(row, 'bpm')).toHaveTextContent('128')
      expect(within(row).queryByTestId('row-tempo-shift')).toBeNull()
    })

    // With Encaje off the score, its bar and the type are not asked for, but the shift and the key
    // fit are the DJ's read of the reference and stay.
    it('leaves the Encaje and type cells empty when the row is unscored, keeping shift and key', () => {
      renderList([track({ id: 'a', meta: { bpm: '148', key: '8A' } })], null, [], {
        player: true,
        columns: true,
        reference: { bpm: 144.44, key: '8A' },
        fitOf: fitOfRows({
          a: { score: null, shift: 2.4, keyFit: 'fits', unscored: true, vocal: true },
        }),
      })
      const row = screen.getByTestId('track-row')
      expect(within(row).getByTestId('row-fit')).toBeEmptyDOMElement()
      expect(within(row).getByTestId('row-type')).toBeEmptyDOMElement()
      expect(within(cell(row, 'bpm')).getByTestId('row-tempo-shift')).toBeInTheDocument()
      expect(within(cell(row, 'key')).getByTestId('track-key')).toHaveAttribute('data-fit', 'fits')
    })

    it('draws the slots in the same cells loaded or not', () => {
      const cellsOf = (over: object) => {
        renderList([track({ id: 'a', meta: { bpm: '128' } })], null, [], {
          player: true,
          columns: true,
          ...over,
        })
        const row = screen.getByTestId('track-row')
        const ids = [...row.querySelectorAll('[data-testid^="row-col-"]')].map((n) =>
          n.getAttribute('data-testid'),
        )
        cleanup()
        return ids
      }
      expect(cellsOf({ reference: { bpm: 128 }, fitOf: fitOfRows({ a: sung }) })).toEqual(
        cellsOf({}),
      )
    })
  })

  describe('type cell', () => {
    const typeOf = (vocal: boolean | undefined) => {
      renderList([track({ id: 'a' })], null, [], {
        player: true,
        columns: true,
        reference: {},
        fitOf: fitOfRows({
          a: { score: 50, ...(vocal === undefined ? {} : { vocal }), shift: null, keyFit: null },
        }),
      })
      return screen.getByTestId('row-type')
    }

    it('draws a microphone with its name for a vocal', () => {
      const type = typeOf(true)
      expect(type).toHaveAttribute('data-type', 'vocal')
      expect(type).toHaveAccessibleName(i18n.t('trackList.fit.vocal'))
    })

    it('leaves a base empty', () => {
      const type = typeOf(false)
      expect(type).toHaveAttribute('data-type', 'base')
      expect(type).toBeEmptyDOMElement()
    })

    // Not heard yet is not a base: the dash says the type does not count in the score.
    it('draws a dash for a track that has not been heard', () => {
      const type = typeOf(undefined)
      expect(type).toHaveAttribute('data-type', 'unknown')
      expect(type).toHaveTextContent('–')
      expect(type).toHaveAccessibleName(i18n.t('trackList.fit.unknown'))
      // On the page's 24 px line it made the row 2 px taller until the track was heard.
      expect(within(type).getByText('–')).toHaveClass('leading-4')
    })
  })

  // The rules are the list's, not the layout's: the keys still load a column row onto a deck.
  it('loads a column row on B with Return', () => {
    const { onLoadB } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a', ['a'], {
      player: true,
      columns: true,
    })
    fireEvent.keyDown(screen.getAllByTestId('track-row')[1], { key: 'Enter' })
    expect(onLoadB).toHaveBeenCalledWith('b')
  })

  // A 128.4 tagged without its point drew a pitch too long for the cell, and the row grew.
  it('never breaks the tempo and its pitch into two lines', () => {
    renderList([track({ id: 'a', meta: { bpm: '1284' } })], null, [], {
      player: true,
      columns: true,
      reference: { bpm: 128 },
    })
    expect(cell(screen.getByTestId('track-row'), 'bpm')).toHaveClass('whitespace-nowrap')
  })

  // A pending review is accepted with one click in the player too, and the spark stays a
  // sibling of the row, never a button inside it.
  it('keeps the review spark on a column row', () => {
    const { onAcceptReview } = renderList(
      [track({ id: 'a', matchReview: true, matchConfidence: 0.7 })],
      null,
      [],
      { player: true, columns: true },
    )
    const spark = screen.getByTestId('track-match-review')
    expect(screen.getByTestId('track-row')).not.toContainElement(spark)
    fireEvent.click(spark)
    expect(onAcceptReview).toHaveBeenCalledWith('a')
  })

  // The proposals waiting on a track are work for the DJ, so the player's row still says so.
  it('shows the proposed cues on a column row', () => {
    renderList([track({ id: 'a', duration: 200 })], null, [], {
      player: true,
      columns: true,
      unsavedCueIds: new Set(['a']),
      autoMarkById: new Map<string, AutoMark>([
        [
          'a',
          { kind: 'proposed', proposals: [50000].map((ms) => ({ ms, sure: true, quietBars: 8 })) },
        ],
      ]),
    })
    const title = cell(screen.getByTestId('track-row'), 'title')
    expect(within(title).getByTestId('track-auto-mark')).toHaveTextContent('1 proposal')
    within(title).getByTestId('track-cues-unsaved')
  })

  // The title keeps its room when a row carries many marks: those that do not fit fold into
  // a +N that names them, as in Lista.
  it('folds the marks a column row cannot hold into a +N', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute('data-testid') === 'track-automatched' ? 16 : 2
    })
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(16)
    renderList([track({ id: 'a', autoMatched: true })], null, [], {
      player: true,
      columns: true,
      playedPaths: new Set(['/music/a.wav']),
    })
    const more = within(cell(screen.getByTestId('track-row'), 'title')).getByTestId(
      'track-marks-more',
    )
    expect(more).toHaveTextContent('+1')
    vi.restoreAllMocks()
  })

  describe('picked columns', () => {
    const columnIds = (row: HTMLElement): (string | null)[] =>
      [...row.querySelectorAll('[data-testid^="row-col-"]')].map((n) =>
        n.getAttribute('data-testid'),
      )
    const picked = (ids: string[], widths: Partial<Record<PlayerColumnId, number>> = {}) => ({
      shown: shownColumns(ids),
      widths,
    })
    // The list's one row observer, faked so a test says which rows have come on screen.
    function onScreen(): (rows: Element[]) => void {
      let report: IntersectionObserverCallback = () => {}
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(cb: IntersectionObserverCallback) {
            report = cb
          }
          observe(): void {}
          unobserve(): void {}
          disconnect(): void {}
        },
      )
      return (rows) =>
        act(() =>
          report(
            rows.map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry),
            {} as IntersectionObserver,
          ),
        )
    }
    afterEach(() => vi.unstubAllGlobals())

    // Most DJs never open the column menu: their rows carry the preview wave and the usual
    // columns, in their order.
    it('draws the preview and the usual cells, in their order, with the default columns', () => {
      renderList([track({ id: 'a' })], null, [], {
        player: true,
        columns: true,
        playerColumns: { shown: shownColumns(undefined), widths: {} },
      })
      const row = screen.getByTestId('track-row')
      expect(columnIds(row)).toEqual([
        'row-col-preview',
        'row-col-title',
        'row-col-artist',
        'row-col-genre',
        'row-col-time',
        'row-col-bpm',
        'row-col-key',
        'row-col-type',
        'row-col-fit',
      ])
      const grid = [...row.children].map((n) => n.getAttribute('data-testid'))
      expect(grid.indexOf('list-position')).toBeLessThan(grid.indexOf('track-status'))
    })

    // Under Compact the player's row shrinks to 28 px so more tracks fit under the decks; the
    // cue marks must then share the wave's line, as a second line would not fit.
    it('draws the preview on one 16 px line with the cues over the wave', () => {
      renderList(
        [
          track({
            id: 'a',
            duration: 287,
            sourcePreview: {
              title: 'a',
              artist: 'DJ',
              durationSec: 287,
              cues: [{ ms: 1000, kind: 1, color: null }],
            },
          }),
        ],
        null,
        [],
        {
          player: true,
          columns: true,
          density: 'compact',
          playerColumns: { shown: shownColumns(undefined), widths: {} },
        },
      )
      const cell = screen.getByTestId('row-col-preview')
      expect(classPx(cell.className, 'h', true)).toBe(16)
      expect(cell).toContainElement(screen.getByTestId('track-hot-cue'))
      expect(screen.getByTestId('track-hot-cue').style.top).toBe('0px')
      expect(classPx(cell.className, 'h', false)).toBe(16)
    })

    it('sizes the cover at 22 px whatever the density, as the player list is always compact', () => {
      expect(classPx(COVER_SIZE.row, 'h', true)).toBe(22)
      expect(classPx(COVER_SIZE.row, 'h', false)).toBe(22)
    })

    // The play button stands over the cover on hover: a larger one stuck out of the cover
    // and out of the 26 px row.
    it('sizes the hover play over a player row as its cover', () => {
      renderList([track({ id: 'a' })], null, [], {
        player: true,
        columns: true,
        density: 'compact',
        playerColumns: { shown: shownColumns(undefined), widths: {} },
      })
      const play = screen.getByTestId('track-play')
      expect(classPx(play.className, 'h', true)).toBe(classPx(COVER_SIZE.row, 'h', true))
    })

    it('draws the loading rows of the player as tall as its real rows under Compact', () => {
      render(
        <TrackListSkeleton
          testid="sk"
          label="Loading"
          showWaves={false}
          showLocation={false}
          columns
        />,
      )
      const skeleton = screen.getAllByTestId('track-row-skeleton')[0]
      const cover = within(skeleton).getByTestId('track-row-skeleton-cover')
      const rowPx =
        classPx(cover.className, 'h', true) +
        2 * classPx(skeleton.className, 'py', true) +
        COLUMN_GAP_PX
      expect(rowPx).toBe(estimatedRowPx(false, true, true))
    })

    // Every cell sits under its name only if the row lays them out in the columns' own order.
    it('draws every picked column, in the order the columns are shown', () => {
      const shown = shownColumns([
        'preview',
        'cover',
        'title',
        'artist',
        'album',
        'genre',
        'label',
        'remixer',
        'mixName',
        'year',
        'time',
        'bpm',
        'key',
        'rating',
        'comment',
        'fileType',
        'bitrate',
        'sampleRate',
        'dateAdded',
        'plays',
        'fit',
      ])
      renderList([track({ id: 'a' })], null, [], {
        player: true,
        columns: true,
        playerColumns: { shown, widths: {} },
      })
      expect(columnIds(screen.getByTestId('track-row'))).toEqual(
        shown.filter((id) => id !== 'order' && id !== 'cover').map((id) => `row-col-${id}`),
      )
    })

    // The DJ turned these on to read them down the list, and the stars as the editor draws them.
    it('shows the year, label, comment and stars of the track', () => {
      renderList(
        [
          track({
            id: 'a',
            meta: { year: '1996', publisher: 'Max Music', comment: 'Cierre', rating: '3' },
          }),
        ],
        null,
        [],
        {
          player: true,
          columns: true,
          playerColumns: picked(['title', 'cover', 'year', 'label', 'comment', 'rating']),
        },
      )
      const row = screen.getByTestId('track-row')
      expect(cell(row, 'year')).toHaveTextContent('1996')
      expect(cell(row, 'label')).toHaveTextContent('Max Music')
      expect(cell(row, 'comment')).toHaveTextContent('Cierre')
      expect(within(cell(row, 'rating')).getByRole('img')).toHaveAccessibleName(
        i18n.t('editor.ratingStars', { count: 3 }),
      )
    })

    // The date the track went into the playlist, written the way the DJ's language writes dates.
    it('shows the date added in the app language, and nothing without one', async () => {
      await i18n.changeLanguage('es')
      try {
        renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
          player: true,
          columns: true,
          playerColumns: picked(['title', 'cover', 'dateAdded']),
          addedOf: new Map([['a', new Date(2024, 2, 5, 12).getTime()]]),
        })
        const [a, b] = screen.getAllByTestId('track-row')
        expect(cell(a, 'dateAdded')).toHaveTextContent('5/3/24')
        expect(cell(b, 'dateAdded')).toBeEmptyDOMElement()
      } finally {
        await i18n.changeLanguage('en')
      }
    })

    // The name over the column already says what it counts, so the number goes bare. A 0 would
    // claim the program counted none, when it said nothing.
    it('shows the plays as a bare number whatever the sort, and nothing without a count', () => {
      renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
        player: true,
        columns: true,
        playerColumns: picked(['title', 'cover', 'plays']),
        playsOf: new Map([['a', 41]]),
      })
      const [a, b] = screen.getAllByTestId('track-row')
      expect(cell(a, 'plays')).toHaveTextContent(/^41$/)
      expect(cell(b, 'plays')).toBeEmptyDOMElement()
    })

    // Probing a file costs an ffprobe: the list only asks when a file column is on.
    it('reads the file properties only when a file column is shown', async () => {
      api.properties.mockResolvedValue({
        codec: 'mp3',
        container: 'mp3',
        sampleRateHz: 44100,
        bitDepth: null,
        channels: 2,
        bitrateKbps: 320,
        sizeBytes: 1,
        createdMs: null,
        modifiedMs: null,
        tagFormats: [],
      })
      renderList([track({ id: 'a' })], null, [], {
        player: true,
        columns: true,
        playerColumns: picked(['title', 'cover', 'artist', 'genre', 'year']),
      })
      expect(api.properties).not.toHaveBeenCalled()
      cleanup()
      const show = onScreen()
      renderList([track({ id: 'a' })], null, [], {
        player: true,
        columns: true,
        playerColumns: picked(['title', 'cover', 'bitrate', 'sampleRate', 'fileType']),
      })
      const row = screen.getByTestId('track-row')
      show([screen.getByTestId('track-drag-a')])
      expect(await within(cell(row, 'bitrate')).findByText('320')).toBeInTheDocument()
      expect(cell(row, 'sampleRate')).toHaveTextContent('44.1')
      expect(cell(row, 'fileType')).toHaveTextContent('WAV')
      expect(api.properties).toHaveBeenCalledWith('/music/a.wav')
    })

    // A list under the virtualizing size mounts every row, so turning kbps on would start an
    // ffprobe per track of the playlist at once; a row probes once it has come on screen.
    it('probes a row for its file columns only once the row has been on screen', async () => {
      api.properties.mockResolvedValue(null)
      const show = onScreen()
      renderList([track({ id: 'a', inputPath: '/music/seen.wav' })], null, [], {
        player: true,
        columns: true,
        playerColumns: picked(['title', 'cover', 'bitrate', 'sampleRate']),
      })
      await act(async () => {})
      expect(api.properties).not.toHaveBeenCalledWith('/music/seen.wav')
      show([screen.getByTestId('track-drag-a')])
      await vi.waitFor(() => expect(api.properties).toHaveBeenCalledWith('/music/seen.wav'))
    })

    // ffprobe names an .m4a's container «mov», a word no DJ knows the file by: the type is the
    // file's own extension, and reading it off the path needs no probe of the file.
    it('shows the file type from the extension, without probing the file', () => {
      api.properties.mockResolvedValue({
        codec: 'aac',
        container: 'mov',
        sampleRateHz: 44100,
        bitDepth: null,
        channels: 2,
        bitrateKbps: 256,
        sizeBytes: 1,
        createdMs: null,
        modifiedMs: null,
        tagFormats: [],
      })
      renderList([track({ id: 'a', inputPath: '/music/a.m4a' })], null, [], {
        player: true,
        columns: true,
        playerColumns: picked(['title', 'cover', 'fileType']),
      })
      expect(cell(screen.getByTestId('track-row'), 'fileType')).toHaveTextContent(/^M4A$/)
      expect(api.properties).not.toHaveBeenCalled()
    })

    // The names over the list take the same template, so the row must lay out from it too.
    it('lays the row out on the grid of the columns', () => {
      const playerColumns = picked(['title', 'cover', 'artist', 'preview', 'year'], { title: 300 })
      renderList([track({ id: 'a' })], null, [], { player: true, columns: true, playerColumns })
      expect(screen.getByTestId('track-row').style.gridTemplateColumns).toBe(
        gridTemplate(playerColumns.shown, playerColumns.widths),
      )
    })
  })

  // Lista keeps its two lines: the columns are the player's alone.
  it('leaves the rows of Lista as they were', () => {
    renderList([track({ id: 'a', meta: { genre: 'House' } })], null, [], { player: true })
    const row = screen.getByTestId('track-row')
    within(row).getByTestId('track-title-line')
    within(row).getByTestId('track-detail-line')
    expect(within(row).queryByTestId('row-col-title')).toBeNull()
    expect(within(row).queryByTestId('row-col-genre')).toBeNull()
  })
})

describe('TrackList context menu', () => {
  it('opens on right click', () => {
    renderList([track({ id: 'a' })])
    expect(screen.queryByTestId('track-menu')).toBeNull()
    fireEvent.contextMenu(screen.getByTestId('track-row'))
    expect(screen.getByTestId('track-menu')).toBeInTheDocument()
  })

  // Right-clicking an unselected row makes it the active track so the single-track
  // menu acts on what the user clicked, not the previous selection.
  it('selects an unselected row before opening', () => {
    const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a', ['a'])
    fireEvent.contextMenu(screen.getAllByTestId('track-row')[1])
    expect(onSelect).toHaveBeenCalledWith('b', {})
  })

  it('reveals and opens the original file, and delegates the path copy to the list owner', () => {
    const { onCopyPath } = renderList([track({ id: 'a' })])
    const row = () => screen.getByTestId('track-row')
    fireEvent.contextMenu(row())
    fireEvent.click(screen.getByTestId('track-menu-reveal'))
    fireEvent.contextMenu(row())
    fireEvent.click(screen.getByTestId('track-menu-open'))
    fireEvent.contextMenu(row())
    fireEvent.click(screen.getByTestId('track-menu-copy'))
    expect(api.reveal).toHaveBeenCalledWith('/music/a.wav')
    expect(api.openFile).toHaveBeenCalledWith('/music/a.wav')
    // Copy path routes through App (so it can toast), not straight to the clipboard here.
    expect(onCopyPath).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }))
  })

  // "Start over" rebuilds the row from the file as if it had just been dropped, so a
  // bad match or stray edits can be discarded in one move; the reset itself lives in App.
  it('delegates start over to the list owner', () => {
    const t = track({ id: 'a' })
    const { onStartOver } = renderList([t])
    fireEvent.contextMenu(screen.getByTestId('track-row'))
    fireEvent.click(screen.getByTestId('track-menu-startover'))
    expect(onStartOver).toHaveBeenCalledWith(t)
  })

  it('delegates search and trash to the list owner', () => {
    const t = track({ id: 'a' })
    const { onSearch, onTrash } = renderList([t])
    fireEvent.contextMenu(screen.getByTestId('track-row'))
    fireEvent.click(screen.getByTestId('track-menu-search'))
    fireEvent.contextMenu(screen.getByTestId('track-row'))
    fireEvent.click(screen.getByTestId('track-menu-trash'))
    expect(onSearch).toHaveBeenCalledWith('a')
    expect(onTrash).toHaveBeenCalledWith(t)
  })

  // Copying a track's tags from the menu lets the user stamp them onto another track —
  // the fast way to share release-level metadata across a crate.
  it('delegates copy-metadata to the list owner', () => {
    const t = track({ id: 'a', meta: { title: 'Song A', artist: 'Artist A' } })
    const { onCopyMeta } = renderList([t])
    fireEvent.contextMenu(screen.getByTestId('track-row'))
    fireEvent.click(screen.getByTestId('track-menu-copy-meta'))
    expect(onCopyMeta).toHaveBeenCalledWith(t)
  })

  // Paste applies whatever was copied onto the right-clicked track.
  it('delegates paste-metadata to the list owner when something has been copied', () => {
    const t = track({ id: 'b' })
    const { onPasteMeta } = renderList([t], null, [], { canPasteMeta: true })
    fireEvent.contextMenu(screen.getByTestId('track-row'))
    fireEvent.click(screen.getByTestId('track-menu-paste-meta'))
    expect(onPasteMeta).toHaveBeenCalledWith(t)
  })

  // Nothing copied yet → no paste item, so the menu never offers a no-op action.
  it('hides paste-metadata until something has been copied', () => {
    renderList([track({ id: 'a' })], null, [], { canPasteMeta: false })
    fireEvent.contextMenu(screen.getByTestId('track-row'))
    expect(screen.getByTestId('track-menu-copy-meta')).toBeInTheDocument()
    expect(screen.queryByTestId('track-menu-paste-meta')).toBeNull()
  })

  it('closes after an action runs', () => {
    renderList([track({ id: 'a' })])
    fireEvent.contextMenu(screen.getByTestId('track-row'))
    fireEvent.click(screen.getByTestId('track-menu-reveal'))
    expect(screen.queryByTestId('track-menu')).toBeNull()
  })

  it('closes on backdrop click without acting', () => {
    renderList([track({ id: 'a' })])
    fireEvent.contextMenu(screen.getByTestId('track-row'))
    fireEvent.click(screen.getByTestId('track-menu-backdrop'))
    expect(screen.queryByTestId('track-menu')).toBeNull()
    expect(api.reveal).not.toHaveBeenCalled()
  })

  // The OS file manager and recycle location are named differently per platform.
  it('uses Windows labels on win32', () => {
    api.platform = 'win32'
    renderList([track({ id: 'a' })])
    fireEvent.contextMenu(screen.getByTestId('track-row'))
    expect(screen.getByTestId('track-menu-reveal')).toHaveTextContent('Show in File Explorer')
    expect(screen.getByTestId('track-menu-trash')).toHaveTextContent('Move to Recycle Bin')
  })
})

// The menu's backdrop covers the list, so a right click on another row lands on it. One
// gesture has to move the menu there, as in Finder, not spend itself on closing the old one.
describe('TrackList menu on another row', () => {
  afterEach(() => {
    Reflect.deleteProperty(document, 'elementsFromPoint')
  })

  function reopenOnSecondRow() {
    const handlers = renderList([track({ id: 'a' }), track({ id: 'b' })])
    const rows = screen.getAllByTestId('track-row')
    fireEvent.contextMenu(rows[0], { clientX: 5, clientY: 5 })
    const backdrop = screen.getByTestId('track-menu-backdrop')
    document.elementsFromPoint = vi.fn(() => [backdrop, rows[1]])
    fireEvent.contextMenu(backdrop, { clientX: 5, clientY: 60 })
    return { ...handlers, rows }
  }

  it('opens the menu on the row right-clicked while another menu is open', () => {
    const { onSelect, onCopyPath } = reopenOnSecondRow()
    expect(screen.getAllByTestId('track-menu')).toHaveLength(1)
    expect(onSelect).toHaveBeenLastCalledWith('b', {})
    fireEvent.click(screen.getByTestId('track-menu-copy'))
    expect(onCopyPath).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
  })

  // The new menu starts afresh like one opened from scratch, so the arrows work from its
  // first item, and Escape lands on the row it belongs to, not the one it left.
  it('hands the focus back to the new row when that menu closes', () => {
    const { rows } = reopenOnSecondRow()
    expect(screen.getByTestId('track-menu-play')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('track-menu'), { key: 'Escape' })
    expect(rows[1]).toHaveFocus()
  })

  // Only another row takes the menu over. A right click that falls on the rail, the tree or
  // the waveform while the menu is open just closes it, as clicking outside does.
  it('only closes the menu when the right click lands outside the rows', () => {
    const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })])
    fireEvent.contextMenu(screen.getAllByTestId('track-row')[0], { clientX: 5, clientY: 5 })
    onSelect.mockClear()
    const outside = document.createElement('div')
    const outsideMenu = vi.fn()
    outside.addEventListener('contextmenu', outsideMenu)
    document.body.appendChild(outside)
    const backdrop = screen.getByTestId('track-menu-backdrop')
    document.elementsFromPoint = vi.fn(() => [backdrop, outside])
    fireEvent.contextMenu(backdrop, { clientX: 500, clientY: 5 })
    expect(screen.queryByTestId('track-menu')).toBeNull()
    expect(onSelect).not.toHaveBeenCalled()
    expect(outsideMenu).not.toHaveBeenCalled()
    outside.remove()
  })

  // Moving the menu to a row already in the selection must keep the whole selection, so its
  // actions still reach every selected track, as a first right click on that row does.
  it('keeps a multi-selection when the menu moves to a row inside it', () => {
    const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a', ['a', 'b'])
    const rows = screen.getAllByTestId('track-row')
    fireEvent.contextMenu(rows[0], { clientX: 5, clientY: 5 })
    const backdrop = screen.getByTestId('track-menu-backdrop')
    document.elementsFromPoint = vi.fn(() => [backdrop, rows[1]])
    fireEvent.contextMenu(backdrop, { clientX: 5, clientY: 60 })
    expect(screen.getAllByTestId('track-menu')).toHaveLength(1)
    expect(onSelect).not.toHaveBeenCalled()
    expect(rows[0]).toHaveAttribute('aria-selected', 'true')
    expect(rows[1]).toHaveAttribute('aria-selected', 'true')
  })
})

describe('TrackList format pill', () => {
  // A mixed crate (vinyl rips in WAV next to bought MP3s) reads faster when each
  // row says its source format, so the user can spot what still needs converting.
  // The format must come from the path — the parsed fileName drops its extension.
  it('shows the source format taken from the file path', () => {
    renderList([track({ id: 'a', inputPath: '/music/song.mp3', fileName: 'song' })])
    expect(screen.getByTestId('track-format')).toHaveTextContent('MP3')
  })

  it('omits the pill when the path has no extension', () => {
    renderList([track({ id: 'a', inputPath: '/music/song', fileName: 'song' })])
    expect(screen.queryByTestId('track-format')).toBeNull()
  })

  it('ignores dots in directory names when reading the extension', () => {
    renderList([track({ id: 'a', inputPath: '/music/My.Crate/song', fileName: 'song' })])
    expect(screen.queryByTestId('track-format')).toBeNull()
  })

  // The duration and the pill under it read as one trailing column the eye scans down.
  // Both render inside fixed-width slots that stay put whether the row has them or not —
  // otherwise a FLAC pill next to an MP3 one, or a missing duration, shifts the column
  // row by row.
  it('reserves the pill and duration slots so the indicator columns never shift', () => {
    renderList([
      track({ id: 'flac', inputPath: '/music/a.flac', fileName: 'a', duration: 189 }),
      track({ id: 'mp3', inputPath: '/music/b.mp3', fileName: 'b', duration: 412 }),
      track({ id: 'bare', inputPath: '/music/c', fileName: 'c' }),
    ])
    expect(screen.getAllByTestId('track-format-slot')).toHaveLength(3)
    expect(screen.getAllByTestId('track-duration-slot')).toHaveLength(3)
  })
})

describe('TrackList right-to-left names', () => {
  it('lets an Arabic or Hebrew title and artist set their own direction, so a cut name keeps its start and the ellipsis lands at its end', () => {
    renderList([
      track({
        id: 'a',
        meta: {
          title: 'ليلة في القاهرة (ريمكس ممتد)',
          artist: 'عمرو دياب وفرقة القاهرة الموسيقية',
        },
      }),
    ])
    expect(screen.getByTestId('track-title')).toHaveAttribute('dir', 'auto')
    expect(screen.getByTestId('track-artist')).toHaveAttribute('dir', 'auto')
  })
})

describe('TrackList quality badge', () => {
  const spectrum = (cutoffHz: number | null) => ({
    image: '',
    cutoffHz,
    sampleRateHz: 44100,
    processed: false,
  })

  // The badge is the whole point of batch triage: a deep cut must be flaggable in the list
  // without opening each track. Shown on .m4a, which can hold AAC or ALAC — the extension
  // promises nothing, so it is graded strictly. A plain .mp3 is exempt (its lowpass is the
  // format) and a lossless container gets the deception verdict instead.
  it('flags a deeply brick-walled track in red', () => {
    renderList([track({ id: 'a', inputPath: '/music/a.m4a', spectrum: spectrum(16000) })])
    expect(screen.getByTestId('track-quality')).toHaveAttribute('data-quality', 'bad')
  })

  // The complaint that drove the container gating: a healthy 320 cutting at 19 kHz was
  // amber in every row of a crate of MP3s. Its lowpass is what the format IS, so the row
  // stays green and triage highlights only what the user can act on.
  it('leaves an honest lossy track green whatever its cut', () => {
    renderList([track({ id: 'a', inputPath: '/music/a.mp3', spectrum: spectrum(16000) })])
    expect(screen.getByTestId('track-quality')).toHaveAttribute('data-quality', 'good')
  })

  // Same cut, but hidden inside a lossless container: the editor's headline is "fake
  // lossless", and the row must say the same so the fake is spottable without opening it.
  it('flags a lossless container hiding a codec cut as transcoded', () => {
    renderList([track({ id: 'a', inputPath: '/music/a.flac', spectrum: spectrum(16000) })])
    expect(screen.getByTestId('track-quality')).toHaveAttribute('data-quality', 'transcoded')
  })

  // Its bands reach the top because all of them are empty: the row called it good quality.
  it('tells a track with no signal apart from a good one, with a mark and no stripe', () => {
    renderList([
      track({
        id: 'a',
        inputPath: '/music/a.wav',
        spectrum: { ...spectrum(22050), hasKnee: false, silent: true },
      }),
    ])
    const pill = screen.getByTestId('track-quality')
    expect(pill).toHaveAttribute('data-quality', 'silent')
    expect(pill).toHaveAttribute('data-tone', 'neutral')
    expect(pill.querySelector('svg')).not.toBeNull()
    expect(screen.getByTestId('track-quality-label')).toHaveTextContent('No audio')
    expect(screen.queryByTestId('track-quality-stripe')).not.toBeInTheDocument()
  })

  it('shows a possible reprocessing as an amber suspicion, never as the red of a measured defect', () => {
    renderList([
      track({
        id: 'a',
        inputPath: '/music/a.flac',
        spectrum: { ...spectrum(16000), processed: true },
      }),
      track({ id: 'b', inputPath: '/music/b.flac', spectrum: spectrum(16000) }),
    ])
    const [processed, transcoded] = screen.getAllByTestId('track-quality')
    expect(processed).toHaveAttribute('data-quality', 'processed')
    expect(processed).toHaveAttribute('data-tone', 'warn')
    expect(transcoded).toHaveAttribute('data-tone', 'danger')
    const stripes = screen.getAllByTestId('track-quality-stripe')
    expect(stripes.map((s) => s.getAttribute('data-tone'))).toEqual(['warn', 'danger'])
  })

  it('flags a moderate shortfall in amber', () => {
    renderList([track({ id: 'a', inputPath: '/music/a.m4a', spectrum: spectrum(18000) })])
    expect(screen.getByTestId('track-quality')).toHaveAttribute('data-quality', 'warn')
  })

  it('marks a clean track as good', () => {
    renderList([track({ id: 'a', spectrum: spectrum(21000) })])
    expect(screen.getByTestId('track-quality')).toHaveAttribute('data-quality', 'good')
  })

  // A clean track must look different from one that was never analyzed: artexjay scanned
  // whole albums by this mark to confirm they were fine, and with the good verdict drawn as
  // nothing, "good" and "not analyzed yet" read the same. The verdict tints the format pill,
  // so a clean track's pill is the one that carries a verdict, and it answers hover with the
  // same verdict a screen reader hears.
  it('tints the format pill of a clean track and names its verdict on hover', () => {
    renderList([
      track({ id: 'a', inputPath: '/music/a.flac', spectrum: spectrum(21000) }),
      track({ id: 'b', inputPath: '/music/b.flac' }),
    ])
    const [clean, unanalyzed] = screen.getAllByTestId('track-format')
    const mark = screen.getByTestId('track-quality')
    expect(mark).toHaveAttribute('data-tone', 'good')
    expect(mark).toContainElement(clean)
    expect(mark).not.toContainElement(unanalyzed)
    expect(mark).toHaveTextContent(i18n.t('editor.qualityGood'))
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.focusIn(mark)
    expect(screen.getByRole('tooltip')).toHaveTextContent(i18n.t('editor.qualityGood'))
  })

  // artexjay 24/09: the verdict moved into the format pill to hand its own 12px slot back to
  // the artist. Scanning down the list still needs it in one column, so it rides the format
  // slot at the row's end whatever other marks the row carries.
  it('carries the verdict inside the format slot, whatever else the row marks', () => {
    renderList([
      track({ id: 'a', inputPath: '/music/a.flac', spectrum: spectrum(21000) }),
      track({
        id: 'b',
        inputPath: '/music/b.flac',
        spectrum: spectrum(16000),
        autoMatched: true,
        metaReadFailed: true,
      }),
      track({ id: 'c', inputPath: '/music/c.flac' }),
      track({ id: 'd', inputPath: '/music/d.flac', analyzing: true }),
    ])
    expect(screen.queryByTestId('track-quality-slot')).not.toBeInTheDocument()
    const slots = screen.getAllByTestId('track-format-slot')
    expect(slots).toHaveLength(4)
    expect(within(slots[0]).getByTestId('track-quality')).toHaveAttribute('data-quality', 'good')
    expect(within(slots[1]).getByTestId('track-quality')).toHaveAttribute(
      'data-quality',
      'transcoded',
    )
    expect(within(slots[2]).queryByTestId('track-quality')).not.toBeInTheDocument()
    expect(within(slots[2]).getByTestId('track-format')).toHaveTextContent('FLAC')
    expect(within(slots[3]).getByTestId('track-quality-loading')).toHaveTextContent('FLAC')
  })

  // Colour alone can't tell amber from red for a colour-blind user, so the two verdicts that
  // ask for attention keep their shape inside the pill. A clean pill goes without, so a good
  // album doesn't fill with symbols.
  it('keeps a shape inside the pill only for the verdicts that ask for attention', () => {
    renderList([
      track({ id: 'a', inputPath: '/music/a.flac', spectrum: spectrum(21000) }),
      track({
        id: 'b',
        inputPath: '/music/b.flac',
        spectrum: { ...spectrum(16000), processed: true },
      }),
      track({ id: 'c', inputPath: '/music/c.flac', spectrum: spectrum(16000) }),
    ])
    const [good, processed, transcoded] = screen.getAllByTestId('track-quality')
    expect(good.querySelector('svg')).toBeNull()
    expect(processed.querySelector('svg')).not.toBeNull()
    expect(transcoded.querySelector('svg')).not.toBeNull()
  })

  // The verdict already lives on the pill as a shape, a tooltip and a spoken label; a word
  // beside it said the same thing again, and an amber "Reprocessed" read as a sentence on a
  // file the detector only suspects.
  it('leaves the verdict to the pill and never repeats it as a word in the row', () => {
    renderList([
      track({ id: 'b', inputPath: '/music/b.flac', spectrum: spectrum(16000) }),
      track({
        id: 'c',
        inputPath: '/music/c.flac',
        spectrum: { ...spectrum(16000), processed: true },
      }),
    ])
    expect(screen.queryByTestId('track-quality-word')).not.toBeInTheDocument()
    const [transcoded, processed] = screen.getAllByTestId('track-quality')
    expect(transcoded).toHaveAttribute('data-tone', 'danger')
    expect(transcoded).toHaveTextContent(i18n.t('editor.qualityTranscode'))
    expect(processed).toHaveAttribute('data-tone', 'warn')
    expect(processed).toHaveTextContent(i18n.t('editor.qualityProcessed'))
  })

  // With no extension there is no format to tint, but an analysed file still owes its
  // verdict: the pill falls back to the bare shape, good included.
  it('draws the bare shape when the file has no format to tint', () => {
    renderList([track({ id: 'a', inputPath: '/music/a', spectrum: spectrum(21000) })])
    expect(screen.getByTestId('track-quality').querySelector('svg')).not.toBeNull()
  })

  it('shows no badge until the track has been analyzed', () => {
    renderList([track({ id: 'a' })])
    expect(screen.queryByTestId('track-quality')).not.toBeInTheDocument()
  })

  // While the spectrum worker runs, the empty slot would read as "never analyzed";
  // the outlined placeholder tells the user the verdict is on its way.
  it('shows a placeholder while the spectrum analysis is in flight', () => {
    renderList([track({ id: 'a', analyzing: true })])
    expect(screen.getByTestId('track-quality-loading')).toBeInTheDocument()
    expect(screen.queryByTestId('track-quality')).not.toBeInTheDocument()
  })

  it('drops the placeholder once the verdict lands', () => {
    renderList([track({ id: 'a', spectrum: spectrum(21000) })])
    expect(screen.queryByTestId('track-quality-loading')).not.toBeInTheDocument()
  })
})

// Play sits over every row at opacity 0 until the pointer hovers it. It was still a Tab
// stop, so a keyboard user walked through an invisible button per track with no ring to
// show where the focus went. The row already answers Space (play), so it stays pointer-only.
describe('TrackList hover overlays', () => {
  it('keeps play out of the Tab order on every row', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], 'a')
    const overlays = screen.getAllByTestId('track-play')
    expect(overlays).toHaveLength(2)
    for (const button of overlays) expect(button).toHaveAttribute('tabindex', '-1')
  })
})

// The hover X used to take the place of the duration and the format pill, so the quality
// verdict vanished right when the pointer was on the row. Removing moved to a two-finger
// swipe, the way Mail deletes: a short one reveals Remove, a full one removes outright.
// ⌫/Supr and the context menu still remove for a mouse with no horizontal scroll.
describe('TrackList swipe to remove', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const swipe = (deltaX: number, deltaY = 0) => {
    fireEvent.wheel(screen.getByTestId('track-row').parentElement as Element, { deltaX, deltaY })
    act(() => vi.advanceTimersByTime(500))
  }

  it('keeps the duration and the format in place when the pointer is on the row', () => {
    renderList([track({ id: 'a', inputPath: '/music/a.flac', duration: 200 })])
    expect(screen.queryByRole('button', { name: i18n.t('trackList.remove') })).toBeNull()
  })

  it('does nothing on a swipe where the list cannot remove by swiping', () => {
    renderList([track({ id: 'a' })], null, [], { swipe: false })
    swipe(400)
    expect(screen.getByTestId('track-row').style.transform).toBe('')
    expect(screen.queryByRole('button', { name: i18n.t('trackList.remove') })).toBeNull()
  })

  it('reveals Remove on a short swipe and removes the track from it', () => {
    const { onSwipeRemove } = renderList([track({ id: 'a' })])
    swipe(70)
    expect(onSwipeRemove).not.toHaveBeenCalled()
    const remove = screen.getByRole('button', { name: i18n.t('trackList.remove') })
    expect(remove).toHaveAttribute('tabindex', '-1')
    fireEvent.click(remove)
    act(() => vi.advanceTimersByTime(200))
    expect(onSwipeRemove).toHaveBeenCalledWith('a')
  })

  // Flush against the row, the button read as part of it (seen in the app 24/09); Mail keeps
  // a gap between the slid row and its action, so the action is a thing of its own.
  it('leaves a gap between the slid row and the Remove button', () => {
    renderList([track({ id: 'a' })])
    swipe(70)
    const slid = Number.parseFloat(
      screen.getByTestId('track-row').style.transform.replace(/[^\d.]/g, ''),
    )
    const width = Number.parseFloat(
      screen.getByRole('button', { name: i18n.t('trackList.remove') }).style.width,
    )
    expect(slid - width).toBeGreaterThanOrEqual(6)
  })

  it('removes the track outright on a full swipe', () => {
    const { onSwipeRemove } = renderList([track({ id: 'a' })])
    swipe(400)
    expect(onSwipeRemove).toHaveBeenCalledWith('a')
  })

  // In the Music tab the swipe is the Delete that asks first, and a cancel keeps the row: the
  // row hands its track over at once and slides back instead of leaving before the answer.
  it('hands the track over at once and slides back in the Music tab, naming the action Delete', () => {
    const { onSwipeRemove } = renderList([track({ id: 'a' })], null, [], { musicTab: true })
    swipe(70)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('trackList.context.delete') }))
    expect(onSwipeRemove).toHaveBeenCalledWith('a')
    expect(screen.getByTestId('track-row').closest('[data-removing]')).toBeNull()
    expect(screen.queryByRole('button', { name: i18n.t('trackList.context.delete') })).toBeNull()

    act(() => vi.advanceTimersByTime(500))
    swipe(400)
    expect(onSwipeRemove).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('track-row').closest('[data-removing]')).toBeNull()
  })

  const drag = (steps: number, deltaX: number, everyMs: number) => {
    const row = screen.getByTestId('track-row').parentElement as Element
    for (let i = 0; i < steps; i++) {
      fireEvent.wheel(row, { deltaX, deltaY: 0 })
      act(() => vi.advanceTimersByTime(everyMs))
    }
    act(() => vi.advanceTimersByTime(500))
  }

  it('reveals Remove on a short flick, because how fast the hand moved says where it was going', () => {
    renderList([track({ id: 'a' })])
    drag(3, 6, 8)
    expect(screen.getByRole('button', { name: i18n.t('trackList.remove') })).toBeInTheDocument()
  })

  it('closes again when the same short distance is covered slowly, a drift that meant nothing', () => {
    renderList([track({ id: 'a' })])
    drag(3, 6, 100)
    expect(screen.queryByRole('button', { name: i18n.t('trackList.remove') })).toBeNull()
  })

  it('never removes the track on speed alone, since taking it off the list cannot be undone', () => {
    const { onSwipeRemove } = renderList([track({ id: 'a' })])
    drag(4, 12, 4)
    act(() => vi.advanceTimersByTime(500))
    expect(onSwipeRemove).not.toHaveBeenCalled()
  })

  it('closes again on a swipe back or a nudge too small to mean it', () => {
    renderList([track({ id: 'a' })])
    swipe(70)
    swipe(-70)
    expect(screen.queryByRole('button', { name: i18n.t('trackList.remove') })).toBeNull()
    swipe(20)
    expect(screen.queryByRole('button', { name: i18n.t('trackList.remove') })).toBeNull()
  })

  // How far the row travels tells the user what letting go will do. One to one with the
  // fingers it overshot the list (Vicent 24/09: "llegaba a más del final"); held back all the
  // way, the grey never reached the end ("se queda a mitad"). So, like Mail: it resists while
  // the swipe is undecided, and once letting go would remove, the grey fills the row exactly.
  const slidBy = () =>
    Number.parseFloat(screen.getByTestId('track-row').style.transform.replace(/[^\d.]/g, ''))
  const swipeWithoutLetting = (total: number) => {
    const wrapper = screen.getByTestId('track-row').parentElement as Element
    for (let i = 0; i < 8; i++) fireEvent.wheel(wrapper, { deltaX: total / 8 })
    act(() => vi.advanceTimersToNextFrame())
  }

  const controlFrames = () => {
    const queue = new Map<number, FrameRequestCallback>()
    let next = 1
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queue.set(next, cb)
      return next++
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => queue.delete(id))
    return {
      pending: () => queue.size,
      run: () => {
        const callbacks = [...queue.values()]
        queue.clear()
        act(() => {
          for (const cb of callbacks) cb(0)
        })
      },
    }
  }

  it('applies a burst of wheel events in one frame, at their sum', () => {
    const frames = controlFrames()
    try {
      renderList([track({ id: 'a' })])
      const wrapper = screen.getByTestId('track-row').parentElement as Element
      for (let i = 0; i < 5; i++) fireEvent.wheel(wrapper, { deltaX: 10 })
      expect(screen.getByTestId('track-row').style.transform).toBe('')
      expect(frames.pending()).toBe(1)
      frames.run()
      expect(slidBy()).toBe(50)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reads the row width once for the whole gesture', () => {
    const frames = controlFrames()
    try {
      const reads = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
      renderList([track({ id: 'a' })])
      reads.mockClear()
      const wrapper = screen.getByTestId('track-row').parentElement as Element
      for (let i = 0; i < 5; i++) fireEvent.wheel(wrapper, { deltaX: 10 })
      frames.run()
      expect(reads).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('drops the pending frame when the row goes away', () => {
    const frames = controlFrames()
    try {
      renderList([track({ id: 'a' })])
      fireEvent.wheel(screen.getByTestId('track-row').parentElement as Element, { deltaX: 10 })
      expect(frames.pending()).toBe(1)
      cleanup()
      expect(frames.pending()).toBe(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('holds the row back while the swipe is still undecided', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
    renderList([track({ id: 'a' })])
    swipeWithoutLetting(150)
    expect(slidBy()).toBeGreaterThan(90)
    expect(slidBy()).toBeLessThan(150)
  })

  it('fills the row to its edge and no further once the swipe removes', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
    renderList([track({ id: 'a' })])
    swipeWithoutLetting(1000)
    expect(slidBy()).toBe(300)
  })

  // Waiting for the wheel to go quiet meant waiting out the trackpad's momentum, close to a
  // second after the fingers lifted (Vicent 29/09: "tarda en quitarla"). Everything in Surco
  // updates optimistically, so the track goes as soon as the swipe crosses the threshold, but
  // not in the same frame: vanishing on the spot read as abrupt (Vicent 29/09: "muy rápido y
  // brusco"). The row finishes its travel to the edge, eased, and then it goes. Unmounting
  // it then jumped every row below a full row height in one frame, so the gap closes over
  // the same 200 ms as the slide, from the same event: one exit, not a slide and then a
  // collapse.
  it('slides the row off to the edge before removing the track', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
    const { onSwipeRemove } = renderList([track({ id: 'a' })])
    swipeWithoutLetting(1000)
    expect(onSwipeRemove).not.toHaveBeenCalled()
    expect(slidBy()).toBe(300)
    expect(screen.getByTestId('track-row').style.transition).not.toBe('none')
    expect(screen.getByTestId('track-row-slot')).toHaveAttribute('data-removing')
    act(() => vi.advanceTimersByTime(200))
    expect(onSwipeRemove).toHaveBeenCalledTimes(1)
    expect(onSwipeRemove).toHaveBeenCalledWith('a')
  })

  // A user who asked the OS to cut motion gets no slide or collapse to sit through: the
  // track goes in the same event that decides it.
  it('removes the track at once, without collapsing, when motion is reduced', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, media: '', addEventListener() {}, removeEventListener() {} })),
    )
    try {
      const { onSwipeRemove } = renderList([track({ id: 'a' })])
      swipeWithoutLetting(1000)
      expect(onSwipeRemove).toHaveBeenCalledTimes(1)
      expect(onSwipeRemove).toHaveBeenCalledWith('a')
      expect(screen.getByTestId('track-row-slot')).not.toHaveAttribute('data-removing')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  // The Remove button is the same removal as the full swipe, so it slides the row off and
  // closes the gap together, the same way, instead of snapping the rows below up.
  it('closes the gap from the Remove button too', () => {
    const { onSwipeRemove } = renderList([track({ id: 'a' })])
    swipe(70)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('trackList.remove') }))
    expect(screen.getByTestId('track-row-slot')).toHaveAttribute('data-removing')
    expect(onSwipeRemove).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(200))
    expect(onSwipeRemove).toHaveBeenCalledTimes(1)
    expect(onSwipeRemove).toHaveBeenCalledWith('a')
  })

  // Once the row is going it is decided: late momentum swinging back, or the pointer leaving
  // mid-exit, must not slide it back into view or remove the track a second time.
  it('holds a removing row where it is until the gap has closed', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
    const { onSwipeRemove } = renderList([track({ id: 'a' })])
    swipeWithoutLetting(1000)
    const slid = slidBy()
    act(() => vi.advanceTimersByTime(180))
    const wrapper = screen.getByTestId('track-row').parentElement as Element
    fireEvent.wheel(wrapper, { deltaX: 400 })
    for (let i = 0; i < 4; i++) fireEvent.wheel(wrapper, { deltaX: -200 })
    fireEvent.mouseLeave(wrapper)
    expect(slidBy()).toBe(slid)
    act(() => vi.advanceTimersByTime(500))
    expect(onSwipeRemove).toHaveBeenCalledTimes(1)
  })

  // The row is held back past Remove, so it travels far less than the fingers do. Deciding on
  // the fingers' travel removed it while the row still looked a third of the way across
  // (Vicent 29/09: "sucede casi al llegar a la mitad"). It decides on what the user sees:
  // the row has to have visibly crossed half of the list before letting go of it.
  it('keeps the track until the row itself has crossed half the list', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400)
    const { onSwipeRemove } = renderList([track({ id: 'a' })])
    swipeWithoutLetting(300)
    act(() => vi.advanceTimersByTime(500))
    expect(onSwipeRemove).not.toHaveBeenCalled()
  })

  // Removed mid-gesture, the next row slides up under the pointer while the trackpad is still
  // sending that same swipe's momentum. It must not take that tail as a swipe of its own and
  // go too; a fresh swipe once the wheel has gone quiet still works.
  it('does not let the tail of a removing swipe move the row that takes its place', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
    const { onSwipeRemove } = renderList([track({ id: 'a' }), track({ id: 'b' })])
    const [rowA, rowB] = screen.getAllByTestId('track-row')
    for (let i = 0; i < 8; i++) fireEvent.wheel(rowA.parentElement as Element, { deltaX: 50 })
    for (let i = 0; i < 20; i++) {
      fireEvent.wheel(rowB.parentElement as Element, { deltaX: 40 })
      act(() => vi.advanceTimersByTime(16))
    }
    expect(onSwipeRemove).not.toHaveBeenCalledWith('b')
    expect(rowB.style.transform).toBe('')
    act(() => vi.advanceTimersByTime(500))
    for (let i = 0; i < 8; i++) fireEvent.wheel(rowB.parentElement as Element, { deltaX: 50 })
    act(() => vi.advanceTimersByTime(200))
    expect(onSwipeRemove).toHaveBeenCalledWith('b')
  })

  // The trackpad sends a wheel event every 8-16 ms, and an easing that restarts on each one
  // leaves the row a step behind the fingers. While the swipe is arriving it follows them 1:1.
  it('follows the fingers with no easing while the swipe is still arriving', () => {
    renderList([track({ id: 'a' })])
    swipeWithoutLetting(60)
    expect(screen.getByTestId('track-row').style.transition).toBe('none')
    expect(screen.getByRole('button', { name: i18n.t('trackList.remove') }).style.transition).toBe(
      'none',
    )
  })

  // Once the fingers lift the row moves on its own, to Remove or back to 0; that step is
  // the one the easing is for, so the transition class takes over again.
  it('eases into place once the fingers lift', () => {
    renderList([track({ id: 'a' })])
    swipeWithoutLetting(60)
    act(() => vi.advanceTimersByTime(500))
    expect(screen.getByTestId('track-row').style.transition).toBe('')
    expect(slidBy()).toBe(90)
  })

  // A trackpad scroll is never perfectly vertical; the list must not start sliding rows
  // sideways while the user is just scrolling it.
  it('ignores a mostly vertical scroll', () => {
    const { onSwipeRemove } = renderList([track({ id: 'a' })])
    swipe(300, 600)
    expect(onSwipeRemove).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: i18n.t('trackList.remove') })).toBeNull()
  })

  it('closes when the pointer leaves the row', () => {
    renderList([track({ id: 'a' })])
    swipe(70)
    fireEvent.mouseLeave(screen.getByTestId('track-row').parentElement as Element)
    expect(screen.queryByRole('button', { name: i18n.t('trackList.remove') })).toBeNull()
  })
})

describe('TrackList keyboard selection', () => {
  // Shift+↓ used to fall through to plain "next", collapsing the multi-selection the user
  // was building: the keyboard had no way to select a range. It must extend from the anchor
  // to the row below the focused one, exactly like a Shift-click there, and carry the focus
  // along so the next press keeps growing the range.
  it('extends the selection from the focused row with Shift and the arrows', () => {
    const { onSelect } = renderList(
      [track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })],
      'a',
    )
    const rows = screen.getAllByTestId('track-row')
    fireEvent.keyDown(rows[1], { key: 'ArrowDown', shiftKey: true })
    expect(onSelect).toHaveBeenCalledWith('c', { shift: true })
    fireEvent.keyDown(rows[1], { key: 'ArrowUp', shiftKey: true })
    expect(onSelect).toHaveBeenLastCalledWith('a', { shift: true })
  })

  // The global handler maps ↓ to "next" and would move the selection a second time,
  // collapsing the range the row just extended.
  it('claims the Shift-arrow press so the global next/prev does not also run', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], 'a')
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    screen.getAllByTestId('track-row')[0].dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('stays put at the ends of the list', () => {
    const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a')
    fireEvent.keyDown(screen.getAllByTestId('track-row')[1], { key: 'ArrowDown', shiftKey: true })
    expect(onSelect).not.toHaveBeenCalled()
  })

  // ⌘Space is Spotlight on the Mac, so there the skipping selection goes on ⇧Space, which
  // Finder already uses to extend. With the focus on the row, the ⇧ no longer falls to play.
  it('toggles the focused row in or out of the selection with Shift+Space on the Mac', () => {
    const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a')
    const rows = screen.getAllByTestId('track-row')
    expect(fireEvent.keyDown(rows[1], { key: ' ', shiftKey: true })).toBe(false)
    expect(onSelect).toHaveBeenCalledWith('b', { meta: true })
    fireEvent.keyDown(rows[1], { key: ' ', metaKey: true })
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  // A held key repeats, and each repeat would flip the row back and forth while the key is down.
  it('toggles the row once while Shift+Space is held', () => {
    const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a')
    const rows = screen.getAllByTestId('track-row')
    fireEvent.keyDown(rows[1], { key: ' ', shiftKey: true })
    expect(fireEvent.keyDown(rows[1], { key: ' ', shiftKey: true, repeat: true })).toBe(false)
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('keeps Ctrl+Space for it on Windows and Linux', () => {
    api.platform = 'win32'
    const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a')
    const rows = screen.getAllByTestId('track-row')
    fireEvent.keyDown(rows[1], { key: ' ', ctrlKey: true })
    expect(onSelect).toHaveBeenCalledWith('b', { meta: true })
    expect(fireEvent.keyDown(rows[1], { key: ' ', shiftKey: true })).toBe(true)
  })
})

describe('TrackList error badge', () => {
  // A failed conversion and unapplied changes were the same hollow ring told apart only by
  // red versus amber, which a colour-blind user cannot separate. The error has to carry a
  // glyph of its own, and the pending ring must stay a plain ring.
  it('marks a failed conversion with an alert glyph, not just a red ring', () => {
    const edited = track({ id: 'b', status: 'done', meta: { title: 'New title' } })
    renderList([
      track({ id: 'a', status: 'error' }),
      {
        ...edited,
        processedSignature: trackSignature({ ...edited, meta: { ...edited.meta, title: 'Old' } }),
      },
    ])
    const [error, stale] = screen.getAllByTestId('track-status-badge')
    expect(error).toHaveAttribute('data-tone', 'danger')
    expect(within(error).getByTestId('track-status-error-glyph')).toBeInTheDocument()
    expect(within(stale).queryByTestId('track-status-error-glyph')).not.toBeInTheDocument()
  })
})

describe('TrackList row state for screen readers', () => {
  // The row's marks are aria-hidden glyphs whose words live only in a hover tooltip, so a
  // screen reader user heard the title and artist and nothing about a failed conversion, a
  // doubtful rip, an unread tag or an applied auto-match. The words must be in the name.
  it('names the conversion, quality, tag-read and auto-match state in the row', () => {
    renderList([
      track({
        id: 'a',
        status: 'error',
        metaReadFailed: true,
        autoMatched: true,
        inputPath: '/music/a.m4a',
        spectrum: { cutoffHz: 16000, sampleRateHz: 44100, processed: false },
      }),
    ])
    const name = screen.getByRole('option').textContent
    expect(name).toContain(i18n.t('trackList.status.error'))
    expect(name).toContain(i18n.t('editor.qualityBad'))
    expect(name).toContain(i18n.t('trackList.metaReadFailed'))
    expect(name).toContain(i18n.t('trackList.autoMatched'))
  })

  it('says why a failed conversion failed, not just that it did, so the user can act from the list', () => {
    renderList([track({ id: 'a', status: 'error', error: 'No space left on device' })])
    expect(screen.getByRole('option').textContent).toContain('No space left on device')
  })
})

describe('TrackList review spark', () => {
  // Among the marks it folded away with them on a narrow row, and the spark lost its place.
  it('keeps the room of the spark out of the marks that fold, before the key', () => {
    renderList([track({ id: 'a', matchReview: true, meta: { key: '11B' } })])
    const room = screen.getByTestId('track-spark-room')
    expect(screen.getByTestId('track-marks')).not.toContainElement(room)
    expect(room.compareDocumentPosition(screen.getByTestId('track-key-slot'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  // A button inside the row's option button is invalid HTML: screen readers flatten the
  // inner control into the option's name and the accept action is lost. It must be a
  // sibling of the row, like play and remove.
  it('keeps the accept-review button outside the row button', () => {
    renderList([track({ id: 'a', matchReview: true, matchConfidence: 0.7 })])
    const row = screen.getByTestId('track-row')
    const spark = screen.getByTestId('track-match-review')
    expect(row).not.toContainElement(spark)
    expect(row.parentElement).toContainElement(spark)
  })

  // Placed by an offset from the row's right edge it went stale as the line gained columns and
  // sat over the key, where a click on the key accepted the match. Tied to the room the line
  // keeps for it, it follows that room whatever stands to its right.
  it('ties the spark to the room its own row keeps for it, not to the edge', () => {
    renderList([track({ id: 'a', matchReview: true, matchConfidence: 0.7 })])
    const row = screen.getByTestId('track-row')
    const spark = screen.getByTestId('track-match-review')
    expect(within(row).getByTestId('track-spark-room')).toHaveClass('[anchor-name:--review-spark]')
    expect(spark).toHaveClass(
      '[position-anchor:--review-spark]',
      'left-[anchor(center)]',
      'top-[anchor(center)]',
    )
    expect(screen.getByTestId('track-drag-a')).toHaveClass('[anchor-scope:--review-spark]')
  })
})

describe('TrackList row controls out of the screen reader and the Tab order', () => {
  // The ▶ only repeats what Space and double-click already do, and the spark's action is a
  // keyboard command: left in the Tab order each row would break the list's single stop.
  it('hides the cover play button from assistive tech and from Tab', () => {
    renderList([track({ id: 'a' })])
    const play = screen.getByTestId('track-play')
    expect(play).toHaveAttribute('aria-hidden', 'true')
    expect(play).toHaveAttribute('tabindex', '-1')
  })

  it('keeps the accept-review spark out of the Tab order but clickable', () => {
    renderList([track({ id: 'a', matchReview: true, matchConfidence: 0.7 })])
    expect(screen.getByTestId('track-match-review')).toHaveAttribute('tabindex', '-1')
  })
})

describe('TrackList current row', () => {
  // Several rows can be selected, but only one is open in the editor. Sighted users see it
  // by its solid fill; a screen reader needs aria-current to tell it from the others.
  it('marks only the row open in the editor as current', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], 'b', ['a', 'b'])
    const rows = screen.getAllByTestId('track-row')
    expect(rows[0]).not.toHaveAttribute('aria-current')
    expect(rows[1]).toHaveAttribute('aria-current', 'true')
  })
})

describe('TrackList unsaved mark', () => {
  const withDisk = (over: Parameters<typeof track>[0], diskTitle: string): TrackItem => {
    const t = track(over)
    return { ...t, diskSignature: trackSignature({ ...t, meta: { ...t.meta, title: diskTitle } }) }
  }

  it('marks a row whose edits are not on disk yet, so it reads apart from one that arrived like that', () => {
    renderList([
      withDisk({ id: 'a', meta: { title: 'Mine' } }, 'Original'),
      withDisk({ id: 'b', meta: { title: 'Same' } }, 'Same'),
      track({ id: 'c' }),
    ])
    const marks = screen.getAllByTestId('track-unsaved')
    expect(marks).toHaveLength(1)
    expect(within(screen.getAllByTestId('track-row')[0]).getByTestId('track-unsaved')).toBe(
      marks[0],
    )
    expect(marks[0]).toHaveTextContent(i18n.t('trackList.unsaved'))
  })

  it('drops the mark once the conversion has written the edits', () => {
    const edited = withDisk({ id: 'a', status: 'done', meta: { title: 'Mine' } }, 'Mine')
    renderList([{ ...edited, processedSignature: edited.diskSignature }])
    expect(screen.queryByTestId('track-unsaved')).not.toBeInTheDocument()
  })

  it('leaves a converted track edited afterwards to its stale badge instead of doubling up', () => {
    const edited = withDisk({ id: 'a', status: 'done', meta: { title: 'Later' } }, 'Mine')
    renderList([
      {
        ...edited,
        processedSignature: trackSignature({ ...edited, meta: { ...edited.meta, title: 'Mine' } }),
      },
    ])
    expect(screen.getByTestId('track-status-badge')).toBeInTheDocument()
    expect(screen.queryByTestId('track-unsaved')).not.toBeInTheDocument()
  })
})

// The batch line says "2 no cuadran"; the two rows say it too, so the DJ finds them in the
// crate without opening each track. Only a verdict earns the dot: a track still waiting on a
// program to close, or still being checked, has nothing wrong with it yet.
describe('TrackList verification dot', () => {
  const verified = (id: string, status: Verification['status']): TrackItem => ({
    ...track({ id, status: 'done' }),
    verification: { status, checks: [] },
  })

  it('a failing row carries the amber dot with its label', () => {
    renderList([verified('a', 'ok'), verified('b', 'mismatch')])
    const dots = screen.getAllByTestId('verify-dot')
    expect(dots).toHaveLength(1)
    expect(within(screen.getAllByTestId('track-row')[1]).getByTestId('verify-dot')).toBe(dots[0])
    expect(dots[0]).toHaveAccessibleName(i18n.t('trackList.verifyMismatch'))
  })

  it('a pending row carries no dot', () => {
    renderList([verified('a', 'pending'), verified('b', 'checking'), track({ id: 'c' })])
    expect(screen.queryByTestId('verify-dot')).toBeNull()
  })
})

// A track whose file Surco backed up before rewriting it carries a quiet mark on its
// row, in place of the toolbar count that climbed with every conversion. The mark has
// to say what it is to a screen reader too, and a click on it opens that backup rather
// than just selecting the row, since that is what someone clicking it is after.
describe('TrackList backup mark', () => {
  it('marks only the rows whose file has a backup, and names it', () => {
    renderListWithBackups([track({ id: 'a' }), track({ id: 'b' })], { '/music/a.wav': Date.now() })
    const marks = screen.getAllByTestId('track-backup')
    expect(marks).toHaveLength(1)
    expect(within(screen.getAllByTestId('track-row')[0]).getByTestId('track-backup')).toBe(marks[0])
    expect(marks[0]).toHaveTextContent(/backup/i)
  })

  // The mark is an undo arrow, which reads as "revert now"; its label has to say the click
  // leads back to the original (the ellipsis: a panel opens first) so it doesn't surprise.
  it('names the mark as the way back to the original', () => {
    renderListWithBackups([track({ id: 'a' })], { '/music/a.wav': Date.now() })
    expect(screen.getByTestId('track-backup')).toHaveTextContent(/back to the original…/i)
  })

  it('opens the backup when its mark is clicked, instead of only selecting the row', () => {
    const { onOpenBackup, onSelect } = renderListWithBackups([track({ id: 'a' })], {
      '/music/a.wav': Date.now(),
    })
    fireEvent.click(screen.getByTestId('track-backup'))
    expect(onOpenBackup).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }))
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe('TrackList replaced mark', () => {
  it('marks a track whose cues Surco moved with the green icon and says so to VoiceOver', () => {
    renderList([track({ id: 'a' })], null, [], {
      replacedShifts: new Map<string, ReplaceShift>([['a', { moved: 120 }]]),
    })
    const mark = screen.getByTestId('track-replaced')
    expect(mark).toHaveAttribute('data-state', 'moved')
    expect(mark).toHaveAttribute('aria-label', 'Cues moved')
    expect(mark).toHaveTextContent('')
  })

  it('marks a track Surco left alone in amber, so the DJ checks it first', () => {
    renderList([track({ id: 'a' })], null, [], {
      replacedShifts: new Map<string, ReplaceShift>([['a', { unmoved: 'drift' }]]),
    })
    const mark = screen.getByTestId('track-replaced')
    expect(mark).toHaveAttribute('data-state', 'unmoved')
    expect(mark).toHaveAttribute('aria-label', 'Cues not moved')
  })

  it('marks a track whose audio already lined up in green, naming the cues', () => {
    renderList([track({ id: 'a' })], null, [], {
      replacedShifts: new Map<string, ReplaceShift>([['a', { lined: true }]]),
    })
    const mark = screen.getByTestId('track-replaced')
    expect(mark).toHaveAttribute('data-state', 'lined')
    expect(mark).toHaveAttribute('aria-label', 'Cues in line')
    expect(mark).toHaveAttribute('data-mark-label', 'Cues in line')
  })

  it('marks a track whose audio is off by a measured amount in amber as not moved', () => {
    renderList([track({ id: 'a' })], null, [], {
      replacedShifts: new Map<string, ReplaceShift>([['a', { offBy: 30 }]]),
    })
    const mark = screen.getByTestId('track-replaced')
    expect(mark).toHaveAttribute('data-state', 'offBy')
    expect(mark).toHaveAttribute('aria-label', 'Cues not moved')
    expect(mark).toHaveAttribute('data-mark-label', 'Cues not moved')
  })

  it('shows no review icon outside the list, so other rows stay as they were', () => {
    renderList([track({ id: 'a' })])
    expect(screen.queryByTestId('track-replaced')).toBeNull()
  })
})

describe('TrackList grid review mark', () => {
  const grid = { bpm: 120, anchorMs: 0 }
  const adjusted: GridReviewEntry['state'] = {
    kind: 'adjusted',
    beforeMs: 38,
    afterMs: 3,
    zones: 1,
    was: { grid, cues: [], flowId: '' },
    left: { grid, cues: [] },
  }

  // Surco saved this grid with nobody watching: the row is where the DJ learns which tracks
  // it touched and by how much, before opening any.
  it('shows on the row what Surco measured before and after adjusting its grid', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
      gridReviews: new Map([['a', adjusted]]),
    })
    const pills = screen.getAllByTestId('grid-review-pill')
    expect(pills).toHaveLength(1)
    expect(screen.getAllByTestId('track-row')[0]).toContainElement(pills[0])
    expect(pills[0]).toHaveTextContent('38 → 3 ms')
  })

  it('shows both marks on a track that was converted and had its grid adjusted', () => {
    renderList([track({ id: 'a' })], null, [], {
      replacedShifts: new Map<string, ReplaceShift>([['a', { moved: 120 }]]),
      gridReviews: new Map([['a', adjusted]]),
    })
    expect(screen.getByTestId('track-replaced')).toBeInTheDocument()
    expect(screen.getByTestId('grid-review-pill')).toBeInTheDocument()
  })

  // The pill's words push the row's chips out in every language: on the row it is the mark,
  // named in full, and the note of the same reason is not drawn beside it.
  it('draws the other audio pill as its mark alone, with no note beside it', () => {
    const sentence = 'rekordbox analysed other audio. Analyse it again there.'
    renderList([track({ id: 'a' })], null, [], {
      gridReviews: new Map([['a', { kind: 'aside', reason: { kind: 'otherAudio' } } as const]]),
      noteOf: () => [{ text: sentence, title: sentence, icon: true }],
      reviewProgram: 'rekordbox',
    })
    const pill = screen.getByTestId('grid-review-pill')
    expect(pill).toHaveAccessibleName(sentence)
    expect(pill).not.toHaveTextContent('other audio')
    expect(screen.queryByTestId('track-note')).toBeNull()
  })

  // A few frames off its file the track can be reviewed as it is, so the mark names only what
  // rekordbox did, with nothing to do in the program.
  it('draws the pill of a track analysed a few frames off its file as its mark alone, named', () => {
    renderList([track({ id: 'a' })], null, [], {
      gridReviews: new Map([['a', { kind: 'aside', reason: { kind: 'shiftedAudio' } } as const]]),
      reviewProgram: 'rekordbox',
    })
    const pill = screen.getByTestId('grid-review-pill')
    expect(pill).toHaveAttribute('data-state', 'aside')
    expect(pill).toHaveAccessibleName('rekordbox analysed other audio')
    expect(pill).not.toHaveTextContent('other audio')
  })

  it('shows no grid mark outside the list, so other rows stay as they were', () => {
    renderList([track({ id: 'a' })])
    expect(screen.queryByTestId('grid-review-pill')).toBeNull()
  })
})

// Main kept a loose-looking track in its folder because a library uses the file. The row says
// so in a state of its own, an icon VoiceOver reads, and never as a skip.
describe('TrackList kept-in-place mark', () => {
  it.each([
    ['listed', 'Updated in place because a library uses the file'],
    ['unverified', 'Updated in place because a library could not be checked'],
  ] as const)('says the track was kept in place (%s)', (kept, label) => {
    renderList([track({ id: 'a', status: 'done', keptInPlace: kept })])
    const mark = screen.getByTestId('track-kept-in-place')
    expect(mark).toHaveAttribute('aria-label', label)
    expect(mark).toHaveAttribute('data-state', kept)
    expect(screen.getByTestId('track-row')).not.toHaveTextContent(/skipped/i)
  })

  it('shows nothing for a track converted where it was sent', () => {
    renderList([track({ id: 'a', status: 'done' })])
    expect(screen.queryByTestId('track-kept-in-place')).toBeNull()
  })
})

describe('TrackList mark of what the last conversion left to tell', () => {
  const held: TrackOutcome = {
    key: 'originalHeld',
    tone: 'warn',
    params: { programs: 'rekordbox' },
  }
  const clicks: TrackOutcome = { key: 'declicked', tone: 'neutral', params: { count: 12 } }

  // The row is read with other tracks open in the editor, so it carries the reason too.
  it('marks a warning with what happened and why', () => {
    renderList([track({ id: 'a', status: 'done', outcomes: [clicks, held] })])
    const mark = screen.getByTestId('track-outcome')
    expect(mark).toHaveAttribute('data-tone', 'warn')
    expect(mark).toHaveTextContent(
      'The original is still in its folder · Still in use in rekordbox',
    )
  })

  it('tells a failure apart from a warning by more than its colour', () => {
    const failed: TrackOutcome = { key: 'libraryCopyFailed', tone: 'bad', detail: 'denied' }
    renderList([track({ id: 'a', outcomes: [held, failed] })])
    expect(screen.getByTestId('track-outcome')).toHaveAttribute('data-tone', 'bad')
    expect(screen.getByTestId('track-outcome-failed')).toBeInTheDocument()
  })

  // Marked for repaired clicks, every row of a vinyl rip would ask to be looked at.
  it('leaves a row with neutral notes alone', () => {
    renderList([track({ id: 'a', status: 'done', outcomes: [clicks] })])
    expect(screen.queryByTestId('track-outcome')).toBeNull()
  })
})

describe('TrackList duplicate mark', () => {
  it('marks the best copy and the worse one with the same duplicate icon in two shapes', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
      duplicateRankById: new Map<string, DuplicateRank>([
        ['a', { rank: 'best', count: 2, identical: false, reason: 'peakCount' }],
        ['b', { rank: 'worse', count: 2, identical: false, reason: 'peakCount' }],
      ]),
    })
    const [rowA, rowB] = screen.getAllByTestId('track-row')
    expect(within(rowA).getByTestId('track-duplicate')).toHaveAttribute('data-rank', 'best')
    expect(within(rowA).getByTestId('track-duplicate')).toHaveTextContent(
      'Best of 2 copies · less limited',
    )
    expect(within(rowB).getByTestId('track-duplicate')).toHaveAttribute('data-rank', 'worse')
    expect(within(rowB).getByTestId('track-duplicate')).toHaveTextContent(
      'There is a better copy in the list · this one is more limited',
    )
  })

  // Two masters nothing separates are not the same audio; saying so would invite the
  // user to delete a copy that differs.
  it('says same audio only for identical copies', () => {
    renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
      duplicateRankById: new Map<string, DuplicateRank>([
        ['a', { rank: 'same', count: 2, identical: true }],
        ['b', { rank: 'same', count: 2, identical: false }],
      ]),
    })
    const [rowA, rowB] = screen.getAllByTestId('track-row')
    expect(within(rowA).getByTestId('track-duplicate')).toHaveTextContent(
      'Same audio as another copy in the list',
    )
    expect(within(rowB).getByTestId('track-duplicate')).toHaveTextContent(
      'No measured difference from another copy in the list',
    )
  })

  // The list must speak the Audio quality section's language: reprocessing is a suspicion
  // there ("Possibly reprocessed"), a transcode is a lossy source, and the duplicate mark
  // must not state either more firmly than the section that measured it.
  it.each([
    ['en', 'processed', 'this one may be reprocessed', 'no sign of reprocessing'],
    ['es', 'processed', 'esta puede estar reprocesada', 'sin reprocesado aparente'],
    ['en', 'upsampled', 'this one is probably upsampled', 'not upsampled'],
    ['es', 'upsampled', 'esta probablemente está reescalada', 'sin reescalar'],
    [
      'en',
      'transcode',
      'this one comes from a lossy source',
      'the other one comes from a lossy source',
    ],
    [
      'es',
      'transcode',
      'esta viene de una fuente con pérdidas',
      'la otra viene de una fuente con pérdidas',
    ],
  ] as const)(
    'words a %s %s reason the way Audio quality does',
    async (lang, reason, worse, best) => {
      await i18n.changeLanguage(lang)
      try {
        renderList([track({ id: 'a' }), track({ id: 'b' })], null, [], {
          duplicateRankById: new Map<string, DuplicateRank>([
            ['a', { rank: 'best', count: 2, identical: false, reason }],
            ['b', { rank: 'worse', count: 2, identical: false, reason }],
          ]),
        })
        const [rowA, rowB] = screen.getAllByTestId('track-row')
        expect(within(rowA).getByTestId('track-duplicate').textContent).toContain(best)
        expect(within(rowB).getByTestId('track-duplicate').textContent).toContain(worse)
      } finally {
        await i18n.changeLanguage('en')
      }
    },
  )

  // An M4A best copy can itself be AAC, so the best row must not claim it has no lossy
  // source; it describes the copy that lost instead, and among three copies "the other"
  // would point at a single copy that is not there.
  it.each([
    ['en', 2, 'Best of 2 copies · the other one comes from a lossy source'],
    ['en', 3, 'Best of 3 copies · another copy comes from a lossy source'],
    ['es', 2, 'Mejor copia de 2 · la otra viene de una fuente con pérdidas'],
    ['es', 3, 'Mejor copia de 3 · otra copia viene de una fuente con pérdidas'],
  ] as const)(
    'words a %s transcode win over %i copies by the copy that lost',
    async (lang, count, text) => {
      await i18n.changeLanguage(lang)
      try {
        renderList([track({ id: 'a' })], null, [], {
          duplicateRankById: new Map<string, DuplicateRank>([
            ['a', { rank: 'best', count, identical: false, reason: 'transcode' }],
          ]),
        })
        expect(screen.getByTestId('track-duplicate')).toHaveTextContent(text)
      } finally {
        await i18n.changeLanguage('en')
      }
    },
  )

  it('draws no duplicate icon on a track with no ranked copy', () => {
    renderList([track({ id: 'a' })])
    expect(screen.queryByTestId('track-duplicate')).toBeNull()
  })
})

function renderListWithBackups(tracks: TrackItem[], backups: Record<string, number>) {
  const onSelect = vi.fn()
  const onOpenBackup = vi.fn()
  render(
    <TrackList
      tracks={tracks}
      selectedId={null}
      selectedIds={new Set()}
      outputFormat="aiff"
      bindings={bindings}
      onSelect={onSelect}
      onActivate={vi.fn()}
      onPlayKey={vi.fn()}
      onRemove={vi.fn()}
      onSwipeRemove={vi.fn()}
      onAcceptReview={vi.fn()}
      onPrefetch={vi.fn()}
      renderMenu={() => null}
      backupAtByPath={new Map(Object.entries(backups))}
      onOpenBackup={onOpenBackup}
    />,
  )
  return { onSelect, onOpenBackup }
}

describe('TrackList row positions', () => {
  const stable = {
    selectedIds: new Set<string>(),
    onSelect: vi.fn(),
    onActivate: vi.fn(),
    onPlayKey: vi.fn(),
    onRemove: vi.fn(),
    onSwipeRemove: vi.fn(),
    onAcceptReview: vi.fn(),
    onPrefetch: vi.fn(),
    renderMenu: () => null,
  }
  const list = (tracks: TrackItem[]) => (
    <TrackList
      tracks={tracks}
      selectedId={null}
      outputFormat="aiff"
      bindings={bindings}
      {...stable}
    />
  )

  // The rows are real DOM, not a window over the list, so a screen reader needs each one to
  // say where it sits: "row 3 of 4", and 4 again for every row once a track is added.
  it('announces each row as its position out of the whole list', () => {
    const tracks = [track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })]
    const { rerender } = render(list(tracks))

    rerender(list([...tracks, track({ id: 'd' })]))

    const rows = screen.getAllByTestId('track-row')
    expect(rows.map((r) => r.getAttribute('aria-posinset'))).toEqual(['1', '2', '3', '4'])
    expect(rows.map((r) => r.getAttribute('aria-setsize'))).toEqual(['4', '4', '4', '4'])
  })

  // An import lands folder by folder, one batch per directory, so a big library grows the
  // list hundreds of times over. Re-rendering every row already listed on each batch made
  // an import of N tracks cost on the order of N² row renders.
  it('does not re-render the rows already listed when a track is appended', () => {
    const tracks = [track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })]
    const { rerender } = render(list(tracks))
    const rowRenders = vi.spyOn(triage, 'trackQuality')

    rerender(list([...tracks, track({ id: 'd' })]))

    expect(rowRenders).toHaveBeenCalledTimes(1)
  })
})

describe('TrackList row wave handoff', () => {
  const list = (tracks: TrackItem[]) => (
    <TrackList
      tracks={tracks}
      selectedId={null}
      selectedIds={new Set<string>()}
      outputFormat="aiff"
      bindings={bindings}
      onSelect={vi.fn()}
      onActivate={vi.fn()}
      onPlayKey={vi.fn()}
      onRemove={vi.fn()}
      onSwipeRemove={vi.fn()}
      onAcceptReview={vi.fn()}
      onPrefetch={vi.fn()}
      renderMenu={() => null}
      showWaves
    />
  )

  it('fades the wave in when it replaces the placeholder line, so the read file arrives instead of cutting over it', () => {
    const { rerender } = render(list([track({ id: 'a', loadingMeta: true })]))
    screen.getByTestId('track-loading')
    rerender(list([track({ id: 'a' })]))
    expect(screen.getByTestId('track-wave-content')).toHaveAttribute('data-arriving')
  })

  it('shows a row already read at once, since no placeholder stood in for its wave', () => {
    render(list([track({ id: 'a' })]))
    expect(screen.getByTestId('track-wave-content')).not.toHaveAttribute('data-arriving')
  })
})

describe('TrackList rows the filter no longer matches', () => {
  // A row whose verdict flipped stays in place so nothing slides under the pointer, but it
  // must read as done: dimmed rows are the ones the next filter refresh will drop.
  it('marks the rows outside the active filter and leaves the rest alone', () => {
    render(
      <TrackList
        tracks={[track({ id: 'a' }), track({ id: 'b' })]}
        selectedId={null}
        selectedIds={new Set()}
        outputFormat="aiff"
        bindings={bindings}
        onSelect={vi.fn()}
        onActivate={vi.fn()}
        onPlayKey={vi.fn()}
        onRemove={vi.fn()}
        onSwipeRemove={vi.fn()}
        onAcceptReview={vi.fn()}
        onPrefetch={vi.fn()}
        renderMenu={() => null}
        outsideFilter={new Set(['a'])}
      />,
    )
    const [a, b] = screen.getAllByTestId('track-row')
    expect(a).toHaveAttribute('data-outside-filter', 'true')
    expect(b).not.toHaveAttribute('data-outside-filter')
  })
})

describe('TrackList reorder', () => {
  const abc = () => [track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })]
  const reorderSpy = () => ({ onMove: vi.fn(), onRemoveSeparator: vi.fn() })

  // One gesture, no handle: where the row is let go decides what the drag does.
  it('draws no grip on rows or separators', () => {
    renderList(abc(), null, [], {
      reorder: reorderSpy(),
      separatorBefore: new Map([['b', ['s1']]]),
    })
    expect(screen.queryByTestId(/^track-grip-/)).not.toBeInTheDocument()
  })

  // The same drag that hands the file to other apps reorders when it comes back down on
  // the list, with a line where it will land.
  it('moves a row dropped back on the list, with a line where it will land', () => {
    const reorder = reorderSpy()
    renderList(abc(), null, [], { reorder })
    fireEvent.dragStart(wrapperOf('c'), { dataTransfer: fakeDataTransfer() })
    expect(api.startTrackDrag).toHaveBeenCalledWith(['/music/c.wav'], undefined)
    const back = fakeDataTransfer([new File([''], 'c.wav')])
    fireEvent.dragOver(wrapperOf('a'), { dataTransfer: back, clientY: -1 })
    expect(screen.getByTestId('reorder-line')).toBeInTheDocument()
    fireEvent.drop(wrapperOf('a'), { dataTransfer: back })
    expect(reorder.onMove).toHaveBeenCalledWith(['c'], 'a')
    expect(screen.queryByTestId('reorder-line')).not.toBeInTheDocument()
    expect(draggedRows()).toBeNull()
  })

  // The window's own drop would take the files as an import; a reorder is not one.
  it('keeps a reorder drop from reaching the window', () => {
    const windowDrop = vi.fn()
    window.addEventListener('drop', windowDrop)
    renderList(abc(), null, [], { reorder: reorderSpy() })
    drag('c', 'a', true)
    window.removeEventListener('drop', windowDrop)
    expect(windowDrop).not.toHaveBeenCalled()
  })

  // Finder's convention, already used by the drag-out: a dragged row that is part of the
  // selection takes the whole selection with it, in list order.
  it('moves the whole selection when the dragged row is part of it', () => {
    const reorder = reorderSpy()
    renderList(abc(), 'c', ['a', 'c'], { reorder })
    drag('a', 'c', false)
    expect(reorder.onMove).toHaveBeenCalledWith(['a', 'c'], null)
  })

  // A separator has no file for other apps: it is a plain drag inside the list.
  it('moves a separator like a row, next to another one if dropped there', () => {
    const reorder = reorderSpy()
    renderList(abc(), null, [], {
      reorder,
      separatorBefore: new Map([
        ['b', ['s1']],
        ['c', ['s2']],
      ]),
    })
    drag('s2', 'b', true)
    expect(reorder.onMove).toHaveBeenCalledWith(['s2'], 'b')
    expect(api.startTrackDrag).not.toHaveBeenCalled()
  })

  it('sends nothing for a drop that leaves the order as it was', () => {
    const reorder = reorderSpy()
    renderList(abc(), null, [], { reorder })
    drag('a', 'a', false)
    expect(reorder.onMove).not.toHaveBeenCalled()
  })

  // Outside a rekordbox playlist in its own order there is nothing to reorder: the drag
  // is only the drag-out, and letting it go on the list does nothing.
  it('neither reorders nor draws a line when the list cannot be reordered', () => {
    renderList(abc())
    fireEvent.dragStart(wrapperOf('c'), { dataTransfer: fakeDataTransfer() })
    expect(api.startTrackDrag).toHaveBeenCalled()
    fireEvent.dragOver(wrapperOf('a'), { dataTransfer: fakeDataTransfer(), clientY: -1 })
    expect(screen.queryByTestId('reorder-line')).not.toBeInTheDocument()
  })

  // A record left by a drag-out that ended outside the window is not this drop: files from
  // Finder let go on the list are not rows to move.
  it('does not move rows for a drop whose files are not the dragged rows', () => {
    const reorder = reorderSpy()
    renderList(abc(), null, [], { reorder })
    fireEvent.dragStart(wrapperOf('c'), { dataTransfer: fakeDataTransfer() })
    const finder = fakeDataTransfer([new File([''], 'elsewhere.wav')])
    fireEvent.dragOver(wrapperOf('a'), { dataTransfer: finder, clientY: -1 })
    fireEvent.drop(wrapperOf('a'), { dataTransfer: finder })
    expect(reorder.onMove).not.toHaveBeenCalled()
  })

  // A DJ playlist can hold a track twice, and each copy is a row of its own, as in rekordbox:
  // the drag has to name the row grabbed, or every gesture on the second copy lands on the first.
  describe('a playlist that holds a track twice', () => {
    const acc = () => [
      track({ id: 'a' }),
      track({ id: 'c' }),
      track({ id: 'c' }),
      track({ id: 'd' }),
    ]
    const copyOf = (id: string, n: number): HTMLElement =>
      screen.getAllByTestId(`track-drag-${id}`)[n]
    const dragCopy = (from: HTMLElement, onto: HTMLElement, above: boolean): void => {
      const dt = fakeDataTransfer()
      fireEvent.dragStart(from, { dataTransfer: dt })
      fireEvent.dragOver(onto, { dataTransfer: dt, clientY: above ? -1 : 1 })
      fireEvent.drop(onto, { dataTransfer: dt })
    }

    it('moves the second copy when that is the row dragged, instead of the first one', () => {
      const reorder = reorderSpy()
      renderList(acc(), null, [], { reorder })
      dragCopy(copyOf('c', 1), wrapperOf('a'), true)
      expect(reorder.onMove).toHaveBeenCalledWith(['c~1'], 'a')
    })

    it('draws the landing line on the second copy while a row hovers it, not on the first', () => {
      renderList(acc(), null, [], { reorder: reorderSpy() })
      const dt = fakeDataTransfer()
      fireEvent.dragStart(wrapperOf('a'), { dataTransfer: dt })
      fireEvent.dragOver(copyOf('c', 1), { dataTransfer: dt, clientY: -1 })
      expect(within(copyOf('c', 1)).getByTestId('reorder-line')).toBeInTheDocument()
      expect(within(copyOf('c', 0)).queryByTestId('reorder-line')).not.toBeInTheDocument()
    })

    it('lands a row between the two copies when it is dropped on the second one', () => {
      const reorder = reorderSpy()
      renderList(acc(), null, [], { reorder })
      dragCopy(wrapperOf('a'), copyOf('c', 1), true)
      expect(reorder.onMove).toHaveBeenCalledWith(['a'], 'c~1')
    })

    // The mix decks load one track, so they still read the grabbed row as its track.
    it('records the row grabbed for the list and the tree, and its track for the decks', () => {
      renderList(acc())
      fireEvent.dragStart(copyOf('c', 1), { dataTransfer: fakeDataTransfer() })
      expect(draggedRows()).toEqual(['c~1'])
      expect(grabbedRow()).toBe('c')
    })

    it('carries the selected rows alone, so a copy left out of the selection stays where it is', () => {
      const reorder = reorderSpy()
      renderList(acc(), 'c~1', ['a', 'c~1'], { reorder })
      dragCopy(copyOf('c', 1), wrapperOf('d'), false)
      expect(reorder.onMove).toHaveBeenCalledWith(['a', 'c~1'], null)
    })

    it('carries both copies of a track when both are selected, as two rows', () => {
      renderList(acc(), 'c', ['c', 'c~1'])
      fireEvent.dragStart(copyOf('c', 0), { dataTransfer: fakeDataTransfer() })
      expect(draggedRows()).toEqual(['c', 'c~1'])
    })

    it('carries only the copy grabbed when it is the other one that is selected', () => {
      renderList(acc(), 'c', ['a', 'c'], { removesRows: true })
      fireEvent.dragStart(copyOf('c', 1), { dataTransfer: fakeDataTransfer() })
      expect(draggedRows()).toEqual(['c~1'])
    })

    it('hands the OS each file once, since two copies of a track are one file', () => {
      renderList(acc(), 'c', ['a', 'c', 'c~1'])
      fireEvent.dragStart(copyOf('c', 1), { dataTransfer: fakeDataTransfer() })
      expect(api.startTrackDrag).toHaveBeenCalledWith(['/music/a.wav', '/music/c.wav'], undefined)
    })
  })

  describe('carrying a row past the rows on screen', () => {
    const frames: FrameRequestCallback[] = []
    const runFrame = (): void => {
      const due = frames.splice(0)
      for (const frame of due) frame(0)
    }
    const scroller = (scrollTop: number): HTMLElement => {
      const root = document.createElement('div')
      root.getBoundingClientRect = () => ({ top: 100, bottom: 600 }) as DOMRect
      root.scrollTop = scrollTop
      document.body.append(root)
      return root
    }
    const flush = (root: HTMLElement): void => {
      screen.getByRole('listbox').getBoundingClientRect = () =>
        ({ top: 100 - root.scrollTop }) as DOMRect
    }
    beforeEach(() => {
      frames.length = 0
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb))
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
        frames.splice(id - 1, 1)
      })
    })
    afterEach(() => {
      vi.restoreAllMocks()
      for (const el of document.body.querySelectorAll(':scope > div:empty')) el.remove()
    })

    it('scrolls the list up while a dragged row is held at its top edge, so it can land above the first row on screen', () => {
      const root = scroller(400)
      renderList(abc(), null, [], { reorder: reorderSpy(), scrollRootRef: { current: root } })
      flush(root)
      const dt = fakeDataTransfer()
      fireEvent.dragStart(wrapperOf('c'), { dataTransfer: dt })
      fireEvent.dragOver(wrapperOf('a'), { dataTransfer: dt, clientY: 104 })
      runFrame()
      runFrame()
      expect(root.scrollTop).toBeLessThan(400)
    })

    it('scrolls the list down while a dragged row is held at its bottom edge', () => {
      const root = scroller(400)
      renderList(abc(), null, [], { reorder: reorderSpy(), scrollRootRef: { current: root } })
      flush(root)
      const dt = fakeDataTransfer()
      fireEvent.dragStart(wrapperOf('a'), { dataTransfer: dt })
      fireEvent.dragOver(wrapperOf('c'), { dataTransfer: dt, clientY: 596 })
      runFrame()
      expect(root.scrollTop).toBeGreaterThan(400)
    })

    it('counts the top edge from under the search and filter header that covers the first rows, since the pointer can never get above it over a row', () => {
      const root = scroller(400)
      renderList(abc(), null, [], { reorder: reorderSpy(), scrollRootRef: { current: root } })
      screen.getByRole('listbox').getBoundingClientRect = () =>
        ({ top: 100 + 120 - 400 }) as DOMRect
      const dt = fakeDataTransfer()
      fireEvent.dragStart(wrapperOf('c'), { dataTransfer: dt })
      fireEvent.dragOver(wrapperOf('a'), { dataTransfer: dt, clientY: 290 })
      runFrame()
      expect(root.scrollTop).toBe(400)
      fireEvent.dragOver(wrapperOf('a'), { dataTransfer: dt, clientY: 230 })
      runFrame()
      runFrame()
      expect(root.scrollTop).toBeLessThan(400)
    })

    it('counts the bottom edge from above the room kept for the player, which covers the last rows', () => {
      const root = scroller(400)
      root.style.paddingBottom = '150px'
      renderList(abc(), null, [], { reorder: reorderSpy(), scrollRootRef: { current: root } })
      flush(root)
      const dt = fakeDataTransfer()
      fireEvent.dragStart(wrapperOf('a'), { dataTransfer: dt })
      fireEvent.dragOver(wrapperOf('c'), { dataTransfer: dt, clientY: 440 })
      runFrame()
      expect(root.scrollTop).toBeGreaterThan(400)
    })

    it('stops scrolling once the row is dropped or the drag leaves the list, so the list never keeps moving on its own', () => {
      const root = scroller(400)
      renderList(abc(), null, [], { reorder: reorderSpy(), scrollRootRef: { current: root } })
      flush(root)
      const dt = fakeDataTransfer()
      fireEvent.dragStart(wrapperOf('c'), { dataTransfer: dt })
      fireEvent.dragOver(wrapperOf('a'), { dataTransfer: dt, clientY: 104 })
      runFrame()
      fireEvent.dragLeave(screen.getByRole('listbox'), {
        dataTransfer: dt,
        relatedTarget: document.body,
      })
      const left = root.scrollTop
      runFrame()
      runFrame()
      expect(root.scrollTop).toBe(left)
      fireEvent.dragOver(wrapperOf('a'), { dataTransfer: dt, clientY: 104 })
      runFrame()
      fireEvent.drop(wrapperOf('a'), { dataTransfer: dt })
      const dropped = root.scrollTop
      runFrame()
      runFrame()
      expect(root.scrollTop).toBe(dropped)
    })

    it('leaves the list where it is for files dragged in from Finder, which are an import and not a reorder', () => {
      const root = scroller(400)
      renderList(abc(), null, [], { reorder: reorderSpy(), scrollRootRef: { current: root } })
      flush(root)
      fireEvent.dragOver(wrapperOf('a'), { dataTransfer: fakeDataTransfer(), clientY: 104 })
      runFrame()
      expect(root.scrollTop).toBe(400)
    })
  })

  // The line promises where a drop lands; left behind after the drag leaves the list, it
  // promises a drop that the list will no longer take.
  it('takes the insertion line away when the drag leaves the list', () => {
    renderList(abc(), null, [], { reorder: reorderSpy() })
    const dt = fakeDataTransfer()
    fireEvent.dragStart(wrapperOf('c'), { dataTransfer: dt })
    fireEvent.dragOver(wrapperOf('a'), { dataTransfer: dt, clientY: -1 })
    expect(screen.getByTestId('reorder-line')).toBeInTheDocument()
    fireEvent.dragLeave(screen.getByRole('listbox'), {
      dataTransfer: dt,
      relatedTarget: document.body,
    })
    expect(screen.queryByTestId('reorder-line')).not.toBeInTheDocument()
  })

  // Moving between rows crosses child elements, each firing a leave; the line stays.
  // The line lies over the edge of the row it points at instead of taking room between
  // rows: room of its own pushed every row below it down mid-drag, the row under the
  // pointer included, so the place the line promised moved as it appeared.
  it('shows the insertion line without adding anything between the rows', () => {
    renderList(abc(), null, [], { reorder: reorderSpy() })
    const list = screen.getByRole('listbox')
    const before = [...list.children]
    const dt = fakeDataTransfer()
    fireEvent.dragStart(wrapperOf('c'), { dataTransfer: dt })
    fireEvent.dragOver(wrapperOf('a'), { dataTransfer: dt, clientY: -1 })
    expect([...list.children]).toEqual(before)
    expect(wrapperOf('a')).toContainElement(screen.getByTestId('reorder-line'))
  })

  it('draws the line for a drop at the end inside the last row', () => {
    renderList(abc(), null, [], { reorder: reorderSpy() })
    const list = screen.getByRole('listbox')
    const before = [...list.children]
    const dt = fakeDataTransfer()
    fireEvent.dragStart(wrapperOf('a'), { dataTransfer: dt })
    fireEvent.dragOver(wrapperOf('c'), { dataTransfer: dt, clientY: 1 })
    expect([...list.children]).toEqual(before)
    expect(wrapperOf('c')).toContainElement(screen.getByTestId('reorder-line'))
  })

  it('draws the line over a separator the drop lands before', () => {
    renderList(abc(), null, [], {
      reorder: reorderSpy(),
      separatorBefore: new Map([['b', ['s1']]]),
    })
    const dt = fakeDataTransfer()
    fireEvent.dragStart(wrapperOf('c'), { dataTransfer: dt })
    fireEvent.dragOver(wrapperOf('s1'), { dataTransfer: dt, clientY: -1 })
    expect(wrapperOf('s1')).toContainElement(screen.getByTestId('reorder-line'))
  })

  it('draws the line for a drop at the end inside the last separator when one closes the list', () => {
    renderList(abc(), null, [], { reorder: reorderSpy(), trailingSeparators: ['s9'] })
    const dt = fakeDataTransfer()
    fireEvent.dragStart(wrapperOf('a'), { dataTransfer: dt })
    fireEvent.dragOver(wrapperOf('s9'), { dataTransfer: dt, clientY: 1 })
    expect(wrapperOf('s9')).toContainElement(screen.getByTestId('reorder-line'))
  })

  it('keeps the insertion line while the drag moves between rows', () => {
    renderList(abc(), null, [], { reorder: reorderSpy() })
    const dt = fakeDataTransfer()
    fireEvent.dragStart(wrapperOf('c'), { dataTransfer: dt })
    fireEvent.dragOver(wrapperOf('a'), { dataTransfer: dt, clientY: -1 })
    fireEvent.dragLeave(wrapperOf('a'), { dataTransfer: dt, relatedTarget: wrapperOf('b') })
    expect(screen.getByTestId('reorder-line')).toBeInTheDocument()
  })

  it('removes a separator from its own line', () => {
    const reorder = reorderSpy()
    renderList(abc(), null, [], { reorder, separatorBefore: new Map([['b', ['s1']]]) })
    fireEvent.click(screen.getByTestId('separator-remove-s1'))
    expect(reorder.onRemoveSeparator).toHaveBeenCalledWith('s1')
  })

  // The right-click menu was the only way in and DJs never found it: the gap between two rows
  // offers the separator right where it will go.
  it('inserts a separator from the gap between two rows, above the lower one', () => {
    const onInsertSeparator = vi.fn()
    renderList(abc(), null, [], { reorder: { ...reorderSpy(), onInsertSeparator } })
    fireEvent.click(screen.getByTestId('separator-insert-c'))
    expect(onInsertSeparator).toHaveBeenCalledWith('c')
  })

  it('offers no gap above the first row nor where a separator already breaks the list', () => {
    renderList(abc(), null, [], {
      reorder: { ...reorderSpy(), onInsertSeparator: vi.fn() },
      separatorBefore: new Map([['b', ['s1']]]),
    })
    expect(screen.queryByTestId('separator-insert-a')).not.toBeInTheDocument()
    expect(screen.queryByTestId('separator-insert-b')).not.toBeInTheDocument()
    expect(screen.getByTestId('separator-insert-c')).toBeInTheDocument()
  })

  // The gap lies over the top of the row, so a click or a double click there must still be
  // the row's: otherwise the edge of every row stops selecting and playing.
  it('selects and plays the row from the band the gap lies over', () => {
    const { onSelect, onActivate } = renderList(abc(), null, [], {
      reorder: { ...reorderSpy(), onInsertSeparator: vi.fn() },
    })
    const band = screen.getByTestId('separator-insert-b').parentElement as HTMLElement
    fireEvent.click(band, { metaKey: true })
    expect(onSelect).toHaveBeenCalledWith('b', { meta: true, shift: false })
    fireEvent.doubleClick(band)
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
  })

  it('offers no gap where the program cannot take a separator', () => {
    renderList(abc(), null, [], { reorder: reorderSpy() })
    expect(screen.queryByTestId('separator-insert-b')).not.toBeInTheDocument()
  })

  it('names the gap button in a tooltip on hover', () => {
    vi.useFakeTimers()
    renderList(abc(), null, [], { reorder: { ...reorderSpy(), onInsertSeparator: vi.fn() } })
    const button = screen.getByTestId('separator-insert-b')
    fireEvent.pointerEnter(button)
    fireEvent.pointerMove(button, { clientX: 10, clientY: 10 })
    try {
      act(() => vi.advanceTimersByTime(500))
      expect(screen.getByRole('tooltip')).toHaveTextContent(
        i18n.t('sources.reorder.insertSeparator'),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  // A right click on the row's top edge is still the row's: its menu opens there too.
  it('opens the row menu from the band the gap lies over', () => {
    renderList(abc(), null, [], { reorder: { ...reorderSpy(), onInsertSeparator: vi.fn() } })
    const band = screen.getByTestId('separator-insert-b').parentElement as HTMLElement
    fireEvent.contextMenu(band)
    expect(screen.getByTestId('track-menu')).toBeInTheDocument()
  })

  // Clicking the edge leaves the row focused, so Enter, ⌫ and ⇧↑/↓ act on it right away.
  it('focuses the row a click on its band selects', () => {
    renderList(abc(), null, [], { reorder: { ...reorderSpy(), onInsertSeparator: vi.fn() } })
    const band = screen.getByTestId('separator-insert-b').parentElement as HTMLElement
    fireEvent.click(band)
    expect(screen.getAllByTestId('track-row')[1]).toHaveFocus()
  })

  // The invisible + reaches below the band; until the band itself is hovered it must not take
  // a click meant for the row's title, or a stray click writes a separator to the DJ's playlist.
  it('lets the + take clicks only while the gap is hovered', () => {
    renderList(abc(), null, [], { reorder: { ...reorderSpy(), onInsertSeparator: vi.fn() } })
    expect(screen.getByTestId('separator-insert-b')).toHaveAttribute('data-clicks', 'gap-hover')
  })

  // A swiped row has slid aside and shows Remove under its edge: the gap would cover it.
  it('offers no gap on a row swiped aside', () => {
    vi.useFakeTimers()
    try {
      renderList(abc(), null, [], { reorder: { ...reorderSpy(), onInsertSeparator: vi.fn() } })
      const wrapper = screen.getAllByTestId('track-row')[1].parentElement as Element
      for (let i = 0; i < 8; i++) fireEvent.wheel(wrapper, { deltaX: 10 })
      act(() => vi.advanceTimersToNextFrame())
      expect(screen.queryByTestId('separator-insert-b')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  // Pressing + and slipping a pixel must insert, not pick the track up and drag its file out.
  it('starts no drag from the + button', () => {
    renderList(abc(), null, [], { reorder: { ...reorderSpy(), onInsertSeparator: vi.fn() } })
    api.startTrackDrag.mockClear()
    fireEvent.dragStart(screen.getByTestId('separator-insert-b'))
    expect(api.startTrackDrag).not.toHaveBeenCalled()
  })

  // The line was drawn in two halves around the ✕, so every editable playlist showed its
  // breaks with a hole in the middle even with the ✕ hidden. One line runs end to end and
  // the ✕ is laid over it.
  it('draws a separator as one unbroken line with its remove button laid over it', () => {
    renderList(abc(), null, [], {
      reorder: reorderSpy(),
      separatorBefore: new Map([['b', ['s1']]]),
    })
    const separator = screen.getByTestId('track-separator-s1')
    expect(within(separator).getAllByTestId('separator-line-s1')).toHaveLength(1)
    expect(within(separator).getByTestId('separator-remove-s1')).toBeInTheDocument()
  })

  // The ✕ is a bare glyph on a dashed line; hovering it has to say what it removes.
  it('names the separator remove button in a tooltip on hover', () => {
    vi.useFakeTimers()
    renderList(abc(), null, [], {
      reorder: reorderSpy(),
      separatorBefore: new Map([['b', ['s1']]]),
    })
    const button = screen.getByTestId('separator-remove-s1')
    fireEvent.pointerEnter(button)
    fireEvent.pointerMove(button, { clientX: 10, clientY: 10 })
    act(() => vi.advanceTimersByTime(500))
    expect(screen.getByRole('tooltip')).toHaveTextContent(i18n.t('sources.reorder.removeSeparator'))
    vi.useRealTimers()
  })

  // A listbox holds options only: a focusable button inside it is announced as part of the
  // list and stops Tab inside it. The line and its ✕ stay out of the accessibility tree,
  // and the keyboard removes a separator from the row menu instead.
  it('keeps the separator line and its remove button out of the listbox semantics', () => {
    renderList(abc(), null, [], {
      reorder: reorderSpy(),
      separatorBefore: new Map([['b', ['s1']]]),
    })
    expect(screen.getByTestId('track-separator-s1')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('separator-remove-s1')).toHaveAttribute('tabindex', '-1')
  })

  it('draws the separators after the last row', () => {
    renderList(abc(), null, [], { trailingSeparators: ['s9'] })
    expect(
      wrapperOf('c').compareDocumentPosition(wrapperOf('s9')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // The tree reads what the list is dragging from this record, not from files the OS may
  // or may not bring back into Surco's window; a finished drag must not leave it behind.
  it('records the rows of a drag-out and forgets them when the drag ends', () => {
    renderList(abc(), 'c', ['a', 'c'])
    fireEvent.dragStart(wrapperOf('c'), { dataTransfer: fakeDataTransfer() })
    expect(draggedRows()).toEqual(['a', 'c'])
    fireEvent.dragEnd(window)
    expect(draggedRows()).toBeNull()
    fireEvent.dragStart(wrapperOf('b'), { dataTransfer: fakeDataTransfer() })
    fireEvent.pointerDown(window)
    expect(draggedRows()).toBeNull()
  })

  // The tree and the open playlist are re-read on focus; a re-read landing mid-drag brings
  // new row objects for the same tracks, and the drop must still move the dragged row.
  it('still drops the dragged row when the list re-renders mid-drag', () => {
    const reorder = reorderSpy()
    const props = (tracks: TrackItem[]) => ({
      tracks,
      selectedId: null,
      selectedIds: new Set<string>(),
      outputFormat: 'aiff' as const,
      bindings,
      onSelect: vi.fn(),
      onActivate: vi.fn(),
      onPlayKey: vi.fn(),
      onRemove: vi.fn(),
      onSwipeRemove: vi.fn(),
      onAcceptReview: vi.fn(),
      onPrefetch: vi.fn(),
      renderMenu: () => null,
      reorder,
    })
    const { rerender } = render(<TrackList {...props(abc())} />)
    const dt = fakeDataTransfer()
    fireEvent.dragStart(wrapperOf('c'), { dataTransfer: dt })
    rerender(<TrackList {...props(abc())} />)
    fireEvent.dragOver(wrapperOf('a'), { dataTransfer: dt, clientY: -1 })
    fireEvent.drop(wrapperOf('a'), { dataTransfer: dt })
    expect(reorder.onMove).toHaveBeenCalledWith(['c'], 'a')
  })
})

describe('TrackList row waves', () => {
  const observed: Element[] = []
  let report: IntersectionObserverCallback = () => {}
  class OnScreen {
    constructor(cb: IntersectionObserverCallback) {
      report = cb
    }
    observe(el: Element): void {
      observed.push(el)
    }
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] {
      return []
    }
  }
  const real = globalThis.IntersectionObserver
  beforeEach(() => {
    observed.length = 0
    globalThis.IntersectionObserver = OnScreen as unknown as typeof IntersectionObserver
  })
  afterEach(() => {
    globalThis.IntersectionObserver = real
  })
  const show = (rows: Element[]) =>
    act(() =>
      report(
        rows.map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry),
        {} as IntersectionObserver,
      ),
    )

  it('asks for the waves of the rows on screen only, since a 985-row playlist asked for all of them and held the covers back for seven seconds', async () => {
    const rowWaves = vi.fn<Api['rowWaves']>(async () => ({}))
    Object.assign(window, { api: { ...api, rowWaves } })
    const tracks = Array.from({ length: 50 }, (_, i) => track({ id: `t${i}` }))
    render(
      <TrackList
        tracks={tracks}
        selectedId={null}
        selectedIds={new Set()}
        outputFormat="aiff"
        bindings={bindings}
        onSelect={vi.fn()}
        onActivate={vi.fn()}
        onPlayKey={vi.fn()}
        onRemove={vi.fn()}
        onSwipeRemove={vi.fn()}
        onAcceptReview={vi.fn()}
        onPrefetch={vi.fn()}
        onVisible={vi.fn()}
        renderMenu={() => null}
      />,
    )
    expect(observed).toHaveLength(50)
    show(observed.slice(0, 5))
    await vi.waitFor(() => expect(rowWaves).toHaveBeenCalledTimes(1))
    expect(rowWaves.mock.calls[0][0].map((r) => r.path)).toEqual(
      tracks.slice(0, 5).map((t) => t.inputPath),
    )
    show([observed[30]])
    await vi.waitFor(() => expect(rowWaves).toHaveBeenCalledTimes(2))
    expect(rowWaves.mock.calls[1][0].map((r) => r.path)).toEqual([tracks[30].inputPath])
  })

  it('reads no waves at all while the user has them hidden, since nobody would see the bars', async () => {
    const rowWaves = vi.fn<Api['rowWaves']>(async () => ({}))
    Object.assign(window, { api: { ...api, rowWaves } })
    const tracks = Array.from({ length: 5 }, (_, i) => track({ id: `t${i}` }))
    render(
      <TrackList
        tracks={tracks}
        selectedId={null}
        selectedIds={new Set()}
        outputFormat="aiff"
        bindings={bindings}
        showWaves={false}
        onSelect={vi.fn()}
        onActivate={vi.fn()}
        onPlayKey={vi.fn()}
        onRemove={vi.fn()}
        onSwipeRemove={vi.fn()}
        onAcceptReview={vi.fn()}
        onPrefetch={vi.fn()}
        onVisible={vi.fn()}
        renderMenu={() => null}
      />,
    )
    show(observed.slice(0, 5))
    await new Promise((r) => setTimeout(r, 30))
    expect(rowWaves).not.toHaveBeenCalled()
  })

  // A row a filter or search takes off the list never scrolls out of view: it just goes.
  // Without a last "not visible" report the auto-match sweep kept treating it as on screen
  // and probed it ahead of the rows the user is actually looking at.
  it('reports a row that leaves the list as no longer visible', () => {
    Object.assign(window, { api: { ...api, rowWaves: vi.fn<Api['rowWaves']>(async () => ({})) } })
    const onVisible = vi.fn()
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const list = (shown: typeof tracks) => (
      <TrackList
        tracks={shown}
        selectedId={null}
        selectedIds={new Set()}
        outputFormat="aiff"
        bindings={bindings}
        onSelect={vi.fn()}
        onActivate={vi.fn()}
        onPlayKey={vi.fn()}
        onRemove={vi.fn()}
        onSwipeRemove={vi.fn()}
        onAcceptReview={vi.fn()}
        onPrefetch={vi.fn()}
        onVisible={onVisible}
        renderMenu={() => null}
      />
    )
    const { rerender } = render(list(tracks))
    show(observed.slice(0, 2))

    rerender(list([tracks[1]]))

    expect(onVisible).toHaveBeenLastCalledWith('a', false)
  })

  // Two rows of one track are on and off screen each on its own: reported by track, the
  // copy that scrolls out would take the one still in view off screen with it.
  it('reports each copy of a repeated track under its own row key', () => {
    Object.assign(window, { api: { ...api, rowWaves: vi.fn<Api['rowWaves']>(async () => ({})) } })
    const onVisible = vi.fn()
    const a = track({ id: 'a' })
    render(
      <TrackList
        tracks={[a, track({ id: 'b' }), a]}
        selectedId={null}
        selectedIds={new Set()}
        outputFormat="aiff"
        bindings={bindings}
        onSelect={vi.fn()}
        onActivate={vi.fn()}
        onPlayKey={vi.fn()}
        onRemove={vi.fn()}
        onSwipeRemove={vi.fn()}
        onAcceptReview={vi.fn()}
        onPrefetch={vi.fn()}
        onVisible={onVisible}
        renderMenu={() => null}
      />,
    )

    show(observed.slice(0, 3))

    expect(onVisible.mock.calls).toEqual([
      ['a', true],
      ['b', true],
      ['a~1', true],
    ])
  })
})

describe('TrackList past a few hundred rows', () => {
  const ROW_PX = 80
  const VIEW_PX = 400
  const many = (n: number) => Array.from({ length: n }, (_, i) => track({ id: `t${i}` }))
  const realOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
  const realRect = Element.prototype.getBoundingClientRect
  let rowPx = ROW_PX
  beforeEach(() => {
    rowPx = ROW_PX
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const rect = realRect.call(this)
      if ((this as HTMLElement).dataset?.testid !== 'track-list-window') return rect
      const scroller = this.closest<HTMLElement>('[data-testid="scroller"]')
      return { ...rect, top: -(scroller?.scrollTop ?? 0) } as DOMRect
    }
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.dataset.testid === 'scroller') return VIEW_PX
        return this.hasAttribute('data-index') ? rowPx : 0
      },
    })
  })
  afterEach(() => {
    Element.prototype.getBoundingClientRect = realRect
    if (realOffsetHeight)
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', realOffsetHeight)
  })

  function renderScrolled(
    tracks: TrackItem[],
    extra: {
      separatorBefore?: ReadonlyMap<string, readonly string[]>
      selectedId?: string
      showWaves?: boolean
      density?: Density
      columns?: boolean
      sideInfo?: ReadonlyMap<string, SideRowInfo>
    } = {},
  ) {
    const scrollRootRef = { current: null as HTMLDivElement | null }
    const revealRowRef = { current: null as ((id: string) => void) | null }
    const rowRegistry = { current: new Map<string, HTMLButtonElement>() }
    const ui = (showWaves: boolean | undefined) => (
      <div
        data-testid="scroller"
        ref={(el) => {
          scrollRootRef.current = el
          if (el) Object.defineProperty(el, 'clientHeight', { configurable: true, value: VIEW_PX })
          if (el)
            Object.defineProperty(el, 'scrollHeight', {
              configurable: true,
              value: tracks.length * ROW_PX,
            })
          if (el)
            el.scrollTo = ((opts: ScrollToOptions) => {
              el.scrollTop = opts.top ?? 0
              fireEvent.scroll(el)
            }) as typeof el.scrollTo
        }}
      >
        <TrackList
          tracks={tracks}
          selectedId={extra.selectedId ?? null}
          selectedIds={new Set(extra.selectedId ? [extra.selectedId] : [])}
          outputFormat="aiff"
          bindings={bindings}
          onSelect={vi.fn()}
          onActivate={vi.fn()}
          onPlayKey={vi.fn()}
          onRemove={vi.fn()}
          onSwipeRemove={vi.fn()}
          onAcceptReview={vi.fn()}
          onPrefetch={vi.fn()}
          renderMenu={() => null}
          scrollRootRef={scrollRootRef}
          rowRegistry={rowRegistry}
          revealRowRef={revealRowRef}
          separatorBefore={extra.separatorBefore}
          showWaves={showWaves}
          columns={extra.columns}
          sideInfo={extra.sideInfo}
        />
      </div>
    )
    const { rerender } = render(ui(extra.showWaves), {
      wrapper: ({ children }) => (
        <SettingsProvider settings={{ density: extra.density }}>{children}</SettingsProvider>
      ),
    })
    const scroller = screen.getByTestId('scroller')
    const scrollTo = (top: number) =>
      act(() => {
        scroller.scrollTop = top
        fireEvent.scroll(scroller)
      })
    const showWaves = (waves: boolean) => rerender(ui(waves))
    return { scroller, scrollTo, revealRowRef, rowRegistry, showWaves }
  }

  it('mounts only the rows around the viewport, since 8,250 mounted rows scrolled at 13 fps', () => {
    renderScrolled(many(8250))
    const mounted = screen.getAllByTestId('track-row').length
    expect(mounted).toBeGreaterThan(0)
    expect(mounted).toBeLessThan(40)
  })

  // The rows not mounted yet count at the estimate, so a wrong one makes the scrollbar lie
  // about the list's length and jump as the real rows mount over it.
  it.each(ROW_SIZES)(
    'sizes the whole list as rows really measure (waves $waves, compact $compact)',
    ({ waves, compact }) => {
      rowPx = rowPxFromClasses(waves, compact)
      renderScrolled(many(1000), { showWaves: waves, density: compact ? 'compact' : 'normal' })
      expect(screen.getByTestId('track-list-window').style.height).toBe(`${1000 * rowPx}px`)
    },
  )

  // The player's rows in columns are shorter than any other, and the scrollbar must know it.
  it('sizes the rows in columns at 28 px under either density, as the player list is always compact', () => {
    expect(columnRowPx(false)).toBe(28)
    expect(estimatedRowPx(false, false, true)).toBe(28)
  })

  it('sizes the whole list as rows in columns really measure', () => {
    rowPx = columnRowPx(true)
    renderScrolled(many(1000), { showWaves: false, columns: true })
    expect(rowPx).toBe(estimatedRowPx(false, true, true))
    expect(rowPx).toBe(28)
    expect(screen.getByTestId('track-list-window').style.height).toBe(`${1000 * rowPx}px`)
    expect(screen.getAllByTestId('track-row').length).toBeLessThan(40)
  })

  // Every row changes height at once. The list remembers the rows it measured off the
  // estimate (those holding a separator, 24 px taller: its 22 plus the gap), and the ones
  // scrolled out of the window are not measured again until they come back, so the
  // scrollbar kept counting them at their height from before the switch.
  it('sizes the whole list again when the waves are turned off', () => {
    const observed = new Set<Element>()
    let report: ResizeObserverCallback = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          report = cb
        }
        observe(el: Element) {
          observed.add(el)
        }
        unobserve(el: Element) {
          observed.delete(el)
        }
        disconnect() {}
      },
    )
    const resize = () =>
      act(() =>
        report(
          [...observed].map(
            (target) =>
              ({
                target,
                borderBoxSize: [
                  {
                    blockSize:
                      rowPx + (target.querySelector('[data-testid^="track-separator-"]') ? 24 : 0),
                    inlineSize: 0,
                  },
                ],
              }) as never,
          ),
          {} as ResizeObserver,
        ),
      )
    try {
      const tracks = many(1000)
      rowPx = rowPxFromClasses(true, false)
      const { showWaves, scrollTo } = renderScrolled(tracks, {
        showWaves: true,
        separatorBefore: new Map(tracks.slice(495, 506).map((t) => [t.id, [`s-${t.id}`]])),
      })
      scrollTo(500 * rowPx)
      resize()
      scrollTo(0)
      rowPx = rowPxFromClasses(false, false)
      showWaves(false)
      resize()
      expect(screen.getByTestId('track-list-window').style.height).toBe(`${1000 * rowPx}px`)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps every row of a smaller list mounted, the way it always scrolled smoothly', () => {
    renderScrolled(many(300))
    expect(screen.getAllByTestId('track-row')).toHaveLength(300)
  })

  it('mounts the rows the list is scrolled to', () => {
    const { scrollTo } = renderScrolled(many(1000))
    expect(screen.queryByTestId('track-drag-t500')).toBeNull()
    scrollTo(500 * ROW_PX)
    expect(screen.getByTestId('track-drag-t500')).toBeInTheDocument()
    expect(screen.queryByTestId('track-drag-t0')).toBeNull()
  })

  it('numbers a row by its place in the whole list, not among the rows mounted', () => {
    const { scrollTo } = renderScrolled(many(1000))
    scrollTo(500 * ROW_PX)
    const row = within(screen.getByTestId('track-drag-t500')).getByTestId('track-row')
    expect(row).toHaveAttribute('aria-posinset', '501')
    expect(row).toHaveAttribute('aria-setsize', '1000')
  })

  // The list re-renders for its own reasons (a row menu, the drop line, the scroll) while
  // the same rows stay mounted; their numbers are already right, and rewriting every one on
  // each of those renders was work for nothing.
  it('leaves the row numbers alone on a re-render that mounts no other rows', () => {
    renderScrolled(many(1000))
    const renumbered = vi.spyOn(Element.prototype, 'setAttribute')
    fireEvent.contextMenu(screen.getAllByTestId('track-row')[0])
    expect(renumbered.mock.calls.filter(([name]) => name === 'aria-posinset')).toEqual([])
    renumbered.mockRestore()
  })

  it('draws a playlist separator above the row it breaks before', () => {
    const { scrollTo } = renderScrolled(many(1000), {
      separatorBefore: new Map([['t500', ['s1']]]),
    })
    scrollTo(500 * ROW_PX)
    expect(
      wrapperOf('s1').compareDocumentPosition(wrapperOf('t500')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // Only mounted rows exist to take Tab, so a stop left on a row scrolled out of the window
  // (the selected one, or the first of the list) would leave the list unreachable.
  it('keeps the tab stop on a mounted row when the selected one is scrolled away', () => {
    const { scrollTo } = renderScrolled(many(1000), { selectedId: 't0' })
    scrollTo(500 * ROW_PX)
    const stops = screen.getAllByTestId('track-row').filter((r) => r.tabIndex === 0)
    expect(stops).toHaveLength(1)
  })

  it('keeps the tab stop on a mounted row with nothing selected after scrolling', () => {
    const { scrollTo } = renderScrolled(many(1000))
    scrollTo(500 * ROW_PX)
    const stops = screen.getAllByTestId('track-row').filter((r) => r.tabIndex === 0)
    expect(stops).toHaveLength(1)
  })

  // The rows mounted above the viewport are overscan: a stop there would make Tab, ⌘1 and F6
  // scroll the list back up instead of landing where the DJ is looking.
  it('puts the fallback tab stop on the first row in view, not on one mounted above it', () => {
    const { scrollTo } = renderScrolled(many(1000))
    scrollTo(500 * ROW_PX)
    const top = (el: Element) =>
      Number((el as HTMLElement).style.transform.match(/translateY\((-?[\d.]+)px\)/)?.[1])
    const mounted = [...document.querySelectorAll('[data-index]')]
    const at = mounted.findIndex(
      (el) => within(el as HTMLElement).getByTestId('track-row').tabIndex === 0,
    )
    expect(at).toBeGreaterThan(0)
    expect(top(mounted[at])).toBeGreaterThanOrEqual(500 * ROW_PX)
    expect(top(mounted[at - 1])).toBeLessThan(500 * ROW_PX)
  })

  it('leaves the tab stop on the selected row while it is mounted', () => {
    const { scrollTo } = renderScrolled(many(1000), { selectedId: 't495' })
    scrollTo(500 * ROW_PX)
    const row = within(screen.getByTestId('track-drag-t495')).getByTestId('track-row')
    expect(row).toHaveAttribute('tabindex', '0')
  })

  it('brings a row that is not mounted into view, so the keyboard can reach any track', () => {
    const { revealRowRef, rowRegistry } = renderScrolled(many(1000))
    expect(rowRegistry.current.has('t900')).toBe(false)
    act(() => revealRowRef.current?.('t900'))
    expect(rowRegistry.current.get('t900')).toBeInTheDocument()
  })

  // End, PageDown and continuous playback name the row they land on by its key: looked up
  // by track id, the second copy of a track at the far end of a long playlist was never found
  // and the list stayed where it was.
  it('goes from a song to its side though the list has not mounted it', async () => {
    const tracks = many(600)
    const { scrollTo, rowRegistry } = renderScrolled(tracks, {
      sideInfo: new Map<string, SideRowInfo>([
        [tracks[0].id, { side: { count: 1, collapsed: false } }],
        [tracks[300].id, { within: tracks[0].id }],
      ]),
    })
    scrollTo(300 * ROW_PX)
    expect(rowRegistry.current.has(tracks[0].id)).toBe(false)
    const song = rowRegistry.current.get(tracks[300].id) as HTMLElement
    song.focus()
    fireEvent.keyDown(song, { key: 'ArrowLeft' })
    await waitFor(() => expect(rowRegistry.current.get(tracks[0].id)).toHaveFocus())
  })

  it('brings the second copy of a track into view by its row key', () => {
    const rows = many(1000)
    const { revealRowRef, rowRegistry } = renderScrolled([
      ...rows.slice(0, 900),
      rows[0],
      ...rows.slice(900),
    ])
    expect(rowRegistry.current.has('t0~1')).toBe(false)
    act(() => revealRowRef.current?.('t0~1'))
    expect(rowRegistry.current.get('t0~1')).toBeInTheDocument()
  })

  it('offers no reveal on a smaller list, where every row is already mounted', () => {
    const { revealRowRef } = renderScrolled(many(300))
    expect(revealRowRef.current).toBeNull()
  })
})

describe('TrackList row size estimates', () => {
  it('steps the rows by whole 4 px, with no gap to push each one further off the grid', () => {
    expect(ROW_SIZES.map(({ waves, compact }) => rowPxFromClasses(waves, compact) % 4)).toEqual(
      ROW_SIZES.map(() => 0),
    )
    renderList([track({ id: 'a' }), track({ id: 'b' })], null)
    expect(screen.getByRole('listbox').style.gap).toBe('0')
  })

  // The estimate stands in for rows the browser hasn't laid out; read off the same classes
  // the row wears, so a change to the row's padding or text height can't leave it behind.
  it.each(ROW_SIZES)(
    'estimates a row as tall as its classes make it (waves $waves, compact $compact)',
    ({ waves, compact }) => {
      expect(estimatedRowPx(waves, compact)).toBe(rowPxFromClasses(waves, compact))
    },
  )

  // Past 150 rows the ones off screen skip layout and take this size for the scrollbar; a
  // wrong one makes it jump as they scroll in. The gap between rows is not part of the row.
  it.each(ROW_SIZES)(
    'reserves for a row not laid out yet the height it will have (waves $waves, compact $compact)',
    ({ waves, compact }) => {
      const tracks = Array.from({ length: 200 }, (_, i) => track({ id: `t${i}` }))
      renderList(tracks, null, [], { showWaves: waves, density: compact ? 'compact' : 'normal' })
      expect(wrapperOf('t0').style.getPropertyValue('contain-intrinsic-size')).toBe(
        `auto ${rowPxFromClasses(waves, compact)}px`,
      )
    },
  )
})

describe('TrackList row notes', () => {
  it('says beside the artist why a row is in the list, so the DJ knows what to fix before opening it', () => {
    render(
      <TrackList
        tracks={[track({ id: 'a' }), track({ id: 'b' })]}
        selectedId={null}
        selectedIds={new Set()}
        outputFormat="aiff"
        bindings={bindings}
        onSelect={vi.fn()}
        onActivate={vi.fn()}
        onPlayKey={vi.fn()}
        onRemove={vi.fn()}
        onSwipeRemove={vi.fn()}
        onAcceptReview={vi.fn()}
        onPrefetch={vi.fn()}
        renderMenu={() => null}
        noteOf={(t) =>
          t.id === 'a' ? { text: '−92 ms', title: 'Rejilla 92 ms adelantada' } : undefined
        }
      />,
    )
    const [first, second] = screen.getAllByTestId('track-row')
    const note = within(first).getByTestId('track-note')
    expect(note).toHaveTextContent('−92 ms')
    expect(hoverTooltip(note)).toEqual('Rejilla 92 ms adelantada')
    expect(within(first).getByTestId('track-artist')).toBeInTheDocument()
    expect(within(second).queryByTestId('track-note')).toBeNull()
  })

  // A track can be in Cues mal for several reasons at once; each is its own note, and the one
  // that depends on a judgement reads quieter than what the DJ hears at the decks.
  it('gives each reason its own note, the soft one in the quiet colour', () => {
    render(
      <TrackList
        tracks={[track({ id: 'a' })]}
        selectedId={null}
        selectedIds={new Set()}
        outputFormat="aiff"
        bindings={bindings}
        onSelect={vi.fn()}
        onActivate={vi.fn()}
        onPlayKey={vi.fn()}
        onRemove={vi.fn()}
        onSwipeRemove={vi.fn()}
        onAcceptReview={vi.fn()}
        onPrefetch={vi.fn()}
        renderMenu={() => null}
        noteOf={() => [
          { text: 'Silencio', title: 'Hay un cue 1,5 s antes de que suene la pista' },
          { text: 'Compás', title: 'Hay cues que no caen en el 1 del compás', soft: true },
        ]}
      />,
    )
    const [silence, bar] = screen.getAllByTestId('track-note')
    expect(silence).toHaveTextContent('Silencio')
    expect(silence).toHaveClass('text-warn')
    expect(bar).toHaveTextContent('Compás')
    expect(bar).toHaveClass('text-fg-muted')
    expect(hoverTooltip(bar)).toEqual('Hay cues que no caen en el 1 del compás')
  })
})

describe('TrackList title of a versioned track', () => {
  const observed: { el: Element; fire: () => void }[] = []
  beforeEach(() => {
    observed.length = 0
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private cb: ResizeObserverCallback) {}
        observe(el: Element): void {
          observed.push({
            el,
            fire: () =>
              this.cb(
                [{ contentRect: { width: 154 } } as ResizeObserverEntry],
                this as unknown as ResizeObserver,
              ),
          })
        }
        disconnect(): void {}
      },
    )
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return {
            font: '',
            letterSpacing: '',
            measureText: (s: string) => ({ width: s.length * 7 }),
          }
        }
      },
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  it('cuts the middle of a long version so rows of the same track still differ at the end', () => {
    renderList([
      track({ id: 'a', meta: { title: 'Pray (W.I.P. In The Church Mix)' } }),
      track({ id: 'b', meta: { title: 'A long title that carries no version at all' } }),
    ])
    act(() => {
      for (const o of observed) o.fire()
    })
    const [versioned, plain] = screen.getAllByTestId('track-title')
    expect(within(versioned).getByTestId('track-title-fit')).toHaveTextContent(
      /^Pray \(W\.I\.P\. In … Mix\)$/,
    )
    expect(within(versioned).getByTestId('track-title-fit')).toHaveAttribute('aria-hidden', 'true')
    expect(within(versioned).getByText('Pray (W.I.P. In The Church Mix)')).toBeInTheDocument()
    expect(plain).toHaveTextContent(/^A long title that carries no version at all$/)
    expect(within(plain).queryByTestId('track-title-fit')).toBeNull()
  })

  // Double-clicking the divider fits the list to its titles; a title cut in the middle still
  // has to count at its full width, or the column never widens for it.
  it('counts the cut part of a row title when the list is fitted to its titles', () => {
    renderList([track({ id: 'a', meta: { title: 'Pray (W.I.P. In The Church Mix)' } })])
    act(() => {
      for (const o of observed) o.fire()
    })
    const fit = screen.getByTestId('track-title-fit')
    const row = fitOverflow(fit.closest('[data-fit]') as HTMLElement)
    expect(row.scrollWidth - row.clientWidth).toBe(
      ('Pray (W.I.P. In The Church Mix)'.length - (fit.textContent ?? '').length) * 7,
    )
  })

  it('cuts the middle of a version in square brackets too, so a remaster still reads as one on the row', () => {
    renderList([
      track({ id: 'a', meta: { title: 'Strings of Life (Original) [Remastered 2026]' } }),
    ])
    act(() => {
      for (const o of observed) o.fire()
    })
    expect(screen.getByTestId('track-title-fit')).toHaveTextContent(/… 2026\]$/)
  })

  it('names the row on hover when the title is cut in the middle, though its box holds it', () => {
    renderList([
      track({
        id: 'a',
        listLabel: 'Pray (W.I.P. In The Church Mix)',
        meta: { title: 'Pray (W.I.P. In The Church Mix)', artist: 'B' },
      }),
    ])
    act(() => {
      for (const o of observed) o.fire()
    })
    expect(screen.getByTestId('track-title-fit')).toBeInTheDocument()
    expect(hoverTooltip(screen.getByTestId('track-title'))).toBe(
      'Pray (W.I.P. In The Church Mix) · B',
    )
  })

  it('shows the whole title when it fits', () => {
    renderList([track({ id: 'a', meta: { title: 'Pray (Edit)' } })])
    act(() => {
      for (const o of observed) o.fire()
    })
    expect(screen.getByTestId('track-title')).toHaveTextContent(/^Pray \(Edit\)$/)
    expect(screen.queryByTestId('track-title-fit')).toBeNull()
  })
})

describe('a row with more marks than its line holds', () => {
  afterEach(() => vi.restoreAllMocks())

  it('keeps the artist readable and folds the marks that do not fit into a +N that names them', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute('data-testid') === 'track-automatched' ? 16 : 2
    })
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(16)
    renderList([track({ id: 'a', autoMatched: true })], null, [], {
      playedPaths: new Set(['/music/a.wav']),
    })
    const row = screen.getByTestId('track-row')
    const more = within(row).getByTestId('track-marks-more')
    expect(more).toHaveTextContent('+1')
    expect(hoverTooltip(more)).toEqual(i18n.t('trackList.autoMatched'))
  })

  // At their own 12 px the marks of the second line began inside the 16 px box: a sliver of them
  // showed and +N left them out. The empty first item lets a mark wider than the box wrap too.
  it('gives every mark the whole height of the line, so a second line starts out of sight', () => {
    renderList([track({ id: 'a', autoMatched: true })])
    expect(screen.getByTestId('track-marks')).toHaveClass('*:h-4', 'before:h-4', 'before:w-0')
  })

  // At 300 px, the list's narrowest, a grid note and the marks pushed the format off the row.
  it('keeps the key and the format out of the part of the line that gives way', () => {
    renderList([track({ id: 'a', autoMatched: true, meta: { key: '8A' } })], null, [], {
      noteOf: () => ({ text: '−212 ms', title: 'off' }),
    })
    const yielding = screen.getByTestId('track-detail-yielding')
    expect(yielding).toHaveClass('min-w-0', 'overflow-x-clip')
    for (const id of ['track-artist', 'track-note', 'track-marks'])
      expect(yielding).toContainElement(screen.getByTestId(id))
    for (const id of ['track-key-slot', 'track-format-slot'])
      expect(yielding).not.toContainElement(screen.getByTestId(id))
  })

  // Half of the narrowest title cell cut the second silence figure, which reads as another figure.
  it('leaves the notes of both ends whole in a column row at its narrowest', () => {
    const side = (end: 'start' | 'end') => ({ text: '9,9 s', title: end, side: end })
    renderList([track({ id: 'a' })], null, [], {
      player: true,
      columns: true,
      noteOf: () => [side('start'), side('end')],
    })
    expect(screen.getByTestId('track-marks').parentElement).toHaveClass(
      'max-w-[max(50%,min(100%-1.5rem,6.5rem))]',
    )
  })

  it('cuts the marks at the end of the title cell in a column row, never over the artist', () => {
    renderList([track({ id: 'a', matchReview: true })], null, [], { player: true, columns: true })
    const box = screen.getByTestId('track-marks').parentElement
    expect(box).toHaveClass('overflow-x-clip')
    expect(box).not.toContainElement(screen.getByTestId('track-spark-room'))
  })

  it('shows no +N while every mark fits', () => {
    renderList([track({ id: 'a', autoMatched: true })], null, [], {
      playedPaths: new Set(['/music/a.wav']),
    })
    expect(screen.queryByTestId('track-marks-more')).not.toBeInTheDocument()
  })
})

// A fitted Title must hold each row's title and the marks drawn after it, and rows off screen
// are not in the DOM, so the marks' room is worked out from the same facts the row draws from.
describe('title marks room', () => {
  const proposed: AutoMark = {
    kind: 'proposed',
    proposals: [50000, 100000].map((ms) => ({ ms, sure: true, quietBars: 8 })),
  }
  const marked = track({
    id: 'a',
    analyzeFailed: true,
    autoMatched: true,
    keptInPlace: 'listed',
    verification: { status: 'mismatch', checks: [] } as unknown as Verification,
  })
  const facts = {
    played: true,
    backupAt: undefined,
    duplicate: { rank: 'best', count: 2, identical: false, reason: 'peakCount' } as DuplicateRank,
    matched: false,
    replaced: { moved: 120 } as ReplaceShift,
    cuesUnsaved: true,
    autoMark: proposed,
  }

  it('adds up the icons, dots, chip frame and gaps a marked title draws', () => {
    expect(titleMarksOf(marked, { ...facts, note: { text: '+12 ms', title: 'off' } })).toEqual({
      line: MARK_DOT_PX + MARK_GAP_PX + CHIP_FRAME_PX + MARK_GAP_PX,
      tail: 6 * MARK_ICON_PX + MARK_DOT_PX + 6 * MARK_GAP_PX + MARK_GAP_PX,
      note: '+12 ms',
      proposals: 2,
    })
  })

  // The spark is laid over the row on the end of the title's cell, on room the marks box keeps
  // for it; a fit without that room puts the spark over the title's last letters.
  it('keeps the room the review spark lands on', () => {
    expect(
      titleMarksOf(track({ id: 'r', matchReview: true }), {
        played: false,
        matched: false,
        cuesUnsaved: false,
      }),
    ).toEqual({ line: 0, tail: MARK_GAP_PX + SPARK_ROOM_PX, note: undefined, proposals: undefined })
  })

  // If the row gains or loses a mark the estimate does not know of, the fitted Title cuts it.
  it('matches the marks a row in columns really draws', () => {
    renderList([marked], null, [], {
      player: true,
      columns: true,
      playedPaths: new Set([marked.inputPath]),
      duplicateRankById: new Map([['a', facts.duplicate]]),
      replacedShifts: new Map([['a', facts.replaced]]),
      unsavedCueIds: new Set(['a']),
      autoMarkById: new Map([['a', proposed]]),
    })
    const px = (el: Element): number =>
      el.querySelector('svg') ? 12 : /\bh-1\.5\b/.test(el.innerHTML + el.className) ? 6 : NaN
    const inner = [...screen.getByTestId('track-marks').children]
    const innerPx = inner.reduce((sum, el) => sum + px(el), 0) + (inner.length - 1) * 8
    const linePx =
      (screen.queryByTestId('track-cues-unsaved') ? 6 + 8 : 0) +
      (screen.queryByTestId('track-auto-mark') ? 14 + 8 : 0)
    expect(titleMarksOf(marked, facts)).toEqual({
      line: linePx,
      tail: innerPx,
      note: undefined,
      proposals: 2,
    })
  })

  const MARK_TESTIDS: Record<TitleMark, string[]> = {
    cuesUnsaved: ['track-cues-unsaved'],
    proposals: ['track-auto-mark'],
    note: ['track-note'],
    readFailed: ['track-audio-failed', 'track-meta-failed'],
    outcome: ['track-outcome'],
    verifyMismatch: ['verify-dot'],
    unsaved: ['track-unsaved'],
    played: ['track-played'],
    backup: ['track-backup'],
    autoMatched: ['track-automatched'],
    cleaned: ['track-cleaned'],
    duplicate: ['track-duplicate'],
    matched: ['track-matching'],
    keptInPlace: ['track-kept-in-place'],
    replaced: ['track-replaced'],
    reviewSpark: ['track-match-review'],
  }
  const note: GridNote = { text: '−92 ms', title: 'Rejilla 92 ms adelantada' }
  const cleanedTitle = { title: { raw: 'Alpha  Mix', before: 'Alpha  Mix', to: 'Alpha Mix' } }
  const unsavedOver = (t: TrackItem): TrackItem => ({
    ...t,
    diskSignature: trackSignature({ ...t, meta: { ...t.meta, title: 'On disk' } }),
  })
  const bare: TitleMarkFacts = { played: false, matched: false, cuesUnsaved: false }
  type MarkCase = { track: TrackItem; facts: TitleMarkFacts }
  const cases: [string, MarkCase][] = [
    ['backup', { track: track({ id: 'a' }), facts: { ...bare, backupAt: 1_700_000_000_000 } }],
    [
      'cleaned',
      {
        track: track({ id: 'a', meta: { title: 'Alpha Mix' }, cleaned: cleanedTitle }),
        facts: bare,
      },
    ],
    ['matched', { track: track({ id: 'a' }), facts: { ...bare, matched: true } }],
    ['unsaved', { track: unsavedOver(track({ id: 'a', meta: { title: 'Edited' } })), facts: bare }],
    ['note', { track: track({ id: 'a' }), facts: { ...bare, note } }],
    [
      'a warning of its last conversion',
      {
        track: track({ id: 'a', outcomes: [{ key: 'normalizeSkipped', tone: 'warn' }] }),
        facts: bare,
      },
    ],
    ['reviewSpark', { track: track({ id: 'a', matchReview: true }), facts: bare }],
    ['proposals', { track: track({ id: 'a' }), facts: { ...bare, autoMark: proposed } }],
    ['autoMatched', { track: track({ id: 'a', autoMatched: true }), facts: bare }],
    [
      'a review the auto-match settled',
      { track: track({ id: 'a', autoMatched: true, matchReview: true }), facts: bare },
    ],
    [
      'a review already matched',
      {
        track: track({ id: 'a', matched: true, matchReview: true }),
        facts: { ...bare, played: true },
      },
    ],
    [
      'all of them',
      {
        track: unsavedOver(
          track({
            id: 'a',
            meta: { title: 'Alpha Mix' },
            cleaned: cleanedTitle,
            analyzeFailed: true,
            outcomes: [{ key: 'normalizeSkipped', tone: 'warn' }],
            keptInPlace: 'listed',
            matchReview: true,
            verification: { status: 'mismatch', checks: [] } as unknown as Verification,
          }),
        ),
        facts: { ...facts, autoMark: proposed, backupAt: 1_700_000_000_000, matched: true, note },
      },
    ],
  ]

  // The estimate repeats the row's conditions for the rows off screen; a condition changed on
  // one side only would fit the Title to marks the row does not draw, or cut the ones it does.
  it.each(cases)('counts the marks a real row in columns draws with %s', (_name, c) => {
    const { track: t, facts: f } = c
    renderList([t], null, [], {
      player: true,
      columns: true,
      playedPaths: f.played ? new Set([t.inputPath]) : undefined,
      backupAtByPath: f.backupAt === undefined ? undefined : new Map([[t.inputPath, f.backupAt]]),
      duplicateRankById: f.duplicate ? new Map([[t.id, f.duplicate]]) : undefined,
      matchingIds: f.matched ? new Set([t.id]) : undefined,
      replacedShifts: f.replaced ? new Map([[t.id, f.replaced]]) : undefined,
      unsavedCueIds: f.cuesUnsaved ? new Set([t.id]) : undefined,
      autoMarkById: f.autoMark ? new Map([[t.id, f.autoMark]]) : undefined,
      noteOf: f.note ? () => f.note : undefined,
    })
    const drawn = (Object.keys(MARK_TESTIDS) as TitleMark[]).filter((mark) =>
      MARK_TESTIDS[mark].some((id) => screen.queryByTestId(id) !== null),
    )
    expect(drawn.length).toBeGreaterThan(0)
    expect(titleMarksIn(t, f).sort()).toEqual(drawn.sort())
  })

  // The width measured from the note's words knows nothing of the arrow beside them, and a Title
  // fitted without it cuts the last figure.
  it('leaves room for the arrow of each silence note', () => {
    const t = track({ id: 'a' })
    const words = { text: '2,1 s', title: '' }
    const plain = titleMarksOf(t, { ...bare, note: [words, words] }).tail
    const sided = titleMarksOf(t, {
      ...bare,
      note: [
        { ...words, side: 'start' },
        { ...words, side: 'end' },
      ],
    }).tail
    expect(sided - plain).toBe(2 * (MARK_ICON_PX + NOTE_ARROW_GAP_PX))
  })

  // The marks take at most half the cell, so a short title with many marks still needs twice
  // their room or they fold behind +N.
  it('is the title plus its marks, or twice the marks when they would pass half the cell', () => {
    const m = { line: 36, tail: 134, note: 'x', proposals: 2 }
    expect(titleCellWidth(100, m, 30, 50)).toBe(100 + 36 + 50 + 8 + 164)
    expect(titleCellWidth(10, { ...m, line: 0 }, 30, 0)).toBe(2 * 164)
    expect(titleCellWidth(120, { line: 0, tail: 0 }, 0, 0)).toBe(128)
  })
})

describe('TrackList sides', () => {
  const rec = track({ id: 'rec', duration: 861, meta: { title: 'Bases EP A' } })
  const one = track({ id: 'one', meta: { title: 'Rock Da House', artist: 'Tall Paul' } })
  const two = track({ id: 'two', meta: { title: 'Thinking Black' } })
  const loose = track({ id: 'loose', meta: { title: 'Pray' } })
  const rows = [rec, one, two, loose]
  const infoOf = (collapsed = false): ReadonlyMap<string, SideRowInfo> =>
    new Map<string, SideRowInfo>([
      ['rec', { side: { count: 2, collapsed } }],
      ['one', { within: 'rec', own: false }],
      ['two', { within: 'rec', own: true }],
    ])

  function renderSides(
    selected: string | null = null,
    {
      collapsed = false,
      list = collapsed ? [rec, loose] : rows,
      selectedIds,
    }: { collapsed?: boolean; list?: TrackItem[]; selectedIds?: string[] } = {},
  ) {
    const onFoldSide = vi.fn()
    const view = renderList(list, selected, selectedIds, {
      sideInfo: infoOf(collapsed),
      onFoldSide,
      rowRegistry: { current: new Map() },
    })
    return { ...view, onFoldSide }
  }
  const row = (i: number) => screen.getAllByTestId('track-row')[i]

  it('lands on the row after the songs when a side is removed from the keyboard', () => {
    const { onSelect } = renderSides('rec', { selectedIds: ['rec'] })
    fireEvent.keyDown(row(0), { key: 'Backspace' })
    expect(onSelect).toHaveBeenLastCalledWith('loose', {})
  })

  it('says how many songs the side holds and its length, with no quality or conversion mark', () => {
    renderList(
      [
        track({
          ...rec,
          inputPath: '/music/rec.m4a',
          status: 'error',
          spectrum: { cutoffHz: 16000, sampleRateHz: 44100, processed: false },
        }),
        one,
      ],
      null,
      [],
      { sideInfo: infoOf(), onFoldSide: vi.fn() },
    )
    const side = within(row(0))
    expect(side.getByTestId('track-artist')).toHaveTextContent('2 tracks')
    expect(side.getByTestId('track-duration')).toHaveTextContent('14:21')
    // Empty but there, so the columns before it stay in line with the other rows.
    expect(side.getByTestId('track-format-slot')).toBeEmptyDOMElement()
    expect(side.queryByTestId('track-quality-stripe')).toBeNull()
    expect(side.queryByTestId('track-status-badge')).toBeNull()
    expect(side.getByTestId('track-status')).toBeInTheDocument()
    expect(side.getByTestId('track-status')).toHaveTextContent(/^$/)
    expect(within(row(1)).getByTestId('track-format-slot')).not.toBeEmptyDOMElement()
  })

  it('folds and unfolds from the arrow without picking, playing or dragging the side', () => {
    const { onFoldSide, onSelect, onActivate } = renderSides()
    const arrow = screen.getByTestId('side-fold')
    fireEvent.click(arrow)
    expect(onFoldSide).toHaveBeenLastCalledWith('rec', true)
    fireEvent.doubleClick(arrow)
    fireEvent.mouseDown(arrow)
    fireEvent.dragStart(wrapperOf('rec'), { dataTransfer: fakeDataTransfer() })
    expect(onSelect).not.toHaveBeenCalled()
    expect(onActivate).not.toHaveBeenCalled()
    expect(api.startTrackDrag).not.toHaveBeenCalled()
    fireEvent.mouseDown(screen.getAllByTestId('track-title')[0])
    fireEvent.dragStart(wrapperOf('rec'), { dataTransfer: fakeDataTransfer() })
    expect(api.startTrackDrag).toHaveBeenCalledTimes(1)
  })

  it('unfolds a folded side from its arrow', () => {
    const { onFoldSide } = renderSides(null, { collapsed: true })
    fireEvent.click(screen.getByTestId('side-fold'))
    expect(onFoldSide).toHaveBeenCalledWith('rec', false)
  })

  it('picks the side from the rest of its row', () => {
    const { onFoldSide, onSelect } = renderSides()
    fireEvent.click(row(0))
    expect(onSelect).toHaveBeenCalledWith('rec', { meta: false, shift: false })
    expect(onFoldSide).not.toHaveBeenCalled()
  })

  it('folds with the left arrow key and unfolds with the right one', () => {
    const open = renderSides('rec')
    fireEvent.keyDown(row(0), { key: 'ArrowRight' })
    expect(open.onFoldSide).not.toHaveBeenCalled()
    fireEvent.keyDown(row(0), { key: 'ArrowLeft' })
    expect(open.onFoldSide).toHaveBeenCalledWith('rec', true)
    cleanup()
    const folded = renderSides('rec', { collapsed: true })
    fireEvent.keyDown(row(0), { key: 'ArrowLeft' })
    expect(folded.onFoldSide).not.toHaveBeenCalled()
    fireEvent.keyDown(row(0), { key: 'ArrowRight' })
    expect(folded.onFoldSide).toHaveBeenCalledWith('rec', false)
  })

  it('goes from a song to its side with the left arrow key', () => {
    const { onSelect, onFoldSide } = renderSides('two')
    row(2).focus()
    fireEvent.keyDown(row(2), { key: 'ArrowLeft' })
    expect(onSelect).toHaveBeenCalledWith('rec', {})
    expect(row(0)).toHaveFocus()
    expect(onFoldSide).not.toHaveBeenCalled()
  })

  // The browser counts a row under the list's stuck header as in view.
  it('brings a side out from under the header when a song goes to it', () => {
    const boxed = (top: number, height: number): HTMLElement => {
      const el = document.createElement('div')
      Object.defineProperty(el, 'offsetHeight', { value: height })
      el.getBoundingClientRect = () => new DOMRect(0, top, 300, height)
      return el
    }
    const pane = boxed(50, 500)
    pane.scrollTop = 200
    renderList(rows, 'two', undefined, {
      sideInfo: infoOf(),
      onFoldSide: vi.fn(),
      rowRegistry: { current: new Map() },
      scrollRootRef: { current: pane },
      stickyHeaderRef: { current: boxed(50, 90) },
    })
    row(0).getBoundingClientRect = () => new DOMRect(0, 110, 300, 80)
    fireEvent.keyDown(row(2), { key: 'ArrowLeft' })
    expect(pane.scrollTop).toBe(170)
    row(0).getBoundingClientRect = () => new DOMRect(0, 140, 300, 80)
    fireEvent.keyDown(row(2), { key: 'ArrowLeft' })
    expect(pane.scrollTop).toBe(170)
  })

  // The two keys seek the player everywhere else, and a claimed key never reaches it.
  it('leaves the arrow keys to the player on any other row and with a modifier', () => {
    renderSides()
    expect(fireEvent.keyDown(row(3), { key: 'ArrowLeft' })).toBe(true)
    expect(fireEvent.keyDown(row(3), { key: 'ArrowRight' })).toBe(true)
    expect(fireEvent.keyDown(row(1), { key: 'ArrowRight' })).toBe(true)
    for (const mod of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey'])
      expect(fireEvent.keyDown(row(0), { key: 'ArrowLeft', [mod]: true })).toBe(true)
    expect(fireEvent.keyDown(row(0), { key: 'ArrowRight' })).toBe(false)
  })

  it('folding over the selected song selects its side', () => {
    const { onSelect, onFoldSide } = renderSides('two')
    fireEvent.click(screen.getByTestId('side-fold'))
    expect(onSelect).toHaveBeenCalledWith('rec', {})
    expect(onFoldSide).toHaveBeenCalledWith('rec', true)
  })

  it('leaves a selection outside the side alone when it folds', () => {
    const { onSelect } = renderSides('loose')
    fireEvent.click(screen.getByTestId('side-fold'))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('tells a screen reader whether the side is open and whose each song is', () => {
    renderSides()
    expect(row(0)).toHaveAttribute('aria-expanded', 'true')
    expect(row(1)).not.toHaveAttribute('aria-expanded')
    expect(row(1)).toHaveAccessibleName(/Rock Da House.*Bases EP A/)
    expect(row(3)).not.toHaveAccessibleName(/Bases EP A/)
    cleanup()
    renderSides(null, { collapsed: true })
    expect(row(0)).toHaveAttribute('aria-expanded', 'false')
  })

  // The place is there with or without the dot, so a dial changed on a song moves nothing.
  it('marks the song with a setting of its own in a place every song keeps', () => {
    renderSides()
    expect(within(row(1)).getByTestId('side-own-slot')).toBeEmptyDOMElement()
    expect(within(row(2)).getByTestId('side-own')).toHaveAccessibleName('Its own setting')
    expect(within(row(3)).queryByTestId('side-own-slot')).toBeNull()
  })

  it('indents the songs and nothing else', () => {
    renderSides()
    expect(screen.getAllByTestId('track-row').map((r) => r.dataset.within)).toEqual([
      undefined,
      'rec',
      'rec',
      undefined,
    ])
    expect(row(1).style.paddingLeft).toBe('34px')
    expect(row(0).style.paddingLeft).toBe('')
  })

  it('a list with no sides draws no indent', () => {
    renderList(rows)
    for (const el of screen.getAllByTestId('track-row')) {
      expect(el.style.paddingLeft).toBe('')
      expect(el).not.toHaveAttribute('aria-expanded')
      expect(fireEvent.keyDown(el, { key: 'ArrowLeft' })).toBe(true)
    }
    expect(screen.queryByTestId('side-fold')).toBeNull()
    expect(screen.queryByTestId('side-own-slot')).toBeNull()
  })
})
