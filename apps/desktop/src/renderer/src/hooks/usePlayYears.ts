import { useQuery } from '@tanstack/react-query'
import { DATED_PLAYS_PROGRAM } from '../../../shared/datedPlays'

// Under the source tree, so the years are read again whenever the library is.
const YEARS_QUERY = ['source-tree', DATED_PLAYS_PROGRAM, 'playYears'] as const

const NONE: readonly number[] = []

export function usePlayYears(enabled: boolean): readonly number[] | undefined {
  const { data, isError } = useQuery({
    queryKey: YEARS_QUERY,
    queryFn: () => window.api.dj.playYears(DATED_PLAYS_PROGRAM),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  })
  if (!enabled) return NONE
  return data ?? (isError ? NONE : undefined)
}
