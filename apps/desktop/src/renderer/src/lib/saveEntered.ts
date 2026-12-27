import type { QueryClient } from '@tanstack/react-query'
import { SAME_POSITION_MS, type WantedCue } from '../../../shared/cueRules'
import type { QueuedCues, SaveCuesRequest, TrackCueRow } from '../../../shared/types'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { cueProgramOf } from './cuePrograms'

export const near = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_POSITION_MS

export const sameSave = (a: QueuedCues, b: QueuedCues): boolean =>
  JSON.stringify([a.wanted, a.fingerprint, a.grid ?? null, a.gridFingerprint ?? null]) ===
  JSON.stringify([b.wanted, b.fingerprint, b.grid ?? null, b.gridFingerprint ?? null])

// What a program keeps of a save: the others leave out CALLs, and Traktor its last hot cue.
function keeps(contentId: string, cue: WantedCue): boolean {
  const program = cueProgramOf(contentId)
  return cue.kind === 0 ? program.writesCalls : program.slots.kinds.includes(cue.kind)
}

export const holds = (contentId: string, cues: TrackCueRow[], wanted: WantedCue[]): boolean =>
  wanted
    .filter((w) => keeps(contentId, w))
    .every((w) => cues.some((c) => c.kind === w.kind && near(c.ms, w.ms)))

// cues.save resolves once the program has the save, and a program may still refuse it when it
// applies it (too many cues, or cues changed under it) with only a notice. So the program is
// let finish, and the save entered if it still waits, as with the program open, or if the track
// holds every cue it wrote. A track that cannot be read counts as entered: nobody saw it refused.
export async function saveEntered(client: QueryClient, req: SaveCuesRequest): Promise<boolean> {
  try {
    await window.api.cues.settle(req.contentId)
    const [read, queued] = await Promise.all([
      client.fetchQuery({ ...trackCuesQuery(req.contentId), staleTime: 0 }),
      client.fetchQuery({ ...queuedCuesQuery(req.contentId), staleTime: 0 }),
    ])
    if (queued !== null && sameSave(queued, req)) return true
    if (!read) return true
    return holds(req.contentId, read.cues, req.wanted)
  } catch {
    return true
  }
}
