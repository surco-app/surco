import type { QueryClient } from '@tanstack/react-query'
import { type CueDraft, draftDrops } from '../../../shared/cueDraft'
import {
  type ProposalRefusal,
  refusalTrackOf,
  refusedMsOf,
  refusedUnder,
} from '../../../shared/proposalRefusals'
import { trackCuesQuery } from '../hooks/useTrackCues'

// An unreadable file is read as no refusals: Auto mark waits for this answer before
// proposing on its own, and must not wait forever.
export const cueRefusalsQuery = {
  queryKey: ['cue-refusals'] as const,
  queryFn: (): Promise<ProposalRefusal[]> => window.api.cueRefusals().catch(() => []),
  staleTime: Number.POSITIVE_INFINITY,
}

const sameRefusal = (a: ProposalRefusal, b: ProposalRefusal) => a.track === b.track && a.ms === b.ms

export function refuseProposal(
  client: QueryClient,
  contentId: string,
  durationMs: number,
  ms: number,
): void {
  const refusal = { track: refusalTrackOf(contentId, durationMs), ms }
  client.setQueryData<ProposalRefusal[]>(cueRefusalsQuery.queryKey, (all = []) =>
    all.some((r) => sameRefusal(r, refusal)) ? all : [...all, refusal],
  )
  window.api.refuseProposal(refusal).catch((error) => window.api.logError(String(error)))
}

// The track part of a refusal is known without its length, so the cues of a track are read
// only when it has some ✕: every track a batch saves passes here.
const hashedTrackOf = (contentId: string) => `${refusalTrackOf(contentId, 0).split('@')[0]}@`

export async function forgetCoveredRefusals(
  client: QueryClient,
  saved: { contentId: string; draft: CueDraft }[],
): Promise<void> {
  try {
    const all = await client.fetchQuery(cueRefusalsQuery)
    const covered = (
      await Promise.all(
        saved.map(async ({ contentId, draft }) => {
          const hashed = hashedTrackOf(contentId)
          if (!all.some((r) => r.track.startsWith(hashed))) return []
          const read = await client.fetchQuery(trackCuesQuery(contentId))
          if (!read) return []
          const track = refusalTrackOf(contentId, read.durationMs)
          return refusedUnder(
            refusedMsOf(all, contentId, read.durationMs),
            draftDrops(draft.cues, draft.locked),
            read.grid,
          ).map((ms) => ({ track, ms }))
        }),
      )
    ).flat()
    if (covered.length === 0) return
    client.setQueryData<ProposalRefusal[]>(cueRefusalsQuery.queryKey, (now = []) =>
      now.filter((r) => !covered.some((c) => sameRefusal(r, c))),
    )
    await window.api.forgetRefusals(covered)
  } catch (error) {
    window.api.logError(String(error))
  }
}
