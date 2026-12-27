import type { QueryClient } from '@tanstack/react-query'
import { autoCue, type DropInput } from '../../../shared/autoCue'
import { type CueDraft, draftDrops } from '../../../shared/cueDraft'
import type { CueProfileRead } from '../../../shared/cueProfile'
import { refusalTrackOf } from '../../../shared/proposalRefusals'
import type { TrackCues } from '../../../shared/types'
import {
  cueDropInputQuery,
  cueProfileQuery,
  cueWaveDetailQuery,
  trackCuesQuery,
} from '../hooks/useTrackCues'
import { cueProgramOf } from './cuePrograms'

async function inputOf(client: QueryClient, contentId: string): Promise<DropInput | null> {
  if (cueProgramOf(contentId).readsAudio) return client.fetchQuery(cueDropInputQuery(contentId))
  const [read, words] = await Promise.all([
    client.fetchQuery(trackCuesQuery(contentId)),
    client.fetchQuery(cueWaveDetailQuery(contentId)),
  ])
  return read && words ? { grid: read.grid, phrases: read.phrases, words } : null
}

const tasteOf = (client: QueryClient) =>
  client.getQueryData<CueProfileRead>(cueProfileQuery.queryKey)?.profile?.taste ?? null

// Named by the read already taken and never read for it: a save of many tracks left without
// drops would read each one in the main process, and block it, only to name a lesson. A track
// whose length was never read keeps its lesson.
function trackOf(client: QueryClient, contentId: string): string | undefined {
  const read = client.getQueryData<TrackCues | null>(trackCuesQuery(contentId).queryKey)
  return read ? refusalTrackOf(contentId, read.durationMs) : undefined
}

export async function recordCueEdits(
  client: QueryClient,
  saved: { contentId: string; draft: CueDraft }[],
): Promise<void> {
  const taste = tasteOf(client)
  await Promise.all(
    saved.map(async ({ contentId, draft }) => {
      const drops = draftDrops(draft.cues, draft.locked)
      try {
        if (drops.length === 0) {
          const track = trackOf(client, contentId)
          if (track) await window.api.forgetCueEdit(track)
          return
        }
        const input = await inputOf(client, contentId)
        const lesson = input && autoCue.tasteTrackOf(input, drops, { taste })
        if (!lesson) return
        const track = trackOf(client, contentId)
        await window.api.recordCueEdit(track ? { ...lesson, track } : lesson)
      } catch (e: unknown) {
        window.api.logError(
          `cue taste: recording an edit failed (${e instanceof Error ? e.message : String(e)})`,
        )
      }
    }),
  )
}
