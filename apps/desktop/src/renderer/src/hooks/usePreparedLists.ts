import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { PreparedLists } from '../../../shared/prepare'

const PREPARED_QUERY = ['prepared-lists'] as const
const NO_PREPARED: PreparedLists = {}

export function usePreparedLists(): PreparedLists {
  const queryClient = useQueryClient()
  useEffect(
    () =>
      window.api.prepare.onChanged(() => {
        void queryClient.invalidateQueries({ queryKey: PREPARED_QUERY })
      }),
    [queryClient],
  )
  const { data } = useQuery({
    queryKey: PREPARED_QUERY,
    queryFn: () => window.api.prepare.list(),
    staleTime: Number.POSITIVE_INFINITY,
  })
  return data ?? NO_PREPARED
}
