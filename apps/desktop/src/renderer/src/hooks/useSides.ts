import { useCallback, useEffect, useRef, useState } from 'react'
import type { Side } from '../../../shared/sides'
import type { TrimRange } from '../../../shared/types'
import { restamp, stampAll, syncSongs, withBakedTrim, withRowRenamed, withSide } from '../lib/sides'
import type { TrackItem } from '../types'

interface Params {
  tracks: TrackItem[]
  updateTrack: (id: string, patch: Partial<TrackItem>) => void
}

// The recorded sides and the songs cut from each. One whose rows left the list stays here: an undo
// brings them back under the same ids, and the side with them.
export function useSides({ tracks, updateTrack }: Params): {
  sides: Side[]
  // `tracks` when the side holds rows made in this same tick, which no render has yet.
  add: (side: Side, tracks?: TrackItem[]) => void
  change: (recordingId: string, patch: Partial<Side>) => void
  restore: (restored: Side[]) => void
  renameRow: (from: string, to: string) => void
  // Called along with the patch that clears the row's trim, or the side is measured uncut between.
  bakeTrim: (id: string, trim: TrimRange) => void
} {
  const [sides, setSides] = useState<Side[]>([])
  // Both ahead of the render: a second change in the same tick is judged against what the first
  // one left, or every song would seem to have a dial of its own.
  const sidesRef = useRef(sides)
  const rows = useRef(tracks)
  rows.current = tracks

  const publish = useCallback((next: Side[]): void => {
    sidesRef.current = next
    setSides(next)
  }, [])
  const stamp = useCallback(
    (patches: ReturnType<typeof stampAll>): void => {
      if (patches.length === 0) return
      const byId = new Map(patches.map(({ id, patch }) => [id, patch]))
      rows.current = rows.current.map((t) => {
        const patch = byId.get(t.id)
        return patch ? { ...t, ...patch } : t
      })
      for (const { id, patch } of patches) updateTrack(id, patch)
    },
    [updateTrack],
  )

  const add = useCallback(
    (side: Side, now?: TrackItem[]): void => {
      if (now) rows.current = now
      publish(withSide(sidesRef.current, side))
      stamp(stampAll(side, rows.current))
    },
    [publish, stamp],
  )
  const change = useCallback(
    (recordingId: string, patch: Partial<Side>): void => {
      const before = sidesRef.current.find((side) => side.recordingId === recordingId)
      if (!before) return
      const after = { ...before, ...patch }
      publish(withSide(sidesRef.current, after))
      // Folding a side is not a new dial, and would write over what was measured for a whole side.
      if (!('declick' in patch || 'volume' in patch || 'each' in patch)) return
      stamp(restamp(before, after, rows.current))
    },
    [publish, stamp],
  )

  // Folded over the sides of now: one made while the session was being reopened stays, and one
  // whose row outlived the cleared list gives way to the one saved for the same recording. Nothing
  // is stamped, since the songs bring their own dials.
  const restore = useCallback(
    (restored: Side[]): void => publish(restored.reduce(withSide, sidesRef.current)),
    [publish],
  )
  const bakeTrim = useCallback(
    (id: string, trim: TrimRange): void => {
      const next = withBakedTrim(sidesRef.current, id, trim)
      if (next !== sidesRef.current) publish(next)
    },
    [publish],
  )
  // A track that starts over is another row, and its dials went with the old one.
  const restarted = useRef(new Set<string>())
  const renameRow = useCallback(
    (from: string, to: string): void => {
      const next = withRowRenamed(sidesRef.current, from, to)
      if (next === sidesRef.current) return
      restarted.current.add(to)
      publish(next)
    },
    [publish],
  )
  useEffect(() => {
    if (restarted.current.size === 0) return
    const arrived = new Set(tracks.map((t) => t.id).filter((id) => restarted.current.has(id)))
    for (const id of arrived) restarted.current.delete(id)
    stamp(
      sidesRef.current
        .flatMap((side) => stampAll(side, tracks))
        .filter(({ id }) => arrived.has(id)),
    )
  }, [tracks, stamp])

  useEffect(() => {
    const synced = syncSongs(sides, tracks)
    // A side changed since this render is synced by the render that change brings.
    if (synced !== sides && sidesRef.current === sides) publish(synced)
  }, [sides, tracks, publish])

  return { sides, add, change, restore, renameRow, bakeTrim }
}
