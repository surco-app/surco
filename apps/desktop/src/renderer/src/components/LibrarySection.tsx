import type { TFunction } from 'i18next'
import { ChevronRight, Loader2 } from 'lucide-react'
import type React from 'react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlaylistSource } from '../../../shared/types'
import { formatTime } from '../lib/duration'
import { aggregateLibraryVerdict } from '../lib/libraryVerdict'
import { SOURCE_ICON } from './rail/Rail'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { SECTION_ROOT } from './SectionStrip'
import { Tooltip } from './Tooltip'

export type LibraryVerdict =
  | 'here'
  | 'library'
  | 'same'
  | 'measuring'
  | 'different'
  | 'thisFile'
  | 'missing'
  | 'unreadable'
  | 'unmeasurable'
  | 'several'
  | 'even'
  | 'searching'
  | 'absent'

// Each copy's relation to this file in a short word: a glyph alone did not read as "the same
// copy". Plain text, not a pill: only a verdict that asks the DJ to act takes a colour, and its
// dot says it twice so the amber is never carried by colour alone. The rest stay quiet.
const STATE: Record<LibraryVerdict, { label: string; tone: string; mark?: boolean }> = {
  same: { label: 'editor.libraryStateSame', tone: 'text-fg-faint' },
  here: { label: 'editor.libraryStateHere', tone: 'text-[var(--color-good-label)]', mark: true },
  library: {
    label: 'editor.libraryStateLibrary',
    tone: 'text-[var(--color-warn-label)]',
    mark: true,
  },
  different: { label: 'editor.libraryStateDifferentBare', tone: 'text-fg-dim' },
  missing: { label: 'editor.libraryStateMissing', tone: 'text-fg-faint' },
  unreadable: { label: 'editor.libraryStateUnreadable', tone: 'text-fg-faint' },
  unmeasurable: { label: 'editor.libraryStateUnmeasurable', tone: 'text-fg-faint' },
  thisFile: { label: 'editor.libraryStateThisFile', tone: 'text-fg-faint' },
  several: { label: 'editor.libraryStateSeveral', tone: 'text-fg-faint' },
  even: { label: 'editor.libraryStateEven', tone: 'text-fg-dim' },
  measuring: { label: 'editor.libraryStateMeasuring', tone: 'text-fg-faint' },
  searching: { label: 'editor.libraryStateSearching', tone: 'text-fg-faint' },
  absent: { label: 'editor.libraryStateAbsent', tone: 'text-fg-faint' },
}

export interface LibraryRow {
  id: PlaylistSource
  name: string
  format: string
  verdict: LibraryVerdict | null
  // Whether this copy will be compared at all: its state's place is kept from the start.
  comparable: boolean
  // The library copy's length, which tells another version apart at a glance.
  durationSec?: number
  // Music's tied entries for the track, each weighed on its own, unfolded under this row.
  copies?: LibraryRow[]
  copiesOpen?: boolean
  onToggleCopies?: () => void
  // Why the winning copy won, said with the state: the table below shows only the figures.
  detail?: string
  comparison?: React.ReactNode
  comparisonOpen: boolean
  onToggleComparison: () => void
}

interface Props {
  open: boolean
  onToggle: () => void
  rows: LibraryRow[]
}

// A state about the copy's reach or progress has no verdict to give a reason for.
const NO_REASON: LibraryVerdict[] = [
  'measuring',
  'thisFile',
  'missing',
  'unreadable',
  'unmeasurable',
  'several',
]

const STATE_TEXT = 'flex h-4 items-center gap-1.5 whitespace-nowrap text-xs'

// A spinner reads as «still working» on its own, so comparing shows no word. A sizer's
// spinner stands still: hidden, it would keep the compositor turning for nothing.
function StateContent({
  verdict,
  words,
  still,
}: {
  verdict: LibraryVerdict
  words: string
  still?: boolean
}) {
  if (verdict === 'measuring' || verdict === 'searching') {
    return (
      <Loader2
        className={`h-3 w-3 shrink-0 ${still ? '' : 'animate-spin motion-reduce:animate-none'}`}
        aria-hidden="true"
      />
    )
  }
  return (
    <>
      {STATE[verdict].mark && (
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
      )}
      {words}
    </>
  )
}

