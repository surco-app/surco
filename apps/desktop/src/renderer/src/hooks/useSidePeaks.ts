import { useEffect, useRef, useState } from 'react'
import type { Side, SidePiece } from '../../../shared/sides'
import type { NormalizeConfig } from '../../../shared/types'
import { cancelReads } from '../lib/analysisQueries'
import { cleanIpcError, errorKeyOf } from '../lib/ipcError'
import { sideOfSong, sidePieces, syncSongs, usesWholeSide, wholeSideDials } from '../lib/sides'
import type { TrackItem } from '../types'
import { useStableCallback } from './useStableCallback'

interface Params {
  sides: Side[]
  tracks: TrackItem[]
  updateTrack: (id: string, patch: Partial<TrackItem>) => void
}

type Peaks = (number | null)[]

interface Measure {
  path: string
  peaks: Promise<Peaks>
  // How many conversions wait for it.
  awaited: number
  dropped: boolean
}

const measureKey = (path: string, pieces: SidePiece[]): string => JSON.stringify([path, pieces])

const wasStopped = (err: unknown): boolean =>
  err instanceof Error && errorKeyOf(cleanIpcError(err.message)) === 'conversionCancelled'

// Whatever stops the reads of the recording stops this one with them, though its songs still
// need it: it is asked again until it answers or nothing wants it.
async function readPeaks(measure: Measure, pieces: SidePiece[]): Promise<Peaks> {
  for (;;) {
    try {
      return await window.api.sidePeaks(measure.path, pieces)
    } catch (err) {
      if (measure.dropped || !wasStopped(err)) throw err
    }
  }
}

// Measures the sides raised by one gain and puts on each of their songs the target that gain
// takes it to.
export function useSidePeaks({ sides, tracks, updateTrack }: Params): {
  // The volume to convert a song of a whole side with, once its side is measured. Undefined when
  // it could not be.
  settleDial: (track: TrackItem) => Promise<NormalizeConfig | undefined>
} {
  const running = useRef(new Map<string, Measure>())
  const measured = useRef(new Map<string, Peaks | 'failed'>())
  const [landed, setLanded] = useState(0)

  const measure = useStableCallback((path: string, pieces: SidePiece[]): Measure => {
    const key = measureKey(path, pieces)
    const current = running.current.get(key)
    if (current) return current
    const started: Measure = { path, awaited: 0, dropped: false, peaks: Promise.resolve([]) }
    const land = (result: Peaks | 'failed'): void => {
      if (started.dropped) return
      running.current.delete(key)
      measured.current.set(key, result)
      setLanded((n) => n + 1)
    }
    started.peaks = readPeaks(started, pieces)
    started.peaks.then(land, () => land('failed'))
    running.current.set(key, started)
    return started
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: landed says that measured, a ref, has a new answer
  useEffect(() => {
    if (sides.length === 0) return
    const ids = new Set(sides.flatMap((s) => [s.recordingId, ...s.songs.map((x) => x.trackId)]))
    const rows = new Map(tracks.filter((t) => ids.has(t.id)).map((t) => [t.id, t]))
    const wanted = sides.flatMap((side) => {
      const path = rows.get(side.recordingId)?.inputPath
      const uses = usesWholeSide(side)
      if (!path || !side.songs.some((song, i) => uses[i] && rows.has(song.trackId))) return []
      const pieces = sidePieces(side)
      return [{ side, path, pieces, key: measureKey(path, pieces) }]
    })
    const keys = new Set(wanted.map(({ key }) => key))
    // Before asking for what is wanted now: stopping one stops every read of the recording.
    for (const [key, old] of running.current) {
      if (keys.has(key) || old.awaited > 0) continue
      old.dropped = true
      running.current.delete(key)
      cancelReads(old.path)
    }
    for (const { side, path, pieces, key } of wanted) {
      const peaks = measured.current.get(key)
      if (peaks === undefined) measure(path, pieces)
      if (peaks === undefined || peaks === 'failed') continue
      const dials = wholeSideDials(side, peaks)
      side.songs.forEach(({ trackId }, i) => {
        const now = rows.get(trackId)?.normalize
        const dial = dials[i]
        // A volume picked by hand reaches the row a render before its side.
        if (!dial || !now?.wholeSide) return
        if (now.mode !== dial.mode || now.peakDb !== dial.peakDb)
          updateTrack(trackId, { normalize: dial })
      })
    }
  }, [sides, tracks, landed, measure, updateTrack])

  const settleDial = useStableCallback(
    async (track: TrackItem): Promise<NormalizeConfig | undefined> => {
      const found = sideOfSong(sides, track.id)
      // Read from the row as the job took it: an edit made since goes into the next one.
      const side = found && syncSongs([found], [...tracks, track])[0]
      const path = side && tracks.find((t) => t.id === side.recordingId)?.inputPath
      if (!path) return track.normalize
      const pieces = sidePieces(side)
      const known = measured.current.get(measureKey(path, pieces))
      let peaks = known === 'failed' ? undefined : known
      if (!peaks) {
        const asked = measure(path, pieces)
        asked.awaited++
        peaks = await asked.peaks.catch(() => undefined).finally(() => asked.awaited--)
      }
      return (
        peaks && wholeSideDials(side, peaks)[side.songs.findIndex((s) => s.trackId === track.id)]
      )
    },
  )

  return { settleDial }
}
