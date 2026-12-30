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
