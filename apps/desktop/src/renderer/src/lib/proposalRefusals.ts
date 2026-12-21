import type { QueryClient } from '@tanstack/react-query'
import { type ProposalRefusal, refusalTrackOf } from '../../../shared/proposalRefusals'

// An unreadable file is read as no refusals: Auto mark waits for this answer before
// proposing on its own, and must not wait forever.
export const cueRefusalsQuery = {
  queryKey: ['cue-refusals'] as const,
  queryFn: (): Promise<ProposalRefusal[]> => window.api.cueRefusals().catch(() => []),
  staleTime: Number.POSITIVE_INFINITY,
}

export function refuseProposal(
  client: QueryClient,
  contentId: string,
  durationMs: number,
  ms: number,
): void {
  const refusal = { track: refusalTrackOf(contentId, durationMs), ms }
  client.setQueryData<ProposalRefusal[]>(cueRefusalsQuery.queryKey, (all = []) =>
    all.some((r) => r.track === refusal.track && r.ms === ms) ? all : [...all, refusal],
  )
  window.api.refuseProposal(refusal).catch((error) => window.api.logError(String(error)))
}
