import type { QueryClient } from '@tanstack/react-query'
import { autoCue, type DropInput } from '../../../shared/autoCue'
import { type CueDraft, draftDrops } from '../../../shared/cueDraft'
import type { CueProfileRead } from '../../../shared/cueProfile'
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

export async function recordCueEdits(
  client: QueryClient,
  saved: { contentId: string; draft: CueDraft }[],
): Promise<void> {
  const taste = tasteOf(client)
  await Promise.all(
    saved.map(async ({ contentId, draft }) => {
      const drops = draftDrops(draft.cues, draft.locked)
      // An engine that cannot learn left no lesson to forget: nothing to read for it.
      if (drops.length === 0 && !autoCue.canLearn) return
      try {
        const input = await inputOf(client, contentId)
        if (!input) return
        if (drops.length === 0) {
          // A lesson is named by the track's candidates, not by its drops: any downbeat asks
          // the engine for the name the lesson an earlier save left goes by.
          const first = input.grid.find((b) => b.beat === 1)
          const old = first && autoCue.tasteTrackOf(input, [first.ms])
          if (old) await window.api.forgetCueEdit(old.key)
          return
        }
        const track = autoCue.tasteTrackOf(input, drops, { taste })
        if (track) await window.api.recordCueEdit(track)
      } catch (e: unknown) {
        window.api.logError(
          `cue taste: recording an edit failed (${e instanceof Error ? e.message : String(e)})`,
        )
      }
    }),
  )
}
