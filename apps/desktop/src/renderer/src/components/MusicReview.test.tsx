// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useMemo, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import type { Api } from '../../../preload/api'
import type { DamageFinding, LibraryTagSyncReport } from '../../../shared/types'
import {
  type IncompleteCard,
  incompleteKey,
  type MusicReview as Review,
  type ReviewRun,
} from '../hooks/useMusicReview'
import { damageKey } from '../lib/damageReview'
import { createQueryClient } from '../lib/queryClient'
import { stubApi } from '../test/api'
import { hoverTooltip } from '../test/tooltip'
import { MODAL_EXIT_MS } from './ModalShell'
import {
  MusicReview,
  MusicReviewAction,
  MusicReviewProgress,
  type ReviewSort,
  visibleGroups,
} from './MusicReview'
import { useReviewSelection } from './MusicReviewColumn'
import { MusicReviewDetail, type ReviewSync } from './MusicReviewDetail'

const { tooltipLabels } = vi.hoisted(() => ({ tooltipLabels: [] as string[] }))
vi.mock('./Tooltip', async (importOriginal) => {
  const real = await importOriginal<typeof import('./Tooltip')>()
  const Tooltip: typeof real.Tooltip = (props) => {
    tooltipLabels.push(String(props.label))
    return real.Tooltip(props)
  }
  return { ...real, Tooltip }
})

afterEach(cleanup)

const part = {
  key: 'artist||case|djlara',
  field: 'artist' as const,
  kind: 'case' as const,
  variants: [
    { value: 'DJ Lara', ids: ['A', 'B'] },
    { value: 'Dj Lara', ids: ['C'] },
  ],
  suggested: 'DJ Lara',
}
const group = { ...part, fields: ['artist' as const], parts: [part] }

function review(over: Partial<Review> = {}): Review {
  return {
    status: 'ready',
    filter: 'all',
    setFilter: vi.fn(),
    spelling: [group],
    duplicates: [],
    damage: [],
    incomplete: [],
    fillValue: () => '',
    setFillValue: vi.fn(),
    stageProposals: vi.fn(),
    damageLoading: false,
    damageUnread: [],
    choice: () => 'DJ Lara',
    choose: vi.fn(),
    staged: new Set(),
    toggleStaged: vi.fn(),
    ignore: vi.fn(),
    summary: { tracks: 0, byField: {}, duplicates: 0, damage: {} },
    planned: { fixes: [], removals: [], repairs: [] },
    progress: null,
    phase: null,
    undoing: false,
    apply: vi.fn(),
    cancel: vi.fn(),
    undo: vi.fn(),
    lastRun: null,
    libraries: null,
    affected: () => [],
    kind: 'music',
    skipped: 0,
    reviewed: 3,
    inMusic: () => true,
    facts: () => undefined,
    ...over,
  }
}

const run = (over: Partial<ReviewRun> = {}): ReviewRun => ({
  outcomes: [],
  removed: [],
  replaced: [],
  before: 3,
  after: 2,
  librarySync: 'none',
  ...over,
})

const removal = (outcome: ReviewRun['removed'][number]['outcome']) => ({
  outcome,
  playlists: 0,
  fileTrashed: false,
})

const written = {
  id: 'C',
  path: '/m/c.mp3',
  fixes: [{ id: 'C', field: 'artist' as const, from: 'Dj Lara', to: 'DJ Lara' }],
  music: ['set' as const],
  file: 'written' as const,
  written: ['artist' as const],
  backupId: 'b1',
}

const done = (lastRun: ReviewRun) => review({ status: 'done', lastRun })

const status = (over: Partial<Record<'rekordbox' | 'engine' | 'traktor', boolean>> = {}) => {
  const lib = (found: boolean | undefined) => ({ enabled: true, found: found ?? true })
  return {
    rekordbox: lib(over.rekordbox),
    engine: lib(over.engine),
    traktor: lib(over.traktor),
    serato: { enabled: false, found: false },
    virtualdj: { enabled: false, found: false },
  }
}

const NO_SYNC: ReviewSync = {
  rekordbox: false,
  engine: false,
  traktor: false,
  serato: false,
  virtualdj: false,
}

function Panes({
  review: base,
  busy,
  sync = NO_SYNC,
  onClose = vi.fn(),
  onOpenTrack = vi.fn(),
}: {
  review: Review
  busy?: boolean
  sync?: ReviewSync
  onClose?: () => void
  onOpenTrack?: (rowId: string) => void
}) {
  const [staged, setStaged] = useState(base.staged)
  // Stable between renders like the real hook's value, so memos keyed on it hold.
  const r: Review = useMemo(
    () => ({
      ...base,
      staged,
      toggleStaged: (key) => {
        base.toggleStaged(key)
        setStaged((s) => {
          const next = new Set(s)
          if (!next.delete(key)) next.add(key)
          return next
        })
      },
    }),
    [base, staged],
  )
  const [search, setSearch] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [sort, setSort] = useState<ReviewSort>('default')
  const { selectedKey, select, visible } = useReviewSelection(r, search, sort)
  return (
    <>
      <MusicReview
        review={r}
        visible={visible}
        selectedKey={selectedKey}
        onSelect={select}
        onClose={onClose}
        busy={busy}
        search={search}
        onSearch={setSearch}
        sort={sort}
        onSort={setSort}
        confirming={confirming}
        onConfirming={setConfirming}
      />
      <MusicReviewAction review={r} busy={busy ?? false} onConfirm={() => setConfirming(true)} />
      <MusicReviewProgress review={r} />
      <MusicReviewDetail
        review={r}
        selectedKey={selectedKey}
        sync={sync}
        onClose={vi.fn()}
        onOpenTrack={onOpenTrack}
      />
    </>
  )
}

const other = {
  ...group,
  key: 'genre||case|house',
  fields: ['genre' as const],
  variants: [
    { value: 'House', ids: ['D', 'E'] },
    { value: 'house', ids: ['F'] },
  ],
  suggested: 'House',
}
const rows = () => screen.getAllByTestId('music-review-row')
const warnings = () =>
  screen.queryAllByTestId('music-review-done-warning').map((p) => p.textContent)
const detail = () => screen.getByTestId('music-review-detail')
const ignoreFromMenu = () => {
  fireEvent.click(screen.getByTestId('music-review-more'))
  fireEvent.click(screen.getByTestId('music-review-ignore'))
}

// The search folds accents and invisible characters out of every name in the review, on a
// library of thousands of groups. It ran three times per render (the column, its keys and
// the selection each filtered again) on every keystroke; one pass per search is the budget.
describe('MusicReview search cost', () => {
  it('filters the groups once per search, not once per consumer', async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ ...group, key: `artist||case|g${i}` }))
    const base = review({ spelling: many })
    render(<Panes review={base} />)
    const normalize = vi.spyOn(String.prototype, 'normalize')
    await act(async () => {
      fireEvent.change(screen.getByTestId('music-review-search'), { target: { value: 'lara' } })
    })
    const perKeystroke = normalize.mock.calls.length
    normalize.mockClear()
    visibleGroups(base, 'lara', 'default')
    const onePass = normalize.mock.calls.length
    normalize.mockRestore()
    expect(perKeystroke).toBe(onePass)
  })
})

describe('MusicReview list cost', () => {
  const groups = Array.from({ length: 30 }, (_, i) => ({
    ...group,
    key: `artist||case|g${i}`,
    suggested: `Artist ${i}`,
    variants: [
      { value: `Artist ${i}`, ids: [`A${i}`] },
      { value: `artist ${i}`, ids: [`B${i}`, `C${i}`] },
    ],
  }))
  const cards: IncompleteCard[] = Array.from({ length: 30 }, (_, i) => ({
    id: `/m/${i}.aiff`,
    name: `Track ${i}`,
    fields: [{ field: 'artist' as const }],
  })) as IncompleteCard[]
  const props = (r: Review, selectedKey: string) => ({
    review: r,
    visible: { spelling: r.spelling, duplicates: [], damage: [], incomplete: r.incomplete },
    selectedKey,
    onSelect: vi.fn(),
    onClose: vi.fn(),
    search: '',
    onSearch: vi.fn(),
    sort: 'default' as ReviewSort,
    onSort: vi.fn(),
    confirming: false,
    onConfirming: vi.fn(),
  })

  // Arrowing through a review of thousands of groups moves the selection one row at a
  // time; redrawing every row for each step made the arrow keys lag behind the hand.
  it('redraws only the rows whose selection changed when the selection moves', () => {
    const r = review({
      spelling: groups,
      choice: (key) => groups.find((g) => g.key === key)?.suggested ?? null,
    })
    const { rerender } = render(<MusicReview {...props(r, groups[0].key)} />)
    tooltipLabels.length = 0

    rerender(<MusicReview {...props(r, groups[1].key)} />)

    const rowNames = new Set(groups.map((g) => g.suggested))
    expect(tooltipLabels.filter((label) => rowNames.has(label)).sort()).toEqual([
      'Artist 0',
      'Artist 1',
    ])
  })

  // Whether an incomplete track has something to write is asked of every track for the
  // rows and again for the tray's count; moving the selection changes none of the answers.
  it('does not ask for the fill values again when only the selection moves', () => {
    const fillValue = vi.fn(() => '')
    const r = review({ spelling: [], incomplete: cards, fillValue })
    const { rerender } = render(<MusicReview {...props(r, incompleteKey(cards[0].id))} />)
    fillValue.mockClear()

    rerender(<MusicReview {...props(r, incompleteKey(cards[1].id))} />)

    expect(fillValue).not.toHaveBeenCalled()
  })

  // Sorting by size compared groups by recounting their tracks on every comparison, so a
  // big review sorted in n·log n recounts; each group's count is needed only once.
  it('counts each group once when sorting by tracks', () => {
    let reads = 0
    const counted = groups.map((g) => {
      const { variants, ...rest } = g
      return Object.defineProperty({ ...rest }, 'variants', {
        get: () => {
          reads++
          return variants
        },
        enumerable: true,
      }) as typeof g
    })
    const sorted = visibleGroups(review({ spelling: counted }), '', 'tracks')
    const sortedReads = reads
    reads = 0
    visibleGroups(review({ spelling: counted }), '', 'default')
    expect(sorted.spelling).toHaveLength(30)
    expect(sortedReads - reads).toBeLessThanOrEqual(counted.length)
  })
})

