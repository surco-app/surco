import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { OtherAudioFormat } from '../../../shared/analysisShift'
import type { GridCheck } from '../../../shared/gridAudit'
import {
  type EditableGrid,
  editableGridOf,
  gridBeats,
  readsOnOwnLines,
} from '../../../shared/gridEdit'
import { analysedOtherAudio } from '../../../shared/otherAudio'
import type { QueuedCues, TrackCueRow } from '../../../shared/types'
import { appliedGrid } from '../lib/appliedGrid'
import { cueProgramOf } from '../lib/cuePrograms'
import { keptOnSurcoGrid, subscribeCueDrafts } from '../lib/cueSession'
import { beatsKey, gridAuditOf, measuredCheckOf, onGridHeard } from '../lib/gridAuditCheck'
import { gridGate } from '../lib/gridGate'
import type { ShiftedRead } from '../lib/shiftedAudioHeld'
import { queuedCuesQuery, rereadTrackFileQueries, trackCuesQuery } from './useTrackCues'

const WORKERS = 2
const OTHER_AUDIO: GridCheck = { kind: 'otherAudio' }

interface GridRead {
  analysed: boolean
  clockLeadMs?: number | null
  analysisMs?: number
  fileMs?: number
  format?: OtherAudioFormat
  severalGridMarkers?: true
  durationMs: number
  fingerprint: string
  gridFingerprint: string
  cues: TrackCueRow[]
  programGrid: EditableGrid | null
  kicks: number[]
}

const reads = new Map<string, GridRead | null>()
const queues = new Map<string, QueuedCues | null>()
const checks = new Map<string, GridCheck | null>()
const auditing = new Set<string>()
// Readings shown as the old detector left them, by check key, to be heard again once every row
// of the list has its reading.
const renewals = new Map<string, { contentId: string; beats: number[]; kicks: number[] }>()
const pending = new Set<string>()
const stale: string[] = []
let draining = false
const listeners = new Set<() => void>()
let checker = (contentId: string): GridCheck | null | undefined => checkOfContent(contentId)

function notify(): void {
  checker = (contentId) => checkOfContent(contentId)
  for (const listener of listeners) listener()
}

// A measure is told at once after a quiet spell, and a burst of them at most once a second:
// every notice re-renders the App and recounts the filters over the whole list, and with
// every import analysed a big collection measured, and re-rendered, 130 times a second.
const MEASURE_NOTICE_MS = 1000
let lastMeasureNotice = Number.NEGATIVE_INFINITY
let measureNoticeTimer: ReturnType<typeof setTimeout> | null = null

function tellMeasured(): void {
  if (measureNoticeTimer) clearTimeout(measureNoticeTimer)
  measureNoticeTimer = null
  lastMeasureNotice = performance.now()
  notify()
}

