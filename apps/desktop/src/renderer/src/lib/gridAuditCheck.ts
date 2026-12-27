import {
  checkOfAudit,
  type GridAudit,
  type GridAuditPriority,
  type GridCheck,
  heardWindows,
} from '../../../shared/gridAudit'

type Heard = (contentId: string, beats: number[], audit: GridAudit | null) => void
const heard = new Set<Heard>()

// A reading asked at 'high' may have heard the track again with a newer detector. Whoever
// holds an older reading of that same grid, as the list's filter does, is told.
export function onGridHeard(listener: Heard): () => void {
  heard.add(listener)
  return () => heard.delete(listener)
}

// asWritten hears the beats as Surco would save them. Such a reading is not told to the list,
// which holds the grid as the program stores it: on the stored grid's very beats the two differ.
export async function gridAuditOf(
  contentId: string,
  beats: number[],
  priority: GridAuditPriority,
  asWritten = false,
): Promise<GridAudit | null> {
  const audit = asWritten
    ? await window.api.cues.gridAudit(contentId, beats, priority, true)
    : await window.api.cues.gridAudit(contentId, beats, priority)
  if (priority === 'high' && !asWritten)
    for (const listener of heard) listener(contentId, beats, audit)
  return audit
}

export function measuredCheckOf(audit: GridAudit | null, kicks: number[]): GridCheck | null {
  if (!audit) return null
  const check = checkOfAudit(audit, kicks)
  return check.kind === 'unmeasured' ? null : check
}

// The check with each window it heard, to tell where along the track a fit moves the grid. The
// list keeps a check for every track and needs no windows.
export function judgedCheckOf(audit: GridAudit | null, kicks: number[]): GridCheck | null {
  const check = measuredCheckOf(audit, kicks)
  if (!audit || check?.kind !== 'measured') return check
  return {
    ...check,
    heard: { periodMs: audit.periodMs, windows: heardWindows(audit, kicks) ?? [] },
  }
}

// What Auto judges on. A reading an older detector left, handed back when the file cannot be
// heard now, is no reading to save on with nobody looking.
export async function auditCheckOf(
  contentId: string,
  beats: number[],
  priority: 'high' | 'low',
  kicks: number[],
  asWritten = false,
): Promise<GridCheck | null> {
  const audit = await gridAuditOf(contentId, beats, priority, asWritten).catch(() => null)
  return judgedCheckOf(audit?.stale ? null : audit, kicks)
}

export function beatsKey(beats: number[]): string {
  let hash = 2166136261
  for (const beat of beats) {
    hash ^= Math.round(beat * 10)
    hash = Math.imul(hash, 16777619)
  }
  return `${beats.length}:${hash >>> 0}`
}
