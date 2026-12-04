import { useEffect, useRef } from 'react'
import { appleMusicFillPatch } from '../lib/appleMusicFill'
import { onMusicMayBeBack } from '../lib/musicMayBeBack'
import type { TrackItem } from '../types'
import { useStableCallback } from './useStableCallback'

const BATCH = 10

export const lacksMusicCover = (t: TrackItem): boolean =>
  !!t.fromAppleMusic &&
  !!t.musicPersistentId &&
  !t.loadingMeta &&
  !t.coverUrl &&
  !t.embeddedCover &&
  !t.coverRemoved

interface Params {
  tracks: TrackItem[]
  inScope: (t: TrackItem) => boolean
  onScreen: (id: string) => boolean
  updateTrack: (id: string, patch: Partial<TrackItem>) => void
}

export function useAppleMusicArtwork({ tracks, inScope, onScreen, updateTrack }: Params): void {
  const asked = useRef(new Set<string>())
  // Tracks a closed Music could not answer for. Asking again on every track update would only
  // find it closed again, so they wait until Music may be back.
  const later = useRef(new Set<string>())
  const running = useRef(false)
  const latest = useRef({ tracks, inScope })
  latest.current = { tracks, inScope }
  const pump = useStableCallback(async (): Promise<void> => {
    if (running.current) return
    running.current = true
    // Once Music answered closed, the other batches take only the covers on disk: asking it
    // again batch after batch would run one osascript per ten tracks for nothing.
    let closed = false
    try {
      for (;;) {
        const wanting = latest.current.tracks.filter(
          (t) => lacksMusicCover(t) && !asked.current.has(t.id) && latest.current.inScope(t),
        )
        if (wanting.length === 0) return
        const batch = [
          ...wanting.filter((t) => onScreen(t.id)),
          ...wanting.filter((t) => !onScreen(t.id)),
        ].slice(0, BATCH)
        for (const t of batch) asked.current.add(t.id)
        const { covers, askAgain } = await window.api
          .appleMusicArtwork(
            batch.map((t) => t.musicPersistentId as string),
            closed ? { keptOnly: true } : undefined,
          )
          .catch(
            (): Awaited<ReturnType<typeof window.api.appleMusicArtwork>> => ({
              covers: {},
              askAgain: false,
            }),
          )
        for (const t of batch) {
          const cover = covers[t.musicPersistentId as string]
          const now = latest.current.tracks.find((x) => x.id === t.id)
          const patch = cover && now ? appleMusicFillPatch(now, cover) : null
          if (patch) updateTrack(t.id, patch)
          if (askAgain && !cover) later.current.add(t.id)
        }
        if (askAgain) closed = true
      }
    } finally {
      running.current = false
    }
  })
  useEffect(() => {
    if (tracks.some((t) => lacksMusicCover(t) && inScope(t))) void pump()
  }, [tracks, inScope, pump])
  useEffect(
    () =>
      onMusicMayBeBack(() => {
        if (later.current.size === 0) return
        for (const id of later.current) asked.current.delete(id)
        later.current.clear()
        void pump()
      }),
    [pump],
  )
}

export async function withMusicCover(
  track: TrackItem,
  updateTrack: (id: string, patch: Partial<TrackItem>) => void,
): Promise<TrackItem> {
  if (!lacksMusicCover(track)) return track
  const pid = track.musicPersistentId as string
  const cover = (await window.api.appleMusicArtwork([pid], { opensMusic: true }).catch(() => null))
    ?.covers[pid]
  const patch = cover ? appleMusicFillPatch(track, cover) : null
  if (!patch) return track
  updateTrack(track.id, patch)
  return { ...track, ...patch }
}
