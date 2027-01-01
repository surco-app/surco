import { cueGridDrift } from '../shared/cueGrid'
import { HOT_KINDS } from '../shared/cueRules'
import { engineTrackId } from '../shared/engineContent'
import { gridFingerprint } from '../shared/gridEdit'
import { nearestHotCueColor } from '../shared/rekordboxCueColors'
import type { CueWaveColumn, TrackCueRow, TrackCues } from '../shared/types'
import {
  decodeBeatGrid,
  decodeLoops,
  decodeOverview,
  decodeQuickCues,
  decodeTrackData,
  type EngineBeatMarker,
  inflateEngineBlob,
} from './engineBlobs'
import type { EngineDb } from './enginePlaylists'
import { cueFingerprint } from './rekordboxCues'

export interface EnginePerformance {
  length: number | null
  trackData: Uint8Array | null
  beatData: Uint8Array | null
  quickCues: Uint8Array | null
  overviewWaveFormData: Uint8Array | null
  // Only whoever asks whether the track has any mark reads it.
  loops?: Uint8Array | null
}

function inflated<T>(blob: Uint8Array | null, decode: (raw: Buffer) => T | null): T | null {
  if (!blob || blob.length <= 4) return null
  try {
    return decode(inflateEngineBlob(blob))
  } catch {
    return null
  }
}

function eachBeat(
  markers: EngineBeatMarker[],
  sampleRate: number,
  durationMs: number,
  add: (ms: number, beat: number) => void,
): void {
  const sorted = [...markers].sort((a, b) => a.sample - b.sample)
  const push = (sample: number, beat: number): void => {
    const ms = (sample / sampleRate) * 1000
    if (ms >= 0 && ms <= durationMs) add(ms, beat)
  }
  sorted.forEach((a, i) => {
    const b = sorted[i + 1]
    if (!b) {
      push(a.sample, a.beat)
      return
    }
    const step = (b.sample - a.sample) / (b.beat - a.beat)
    for (let n = a.beat; n < b.beat; n++) push(a.sample + (n - a.beat) * step, n)
  })
}

function beatsOf(markers: EngineBeatMarker[], sampleRate: number, durationMs: number) {
  const grid: { ms: number; beat: number }[] = []
  eachBeat(markers, sampleRate, durationMs, (ms, beat) =>
    grid.push({ ms, beat: (((beat % 4) + 4) % 4) + 1 }),
  )
  return grid
}

export function engineHotCues(quickCues: Uint8Array | null, sampleRate: number): TrackCueRow[] {
  const decoded = inflated(quickCues, decodeQuickCues)
  if (!decoded) return []
  return decoded.slots.slice(0, HOT_KINDS.length).flatMap((slot, i) =>
    slot.cue
      ? [
          {
            id: String(i),
            ms: (slot.cue.sample / sampleRate) * 1000,
            kind: HOT_KINDS[i],
            color: nearestHotCueColor(slot.cue.argb),
          },
        ]
      : [],
  )
}

function marksLeftOut(perf: EnginePerformance, shown: number): boolean {
  if (perf.quickCues && perf.quickCues.length > 4) {
    const cues = inflated(perf.quickCues, decodeQuickCues)
    if (!cues || cues.slots.filter((s) => s.cue).length > shown) return true
    // After the slots comes the main cue: its sample, whether the DJ moved it, and the first beat.
    if (cues.tail[8]) return true
  }
  if (!perf.loops?.length) return false
  const loops = decodeLoops(Buffer.from(perf.loops))
  return !loops || loops.loops.some((l) => l.startSet || l.endSet)
}

function waveOf(overview: Uint8Array | null): CueWaveColumn[] | null {
  const decoded = inflated(overview, decodeOverview)
  if (!decoded || decoded.entries.length === 0) return null
  const peak = Math.max(...decoded.max, ...decoded.entries.map((e) => Math.max(...e))) || 1
  return decoded.entries.map((e) => ({ h: Math.min(1, Math.max(...e) / peak), rgb: null }))
}

function clockOf({ trackData, length }: Pick<EnginePerformance, 'trackData' | 'length'>) {
  const track = inflated(trackData, decodeTrackData)
  const sampleRate = track?.sampleRate ?? 0
  const durationMs =
    track && sampleRate > 0 ? (track.sampleCount / sampleRate) * 1000 : (length ?? 0) * 1000
  return { sampleRate, durationMs }
}