describe('MusicReview', () => {
  // The column is for finding a group; deciding happens in the detail beside it, so a
  // row holds no control that could change what gets written.
  // Apply lives in the toolbar's main button, so the column holds no tray of its own.
  // A grid column with no limit takes its longest name's width, and every row then runs past the
  // pane with its count and its pill out of sight.
  it('keeps every row within the pane however long a name is', () => {
    render(<Panes review={review()} />)
    expect(screen.getByTestId('music-review-scroll')).toHaveClass('grid-cols-1')
    expect(screen.getByRole('listbox')).toHaveClass('grid-cols-1')
  })

  it('keeps the header outside the only scrolling area and has no tray', () => {
    render(<Panes review={review()} />)
    const scroll = screen.getByTestId('music-review-scroll')
    expect(scroll).toContainElement(rows()[0])
    expect(screen.queryByTestId('music-review-tray')).toBeNull()
    expect(scroll).not.toContainElement(screen.getByTestId('music-review-search'))
    expect(scroll).not.toContainElement(screen.getByTestId('music-review-filter-trigger'))
  })

  // The same row as the track list: a cover tile, the name with the count beside it, and
  // the secondary line with the kind as a pill where the format sits.
  // Spelling variants of one artist usually differ at the end of the name, which is the
  // part the cut hides; hovering a row has to show the whole name.
  it('shows the whole row name on hover', () => {
    render(<Panes review={review()} />)
    const name = within(rows()[0]).getByTestId('music-review-row-name')
    expect(hoverTooltip(name)).toEqual(name.textContent)
  })

  it('lays a row out like a track row, with the count on the first line and the kind below', () => {
    render(<Panes review={review()} />)
    const row = rows()[0]
    expect(within(row).getByTestId('music-review-row-cover')).toBeVisible()
    expect(within(row).queryByTestId('track-cover-placeholder')).toBeNull()
    expect(within(row).queryByTestId('track-quality')).toBeNull()
    const first = within(row).getByTestId('music-review-row-title-line')
    expect(first).toContainElement(within(row).getByTestId('music-review-row-name'))
    expect(first).toContainElement(within(row).getByTestId('music-review-row-count'))
    const second = within(row).getByTestId('music-review-row-detail-line')
    expect(second).toContainElement(within(row).getByTestId('music-review-row-detail'))
    expect(second).toContainElement(within(row).getByTestId('music-review-row-kind'))
    expect(row).toHaveAttribute('aria-selected', 'true')
  })

  it('lists each group as a row with no choice in it and opens its detail on click', () => {
    const merged = { ...group, fields: ['artist' as const, 'albumArtist' as const] }
    render(<Panes review={review({ spelling: [merged, other], choice: () => null })} />)
    const list = screen.getByTestId('music-review')
    expect(within(list).queryAllByRole('radio')).toHaveLength(0)
    expect(within(list).queryByTestId('music-review-stage')).toBeNull()
    expect(within(rows()[0]).getByTestId('music-review-row-detail')).toHaveTextContent(
      'Artist and album artist',
    )
    expect(within(rows()[0]).getByTestId('music-review-row-kind')).toHaveTextContent('Capitals')
    expect(rows()[0]).toHaveTextContent('3 tracks')
    expect(rows()[0]).toHaveAttribute('aria-selected', 'true')
    expect(detail()).toHaveTextContent('DJ Lara')
    fireEvent.click(rows()[1])
    expect(rows()[1]).toHaveAttribute('aria-selected', 'true')
    expect(detail()).toHaveTextContent('House')
    expect(detail()).not.toHaveTextContent('DJ Lara')
  })

  // A staged group is a change not applied yet, which the track list marks with the amber
  // ring on the cover. The ring is the visible mark, so the detail line does not repeat it;
  // the words stay beside the ring for a screen reader.
  it('marks a row staged from the detail with the pending ring and says it is still to apply', () => {
    render(<Panes review={review({ spelling: [group, other] })} />)
    expect(rows()[0]).not.toHaveTextContent('to apply')
    expect(within(rows()[0]).queryByTestId('music-review-row-staged')).toBeNull()
    fireEvent.click(screen.getByTestId('music-review-stage'))
    expect(rows()[0]).toHaveTextContent('to apply')
    expect(within(rows()[0]).getByTestId('music-review-row-detail')).not.toHaveTextContent(
      'to apply',
    )
    expect(rows()[0]).toHaveAttribute('data-staged', 'true')
    expect(within(rows()[0]).getByTestId('music-review-row-staged')).toHaveAttribute(
      'data-tone',
      'attention',
    )
    expect(rows()[1]).not.toHaveAttribute('data-staged')
  })

  it('narrows the groups to the ones whose spellings match the search', () => {
    render(<Panes review={review({ spelling: [group, other], choice: () => null })} />)
    fireEvent.change(screen.getByTestId('music-review-search'), { target: { value: 'hous' } })
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveAttribute('aria-selected', 'true')
    expect(detail()).toHaveTextContent('House')
    fireEvent.change(screen.getByTestId('music-review-search'), { target: { value: 'lara' } })
    expect(rows().map((r) => within(r).getByTestId('music-review-row-name').textContent)).toEqual([
      'DJ Lara',
    ])
    fireEvent.change(screen.getByTestId('music-review-search'), { target: { value: 'nobody' } })
    expect(screen.queryAllByTestId('music-review-row')).toHaveLength(0)
    expect(screen.getByTestId('music-review-no-match')).toBeVisible()
  })

  // Two equal messages and controls with nothing to act on are noise.
  it('says once that there is nothing to review and drops the controls and the idle Apply', () => {
    render(<Panes review={review({ spelling: [] })} />)
    expect(screen.getAllByTestId('music-review-all-clear')).toHaveLength(1)
    expect(screen.getByTestId('music-review-all-clear')).toBeVisible()
    expect(screen.getByTestId('music-review-close')).toBeVisible()
    expect(screen.queryByTestId('music-review-search')).toBeNull()
    expect(screen.queryByTestId('music-review-filter')).toBeNull()
    expect(screen.queryByTestId('music-review-sort')).toBeNull()
    expect(screen.queryByTestId('music-review-apply')).toBeNull()
  })

  // A slot kept for an Apply that never comes pushed Commands and the toolbar icons ~170 px
  // left on entering a review that found nothing, and left a hole at the right edge.
  it('takes no room in the toolbar while the review has found nothing to change', () => {
    render(<Panes review={review()} />)
    expect(screen.queryByTestId('music-review-apply')).toBeNull()
    expect(screen.queryByTestId('music-review-apply-divider')).toBeNull()
    cleanup()
    render(
      <Panes
        review={review({
          staged: new Set([group.key]),
          summary: { tracks: 1, byField: { artist: 1 }, duplicates: 0, damage: {} },
        })}
      />,
    )
    expect(screen.getByTestId('music-review-apply-divider')).toBeVisible()
    expect(screen.getByTestId('music-review-apply')).toBeVisible()
    expect(screen.getByTestId('music-review-apply')).toHaveAccessibleName('Apply 1 change')
  })

  // Once Apply has come in, the toolbar would jump again every time unstaging or applying
  // brought the count to 0 and back; it stays put until the review closes.
  it('keeps Apply in the toolbar once shown, even when the count drops back to 0', () => {
    const staged = review({
      staged: new Set([group.key]),
      summary: { tracks: 1, byField: { artist: 1 }, duplicates: 0, damage: {} },
    })
    const { rerender } = render(
      <MusicReviewAction review={staged} busy={false} onConfirm={vi.fn()} />,
    )
    expect(screen.getByTestId('music-review-apply')).toBeVisible()
    rerender(<MusicReviewAction review={review()} busy={false} onConfirm={vi.fn()} />)
    expect(screen.getByTestId('music-review-apply-divider')).toBeVisible()
    expect(screen.getByTestId('music-review-apply')).toBeVisible()
    expect(screen.getByTestId('music-review-apply')).toBeDisabled()
    expect(screen.getByTestId('music-review-apply')).toHaveAccessibleName('Apply 0 changes')
    expect(screen.getByTestId('music-review-apply-label')).toHaveTextContent(/^Apply 0 changes$/)
  })

  // The button's width followed its label, so every stage or unstage moved Commands and the
  // toolbar icons; it sizes itself on the widest count it has shown, so it can only grow.
  it('keeps Apply as wide as the widest count it has shown, so the toolbar never shifts back', () => {
    const counted = (tracks: number) =>
      review({
        staged: new Set([group.key]),
        summary: { tracks, byField: { artist: tracks }, duplicates: 0, damage: {} },
      })
    const sizers = () => screen.getAllByTestId('music-review-apply-sizer').map((s) => s.textContent)
    const { rerender } = render(
      <MusicReviewAction review={counted(1)} busy={false} onConfirm={vi.fn()} />,
    )
    expect(sizers()).toEqual(expect.arrayContaining(['Apply 0 changes']))
    rerender(<MusicReviewAction review={counted(12)} busy={false} onConfirm={vi.fn()} />)
    rerender(<MusicReviewAction review={counted(1)} busy={false} onConfirm={vi.fn()} />)
    expect(screen.getByTestId('music-review-apply')).toHaveAccessibleName('Apply 1 change')
    expect(sizers()).toEqual(expect.arrayContaining(['Apply 0 changes', 'Apply 00 changes']))
    for (const sizer of screen.getAllByTestId('music-review-apply-sizer'))
      expect(sizer).toHaveAttribute('aria-hidden', 'true')
  })

  // Pressing Apply swapped the count for the step, and every step and every "1 of 3" resized
  // the button and moved the toolbar; the steps it has shown hold the width until it closes.
  it('keeps Apply as wide as the widest step of a run, so the toolbar holds still while it goes', () => {
    const sizers = () => screen.getAllByTestId('music-review-apply-sizer').map((s) => s.textContent)
    const at = (over: Partial<Review>) => (
      <MusicReviewAction review={review(over)} busy={false} onConfirm={vi.fn()} />
    )
    const { rerender } = render(
      at({
        status: 'applying',
        progress: { done: 0, total: 12 },
        phase: { name: 'writing', current: 1, total: 12 },
      }),
    )
    rerender(
      at({ status: 'applying', progress: { done: 12, total: 12 }, phase: { name: 'verifying' } }),
    )
    expect(screen.getByTestId('music-review-apply-label')).toHaveTextContent(
      /^Checking the library$/,
    )
    expect(sizers()).toEqual(expect.arrayContaining(['Writing to Music and files 0 of 00']))
    rerender(at({}))
    expect(screen.getByTestId('music-review-apply')).toHaveAccessibleName('Apply 0 changes')
    expect(sizers()).toEqual(
      expect.arrayContaining(['Writing to Music and files 0 of 00', 'Checking the library']),
    )
  })

  // A run (an undo included) has to be stoppable from the toolbar even with nothing staged.
  it('brings Apply in while a run goes even with no changes counted', () => {
    render(
      <MusicReviewAction
        review={review({ status: 'applying', progress: { done: 0, total: 3 }, phase: null })}
        busy={false}
        onConfirm={vi.fn()}
      />,
    )
    expect(screen.getByTestId('music-review-apply')).toBeVisible()
  })

  // Warnings the search or the filter hide are still there to review.
  it('keeps the controls when the filter hides every warning', () => {
    render(<Panes review={review({ filter: 'duplicates' })} />)
    expect(screen.queryAllByTestId('music-review-row')).toHaveLength(0)
    expect(screen.queryByTestId('music-review-all-clear')).toBeNull()
    expect(screen.getByTestId('music-review-search')).toBeVisible()
    expect(screen.getByTestId('music-review-filter')).toBeVisible()
    expect(screen.getByTestId('music-review-sort')).toBeVisible()
  })

  it('finds a duplicate by its title', () => {
    const dup = {
      group: { key: 'k#1', kind: 'duplicate' as const, ids: ['1', '2'] },
      entries: [
        { id: '1', artist: 'Ann', title: 'Song', album: '', genre: '', albumArtist: '' },
        { id: '2', artist: 'Ann', title: 'Song', album: '', genre: '', albumArtist: '' },
      ],
      formats: {},
      locations: {},
    }
    render(<Panes review={review({ duplicates: [dup] })} />)
    fireEvent.change(screen.getByTestId('music-review-search'), { target: { value: 'song' } })
    expect(rows()).toHaveLength(1)
    expect(within(rows()[0]).getByTestId('music-review-row-kind')).toHaveTextContent('Duplicate')
  })

  it('picks the view from the filter menu, each with its count', () => {
    const r = review({ spelling: [group, other] })
    render(<Panes review={r} />)
    const trigger = screen.getByTestId('music-review-filter-trigger')
    expect(trigger).toHaveTextContent(/^All$/)
    expect(trigger).toHaveAccessibleName(expect.stringContaining('2'))
    fireEvent.click(trigger)
    expect(screen.getByTestId('music-review-filter-spelling')).toHaveTextContent('Spellings2')
    expect(screen.getByTestId('music-review-filter-duplicates')).toHaveTextContent('Duplicates0')
    fireEvent.click(screen.getByTestId('music-review-filter-duplicates'))
    expect(r.setFilter).toHaveBeenCalledWith('duplicates')
    expect(screen.queryByTestId('music-review-filter-listbox')).toBeNull()
  })

  it('counts the selected group among the visible ones', () => {
    render(<Panes review={review({ spelling: [group, other] })} />)
    expect(screen.getByTestId('music-review-position')).toHaveTextContent('1/2')
    fireEvent.click(rows()[1])
    expect(screen.getByTestId('music-review-position')).toHaveTextContent('2/2')
  })

  it('sorts the groups by name or by tracks', () => {
    const big = {
      ...other,
      key: 'genre||case|ambient',
      variants: [
        { value: 'Ambient', ids: ['G', 'H', 'I', 'J'] },
        { value: 'ambient', ids: ['K'] },
      ],
    }
    const names = () =>
      rows().map((r) => within(r).getByTestId('music-review-row-name').textContent)
    render(<Panes review={review({ spelling: [group, other, big], choice: () => null })} />)
    expect(names()).toEqual(['DJ Lara', 'House', 'Ambient'])
    fireEvent.click(screen.getByTestId('music-review-sort'))
    fireEvent.click(screen.getByTestId('music-review-sort-option-name'))
    expect(names()).toEqual(['Ambient', 'DJ Lara', 'House'])
    fireEvent.click(screen.getByTestId('music-review-sort'))
    fireEvent.click(screen.getByTestId('music-review-sort-option-tracks'))
    expect(names()).toEqual(['Ambient', 'DJ Lara', 'House'])
  })

  // A lone X beside the search read as clearing the search, so users quit the app to leave.
  it('goes back to the tracks from a labelled row above the search', () => {
    const onClose = vi.fn()
    render(<Panes review={review()} onClose={onClose} />)
    expect(screen.getByTestId('music-review-close')).toHaveTextContent('Tracks')
    fireEvent.click(screen.getByTestId('music-review-close'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('goes back to the tracks with Escape', () => {
    const onClose = vi.fn()
    render(<Panes review={review()} onClose={onClose} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
  })

  // A focused checkbox keeps its bare keys, as it did before ⌘Z was let through it: Escape
  // there must not leave the review behind the DJ's back.
  it('stays in the review on Escape while a checkbox holds the focus', () => {
    const onClose = vi.fn()
    render(<Panes review={review()} onClose={onClose} />)
    const box = document.createElement('input')
    box.type = 'checkbox'
    document.body.appendChild(box)
    box.focus()
    fireEvent.keyDown(box, { key: 'Escape' })
    box.remove()
    expect(onClose).not.toHaveBeenCalled()
  })

  // Leaving mid-write would hide a run the button refuses to abandon; in the search, Escape
  // belongs to the field; under a sheet, Escape closes the sheet and stops there.
  it('stays in the review on Escape while applying, in the search or under a sheet', () => {
    const onClose = vi.fn()
    const { unmount } = render(
      <Panes review={review({ status: 'applying', lastRun: run() })} onClose={onClose} />,
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    unmount()
    render(
      <Panes
        review={review({
          summary: { tracks: 1, byField: { artist: 1 }, duplicates: 0, damage: {} },
        })}
        onClose={onClose}
      />,
    )
    fireEvent.keyDown(screen.getByTestId('music-review-search'), { key: 'Escape' })
    fireEvent.click(screen.getByTestId('music-review-stage'))
    fireEvent.click(screen.getByTestId('music-review-apply'))
    expect(screen.getByTestId('music-review-confirm-apply')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })

  // Ignoring is how the user walks the list; jumping back to the top loses their place.
  it('selects the next group after the selected one is ignored, or the previous at the end', () => {
    const third = {
      ...other,
      key: 'genre||case|techno',
      variants: [
        { value: 'Techno', ids: ['G'] },
        { value: 'techno', ids: ['H'] },
      ],
    }
    function Ignoring() {
      const [spelling, setSpelling] = useState([group, other, third])
      return (
        <Panes
          review={review({
            spelling,
            ignore: (k) => setSpelling((s) => s.filter((g) => g.key !== k)),
          })}
        />
      )
    }
    render(<Ignoring />)
    fireEvent.click(rows()[1])
    ignoreFromMenu()
    expect(rows()[1]).toHaveAttribute('aria-selected', 'true')
    expect(detail()).toHaveTextContent('Techno')
    ignoreFromMenu()
    expect(rows()[0]).toHaveAttribute('aria-selected', 'true')
  })

  // The audio answers seconds after the review opens: the card being read must stay in front,
  // or the click on its way lands on another track.
  it('stays on a duplicate that comes back joined with another copy', () => {
    const copy = (id: string, title: string) => ({
      id,
      title,
      artist: 'Ann',
      albumArtist: '',
      album: '',
      genre: '',
    })
    const card = (key: string, ids: string[], title: string, byAudio?: true) => ({
      group: { key, kind: 'duplicate' as const, ids, byAudio },
      entries: ids.map((id) => copy(id, title)),
      formats: {},
      locations: {},
    })
    const before = card('one#1', ['1', '2'], 'One')
    const after = card('one|audio#1', ['1', '2', '3'], 'One', true)
    const next = card('two#4', ['4', '5'], 'Two')
    const { rerender } = render(
      <Panes review={review({ spelling: [], duplicates: [before, next] })} />,
    )
    fireEvent.click(rows()[0])
    rerender(<Panes review={review({ spelling: [], duplicates: [next, after] })} />)
    expect(detail()).toHaveTextContent('One')
  })

  it('keeps Space on a row from scrolling the list', () => {
    render(<Panes review={review({ spelling: [group, other] })} />)
    expect(fireEvent.keyDown(rows()[1], { key: ' ' })).toBe(false)
    expect(rows()[1]).toHaveAttribute('aria-selected', 'true')
  })

  it('moves the selection with the arrow keys', () => {
    render(<Panes review={review({ spelling: [group, other] })} />)
    fireEvent.keyDown(rows()[0], { key: 'ArrowDown' })
    expect(rows()[1]).toHaveAttribute('aria-selected', 'true')
    expect(rows()[1]).toHaveFocus()
    fireEvent.keyDown(rows()[1], { key: 'ArrowDown' })
    expect(rows()[1]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(rows()[1], { key: 'ArrowUp' })
    expect(rows()[0]).toHaveAttribute('aria-selected', 'true')
  })

  // A filter that hides the selected group must not leave the detail showing it.
  it('selects the first visible group when the filter hides the selected one', () => {
    const dup = {
      group: { key: 'k#1', kind: 'duplicate' as const, ids: ['1', '2'] },
      entries: [
        { id: '1', artist: 'Ann', title: 'Song', album: '', genre: '', albumArtist: '' },
        { id: '2', artist: 'Ann', title: 'Song', album: '', genre: '', albumArtist: '' },
      ],
      formats: {},
      locations: {},
    }
    render(<Panes review={review({ filter: 'duplicates', duplicates: [dup] })} />)
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveAttribute('aria-selected', 'true')
    expect(detail()).toHaveTextContent('Ann · Song')
  })

  it('shows each spelling with its track count and stages the group on Unify', () => {
    const r = review()
    render(<Panes review={r} />)
    expect(detail()).toHaveTextContent('Dj Lara')
    fireEvent.click(screen.getByTestId('music-review-stage'))
    expect(r.toggleStaged).toHaveBeenCalledWith(group.key)
  })

  // "Undo" already names the button that reverts a whole run; a staged group's button
  // only takes it back out of the tray.
  it('labels a staged group so it does not read as undoing the run', () => {
    render(<Panes review={review({ staged: new Set([group.key]) })} />)
    expect(screen.getByTestId('music-review-stage')).toHaveTextContent('✓ To apply · Discard')
  })

  it('greys the button of a staged group, since it only takes the change back out and Apply is what comes next', () => {
    const { unmount } = render(<Panes review={review()} />)
    expect(screen.getByTestId('music-review-stage-fill')).toHaveAttribute('data-on', 'true')
    unmount()
    render(<Panes review={review({ staged: new Set([group.key]) })} />)
    expect(screen.getByTestId('music-review-stage-fill')).not.toHaveAttribute('data-on')
  })

  it('narrows the list to what is still to apply, so a staged change can be found and checked before applying', () => {
    const base = review({ spelling: [group, other], staged: new Set([other.key]) })
    expect(visibleGroups({ ...base, filter: 'staged' }, '', 'default').spelling).toEqual([other])
    render(<Panes review={base} />)
    fireEvent.click(screen.getByTestId('music-review-filter-trigger'))
    expect(screen.getByTestId('music-review-filter-staged')).toHaveTextContent('To apply1')
  })

  it('lists every change before applying, with its track and what it becomes, not only how many', () => {
    const r = review({
      staged: new Set([group.key]),
      summary: { tracks: 1, byField: { artist: 1 }, duplicates: 1, damage: {} },
      planned: {
        fixes: [{ id: 'C', field: 'artist', from: 'Dj Lara', to: 'DJ Lara', title: 'Pray' }],
        removals: [
          { removeId: 'Q', keepId: 'P', label: 'Ann - Song', keepLabel: 'Ann - Song (FLAC)' },
        ],
        repairs: [],
      },
    })
    render(<Panes review={r} />)
    fireEvent.click(screen.getByTestId('music-review-apply'))
    const changes = screen.getAllByTestId('music-review-confirm-change')
    expect(changes).toHaveLength(2)
    expect(changes[0]).toHaveTextContent('Pray')
    expect(changes[0]).toHaveTextContent('Artist')
    expect(changes[0]).toHaveTextContent('Dj Lara')
    expect(changes[0]).toHaveTextContent('DJ Lara')
    expect(changes[1]).toHaveTextContent('Ann - Song')
    expect(changes[1]).toHaveTextContent('Ann - Song (FLAC)')
  })

  it('tints a safe kind like a good pill and a risky one like a warning', () => {
    const typo = { ...group, key: 'typo', kind: 'typo' as const }
    render(<Panes review={review({ spelling: [group, typo] })} />)
    expect(
      rows().map((r) => within(r).getByTestId('music-review-row-pill').getAttribute('data-tone')),
    ).toEqual(['good', 'warn'])
    expect(within(rows()[1]).getByTestId('music-review-row-kind')).toHaveTextContent('Typo')
  })

  // Nothing touches a file from the list itself: the tray opens a confirmation first.
  it('asks before applying and lists what stays untouched', () => {
    const r = review({
      staged: new Set([group.key]),
      summary: { tracks: 1, byField: { artist: 1 }, duplicates: 0, damage: {} },
    })
    render(<Panes review={r} />)
    fireEvent.click(screen.getByTestId('music-review-apply'))
    expect(r.apply).not.toHaveBeenCalled()
    expect(screen.getByTestId('music-review-confirm')).toHaveTextContent('Your DJ programs follow')
    fireEvent.click(screen.getByTestId('music-review-confirm-apply'))
    expect(r.apply).toHaveBeenCalled()
  })

  // A locked, always-ticked checkbox reads as a broken control; the backup is a promise,
  // not a choice, so it is said as text.
  it('says a backup is kept without offering a checkbox for it', () => {
    render(
      <Panes
        review={review({
          staged: new Set([group.key]),
          summary: { tracks: 1, byField: { artist: 1 }, duplicates: 0, damage: {} },
        })}
      />,
    )
    fireEvent.click(screen.getByTestId('music-review-apply'))
    const sheet = screen.getByTestId('music-review-confirm')
    expect(within(sheet).queryByRole('checkbox')).toBeNull()
    expect(sheet).toHaveTextContent('A copy of every file is kept in Backups.')
  })

  // A conversion writes the same files and library databases; applying or undoing on top
  // of it would race those writes.
  it('holds Apply and Undo while a conversion is running', () => {
    const staged = review({
      staged: new Set([group.key]),
      summary: { tracks: 1, byField: { artist: 1 }, duplicates: 0, damage: {} },
    })
    const { unmount } = render(<Panes review={staged} busy />)
    expect(screen.getByTestId('music-review-apply')).toBeDisabled()
    unmount()
    render(<Panes review={done(run({ outcomes: [written] }))} busy />)
    expect(screen.getByTestId('music-review-undo')).toBeDisabled()
  })

  it('counts the changes once some are staged', () => {
    render(
      <Panes
        review={review({
          staged: new Set([group.key]),
          summary: { tracks: 2, byField: { artist: 2 }, duplicates: 1, damage: {} },
        })}
      />,
    )
    expect(screen.getByTestId('music-review-apply')).toBeEnabled()
    expect(screen.getByTestId('music-review-apply')).toHaveAccessibleName('Apply 3 changes')
  })

  describe('while a run goes', () => {
    const applying = (over: Partial<Review>) => review({ status: 'applying', ...over })
    const bar = () => screen.getByTestId('top-progress').firstElementChild as HTMLElement
    const sliding = () => screen.getByTestId('top-progress').getAttribute('data-indeterminate')

    it('slides the bar until the first track is done, then fills it', () => {
      const { rerender } = render(
        <MusicReviewProgress
          review={applying({
            progress: { done: 0, total: 4 },
            phase: { name: 'writing', current: 1, total: 4 },
          })}
        />,
      )
      expect(sliding()).toBe('true')
      rerender(
        <MusicReviewProgress
          review={applying({
            progress: { done: 1, total: 4 },
            phase: { name: 'writing', current: 2, total: 4 },
          })}
        />,
      )
      expect(sliding()).toBe('false')
      expect(bar().style.transform).toBe('scaleX(0.25)')
    })

    // The libraries and the reread have no count to fill with; a full bar there would say
    // the run had ended.
    it('slides the bar while the libraries update and the library is reread', () => {
      render(
        <MusicReviewProgress
          review={applying({ progress: { done: 2, total: 2 }, phase: { name: 'libraries' } })}
        />,
      )
      expect(sliding()).toBe('true')
    })

    // Two bars on one line read as one bar jumping between two runs.
    it('draws only its own bar over a sweep while applying, and the sweep otherwise', () => {
      const sweep = <span data-testid="sweep-bar" />
      const { rerender } = render(
        <MusicReviewProgress
          review={applying({ progress: { done: 0, total: 2 }, phase: null })}
          fallback={sweep}
        />,
      )
      expect(screen.getByTestId('top-progress')).toBeInTheDocument()
      expect(screen.queryByTestId('sweep-bar')).toBeNull()
      rerender(<MusicReviewProgress review={review()} fallback={sweep} />)
      expect(screen.getByTestId('sweep-bar')).toBeInTheDocument()
      expect(screen.queryByTestId('top-progress')).toBeNull()
    })

    it('shows no bar when nothing runs', () => {
      render(<MusicReviewProgress review={review()} />)
      expect(screen.queryByTestId('top-progress')).toBeNull()
    })

    it('names the step the run is on in the main button', () => {
      const label = (phase: Review['phase']) => {
        const { unmount } = render(
          <MusicReviewAction
            review={applying({ progress: { done: 0, total: 3 }, phase })}
            busy={false}
            onConfirm={vi.fn()}
          />,
        )
        const text = screen.getByTestId('music-review-apply-label').textContent
        unmount()
        return text
      }
      expect(label({ name: 'writing', current: 1, total: 3 })).toBe(
        'Writing to Music and files 1 of 3',
      )
      expect(label({ name: 'duplicates', current: 2, total: 2 })).toBe('Removing duplicates 2 of 2')
      expect(label({ name: 'libraries' })).toBe('Updating your DJ programs')
      expect(label({ name: 'verifying' })).toBe('Checking the library')
      expect(label({ name: 'restoring', current: 1, total: 5 })).toBe('Restoring 1 of 5')
    })

    it('stops the run from the same button', () => {
      const r = applying({ progress: { done: 0, total: 3 }, phase: null })
      render(<MusicReviewAction review={r} busy={false} onConfirm={vi.fn()} />)
      expect(screen.getByTestId('music-review-apply')).toHaveAccessibleName('Stop')
      fireEvent.click(screen.getByTestId('music-review-apply'))
      expect(r.cancel).toHaveBeenCalled()
    })
  })

  it.each([
    { name: 'restoring', current: 1, total: 3 },
    { name: 'libraries' },
    { name: 'verifying' },
  ] as const)('offers no Stop in the $name step of an undo', (phase) => {
    const r = review({
      status: 'applying',
      undoing: true,
      progress: { done: 0, total: 3 },
      phase,
    })
    render(<MusicReviewAction review={r} busy={false} onConfirm={vi.fn()} />)
    const button = screen.getByTestId('music-review-apply')
    expect(button).toBeDisabled()
    expect(button).not.toHaveAccessibleName('Stop')
  })

  it('offers undo after a run', () => {
    const r = done(run({ outcomes: [written] }))
    render(<Panes review={r} />)
    fireEvent.click(screen.getByTestId('music-review-undo'))
    expect(r.undo).toHaveBeenCalled()
  })

  describe('the done sheet', () => {
    const badge = () => screen.getByTestId('music-review-done-badge')
    const dest = (id: string) => screen.getByTestId(`music-review-done-dest-${id}`)
    const detailOf = (id: string) =>
      within(dest(id)).getByTestId('music-review-done-dest-detail').textContent
    const iconOf = (id: string) =>
      within(dest(id)).getByTestId('music-review-done-dest-icon').textContent

    // A clean run must read as done at a glance, with nothing asking for attention.
    it('shows the good badge and no warnings when everything went through', () => {
      render(<Panes review={{ ...done(run({ outcomes: [written] })), libraries: status() }} />)
      expect(badge()).toHaveAttribute('data-tone', 'good')
      expect(badge()).toHaveTextContent('✓')
      expect(screen.getByTestId('music-review-done-title')).toHaveTextContent('Library reviewed')
      expect(screen.getByTestId('music-review-done-subtitle')).toHaveTextContent(
        'The changes are already in your files and in Apple Music.',
      )
      expect(screen.queryByTestId('music-review-done-warnings')).toBeNull()
    })

    it('lists the DJ libraries after the run as rekordbox, Engine DJ and Traktor, in that order', () => {
      const updated = { outcome: 'updated', count: 1 } as const
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [written],
                librarySync: 'ok',
                tagSync: {
                  rekordbox: updated,
                  engine: updated,
                  traktor: updated,
                  serato: { outcome: 'nothing' },
                  virtualdj: { outcome: 'nothing' },
                },
              }),
            ),
            libraries: status(),
          }}
        />,
      )
      expect(
        screen
          .getAllByTestId(/^music-review-done-dest-(rekordbox|engine|traktor)$/)
          .map((row) => within(row).getByTestId('music-review-done-dest-label').textContent),
      ).toEqual(['rekordbox', 'Engine DJ', 'Traktor'])
    })

    // No DJ library synced anything: promising "libraries" told the user rekordbox had the
    // fix when nothing was sent there.
    it('names only Music and the files when no DJ library received the change', () => {
      render(<Panes review={{ ...done(run({ outcomes: [written] })), libraries: status() }} />)
      expect(screen.getByTestId('music-review-done-subtitle')).not.toHaveTextContent('libraries')
    })

    // An open rekordbox is the common miss: the user has to see it before the numbers.
    it('puts a library that was open at the top as a warning and marks its row', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                removed: [removal('removed')],
                replaced: [
                  { from: '/a', rekordbox: 'skipped', fileTrashed: false, keptForLibrary: true },
                ],
              }),
            ),
            libraries: status(),
          }}
        />,
      )
      expect(badge()).toHaveAttribute('data-tone', 'warn')
      expect(badge()).toHaveTextContent('!')
      expect(screen.getByTestId('music-review-done-title')).toHaveTextContent(
        'Reviewed, with 1 warning',
      )
      expect(screen.getByTestId('music-review-done-warnings')).toHaveTextContent(
        "1 thing wasn't done",
      )
      expect(warnings()).toEqual([
        "rekordbox wasn't updated because it was open or couldn't be read. The copies are already out of Music.",
      ])
      expect(dest('rekordbox')).toHaveAttribute('data-state', 'warn')
      expect(iconOf('rekordbox')).toBe('!')
      expect(detailOf('rekordbox')).toBe("untouched, it was open or couldn't be read")
    })

    // A row saying "not synced" stated what did not happen; the sheet lists where the change
    // went, and a library that took no part has no row.
    it('leaves out a library whose sync is off', () => {
      render(
        <Panes
          review={{
            ...done(run({ outcomes: [written] })),
            libraries: { ...status(), engine: { enabled: false, found: false } },
          }}
        />,
      )
      expect(screen.queryByTestId('music-review-done-dest-engine')).toBeNull()
    })

    // Music already held the value and only the file took it: the track is fixed all the same.
    it('counts a track whose file was filled with what Music already held', () => {
      render(<Panes review={done(run({ outcomes: [{ ...written, music: ['held'] }] }))} />)
      expect(screen.getByTestId('music-review-done-stat-corrected')).toHaveTextContent(
        '1track corrected',
      )
    })

    // A tile reading 0 states what did not happen; the sheet shows only what was done, and
    // no tiles at all when nothing was.
    it('leaves out a stat tile whose count is zero', () => {
      render(<Panes review={done(run({ outcomes: [written] }))} />)
      expect(screen.getByTestId('music-review-done-stat-corrected')).toHaveTextContent('1')
      expect(screen.queryByTestId('music-review-done-stat-removed')).toBeNull()
    })

    // The summary says what was done; what is still left to review is the list behind it.
    it('counts corrected tracks and removed copies and nothing still left', () => {
      render(
        <Panes
          review={done(
            run({ outcomes: [written], removed: [removal('removed')], before: 64, after: 59 }),
          )}
        />,
      )
      expect(screen.getByTestId('music-review-done-stat-corrected')).toHaveTextContent(
        '1track corrected',
      )
      expect(screen.getByTestId('music-review-done-stat-removed')).toHaveTextContent(
        '1copy removed',
      )
      expect(screen.queryByTestId('music-review-done-stat-left')).toBeNull()
      expect(screen.queryByTestId('music-review-done-stat-before')).toBeNull()
      expect(screen.getByTestId('music-review-done')).not.toHaveTextContent('to review')
    })

    // Each destination says what reached it, so the DJ checks the one they play from.
    it('says what reached Apple Music and the files', () => {
      render(
        <Panes
          review={done(
            run({
              outcomes: [
                written,
                { ...written, id: 'D', musicId: 'D', file: 'unchanged', backupId: undefined },
              ],
              removed: [removal('removed')],
            }),
          )}
        />,
      )
      expect(dest('music')).toHaveAttribute('data-state', 'ok')
      expect(detailOf('music')).toBe('2 tracks · 1 entry removed')
      expect(dest('files')).toHaveAttribute('data-state', 'ok')
      expect(detailOf('files')).toBe('1 written · 1 with a backup · 1 in Music only')
    })

    // Correcting only Music when the file says something else, or has no file, is what the
    // review promises to do and to say; flagging it would read as a failure on every run
    // that touched such a track.
    it('reports a track corrected only in Music as done, not as a warning', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [
                  written,
                  { ...written, id: 'D', musicId: 'D', file: 'unchanged', backupId: undefined },
                  { ...written, id: 'E', musicId: 'E', file: 'missing', backupId: undefined },
                ],
              }),
            ),
            libraries: status(),
          }}
        />,
      )
      expect(badge()).toHaveAttribute('data-tone', 'good')
      expect(screen.queryByTestId('music-review-done-warnings')).toBeNull()
      expect(dest('files')).toHaveAttribute('data-state', 'ok')
      expect(detailOf('files')).toBe('1 written · 1 with a backup · 2 in Music only')
    })

    it('marks Apple Music when it refused the batch', () => {
      render(<Panes review={done(run({ applyError: 'boom' }))} />)
      expect(dest('music')).toHaveAttribute('data-state', 'warn')
      expect(detailOf('music')).toBe('not applied')
    })

    const synced = (over: Partial<LibraryTagSyncReport> = {}): LibraryTagSyncReport => ({
      rekordbox: { outcome: 'updated', count: 1 },
      engine: { outcome: 'updated', count: 1 },
      traktor: { outcome: 'updated', count: 1 },
      serato: { outcome: 'nothing' },
      virtualdj: { outcome: 'nothing' },
      ...over,
    })
    const musicOnly = {
      ...written,
      persistentId: 'D',
      file: 'unchanged' as const,
      written: [],
      backupId: undefined,
    }

    // The user's run: rekordbox sync on, one track changed only in Music, and the sheet had
    // no rekordbox row at all while it said the changes were in every library. A library
    // that had none of the tracks, or is not synced, got nothing and has no row.
    it('gives every library the change reached a row saying what reached it', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [musicOnly],
                librarySync: 'ok',
                tagSync: synced({ engine: { outcome: 'nothing' } }),
              }),
            ),
            libraries: { ...status(), traktor: { enabled: false, found: false } },
          }}
        />,
      )
      expect(dest('rekordbox')).toHaveAttribute('data-state', 'ok')
      expect(detailOf('rekordbox')).toBe('1 track updated')
      expect(screen.queryByTestId('music-review-done-dest-engine')).toBeNull()
      expect(screen.queryByTestId('music-review-done-dest-traktor')).toBeNull()
    })

    it('says which library kept its own spelling, and in how many tracks', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [written],
                librarySync: 'ok',
                tagSync: synced({
                  rekordbox: { outcome: 'updated', count: 1, kept: 2 },
                  engine: { outcome: 'nothing', kept: 1 },
                }),
              }),
            ),
            libraries: status(),
          }}
        />,
      )
      expect(screen.getAllByTestId('music-review-done-warning').map((w) => w.textContent)).toEqual([
        'rekordbox spelled 2 tracks another way, so it kept them as they were.',
        'Engine DJ spelled 1 track another way, so it kept it as it was.',
      ])
      expect(dest('rekordbox')).toHaveAttribute('data-state', 'warn')
      expect(detailOf('rekordbox')).toBe('1 track updated · 2 not changed')
      expect(dest('engine')).toHaveAttribute('data-state', 'warn')
      expect(detailOf('engine')).toBe('1 not changed')
      expect(badge()).toHaveAttribute('data-tone', 'warn')
    })

    it('shows Serato in the done sheet when its sync is on', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [written],
                librarySync: 'ok',
                tagSync: synced({ serato: { outcome: 'queued' } }),
              }),
            ),
            libraries: { ...status(), serato: { enabled: true, found: true } },
          }}
        />,
      )
      expect(dest('serato')).toHaveAttribute('data-state', 'ok')
      expect(detailOf('serato')).toBe('will save when Serato closes')
      expect(screen.queryByTestId('music-review-done-warnings')).toBeNull()
    })

    it('never says the changes are already in every library while Serato still waits to close', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [written],
                librarySync: 'ok',
                tagSync: synced({ serato: { outcome: 'queued' } }),
              }),
            ),
            libraries: { ...status(), serato: { enabled: true, found: true } },
          }}
        />,
      )
      expect(screen.getByTestId('music-review-done-subtitle')).not.toHaveTextContent(
        'The changes are already in your files and libraries.',
      )
    })

    it('marks Serato and warns when Serato could not be updated', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [written],
                librarySync: 'ok',
                tagSync: synced({ serato: { outcome: 'failed' } }),
              }),
            ),
            libraries: { ...status(), serato: { enabled: true, found: true } },
          }}
        />,
      )
      expect(dest('serato')).toHaveAttribute('data-state', 'warn')
      expect(warnings()).toEqual(["Serato couldn't be updated. Check Activity."])
    })

    it('says Serato is missing when its sync is on and no Serato library is there', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [written],
                librarySync: 'ok',
                tagSync: synced({ serato: { outcome: 'missing' } }),
              }),
            ),
            libraries: { ...status(), serato: { enabled: true, found: false } },
          }}
        />,
      )
      expect(detailOf('serato')).toBe('collection not found')
    })

    it('leaves out a synced library when nothing was sent to it', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [{ ...written, music: ['mismatch' as const], file: 'skipped' as const }],
              }),
            ),
            libraries: status(),
          }}
        />,
      )
      expect(screen.queryByTestId('music-review-done-dest-rekordbox')).toBeNull()
    })

    it('leaves out Music and the files when the run left both as they were', () => {
      const { backupId: _, ...noBackup } = written
      const untouched = {
        ...noBackup,
        music: ['held' as const],
        file: 'unchanged' as const,
        written: [],
      }
      render(<Panes review={done(run({ outcomes: [untouched] }))} />)
      expect(screen.queryByTestId('music-review-done-dest-music')).toBeNull()
      expect(screen.queryByTestId('music-review-done-dest-files')).toBeNull()
    })

    it.each([
      ['open', 'untouched, it was open', "rekordbox wasn't updated because it was open."],
      ['failed', "couldn't be updated", "rekordbox couldn't be updated. Check Activity."],
    ] as const)('marks a library that was %s and warns about it', (outcome, row, warning) => {
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [written],
                librarySync: 'ok',
                tagSync: synced({ rekordbox: { outcome } }),
              }),
            ),
            libraries: status(),
          }}
        />,
      )
      expect(dest('rekordbox')).toHaveAttribute('data-state', 'warn')
      expect(detailOf('rekordbox')).toBe(row)
      expect(warnings()).toEqual([warning])
      expect(screen.getByTestId('music-review-done-subtitle')).toHaveTextContent(
        'The files are done, but not every library got the changes.',
      )
    })

    it('says a library missing its collection on its row', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [written],
                librarySync: 'ok',
                tagSync: synced({ engine: { outcome: 'missing' } }),
              }),
            ),
            libraries: status(),
          }}
        />,
      )
      expect(dest('engine')).toHaveAttribute('data-state', 'warn')
      expect(detailOf('engine')).toBe('collection not found')
    })

    // The subtitle promised files and libraries on a run where one track never left Music.
    it('says which tracks changed only in Music instead of promising the files', () => {
      render(
        <Panes
          review={{
            ...done(run({ outcomes: [written, musicOnly], librarySync: 'ok', tagSync: synced() })),
            libraries: status(),
          }}
        />,
      )
      expect(screen.getByTestId('music-review-done-subtitle')).toHaveTextContent(
        '1 track changed only in Music; its file is unchanged.',
      )
    })

    // A library that only imported part of the music never had these tracks; that is not
    // a change that went missing, so it neither warns nor softens the promise.
    it('treats a library without these tracks as neutral, not as a miss', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                outcomes: [written],
                librarySync: 'ok',
                tagSync: synced({ traktor: { outcome: 'nothing' } }),
              }),
            ),
            libraries: status(),
          }}
        />,
      )
      expect(screen.getByTestId('music-review-done-subtitle')).toHaveTextContent(
        'The changes are already in your files and libraries.',
      )
      expect(screen.queryByTestId('music-review-done-warnings')).toBeNull()
      expect(screen.queryByTestId('music-review-done-dest-traktor')).toBeNull()
    })

    it('keeps the full promise when every file and library got the change', () => {
      render(
        <Panes
          review={{
            ...done(run({ outcomes: [written], librarySync: 'ok', tagSync: synced() })),
            libraries: status(),
          }}
        />,
      )
      expect(screen.getByTestId('music-review-done-subtitle')).toHaveTextContent(
        'The changes are already in your files and libraries.',
      )
    })

    it('marks every synced library unconfirmed when the libraries step failed', () => {
      render(
        <Panes
          review={{
            ...done(run({ removed: [removal('removed')], librarySync: 'failed' })),
            libraries: { ...status(), traktor: { enabled: false, found: false } },
          }}
        />,
      )
      expect(dest('rekordbox')).toHaveAttribute('data-state', 'warn')
      expect(detailOf('engine')).toBe('unconfirmed, check Activity')
      expect(screen.queryByTestId('music-review-done-dest-traktor')).toBeNull()
    })

    // The confirm step already warned before anything was removed; saying it again
    // after the fact, over an Undo the user may not even press, was a repeat.
    it('leaves the warning about removed copies to the confirm step, not the summary', () => {
      render(<Panes review={done(run({ outcomes: [written], removed: [removal('removed')] }))} />)
      expect(screen.getByTestId('music-review-undo')).toBeInTheDocument()
      expect(screen.queryByTestId('music-review-done-note')).toBeNull()
      expect(screen.getByTestId('music-review-done')).not.toHaveTextContent(
        "Removed copies don't come back with Undo.",
      )
    })
  })

  // A run that only removed copies has nothing Undo can bring back; the button would
  // report success and change nothing.
  it('hides undo when nothing can be undone', () => {
    render(
      <Panes
        review={done(run({ removed: [{ outcome: 'removed', playlists: 0, fileTrashed: true }] }))}
      />,
    )
    expect(screen.queryByTestId('music-review-undo')).toBeNull()
    expect(screen.getByTestId('music-review-done')).not.toHaveTextContent('Trash')
  })

  describe('removed copies in the DJ libraries', () => {
    const detailOf = (id: string) =>
      within(screen.getByTestId(`music-review-done-dest-${id}`)).getByTestId(
        'music-review-done-dest-detail',
      ).textContent

    // The Trash line counts what really went there.
    it('says how many files went to the Trash only when some did', () => {
      const { unmount } = render(
        <Panes
          review={done(
            run({
              replaced: [
                { from: '/a', fileTrashed: true, keptForLibrary: false },
                { from: '/b', fileTrashed: true, keptForLibrary: false },
                { from: '/c', fileTrashed: false, keptForLibrary: false },
              ],
            }),
          )}
        />,
      )
      expect(detailOf('trash')).toBe('2 files')
      unmount()
      render(<Panes review={done(run({ replaced: [] }))} />)
      expect(screen.getByTestId('music-review-done')).not.toHaveTextContent('Trash')
    })

    // On a disk with no Trash the file went to Surco's backups; calling that the Trash sent
    // the user looking in the wrong place.
    it('counts the files kept in Copias de seguridad apart from the Trash', () => {
      render(
        <Panes
          review={done(
            run({
              replaced: [
                { from: '/a', fileTrashed: true, keptForLibrary: false },
                { from: '/b', fileTrashed: true, keptForLibrary: false, inBackups: true },
                { from: '/c', fileTrashed: true, keptForLibrary: false, inBackups: true },
              ],
            }),
          )}
        />,
      )
      expect(detailOf('trash')).toBe('1 file')
      expect(detailOf('backups')).toBe('2 files')
    })

    it('leaves the Trash row out when every file went to the backups', () => {
      render(
        <Panes
          review={done(
            run({
              replaced: [{ from: '/b', fileTrashed: true, keptForLibrary: false, inBackups: true }],
            }),
          )}
        />,
      )
      expect(screen.queryByTestId('music-review-done-dest-trash')).toBeNull()
      expect(detailOf('backups')).toBe('1 file')
    })

    it('says which collections still hold a removed copy out of the playlists', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                replaced: [
                  {
                    from: '/a',
                    rekordbox: 'replaced',
                    engine: 'replaced',
                    fileTrashed: false,
                    keptForLibrary: true,
                  },
                  { from: '/b', rekordbox: 'replaced', fileTrashed: false, keptForLibrary: true },
                ],
              }),
            ),
            libraries: status(),
          }}
        />,
      )
      expect(detailOf('rekordbox')).toBe(
        '2 copies replaced by the kept ones · 2 still in the collection, out of the playlists',
      )
      expect(detailOf('engine')).toBe(
        '1 copy replaced by the kept one · 1 still in the collection, out of the playlists',
      )
    })

    // The Music entries are gone already; the user has to know which library lags behind.
    it('names each library that was skipped or failed and says Music is already done', () => {
      render(
        <Panes
          review={done(
            run({
              replaced: [
                {
                  from: '/a',
                  rekordbox: 'skipped',
                  traktor: 'failed',
                  fileTrashed: false,
                  keptForLibrary: true,
                },
              ],
            }),
          )}
        />,
      )
      expect(warnings()).toEqual([
        "rekordbox wasn't updated because it was open or couldn't be read. The copies are already out of Music.",
        "Traktor couldn't be updated. The copies are already out of Music.",
      ])
    })

    it('says the libraries were not touched when the run was stopped', () => {
      render(<Panes review={done(run({ librariesUntouched: true }))} />)
      expect(screen.getByTestId('music-review-done')).toHaveTextContent(
        "You stopped the run, so your DJ programs weren't touched.",
      )
    })
  })

  it('hides undo for a file written without a backup', () => {
    render(<Panes review={done(run({ outcomes: [{ ...written, backupId: undefined }] }))} />)
    expect(screen.queryByTestId('music-review-undo')).toBeNull()
  })

  it('warns before applying that removed copies do not come back with Undo', () => {
    const r = review({
      staged: new Set([group.key]),
      summary: { tracks: 0, byField: {}, duplicates: 1, damage: {} },
    })
    render(<Panes review={r} />)
    fireEvent.click(screen.getByTestId('music-review-apply'))
    expect(screen.getByTestId('music-review-confirm')).toHaveTextContent(
      "Removed copies don't come back with Undo.",
    )
  })

  // A file a DJ library still has stays on disk, so the sheet cannot promise the Trash.
  it('says before applying that a file a DJ library still uses stays on disk', () => {
    const r = review({
      staged: new Set([group.key]),
      summary: { tracks: 0, byField: {}, duplicates: 1, damage: {} },
    })
    render(<Panes review={r} />)
    fireEvent.click(screen.getByTestId('music-review-apply'))
    expect(screen.getByTestId('music-review-confirm')).toHaveTextContent(
      'Their files go to the Trash, except those a DJ program still uses.',
    )
  })

  it('says the library is empty', () => {
    render(<Panes review={review({ status: 'empty', spelling: [] })} />)
    expect(screen.getByTestId('music-review-empty')).toBeInTheDocument()
  })

  // A removal that never reached the library must not read as a removed copy.
  it('counts a duplicate as removed only when it was, and the rest as failures', () => {
    render(
      <Panes
        review={done(
          run({
            removed: [
              removal('removed'),
              removal('missing'),
              removal('playlist-failed'),
              removal('failed'),
              removal('mismatch'),
            ],
          }),
        )}
      />,
    )
    expect(screen.queryByTestId('music-review-done-stat-corrected')).toBeNull()
    expect(screen.getByTestId('music-review-done-stat-removed')).toHaveTextContent('1copy removed')
    expect(warnings()).toEqual(['3 could not be changed'])
  })

  // The copy left Music but its file did not go to the Trash; the user should know why.
  it('says how many files stayed on disk for the DJ libraries', () => {
    render(
      <Panes
        review={done(
          run({
            replaced: [
              { from: '/a', engine: 'replaced', fileTrashed: false, keptForLibrary: true },
              { from: '/b', rekordbox: 'skipped', fileTrashed: false, keptForLibrary: true },
              { from: '/c', fileTrashed: true, keptForLibrary: false },
            ],
          }),
        )}
      />,
    )
    expect(
      within(screen.getByTestId('music-review-done-dest-trash')).getByTestId(
        'music-review-done-dest-detail',
      ),
    ).toHaveTextContent('1 file · 2 stay on disk because a DJ program uses them')
  })

  // Each library is named apart: the DJ checks the one they play from.
  it('says how many removed copies each DJ library moved to the kept copy', () => {
    render(
      <Panes
        review={{
          ...done(
            run({
              replaced: [
                {
                  from: '/a',
                  rekordbox: 'replaced',
                  traktor: 'repointed',
                  fileTrashed: true,
                  keptForLibrary: false,
                },
                {
                  from: '/b',
                  rekordbox: 'repointed',
                  traktor: 'none',
                  engine: 'skipped',
                  fileTrashed: false,
                  keptForLibrary: true,
                },
              ],
            }),
          ),
          libraries: status(),
        }}
      />,
    )
    const detailOf = (id: string) =>
      within(screen.getByTestId(`music-review-done-dest-${id}`)).getByTestId(
        'music-review-done-dest-detail',
      ).textContent
    expect(detailOf('rekordbox')).toBe(
      '2 copies replaced by the kept ones · 1 still in the collection, out of the playlists',
    )
    expect(detailOf('traktor')).toBe('1 copy replaced by the kept one')
  })

  it('never says a copy Traktor replaced is still in its collection, as Traktor drops the entry it replaces', () => {
    render(
      <Panes
        review={{
          ...done(
            run({
              replaced: [
                { from: '/a', traktor: 'replaced', fileTrashed: true, keptForLibrary: false },
              ],
            }),
          ),
          libraries: status(),
        }}
      />,
    )
    expect(
      within(screen.getByTestId('music-review-done-dest-traktor')).getByTestId(
        'music-review-done-dest-detail',
      ).textContent,
    ).toBe('1 copy replaced by the kept one')
  })

  it('shows the Serato row as replaced after the review moved its entries', () => {
    render(
      <Panes
        review={{
          ...done(
            run({
              replaced: [
                { from: '/a', serato: 'replaced', fileTrashed: true, keptForLibrary: false },
                { from: '/b', serato: 'repointed', fileTrashed: true, keptForLibrary: false },
              ],
            }),
          ),
          libraries: { ...status(), serato: { enabled: true, found: true } },
        }}
      />,
    )
    expect(
      within(screen.getByTestId('music-review-done-dest-serato')).getByTestId(
        'music-review-done-dest-detail',
      ).textContent,
    ).toBe('2 copies replaced by the kept ones')
  })

  // Reported 08/10: rekordbox pointed at a deleted copy, the review applied to Music and
  // files, and the screens still promised rekordbox.
  describe('a library that is on but whose collection is missing', () => {
    const staged = () =>
      review({
        staged: new Set([group.key]),
        summary: { tracks: 1, byField: { artist: 1 }, duplicates: 0, damage: {} },
        libraries: status({ rekordbox: false }),
        affected: () => [
          { id: 'C', title: 'Song C', field: 'artist' as const, from: 'a', to: 'b' },
        ],
      })

    it('shows its chip struck and explained instead of promising the sync', () => {
      render(
        <Panes
          review={staged()}
          sync={{ rekordbox: true, engine: true, traktor: false, serato: false, virtualdj: false }}
        />,
      )
      const chip = screen.getByTestId('music-review-where-missing')
      expect(chip).toHaveTextContent('rekordbox')
      expect(hoverTooltip(chip)).toEqual('Collection not found')
      expect(screen.getByTestId('music-review-affected')).toHaveTextContent('Engine DJ')
    })

    it('names every synced library where the change lands, always as rekordbox, Engine DJ, Traktor and Serato in that order', () => {
      render(
        <Panes
          review={{
            ...staged(),
            libraries: { ...status(), serato: { enabled: true, found: true } },
          }}
          sync={{ rekordbox: true, engine: true, traktor: true, serato: true, virtualdj: false }}
        />,
      )
      expect(
        screen
          .getAllByTestId(/^music-review-where-(rekordbox|engine|traktor|serato)$/)
          .map((chip) => [chip.dataset.testid, chip.textContent]),
      ).toEqual([
        ['music-review-where-rekordbox', 'rekordbox'],
        ['music-review-where-engine', 'Engine DJ'],
        ['music-review-where-traktor', 'Traktor'],
        ['music-review-where-serato', 'Serato'],
      ])
    })

    it('names each missing library on the confirmation sheet', () => {
      render(<Panes review={staged()} />)
      fireEvent.click(screen.getByTestId('music-review-apply'))
      expect(screen.getByTestId('music-review-confirm-missing')).toHaveTextContent(
        'rekordbox will not be updated because its collection was not found.',
      )
    })

    it('tells Settings is the place to look once the files were written', () => {
      render(
        <Panes
          review={{
            ...done(run({ outcomes: [written], librarySync: 'ok' })),
            libraries: status({ rekordbox: false }),
          }}
        />,
      )
      expect(warnings()).toEqual([
        'The configured rekordbox collection was not found. Check it in Settings.',
      ])
      expect(
        within(screen.getByTestId('music-review-done-dest-rekordbox')).getByTestId(
          'music-review-done-dest-detail',
        ),
      ).toHaveTextContent('collection not found')
    })

    it('does not also say the missing library was open or unreadable', () => {
      render(
        <Panes
          review={{
            ...done(
              run({
                replaced: [
                  {
                    from: '/a',
                    rekordbox: 'skipped',
                    traktor: 'failed',
                    fileTrashed: false,
                    keptForLibrary: true,
                  },
                ],
              }),
            ),
            libraries: status({ rekordbox: false }),
          }}
        />,
      )
      expect(warnings()).toEqual([
        'The configured rekordbox collection was not found. Check it in Settings.',
        "Traktor couldn't be updated. The copies are already out of Music.",
      ])
    })

    it('stays quiet when every library is found', () => {
      render(<Panes review={{ ...done(run({ outcomes: [written] })), libraries: status() }} />)
      expect(screen.queryByTestId('music-review-done-warnings')).toBeNull()
    })
  })

  it('warns when the other libraries did not follow and when Music refused the batch', () => {
    render(<Panes review={done(run({ librarySync: 'failed', applyError: 'boom' }))} />)
    expect(warnings()).toEqual([
      "Couldn't apply in Apple Music.",
      "A DJ program wasn't updated. Check Activity.",
    ])
  })

  // The review's sheets rise in like every other dialog, so they leave the same way: a click
  // close keeps them on screen for the exit instead of cutting them out in one frame.
  it('lets the confirm sheet play its exit after Cancel, then unmounts it', () => {
    vi.useFakeTimers()
    render(
      <Panes
        review={review({
          staged: new Set([group.key]),
          summary: { tracks: 1, byField: { artist: 1 }, duplicates: 0, damage: {} },
        })}
      />,
    )
    fireEvent.click(screen.getByTestId('music-review-apply'))
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('music-review-confirm-cancel'))
    expect(screen.getByTestId('music-review-confirm')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(MODAL_EXIT_MS))
    expect(screen.queryByTestId('music-review-confirm')).toBeNull()
    vi.useRealTimers()
  })

  it('lets the done sheet play its exit after Continue, then unmounts it', () => {
    vi.useFakeTimers()
    render(<Panes review={done(run())} />)
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('music-review-continue'))
    expect(screen.getByTestId('music-review-done')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(MODAL_EXIT_MS))
    expect(screen.queryByTestId('music-review-done')).toBeNull()
    vi.useRealTimers()
  })

  it('keeps the sheet open after a partial undo and says how many changes stayed', () => {
    render(<Panes review={review({ status: 'ready', lastRun: run({ undoFailures: 2 }) })} />)
    expect(warnings()).toEqual(['2 changes could not be undone'])
  })

  // After an undo the sheet reports the undo, not the apply it undid: "the changes are in
  // your files" was the opposite of what had just happened.
  it('reports an undo that left a library open as an undo, with Undo to retry', () => {
    const libraryUndo = [
      { path: '/m/c.mp3', fields: { artist: { from: 'DJ Lara', to: 'Dj Lara' } } },
    ]
    render(
      <Panes
        review={review({
          status: 'ready',
          lastRun: run({
            undoFailures: 0,
            librarySync: 'ok',
            tagSync: {
              rekordbox: { outcome: 'updated', count: 1 },
              engine: { outcome: 'open' },
              traktor: { outcome: 'nothing' },
              serato: { outcome: 'nothing' },
              virtualdj: { outcome: 'nothing' },
            },
            libraryUndo,
          }),
        })}
      />,
    )
    expect(screen.getByTestId('music-review-done-title')).toHaveTextContent(
      'Undone, with 1 warning',
    )
    expect(screen.getByTestId('music-review-done-subtitle')).toHaveTextContent(
      'The rest is back as it was, but a library still has the change.',
    )
    expect(warnings()).toEqual([
      'Engine DJ still has the change because it was open. Close it and press Undo again.',
    ])
    expect(screen.getByTestId('music-review-undo')).toBeEnabled()
  })

  it('titles a fully failed undo as an undo and never with the apply subtitle', () => {
    render(<Panes review={review({ status: 'ready', lastRun: run({ undoFailures: 2 }) })} />)
    expect(screen.getByTestId('music-review-done-title')).toHaveTextContent(
      'Undone, with 1 warning',
    )
    expect(screen.getByTestId('music-review-done-subtitle')).toHaveTextContent(
      'Some changes are still applied.',
    )
  })

  it('does not show the sheet while a run is still going', () => {
    render(<Panes review={review({ status: 'applying', lastRun: run() })} />)
    expect(screen.queryByTestId('music-review-done')).toBeNull()
  })

  // The sheet stands between the user and a write to their library: it must be
  // dismissible from the keyboard and announced by its title.
  it('names the confirmation by its title, focuses Apply and cancels on Escape', () => {
    const r = review({
      staged: new Set([group.key]),
      summary: { tracks: 1, byField: { artist: 1 }, duplicates: 0, damage: {} },
    })
    render(<Panes review={r} />)
    fireEvent.click(screen.getByTestId('music-review-apply'))
    expect(screen.getByRole('dialog', { name: "You're about to change 1 track" })).toBeVisible()
    expect(screen.getByTestId('music-review-confirm-apply')).toHaveFocus()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('music-review-confirm')).toBeNull()
    expect(r.apply).not.toHaveBeenCalled()
  })

  // Duplicates go to the Trash and the review cannot undo that, so a reflex Enter on the
  // sheet must not run it. Same convention as the app's destructive ConfirmDialog.
  it('focuses Cancel and paints Apply as dangerous when duplicates will be removed', () => {
    const r = review({
      staged: new Set([group.key]),
      summary: { tracks: 1, byField: { artist: 1 }, duplicates: 2, damage: {} },
    })
    render(<Panes review={r} />)
    fireEvent.click(screen.getByTestId('music-review-apply'))
    expect(screen.getByTestId('music-review-confirm-cancel')).toHaveFocus()
    expect(screen.getByTestId('music-review-confirm-apply')).toHaveAttribute(
      'data-destructive',
      'true',
    )
  })

  it('keeps Apply as the ordinary default when nothing is removed', () => {
    const r = review({
      staged: new Set([group.key]),
      summary: { tracks: 1, byField: { artist: 1 }, duplicates: 0, damage: {} },
    })
    render(<Panes review={r} />)
    fireEvent.click(screen.getByTestId('music-review-apply'))
    expect(screen.getByTestId('music-review-confirm-apply')).toHaveAttribute(
      'data-destructive',
      'false',
    )
  })

  it('names the done sheet by its title and Escape keeps reviewing', () => {
    render(<Panes review={done(run({ outcomes: [written] }))} />)
    expect(screen.getByRole('dialog', { name: 'Library reviewed' })).toBeVisible()
    expect(screen.getByTestId('music-review-continue')).toHaveFocus()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('music-review-done')).toBeNull()
  })

  // Closing mid-run would unmount the view that is still writing.
  it('locks every control that changes state while a run is going', () => {
    const dup = {
      group: { key: 'k#1', kind: 'duplicate' as const, ids: ['1', '2'] },
      entries: [
        { id: '1', artist: 'A', title: 'T', durationSec: 60 },
        { id: '2', artist: 'A', title: 'T', durationSec: 60 },
      ],
      formats: {},
      locations: {},
    }
    render(
      <Panes
        review={review({
          status: 'applying',
          lastRun: run(),
          duplicates: [dup as unknown as Review['duplicates'][number]],
          progress: { done: 1, total: 2 },
        })}
      />,
    )
    const controls = () => [
      screen.getByTestId('music-review-stage'),
      screen.getByTestId('music-review-more'),
      ...screen.getAllByRole('radio'),
    ]
    const spelling = controls()
    fireEvent.click(rows()[1])
    const locked = [...spelling, ...controls(), screen.getByTestId('music-review-close')]
    expect(locked).toHaveLength(4 + 4 + 1)
    for (const el of locked) expect(el).toBeDisabled()
    expect(screen.getByTestId('music-review-apply')).toBeEnabled()
    expect(screen.getByTestId('music-review-apply')).toHaveAccessibleName('Stop')
  })

  it('groups the radios under a name and announces the loading state', () => {
    const { unmount } = render(<Panes review={review()} />)
    expect(screen.getByRole('radiogroup', { name: 'Artist DJ Lara' })).toBeVisible()
    unmount()
    render(<Panes review={review({ status: 'loading', spelling: [] })} />)
    expect(screen.getByTestId('music-review-loading')).toHaveTextContent('Reading the library')
  })

  describe('detail sections', () => {
    const affectedFix = {
      id: 'C',
      field: 'artist' as const,
      from: 'Dj Lara',
      to: 'DJ Lara',
      title: 'Song',
    }

    // The detail reads like the editor: the group's name opens it, then sections that fold
    // from their header.
    it('opens with the group name and folds a section from its header', () => {
      render(<Panes review={review({ affected: () => [affectedFix] })} />)
      expect(screen.getByTestId('music-review-detail-heading')).toHaveTextContent('DJ Lara')
      const header = screen.getByRole('button', { name: 'Affected tracks' })
      expect(header).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByTestId('music-review-affected')).toBeVisible()
      fireEvent.click(header)
      expect(header).toHaveAttribute('aria-expanded', 'false')
      expect(screen.getByRole('button', { name: 'How it is and how it ends up' })).toHaveAttribute(
        'aria-expanded',
        'true',
      )
    })

    it('keeps a folded section folded on the next group', () => {
      render(<Panes review={review({ spelling: [group, other], affected: () => [affectedFix] })} />)
      fireEvent.click(screen.getByRole('button', { name: 'Affected tracks' }))
      fireEvent.click(rows()[1])
      expect(screen.getByRole('button', { name: 'Affected tracks' })).toHaveAttribute(
        'aria-expanded',
        'false',
      )
    })

    it('puts the copies of a duplicate in their own section', () => {
      const dup = {
        group: { key: 'k#1', kind: 'duplicate' as const, ids: ['1', '2'] },
        entries: [
          {
            id: '1',
            artist: 'Ann',
            title: 'Song',
            album: '',
            genre: '',
            albumArtist: '',
          },
          {
            id: '2',
            artist: 'Ann',
            title: 'Song',
            album: '',
            genre: '',
            albumArtist: '',
          },
        ],
        formats: {},
        locations: {},
      }
      render(<Panes review={review({ spelling: [], duplicates: [dup] })} />)
      expect(screen.getByTestId('music-review-detail-heading')).toHaveTextContent('Ann · Song')
      expect(screen.getByRole('button', { name: 'Copies' })).toHaveAttribute(
        'aria-expanded',
        'true',
      )
    })
  })

  describe('group footer', () => {
    const affected = () => [
      { id: 'C', field: 'artist' as const, from: 'Dj Lara', to: 'DJ Lara', title: 'S' },
      {
        id: 'C',
        field: 'albumArtist' as const,
        from: 'Dj Lara',
        to: 'DJ Lara',
        title: 'S',
      },
      { id: 'D', field: 'artist' as const, from: 'Dj Lara', to: 'DJ Lara', title: 'S' },
    ]

    // The group's own action sits where the editor puts Convert: the full-width split
    // button at the foot of the pane, with the rarer choices behind its chevron.
    it('stages from the main button at the foot of the detail and counts the tracks it changes', () => {
      const r = review({ affected })
      render(<Panes review={r} />)
      const stage = screen.getByTestId('music-review-stage')
      expect(screen.getByTestId('music-review-footer')).toContainElement(stage)
      expect(screen.getByTestId('music-review-detail-scroll')).not.toContainElement(stage)
      expect(stage).toHaveTextContent('Unify in 2 tracks')
      expect(screen.getByTestId('music-review-stage-fill')).toHaveAttribute('data-on')
      fireEvent.click(stage)
      expect(r.ignore).not.toHaveBeenCalled()
      expect(screen.getByTestId('music-review-stage')).toHaveTextContent('✓ To apply · Discard')
    })

    it('ignores a group from the menu and names it by kind', () => {
      const r = review()
      const { unmount } = render(<Panes review={r} />)
      expect(screen.queryByTestId('music-review-ignore')).toBeNull()
      fireEvent.click(screen.getByTestId('music-review-more'))
      expect(screen.getByRole('menu')).toBeVisible()
      expect(screen.getByTestId('music-review-ignore')).toHaveTextContent('Ignore')
      fireEvent.click(screen.getByTestId('music-review-ignore'))
      expect(r.ignore).toHaveBeenCalledWith(group.key)
      unmount()
      render(<Panes review={review({ spelling: [{ ...group, kind: 'typo' }] })} />)
      fireEvent.click(screen.getByTestId('music-review-more'))
      expect(screen.getByTestId('music-review-ignore')).toHaveTextContent('Not the same')
    })

    it('removes copies from the main button and says a version differs from the menu', () => {
      const version = {
        group: { key: 'v#1', kind: 'version' as const, ids: ['1', '2'] },
        entries: [
          {
            id: '1',
            artist: 'Ann',
            title: 'Song',
            album: '',
            genre: '',
            albumArtist: '',
          },
          {
            id: '2',
            artist: 'Ann',
            title: 'Song',
            album: '',
            genre: '',
            albumArtist: '',
          },
        ],
        formats: {},
        locations: {},
      }
      render(<Panes review={review({ spelling: [], duplicates: [version] })} />)
      expect(screen.getByTestId('music-review-stage')).toHaveTextContent('Remove 1 copy')
      expect(screen.getByTestId('music-review-stage-fill')).not.toHaveAttribute('data-on')
      fireEvent.click(screen.getByTestId('music-review-more'))
      expect(screen.getByTestId('music-review-ignore')).toHaveTextContent('They differ')
    })
  })

  describe('spelling detail', () => {
    const dirty = {
      ...group,
      key: 'artist||invisible|djlara',
      kind: 'invisible' as const,
      variants: [{ value: ' DJ  Lara\u200B', ids: ['A'] }],
      suggested: 'DJ Lara',
    }

    // An invisible character or a stray space reads as nothing on screen; without a mark
    // the user is asked to choose between two values that look identical.
    it('marks invisible characters and extra spaces and offers the clean value', () => {
      render(
        <Panes
          review={review({ spelling: [{ ...dirty, parts: [dirty] }], choice: () => 'DJ Lara' })}
        />,
      )
      const options = screen.getAllByTestId('music-review-option')
      expect(options.map((o) => o.textContent)).toEqual([
        expect.stringContaining('␣DJ␣␣Lara·'),
        expect.stringContaining('DJ Lara'),
      ])
      expect(within(options[1]).getByRole('radio')).toBeChecked()
      expect(detail()).toHaveTextContent('· is an invisible character and ␣ a space too many')
    })

    it('explains no marks when the group shows none', () => {
      render(<Panes review={review()} />)
      expect(detail()).not.toHaveTextContent('invisible character')
      expect(detail()).not.toHaveTextContent('␣')
    })

    it('checks nothing on a tie and says so', () => {
      render(<Panes review={review({ choice: () => null })} />)
      for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked()
      expect(detail()).toHaveTextContent('Tied. Pick the one to keep.')
    })

    // The user should see every write before staging it, and which libraries follow it,
    // since only the ones with sync on are touched.
    it('lists each track and field it would change and where the change goes', () => {
      const affected = vi.fn(() => [
        {
          id: 'A',
          title: 'Song A',
          field: 'artist' as const,
          from: 'Dj Lara',
          to: 'DJ Lara',
        },
        {
          id: 'A',
          title: 'Song A',
          field: 'albumArtist' as const,
          from: 'Dj Lara',
          to: 'DJ Lara',
        },
        {
          id: 'C',
          title: 'Song C',
          field: 'artist' as const,
          from: 'Dj Lara ',
          to: 'DJ Lara',
        },
      ])
      render(
        <Panes
          review={review({ affected })}
          sync={{ rekordbox: true, engine: false, traktor: true, serato: false, virtualdj: false }}
        />,
      )
      expect(affected).toHaveBeenCalledWith(group.key)
      const rowsOf = screen.getAllByTestId('music-review-affected')
      expect(rowsOf).toHaveLength(3)
      expect(rowsOf[1]).toHaveTextContent('Song A')
      expect(rowsOf[1]).toHaveTextContent('Album artist')
      expect(rowsOf[2]).toHaveTextContent('Dj Lara␣')
      expect(detail()).toHaveTextContent('Libraries only change if they still hold the old value.')
      for (const row of rowsOf) {
        expect(row).toHaveTextContent('Music')
        expect(row).toHaveTextContent('File')
        expect(row).toHaveTextContent('rekordbox')
        expect(row).toHaveTextContent('Traktor')
        expect(row).not.toHaveTextContent('Engine DJ')
      }
    })

    it("copies each affected row's own title verbatim", () => {
      const api = stubApi({ copyText: vi.fn(async () => {}) })
      ;(window as unknown as { api: Api }).api = api
      const affected = () => [
        { id: 'A', title: 'Song A', field: 'artist' as const, from: 'Dj Lara', to: 'DJ Lara' },
        { id: 'B', title: 'Song B (Mix) ', field: 'artist' as const, from: 'Dj Ter', to: 'DJ Ter' },
      ]
      render(
        <Panes
          review={review({ affected })}
          sync={{
            rekordbox: false,
            engine: false,
            traktor: false,
            serato: false,
            virtualdj: false,
          }}
        />,
      )
      const [first, second] = screen.getAllByTestId('music-review-affected')
      fireEvent.click(within(first).getByTestId('music-review-affected-copy-title'))
      expect(api.copyText).toHaveBeenCalledWith('Song A')
      fireEvent.click(within(second).getByTestId('music-review-affected-copy-title'))
      expect(api.copyText).toHaveBeenLastCalledWith('Song B (Mix) ')
    })

    it('highlights only the part of a credit that changes, in both columns', () => {
      const affected = () => [
        {
          id: 'A',
          title: 'Song A',
          field: 'artist' as const,
          from: 'Cultura Arcade & Dj Napo feat. Galaxiah',
          to: 'Cultura Arcade & DJ Napo feat. Galaxiah',
        },
      ]
      render(
        <Panes
          review={review({ affected })}
          sync={{
            rekordbox: false,
            engine: false,
            traktor: false,
            serato: false,
            virtualdj: false,
          }}
        />,
      )
      expect(screen.getByTestId('music-review-diff-from')).toHaveTextContent(/^j$/)
      expect(screen.getByTestId('music-review-diff-to')).toHaveTextContent(/^J$/)
      expect(screen.getByTestId('music-review-affected')).toHaveTextContent(
        'Cultura Arcade & Dj Napo feat. Galaxiah',
      )
    })

    it('keeps a decomposed accent with its letter when highlighting what changes', () => {
      const affected = () => [
        {
          id: 'A',
          title: 'Song A',
          field: 'artist' as const,
          from: 'Cafe\u0301 Del Mar',
          to: 'Cafe\u0300 Del Mar',
        },
      ]
      render(
        <Panes
          review={review({ affected })}
          sync={{
            rekordbox: false,
            engine: false,
            traktor: false,
            serato: false,
            virtualdj: false,
          }}
        />,
      )
      expect(screen.getByTestId('music-review-diff-from')).toHaveTextContent(/^e\u0301$/)
      expect(screen.getByTestId('music-review-diff-to')).toHaveTextContent(/^e\u0300$/)
    })
  })

  describe('duplicate detail', () => {
    const copy = (id: string, extra = {}) => ({
      id,
      artist: 'Ann',
      title: 'Song',
      albumArtist: '',
      album: 'First',
      genre: 'House',
      durationSec: 200,
      ...extra,
    })
    const card = (locations: Record<string, string>) => ({
      group: { key: 'k#1', kind: 'duplicate' as const, ids: ['1', '2'] },
      entries: [copy('1'), copy('2', { album: 'Second' })],
      formats: Object.fromEntries(
        Object.entries(locations).map(([id, path]) => [id, path ? 'AIFF' : '']),
      ),
      locations,
    })
    const dupReview = (locations: Record<string, string>, keep = '2') =>
      review({ spelling: [], duplicates: [card(locations)], choice: () => keep })
    const setApi = (over: Partial<Api> = {}) => {
      const api = stubApi(over)
      ;(window as unknown as { api: Api }).api = api
      return api
    }

    beforeEach(() => setApi())

    // The screenshot showed "Kept" on both cards, so nothing said which one goes.
    it('labels the copy that stays and the one that goes', () => {
      render(<Panes review={dupReview({ '1': '/a/1.aiff', '2': '/a/2.aiff' })} />)
      const roles = screen.getAllByTestId('music-review-copy-role').map((r) => r.textContent)
      expect(roles).toEqual(['Removed', 'Kept'])
    })

    // Two titles the audio joined: "Removed" on both would be false, and so would a guess.
    it('labels no copy and removes none until the user picks one', () => {
      const pair = card({ '1': '/a/1.aiff', '2': '/a/2.aiff' })
      const joined = { ...pair, group: { ...pair.group, byAudio: true as const } }
      render(<Panes review={review({ spelling: [], duplicates: [joined], choice: () => null })} />)
      const roles = screen.getAllByTestId('music-review-copy-role').map((r) => r.textContent)
      expect(roles).toEqual(['', ''])
      expect(screen.getByTestId('music-review-pick-copy')).toBeVisible()
      expect(screen.getByTestId('music-review-stage')).toBeDisabled()
    })

    // Two Music entries on one file: removing one leaves the audio where it is.
    it('says when both copies are the same file', () => {
      render(
        <Panes review={dupReview({ '1': '/Music/Ann/Song.aiff', '2': '/music/ann/song.aiff' })} />,
      )
      expect(screen.getAllByTestId('music-review-same-file')).toHaveLength(2)
      expect(screen.getAllByTestId('music-review-same-file')[0]).toHaveTextContent('Same file')
    })

    it('says nothing about the file when the copies have different files', () => {
      render(<Panes review={dupReview({ '1': '/a/1.aiff', '2': '/a/2.aiff' })} />)
      expect(screen.queryByTestId('music-review-same-file')).toBeNull()
    })

    it('shows what each DJ library holds for each copy and warns that cues do not move', async () => {
      const libraryCopyInfo = vi.fn<Api['libraryCopyInfo']>().mockResolvedValue({
        '/a/1.aiff': { rekordbox: { cues: 11, playlists: 4 }, traktor: null },
        '/a/2.aiff': {
          rekordbox: { cues: 1, playlists: 1 },
          traktor: { cues: 0, playlists: 2 },
          engine: { playlists: 2 },
        },
      })
      setApi({ libraryCopyInfo })
      render(<Panes review={dupReview({ '1': '/a/1.aiff', '2': '/a/2.aiff' })} />)
      const [first, second] = screen.getAllByTestId('music-review-copy')
      await within(first).findAllByTestId('music-review-copy-library')
      expect(libraryCopyInfo).toHaveBeenCalledWith(['/a/1.aiff', '/a/2.aiff'])
      expect(
        within(first)
          .getAllByTestId('music-review-copy-library')
          .map((l) => l.textContent),
      ).toEqual(['rekordbox · 11 cues · 4 playlists', 'Not in Traktor'])
      expect(
        within(second)
          .getAllByTestId('music-review-copy-library')
          .map((l) => l.textContent),
      ).toEqual([
        'rekordbox · 1 cue · 1 playlist',
        'Engine DJ · 2 playlists',
        'Traktor · 0 cues · 2 playlists',
      ])
      expect(screen.getByTestId('music-review-cues-note')).toHaveTextContent(
        "The removed copy's cues don't move to the one that stays.",
      )
    })

    it('leaves out the cues note when no library has both copies', async () => {
      setApi({
        libraryCopyInfo: vi.fn<Api['libraryCopyInfo']>().mockResolvedValue({
          '/a/1.aiff': { rekordbox: { cues: 3, playlists: 1 } },
          '/a/2.aiff': { rekordbox: null },
        }),
      })
      render(<Panes review={dupReview({ '1': '/a/1.aiff', '2': '/a/2.aiff' })} />)
      await screen.findByText('Not in rekordbox')
      expect(screen.queryByTestId('music-review-cues-note')).toBeNull()
    })

    // «0 cues» on both copies and a warning about their cues contradict each other.
    it('leaves out the cues note when no copy has a cue to lose', async () => {
      setApi({
        libraryCopyInfo: vi.fn<Api['libraryCopyInfo']>().mockResolvedValue({
          '/a/1.aiff': { traktor: { cues: 0, playlists: 1 } },
          '/a/2.aiff': { traktor: { cues: 0, playlists: 1 } },
        }),
      })
      render(<Panes review={dupReview({ '1': '/a/1.aiff', '2': '/a/2.aiff' })} />)
      expect(await screen.findAllByText('Traktor · 0 cues · 1 playlist')).toHaveLength(2)
      expect(screen.queryByTestId('music-review-cues-note')).toBeNull()
    })

    // Two Music entries on one file are one track in the library: no cues are lost.
    it('leaves out the cues note when both copies are the same file', async () => {
      setApi({
        libraryCopyInfo: vi.fn<Api['libraryCopyInfo']>().mockResolvedValue({
          '/a/same.aiff': { rekordbox: { cues: 3, playlists: 1 } },
        }),
      })
      render(<Panes review={dupReview({ '1': '/a/same.aiff', '2': '/a/same.aiff' })} />)
      await screen.findAllByText('rekordbox · 3 cues · 1 playlist')
      expect(screen.queryByTestId('music-review-cues-note')).toBeNull()
    })

    // Serato keeps stars only on the copy it lists, and they do not move to the one that stays.
    it('warns that Serato loses the stars when Serato lists some copies of a group but not all', async () => {
      setApi({
        libraryCopyInfo: vi.fn<Api['libraryCopyInfo']>().mockResolvedValue({
          '/a/1.aiff': { serato: { playlists: 2 } },
          '/a/2.aiff': { serato: null },
        }),
      })
      render(<Panes review={dupReview({ '1': '/a/1.aiff', '2': '/a/2.aiff' })} />)
      expect(await screen.findByTestId('music-review-serato-stars-note')).toHaveTextContent(
        'If the copy that stays is not in Serato, Serato loses its stars.',
      )
    })

    it('says nothing about stars when Serato lists every copy or none', async () => {
      const libraryCopyInfo = vi
        .fn<Api['libraryCopyInfo']>()
        .mockResolvedValueOnce({
          '/a/1.aiff': { serato: { playlists: 1 } },
          '/a/2.aiff': { serato: { playlists: 0 } },
        })
        .mockResolvedValue({ '/a/3.aiff': { serato: null }, '/a/4.aiff': { serato: null } })
      setApi({ libraryCopyInfo })
      const { unmount } = render(
        <Panes review={dupReview({ '1': '/a/1.aiff', '2': '/a/2.aiff' })} />,
      )
      await screen.findAllByText(/^Serato/)
      expect(screen.queryByTestId('music-review-serato-stars-note')).toBeNull()
      unmount()
      render(<Panes review={dupReview({ '1': '/a/3.aiff', '2': '/a/4.aiff' })} />)
      await screen.findAllByText('Not in Serato')
      expect(screen.queryByTestId('music-review-serato-stars-note')).toBeNull()
    })

    it('shows no library line when the libraries cannot be read', async () => {
      const libraryCopyInfo = vi.fn<Api['libraryCopyInfo']>().mockRejectedValue(new Error('x'))
      setApi({ libraryCopyInfo })
      render(<Panes review={dupReview({ '1': '/a/1.aiff', '2': '/a/2.aiff' })} />)
      await vi.waitFor(() => expect(libraryCopyInfo).toHaveBeenCalled())
      expect(screen.queryByTestId('music-review-copy-library')).toBeNull()
    })

    // Keeping the copy without a file would leave the track with no audio in Music.
    it('does not let a copy without a file stay while another has one', () => {
      render(<Panes review={dupReview({ '1': '', '2': '/Music/Ann/Song.aiff' })} />)
      const [noFile, withFile] = screen.getAllByTestId('music-review-copy')
      expect(noFile).toHaveTextContent('No file')
      expect(within(noFile).getByRole('radio')).toBeDisabled()
      expect(within(withFile).getByRole('radio')).toBeEnabled()
      expect(within(withFile).getByRole('radio')).toBeChecked()
      expect(withFile).toHaveTextContent('Ann/Song.aiff')
      expect(withFile).not.toHaveTextContent('/Music/')
    })

    it('says a copy whose file could not be checked is unknown and holds the removal', () => {
      render(<Panes review={dupReview({ '2': '/Music/Ann/Song.aiff' })} />)
      const [unknown] = screen.getAllByTestId('music-review-copy')
      expect(unknown).not.toHaveTextContent('No file')
      expect(unknown).toHaveTextContent('File not checked')
      expect(within(unknown).getByRole('radio')).toBeEnabled()
      expect(screen.getByTestId('music-review-stage')).toBeDisabled()
    })

    it('names each copy radio by its format and file', () => {
      render(<Panes review={dupReview({ '1': '/a/x/1.aiff', '2': '' })} />)
      expect(screen.getByRole('radio', { name: 'Kept AIFF x/1.aiff' })).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: 'Kept No file' })).toBeInTheDocument()
    })

    it('lets any copy stay when none has a file', () => {
      render(<Panes review={dupReview({ '1': '', '2': '' }, '1')} />)
      for (const c of screen.getAllByTestId('music-review-copy'))
        expect(within(c).getByRole('radio')).toBeEnabled()
    })

    // What tells two copies apart is what the user weighs before removing one.
    it('marks the values that differ between copies', () => {
      render(<Panes review={dupReview({ '1': '/a/1.aiff', '2': '/a/2.aiff' })} />)
      const [first, second] = screen.getAllByTestId('music-review-copy')
      expect(within(first).getByText('First')).toHaveAttribute('data-differs', 'true')
      expect(within(second).getByText('Second')).toHaveAttribute('data-differs', 'true')
      expect(within(first).getByText('House')).not.toHaveAttribute('data-differs')
      expect(within(first).getByText('3:20')).not.toHaveAttribute('data-differs')
    })

    // The group header only names the first copy, so a title or artist that differs between
    // copies would go unseen without its own row.
    it('shows each copy its own title and artist and marks them when they differ', () => {
      const r = review({
        spelling: [],
        duplicates: [
          {
            ...card({ '1': '/a/1.aiff', '2': '/a/2.aiff' }),
            entries: [
              copy('1', { title: 'This Rap', artist: 'DJ Ter' }),
              copy('2', { title: 'This Rap (Original Mix)', artist: 'Dj Ter' }),
            ],
          },
        ],
        choice: () => '2',
      })
      render(<Panes review={r} />)
      const [first, second] = screen.getAllByTestId('music-review-copy')
      expect(within(first).getByText('This Rap')).toHaveAttribute('data-differs', 'true')
      expect(within(first).getByText('DJ Ter')).toHaveAttribute('data-differs', 'true')
      expect(within(second).getByText('This Rap (Original Mix)')).toHaveAttribute(
        'data-differs',
        'true',
      )
      expect(within(second).getByText('Dj Ter')).toHaveAttribute('data-differs', 'true')
    })

    // Pasting the exact title into Music or rekordbox search is how the user weighs the copies by hand.
    it("copies that copy's own title verbatim without changing the kept copy", () => {
      const api = setApi({ copyText: vi.fn(async () => {}) })
      const r = review({
        spelling: [],
        duplicates: [
          {
            ...card({ '1': '/a/1.aiff', '2': '/a/2.aiff' }),
            entries: [
              copy('1', { title: 'This Rap' }),
              copy('2', { title: 'This Rap (Original Mix) ' }),
            ],
          },
        ],
        choice: () => '2',
      })
      render(<Panes review={r} />)
      const [first] = screen.getAllByTestId('music-review-copy')
      fireEvent.click(within(first).getByTestId('music-review-copy-title'))
      expect(api.copyText).toHaveBeenCalledWith('This Rap')
      fireEvent.click(
        within(screen.getAllByTestId('music-review-copy')[1]).getByTestId(
          'music-review-copy-title',
        ),
      )
      expect(api.copyText).toHaveBeenLastCalledWith('This Rap (Original Mix) ')
      expect(r.choose).not.toHaveBeenCalled()
    })

    // The check says the title is on the clipboard; shown on a failed copy it would send the
    // user to paste nothing.
    it('confirms the copy only once the clipboard took the title', async () => {
      const failing = stubApi({ copyText: vi.fn(async () => Promise.reject(new Error('x'))) })
      ;(window as unknown as { api: Api }).api = failing
      const r = review({
        spelling: [],
        duplicates: [{ ...card({ '1': '/a/1.aiff', '2': '/a/2.aiff' }) }],
        choice: () => '2',
      })
      const { unmount } = render(<Panes review={r} />)
      const button = () =>
        within(screen.getAllByTestId('music-review-copy')[0]).getByTestId('music-review-copy-title')
      await act(async () => fireEvent.click(button()))
      expect(within(button()).queryByTestId('music-review-copied')).toBeNull()
      unmount()
      ;(window as unknown as { api: Api }).api = stubApi({ copyText: vi.fn(async () => {}) })
      render(<Panes review={r} />)
      await act(async () => fireEvent.click(button()))
      expect(within(button()).getByTestId('music-review-copied')).toBeInTheDocument()
    })

    // The date added is what tells an old copy from a recent one when deciding which to remove.
    // Copies are added on different days by nature, so a differing date is no warning.
    it('shows when each copy was added, without marking the dates as a difference', () => {
      const r = review({
        spelling: [],
        duplicates: [
          {
            ...card({ '1': '/a/1.aiff', '2': '/a/2.aiff' }),
            entries: [
              copy('1', { dateAdded: new Date(2024, 9, 24, 12).toISOString() }),
              copy('2', { dateAdded: new Date(2026, 8, 25, 12).toISOString() }),
            ],
          },
        ],
        choice: () => '2',
      })
      render(<Panes review={r} />)
      const [first, second] = screen.getAllByTestId('music-review-copy')
      expect(within(first).getByText('Added')).toBeInTheDocument()
      expect(within(first).getByText('Oct 24, 2024')).not.toHaveAttribute('data-differs')
      expect(within(second).getByText('Sep 25, 2026')).not.toHaveAttribute('data-differs')
    })

    it('keeps a copy on its radio and stages the removal', () => {
      const r = dupReview({ '1': '/a/1.aiff', '2': '/a/2.aiff' })
      render(<Panes review={r} />)
      fireEvent.click(within(screen.getAllByTestId('music-review-copy')[0]).getByRole('radio'))
      expect(r.choose).toHaveBeenCalledWith('k#1', '1')
      fireEvent.click(screen.getByTestId('music-review-stage'))
      expect(r.toggleStaged).toHaveBeenCalledWith('k#1')
      expect(screen.getByTestId('music-review-stage')).toHaveTextContent('✓ To apply · Discard')
    })
  })
})

