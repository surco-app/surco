import { type EditableGrid, gridBeats } from './gridEdit'
import type { AudioLengths } from './otherAudio'

export type GridReview =
  | { kind: 'tempo'; heardBpm: number; programBpm: number }
  | { kind: 'cueJump'; ms: number }
  // Null where the grid could not be measured: there is no figure to tell.
  | { kind: 'noBetter'; beforeMs: number | null; afterMs: number | null }
  // The fit would cut a grid of one tempo into stretches, which only the DJ saves: the batch
  // leaves the track as it is, and the editor lays the split unsaved.
  | { kind: 'split' }
  // The batch leaves the grid as it is, and Cuadrar in the editor lays it. beforeMs as noBetter's.
  | { kind: 'editor'; beforeMs: number | null }

export type GridAside =
  | GridReview
  | { kind: 'gate'; key: string }
  | { kind: 'unsaved' }
  | { kind: 'locked' }
  // The program's analysis is of another audio (otherAudio.ts): only analysing it again mends it.
  | { kind: 'otherAudio' }
  // The analysis is of this recording a few frames off its file (otherAudio.ts shiftedAudio):
  // its grid and cues sit off the music until relocated, or until the DJ says it does not matter.
  | { kind: 'shiftedAudio' }

export interface GridWas {
  grid: EditableGrid
  cues: { ms: number; kind: number; color: number | null }[]
  flowId: string
}

export interface GridLeft {
  grid: EditableGrid
  cues: { ms: number; kind: number }[]
}

const SAME_MS = 1

// Each cue stands for one of the others: two on one spot are not two apart.
export function cuesAsLeft(cues: { ms: number; kind: number }[], left: GridLeft['cues']): boolean {
  if (cues.length !== left.length) return false
  const free = [...left]
  for (const cue of cues) {
    const at = free.findIndex((c) => c.kind === cue.kind && Math.abs(c.ms - cue.ms) <= SAME_MS)
    if (at === -1) return false
    free.splice(at, 1)
  }
  return true
}

// Told beat by beat and not by tempo and anchor: rekordbox keeps each beat as a whole
// millisecond, and the line fitted through those is never the numbers Surco saved.
export function beatsAsLeft(beats: { ms: number; beat: number }[], grid: EditableGrid): boolean {
  if (beats.length === 0) return false
  const drawn = gridBeats(grid, beats[beats.length - 1].ms + SAME_MS)
  // A beat a fraction before 0 is drawn at 0. Traktor and Engine DJ read from 0 on and hand
  // the grid back without it.
  const before0 = drawn.length > 1 && drawn[1].ms - 60000 / grid.bpm < 0
  const left = before0 && drawn.length === beats.length + 1 ? drawn.slice(1) : drawn
  return (
    left.length === beats.length &&
    left.every((b, i) => b.beat === beats[i].beat && Math.abs(b.ms - beats[i].ms) <= SAME_MS)
  )
}

export function readsAsLeft(
  read: { grid: { ms: number; beat: number }[]; cues: { ms: number; kind: number }[] },
  left: GridLeft,
): boolean {
  return beatsAsLeft(read.grid, left.grid) && cuesAsLeft(read.cues, left.cues)
}

// A content id names a track inside one collection: in another rekordbox database, or another
// Traktor collection, the same id is another track.
export interface GridRef {
  collection: string
  contentId: string
}

export const gridReviewKey = ({ collection, contentId }: GridRef): string =>
  `${collection}\0${contentId}`

export function gridRefOf(key: string): GridRef {
  const at = key.indexOf('\0')
  return { collection: key.slice(0, at), contentId: key.slice(at + 1) }
}

// The grid Cuadrar would lay on a set-aside track, already judged as Cuadrar judges it. on is
// the program's grid fingerprint it was fitted on: on another grid it is no longer the answer.
export interface GridProposal {
  grid: EditableGrid
  heardBpm: number
  on: string
}

export interface GridReviewEntry extends GridRef {
  // Where the track's file was when the entry was written, to show it and to save it back:
  // the track itself is told by its content id.
  path: string
  label: string
  at: number
  state:
    | {
        kind: 'adjusted'
        beforeMs: number | null
        afterMs: number | null
        zones: number
        was: GridWas
        left: GridLeft
      }
    | { kind: 'aside'; reason: GridAside; proposed?: GridProposal }
}

// Every other reason is one Cuadrar refuses or the DJ locked: there is nothing to accept.
export const mayPropose = (reason: GridAside): boolean =>
  reason.kind === 'split' || reason.kind === 'editor' || reason.kind === 'unsaved'

