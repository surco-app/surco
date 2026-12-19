import type { GridAudit, GridAuditPriority } from '../shared/gridAudit'
import type { GridFit, GridFitPriority } from '../shared/gridEdit'
import { type BeatGridFit, GRID_DETECTOR, REKORDBOX_BEAT_AFTER_RISE_MS } from './beatGrid'

export type BeatGridOf = (file: string, priority?: GridFitPriority) => Promise<BeatGridFit | null>
export type GridAuditOf = (
  file: string,
  beats: number[],
  leadMs: number,
  priority?: GridAuditPriority,
  asked?: number[],
) => Promise<Omit<GridAudit, 'periodMs'> | null>

export async function sameClockAudit(
  file: string | null,
  beats: number[],
  gridAudit: GridAuditOf,
  priority: GridAuditPriority,
  leadMs: number | null,
  asked: number[] = beats,
): Promise<GridAudit | null> {
  if (!file || leadMs === null || beats.length < 2) return null
  const audit = await gridAudit(file, beats, leadMs, priority, asked)
  if (!audit) return null
  return { ...audit, periodMs: (beats[beats.length - 1] - beats[0]) / (beats.length - 1) }
}

export async function sameClockFit(
  file: string | null,
  beatGrid: BeatGridOf,
  priority: GridFitPriority,
  leadMs: number | null,
): Promise<GridFit | null> {
  if (!file || leadMs === null) return null
  const fit = await beatGrid(file, priority)
  if (!fit) return null
  return shiftedFit(fit, leadMs + REKORDBOX_BEAT_AFTER_RISE_MS)
}

export function shiftedFit(fit: BeatGridFit, lead: number): GridFit {
  const shift = (p: { ms: number; firstMs: number }) => ({
    ms: p.ms + lead,
    firstMs: p.firstMs + lead,
  })
  return {
    bpm: fit.bpm,
    firstMs: fit.firstMs + lead,
    phases: fit.phases?.map(shift),
    fine: fit.fine?.map(shift),
    ...(fit.engineData === undefined ? {} : { engineData: fit.engineData }),
    ...(fit.detector === GRID_DETECTOR ? {} : { stale: true }),
  }
}