describe('list review', () => {
  const listReview = (over: Partial<Review> = {}) => review({ kind: 'list', ...over })
  const columnProps = {
    visible: { spelling: [], duplicates: [], damage: [], incomplete: [] },
    selectedKey: null,
    onSelect: vi.fn(),
    onClose: vi.fn(),
    search: '',
    onSearch: vi.fn(),
    sort: 'default' as ReviewSort,
    onSort: vi.fn(),
    confirming: false,
    onConfirming: vi.fn(),
  }

  // The list review leaves out the rows it could not read; without saying so the user
  // would take the count for the whole list.
  it('says how many list tracks it covers, how many it left out and that Music went unasked', () => {
    render(
      <MusicReview review={listReview({ skipped: 4, musicConsulted: false })} {...columnProps} />,
    )
    expect(screen.getByTestId('list-review-scope')).toHaveTextContent(
      '3 tracks in the list · 4 not read yet, left out · Apple Music was not checked because it is closed.',
    )
  })

  it('says only the list count when every row was read and Music answered', () => {
    render(
      <MusicReview review={listReview({ reviewed: 1, musicConsulted: true })} {...columnProps} />,
    )
    expect(screen.getByTestId('list-review-scope')).toHaveTextContent(/^1 track in the list$/)
  })

  it('has no scope line in the Music review', () => {
    render(<MusicReview review={review()} {...columnProps} />)
    expect(screen.queryByTestId('list-review-scope')).toBeNull()
  })

  it('names the list, not the Music library, while loading, when empty and on error', () => {
    const { rerender } = render(
      <MusicReview review={listReview({ status: 'loading' })} {...columnProps} />,
    )
    expect(screen.getByTestId('music-review-loading')).toHaveTextContent('Reading the list…')
    rerender(<MusicReview review={listReview({ status: 'empty' })} {...columnProps} />)
    expect(screen.getByTestId('music-review-empty')).toHaveTextContent(
      'No track in the list has its tags read.',
    )
    rerender(<MusicReview review={listReview({ status: 'error' })} {...columnProps} />)
    expect(screen.getByTestId('music-review-error')).toHaveTextContent(
      "Couldn't prepare the list review.",
    )
  })

  describe('while a run goes', () => {
    const action = (phase: Review['phase']) =>
      render(
        <MusicReviewAction
          review={listReview({ status: 'applying', progress: { done: 0, total: 3 }, phase })}
          busy={false}
          onConfirm={vi.fn()}
        />,
      )

    it('names the steps after the files and the list', () => {
      const label = (phase: Review['phase']) => {
        const { unmount } = action(phase)
        const text = screen.getByTestId('music-review-apply-label').textContent
        unmount()
        return text
      }
      expect(label({ name: 'writing', current: 1, total: 3 })).toBe('Writing files 1 of 3')
      expect(label({ name: 'verifying' })).toBe('Checking the list')
      expect(label({ name: 'checking-music' })).toBe('Checking Apple Music')
    })

    // Main reads every Music location in one call that cannot be interrupted; a Stop there
    // would promise what it cannot do.
    it('offers no Stop while Apple Music is checked', () => {
      action({ name: 'checking-music' })
      const button = screen.getByTestId('music-review-apply')
      expect(button).toBeDisabled()
      expect(button).not.toHaveAccessibleName('Stop')
    })

    // Nothing is written yet, and the wait can be long: here Stop can keep its word.
    it('offers Stop while an apply still waits for Apple Music to answer', () => {
      action({ name: 'checking-music', waiting: true })
      const button = screen.getByTestId('music-review-apply')
      expect(button).toBeEnabled()
      expect(button).toHaveAccessibleName('Stop')
    })

    // The list removes every copy in one call to main, Music deletions included; a Stop
    // there would promise to halt what is already permanent, and "1 of 3" would never move.
    it('offers no Stop and no count while the list removes its copies', () => {
      action({ name: 'duplicates', current: 1, total: 3 })
      const button = screen.getByTestId('music-review-apply')
      expect(button).toBeDisabled()
      expect(button).not.toHaveAccessibleName('Stop')
      expect(screen.getByTestId('music-review-apply-label')).toHaveTextContent(
        /^Removing duplicates$/,
      )
    })
  })

  it('says before applying what happens to the list copies, Music included', () => {
    render(
      <MusicReview
        review={listReview({
          summary: { tracks: 0, byField: {}, duplicates: 1, damage: {} },
          musicConsulted: true,
        })}
        {...columnProps}
        confirming
      />,
    )
    const sheet = screen.getByTestId('music-review-confirm')
    expect(sheet).toHaveTextContent('Copies removed')
    expect(sheet).toHaveTextContent(
      'Their playlists in your DJ programs move to the copy you keep, and if it is in Apple Music it leaves Music.',
    )
    expect(sheet).toHaveTextContent(
      'Their files go to the Trash, except those a DJ program or Apple Music still uses.',
    )
    expect(sheet).not.toHaveTextContent('Copies removed from Apple Music')
  })

  it('leaves Apple Music out of what happens to the copies where there is no Music', () => {
    render(
      <MusicReview
        review={listReview({ summary: { tracks: 0, byField: {}, duplicates: 1, damage: {} } })}
        {...columnProps}
        confirming
      />,
    )
    const sheet = screen.getByTestId('music-review-confirm')
    expect(sheet).toHaveTextContent(
      'Their playlists in your DJ programs move to the copy you keep.',
    )
    expect(sheet).toHaveTextContent(
      'Their files go to the Trash, except those a DJ program still uses.',
    )
    expect(sheet).not.toHaveTextContent('Apple Music')
  })

  // With Music left unasked at load, removing opens it and reads every file it holds,
  // which takes a while on a large library; Apply should not look frozen.
  it('says the removal will open Apple Music to check when the load did not ask it', () => {
    const summary = { tracks: 0, byField: {}, duplicates: 1, damage: {} }
    const { unmount } = render(
      <MusicReview
        review={listReview({ summary, musicConsulted: false })}
        {...columnProps}
        confirming
      />,
    )
    expect(screen.getByTestId('music-review-confirm-music-check')).toHaveTextContent(
      'Removing will open Apple Music to check its files, and it may take a while.',
    )
    unmount()
    render(
      <MusicReview
        review={listReview({ summary, musicConsulted: true })}
        {...columnProps}
        confirming
      />,
    )
    expect(screen.queryByTestId('music-review-confirm-music-check')).toBeNull()
  })

  // No answer yet is not «there is no Music here»: the removal will still reach it.
  it('keeps Music in the confirmation while it has not answered', () => {
    const summary = { tracks: 0, byField: {}, duplicates: 1, damage: {} }
    render(
      <MusicReview
        review={listReview({ summary, musicPending: true })}
        {...columnProps}
        confirming
      />,
    )
    expect(screen.getByTestId('music-review-confirm')).toHaveTextContent('Apple Music')
    expect(screen.getByTestId('list-review-music-pending')).toHaveTextContent(
      'Checking Apple Music…',
    )
  })

  it('shows Music in the affected rows only for files Music holds', () => {
    const affected = () => [
      { id: '/m/a.aiff', title: 'A', field: 'artist' as const, from: 'Dj Lara', to: 'DJ Lara' },
      { id: '/m/b.aiff', title: 'B', field: 'artist' as const, from: 'Dj Lara', to: 'DJ Lara' },
    ]
    render(
      <MusicReviewDetail
        review={listReview({ affected, inMusic: (id) => id === '/m/a.aiff' })}
        selectedKey={group.key}
        sync={NO_SYNC}
        onClose={vi.fn()}
        onOpenTrack={vi.fn()}
      />,
    )
    const [a, b] = screen.getAllByTestId('music-review-affected')
    expect(within(a).getByTestId('music-review-where-music')).toHaveTextContent('Apple Music')
    expect(within(a).getByTestId('music-review-where-file')).toHaveTextContent('File')
    expect(within(b).queryByTestId('music-review-where-music')).toBeNull()
    expect(within(b).getByTestId('music-review-where-file')).toHaveTextContent('File')
  })

  it('keeps Music first in the Music review affected rows', () => {
    render(
      <MusicReviewDetail
        review={review({
          affected: () => [
            { id: 'A', title: 'A', field: 'artist' as const, from: 'Dj Lara', to: 'DJ Lara' },
          ],
        })}
        selectedKey={group.key}
        sync={NO_SYNC}
        onClose={vi.fn()}
        onOpenTrack={vi.fn()}
      />,
    )
    const row = screen.getByTestId('music-review-affected')
    expect(within(row).getByTestId('music-review-where-music')).toHaveTextContent(/^Music$/)
    expect(within(row).getByTestId('music-review-where-file')).toBeInTheDocument()
  })

  describe('copies', () => {
    const entry = (id: string, album: string, extra = {}) => ({
      id,
      artist: 'DJ Ter',
      title: 'This Rap',
      albumArtist: '',
      album,
      genre: '',
      durationSec: 351,
      ...extra,
    })
    const added = new Date(2025, 8, 25, 12).toISOString()
    const card = {
      group: { key: 'k#1', kind: 'duplicate' as const, ids: ['/m/a.aiff', '/m/b.aiff'] },
      entries: [
        entry('/m/a.aiff', 'This Rap', { dateAdded: added }),
        entry('/m/b.aiff', 'Legacy Vol. 2'),
      ],
      formats: { '/m/a.aiff': 'AIFF', '/m/b.aiff': 'AIFF' },
      locations: { '/m/a.aiff': '/m/a.aiff', '/m/b.aiff': '/m/b.aiff' },
    }
    const spectrum = { cutoffHz: 16000, sampleRateHz: 44100, processed: false, hasKnee: true }
    const facts = (id: string) =>
      (id === '/m/b.aiff' ? { inputPath: id, spectrum } : { inputPath: id }) as never

    beforeEach(() => {
      ;(window as unknown as { api: Api }).api = stubApi({
        properties: vi.fn(async (path: string) => ({
          sizeBytes: path === '/m/a.aiff' ? 59_000_000 : 61_000_000,
        })) as never,
      })
    })

    const renderCopies = () =>
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MusicReviewDetail
            review={listReview({
              spelling: [],
              duplicates: [card],
              choice: () => '/m/a.aiff',
              facts,
              inMusic: (id) => id === '/m/a.aiff',
            })}
            selectedKey="k#1"
            sync={NO_SYNC}
            onClose={vi.fn()}
            onOpenTrack={vi.fn()}
          />
        </QueryClientProvider>,
      )

    // Which copy to keep is a quality call; the list already measured some of them, and a
    // copy nobody analyzed must say so rather than look clean.
    it('shows each copy quality, size and whether Music holds it', async () => {
      renderCopies()
      const [a, b] = screen.getAllByTestId('music-review-copy')
      expect(within(a).getByTestId('list-review-copy-quality')).toHaveTextContent('Not analyzed')
      expect(within(b).getByTestId('list-review-copy-quality')).toHaveTextContent(
        'Lossy source · 16.0 kHz',
      )
      expect(within(a).getByText('Quality')).toBeInTheDocument()
      expect(await within(a).findByText('56.3 MB')).toHaveAttribute(
        'data-testid',
        'list-review-copy-size',
      )
      expect(within(a).getByText('Size')).toBeInTheDocument()
      expect(within(a).getByTestId('list-review-copy-music')).toHaveTextContent('Apple Music')
      expect(within(b).queryByTestId('list-review-copy-music')).toBeNull()
    })

    // The removed copy's card stays up under the done sheet while its row leaves the list and
    // its cached size is evicted: probed again, the file in the Trash logged a failure.
    it('never probes the size of a copy whose row has left the list', async () => {
      const client = createQueryClient()
      render(
        <QueryClientProvider client={client}>
          <MusicReviewDetail
            review={listReview({
              spelling: [],
              duplicates: [card],
              choice: () => '/m/a.aiff',
              facts: (id: string) => (id === '/m/b.aiff' ? undefined : facts(id)),
            })}
            selectedKey="k#1"
            sync={NO_SYNC}
            onClose={vi.fn()}
            onOpenTrack={vi.fn()}
          />
        </QueryClientProvider>,
      )
      const [a] = screen.getAllByTestId('music-review-copy')
      expect(await within(a).findByText('56.3 MB')).toBeInTheDocument()
      expect(window.api.properties).not.toHaveBeenCalledWith('/m/b.aiff')
    })

    // The date added is Music's; a copy outside Music has none, and a file date would lie.
    it('shows when Music added a copy, and nothing for a copy outside Music', () => {
      renderCopies()
      const [a, b] = screen.getAllByTestId('music-review-copy')
      expect(within(a).getByText('Added')).toBeInTheDocument()
      expect(within(a).getByText('Sep 25, 2025')).toBeInTheDocument()
      expect(within(b).queryByText('Added')).toBeNull()
    })
  })

  describe('done sheet', () => {
    const dest = (id: string) => screen.queryByTestId(`music-review-done-dest-${id}`)
    const detailOf = (id: string) =>
      within(dest(id) as HTMLElement).getByTestId('music-review-done-dest-detail').textContent
    const outcome = (
      id: string,
      file: ReviewRun['outcomes'][number]['file'],
      music: ReviewRun['outcomes'][number]['music'][number],
      extra = {},
    ) => ({
      id,
      path: id,
      fixes: [{ id, field: 'artist' as const, from: 'Dj Lara', to: 'DJ Lara' }],
      music: [music],
      file,
      written: file === 'written' ? ['artist' as const] : [],
      ...(file === 'written' ? { backupId: `b-${id}` } : {}),
      ...extra,
    })
    const gone = (from: string, extra = {}) => ({
      from,
      fileTrashed: false,
      keptForLibrary: false,
      ...extra,
    })
    const show = (lastRun: ReviewRun) =>
      render(<MusicReview review={listReview({ status: 'done', lastRun })} {...columnProps} />)

    it('counts written files and trashed copies, and says what Music kept as it was', () => {
      show(
        run({
          outcomes: [
            outcome('/m/a.aiff', 'written', 'set', { musicId: 'A1' }),
            outcome('/m/b.aiff', 'written', 'mismatch', { musicId: 'B1' }),
            outcome('/m/c.aiff', 'unchanged', 'none'),
          ],
          replaced: [
            gone('/m/d.aiff', { music: 'removed', fileTrashed: true, musicPlaylists: 2 }),
            gone('/m/e.aiff', { music: 'kept-no-entry', keptForMusic: true }),
          ],
        }),
      )
      expect(screen.getByTestId('music-review-done-title')).toHaveTextContent('List reviewed')
      expect(screen.getByTestId('music-review-done-badge')).toHaveAttribute('data-tone', 'good')
      expect(screen.getByTestId('music-review-done-stat-corrected')).toHaveTextContent('2')
      expect(screen.getByTestId('music-review-done-stat-removed')).toHaveTextContent('1')
      expect(detailOf('files')).toBe(
        '2 written · 2 with a backup · 1 file no longer said what was read and was left alone',
      )
      expect(detailOf('music')).toBe(
        '1 track · 1 copy left Apple Music · 2 playlists moved to the kept copies · 1 Apple Music entry said something else and was left as it was',
      )
      expect(detailOf('trash')).toBe(
        '1 file · 1 file stays on disk because Apple Music still uses it',
      )
      expect(screen.getByTestId('music-review-done')).not.toHaveTextContent('could not be changed')
    })

    it('leaves Apple Music out when no track of the run was in Music', () => {
      show(
        run({
          outcomes: [outcome('/m/a.aiff', 'written', 'none')],
          replaced: [gone('/m/d.aiff', { music: 'none', fileTrashed: true })],
        }),
      )
      expect(dest('music')).toBeNull()
      expect(dest('files')).toBeInTheDocument()
    })

    // A copy whose Music entry left while another entry keeps the file is half removed;
    // both halves must show.
    it('says when an entry left Music but its file stayed for another entry', () => {
      show(
        run({
          replaced: [
            gone('/m/d.aiff', { music: 'held', musicEntryRemoved: true, keptForMusic: true }),
            gone('/m/e.aiff', { music: 'held', keptForMusic: true }),
          ],
        }),
      )
      expect(detailOf('music')).toBe('1 copy left Apple Music')
      expect(detailOf('trash')).toBe(
        '1 file stays on disk because Apple Music still uses it · 1 entry left Apple Music, but its file stays because another entry still uses it',
      )
      expect(screen.queryByTestId('music-review-done-stat-removed')).toBeNull()
    })

    // An unreadable Music refused nothing; "could not leave Apple Music" sent the user to
    // look for an entry that was never touched.
    it('says Apple Music could not be checked for a copy kept for that reason', () => {
      show(run({ replaced: [gone('/m/c.aiff', { music: 'unchecked', keptForMusic: true })] }))
      expect(warnings()).toEqual(["1 copy stays on disk because Apple Music couldn't be checked"])
      expect(dest('music')).toHaveAttribute('data-state', 'warn')
      expect(detailOf('music')).toBe('1 not checked')
    })

    it('warns about every copy that could not be removed, each for its reason', () => {
      show(
        run({
          replaced: [
            gone('/m/a.aiff', { keptShared: true }),
            gone('/m/c.aiff', { music: 'mismatch', keptForMusic: true }),
            gone('/m/d.aiff', { music: 'failed', keptForMusic: true, musicPlaylists: 1 }),
            gone('/m/e.aiff', { music: 'removed', trashFailed: true }),
          ],
        }),
      )
      expect(screen.getByTestId('music-review-done-badge')).toHaveAttribute('data-tone', 'warn')
      expect(warnings()).toEqual([
        '1 copy was left alone because it may share its audio with the copy you keep',
        '2 copies could not leave Apple Music, so their files stay on disk',
        '1 file could not go to the Trash',
      ])
      expect(dest('music')).toHaveAttribute('data-state', 'warn')
      expect(detailOf('music')).toBe(
        '1 copy left Apple Music · 1 playlist moved to the kept copy · 2 not changed',
      )
      expect(dest('trash')).toBeNull()
    })

    it('counts a file that failed or went missing as not changed', () => {
      show(
        run({
          outcomes: [
            outcome('/m/a.aiff', 'failed', 'none'),
            outcome('/m/b.aiff', 'missing', 'none'),
            outcome('/m/c.aiff', 'written', 'failed', { musicId: 'C1' }),
          ],
        }),
      )
      expect(warnings()).toEqual(['3 could not be changed'])
      expect(detailOf('files')).toBe('1 written · 1 with a backup · 2 failed')
      expect(detailOf('music')).toBe('1 not changed')
    })

    it('says the files refused the batch, not Apple Music', () => {
      show(run({ applyError: 'boom' }))
      expect(warnings()).toEqual(["Couldn't write to the files."])
      expect(dest('files')).toHaveAttribute('data-state', 'warn')
      expect(detailOf('files')).toBe('not applied')
      expect(dest('music')).toBeNull()
    })

    it('says a DJ library left out keeps the copies on disk', () => {
      render(
        <MusicReview
          review={listReview({
            status: 'done',
            lastRun: run({
              replaced: [gone('/m/a.aiff', { rekordbox: 'skipped', keptForLibrary: true })],
            }),
            libraries: status(),
          })}
          {...columnProps}
        />,
      )
      expect(warnings()).toEqual([
        'rekordbox was not updated because it was open or could not be read. The copies are still on disk.',
      ])
    })

    const subtitle = () => screen.getByTestId('music-review-done-subtitle')
    const withLibraries = (lastRun: ReviewRun) =>
      render(
        <MusicReview
          review={listReview({ status: 'done', lastRun, libraries: status() })}
          {...columnProps}
        />,
      )

    // A list fix reaches the libraries from the file, Music or not: each synced library
    // says what it got, as in the Music review.
    it('gives a row to every synced library the change reached or missed', () => {
      withLibraries(
        run({
          outcomes: [outcome('/m/a.aiff', 'written', 'none')],
          librarySync: 'ok',
          tagSync: {
            rekordbox: { outcome: 'updated', count: 1 },
            engine: { outcome: 'nothing' },
            traktor: { outcome: 'open' },
            serato: { outcome: 'nothing' },
            virtualdj: { outcome: 'nothing' },
          },
        }),
      )
      expect(detailOf('rekordbox')).toBe('1 track updated')
      expect(screen.queryByTestId('music-review-done-dest-engine')).toBeNull()
      expect(dest('traktor')).toHaveAttribute('data-state', 'warn')
      expect(warnings()).toEqual(["Traktor wasn't updated because it was open."])
      expect(subtitle()).toHaveTextContent(
        'The files are done, but not every library got the changes.',
      )
    })

    it('keeps the full promise when every file and library got the change', () => {
      withLibraries(
        run({
          outcomes: [outcome('/m/a.aiff', 'written', 'none')],
          librarySync: 'ok',
          tagSync: {
            rekordbox: { outcome: 'updated', count: 1 },
            engine: { outcome: 'updated', count: 1 },
            traktor: { outcome: 'updated', count: 1 },
            serato: { outcome: 'nothing' },
            virtualdj: { outcome: 'nothing' },
          },
        }),
      )
      expect(subtitle()).toHaveTextContent('The changes are already in your files and libraries.')
    })

    // With every DJ sync off, the files are all that changed.
    it('names only the files when nothing else received the change', () => {
      show(run({ outcomes: [outcome('/m/a.aiff', 'written', 'none')] }))
      expect(subtitle()).toHaveTextContent('The changes are already in your files.')
      expect(subtitle()).not.toHaveTextContent('libraries')
    })

    it('names Music beside the files when Music took the fix too', () => {
      show(run({ outcomes: [outcome('/m/a.aiff', 'written', 'set', { musicId: 'A1' })] }))
      expect(subtitle()).toHaveTextContent(
        'The changes are already in your files and in Apple Music.',
      )
    })

    // A run where Music could not be checked removed nothing and fixed nothing; a green
    // check over "the changes are already in your files" told the user the opposite.
    it('says nothing changed, with the warning badge, when a run applied nothing and warned', () => {
      show(run({ replaced: [gone('/m/b.aiff', { keptShared: true })] }))
      expect(screen.getByTestId('music-review-done-title')).toHaveTextContent('Nothing changed')
      expect(subtitle()).toHaveTextContent('No track or copy was changed.')
      expect(screen.getByTestId('music-review-done-badge')).toHaveAttribute('data-tone', 'warn')
      expect(screen.getByTestId('music-review-done-badge')).not.toHaveTextContent('✓')
      expect(warnings()).toHaveLength(1)
    })

    it('says nothing changed with a neutral badge when a run applied nothing and did not warn', () => {
      show(run({ replaced: [gone('/m/b.aiff', { keptForLibrary: true })] }))
      expect(screen.getByTestId('music-review-done-title')).toHaveTextContent('Nothing changed')
      expect(subtitle()).toHaveTextContent('No track or copy was changed.')
      expect(screen.getByTestId('music-review-done-badge')).toHaveAttribute('data-tone', 'neutral')
      expect(screen.getByTestId('music-review-done-badge')).not.toHaveTextContent('✓')
    })

    // A file the guard left alone got nothing, in the file or anywhere else: promising the
    // files and libraries would hide it.
    it('says which files were left alone instead of promising the files', () => {
      withLibraries(
        run({
          outcomes: [
            outcome('/m/a.aiff', 'written', 'none'),
            outcome('/m/b.aiff', 'unchanged', 'none'),
          ],
          librarySync: 'ok',
          tagSync: {
            rekordbox: { outcome: 'updated', count: 1 },
            engine: { outcome: 'updated', count: 1 },
            traktor: { outcome: 'updated', count: 1 },
            serato: { outcome: 'nothing' },
            virtualdj: { outcome: 'nothing' },
          },
        }),
      )
      expect(subtitle()).toHaveTextContent(
        '1 file no longer said what was read and was left as it was.',
      )
    })
  })
})

