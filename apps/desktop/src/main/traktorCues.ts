import { HOT_KINDS } from '../shared/cueRules'
import { gridFingerprint } from '../shared/gridEdit'
import { TRAKTOR_HOT_OFFSET, TRAKTOR_SLOTS, traktorKey } from '../shared/traktorContent'
import type { TrackCueRow, TrackCues } from '../shared/types'
import { cueFingerprint } from './rekordboxCues'
import { attr, findEntries } from './traktorNml'
import { rekordboxColorOf } from './traktorNmlCues'
import { TRAKTOR_TYPE_COLOR } from './traktorPlaylists'

const GRID_TYPE = 4
const CUE_TYPE = 0
const CUE_V2_RE = /<CUE_V2\b[^>]*?(?:\/>|>[\s\S]*?<\/CUE_V2>)/g

export interface TraktorCueElement {
  element: string
  start: number
  end: number
}

export type TraktorCueRow = TrackCueRow & TraktorCueElement

export function traktorEntryBlock(
  nml: string,
  key: string,
): { start: number; end: number; block: string } | null {
  const entry = findEntries(nml).find((e) => `${e.volume}${e.dir}${e.file}` === key)
  return entry
    ? { start: entry.start, end: entry.end, block: nml.slice(entry.start, entry.end) }
    : null
}

export function traktorCueElements(block: string): TraktorCueElement[] {
  return [...block.matchAll(CUE_V2_RE)].map((m) => ({
    element: m[0],
    start: m.index,
    end: m.index + m[0].length,
  }))
}

// Only a plain cue (TYPE 0) is a mark of the DJ: grid markers, loops, fades and load markers
// are read as loops, which never count. Traktor writes a button-0 cue named AutoGrid on analysis.
export function traktorHasDjCues(elements: TraktorCueElement[]): boolean {
  return elements.some(({ element }) => {
    if (Number(attr(element, 'TYPE')) !== CUE_TYPE) return false
    return !(attr(element, 'HOTCUE') === '0' && attr(element, 'NAME') === 'AutoGrid')
  })
}

// Every CUE_V2 in the ENTRY was read as one element, with only whitespace between them.
// An attribute holding a raw ">" (Traktor escapes it, other tools may not) breaks the
// match, and rewriting around it would drop the cue it hides.
export function traktorCuesIntact(block: string): boolean {
  const elements = traktorCueElements(block)
  if ((block.match(/<CUE_V2\b/g) ?? []).length !== elements.length) return false
  return elements.every(
    (el, i) => i === 0 || block.slice(elements[i - 1].end, el.start).trim() === '',
  )
}

export function traktorHotKind(hotcue: number): number | null {
  if (hotcue <= 0 || hotcue > TRAKTOR_SLOTS.kinds.length) return null
  return HOT_KINDS[hotcue - TRAKTOR_HOT_OFFSET] ?? null
}

// Each CUE_V2 is named by its place in the ENTRY, which stays unique where the button
// would not (every cue without one shares HOTCUE="-1"). Button 1 and the grid marker are Traktor's
// and stay out. A cue the DJ typed as fade, load or loop is marked loop, the flag the cue
// rules already treat as "leave exactly as it is".
export function traktorCueRows(block: string): TraktorCueRow[] {
  return traktorCueElements(block).flatMap((el, i): TraktorCueRow[] => {
    const type = Number(attr(el.element, 'TYPE'))
    const hotcue = Number(attr(el.element, 'HOTCUE') || '-1')
    // Traktor has no CALL: a cue without a button is the DJ's own marker, left untouched.
    const kind = traktorHotKind(hotcue)
    if (kind === null) return []
    return [
      {
        ...el,
        id: String(i),
        ms: Number(attr(el.element, 'START')),
        kind,
        color: rekordboxColorOf(TRAKTOR_TYPE_COLOR[type] ?? null),
        ...(type !== CUE_TYPE && { loop: true }),
      },
    ]
  })
}

// The cue on the one button past Surco's letters (button 8, letter H). The editor owns every
// row of traktorCueRows and writes those back, and a row for H there would be dropped on the
// next save, so H is only handed over for display: withTraktorCues copies it as it was.
function traktorUnslottedRows(block: string): TrackCueRow[] {
  const button = TRAKTOR_SLOTS.kinds.length + TRAKTOR_HOT_OFFSET
  return traktorCueElements(block).flatMap((el, i): TrackCueRow[] => {
    if (Number(attr(el.element, 'HOTCUE') || '-1') !== button) return []
    const type = Number(attr(el.element, 'TYPE'))
    return [
      {
        id: String(i),
        ms: Number(attr(el.element, 'START')),
        kind: HOT_KINDS[button - TRAKTOR_HOT_OFFSET],
        color: rekordboxColorOf(TRAKTOR_TYPE_COLOR[type] ?? null),
        ...(type !== CUE_TYPE && { loop: true }),
      },
    ]
  })
}

// Each grid marker is the first beat of a bar and the tempo from there to the next marker.
// The first one's beats also run back to the start of the track.
export function traktorGridOf(block: string, durationMs: number): { ms: number; beat: number }[] {
  const markers = traktorCueElements(block)
    .map((el) => el.element)
    .filter((el) => Number(attr(el, 'TYPE')) === GRID_TYPE)
    .map((el) => ({
      anchor: Number(attr(el, 'START')),
      bpm: Number(attr(el.match(/<GRID\b[^>]*>/)?.[0] ?? '', 'BPM')),
    }))
    .filter((m) => m.bpm > 0)
    .sort((a, b) => a.anchor - b.anchor)
  const grid: { ms: number; beat: number }[] = []
  markers.forEach(({ anchor, bpm }, i) => {
    const step = 60000 / bpm
    const next = markers[i + 1]?.anchor ?? Number.POSITIVE_INFINITY
    for (let n = i === 0 ? -Math.floor(anchor / step) : 0; ; n++) {
      const ms = anchor + n * step
      if (ms > durationMs || ms >= next) break
      grid.push({ ms, beat: (((n % 4) + 4) % 4) + 1 })
    }
  })
  return grid
}

export function readTraktorTrackCues(nml: string, contentId: string): TrackCues | null {
  const key = traktorKey(contentId)
  const entry = key === null ? null : traktorEntryBlock(nml, key)
  return entry ? traktorTrackCuesOf(entry.block, contentId) : null
}

export function traktorTrackCuesOf(block: string, contentId: string): TrackCues {
  const info = block.match(/<INFO\b[^>]*>/)?.[0] ?? ''
  const durationMs = (Number(attr(info, 'PLAYTIME_FLOAT') || attr(info, 'PLAYTIME')) || 0) * 1000
  const cues = traktorCueRows(block).map(({ id, ms, kind, color, loop }) => ({
    id,
    ms,
    kind,
    color,
    ...(loop && { loop }),
  }))
  const grid = traktorGridOf(block, durationMs)
  return {
    contentId,
    analysed: grid.length > 0,
    grid,
    gridFingerprint: gridFingerprint(grid),
    strong: [],
    phrases: [],
    cues,
    unslotted: traktorUnslottedRows(block),
    wave: null,
    durationMs,
    fingerprint: cueFingerprint(cues),
  }
}
