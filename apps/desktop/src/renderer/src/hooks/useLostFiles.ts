import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import type { DjProgram } from '../../../shared/djProgram'
import type { LostFiles } from '../../../shared/lostFiles'

// Reading it lists every folder of the library, half a minute on a NAS: only asked for by the
// filter or the window that shows it, and not again each time Surco comes to the front.
export function useLostFiles(
  program: DjProgram | null,
  enabled: boolean,
): UseQueryResult<LostFiles> {
  return useQuery({
    queryKey: ['lost-files', program],
    queryFn: () => window.api.lostFiles.list(program as DjProgram),
    enabled: enabled && program !== null,
    staleTime: 0,
    refetchOnWindowFocus: false,
  })
}

// The same read left for when the DJ is away, once for each program: enough for the number
// beside the filter, which is read again for real when it is chosen.
export function useLostFilesIdle(program: DjProgram | null): LostFiles | undefined {
  const { data } = useQuery({
    queryKey: ['lost-files', program, 'idle'],
    queryFn: () => window.api.lostFiles.listIdle(program as DjProgram),
    enabled: program !== null,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  // With the drive out nothing was looked at, and a 0 would say that no file is missing.
  return data && data.tracks.length === 0 && data.away > 0 ? undefined : data
}