describe('damage findings in the list review', () => {
  const finding = (path: string, over: Partial<DamageFinding> = {}): DamageFinding => ({
    id: `genre-number\0${path}`,
    kind: 'genre-number',
    path,
    certainty: 'sure',
    evidence: [],
    before: { key: 'damage.value.text', params: { value: '(35) Deep House' } },
    options: ['House; Deep House'],
    repair: { target: 'genre', path, from: '(35) Deep House', to: 'House; Deep House' },
    ...over,
  })
  const SURE = finding('/m/a.mp3')
  const LIKELY = finding('/m/b.mp3', { certainty: 'likely' })
  const PENDING = finding('/m/c.mp3', { pending: true })
  const listReview = (over: Partial<Review> = {}) =>
    review({ kind: 'list', spelling: [], damage: [SURE, LIKELY, PENDING], ...over })
  const damageRows = () => screen.getAllByTestId('damage-row')

  it('offers the damage filter only in the list review', () => {
    const { unmount } = render(<Panes review={review()} />)
    fireEvent.click(screen.getByTestId('music-review-filter-trigger'))
    expect(screen.queryByTestId('music-review-filter-damage')).toBeNull()
    unmount()
    render(<Panes review={listReview()} />)
    fireEvent.click(screen.getByTestId('music-review-filter-trigger'))
    expect(screen.getByTestId('music-review-filter-damage')).toHaveTextContent('Damage3')
  })

  // Sure is staged like a safe spelling and reads green; likely waits for the user in amber;
  // a repair still queued says so and cannot be staged again.
  it('shows each finding with its certainty, staged or pending', () => {
    render(<Panes review={listReview({ staged: new Set([damageKey(SURE)]) })} />)
    const [sure, likely, pending] = damageRows()
    expect(sure).toHaveAttribute('data-staged', 'true')
    expect(within(sure).getByTestId('damage-row-certainty')).toHaveAttribute('data-tone', 'good')
    expect(within(likely).getByTestId('damage-row-certainty')).toHaveAttribute('data-tone', 'warn')
    expect(likely).not.toHaveAttribute('data-staged')
    expect(within(pending).getByTestId('damage-row-pending')).toHaveTextContent('Pending')
  })

  // Clean spellings and duplicates say nothing about damage still being looked for.
  it('does not call the list clean while the damage scan runs', () => {
    render(<Panes review={listReview({ damage: [], damageLoading: true })} />)
    expect(screen.queryByTestId('music-review-all-clear')).toBeNull()
  })

  it('says the scan is still running on the scope line', () => {
    render(<Panes review={listReview({ damageLoading: true, damageUnread: ['engine'] })} />)
    expect(screen.getByTestId('list-review-scope')).toHaveTextContent("Couldn't read Engine DJ")
    expect(screen.getByTestId('list-review-damage-loading')).toHaveTextContent(
      'Looking for damage…',
    )
  })

  it('counts each kind of repair in the confirmation and says every copy is kept', () => {
    render(
      <Panes
        review={listReview({
          staged: new Set([damageKey(SURE)]),
          summary: {
            tracks: 0,
            byField: {},
            duplicates: 0,
            damage: { 'genre-number': 1, 'genre-parens': 1, 'engine-cues': 2 },
          },
        })}
      />,
    )
    fireEvent.click(screen.getByTestId('music-review-apply'))
    expect(screen.getByTestId('music-review-confirm-damage-genre')).toHaveTextContent('Genre2')
    expect(screen.getByTestId('music-review-confirm-damage-engineCues')).toHaveTextContent(
      'Engine DJ cues2',
    )
    expect(screen.getByTestId('music-review-confirm')).toHaveTextContent(
      'A copy of every file and every library is kept in Backups',
    )
  })

  it('lists each repair before applying with the file it touches and what it becomes', () => {
    render(
      <Panes
        review={listReview({
          staged: new Set([damageKey(SURE)]),
          summary: { tracks: 0, byField: {}, duplicates: 0, damage: { 'genre-number': 1 } },
          planned: { fixes: [], removals: [], repairs: [SURE] },
          choice: () => null,
        })}
      />,
    )
    fireEvent.click(screen.getByTestId('music-review-apply'))
    const [change] = screen.getAllByTestId('music-review-confirm-change')
    expect(change).toHaveTextContent('a.mp3')
    expect(change).toHaveTextContent('(35) Deep House')
    expect(change).toHaveTextContent('House; Deep House')
  })

  it('says why a repair failed', () => {
    render(
      <Panes
        review={listReview({
          status: 'done',
          lastRun: run({
            damage: [
              { id: 'engine-cues\0/m/e.wav', state: 'failed', error: 'pathNotAllowed' },
              { id: 'engine-length\0/m/f.wav', state: 'failed', error: 'libraryOff' },
            ],
          }),
        })}
      />,
    )
    expect(screen.getByTestId('music-review-done-dest-damage-engine')).toHaveTextContent(
      '2 failed · Surco never opened that file · its sync is off',
    )
  })

  it('says a Traktor repair failed for lack of room in Backups', () => {
    render(
      <Panes
        review={listReview({
          status: 'done',
          lastRun: run({
            damage: [
              {
                id: 'traktor-calibration\0/m/b.aiff',
                state: 'failed',
                error: 'SURCO_ERR:noBackup: /m/b.aiff',
              },
            ],
          }),
        })}
      />,
    )
    expect(screen.getByTestId('music-review-done-dest-damage-traktor')).toHaveTextContent(
      '1 failed · Make room in Backups for its backup and try again',
    )
  })

  it('offers no Undo when only a Traktor tree has a backup', () => {
    render(
      <Panes
        review={listReview({
          status: 'done',
          lastRun: run({
            damage: [{ id: 'traktor-calibration\0/m/b.aiff', state: 'repaired', backupId: 't1' }],
          }),
        })}
      />,
    )
    expect(screen.queryByTestId('music-review-undo')).toBeNull()
  })

  it('reports each destination and says library cues come back from Backups', () => {
    render(
      <Panes
        review={listReview({
          status: 'done',
          lastRun: run({
            damage: [
              { id: SURE.id, state: 'repaired', backupId: 'b1' },
              { id: 'traktor-source-cues\0/m/a.mp3', state: 'pending' },
              { id: 'engine-cues\0/m/e.wav', state: 'mismatch' },
            ],
          }),
        })}
      />,
    )
    expect(screen.getByTestId('music-review-done-dest-damage-file')).toHaveTextContent('1 repaired')
    expect(screen.getByTestId('music-review-done-dest-damage-traktor')).toHaveTextContent(
      '1 pending',
    )
    expect(screen.getByTestId('music-review-done-dest-damage-engine')).toHaveTextContent(
      "1 doesn't match",
    )
    expect(screen.getByTestId('damage-undo-note')).toHaveTextContent('Cues go back from Backups')
    expect(screen.getByTestId('music-review-undo')).toBeInTheDocument()
  })
})

