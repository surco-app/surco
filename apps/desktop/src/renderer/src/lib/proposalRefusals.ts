import type { QueryClient } from '@tanstack/react-query'
import { type CueDraft, carriedMs, draftDrops } from '../../../shared/cueDraft'
import { editableGridOf } from '../../../shared/gridEdit'
import {
  type ProposalRefusal,
  refusalPrefixOf,
  refusalTrackOf,
  refusedMsOf,
  refusedUnder,
  sameRefusal,
} from '../../../shared/proposalRefusals'
import { trackCuesQuery } from '../hooks/useTrackCues'

// An unreadable file, or a call that throws before it answers, is read as no refusals: Auto
// mark waits for this answer before proposing on its own, and must not wait forever.
export const cueRefusalsQuery = {
  queryKey: ['cue-refusals'] as const,
  queryFn: async (): Promise<ProposalRefusal[]> => {
    try {
      return await window.api.cueRefusals()
    } catch {
      return []
    }
  },
  staleTime: Number.POSITIVE_INFINITY,
}

export function refuseProposal(
  client: QueryClient,
  contentId: string,
  durationMs: number,
  ms: number,
): void {
  const refusal = { track: refusalTrackOf(contentId, durationMs), ms }
  // A first read still on its way would land after the ✕ and drop it. Stopped, it is taken
  // again once main keeps the ✕, as it also held the ones given on other days.
  const reading = client.getQueryState(cueRefusalsQuery.queryKey)?.fetchStatus === 'fetching'
  void client.cancelQueries({ queryKey: cueRefusalsQuery.queryKey })
  client.setQueryData<ProposalRefusal[]>(cueRefusalsQuery.queryKey, (all = []) =>
    all.some((r) => sameRefusal(r, refusal)) ? all : [...all, refusal],
  )
  window.api
    .refuseProposal(refusal)
    .catch((error) => window.api.logError(String(error)))
    .then(() => {
      if (reading) void client.refetchQueries({ queryKey: cueRefusalsQuery.queryKey })
    })
}

// The track part of a refusal is known without its length, so the cues of a track are read
// only when it has some ✕: every track a batch saves passes here.
export async function forgetCoveredRefusals(
  client: QueryClient,
  saved: { contentId: string; draft: CueDraft }[],
): Promise<void> {
  try {
    const all = await client.fetchQuery(cueRefusalsQuery)
    const covered = (
      await Promise.all(
        saved.map(async ({ contentId, draft }) => {
          const prefix = refusalPrefixOf(contentId)
          if (!all.some((r) => r.track.startsWith(prefix))) return []
          const read = await client.fetchQuery(trackCuesQuery(contentId))
          if (!read) return []
          const track = refusalTrackOf(contentId, read.durationMs)
          // The ✕ sit on the program's grid: a drop on a grid the DJ moved is measured there too.
          const program = editableGridOf(read.grid)
          const drops = draftDrops(draft.cues, draft.locked).map((ms) =>
            draft.grid && program ? carriedMs(draft.grid, program, ms) : ms,
          )
          return refusedUnder(refusedMsOf(all, contentId, read.durationMs), drops, read.grid).map(
            (ms) => ({ track, ms }),
          )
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
