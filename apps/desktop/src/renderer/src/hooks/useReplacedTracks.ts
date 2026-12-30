import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { DjProgram } from '../../../shared/djProgram'
import type { ToReviewEntry } from '../../../shared/toReview'

export const REPLACED_QUERY = ['replaced-tracks'] as const
const NO_REPLACED: ToReviewEntry[] = []

export function useReplacedTracks(): ToReviewEntry[] {
  const queryClient = useQueryClient()
  useEffect(
    () =>
      window.api.onReplacedChanged(() => {
        void queryClient.invalidateQueries({ queryKey: REPLACED_QUERY })
      }),
    [queryClient],
  )
  const { data } = useQuery({
    queryKey: REPLACED_QUERY,
    queryFn: () => window.api.replacedTracks(),
    staleTime: Number.POSITIVE_INFINITY,
  })
  return data ?? NO_REPLACED
}

export function useReviewReplaced(): {
  review: (path: string, programs?: DjProgram[]) => Promise<ToReviewEntry | null>
  restore: (entry: ToReviewEntry) => Promise<void>
} {
  const queryClient = useQueryClient()
  return {
    review: async (path, programs) => {
      const entry = await window.api.reviewReplaced(path, programs)
      await queryClient.invalidateQueries({ queryKey: REPLACED_QUERY })
      return entry
    },
    restore: async (entry) => {
      await window.api.restoreReplaced(entry)
      // Not awaited, as the undos pressed after this one wait for it.
      void queryClient.invalidateQueries({ queryKey: REPLACED_QUERY })
    },
  }
}