describe('incomplete tracks', () => {
  const A: IncompleteCard = {
    id: '/m/a.aiff',
    name: 'Song',
    fields: [{ field: 'artist', proposal: { value: 'Lara', source: 'name' } }, { field: 'year' }],
  }
  const B: IncompleteCard = { id: '/m/b.aiff', name: 'Other', fields: [{ field: 'year' }] }
  const values: Record<string, string> = { '/m/a.aiff\0artist': 'Lara' }
  const incompleteReview = (over: Partial<Review> = {}) =>
    review({
      kind: 'list',
      spelling: [],
      filter: 'incomplete',
      incomplete: [A, B],
      fillValue: (id, field) => values[`${id}\0${field}`] ?? '',
      ...over,
    })
  const rows = () => screen.getAllByTestId('incomplete-row')

  it('offers the filter in both reviews with how many tracks lack a field', () => {
    const { unmount } = render(<Panes review={incompleteReview({ kind: 'music' })} />)
    fireEvent.click(screen.getByTestId('music-review-filter-trigger'))
    expect(screen.getByTestId('music-review-filter-incomplete')).toHaveTextContent('Incomplete2')
    unmount()
    render(<Panes review={incompleteReview()} />)
    fireEvent.click(screen.getByTestId('music-review-filter-trigger'))
    expect(screen.getByTestId('music-review-filter-incomplete')).toHaveTextContent('Incomplete2')
  })

  // A row with no proposal has nothing to offer beyond its missing fields, so it carries no
  // pill; "No proposal" on every such row was noise beside the ones that do have one.
  it('names what each track lacks and where its proposal comes from', () => {
    render(<Panes review={incompleteReview()} />)
    const [a, b] = rows()
    expect(within(a).getByTestId('music-review-row-detail')).toHaveTextContent(
      'Missing Artist, Year',
    )
    expect(within(a).getByTestId('incomplete-row-source')).toHaveTextContent('From file name')
    expect(within(a).getByTestId('music-review-row-pill')).toHaveAttribute('data-tone', 'good')
    expect(within(b).queryByTestId('music-review-row-pill')).toBeNull()
  })

  // A value the user wrote or copied is what gets written: the row must not still say none.
  it('calls a track the user filled by hand ready, not without a proposal', () => {
    render(
      <Panes
        review={incompleteReview({
          fillValue: (id, field) =>
            (({ ...values, '/m/b.aiff\0year': '1995' }) as Record<string, string>)[
              `${id}\0${field}`
            ] ?? '',
        })}
      />,
    )
    const b = rows()[1]
    expect(within(b).getByTestId('incomplete-row-source')).toHaveTextContent('Filled in by hand')
    expect(within(b).getByTestId('music-review-row-pill')).toHaveAttribute('data-tone', 'good')
  })

  // The user's ask: fix them all at once, without opening each track.
  it('stages every track with a proposal from one button over the list', () => {
    const stageProposals = vi.fn()
    render(<Panes review={incompleteReview({ stageProposals })} />)
    fireEvent.click(screen.getByTestId('incomplete-stage-all'))
    expect(stageProposals).toHaveBeenCalled()
    expect(screen.getByTestId('incomplete-stage-all')).toHaveTextContent('Mark 1 proposal to apply')
  })

  it('offers no bulk staging once every proposal is in the tray', () => {
    render(<Panes review={incompleteReview({ staged: new Set([incompleteKey(A.id)]) })} />)
    expect(screen.queryByTestId('incomplete-stage-all')).toBeNull()
  })

  it('lets the user write or change each missing value before staging', () => {
    const setFillValue = vi.fn()
    render(<Panes review={incompleteReview({ setFillValue })} />)
    fireEvent.click(rows()[0])
    const [artist, year] = screen.getAllByTestId('incomplete-value')
    expect(artist).toHaveValue('Lara')
    expect(year).toHaveValue('')
    fireEvent.change(year, { target: { value: '1995' } })
    expect(setFillValue).toHaveBeenCalledWith('/m/a.aiff', 'year', '1995')
  })

  it('stages the track from its footer, and not while it has nothing to write', () => {
    const toggleStaged = vi.fn()
    render(<Panes review={incompleteReview({ toggleStaged })} />)
    fireEvent.click(rows()[0])
    fireEvent.click(screen.getByTestId('incomplete-stage'))
    expect(toggleStaged).toHaveBeenCalledWith(incompleteKey(A.id))
    fireEvent.click(rows()[1])
    expect(screen.getByTestId('incomplete-stage')).toBeDisabled()
  })

  // A label's year or a set's grouping is usually the same on every track of it.
  it('copies a value to the other tracks that lack the same field', () => {
    const setFillValue = vi.fn()
    const typed: Record<string, string> = { ...values, '/m/a.aiff\0year': '1995' }
    render(
      <Panes
        review={incompleteReview({
          setFillValue,
          fillValue: (id, field) => typed[`${id}\0${field}`] ?? '',
        })}
      />,
    )
    fireEvent.click(rows()[0])
    expect(screen.queryByTestId('incomplete-use-others-artist')).toBeNull()
    fireEvent.click(screen.getByTestId('incomplete-use-others-year'))
    expect(setFillValue).toHaveBeenCalledWith('/m/b.aiff', 'year', '1995')
    expect(setFillValue).toHaveBeenCalledTimes(1)
  })

  it('does not call the review clean while tracks still lack a field', () => {
    render(<Panes review={incompleteReview({ filter: 'all' })} />)
    expect(screen.queryByTestId('music-review-all-clear')).toBeNull()
  })
})

