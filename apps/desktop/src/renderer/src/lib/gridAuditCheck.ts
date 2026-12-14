import { checkOfAudit, type GridAudit, type GridCheck } from '../../../shared/gridAudit'

type Heard = (contentId: string, beats: number[], audit: GridAudit | null) => void
const heard = new Set<Heard>()

// A reading asked at 'high' may have heard the track again with a newer detector. Whoever
// holds an older reading of that same grid, as the list's filter does, is told.
export function onGridHeard(listener: Heard): () => void {
  heard.add(listener)
  return () => heard.delete(listener)
}

export async function gridAuditOf(
  contentId: string,
  beats: number[],
  priority: 'high' | 'low',
): Promise<GridAudit | null> {
  const audit = await window.api.cues.gridAudit(contentId, beats, priority)
  if (priority === 'high') for (const listener of heard) listener(contentId, beats, audit)
  return audit
}

export function measuredCheckOf(audit: GridAudit | null, kicks: number[]): GridCheck | null {
  if (!audit) return null
  const check = checkOfAudit(audit, kicks)
  return check.kind === 'unmeasured' ? null : check
}

export async function auditCheckOf(
  contentId: string,
  beats: number[],
  priority: 'high' | 'low',
  kicks: number[],
): Promise<GridCheck | null> {
  return measuredCheckOf(await gridAuditOf(contentId, beats, priority).catch(() => null), kicks)
}

export function beatsKey(beats: number[]): string {
  let hash = 2166136261
  for (const beat of beats) {
    hash ^= Math.round(beat * 10)
    hash = Math.imul(hash, 16777619)
  }
  return `${beats.length}:${hash >>> 0}`
}