export function engineCuesOf(
  contentId: string,
  perf: EnginePerformance,
  options: { wave?: boolean } = {},
): TrackCues {
  const { sampleRate, durationMs } = clockOf(perf)
  const beats = inflated(perf.beatData, decodeBeatGrid)
  const grid = beats && sampleRate > 0 ? beatsOf(beats.markers, sampleRate, durationMs) : []
  const cues = sampleRate > 0 ? engineHotCues(perf.quickCues, sampleRate) : []
  const base = {
    contentId,
    strong: [],
    phrases: [],
    cues,
    durationMs,
    fingerprint: cueFingerprint(cues),
    ...(marksLeftOut(perf, cues.length) && { marksLeftOut: true as const }),
  }
  if (grid.length === 0)
    return { ...base, analysed: false, grid: [], gridFingerprint: '', wave: null }
  return {
    ...base,
    analysed: true,
    grid,
    gridFingerprint: gridFingerprint(grid),
    wave: options.wave === false ? null : waveOf(perf.overviewWaveFormData),
  }
}

export function readEnginePerformance(db: EngineDb, trackId: number): EnginePerformance | null {
  return (
    (db
      .prepare(
        `SELECT t.length, p.trackData, p.beatData, p.quickCues, p.overviewWaveFormData, p.loops
           FROM Track t LEFT JOIN PerformanceData p ON p.trackId = t.id WHERE t.id = ?`,
      )
      .get(trackId) as EnginePerformance | undefined) ?? null
  )
}

export function readEngineTrackCues(
  db: EngineDb,
  contentId: string,
  options: { wave?: boolean } = {},
): TrackCues | null {
  const trackId = engineTrackId(contentId)
  const perf = trackId === null ? null : readEnginePerformance(db, trackId)
  return perf ? engineCuesOf(contentId, perf, options) : null
}

type RowPerformance = Omit<EnginePerformance, 'overviewWaveFormData'>

export interface EngineRowCues {
  analysed: boolean
  cues: Pick<TrackCueRow, 'ms' | 'kind' | 'color'>[]
  gridDriftMs: number | null
}

const NOT_ANALYSED: EngineRowCues = { analysed: false, cues: [], gridDriftMs: null }

function rowCuesOf(perf: RowPerformance): EngineRowCues {
  const { sampleRate, durationMs } = clockOf(perf)
  if (sampleRate <= 0) return NOT_ANALYSED
  const beats: number[] = []
  const markers = inflated(perf.beatData, decodeBeatGrid)?.markers ?? []
  eachBeat(markers, sampleRate, durationMs, (ms) => beats.push(ms))
  const cues = engineHotCues(perf.quickCues, sampleRate)
  return {
    analysed: beats.length > 0,
    cues: cues.map(({ ms, kind, color }) => ({ ms, kind, color })),
    gridDriftMs: cueGridDrift(
      cues.map((c) => c.ms),
      beats,
    ),
  }
}

const sameBlob = (a: Uint8Array | null, b: Uint8Array | null): boolean =>
  a === null || b === null ? a === b : Buffer.compare(a, b) === 0

// A list is read whole again after every save and each time the window gets the focus back, and
// between two reads Engine has changed a few tracks at most. Kept with what they came from, so
// a track of another library under the same number is never taken for this one.
const rowsRead = new Map<number, { from: RowPerformance; row: EngineRowCues }>()

export function engineRowCues(db: EngineDb): (trackId: number) => EngineRowCues {
  const read = db.prepare(
    `SELECT t.length, p.trackData, p.beatData, p.quickCues
       FROM Track t LEFT JOIN PerformanceData p ON p.trackId = t.id WHERE t.id = ?`,
  )
  return (trackId) => {
    const from = read.get(trackId) as RowPerformance | undefined
    // Engine can delete a track between the read of the list and this one.
    if (!from) return NOT_ANALYSED
    const last = rowsRead.get(trackId)
    if (
      last &&
      last.from.length === from.length &&
      sameBlob(last.from.trackData, from.trackData) &&
      sameBlob(last.from.beatData, from.beatData) &&
      sameBlob(last.from.quickCues, from.quickCues)
    )
      return last.row
    const row = rowCuesOf(from)
    rowsRead.set(trackId, { from, row })
    return row
  }
}