function StatePill({
  testid,
  verdict,
  words,
  detail,
}: {
  testid: string
  verdict: LibraryVerdict
  words: string
  detail?: string
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const label =
    detail && !NO_REASON.includes(verdict)
      ? tr('editor.libraryVerdictWithReason', { verdict: words, reason: detail })
      : words
  return (
    <span
      data-testid={testid}
      data-state={verdict}
      role="img"
      aria-label={label}
      className={`relative col-start-1 row-start-1 ${STATE_TEXT} ${STATE[verdict].tone}`}
    >
      <StateContent verdict={verdict} words={words} />
      {label !== words && <Tooltip label={label} />}
    </span>
  )
}

const RESERVED_STATES = [
  'measuring',
  'same',
  'here',
  'library',
  'even',
  'different',
  'thisFile',
  'missing',
  'unreadable',
  'unmeasurable',
  'several',
  'searching',
  'absent',
] as const

// Every state a place can take, unseen in one cell: the place is as wide as the widest in
// this language, so nothing beside it moves when the state lands. In a row that keeps the name
// and the format from truncating anew; in the header it keeps the title's line from breaking
// again, and it also holds the longest «better copy in <program>». The header says another
// version with its length when folded, the row never does.
function StateSizers({ program, testid }: { program?: string; testid: string }) {
  const { t: tr } = useTranslation()
  const reserved = RESERVED_STATES.map((key) => ({
    key,
    words:
      key === 'different' && program
        ? tr('editor.libraryStateDifferent', { duration: '0:00:00' })
        : key === 'several'
          ? tr(STATE[key].label, { count: 9 })
          : tr(STATE[key].label),
  }))
  return (
    <>
      {reserved.map(({ key, words }) => (
        <span
          key={key}
          data-testid={testid}
          aria-hidden="true"
          className={`invisible col-start-1 row-start-1 ${STATE_TEXT}`}
        >
          <StateContent verdict={key} words={words} still />
        </span>
      ))}
      {program && (
        <>
          <span aria-hidden="true" className={`invisible col-start-1 row-start-1 ${STATE_TEXT}`}>
            <StateContent
              verdict="library"
              words={tr('editor.libraryStateLibraryIn', { program })}
              still
            />
          </span>
          <span
            data-testid={testid}
            aria-hidden="true"
            className={`invisible col-start-1 row-start-1 ${STATE_TEXT}`}
          >
            {tr(ABSENT_EVERYWHERE)}
          </span>
        </>
      )}
    </>
  )
}

// Said by the header only, when no library has the track: one row lacking it says nothing
// about the copies the others hold.
const ABSENT_EVERYWHERE = 'editor.libraryStateAbsentEverywhere'

function rowWords(row: LibraryRow, verdict: LibraryVerdict, tr: TFunction): string {
  if (verdict === 'several') return tr(STATE.several.label, { count: row.copies?.length ?? 2 })
  return tr(STATE[verdict].label)
}

// Folded, the header is all there is, so another version carries its length there too; open,
// the row already shows it beside the format.
function headerWordsOf(row: LibraryRow, verdict: LibraryVerdict, open: boolean, tr: TFunction) {
  if (verdict === 'different' && !open && row.durationSec != null) {
    return tr('editor.libraryStateDifferent', { duration: formatTime(row.durationSec) })
  }
  return rowWords(row, verdict, tr)
}

// Too narrow for the name and the state side by side, the state drops to a line of its own
// under the format; the break is set by the panel's width, never by the state, so a row keeps
// its shape while the measurement lands.
const rowClass =
  'flex w-full items-center gap-x-2.5 gap-y-1 pr-3 py-2 text-left text-xs @max-[22rem]:flex-wrap'
// A hairline between programs, never between a row and its own comparison below it.
const ruled = 'border-t border-[var(--color-line)]'

// A row still searching, or one that lacks the track, has a state to say even with no copy to
// compare, so the header keeps a place for it.
const waitsOrLacks = (verdict: LibraryVerdict | null): boolean =>
  verdict === 'searching' || verdict === 'absent'

// A tied copy has no icon of its own: it sits under its library's row, in line with its name.
function LibraryRowItem({
  row,
  showState,
  first,
  nested = false,
}: {
  row: LibraryRow
  showState: boolean
  first: boolean
  nested?: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const comparisonId = useId()
  const { verdict, comparison, copies } = row
  const opens = !!comparison || !!copies
  const open = copies ? !!row.copiesOpen : row.comparisonOpen
  const LibraryIcon = SOURCE_ICON[row.id]
  // The same length as this file says nothing; another version is told apart by it.
  const duration =
    verdict === 'different' && row.durationSec != null ? formatTime(row.durationSec) : null
  // A settled row with nothing under its name keeps the two lines' height, so the card stays
  // as tall as before the search (the name's line and the smaller format's), but drops the empty
  // line and centres the name beside its state. The name goes down by half the format's line
  // with a transform rather than by the grid's alignment, so it slides there when a search
  // ends without a copy instead of dropping in one frame. Only the way down is eased: on the
  // way back up a format lands under the name at once, and a name still sliding would cross it.
  const nameOnly = !row.format && !duration && (verdict === 'absent' || verdict === 'missing')
  const rowContent = (
    <>
      {!nested && (
        <span
          data-testid="library-row-icon"
          data-source={row.id}
          role="img"
          aria-label={row.name}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--color-panel-2)] text-fg-dim"
        >
          <LibraryIcon size={14} />
        </span>
      )}
      <span
        data-testid="library-row-name"
        data-centred={nameOnly}
        className={`grid min-w-0 flex-1 content-start leading-[1.3] ${nameOnly ? 'min-h-[calc(1.3em+1.3*var(--text-label))]' : ''}`}
      >
        <span
          data-testid="library-row-name-line"
          className={`min-h-[1.3em] truncate text-fg ${nameOnly ? 'transition-[translate] duration-200 ease-standard motion-reduce:transition-none' : ''}`}
          style={nameOnly ? { translate: '0 calc(0.65 * var(--text-label))' } : undefined}
        >
          {row.name}
        </span>
        {!nameOnly && (row.format || duration || row.comparable || verdict === 'searching') && (
          <span
            data-testid="library-row-meta"
            className="min-h-[1.3em] truncate text-label text-fg-faint tabular-nums"
          >
            {row.format && <span data-testid="library-row-format">{row.format}</span>}
            {row.format && duration && ' · '}
            {duration && (
              <span data-testid="library-row-duration" className="text-fg">
                {duration}
              </span>
            )}
          </span>
        )}
      </span>
      {showState && (verdict || row.comparable) && (
        <span
          data-testid="library-row-state-slot"
          className={`grid min-h-4 shrink-0 justify-items-end @max-[22rem]:order-last @max-[22rem]:basis-full @max-[22rem]:justify-items-start ${nested ? '' : '@max-[22rem]:pl-[34px]'}`}
        >
          <StateSizers testid="library-row-state-sizer" />
          {verdict && (
            <StatePill
              testid="library-row-state"
              verdict={verdict}
              words={rowWords(row, verdict, tr)}
              detail={row.detail}
            />
          )}
        </span>
      )}
      {(opens || verdict || row.comparable) && (
        <span data-testid="library-row-chevron-slot" className="flex h-3 w-3 shrink-0">
          {opens && (
            <ChevronRight
              className={`h-3 w-3 text-fg-faint transition-transform ${open ? 'rotate-90' : ''}`}
              aria-hidden="true"
            />
          )}
        </span>
      )}
    </>
  )
  const testid = nested ? 'library-copy-row' : 'library-row'
  // 12px of padding, the 24px icon and the 10px gap: a tied copy starts where its library's
  // name does, and its comparison with it.
  const inset = nested ? 'pl-[46px]' : 'pl-3'
  return (
    <>
      {opens ? (
        <button
          type="button"
          data-testid={testid}
          data-row={row.id}
          aria-expanded={open}
          aria-controls={comparisonId}
          onClick={copies ? row.onToggleCopies : row.onToggleComparison}
          className={`hover:bg-[var(--color-hover)] focus-visible:shadow-[inset_0_0_0_2px_var(--color-accent)] ${first ? '' : ruled} ${inset} ${rowClass}`}
        >
          {rowContent}
        </button>
      ) : (
        <div
          data-testid={testid}
          data-row={row.id}
          className={`${first ? '' : ruled} ${inset} ${rowClass}`}
        >
          {rowContent}
        </div>
      )}
      {comparison && row.comparisonOpen && (
        <div id={comparisonId} className={`pr-3 pb-3 ${nested ? 'pl-[34px]' : ''}`}>
          {comparison}
        </div>
      )}
      {copies && open && (
        <div id={comparisonId}>
          {copies.map((copy, index) => (
            <LibraryRowItem
              // biome-ignore lint/suspicious/noArrayIndexKey: tied copies have no key of their own here and never reorder.
              key={index}
              row={copy}
              showState
              first={false}
              nested
            />
          ))}
        </div>
      )}
    </>
  )
}

