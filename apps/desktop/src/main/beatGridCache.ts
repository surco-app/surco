import { createHash } from 'node:crypto'
import { basename, normalize } from 'node:path'
import type { GridAudit, GridAuditPriority } from '../shared/gridAudit'
import type { GridFitPriority } from '../shared/gridEdit'
import { activity } from './activity'
import { BEAT_GRID_NAMESPACE, cachedAnalysis, peekAnalysis, storeAnalysis } from './analysisCache'
import { createAnalysisCancelRegistry, isAbortError } from './analysisCancel'
import { analysisLimiter } from './analysisLimiter'
import { type BeatGridFit, GRID_DETECTOR } from './beatGrid'
import { measureBeatGrid, measureGridAudit } from './ffmpeg'

const GRID_AUDIT_NAMESPACE = 'grid-audit-v1'

// A track being heard shows in the activity panel under its file, as its quality probes do:
// adjusting the grids of a playlist decodes each one, minutes of work with nothing to see.
// Around the decode only, so a reading already kept says nothing.
const shown = <T>(file: string, task: () => Promise<T>): Promise<T> =>
  activity.track('analyze', 'activity.probeGrid', task, {
    group: file,
    groupLabel: basename(file),
  })

// The hearings of a track the DJ asked for, by file, so a quick review that moved past it can
// take them out of the queue: over audio on the network, the tracks left behind kept their turns
// ahead of the one on screen. One already decoding runs to its end. Keyed as composed, as the
// review's paths may come decomposed, and spelled for the platform, as rekordbox on Windows
// stores C:/... and the review names the file as the list spelled it, C:\.... The sweep's
// renewals are never dropped.
const hearings = createAnalysisCancelRegistry()
const hearingOf = (file: string): string => normalize(file).normalize('NFC')
const takeTurn = <T>(file: string, task: () => Promise<T>, queue: 'high' | 'low'): Promise<T> =>
  hearings.run(hearingOf(file), (signal) => analysisLimiter.run(task, queue, signal))

export function stopHearing(file: string): void {
  hearings.cancel(hearingOf(file))
}

const heardNow = (kept: { detector?: number } | null): boolean =>
  kept === null || kept.detector === GRID_DETECTOR

// A fit or an audit heard by an older detector is measured again on 'high', when the DJ opens
// the track or presses Auto on it, and on 'renew', the list's sweep hearing the library again
// behind everything else. On 'low' the sweep keeps what there is.
async function heardAgain<T extends { detector?: number }>(
  namespace: string,
  file: string,
  priority: GridAuditPriority,
  kept: T | null,
  measure: () => Promise<T | null>,
): Promise<T | null> {
  if (priority === 'low' || heardNow(kept)) return kept
  // A file that cannot be read now (a volume not mounted) still has the fit it was given.
  const fresh = await measure().catch(() => null)
  if (fresh === null) return kept
  await storeAnalysis(namespace, file, fresh)
  return fresh
}

// Files heard again for the grid engine this session, heard or not: a file that cannot be
// heard, or a fit kept by another build, is not decoded on every press.
const measuredForEngine = new Set<string>()

// A second ask, from another editor on the same track, gets what that hearing gave instead of
// the fit without the data, also when it read the fit kept before the hearing stored the data
// and ended after it. The hearing is held while any ask of the file is under way, no longer:
// a fit with its engine data is large, and the one kept on disk has the data by then.
const hearingForEngine = new Map<string, Promise<KeptFit | null>>()
const askingForEngine = new Map<string, number>()

const withoutEngineData = ({ engineData: _, ...rest }: BeatGridFit): string => JSON.stringify(rest)

// reheard: the file was heard again for the engine and gave another fit than the one kept, which
// stays. Kept on the entry, so a later session does not decode it again for nothing; a fit kept
// anew by any other path is written without it. A build that does not know it reads past it.
type KeptFit = BeatGridFit & { reheard?: true }

const servedFit = (kept: KeptFit | null): BeatGridFit | null => {
  if (!kept) return kept
  const { reheard: _, ...fit } = kept
  return fit
}

// 'engine': the grid engine asked for its data on a fit kept without it. That one track is heard
// again once, and the fit kept anew only when it is the one kept but for the data, as the same
// detector on the same audio gives.
export async function cachedBeatGrid(
  file: string,
  priority: GridFitPriority = 'high',
): Promise<BeatGridFit | null> {
  if (priority !== 'engine') return fitOf(file, priority)
  askingForEngine.set(file, (askingForEngine.get(file) ?? 0) + 1)
  try {
    return await fitOf(file, priority)
  } finally {
    const left = (askingForEngine.get(file) ?? 1) - 1
    if (left > 0) askingForEngine.set(file, left)
    else {
      askingForEngine.delete(file)
      hearingForEngine.delete(file)
    }
  }
}