function noticeMeasured(): void {
  if (measureNoticeTimer) return
  const wait = lastMeasureNotice + MEASURE_NOTICE_MS - performance.now()
  if (wait <= 0) tellMeasured()
  else measureNoticeTimer = setTimeout(tellMeasured, wait)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function resetGridChecks(): void {
  if (measureNoticeTimer) clearTimeout(measureNoticeTimer)
  measureNoticeTimer = null
  lastMeasureNotice = Number.NEGATIVE_INFINITY
  reads.clear()
  queues.clear()
  checks.clear()
  auditing.clear()
  renewals.clear()
  pending.clear()
  stale.length = 0
  notify()
}

type Swept = (contentId: string, check: GridCheck | null, lengths: ShiftedRead) => void
const swept = new Set<Swept>()

// A reading of the grid the program holds, heard by the current detector, for whoever judged that
// grid on a reading an older one took: To review's entries set aside for their tempo or for Auto
// doing no better.
export function onSweptGridCheck(listener: Swept): () => void {
  swept.add(listener)
  return () => swept.delete(listener)
}

const lengthsOf = ({ analysisMs, fileMs, format }: ShiftedRead): ShiftedRead => ({
  ...(analysisMs !== undefined ? { analysisMs } : {}),
  ...(fileMs !== undefined ? { fileMs } : {}),
  ...(format !== undefined ? { format } : {}),
})

function tellSwept(contentId: string, key: string, read: GridRead, check: GridCheck | null): void {
  if (check === null || key !== `${contentId}|${beatsKey(read.kicks)}`) return
  for (const listener of swept) listener(contentId, check, lengthsOf(read))
}

function auditedBeats(
  contentId: string,
  read: GridRead,
): { beats: number[]; kicks: number[]; key: string } | null {
  if (!read.analysed || cueProgramOf(contentId).fixedGrid) return null
  const { grid, changed } = appliedGrid(
    contentId,
    read,
    queues.get(contentId) ?? null,
    read.programGrid,
  )
  const gate = gridGate({ contentId, read, grid, onSurcoGrid: keptOnSurcoGrid(contentId) })
  if (gate !== null || grid === null) return null
  const beats = changed ? gridBeats(grid, read.durationMs).map((b) => b.ms) : read.kicks
  // Judged on the lines the editor judges it on.
  const kicks = readsOnOwnLines(grid) ? beats : read.kicks
  return { beats, kicks, key: `${contentId}|${beatsKey(beats)}` }
}

async function audit(
  contentId: string,
  { beats, kicks, key }: { beats: number[]; kicks: number[]; key: string },
  read: GridRead,
): Promise<void> {
  if (checks.has(key) || auditing.has(key)) return
  auditing.add(key)
  const heard = await gridAuditOf(contentId, beats, 'low').catch(() => null)
  const check = measuredCheckOf(heard, kicks)
  checks.set(key, check)
  if (heard?.stale) renewals.set(key, { contentId, beats, kicks })
  else tellSwept(contentId, key, read, check)
  auditing.delete(key)
}

// A track that cannot be heard now keeps the reading it had. A grid the program no longer holds
// (saved by hand, or analysed again, while the renewal waited) is not heard at all.
async function renew(
  key: string,
  { contentId, beats, kicks }: { contentId: string; beats: number[]; kicks: number[] },
): Promise<void> {
  const read = reads.get(contentId)
  if (!read || auditedBeats(contentId, read)?.key !== key) return
  const heard = await gridAuditOf(contentId, beats, 'renew').catch(() => null)
  if (!heard || heard.stale) return
  const check = measuredCheckOf(heard, kicks)
  checks.set(key, check)
  tellSwept(contentId, key, read, check)
  noticeMeasured()
}

function nextRenewal(): [string, { contentId: string; beats: number[]; kicks: number[] }] | null {
  const [first] = renewals
  if (!first) return null
  renewals.delete(first[0])
  return first
}

// The sweep keeps the reading an older detector left, so a grid the editor or the batch has
// just heard again would keep its old verdict in the list until the app was restarted.
// A hearing that gave nothing (a volume not mounted) is no reading of the grid.
onGridHeard((contentId, beats, heard) => {
  if (heard === null) return
  const key = `${contentId}|${beatsKey(beats)}`
  const read = reads.get(contentId)
  if (!read) return
  if (!checks.has(key)) {
    // The editor draws a track that starts mid-kick with one more beat at 0, so it heard
    // another grid than the one judged here. That one is asked for again, which brings the
    // reading of the detector the editor has just used.
    const judged = `${contentId}|${beatsKey(read.kicks)}`
    if (beats[0] === 0 && beatsKey(beats.slice(1)) === beatsKey(read.kicks) && checks.has(judged))
      void gridAuditOf(contentId, read.kicks, 'high').catch(() => null)
    return
  }
  const audited = auditedBeats(contentId, read)
  checks.set(key, measuredCheckOf(heard, audited?.key === key ? audited.kicks : read.kicks))
  noticeMeasured()
})

function checkOfContent(contentId: string): GridCheck | null | undefined {
  const read = reads.get(contentId)
  if (read === undefined) return undefined
  if (!read) return null
  if (analysedOtherAudio(read)) return OTHER_AUDIO
  const audited = auditedBeats(contentId, read)
  if (!audited) return null
  const check = checks.get(audited.key)
  if (check === undefined) void audit(contentId, audited, read).then(noticeMeasured)
  return check
}

// The grid each check was measured on, for whoever asks whether the DJ accepted that one.
export function gridFingerprintOf(contentId: string): string | undefined {
  return reads.get(contentId)?.gridFingerprint
}

const gridReadQuery = (contentId: string) => ({
  queryKey: [...trackCuesQuery(contentId).queryKey, 'grid'],
  queryFn: async (): Promise<GridRead | null> => {
    const read = await window.api.cues.trackCues(contentId)
    return (
      read && {
        analysed: read.analysed,
        clockLeadMs: read.clockLeadMs,
        analysisMs: read.analysisMs,
        fileMs: read.fileMs,
        format: read.format,
        severalGridMarkers: read.severalGridMarkers,
        durationMs: read.durationMs,
        fingerprint: read.fingerprint,
        gridFingerprint: read.gridFingerprint,
        cues: read.cues,
        programGrid: editableGridOf(read.grid),
        kicks: read.grid.map((b) => b.ms),
      }
    )
  },
  staleTime: Number.POSITIVE_INFINITY,
})

async function measure(client: QueryClient, contentId: string, fresh = false): Promise<void> {
  const again = fresh ? { staleTime: 0 } : {}
  const read = await client.fetchQuery({ ...gridReadQuery(contentId), ...again }).catch(() => null)
  const queued = read ? await client.fetchQuery({ ...queuedCuesQuery(contentId), ...again }) : null
  queues.set(contentId, queued)
  const audited = read && auditedBeats(contentId, read)
  if (audited) await audit(contentId, audited, read)
  reads.set(contentId, read)
  // The lengths agreeing are told even when nothing of the grid is heard (a grid gated or with no
  // kicks after the program analysed the track again): an entry for another audio asks no more.
  if (read && analysedOtherAudio(read))
    for (const listener of swept) listener(contentId, OTHER_AUDIO, lengthsOf(read))
  else if (read?.analysisMs && read.fileMs)
    for (const listener of swept) listener(contentId, null, lengthsOf(read))
  noticeMeasured()
}

// The DJ asks for it after touching grids in the program with Surco open. What the program holds
// is read again; a grid that did not change keeps its reading, since the same beats heard again
// give the same one and decoding a playlist takes minutes.
export async function readGridsAgain(
  client: QueryClient,
  contentIds: string[],
  step: (done: number) => void,
): Promise<void> {
  for (const [i, contentId] of contentIds.entries()) {
    const before = reads.get(contentId)?.gridFingerprint
    await measure(client, contentId, true)
    // The editor and the cues hold their own read of a grid that moved.
    if (before !== undefined && reads.get(contentId)?.gridFingerprint !== before)
      void Promise.all(rereadTrackFileQueries(client, contentId))
    step(i + 1)
  }
  tellMeasured()
}

async function remeasure(client: QueryClient, contentId: string): Promise<void> {
  // The head of the queue is already being read, and may have read what this word says is
  // gone: a save tells of itself when queued and again when the program has it. Only a turn
  // still waiting behind the head covers a new word.
  if (stale.includes(contentId, draining ? 1 : 0)) return
  stale.push(contentId)
  if (draining) return
  draining = true
  for (let next = stale[0]; next !== undefined; next = stale[0]) {
    await measure(client, next)
    stale.shift()
  }
  draining = false
}

export interface GridChecks {
  checkOf: (trackId: string) => GridCheck | null | undefined
  checkOfContent: (contentId: string) => GridCheck | null | undefined
  unmeasured: (trackId: string) => boolean
  measuring: boolean
  done: number
  total: number
}

// Measures every entry, none, or only those of the tracks named.
export function useGridChecks(
  entries: [string, string][],
  asked: boolean | ReadonlySet<string>,
): GridChecks {
  const client = useQueryClient()
  const checkContent = useSyncExternalStore(subscribe, () => checker)
  const wanted = useMemo(() => {
    if (typeof asked === 'boolean') return asked ? entries : []
    return entries.filter(([trackId]) => asked.has(trackId))
  }, [entries, asked])
  const ids = useMemo(() => wanted.map(([, contentId]) => contentId).join('\n'), [wanted])
  const latest = useRef(wanted)
  latest.current = wanted
  useEffect(() => subscribeCueDrafts(notify), [])
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        const [kind, contentId] = event.query.queryKey
        if (event.type !== 'updated' || event.action.type !== 'invalidate') return
        const watched = [trackCuesQuery('').queryKey[0], queuedCuesQuery('').queryKey[0]]
        if (!watched.includes(String(kind)) || typeof contentId !== 'string') return
        if (reads.has(contentId)) void remeasure(client, contentId)
      }),
    [client],
  )
  useEffect(() => {
    if (ids === '') return
    let stopped = false
    let from = 0
    let measuring = 0
    let measured = false
    const next = (): string | undefined => {
      const list = latest.current
      for (; from < list.length; from++) {
        const [, contentId] = list[from]
        if (!reads.has(contentId) && !pending.has(contentId)) return contentId
      }
      return undefined
    }
    const work = async (): Promise<void> => {
      for (;;) {
        if (stopped) return
        const contentId = next()
        if (contentId === undefined) {
          // Readings already kept land within a moment, and the batch editor shows the tracks
          // as measuring until it is told: the last one of the list is told at once, not up to
          // a second later with the burst.
          if (measuring === 0 && measured) {
            measured = false
            tellMeasured()
          }
          const renewal = nextRenewal()
          if (!renewal) return
          await renew(...renewal)
          continue
        }
        pending.add(contentId)
        measuring++
        await measure(client, contentId)
        measuring--
        measured = true
        pending.delete(contentId)
      }
    }
    for (let i = 0; i < WORKERS; i++) void work()
    return () => {
      stopped = true
    }
  }, [ids, client])
  return useMemo(() => {
    const byTrack = new Map(entries)
    return {
      checkOf: (trackId: string) => {
        const contentId = byTrack.get(trackId)
        return contentId === undefined ? undefined : checkOfContent(contentId)
      },
      checkOfContent: checkContent,
      unmeasured: (trackId: string) => {
        const contentId = byTrack.get(trackId)
        return contentId !== undefined && !reads.has(contentId)
      },
      measuring: wanted.length > 0 && wanted.length === entries.length,
      done: entries.filter(([, id]) => reads.has(id)).length,
      total: entries.length,
    }
  }, [entries, wanted, checkContent])
}