// Folded, the tied copies say the state that matters: a better copy in any of them, or the
// state they all share once settled. Otherwise the row counts them. The state goes up with
// its reason, and another version with the length the copies share, as a single copy's would.
function tiedState(row: LibraryRow): Pick<LibraryRow, 'verdict' | 'detail' | 'durationSec'> {
  const copies = row.copies ?? []
  const better = copies.find((copy) => copy.verdict === 'library')
  if (better) return { verdict: 'library', detail: better.detail, durationSec: undefined }
  const [first] = copies
  if (
    !first?.verdict ||
    first.verdict === 'measuring' ||
    copies.some((copy) => copy.verdict !== first.verdict)
  )
    return row
  const lengths = new Set(
    copies.map((copy) => (copy.durationSec == null ? undefined : formatTime(copy.durationSec))),
  )
  return {
    verdict: first.verdict,
    detail:
      [...new Set(copies.map((copy) => copy.detail).filter((d): d is string => !!d))].join(' ') ||
      undefined,
    durationSec: lengths.size === 1 ? first.durationSec : undefined,
  }
}

// States about one copy rather than about the open file never ride up to the header.
const ROW_ONLY: LibraryVerdict[] = [
  'thisFile',
  'missing',
  'unreadable',
  'unmeasurable',
  'several',
  'searching',
  'absent',
]

