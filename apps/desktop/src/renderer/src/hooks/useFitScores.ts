import { useQuery } from '@tanstack/react-query'
import { useMemo, useRef } from 'react'
import { hashOf } from '../../../shared/autoCue/tasteTracks'
import { fitScore } from '../../../shared/fit'
import { riseFit } from '../../../shared/rise'
import type { FitSounds } from '../../../shared/similar'
import type { RiseRequest } from '../../../shared/types'
import { bpmShift, keyHint } from '../lib/mixTest'
import { bpmOf } from '../lib/triage'
import type { TrackItem } from '../types'
import { useDebouncedValue } from './useDebouncedValue'
import { useSimilarStatus } from './useSimilarStatus'

export interface RowFit {
  score: number | null
  vocal?: boolean
  referenceVocal?: boolean
  shift: number | null
  keyFit: 'fits' | 'clashes' | null
  history?: 'saved' | 'played'
  unscored?: true
}

export interface FitReference {
  path: string
  bpm?: number
  key?: string
}

// The open playlist's rows once its reading has held still, so a playlist filling row by row
// does not pay for a pass over every row per batch.
export interface SettledScope {
  tracks: readonly TrackItem[]
  rowPathOf: ReadonlyMap<string, string>
}

interface RiseAsk {
  requests: RiseRequest[]
  analysisPath: string | undefined
  bpm: number
  files: string
}

const SETTLE_MS = 150
const GC_MS = 30_000

// A recompute keeps the object a row already had when nothing in it changed, so the memoised
// rows that receive it skip the render and only the rows whose score moved draw again.
function reuse(before: RowFit | undefined, next: RowFit): RowFit {
  if (!before) return next
  const keys = new Set([...Object.keys(before), ...Object.keys(next)]) as Set<keyof RowFit>
  for (const key of keys) if (before[key] !== next[key]) return next
  return before
}

