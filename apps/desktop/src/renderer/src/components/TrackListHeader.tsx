import type { TFunction } from 'i18next'
import {
  Activity,
  ArrowDown,
  ArrowDownNarrowWide,
  ArrowDownUp,
  ArrowUp,
  ArrowUpNarrowWide,
  Calendar,
  CalendarPlus,
  CaseSensitive,
  CirclePlay,
  Clock,
  Copy,
  Disc3,
  Ellipsis,
  ExternalLink,
  FileAudio,
  FilePen,
  FilePlus,
  Gauge,
  Hash,
  KeyRound,
  ListMinus,
  ListOrdered,
  ListX,
  type LucideIcon,
  Replace,
  Scissors,
  SpellCheck,
  SquareCheckBig,
  Star,
  Tag,
  Trash2,
  Usb,
  User,
  Volume2,
} from 'lucide-react'
import type React from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { Command } from '../lib/commands'
import { MENU_SURFACE } from '../lib/floatSurface'
import type { LibrarySource } from '../lib/librarySource'
import { ignoreDisabledClick } from '../lib/menuStep'
import {
  DEFAULT_COLUMNS,
  DEFAULT_PLAYER_COLUMNS,
  fitWidth,
  gridTemplate,
  LOCKED,
  MENU_GROUPS,
  type PlayerColumnId,
  type PlayerColumns,
  SORT_OF,
  toggleColumn,
} from '../lib/playerColumns'
import { WIDEST_SPAN, yearSpan } from '../lib/playsYear'
import { formatCount } from '../lib/stats'
import { type TitleRow, titleCellWidth } from '../lib/titleMarks'
import type { FilterSelection, FilterTab, TrackSort } from '../lib/triage'
import type { TrackItem } from '../types'
import { FitReference, type FitReferenceProps } from './FitReference'
import { type MenuPlacement, placeMenu, useCloseOnMove, useKeepInWindow } from './menuPlacement'
import { ActiveFilters, PlayerFilters, QualityFilterBar, SimilarLead } from './QualityFilterBar'
import { SearchInput } from './SearchInput'
import { Select } from './Select'
import { useSplitMenu } from './SplitButton'
import { Tooltip } from './Tooltip'
import { ViewMenu } from './ViewMenu'

interface Props {
  tr: TFunction
  viewAction?: React.ReactNode
  listAction?: React.ReactNode
  // The shortcut chord shown after each action's tooltip label, so a control's key is
  // discoverable on hover without a second visual style per call site.
  hintFor: (id: string) => string
  search: string
  setSearch: (v: string) => void
  trackSearchRef: React.RefObject<HTMLInputElement | null>
  qualityFilterRef: React.RefObject<HTMLDivElement | null>
  scrollRootRef?: React.RefObject<HTMLElement | null>
  filterSelection: FilterSelection
  setFilterSelection: (next: FilterSelection) => void
  // With a track on deck A the list offers the one-tap filters against it.
  deckALoaded?: boolean
  // In the player the A filters keep their place while A is empty, dimmed, so the row never
  // shifts when a track lands on A. The header is djay's there: one row, the column names
  // under it.
  player?: boolean
  // The player's columns, so the names over the rows take the rows' own grid.
  playerColumns?: PlayerColumns
  onColumnsChange: (next: PlayerColumns) => void
  // What every row of the playlist reads in a column, not only the rows on screen, so a
  // double-click on its name fits the column to its longest text.
  columnTexts: (id: PlayerColumnId) => string[]
  // Each row's title with the room its marks take after it, for fitting the Title column.
  titleRows: () => TitleRow[]
  // The deck the player's Encaje column and shifts are measured against.
  fit?: FitReferenceProps
  // The open playlist, which heads the player's one row with its count.
  name?: string
  librarySource: LibrarySource
  similar?: React.ComponentProps<typeof SimilarLead>['similar']
  tab: FilterTab
  // The per-bucket counts and the format list the filter bar offers.
  qualityTally: React.ComponentProps<typeof QualityFilterBar>['tally']
  gridMeasure?: React.ComponentProps<typeof QualityFilterBar>['gridMeasure']
  libraryMeasure?: React.ComponentProps<typeof QualityFilterBar>['libraryMeasure']
  lostCount?: number
  formatTally: React.ComponentProps<typeof QualityFilterBar>['formats']
  filterFacets: React.ComponentProps<typeof QualityFilterBar>['facets']
  sortBy: TrackSort
  setSortBy: (v: TrackSort) => void
  hasAddedDates?: boolean
  hasPlays?: boolean
  // The years the library's plays can be narrowed to, the latest first, and the one picked.
  playYears?: readonly number[]
  playsYears?: readonly number[]
  setPlaysYears?: (years: readonly number[]) => void
  // The program dates its plays, so the trigger may come to name a year.
  datedPlays?: boolean
  sortDir: 'asc' | 'desc'
  toggleSortDir: () => void
  // The whole order a name's first click is about to change, held by App, which owns it, and
  // put back when that click turns out to be a double-click's.
  holdSort: () => void
  restoreHeldSort: () => void
  tracks: TrackItem[]
  // The player's head count: the playlist the filter leaves, before the search.
  headCount?: number
  // The rows on screen: a track a playlist holds twice is two of them, as the pill counts.
  visibleRows: TrackItem[]
  selectedId: string | null
  selectedIds: string[]
  // 1-based position of the selected row, shown when exactly one row is selected.
  selectedPosition: number | null
  onAdd: () => void
  onSelectAllTracks: () => void
  scrollToSelected: () => void
  onFillAll: () => void
  onFindReplace: () => void
  onReviewList: () => void
  canReviewList: boolean
  // What the review would touch, under its label: the list, a rekordbox playlist or an
  // Apple Music playlist read the same words otherwise.
  reviewDetail: string
  // Only with an Apple Music playlist open: its copies across the whole library.
  duplicates?: { detail: string; onShow: () => void }
  onClearAll: () => void
  listCommands: () => Command[]
  onRemoveSelected: () => void
  removeLabel?: string
  onTrashSelected: () => void
  onTrashSuspects: () => void
  onReviewIncomplete?: () => void
  showWaves: boolean
  // Left out where the rows cannot show waves (the player): the item stays, dimmed.
  onToggleWaves?: () => void
  showPositions: boolean
  onTogglePositions: () => void
  // The player's «Renumerar», offered from the «#»: the reason it cannot run now, or null.
  renumber?: { reason: 'inOrder' | 'search' | 'unshown' | 'locked' | null; onRun: () => void }
  showSidebar: boolean
  onToggleSidebar: () => void
  location?: string
  onOpenLocation: () => void
  onFocusList: () => void
}

