import { useEffect, useRef } from 'react'
import type { TrimRange } from '../../../shared/types'
import { retireDecision } from '../lib/autoRetiredFile'
import { baseName } from '../lib/baseName'
import { copyReplaced } from '../lib/copyReplaced'
import { losesLaterTrim, sourceTrashedPatch, trimOfCopy } from '../lib/export'
import { isMacOS, isWindows } from '../lib/platform'
import { withoutStayed } from '../lib/trackOutcomes'
import type { TrackItem } from '../types'

export const sameFileKey = (path: string) => {
  const composed = path.normalize('NFC')
  return isMacOS() || isWindows() ? composed.toLowerCase() : composed
}

interface Params {
  tracks: TrackItem[]
  updateTrack: (id: string, patch: Partial<TrackItem>) => void
  removeTracks: (ids: string[], everywhere?: boolean) => void
  reportTrashFailure: (path: string, name: string) => void
  onFileGone: (path: string) => void
  onTrimDropped: (id: string) => void
  // The row follows a file that starts at this cut.
  onTrimBaked: (id: string, trim: TrimRange) => void
  refreshLength: (id: string, path: string) => void
}

export function useRetireSuperseded({
  tracks,
  updateTrack,
  removeTracks,
  reportTrashFailure,
  onFileGone,
  onTrimDropped,
  onTrimBaked,
  refreshLength,
}: Params): void {
  const latest = useRef(tracks)
  latest.current = tracks
  const started = useRef(new Set<string>())
  // Logged once per row and reason: a check run again can still clear the original.
  const told = useRef(new Set<string>())
  // The file is retired whatever happens to the window, but its answer has no list to update
  // once the list is gone, and setting state then throws outside any handler.
  const gone = useRef(false)
  useEffect(
    () => () => {
      gone.current = true
    },
    [],
  )
  useEffect(() => {
    for (const track of tracks) {
      const decision = retireDecision(track)
      if (!decision) continue
      const path = 'retire' in decision ? decision.retire : decision.keep
      const key = `${track.id}\0${path}`
      const kept = (reason: string): void => {
        if (told.current.has(`${key}\0${reason}`)) return
        told.current.add(`${key}\0${reason}`)
        window.api.logInfo(`retire: kept ${path}: ${reason}`)
      }
      if ('keep' in decision) {
        kept(decision.reason)
        continue
      }
      if (started.current.has(key)) continue
      started.current.add(key)
      const old = sameFileKey(path)
      const onOldFile = tracks.filter(
        (t) =>
          t.id !== track.id &&
          [t.inputPath, t.outputPath].some((p) => !!p && sameFileKey(p) === old),
      )
      if (onOldFile.some((t) => t.status === 'processing')) {
        kept('another row of the list is converting it')
        updateTrack(track.id, { supersededKept: true })
        continue
      }
      const name = baseName(path).replace(/\.[^.]+$/, '')
      const label = track.replacesLabel ?? ''
      const musicNames = label.split(' - ').map((_, i, parts) => parts.slice(i).join(' - '))
      const titles = [...new Set([track.meta.title, name, ...musicNames])].filter(
        (t): t is string => !!t,
      )
      window.api
        .retireSuperseded(path, titles)
        .then(async (done) => {
          const follows = done === 'retired' && path === track.inputPath
          const replaced = follows && (await copyReplaced(track))
          if (gone.current) return
          // Asking takes a stat, and a cut placed meanwhile has to be said to go.
          const now = latest.current.find((t) => t.id === track.id) ?? track
          const patch: Partial<TrackItem> = follows
            ? { supersededTrashed: true, ...sourceTrashedPatch(now, replaced) }
            : {
                supersededTrashed: true,
                ...(now.outcomes && { outcomes: withoutStayed(now.outcomes, path) }),
              }
          if (done !== 'retired') kept('a DJ library or Apple Music uses it, or could not be asked')
          updateTrack(track.id, done === 'retired' ? patch : { supersededKept: true })
          if (done === 'retired') onFileGone(path)
          const cut = follows && trimOfCopy(now)
          if (cut) onTrimBaked(track.id, cut)
          if (done === 'retired' && patch.inputPath) {
            refreshLength(track.id, patch.inputPath)
            if (losesLaterTrim(now)) onTrimDropped(now.id)
          }
          if (done === 'retired' && onOldFile.length > 0)
            removeTracks(
              onOldFile.map((t) => t.id),
              true,
            )
        })
        .catch(() => {
          if (gone.current) return
          updateTrack(track.id, { supersededKept: true })
          reportTrashFailure(path, baseName(path))
        })
    }
  }, [
    tracks,
    updateTrack,
    removeTracks,
    reportTrashFailure,
    onFileGone,
    onTrimDropped,
    onTrimBaked,
    refreshLength,
  ])
}