export const OTHER_AUDIO_ASIDE: GridReviewEntry['state'] = {
  kind: 'aside',
  reason: { kind: 'otherAudio' },
}

export interface GridReviews {
  entries: GridReviewEntry[]
  // The fingerprint of the grid accepted for each track, by gridReviewKey.
  accepted: Record<string, string>
  // The audio each track was reviewed on as analysed a few frames off its file, by
  // gridReviewKey. Apart from the accepted grids: that Revisada answers the audio, and the
  // batch goes on working the grid.
  audioReviewed?: Record<string, string>
}

type Fields = Record<string, unknown>

const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isName = (v: unknown): v is string => typeof v === 'string' && v !== ''

// Serato and VirtualDJ have one library each, so their collection is the empty name.
const namesTrack = (v: Fields): boolean => typeof v.collection === 'string' && isName(v.contentId)

export const isGridRef = (v: unknown): v is GridRef => isObject(v) && namesTrack(v)
const areNumbers = (x: Fields, keys: string[]): boolean => keys.every((k) => isNumber(x[k]))
const areMeasures = (x: Fields): boolean =>
  [x.beforeMs, x.afterMs].every((ms) => ms === null || isNumber(ms))

const isGrid = (v: unknown): boolean =>
  isObject(v) &&
  areNumbers(v, ['bpm', 'anchorMs']) &&
  (v.zones === undefined ||
    (Array.isArray(v.zones) &&
      v.zones.every((z) => isObject(z) && areNumbers(z, ['fromMs', 'bpm', 'anchorMs']))))

const isWas = (v: unknown): boolean =>
  isObject(v) &&
  isGrid(v.grid) &&
  typeof v.flowId === 'string' &&
  Array.isArray(v.cues) &&
  v.cues.every(
    (c) => isObject(c) && areNumbers(c, ['ms', 'kind']) && (c.color === null || isNumber(c.color)),
  )

const isLeft = (v: unknown): boolean =>
  isObject(v) &&
  isGrid(v.grid) &&
  Array.isArray(v.cues) &&
  v.cues.every((c) => isObject(c) && areNumbers(c, ['ms', 'kind']))

function isAside(v: unknown): boolean {
  if (!isObject(v)) return false
  if (v.kind === 'tempo') return areNumbers(v, ['heardBpm', 'programBpm'])
  if (v.kind === 'cueJump') return isNumber(v.ms)
  if (v.kind === 'noBetter') return areMeasures(v)
  if (v.kind === 'editor') return v.beforeMs === null || isNumber(v.beforeMs)
  if (v.kind === 'unsaved' || v.kind === 'locked' || v.kind === 'split') return true
  if (v.kind === 'otherAudio' || v.kind === 'shiftedAudio') return true
  return v.kind === 'gate' && isName(v.key)
}

function isState(v: unknown): boolean {
  if (!isObject(v)) return false
  if (v.kind === 'aside') return isAside(v.reason)
  return (
    v.kind === 'adjusted' && areMeasures(v) && isNumber(v.zones) && isWas(v.was) && isLeft(v.left)
  )
}

export function isGridReviewEntry(e: unknown): e is GridReviewEntry {
  return (
    isObject(e) &&
    namesTrack(e) &&
    isName(e.path) &&
    typeof e.label === 'string' &&
    isNumber(e.at) &&
    isState(e.state)
  )
}

// Read apart from isGridReviewEntry: a proposal gone bad costs only the proposal, and the
// track stays in To review.
export function proposalOf(entry: GridReviewEntry): GridProposal | null {
  if (entry.state.kind !== 'aside') return null
  const p: unknown = entry.state.proposed
  return isObject(p) && isGrid(p.grid) && isNumber(p.heardBpm) && isName(p.on)
    ? { grid: p.grid as EditableGrid, heardBpm: p.heardBpm, on: p.on }
    : null
}

// The two lengths the verdict was told by: either one another (the file edited again, or
// analysed again in the program) and the track is looked at anew. Not the grid: the batch
// works the grid of a reviewed track, and its own save must not bring the track back.
export const reviewedAudioOf = ({ analysisMs, fileMs }: AudioLengths): string =>
  `${analysisMs}:${fileMs}`

// By content id alone: the same id in another collection with the very same two lengths is not
// a track there is.
export function audioReviewedIn(
  reviews: GridReviews | undefined,
  contentId: string,
  read: AudioLengths,
): boolean {
  const audio = reviewedAudioOf(read)
  return Object.entries(reviews?.audioReviewed ?? {}).some(
    ([key, reviewed]) => reviewed === audio && gridRefOf(key).contentId === contentId,
  )
}
