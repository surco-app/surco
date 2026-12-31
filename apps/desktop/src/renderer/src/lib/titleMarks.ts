import type { ReplaceShift } from '../../../shared/replaceShift'
import type { TrackItem } from '../types'
import { activeCleanups } from './autoClean'
import type { AutoMark } from './cueSession'
import { isStale } from './dirty'
import type { DuplicateRank } from './duplicateRanks'
import type { GridNote } from './gridNote'
import { hasStagedEdits } from './sessionEdits'
import { flagsRow } from './trackOutcomes'

// The room a row's title cell draws after its text, worked out from the same facts the row
// draws its marks from (see lineMarks, noteMark and marks in TrackList's TrackRow), so a
// fitted Title holds rows that are off screen and not in the DOM. Only the note and the Auto marcar chip carry
// text, left for the caller to measure in their fonts; line and tail hold the rest in px.
export interface TitleMarks {
  // The cues dot and the chip's frame, each with the gap before it.
  line: number
  // What the marks box holds, bar the note's text: the marks with their gaps, the gap after
  // the note and the review spark's room.
  tail: number
  note?: string
  proposals?: number
}

export interface TitleRow {
  text: string
  marks: TitleMarks
}

// The row's own props of the same names (TrackRow), as TrackList hands them to it.
export interface TitleMarkFacts {
  played: boolean
  matched: boolean
  cuesUnsaved: boolean
  backupAt?: number
  duplicate?: DuplicateRank
  replaced?: ReplaceShift
  autoMark?: AutoMark
  note?: GridNote | GridNote[]
}

// Every mark the title cell can draw after its text, each named for the one in TrackRow.
export type TitleMark =
  | 'cuesUnsaved'
  | 'proposals'
  | 'note'
  | 'readFailed'
  | 'outcome'
  | 'verifyMismatch'
  | 'unsaved'
  | 'played'
  | 'backup'
  | 'autoMatched'
  | 'cleaned'
  | 'duplicate'
  | 'matched'
  | 'keptInPlace'
  | 'replaced'
  | 'reviewSpark'

// gap-2 between the cell's parts and gap-x-2 between the marks, h-3 icons, h-1.5 dots, the
// chip's px-1.5 and 1 px border each side, and the w-3 the review spark lands on.
export const MARK_GAP_PX = 8
export const MARK_ICON_PX = 12
export const MARK_DOT_PX = 6
export const NOTE_ARROW_GAP_PX = 4
export const CHIP_FRAME_PX = 14
export const SPARK_ROOM_PX = 12

const ICONS: ReadonlySet<TitleMark> = new Set<TitleMark>([
  'readFailed',
  'outcome',
  'played',
  'backup',
  'autoMatched',
  'cleaned',
  'duplicate',
  'matched',
  'keptInPlace',
  'replaced',
])
const DOTS: ReadonlySet<TitleMark> = new Set<TitleMark>(['verifyMismatch', 'unsaved'])

export function titleMarksIn(t: TrackItem, facts: TitleMarkFacts): TitleMark[] {
  const shown: [TitleMark, unknown][] = [
    ['cuesUnsaved', facts.cuesUnsaved],
    ['proposals', facts.autoMark?.kind === 'proposed'],
    ['note', [facts.note ?? []].flat().length > 0],
    ['readFailed', t.analyzeFailed || t.metaFileMissing || t.metaReadFailed],
    ['outcome', flagsRow(t.outcomes)],
    ['verifyMismatch', t.verification?.status === 'mismatch'],
    ['unsaved', !isStale(t) && hasStagedEdits(t)],
    ['played', facts.played],
    ['backup', facts.backupAt !== undefined],
    ['autoMatched', t.autoMatched],
    ['cleaned', activeCleanups(t).length > 0],
    ['duplicate', facts.duplicate],
    ['matched', facts.matched],
    ['keptInPlace', t.keptInPlace],
    ['replaced', facts.replaced],
    ['reviewSpark', !t.autoMatched && t.matchReview && !t.matched],
  ]
  return shown.filter(([, on]) => Boolean(on)).map(([mark]) => mark)
}

export function titleMarksOf(t: TrackItem, facts: TitleMarkFacts): TitleMarks {
  const shown = titleMarksIn(t, facts)
  const has = (mark: TitleMark): boolean => shown.includes(mark)
  const icons = shown.filter((m) => ICONS.has(m)).length
  const dots = shown.filter((m) => DOTS.has(m)).length
  const count = icons + dots
  const notes = [facts.note ?? []].flat()
  const proposals =
    facts.autoMark?.kind === 'proposed' ? facts.autoMark.proposals.length : undefined
  return {
    line:
      (has('cuesUnsaved') ? MARK_DOT_PX + MARK_GAP_PX : 0) +
      (has('proposals') ? CHIP_FRAME_PX + MARK_GAP_PX : 0),
    tail:
      icons * MARK_ICON_PX +
      dots * MARK_DOT_PX +
      Math.max(0, count - 1) * MARK_GAP_PX +
      (has('note') ? MARK_GAP_PX * notes.length : 0) +
      notes.filter((n) => n.side).length * (MARK_ICON_PX + NOTE_ARROW_GAP_PX) +
      (has('reviewSpark') ? MARK_GAP_PX + SPARK_ROOM_PX : 0),
    note: notes.length > 0 ? notes.map((n) => n.text).join('') : undefined,
    proposals,
  }
}

// The marks box is always drawn, so the gap before it always takes its 8 px, and it takes at
// most half the cell (max-w-[50%]), so the cell is at least twice the box or its marks fold.
export function titleCellWidth(
  text: number,
  marks: TitleMarks,
  noteWidth: number,
  chipWidth: number,
): number {
  const box = marks.tail + noteWidth
  return Math.max(text + marks.line + chipWidth + MARK_GAP_PX + box, 2 * box)
}