async function fitOf(file: string, priority: GridFitPriority): Promise<BeatGridFit | null> {
  const queue = priority === 'low' ? 'low' : 'high'
  const measure = () => shown(file, () => takeTurn(file, () => measureBeatGrid(file), queue))
  // A read that lands on the entry the engine's hearing is saving over finds it cut short, and a
  // miss is measured: it takes what that hearing keeps instead of decoding the track again.
  const heardOnce = (): Promise<KeptFit | null> => hearingForEngine.get(file) ?? measure()
  const kept = await cachedAnalysis<KeptFit | null>(
    BEAT_GRID_NAMESPACE,
    file,
    heardOnce,
    () => true,
  )
  const stored = await heardAgain<KeptFit>(BEAT_GRID_NAMESPACE, file, queue, kept, heardOnce)
  const fit = servedFit(stored)
  if (priority !== 'engine' || !fit || fit.engineData !== undefined) return fit
  const hearing = hearingForEngine.get(file)
  if (hearing) {
    const got = servedFit(await hearing.catch(() => null))
    return got && withoutEngineData(got) === withoutEngineData(fit) ? got : fit
  }
  if (measuredForEngine.has(file) || stored?.reheard) return fit
  measuredForEngine.add(file)
  const heard = (async () => {
    const fresh = await measure().catch((error) => {
      // A hearing the review dropped heard nothing: the next ask hears the track for its data.
      if (isAbortError(error)) measuredForEngine.delete(file)
      return null
    })
    if (fresh?.engineData === undefined) return fit
    if (withoutEngineData(fresh) !== withoutEngineData(fit)) {
      const reheard: KeptFit = { ...fit, reheard: true }
      await storeAnalysis(BEAT_GRID_NAMESPACE, file, reheard)
      return reheard
    }
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fresh)
    return fresh
  })()
  hearingForEngine.set(file, heard)
  return servedFit(await heard)
}

type KeptAudit = Omit<GridAudit, 'periodMs'>

const auditNamespace = (beats: number[], leadMs: number): string =>
  `${GRID_AUDIT_NAMESPACE}-${createHash('sha1')
    .update(`${leadMs}|${beats.join(',')}`)
    .digest('hex')}`

const stale = (audit: KeptAudit | null): KeptAudit | null =>
  audit && !heardNow(audit) ? { ...audit, stale: true } : audit

// asked: the beats the grid was asked about, when they are heard as other beats (rekordbox's
// stored grid with its PQT2 fractions). Every reading of such a grid before was kept under the
// beats asked, and the sweep shows it until the grid is heard as it is.
export async function cachedGridAudit(
  file: string,
  beats: number[],
  leadMs: number,
  priority: GridAuditPriority = 'high',
  asked: number[] = beats,
): Promise<KeptAudit | null> {
  const namespace = auditNamespace(beats, leadMs)
  const measure = async (): Promise<KeptAudit | null> => {
    const known = await peekAnalysis<BeatGridFit>(BEAT_GRID_NAMESPACE, file)
    const refit = known === null || !heardNow(known)
    const decode = () => measureGridAudit(file, beats, leadMs, refit)
    const measured = await shown(file, () =>
      priority === 'renew'
        ? analysisLimiter.run(decode, priority)
        : takeTurn(file, decode, priority),
    )
    if (!measured) return null
    const { windows, total, minutes, fit } = measured
    if (known === null || (refit && fit)) await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    const heard = ((refit && fit) || known)?.fine?.length ?? 0
    return {
      windows,
      total,
      heardPerMinute: minutes > 0 ? heard / minutes : 0,
      fileMs: Math.round(minutes * 60_000),
      detector: GRID_DETECTOR,
    }
  }
  const keptAsAsked = async (): Promise<KeptAudit | null> => {
    const before = auditNamespace(asked, leadMs)
    const kept = before === namespace ? null : await peekAnalysis<KeptAudit>(before, file)
    return kept && { ...kept, stale: true }
  }
  if (priority === 'low') {
    const kept = await peekAnalysis<KeptAudit>(namespace, file)
    if (kept) return stale(kept)
    const askedKept = await keptAsAsked()
    if (askedKept) return askedKept
  }
  // A file that cannot be heard now (a volume not mounted) keeps the reading it had on the
  // beats asked, as it did before the grid was heard with its fractions.
  let kept: KeptAudit | null
  try {
    kept = await cachedAnalysis(namespace, file, measure)
  } catch (error) {
    const askedKept = await keptAsAsked()
    if (askedKept) return askedKept
    throw error
  }
  if (kept === null) return keptAsAsked()
  return stale(await heardAgain(namespace, file, priority, kept, measure))
}
