import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { GridAudit } from '../shared/gridAudit'
import { activity } from './activity'
import { BEAT_GRID_NAMESPACE, cachedAnalysis, peekAnalysis, storeAnalysis } from './analysisCache'
import { analysisLimiter } from './analysisLimiter'
import { type BeatGridFit, GRID_AUDIT_DETECTOR, GRID_DETECTOR } from './beatGrid'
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

const heardNow = (kept: { detector?: number } | null): boolean =>
  kept === null || kept.detector === GRID_DETECTOR

// A fit or an audit heard by an older detector is measured again only on 'high', when the DJ
// opens the track or presses Auto on it: the sweep in the background keeps what there is, so an
// update never decodes a whole library again.
async function heardAgain<T extends { detector?: number }>(
  namespace: string,
  file: string,
  priority: 'high' | 'low',
  kept: T | null,
  measure: () => Promise<T | null>,
  current: (kept: T | null) => boolean = heardNow,
): Promise<T | null> {
  if (priority === 'low' || current(kept)) return kept
  // A file that cannot be read now (a volume not mounted) still has the fit it was given.
  const fresh = await measure().catch(() => null)
  if (fresh === null) return kept
  await storeAnalysis(namespace, file, fresh)
  return fresh
}

export async function cachedBeatGrid(
  file: string,
  priority: 'high' | 'low' = 'high',
): Promise<BeatGridFit | null> {
  const measure = () =>
    shown(file, () => analysisLimiter.run(() => measureBeatGrid(file), priority))
  const kept = await cachedAnalysis(BEAT_GRID_NAMESPACE, file, measure, () => true)
  return heardAgain(BEAT_GRID_NAMESPACE, file, priority, kept, measure)
}

export async function cachedGridAudit(
  file: string,
  beats: number[],
  leadMs: number,
  priority: 'high' | 'low' = 'high',
): Promise<Omit<GridAudit, 'periodMs'> | null> {
  const grid = createHash('sha1')
    .update(`${leadMs}|${beats.join(',')}`)
    .digest('hex')
  const namespace = `${GRID_AUDIT_NAMESPACE}-${grid}`
  const measure = async () => {
    const known = await peekAnalysis<BeatGridFit>(BEAT_GRID_NAMESPACE, file)
    const refit = known === null || (priority === 'high' && !heardNow(known))
    const measured = await shown(file, () =>
      analysisLimiter.run(() => measureGridAudit(file, beats, leadMs, refit), priority),
    )
    if (!measured) return null
    const { windows, total, minutes, fit } = measured
    if (known === null || (refit && fit)) await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    const heard = ((refit && fit) || known)?.fine?.length ?? 0
    return {
      windows,
      total,
      heardPerMinute: minutes > 0 ? heard / minutes : 0,
      detector: GRID_AUDIT_DETECTOR,
    }
  }
  // Only whole-millisecond beats are heard another way since the audit's own detector: a
  // reading of beats with decimals kept by the fit's detector is the one it would give now.
  const whole = beats.every(Number.isInteger)
  const current = (kept: { detector?: number } | null): boolean =>
    kept === null ||
    kept.detector === GRID_AUDIT_DETECTOR ||
    (!whole && kept.detector === GRID_DETECTOR)
  const kept = await cachedAnalysis(namespace, file, measure)
  return heardAgain(namespace, file, priority, kept, measure, current)
}
