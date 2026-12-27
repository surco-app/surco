import type { MusicFileLookup } from '../shared/types'
import type { createConcurrencyLimiter } from './analysisLimiter'
import { musicFileEntries, runOsascript } from './applemusic'

// The review's questions to Music about the files it lists. Their answer can take minutes on a
// library in a NAS, and Music is asked one thing at a time: a closed review that kept its turn
// held back the next one and every conversion adding to Music.
export function createMusicFileLookups(
  limiter: ReturnType<typeof createConcurrencyLimiter>,
  run: typeof runOsascript = runOsascript,
) {
  let open = new AbortController()
  return {
    ask: async (
      candidates: { path: string; title: string }[],
      launch: boolean,
    ): Promise<MusicFileLookup> => {
      const { signal } = open
      try {
        return await limiter.run(
          () => musicFileEntries(candidates, launch, run, undefined, undefined, signal),
          'low',
          signal,
        )
      } catch (error) {
        if (signal.aborted) return { consulted: false, entries: {} }
        throw error
      }
    },
    cancel: (): void => {
      open.abort()
      open = new AbortController()
    },
  }
}