// The state every copy shares, with the length when it is another version of one length, as
// it is shown. «Comparing» is shared only when every copy is comparing, so the common case of
// one copy keeps its place in the header until the verdict lands; with only some comparing the
// header would settle and then jump.
function sharedState(rows: LibraryRow[]): LibraryRow | null {
  const [first] = rows.filter((row) => row.verdict || row.comparable)
  if (!first?.verdict || ROW_ONLY.includes(first.verdict)) return null
  const shown = (row: LibraryRow): string | undefined =>
    row.durationSec == null ? undefined : formatTime(row.durationSec)
  const same = rows.every(
    (row) =>
      !(row.verdict || row.comparable) ||
      (row.verdict === first.verdict &&
        (first.verdict !== 'different' || shown(row) === shown(first))),
  )
  return same ? first : null
}

export function LibrarySection({ open, onToggle, rows: given }: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const rows = given.map((row) => (row.copies ? { ...row, ...tiedState(row) } : row))
  const shared = sharedState(rows)
  const absentEverywhere = rows.every((row) => row.verdict === 'absent')
  const verdict = absentEverywhere
    ? 'absent'
    : (shared?.verdict ?? aggregateLibraryVerdict(rows.map((row) => row.verdict)))
  const leading = shared ?? rows.find((row) => row.verdict === verdict)
  // Rows that went up to the header lose their pills, so their reasons go up with them.
  const detail = shared
    ? [...new Set(rows.map((row) => row.detail).filter((d): d is string => !!d))].join(' ') ||
      undefined
    : leading?.detail
  const canCarryState = rows.some((row) => row.comparable || waitsOrLacks(row.verdict))
  // Open with settled rows in different states, no state will ever go up to the header, and
  // the place kept for it showed as an empty gap under the title in a narrow panel. While a
  // row is still pending and the settled ones agree, the rows may yet agree, so the place
  // stays and nothing grows later.
  const pending = (row: LibraryRow): boolean =>
    row.verdict === null || row.verdict === 'measuring' || row.verdict === 'searching'
  const settled = new Set(rows.filter((row) => !pending(row)).map((row) => row.verdict))
  const headerMayCarryState =
    shared !== null ||
    absentEverywhere ||
    !open ||
    (settled.size <= 1 &&
      rows.some((row) => (row.comparable || row.verdict === 'searching') && pending(row)))
  const longestName = rows.reduce(
    (long, row) => (row.name.length > long.length ? row.name : long),
    '',
  )
  // A state every copy shares is said once, here, open or folded. Otherwise each row says its
  // own and, folded, the header says the state that most needs the reader.
  const headerWords = absentEverywhere
    ? tr(ABSENT_EVERYWHERE)
    : shared
      ? headerWordsOf(shared, shared.verdict as LibraryVerdict, open, tr)
      : verdict === 'library' && leading
        ? tr('editor.libraryStateLibraryIn', { program: leading.name })
        : verdict
          ? tr(STATE[verdict].label)
          : ''
  return (
    <div data-testid="library-section" className={`relative ${SECTION_ROOT}`}>
      <SectionHeader
        sectionId="library"
        title={tr('editor.librarySectionTitle')}
        open={open}
        onToggle={onToggle}
        status={
          canCarryState &&
          headerMayCarryState && (
            <span data-testid="library-verdict-slot" className="grid justify-items-start">
              <StateSizers testid="library-verdict-sizer" program={longestName} />
              {(shared || absentEverywhere || !open) && verdict && (
                <StatePill
                  testid="library-verdict"
                  verdict={verdict}
                  words={headerWords}
                  detail={detail}
                />
              )}
            </span>
          )
        }
      />
      <SectionBody open={open}>
        <div className="mt-2 @container">
          <div
            data-testid="library-rows"
            className="w-full overflow-hidden rounded-lg bg-[var(--color-field)] ring-1 ring-[var(--color-line)] ring-inset"
          >
            {rows.map((row, index) => (
              <LibraryRowItem key={row.id} row={row} showState={!shared} first={index === 0} />
            ))}
          </div>
        </div>
      </SectionBody>
    </div>
  )
}