// The engine ranks in the main process, so a DJ flicking through reference tracks must not queue
// one call per stop: the reference path waits until it holds still. Key, tempo and history are
// read off the rows at once, and the type and sound parts join the score when their answer is
// for the reference now on the deck, never for the one before. With scoring off the rows keep
// the shift and the key against the reference but no score, type or history, and the engine is
// never asked.
export function useFitScores(
  reference: FitReference | null,
  scope: SettledScope | undefined,
  pairs: { saved: string[]; played: string[] } | undefined,
  scored = true,
): ReadonlyMap<string, RowFit> | undefined {
  const status = useSimilarStatus()
  const settledPath = useDebouncedValue(reference?.path, SETTLE_MS)
  const seed = status.state === 'ready' && scored ? settledPath : undefined
  // On the file map, not the scope: every settled edit makes a new scope object over the same
  // files, and joining and hashing thousands of paths for it would be work for nothing.
  const rowPathOf = scope?.rowPathOf
  const paths = useMemo(
    () => (seed && rowPathOf ? [...rowPathOf.values()] : undefined),
    [seed, rowPathOf],
  )
  const files = useMemo(
    () => (paths ? `${paths.length}:${hashOf(paths.join('\n')).toString(36)}` : undefined),
    [paths],
  )
  const { data } = useQuery({
    queryKey: ['fit', seed, files],
    queryFn: () => window.api.similar.fit(seed as string, paths as string[]),
    enabled: paths !== undefined,
    // Every reference tried leaves a whole playlist of rows behind, so the answer is dropped soon
    // after its reference leaves the deck. The placeholder is held by the observer, not the cache.
    gcTime: GC_MS,
    // The second argument is the previous query: its types and sounds stay valid for the same
    // reference when only the playlist's files changed, never for another reference.
    placeholderData: (previous, query) => (query?.queryKey[1] === seed ? previous : undefined),
  })
  const risesBefore = useRef<RiseAsk | undefined>(undefined)
  const riseRequests = useMemo(() => {
    const referenceBpm = reference?.bpm
    if (!scored || !rowPathOf || !scope || settledPath === undefined) return undefined
    if (settledPath !== reference?.path) return undefined
    if (referenceBpm === undefined || !Number.isFinite(referenceBpm) || referenceBpm <= 0) {
      return undefined
    }
    const settled = settledPath.normalize('NFC')
    const requests: RiseRequest[] = []
    let analysisPath: string | undefined
    for (const track of scope.tracks) {
      const path = rowPathOf.get(track.id)
      if (path === undefined) continue
      const own = track.sourcePreview?.analysisPath
      if (path.normalize('NFC') === settled) {
        analysisPath = own
        continue
      }
      const bpm = bpmOf(track)
      if (bpm === null || !Number.isFinite(bpm) || bpm <= 0) continue
      requests.push({ path, ...(own === undefined ? {} : { analysisPath: own }), bpm })
    }
    // Every settled edit makes a new scope over mostly the same rows: the hash is only paid for
    // when a path, an analysis file or a tempo (the rise depends on it) really differs.
    const before = risesBefore.current
    if (
      before &&
      before.analysisPath === analysisPath &&
      before.bpm === referenceBpm &&
      before.requests.length === requests.length &&
      before.requests.every((r, i) => {
        const next = requests[i]
        return r.path === next.path && r.analysisPath === next.analysisPath && r.bpm === next.bpm
      })
    ) {
      return before
    }
    const content = requests.map((r) => `${r.path}\t${r.analysisPath ?? ''}\t${r.bpm}`)
    content.push(`${analysisPath ?? ''}\t${referenceBpm}`)
    const asked = {
      requests,
      analysisPath,
      bpm: referenceBpm,
      files: `${requests.length}:${hashOf(content.join('\n')).toString(36)}`,
    }
    risesBefore.current = asked
    return asked
  }, [scored, rowPathOf, scope, reference?.bpm, reference?.path, settledPath])
  const { data: riseData } = useQuery({
    queryKey: ['fitRises', settledPath, riseRequests?.files],
    queryFn: () => {
      const { requests, analysisPath, bpm } = riseRequests as RiseAsk
      const own: RiseRequest = {
        path: settledPath as string,
        ...(analysisPath === undefined ? {} : { analysisPath }),
        bpm,
      }
      return window.api.rises([...requests, own])
    },
    enabled: riseRequests !== undefined,
    gcTime: GC_MS,
    placeholderData: (previous, query) =>
      query?.queryKey[1] === settledPath ? previous : undefined,
  })
  // Without an ask (the deck track lost its tempo) the placeholder still holds the answer for
  // the old tempo, which no longer describes the track being mixed.
  const rises =
    reference && riseData && riseRequests && settledPath === reference.path ? riseData : undefined
  const rowsOfBefore = useRef(new Map<string, RowFit>())
  const sounds: FitSounds | undefined =
    reference && data && seed === reference.path ? data : undefined

  return useMemo(() => {
    if (!reference || !scope) return undefined
    const self = reference.path.normalize('NFC')
    const saved = new Set((pairs?.saved ?? []).map((p) => p.normalize('NFC')))
    const played = new Set((pairs?.played ?? []).map((p) => p.normalize('NFC')))
    const soundOf = new Map(sounds?.rows.map((r) => [r.id, r]))
    const referenceRise = rises?.[riseRequests?.analysisPath ?? reference.path]
    const fits = new Map<string, RowFit>()
    const before = rowsOfBefore.current
    for (const track of scope.tracks) {
      const path = scope.rowPathOf.get(track.id)
      const nfc = path?.normalize('NFC')
      if (nfc === self) {
        const own: RowFit = {
          score: null,
          ...(sounds?.seedVocal == null ? {} : { vocal: sounds.seedVocal }),
          shift: null,
          keyFit: null,
          ...(scored ? {} : { unscored: true as const }),
        }
        fits.set(track.id, reuse(before.get(track.id), own))
        continue
      }
      const shift = bpmShift(bpmOf(track) ?? undefined, reference.bpm)
      const keyFit = keyHint(track.meta?.key, reference.key)
      const heard = path === undefined ? undefined : soundOf.get(path)
      const vocal = heard?.vocal
      const history = !scored
        ? undefined
        : nfc && saved.has(nfc)
          ? 'saved'
          : nfc && played.has(nfc)
            ? 'played'
            : undefined
      const score = !scored
        ? null
        : fitScore({
            complementary:
              vocal !== undefined && sounds?.seedVocal != null
                ? vocal !== sounds.seedVocal
                : undefined,
            keyFits: keyFit === null ? undefined : keyFit === 'fits',
            tempoShift: shift ?? undefined,
            sound: heard?.sound,
            history,
            rise: riseFit(
              referenceRise,
              path === undefined ? undefined : rises?.[track.sourcePreview?.analysisPath ?? path],
            ),
          })
      const row: RowFit = {
        score,
        ...(vocal === undefined ? {} : { vocal }),
        ...(sounds?.seedVocal == null ? {} : { referenceVocal: sounds.seedVocal }),
        shift,
        keyFit,
        ...(history ? { history } : {}),
        ...(scored ? {} : { unscored: true as const }),
      }
      fits.set(track.id, reuse(before.get(track.id), row))
    }
    rowsOfBefore.current = fits
    return fits
  }, [reference, scope, pairs, sounds, scored, rises, riseRequests])
}
