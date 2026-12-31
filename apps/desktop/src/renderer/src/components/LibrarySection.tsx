import type { TFunction } from 'i18next'
import { ChevronRight, Loader2 } from 'lucide-react'
import type React from 'react'
import { useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlaylistSource } from '../../../shared/types'
import { formatTime } from '../lib/duration'
import { aggregateLibraryVerdict } from '../lib/libraryVerdict'
import { formatUpTo } from '../lib/numberFormat'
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
  // The library itself, not this copy, could not be read.
  | 'unread'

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
  unread: {
    label: 'editor.libraryStateUnreadable',
    tone: 'text-[var(--color-warn-label)]',
    mark: true,
  },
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
  'unread',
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

// The longest formats a copy shows, a lossless one behind the length of another version and a
// lossy one, unseen in the format's place so it is as wide in every row and the states beside
// it line up.
function FormatSizers() {
  const { t: tr, i18n } = useTranslation()
  const khz = (value: number) => `${formatUpTo(value, 1, i18n.language)} kHz`
  return (
    <>
      {[
        `00:00 · AIFF · ${tr('editor.propBitDepthValue', { bits: 24 })} · ${khz(192)}`,
        `MP3 · ${tr('editor.propBitrateValue', { kbps: 320 })} · ${khz(44.1)}`,
      ].map((words) => (
        <span
          key={words}
          data-testid="library-row-meta-sizer"
          aria-hidden="true"
          className="invisible col-start-1 row-start-1 whitespace-nowrap"
        >
          {words}
        </span>
      ))}
    </>
  )
}

// One line tall and clipped: a figure that does not fit wraps out of sight whole, from the last
// one, instead of leaving half a number. Resting on the row's facts still says them all.
function FormatFigures({ format, duration }: { format: string; duration: string | null }) {
  const figures = [
    ...(duration ? [{ words: duration, length: true }] : []),
    ...(format ? format.split(' · ').map((words) => ({ words, length: false })) : []),
  ]
  const shown = (figure: (typeof figures)[number], index: number) => (
    <span key={figure.words} data-testid="library-row-figure" className="whitespace-pre">
      {index > 0 && ' · '}
      {figure.length ? (
        <span data-testid="library-row-duration" className="text-fg">
          {figure.words}
        </span>
      ) : (
        figure.words
      )}
    </span>
  )
  return (
    <span
      data-testid={format ? 'library-row-format' : undefined}
      data-cuttable
      className="col-start-1 row-start-1 flex h-4 max-w-full flex-wrap justify-end overflow-hidden"
    >
      {/* The first on the line never wraps, so without this the last figure left was cut to a
      letter in the narrowest panel. */}
      <span className="h-4" />
      {figures.map(shown)}
    </span>
  )
}

// A format squeezed to no width at all has nothing left to overflow, so that counts as cut too.
function isCut(el: Element): boolean {
  return (
    el.clientWidth === 0 || el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight
  )
}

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

// Always one line, so a state is never out of line with the program it speaks of. Too narrow
// for everything, the format gives way (FormatFigures), and the name is cut only once the format
// is gone. Every row has the same places, each
// as wide as its longest text, from the start, so the panel's width alone decides how much of the
// format shows: the same in every row, and nothing changes shape when a state lands on it.
const rowClass = 'flex min-h-9.25 w-full items-center gap-x-2.5 pr-3 py-1.5 text-left text-xs'
const BAR = 'skeleton-sweep block rounded bg-[var(--color-panel-2)]'
// A hairline between programs, never between a row and its own comparison below it.
const ruled = 'border-t border-[var(--color-line)]'

// A row still searching, one that lacks the track or one whose library went unread has a state to
// say even with no copy to compare, so the header keeps a place for it.
const waitsOrLacks = (verdict: LibraryVerdict | null): boolean =>
  verdict === 'searching' || verdict === 'absent' || verdict === 'unread'

