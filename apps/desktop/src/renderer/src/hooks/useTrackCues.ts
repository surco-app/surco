import {
  keepPreviousData,
  type QueryClient,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import type { CueProfileRead } from '../../../shared/cueProfile'
import type { GridAudit } from '../../../shared/gridAudit'
import type { GridFit } from '../../../shared/gridEdit'
import { analysedOtherAudio } from '../../../shared/otherAudio'
import type { FineWave, QueuedCues, SurcoGrid, TrackCues } from '../../../shared/types'
import { HEAVY_PROBE_GC_MS } from '../lib/analysisQueries'
import { beatsKey, gridAuditOf } from '../lib/gridAuditCheck'

export const trackCuesQuery = (contentId: string) => ({
  queryKey: ['rekordbox-track-cues', contentId],
  queryFn: () => window.api.cues.trackCues(contentId),
  staleTime: Number.POSITIVE_INFINITY,
})

export const queuedCuesQuery = (contentId: string) => ({
  queryKey: ['rekordbox-queued-cues', contentId],
  queryFn: () =>
    window.api.cues.queued(contentId).catch((e: unknown) => {
      window.api.logError(
        `rekordbox cues: queued save unreadable (${e instanceof Error ? e.message : String(e)})`,
      )
      return null
    }),
  staleTime: Number.POSITIVE_INFINITY,
})

export const cueWaveDetailQuery = (contentId: string) => ({
  queryKey: ['rekordbox-cue-wave-detail', contentId],
  queryFn: () => window.api.cues.waveDetail(contentId),
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: HEAVY_PROBE_GC_MS,
})

export const surcoGridQuery = (contentId: string) => ({
  queryKey: ['rekordbox-surco-grid', contentId],
  queryFn: () => window.api.cues.surcoGrid(contentId),
  staleTime: Number.POSITIVE_INFINITY,
})

export const cueDropInputQuery = (contentId: string) => ({
  queryKey: ['rekordbox-cue-drop-input', contentId],
  queryFn: () => window.api.cues.dropInput(contentId),
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: HEAVY_PROBE_GC_MS,
})

// A fit or a reading an older detector left came back because the file could not be heard
// (a volume not mounted): kept for the session, it would stand after the volume is back.
const keptUnlessOld = (data: { stale?: boolean } | null | undefined): number =>
  data?.stale ? 0 : Number.POSITIVE_INFINITY

export const gridFitQuery = (contentId: string) => ({
  queryKey: ['rekordbox-grid-fit', contentId],
  queryFn: () => window.api.cues.gridFit(contentId),
  staleTime: ({ state }: { state: { data?: GridFit | null } }) => keptUnlessOld(state.data),
})

// What the cue editor reads from the file a track points at and from the program's analysis
// of it. A repoint or a replacement keeps the content id while changing both, so these are
// read again: cues are placed against the file the DJ will play, not the one it replaced.
const TRACK_FILE_QUERY_KEYS = [
  'rekordbox-track-cues',
  'rekordbox-cue-wave-detail',
  'rekordbox-cue-wave-fine',
  'rekordbox-audition-lead',
  'rekordbox-surco-grid',
  'rekordbox-grid-fit',
  'grid-audit',
  'rekordbox-cue-drop-input',
  'cue-preview-drop-input',
]

export function rereadTrackFileQueries(client: QueryClient, contentId?: string): Promise<void>[] {
  return TRACK_FILE_QUERY_KEYS.map((key) =>
    client.invalidateQueries({ queryKey: contentId === undefined ? [key] : [key, contentId] }),
  )
}

export const cueProfileQuery = {
  queryKey: ['cue-profile'],
  queryFn: () => window.api.cueProfile(),
  staleTime: Number.POSITIVE_INFINITY,
}

// Null when the profile could never be read: an answer, unlike the undefined of a read on its
// way. A read again that fails keeps the last good one, as the cache did before.
export function useCueProfile(): CueProfileRead | null | undefined {
  const client = useQueryClient()
  useEffect(
    () =>
      window.api.onCueProfileChanged(() => {
        void client.invalidateQueries({ queryKey: cueProfileQuery.queryKey })
      }),
    [client],
  )
  const { data, isError } = useQuery(cueProfileQuery)
  return data ?? (isError ? null : undefined)
}

export function useTrackCues(contentId: string | undefined): {
  data: TrackCues | null | undefined
  isError: boolean
} {
  const { data, isError } = useQuery({
    ...trackCuesQuery(contentId as string),
    enabled: contentId !== undefined,
  })
  return { data, isError }
}

export function useQueuedCues(contentId: string): { data: QueuedCues | null | undefined } {
  const { data } = useQuery(queuedCuesQuery(contentId))
  return { data }
}

export function useSurcoGrid(
  contentId: string,
  enabled: boolean,
): { data: SurcoGrid | null | undefined } {
  const { data, isError } = useQuery({ ...surcoGridQuery(contentId), enabled })
  return { data: isError ? null : data }
}

export function useAuditionLead(contentId: string): number {
  const { data } = useQuery({
    queryKey: ['rekordbox-audition-lead', contentId],
    queryFn: () => window.api.cues.auditionLead(contentId),
    staleTime: Number.POSITIVE_INFINITY,
  })
  return data ?? 0
}

export function useCueWaveDetail(
  contentId: string,
  enabled: boolean,
): { data: Uint16Array | null | undefined } {
  const { data } = useQuery({ ...cueWaveDetailQuery(contentId), enabled })
  return { data }
}

export const cueWaveFineQuery = (contentId: string) => ({
  queryKey: ['rekordbox-cue-wave-fine', contentId],
  queryFn: () => window.api.cues.waveFine(contentId),
  staleTime: Number.POSITIVE_INFINITY,
})

export function useCueWaveFine(
  contentId: string,
  enabled: boolean,
  held = false,
): FineWave | null | undefined {
  const { data, isPending } = useQuery({ ...cueWaveFineQuery(contentId), enabled })
  if (!enabled) return held ? (data ?? null) : null
  return isPending ? undefined : (data ?? null)
}

export const gridAuditQuery = (contentId: string, beats: number[]) => ({
  queryKey: ['grid-audit', contentId, beatsKey(beats)],
  queryFn: () => gridAuditOf(contentId, beats, 'high'),
  // A hearing that gave nothing is asked again too: it is no reading of the grid.
  staleTime: ({ state }: { state: { data?: GridAudit | null } }) =>
    state.data === null ? 0 : keptUnlessOld(state.data),
})

export function useGridAudit(
  contentId: string,
  beats: number[],
  enabled: boolean,
): { audit: GridAudit | null | undefined; stale: boolean } {
  const { data, isPlaceholderData, isError } = useQuery({
    ...gridAuditQuery(contentId, beats),
    enabled,
    placeholderData: keepPreviousData,
  })
  return { audit: enabled && !isError ? data : null, stale: isPlaceholderData }
}

export function useGridFit(contentId: string, enabled: boolean): GridFit | null {
  const { data } = useQuery({ ...gridFitQuery(contentId), enabled })
  return enabled ? (data ?? null) : null
}

// The tracks whose program analysed another audio among these, read as the editor reads them.
export function useOtherAudioTracks(contentIds: readonly string[]): ReadonlySet<string> {
  const reads = useQueries({ queries: contentIds.map((id) => trackCuesQuery(id)) })
  const key = contentIds
    .filter((_, i) => {
      const read = reads[i]?.data
      return !!read && analysedOtherAudio(read)
    })
    .join('\0')
  return useMemo(() => new Set(key === '' ? [] : key.split('\0')), [key])
}