// Not a sort: the sort menu's last entry, which writes the order on screen into the playlist.
const RENUMBER = 'renumber'
// The years under the plays narrow that order and are not orders of their own.
const PLAYS_PERIOD = 'plays:'
const ALL_TIME = `${PLAYS_PERIOD}always`
const NO_YEARS: readonly number[] = []

const LIST_COMMAND_ICONS: [string, LucideIcon][] = [
  ['number-tracks', ListOrdered],
  ['strip-numbering', Hash],
  ['trim-detected', Scissors],
  ['regenerate-names', FilePen],
  ['export', ExternalLink],
  ['export-usb', Usb],
]

function MenuAction({
  testid,
  icon: Icon,
  label,
  detail,
  hint,
  danger,
  disabled,
  onClick,
}: {
  testid: string
  icon: LucideIcon
  label: string
  detail?: string
  hint?: string
  danger?: boolean
  disabled?: boolean
  onClick: () => void
}): React.JSX.Element {
  const detailId = useId()
  return (
    // Named by its label alone and described by the second line, so a screen reader says
    // the action first and what it touches after.
    <button
      type="button"
      role="menuitem"
      data-testid={testid}
      data-destructive={danger ? 'true' : 'false'}
      aria-disabled={disabled || undefined}
      onClick={onClick}
      aria-label={label}
      aria-describedby={detail ? detailId : undefined}
      className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-[var(--color-hover)] aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent ${
        danger ? 'text-danger' : 'text-fg'
      }`}
    >
      <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span>{label}</span>
        {detail && (
          <span id={detailId} data-testid={`${testid}-detail`} className="text-label text-fg-faint">
            {detail}
          </span>
        )}
      </span>
      {hint && (
        <span aria-hidden="true" className="shrink-0 pl-3 text-fg-faint">
          {hint}
        </span>
      )}
    </button>
  )
}

function RenumberMenu({
  at,
  renumber,
  label,
  onClose,
}: {
  at: { x: number; y: number }
  renumber: NonNullable<Props['renumber']>
  label: string
  onClose: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const itemRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    itemRef.current?.querySelector('button')?.focus()
  }, [])
  return createPortal(
    <div className="fixed inset-0 z-50">
      <button
        type="button"
        data-testid="list-column-order-menu-backdrop"
        aria-label={tr('common.close')}
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault()
          onClose()
        }}
        className="absolute inset-0"
      />
      <div
        ref={itemRef}
        role="menu"
        aria-label={label}
        data-testid="list-column-order-menu"
        onClickCapture={ignoreDisabledClick}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' && e.key !== 'Tab') return
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }}
        style={{ top: at.y, left: at.x }}
        className={`${MENU_SURFACE} absolute w-max max-w-[calc(100vw-1rem)]`}
      >
        <MenuAction
          testid="renumber"
          icon={ListOrdered}
          label={label}
          detail={renumber.reason ? tr(`trackList.renumber.${renumber.reason}`) : undefined}
          disabled={renumber.reason !== null}
          onClick={() => {
            onClose()
            renumber.onRun()
          }}
        />
      </div>
    </div>,
    document.body,
  )
}

// Over the covers a «#» gives back the playlist's own order, as the first column of rekordbox
// does: it is the DJ's set, and once a column had sorted the list nothing went back to it. It sits
// over the row numbers, not over the covers. The cover and type columns have no name: the
// type's icon says what it is. The figures are right-aligned in the rows, so their names are too.
const UNNAMED: ReadonlySet<PlayerColumnId> = new Set<PlayerColumnId>(['cover', 'type'])
const RIGHT_ALIGNED: ReadonlySet<PlayerColumnId> = new Set<PlayerColumnId>([
  'order',
  'year',
  'time',
  'bpm',
  'bitrate',
  'sampleRate',
  'dateAdded',
  'plays',
  'fit',
])

// Only the columns of words fit; the figures keep the fixed widths that line them up.
const FITTED: ReadonlySet<PlayerColumnId> = new Set<PlayerColumnId>([
  'title',
  'artist',
  'album',
  'genre',
  'label',
  'remixer',
  'mixName',
  'comment',
])
// A sortable name always lays out its 12 px arrow and the 2 px gap before it.
const ARROW_PX = 14

let measureContext: OffscreenCanvasRenderingContext2D | null | undefined
// What the context was last set to: setting a font parses it, so a fit over a long playlist sets
// it again only when the Title's marks switch to another font, not once per row.
let measureFont = ''

function measureIn(el: Element): (text: string) => number {
  measureContext ??= new OffscreenCanvas(1, 1).getContext('2d')
  const ctx = measureContext
  if (!ctx) return () => 0
  const style = getComputedStyle(el)
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const spacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
  const key = `${font}|${spacing}`
  return (text) => {
    if (measureFont !== key) {
      ctx.font = font
      ctx.letterSpacing = spacing
      measureFont = key
    }
    return ctx.measureText(text).width
  }
}

function ColumnName({
  id,
  sort,
  label,
  name,
  align,
  sortBy,
  sortDir,
  disabled,
  onPress,
  onFit,
  onMenu,
  buttonRef,
}: {
  id: string
  sort: TrackSort
  label: string
  // What a screen reader says where the label is a sign.
  name?: string
  align: 'left' | 'right'
  sortBy: TrackSort
  sortDir: 'asc' | 'desc'
  disabled: boolean
  onPress: () => void
  onFit?: (name: HTMLElement) => void
  // Opens the column's menu at a point, from a right click or from the menu keys.
  onMenu?: (at: { x: number; y: number; keyboard?: boolean }) => void
  buttonRef?: React.Ref<HTMLButtonElement>
}): React.JSX.Element {
  const active = sortBy === sort
  // The playlist's own order has one direction: in use, its name is no button to press and
  // shows no arrow to turn round.
  const fixed = active && sort === 'import'
  // Encaje reads high to low, so its best first is the arrow down although the order stores it
  // as the ascending one, as it does for stars.
  const down = sort === 'import' ? false : sort === 'fit' ? sortDir === 'asc' : sortDir === 'desc'
  const Arrow = down ? ArrowDown : ArrowUp
  const arrow = (
    <Arrow
      data-testid={`list-column-${id}-arrow`}
      data-active={active && !fixed}
      aria-hidden="true"
      className={`h-3 w-3 shrink-0 ${sort === 'import' ? 'absolute left-full' : ''} ${active && !fixed ? '' : 'opacity-0'}`}
    />
  )
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: the name is the button that sorts, so it is the one that says which way
    <button
      type="button"
      ref={buttonRef}
      data-align={align}
      data-testid={`list-column-${id}`}
      aria-label={name}
      aria-haspopup={onMenu ? 'menu' : undefined}
      onContextMenu={
        onMenu &&
        ((e) => {
          e.preventDefault()
          e.stopPropagation()
          onMenu({ x: e.clientX, y: e.clientY })
        })
      }
      onKeyDown={
        onMenu &&
        ((e) => {
          if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
          e.preventDefault()
          const r = e.currentTarget.getBoundingClientRect()
          onMenu({ x: r.left, y: r.bottom, keyboard: true })
        })
      }
      aria-sort={active ? (down ? 'descending' : 'ascending') : 'none'}
      aria-disabled={disabled || fixed || undefined}
      // On a name that fits, the second click of a double-click is the fit's, not another turn
      // of the order; elsewhere every quick click turns it.
      onClick={disabled || fixed ? undefined : (e) => (onFit && e.detail >= 2) || onPress()}
      onDoubleClick={onFit && ((e) => onFit(e.currentTarget))}
      // Key's name starts over the pills, past the cell's 4 px inset and the fit dot with its
      // gap, so the right-aligned BPM before it and the left-aligned Key keep a gutter between.
      className={`relative flex min-w-0 items-center gap-0.5 rounded outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--color-accent)] ${
        fixed
          ? 'cursor-default'
          : 'press hover:text-fg aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:text-fg-faint'
      } ${align === 'right' ? 'justify-end' : ''} ${id === 'key' ? 'pl-3.5' : ''} ${active ? 'text-fg' : ''}`}
    >
      {/* Always laid out, so a click on a name never moves the names beside it. The playlist's
          own order never shows one, so its arrow takes no room and the # ends on the digits' edge.
          The other number columns keep theirs before the name, so their names end there too. */}
      {align === 'right' && sort !== 'import' && arrow}
      <span className="truncate">{label}</span>
      {(align === 'left' || sort === 'import') && arrow}
    </button>
  )
}

// The track column's sticky header: search, the quality/format filter, the sort control and
// the list actions. Pure presentation — every handler is owned by App, which is where the
// state they act on lives. Split out of App because it was 175 lines of markup wedged into
// a component that already had plenty to do; nothing here decides anything.
// The placeholder header drawn while a playlist is read takes these from here, so the rows
// under it start where the rows under the real header will.
export const LOCATION_BOX = 'mx-2.5 mt-1.5 block py-0.5 text-xs'
export const SEARCH_ROW = 'flex items-center gap-1.5 px-2 pt-2 compact:pt-1.5'

export function TrackListHeader({
  tr,
  hintFor,
  search,
  setSearch,
  trackSearchRef,
  qualityFilterRef,
  scrollRootRef,
  filterSelection,
  setFilterSelection,
  deckALoaded = false,
  player = false,
  playerColumns = DEFAULT_PLAYER_COLUMNS,
  onColumnsChange,
  columnTexts,
  titleRows,
  fit,
  name,
  librarySource,
  similar,
  tab,
  qualityTally,
  gridMeasure,
  libraryMeasure,
  lostCount,
  formatTally,
  filterFacets,
  sortBy,
  setSortBy,
  hasAddedDates = false,
  hasPlays = false,
  playYears = [],
  playsYears = NO_YEARS,
  setPlaysYears,
  datedPlays = false,
  sortDir,
  toggleSortDir,
  holdSort,
  restoreHeldSort,
  tracks,
  headCount,
  visibleRows,
  selectedId,
  selectedIds,
  selectedPosition,
  onAdd,
  onSelectAllTracks,
  scrollToSelected,
  onFillAll,
  onFindReplace,
  onReviewList,
  canReviewList,
  reviewDetail,
  duplicates,
  onClearAll,
  listCommands,
  onRemoveSelected,
  removeLabel,
  onTrashSelected,
  onTrashSuspects,
  onReviewIncomplete,
  showWaves,
  onToggleWaves,
  showPositions,
  onTogglePositions,
  renumber,
  showSidebar,
  onToggleSidebar,
  location,
  onOpenLocation,
  onFocusList,
  viewAction,
  listAction,
}: Props): React.JSX.Element {
  const { open, setOpen, ref: moreRef, toggleRef, menuRef, onMenuKeyDown, keyed } = useSplitMenu()
  const { i18n } = useTranslation()
  // Portaled out of the sticky header, whose layer would hold it under the activity panel
  // and anything else layered over the list, and placed from its toggle in the window.
  const [menuPos, setMenuPos] = useState<MenuPlacement | null>(null)
  useCloseOnMove(open, menuRef, setOpen, () => toggleRef.current)
  useKeepInWindow(open, menuPos, menuRef, setMenuPos)
  const [scrolled, setScrolled] = useState(false)
  const [viewMenu, setViewMenu] = useState<{ x: number; y: number } | null>(null)
  const [renumberMenu, setRenumberMenu] = useState<{ x: number; y: number } | null>(null)
  const [columnsMenu, setColumnsMenu] = useState<{
    x: number
    y: number
    keyboard?: boolean
  } | null>(null)
  const orderRef = useRef<HTMLButtonElement>(null)
  const renumberOffered = player && renumber !== undefined
  useEffect(() => {
    if (!renumberOffered) setRenumberMenu(null)
  }, [renumberOffered])
  useEffect(() => {
    if (!player) setColumnsMenu(null)
  }, [player])
  // The name whose first click App holds the order for, so only a double-click on that same
  // name puts it back.
  const clickedName = useRef<PlayerColumnId | null>(null)

  function restoreSort(id: PlayerColumnId): void {
    const held = clickedName.current === id
    clickedName.current = null
    if (held) restoreHeldSort()
  }

  // Measured in the font the rows draw the column in, read off a row on screen, so the fit
  // matches the cells; the name's own font stands in while no row is drawn.
  function fitColumn(id: PlayerColumnId, name: HTMLElement): void {
    const cell = document.querySelector(`[data-testid="row-col-${id}"]`)
    const text =
      (id === 'title' ? cell?.querySelector('[data-testid="track-title"]') : cell) ?? name
    const measure = measureIn(text)
    const label = measureIn(name)(name.textContent ?? '') + (SORT_OF[id] ? ARROW_PX : 0)
    onColumnsChange({
      shown: playerColumns.shown,
      widths: {
        ...playerColumns.widths,
        [id]: Math.ceil(
          id === 'title'
            ? fitWidth(titleRows(), titleWidth(measure, text), label)
            : fitWidth(columnTexts(id), measure, label),
        ),
      },
    })
  }

  // The note and the Auto marcar chip in their own fonts when a row on screen draws one; the
  // title's font stands in otherwise, a little larger than either, so the fit errs wide.
  function titleWidth(measure: (s: string) => number, title: Element): (row: TitleRow) => number {
    const note = measureIn(document.querySelector('[data-testid="track-note"]') ?? title)
    const chip = measureIn(document.querySelector('[data-testid="track-auto-mark"]') ?? title)
    return ({ text, marks }) =>
      titleCellWidth(
        measure(text),
        marks,
        marks.note ? note(marks.note) : 0,
        marks.proposals === undefined
          ? 0
          : chip(tr('trackList.autoMark.proposed', { count: marks.proposals })),
      )
  }

  useEffect(() => {
    const root = scrollRootRef?.current
    if (!root) return
    const onScroll = (): void => setScrolled(root.scrollTop > 0)
    onScroll()
    root.addEventListener('scroll', onScroll, { passive: true })
    return () => root.removeEventListener('scroll', onScroll)
  }, [scrollRootRef])

  function toggleMenu(): void {
    if (!open) {
      const r = toggleRef.current?.getBoundingClientRect()
      if (r) setMenuPos(placeMenu(r, 'end'))
    }
    setOpen(!open)
  }

  function run(action: () => void): void {
    setOpen(false)
    action()
  }

  const registry = open ? listCommands() : []
  const listTools = LIST_COMMAND_ICONS.flatMap(([id, icon]) => {
    const command = registry.find((c) => c.id === id)
    return command ? [{ command, icon }] : []
  })
  const listTool = ({ command, icon }: (typeof listTools)[number]): React.JSX.Element => (
    <MenuAction
      key={command.id}
      testid={`list-command-${command.id}`}
      icon={icon}
      label={command.title}
      hint={command.hint}
      disabled={!command.enabled}
      onClick={() => run(command.run)}
    />
  )
  const exportTools = listTools.filter(({ command }) => command.id.startsWith('export'))

  const searchField = (searchClass: string): React.JSX.Element => (
    <SearchInput
      className={searchClass}
      testid="track-search"
      inputRef={trackSearchRef}
      value={search}
      onChange={setSearch}
      onClear={() => setSearch('')}
      onKeyDown={(e) => {
        // ↓ and Return finish a search: the DJ typed to find a row, so they land on the
        // list's tab stop rather than tabbing through the field's clear button.
        const bare = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
        if (bare && (e.key === 'ArrowDown' || e.key === 'Enter')) {
          // The Return that confirms an input method composition belongs to the field.
          if (e.nativeEvent.isComposing) return
          if (!search || visibleRows.length === 0) return
          e.preventDefault()
          onFocusList()
          return
        }
        // Escape clears a running filter, then a second press (or one on an
        // empty field) drops focus back to the list — a quick way out of a search.
        if (e.key !== 'Escape') return
        // The Escape that cancels an input method composition belongs to the field too.
        if (e.nativeEvent.isComposing) return
        if (search) {
          e.stopPropagation()
          setSearch('')
        } else {
          e.currentTarget.blur()
        }
      }}
      ariaLabel={tr('sidebar.search.placeholder')}
      placeholder={tr(player ? 'sidebar.search.short' : 'sidebar.search.placeholder')}
      clearLabel={tr('sidebar.search.clear')}
    />
  )
  // The Similar to chip shares the player's one row with the reference control, so the search
  // narrows to keep the chip legible.
  const crowded = similar !== undefined
  const noDirection = sortBy === 'import'
  const triggerLabel = 'hidden @[27rem]:block'
  const playsSpan = yearSpan(playsYears)
  const withYear = (year: number): number[] =>
    playsYears.includes(year)
      ? playsYears.filter((y) => y !== year)
      : [...playsYears, year].sort((a, b) => b - a)
  const filterBar = (
    <QualityFilterBar
      librarySource={librarySource}
      tab={tab}
      value={filterSelection}
      onChange={setFilterSelection}
      tally={qualityTally}
      gridMeasure={gridMeasure}
      libraryMeasure={libraryMeasure}
      lostCount={lostCount}
      formats={formatTally}
      facets={filterFacets}
      trackCount={tracks.length}
      visibleCount={visibleRows.length}
      selectedPosition={selectedPosition}
      selectedCount={selectedIds.length}
      onRevealSelected={scrollToSelected}
      onTrashSuspects={onTrashSuspects}
      onReviewIncomplete={onReviewIncomplete}
      labelClass={triggerLabel}
    >
      <Select
        testid="track-sort"
        // Figures of one width, so the room kept for some years holds any others.
        labelClass={datedPlays ? `${triggerLabel} tabular-nums` : triggerLabel}
        bare
        portal
        steady
        value={sortBy}
        shown={
          sortBy === 'plays' && playsYears.length > 0
            ? playsSpan
              ? tr('sidebar.sort.playsYear', { year: playsSpan })
              : tr('sidebar.sort.playsYears', { count: playsYears.length })
            : undefined
        }
        // Kept by program and not by playlist, so the row does not move from one playlist to
        // another nor while the years are read.
        room={datedPlays ? tr('sidebar.sort.playsYear', { year: WIDEST_SPAN }) : undefined}
        onChange={(v) => {
          if (v === RENUMBER) renumber?.onRun()
          else if (v.startsWith(PLAYS_PERIOD))
            setPlaysYears?.(v === ALL_TIME ? [] : withYear(Number(v.slice(PLAYS_PERIOD.length))))
          else setSortBy(v as TrackSort)
        }}
        label={tr('sidebar.sort.label')}
        options={[
          { value: 'import', label: tr('sidebar.sort.import'), icon: ArrowDownUp },
          { value: 'name', label: tr('sidebar.sort.name'), icon: CaseSensitive },
          { value: 'artist', label: tr('sidebar.sort.artist'), icon: User },
          { value: 'genre', label: tr('trackList.columns.genre'), icon: Tag },
          { value: 'album', label: tr('sidebar.sort.album'), icon: Disc3 },
          { value: 'duration', label: tr('sidebar.sort.duration'), icon: Clock },
          { value: 'format', label: tr('sidebar.sort.format'), icon: FileAudio },
          { value: 'trackNumber', label: tr('sidebar.sort.trackNumber'), icon: ListOrdered },
          { value: 'bpm', label: tr('sidebar.sort.bpm'), icon: Activity },
          { value: 'key', label: tr('sidebar.sort.key'), icon: KeyRound },
          { value: 'year', label: tr('sidebar.sort.year'), icon: Calendar },
          { value: 'quality', label: tr('sidebar.sort.quality'), icon: Gauge },
          { value: 'loudness', label: tr('sidebar.sort.loudness'), icon: Volume2 },
          { value: 'rating', label: tr('sidebar.sort.rating'), icon: Star },
          {
            value: 'dateAdded',
            label: tr('sidebar.sort.dateAdded'),
            icon: CalendarPlus,
            disabled: !hasAddedDates,
          },
          {
            value: 'plays',
            label: tr('sidebar.sort.plays'),
            icon: CirclePlay,
            disabled: !hasPlays,
          },
          ...(sortBy === 'plays' && playYears.length > 0
            ? [
                {
                  value: ALL_TIME,
                  label: tr('sidebar.sort.always'),
                  divided: true,
                  checked: playsYears.length === 0,
                  stays: true,
                },
                ...playYears.map((year) => ({
                  value: `${PLAYS_PERIOD}${year}`,
                  label: String(year),
                  checked: playsYears.includes(year),
                  stays: true,
                })),
              ]
            : []),
          ...(renumber && !player
            ? [
                {
                  value: RENUMBER,
                  label: tr('trackList.renumber.label'),
                  icon: ListOrdered,
                  divided: true,
                  disabled: renumber.reason !== null,
                  note: renumber.reason ? tr(`trackList.renumber.${renumber.reason}`) : undefined,
                },
              ]
            : []),
        ]}
      />
      <button
        type="button"
        data-testid="track-sort-direction"
        // A toggle: the name holds still and aria-pressed says whether it's on. A label
        // that swapped with the state read back as the opposite of the order shown.
        aria-pressed={sortDir === 'desc'}
        aria-label={tr('sidebar.sort.descending')}
        onClick={toggleSortDir}
        disabled={noDirection}
        className="press relative flex h-8 w-8 compact:h-7 shrink-0 items-center justify-center rounded-md text-fg-dim outline-none hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40"
      >
        {sortDir === 'asc' ? (
          <ArrowDownNarrowWide className="h-4 w-4" aria-hidden="true" />
        ) : (
          <ArrowUpNarrowWide className="h-4 w-4" aria-hidden="true" />
        )}
        <Tooltip
          label={tr(
            noDirection
              ? 'sidebar.sort.directionNeedsField'
              : sortDir === 'asc'
                ? 'sidebar.sort.ascending'
                : 'sidebar.sort.descending',
          )}
        />
      </button>
      {viewAction}
      {similar && <SimilarLead similar={similar} />}
    </QualityFilterBar>
  )
  const trailing = (
    <div className="ml-auto flex shrink-0 items-center gap-0.5">
      {tab === null && (
        <button
          type="button"
          data-testid="add-files"
          onClick={onAdd}
          aria-label={tr('header.add')}
          className="press relative flex h-8 w-8 compact:h-7 shrink-0 items-center justify-center rounded-md text-fg-faint outline-none hover:bg-[var(--color-hover)] hover:text-fg"
        >
          <FilePlus className="h-4 w-4" aria-hidden="true" />
          <Tooltip label={tr('header.add')} hint={hintFor('add')} />
        </button>
      )}
      {listAction}
      {tracks.length > 0 && !player && (
        <div ref={moreRef} className="shrink-0">
          <button
            type="button"
            data-testid="list-actions-more"
            ref={toggleRef}
            onClick={toggleMenu}
            aria-label={tr('header.moreActions')}
            aria-haspopup="menu"
            aria-expanded={open}
            className="press relative flex h-8 w-8 compact:h-7 shrink-0 items-center justify-center rounded-md text-fg-faint outline-none hover:bg-[var(--color-hover)] hover:text-fg aria-expanded:bg-[var(--color-hover)] aria-expanded:text-fg"
          >
            <Ellipsis className="h-4 w-4" aria-hidden="true" />
            <Tooltip label={tr('header.moreActions')} />
          </button>
          {open &&
            menuPos &&
            createPortal(
              <div
                ref={menuRef}
                role="menu"
                data-bare={keyed}
                aria-label={tr('header.moreActions')}
                onKeyDown={onMenuKeyDown}
                onClickCapture={ignoreDisabledClick}
                style={{
                  top: menuPos.top,
                  bottom: menuPos.bottom,
                  right: menuPos.right,
                  maxHeight: menuPos.maxHeight,
                }}
                className={`${MENU_SURFACE} animate-pop-flat fixed z-50 w-max max-w-[calc(100vw-1rem)] overflow-y-auto ${menuPos.bottom !== undefined ? 'origin-bottom-right' : 'origin-top-right'}`}
              >
                <MenuAction
                  testid="select-all"
                  icon={SquareCheckBig}
                  label={tr('header.selectAll')}
                  hint={hintFor('select-all')}
                  onClick={() => run(onSelectAllTracks)}
                />
                <hr className="my-1 h-px border-0 bg-[var(--color-line)]" />
                <MenuAction
                  testid="list-review-open"
                  icon={SpellCheck}
                  label={tr('header.menu.review')}
                  detail={reviewDetail}
                  hint={hintFor('list-review')}
                  disabled={!canReviewList}
                  onClick={() => run(onReviewList)}
                />
                {duplicates && (
                  <MenuAction
                    testid="music-duplicates-open"
                    icon={Copy}
                    label={tr('header.menu.showDuplicates')}
                    detail={duplicates.detail}
                    disabled={!canReviewList}
                    onClick={() => run(duplicates.onShow)}
                  />
                )}
                <MenuAction
                  testid="fill-all"
                  icon={Tag}
                  label={tr('header.menu.fill')}
                  hint={hintFor('fill-all')}
                  onClick={() => run(onFillAll)}
                />
                <MenuAction
                  testid="open-find-replace"
                  icon={Replace}
                  label={tr('header.menu.findReplace')}
                  hint={hintFor('find-replace')}
                  onClick={() => run(onFindReplace)}
                />
                {listTools.filter(({ command }) => !command.id.startsWith('export')).map(listTool)}
                {exportTools.length > 0 && (
                  <hr className="my-1 h-px border-0 bg-[var(--color-line)]" />
                )}
                {exportTools.map(listTool)}
                <hr className="my-1 h-px border-0 bg-[var(--color-line)]" />
                {tab === 'appleMusic' ? (
                  <MenuAction
                    testid="delete-selected"
                    icon={Trash2}
                    label={tr('trackList.context.delete')}
                    hint={hintFor('remove')}
                    danger
                    disabled={!selectedId && selectedIds.length === 0}
                    onClick={() => run(onTrashSelected)}
                  />
                ) : (
                  <>
                    <MenuAction
                      testid="remove-selected"
                      icon={ListMinus}
                      label={removeLabel ?? tr('trackList.context.remove')}
                      hint={hintFor('remove')}
                      disabled={!selectedId && selectedIds.length === 0}
                      onClick={() => run(onRemoveSelected)}
                    />
                    <MenuAction
                      testid="trash-selected"
                      icon={Trash2}
                      label={tr('header.menu.trash')}
                      danger
                      disabled={!selectedId && selectedIds.length === 0}
                      onClick={() => run(onTrashSelected)}
                    />
                  </>
                )}
                <MenuAction
                  testid="clear-all"
                  icon={ListX}
                  label={tr('header.menu.clear')}
                  danger
                  onClick={() => run(onClearAll)}
                />
              </div>,
              document.body,
            )}
        </div>
      )}
    </div>
  )
  // The tracks with no file are a list of their own, unknown until they have been looked for.
  const shownCount =
    filterSelection.attention === 'lostFiles' ? lostCount : (headCount ?? tracks.length)
  return (
    // The ref measures the WHOLE sticky header (search + filter + sort), not just the filter
    // bar: keyboard paging offsets the selected row by this height so it lands clear of the
    // header. Measuring only the filter bar left the row tucked under the search/sort rows
    // above it — cut off at the top. offsetHeight re-reads on every page, so it tracks the
    // header's real height at any window size.
    // biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut to the view choices, which the View menu also offers
    <div
      ref={qualityFilterRef}
      data-testid="track-list-header"
      data-scrolled={scrolled}
      onContextMenu={(e) => {
        if (e.target instanceof HTMLInputElement) return
        e.preventDefault()
        setViewMenu({ x: e.clientX, y: e.clientY })
      }}
      className="scroll-edge @container sticky top-0 z-10 bg-[var(--color-ink)]"
    >
      {location && (
        <button
          type="button"
          data-testid="track-list-location"
          onClick={onOpenLocation}
          className={`press ${LOCATION_BOX} max-w-[calc(100%-1.25rem)] truncate rounded-md px-1.5 text-left font-medium text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg`}
        >
          {location}
        </button>
      )}
      {player ? (
        <div data-testid="track-list-toolbar" className="flex items-center gap-x-2 px-1.5 pt-1">
          {/* Similar to names the list with its chip, which needs the room. */}
          {!similar && (
            <h2
              data-testid="list-head-title"
              className="min-w-0 flex-1 truncate pl-1.5 text-xs font-semibold text-fg"
            >
              {name}{' '}
              {shownCount !== undefined && (
                <span className="font-normal text-fg-faint">
                  {tr('trackList.headCount', {
                    count: shownCount,
                    shown: formatCount(shownCount, i18n.language),
                  })}
                </span>
              )}
            </h2>
          )}
          {similar && <SimilarLead similar={similar} />}
          <PlayerFilters
            value={filterSelection}
            onChange={setFilterSelection}
            librarySource={librarySource}
          />
          {viewAction}
          {fit && <FitReference {...fit} />}
          {searchField(crowded ? 'w-32 shrink-0' : 'w-40 shrink-0')}
          {trailing}
        </div>
      ) : (
        <>
          <div className={SEARCH_ROW}>{searchField('flex-1')}</div>
          {/* The right side gives back what the left takes: 4 px more in all and the tools break
              onto a second line in the 300 px list of the smallest window. */}
          <div
            data-testid="track-list-toolbar"
            className="relative flex flex-wrap items-center gap-x-0.5 pr-1 pl-2"
          >
            <div className="min-w-0 flex-auto">{filterBar}</div>
            {trailing}
          </div>
        </>
      )}
      {!player && (
        <ActiveFilters
          value={filterSelection}
          onChange={setFilterSelection}
          librarySource={librarySource}
        />
      )}
      {/* Under the filters in use, so the column names sit right over their cells. */}
      {player && (
        // biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut to the columns menu, which every sortable name also opens from the keyboard
        <div
          data-testid="list-columns"
          onContextMenu={(e) => {
            // The # keeps the header's own menu when it offers no Renumerar.
            if (
              e.target instanceof Element &&
              e.target.closest('[data-testid="list-column-order"]')
            )
              return
            e.preventDefault()
            e.stopPropagation()
            setColumnsMenu({ x: e.clientX, y: e.clientY })
          }}
          className="mx-2 grid h-6 items-center gap-2 px-2.5 text-label font-medium text-fg-faint"
          style={{ gridTemplateColumns: gridTemplate(playerColumns.shown, playerColumns.widths) }}
        >
          {playerColumns.shown.map((id) => {
            if (UNNAMED.has(id)) return <span key={id} aria-hidden="true" />
            const align = RIGHT_ALIGNED.has(id) ? 'right' : 'left'
            const sort = SORT_OF[id]
            if (sort === undefined)
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: fitting a column is a pointer shortcut, the columns stay readable as they are without it
                <span
                  key={id}
                  data-align={align}
                  data-testid={`list-column-${id}`}
                  onDoubleClick={FITTED.has(id) ? (e) => fitColumn(id, e.currentTarget) : undefined}
                  className={`flex min-w-0 items-center ${align === 'right' ? 'justify-end' : ''}`}
                >
                  <span className="truncate">{tr(`trackList.columns.${id}`)}</span>
                </span>
              )
            return (
              <ColumnName
                key={id}
                id={id}
                sort={sort}
                label={sort === 'import' ? '#' : tr(`trackList.columns.${id}`)}
                name={sort === 'import' ? tr('sidebar.sort.import') : undefined}
                align={align}
                sortBy={sortBy}
                sortDir={sortDir}
                disabled={
                  (sort === 'fit' && !(fit?.on && deckALoaded)) ||
                  (sort === 'dateAdded' && !hasAddedDates) ||
                  (sort === 'plays' && !hasPlays)
                }
                onPress={() => {
                  clickedName.current = id
                  holdSort()
                  if (sortBy === sort) toggleSortDir()
                  else setSortBy(sort)
                }}
                onFit={
                  FITTED.has(id)
                    ? (name) => {
                        restoreSort(id)
                        fitColumn(id, name)
                      }
                    : undefined
                }
                onMenu={sort !== 'import' ? setColumnsMenu : renumber ? setRenumberMenu : undefined}
                buttonRef={sort === 'import' ? orderRef : undefined}
              />
            )
          })}
        </div>
      )}
      {columnsMenu && player && (
        <ViewMenu
          x={columnsMenu.x}
          y={columnsMenu.y}
          label={tr('trackList.columns.menu')}
          keyboard={columnsMenu.keyboard === true}
          stayOpen
          items={MENU_GROUPS.flatMap((group, g) =>
            group.map((id, i) => ({
              id,
              label: tr(`trackList.columnMenu.${id}`),
              checked: playerColumns.shown.includes(id),
              disabled: LOCKED.has(id),
              separatorBefore: g > 0 && i === 0,
              onToggle: () =>
                onColumnsChange({
                  shown: toggleColumn(playerColumns.shown, id),
                  widths: playerColumns.widths,
                }),
            })),
          )}
          actions={[
            {
              id: 'restore-columns',
              label: tr('trackList.columns.restore'),
              onPick: () => onColumnsChange({ shown: DEFAULT_COLUMNS, widths: {} }),
            },
          ]}
          onClose={() => setColumnsMenu(null)}
        />
      )}
      {renumberMenu && renumber && player && (
        <RenumberMenu
          at={renumberMenu}
          renumber={renumber}
          label={tr('trackList.renumber.label')}
          onClose={() => {
            setRenumberMenu(null)
            orderRef.current?.focus()
          }}
        />
      )}
      {viewMenu && (
        <ViewMenu
          x={viewMenu.x}
          y={viewMenu.y}
          label={tr('view.menu')}
          items={[
            {
              id: 'sidebar',
              label: tr('view.sidebar'),
              checked: showSidebar,
              onToggle: onToggleSidebar,
            },
            {
              id: 'list-waves',
              label: tr('view.listWaves'),
              checked: showWaves,
              onToggle: () => onToggleWaves?.(),
              disabled: onToggleWaves === undefined,
            },
            {
              id: 'list-positions',
              label: tr('view.listPositions'),
              checked: showPositions,
              onToggle: onTogglePositions,
            },
          ]}
          onClose={() => setViewMenu(null)}
        />
      )}
    </div>
  )
}