// A tied copy has no icon of its own: it sits under its library's row, in line with its name.
function LibraryRowItem({
  row,
  names,
  showState,
  first,
  nested = false,
}: {
  row: LibraryRow
  names: string[]
  showState: boolean
  first: boolean
  nested?: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const comparisonId = useId()
  const nameRef = useRef<HTMLSpanElement>(null)
  const { verdict, comparison, copies } = row
  const opens = !!comparison || !!copies
  const open = copies ? !!row.copiesOpen : row.comparisonOpen
  const LibraryIcon = SOURCE_ICON[row.id]
  // The same length as this file says nothing; another version is told apart by it.
  const duration =
    verdict === 'different' && row.durationSec != null ? formatTime(row.durationSec) : null
  const awaitsFormat =
    verdict === 'searching' || (row.comparable && (verdict === null || verdict === 'measuring'))
  // The row ends in words, flush with its edge at any width. That is the format: a state every
  // row shares goes up to the header and would leave the end empty. A row with no format to
  // wait for ends in its state instead. A tied copy always says its own, so it ends in it too.
  const stateAtEnd = nested || !(row.format || duration || awaitsFormat)
  const cutWords = (
    <Tooltip
      label={[row.name, duration, row.format].filter(Boolean).join(' · ')}
      showIf={() =>
        [...(nameRef.current?.parentElement?.querySelectorAll('[data-cuttable]') ?? [])].some(isCut)
      }
    />
  )
  const state = showState && (
    <span
      data-testid="library-row-state-slot"
      data-end={stateAtEnd}
      className="grid min-h-4 shrink-0 justify-items-end"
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
  )
  const rowContent = (
    <>
      <span
        ref={nameRef}
        data-testid="library-row-facts"
        className="flex min-w-0 flex-auto items-center gap-x-2.5"
      >
        {cutWords}
        {!nested && (
          <span
            data-testid="library-row-icon"
            data-source={row.id}
            role="img"
            aria-label={row.name}
            className="flex h-4 w-4 shrink-0 items-center justify-center text-fg-faint"
          >
            <LibraryIcon size={14} />
          </span>
        )}
        <span className="grid min-w-0 flex-auto grid-cols-[minmax(0,1fr)] overflow-hidden text-sm whitespace-nowrap text-fg">
          {names.map((name) => (
            <span
              key={name}
              data-testid="library-row-name-sizer"
              aria-hidden="true"
              className="invisible col-start-1 row-start-1 pr-4.5"
            >
              {name}
            </span>
          ))}
          {/* Beside the name, not at the end of the row: there, the rows that open nothing kept
          an empty place after their state, which read as out of line. The sizers' padding is
          this gap and the chevron. */}
          <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-x-1.5">
            {/* Beside a state in the narrowest panel a name was down to one letter: the icon
            says the program alone, and the tooltip its name. */}
            <span
              data-testid="library-row-name"
              data-cuttable
              className={`min-w-0 truncate ${showState && !nested ? '@max-[16rem]:hidden' : ''}`}
            >
              {row.name}
            </span>
            <span data-testid="library-row-chevron-slot" className="flex h-3 w-3 shrink-0">
              {opens && (
                <ChevronRight
                  className={`h-3 w-3 text-fg-faint transition-transform ${open ? 'rotate-90' : ''}`}
                  aria-hidden="true"
                />
              )}
            </span>
          </span>
        </span>
        {nested && (row.format || duration || awaitsFormat) && (
          <span
            data-testid="library-row-meta"
            className="max-w-1/2 shrink-0 truncate text-fg-faint tabular-nums"
            data-cuttable
          >
            {row.format && <span data-testid="library-row-format">{row.format}</span>}
            {row.format && duration && ' · '}
            {duration && (
              <span data-testid="library-row-duration" className="text-fg">
                {duration}
              </span>
            )}
            {!row.format && !duration && (
              <span
                data-testid="library-row-format-skeleton"
                className={`h-2.5 w-24 max-w-full ${BAR}`}
              />
            )}
          </span>
        )}
      </span>
      {stateAtEnd ? (
        state
      ) : (
        // One line tall and clipped: a format without room for its first figure wraps out of
        // sight whole, and the state it leaves takes the end of the row.
        <span
          data-cuttable
          className="flex h-4 min-w-min shrink-[9999] flex-wrap justify-end gap-x-2.5 overflow-hidden"
        >
          {state}
          <span
            data-testid="library-row-meta"
            className="grid min-w-0 max-w-max shrink grow basis-10 grid-cols-[minmax(0,auto)] justify-items-end overflow-hidden text-fg-faint tabular-nums"
          >
            {cutWords}
            <FormatSizers />
            {awaitsFormat && !row.format && !duration ? (
              <span
                data-testid="library-row-format-skeleton"
                className={`col-start-1 row-start-1 h-2.5 w-24 max-w-full self-center ${BAR}`}
              />
            ) : (
              <FormatFigures format={row.format} duration={duration} />
            )}
          </span>
        </span>
      )}
    </>
  )
  const testid = nested ? 'library-copy-row' : 'library-row'
  // 12px of padding, the 16px icon and the 10px gap: a tied copy starts where its library's
  // name does, and its comparison with it.
  const inset = nested ? 'pl-[38px]' : 'pl-3'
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
        <div id={comparisonId} className={`pr-3 pb-3 ${nested ? 'pl-[26px]' : ''}`}>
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
              names={[]}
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

// States about one copy rather than about the open file never ride up to the header. Searching
// does when every library is searching: one wait, said once instead of a spinner per row.
const ROW_ONLY: LibraryVerdict[] = [
  'thisFile',
  'missing',
  'unreadable',
  'unmeasurable',
  'several',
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
  // Every program's name, set unseen in each row's name so all rows leave the format the same
  // width. A tied copy can carry a file name, so it is only as wide as its own.
  const names = [...new Set(rows.map((row) => row.name))]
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
        <div className="mt-2">
          <div data-testid="library-rows" className="@container -mx-3">
            {rows.map((row, index) => (
              <LibraryRowItem
                key={row.id}
                row={row}
                names={names}
                showState={!shared}
                first={index === 0}
              />
            ))}
          </div>
        </div>
      </SectionBody>
    </div>
  )
}