describe('incomplete fields only the editor fills', () => {
  const BOTH: IncompleteCard = {
    id: '/m/a.aiff',
    name: 'Song',
    fields: [{ field: 'album', proposal: { value: 'LP', source: 'name' } }],
    editor: { rowId: 'row-a', fields: [{ key: 'bpm' }, { key: 'mood', label: 'Mood' }] },
  }
  const ONLY: IncompleteCard = {
    id: '/m/b.aiff',
    name: 'Other',
    fields: [],
    editor: { rowId: 'row-b', fields: [{ key: 'bpm' }] },
  }
  const editorReview = (over: Partial<Review> = {}) =>
    review({
      kind: 'list',
      spelling: [],
      filter: 'incomplete',
      incomplete: [BOTH, ONLY],
      fillValue: (id, field) => (id === BOTH.id && field === 'album' ? 'LP' : ''),
      ...over,
    })
  const rows = () => screen.getAllByTestId('incomplete-row')

  it('names every missing field on the row, the editor ones by their own label', () => {
    render(<Panes review={editorReview()} />)
    expect(within(rows()[0]).getByTestId('music-review-row-detail')).toHaveTextContent(
      'Missing Album, BPM, Mood',
    )
    expect(within(rows()[1]).getByTestId('incomplete-row-source')).toHaveTextContent(
      'In the editor',
    )
  })

  it('says the review does not write them and opens the track in the editor', () => {
    const onOpenTrack = vi.fn()
    render(<Panes review={editorReview()} onOpenTrack={onOpenTrack} />)
    fireEvent.click(rows()[0])
    expect(screen.getByTestId('incomplete-editor-note')).toHaveTextContent('BPM, Mood')
    fireEvent.click(screen.getByTestId('incomplete-open-editor'))
    expect(onOpenTrack).toHaveBeenCalledWith('row-a')
    expect(screen.getByTestId('incomplete-stage')).toHaveTextContent('Fill in')
  })

  // Nothing here can be staged, so the pane's main action is the way to the fix.
  it('makes opening the editor the main action when the review can fill nothing', () => {
    const onOpenTrack = vi.fn()
    const toggleStaged = vi.fn()
    render(<Panes review={editorReview({ toggleStaged })} onOpenTrack={onOpenTrack} />)
    fireEvent.click(rows()[1])
    expect(screen.queryAllByTestId('incomplete-value')).toHaveLength(0)
    expect(screen.getByTestId('incomplete-editor-note')).toHaveTextContent(
      'The review does not write BPM. Fill it in the editor.',
    )
    const main = screen.getByTestId('incomplete-stage')
    expect(main).toHaveTextContent('Open in the editor')
    fireEvent.click(main)
    expect(onOpenTrack).toHaveBeenCalledWith('row-b')
    expect(toggleStaged).not.toHaveBeenCalled()
  })
})
