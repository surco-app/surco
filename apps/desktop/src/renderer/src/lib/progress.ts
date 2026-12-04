import { EMBEDDING_TOTAL_BYTES } from '../../../shared/embeddingAssets'
import type { ProcessStage } from '../../../shared/types'
import type { SeenSimilarStatus } from '../hooks/useSimilarStatus'

// How far the per-item bar has advanced when each export phase begins. Honest
// *phase* progress, not byte progress — the AIFF encode and the Apple Music
// import expose no percentage, so we mark where in the pipeline the item is.
export const STAGE_PROGRESS: Record<ProcessStage, number> = {
  cover: 0.2,
  converting: 0.55,
  tags: 0.55,
  appleMusic: 0.85,
  appleMusicUpdate: 0.85,
  appleMusicReplace: 0.85,
  engineDj: 0.85,
  verify: 0.95,
}

interface SweepProgress {
  done: number
  total: number
}

// Collapses the app's long-running sweeps into one top-bar value: the first running sweep
// drives it; an idle sweep (total 0) contributes nothing. Importing tags has no fixed total,
// so when nothing determinate is running it yields an indeterminate bar (fraction null) that
// animates instead of filling. Returns null when the app is idle, so the bar can render nothing.
export function topBarProgress(
  sweeps: Array<SweepProgress | null | undefined>,
  importing: boolean,
): { fraction: number | null } | null {
  const lead = sweeps.find((s): s is SweepProgress => !!s && s.total > 0)
  if (lead) return { fraction: lead.done / lead.total }
  if (importing) return { fraction: null }
  return null
}

export type SweepTask =
  | { kind: 'import'; done: number; total: number }
  | { kind: 'analyze'; done: number; total: number; stage?: 'quality' | 'details' }
  | { kind: 'match'; done: number; total: number; waiting: number }
  | { kind: 'similar'; done: number; total: number; stage?: 'download' }

export function sweepTasks({
  importing,
  analysis,
  matching,
  similar = null,
}: {
  importing: SweepProgress | null
  analysis: (SweepProgress & { stage?: 'quality' | 'details' }) | null
  matching: SweepProgress | null
  similar?: (SweepProgress & { stage?: 'download' }) | null
}): SweepTask[] {
  const tasks: SweepTask[] = []
  const unread = importing && importing.total > 0 ? importing.total - importing.done : 0
  if (importing && importing.total > 0) tasks.push({ kind: 'import', ...importing })
  if (analysis && analysis.total > 0) tasks.push({ kind: 'analyze', ...analysis })
  if (matching && matching.total > 0) {
    tasks.push({
      kind: 'match',
      done: matching.done,
      total: matching.total + unread,
      waiting: matching.total - matching.done,
    })
  }
  if (similar && similar.total > 0) tasks.push({ kind: 'similar', ...similar })
  return tasks
}

// Whole megabytes: the received part rounds down so it never reads complete before it is
export function downloadMegabytes({ done, total }: SweepProgress): SweepProgress {
  return { done: Math.floor(done / 1_000_000), total: Math.round(total / 1_000_000) }
}

// The engine download runs before any listening can start, so the two never overlap and share
// the sound task. The first progress report carries no total yet; the pinned size stands in.
export function similarSweep(
  status: SeenSimilarStatus,
  listening: SweepProgress | null,
): (SweepProgress & { stage?: 'download' }) | null {
  if (status.state !== 'downloading') return listening
  return {
    done: status.received,
    total: status.total > 0 ? status.total : EMBEDDING_TOTAL_BYTES,
    stage: 'download',
  }
}
