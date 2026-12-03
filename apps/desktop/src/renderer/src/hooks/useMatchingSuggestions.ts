import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DjProgram } from '../../../shared/djProgram'
import { type PairSuggestion, suggestPairs } from '../../../shared/matchingSuggestions'
import type { SourceNode, SourcePlaylistEntry } from '../../../shared/types'
import { suggestRoles, withoutSeparators } from '../lib/sessionTree'
import { SOURCE_READ } from '../lib/sourcePrograms'

export function mixedPlaylistIds(tree: readonly SourceNode[], made: ReadonlySet<string>): string[] {
  return Object.entries(suggestRoles(withoutSeparators(tree)))
    .filter(([id, role]) => role === 'any' && !made.has(id))
    .map(([id]) => id)
    .sort()
}

export function pathSequences(
  playlists: readonly (readonly Pick<SourcePlaylistEntry, 'path' | 'separator'>[])[],
): string[][] {
  const sequences: string[][] = []
  for (const rows of playlists) {
    let current: string[] = []
    for (const row of rows) {
      if (row.path && !row.separator) {
        current.push(row.path.normalize('NFC'))
        continue
      }
      if (current.length > 0) sequences.push(current)
      current = []
    }
    if (current.length > 0) sequences.push(current)
  }
  return sequences
}

export async function playedTogether(program: DjProgram, mixed: string[]): Promise<string[][]> {
  if (program === 'rekordbox' || program === 'traktor')
    return window.api.dj.playedTogether(program, mixed)
  const rows = await Promise.all(mixed.map((id) => SOURCE_READ[program].playlist(id)))
  return pathSequences(rows)
}

export const SUGGESTIONS_WAIT_MS = 1500

export function useMatchingSuggestions({
  program,
  tree,
  made,
  matched,
  dismissed,
  holding,
}: {
  program: DjProgram | null
  tree: readonly SourceNode[] | undefined
  made: readonly string[]
  matched: readonly (readonly [string, string])[] | undefined
  dismissed: readonly string[]
  holding: boolean
}): { suggestions: PairSuggestion[]; waiting: boolean } {
  const mixed = useMemo(
    () => (program && tree ? mixedPlaylistIds(tree, new Set(made)) : []),
    [program, tree, made],
  )
  const {
    data: sequences,
    isLoading,
    status,
  } = useQuery({
    queryKey: ['source-tree', program, 'played', mixed],
    queryFn: () => playedTogether(program as DjProgram, mixed),
    enabled: program !== null && tree !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const suggestions = useMemo(
    () =>
      program && sequences && matched ? suggestPairs(sequences, matched, new Set(dismissed)) : [],
    [program, sequences, matched, dismissed],
  )
  // Only the program's first answer, read or failed, is waited for. A later read (after a
  // pair is made, or after a failed one) must not put the skeleton back over rows on screen.
  const answered = useRef(new Set<DjProgram>())
  if (program && status !== 'pending') answered.current.add(program)
  // Rows held back by a slow or hung read are worse than a block that pushes them once, so
  // the hold ends on its own and the answer, when it comes, lands as a later read.
  const [late, setLate] = useState<DjProgram | null>(null)
  const waiting =
    isLoading && program !== null && !answered.current.has(program) && late !== program
  const timing = holding && waiting
  useEffect(() => {
    if (!timing || !program) return
    const timer = setTimeout(() => setLate(program), SUGGESTIONS_WAIT_MS)
    return () => clearTimeout(timer)
  }, [timing, program])
  return { suggestions, waiting }
}
