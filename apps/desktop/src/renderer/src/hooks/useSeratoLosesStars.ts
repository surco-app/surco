import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { pathKey } from '../lib/pathKey'
import { useAppSettings } from '../lib/settingsContext'
import { sourceCollectionOptions } from '../lib/sourcePrograms'

// Serato is repointed to a replacement when it follows replacements or adds tracks, and only
// for a file its library holds. A conversion that lands on another path in the same Serato
// library moves it, and Serato follows a plain move only with Sync Serato on. Serato re-imports a repointed
// or followed track as a new one, so it loses the stars that live in master.sqlite. Several
// tracks replace or move several files, and one Serato holds is enough to lose stars.
export function useSeratoLosesStars(paths: { replaced: string[]; moved: string[] }): boolean {
  const settings = useAppSettings()
  const repointed = settings.syncSerato || settings.addToSerato ? paths.replaced : []
  const followed = settings.syncSerato ? paths.moved : []
  const watched = [...repointed, ...followed].filter(Boolean)
  const { data } = useQuery({
    ...sourceCollectionOptions('serato'),
    enabled: watched.length > 0,
  })
  const heldKeys = useMemo(
    () => new Set((data ?? []).flatMap((track) => (track.path ? [pathKey(track.path)] : []))),
    [data],
  )
  if (data === undefined) return false
  return watched.some((path) => heldKeys.has(pathKey(path)))
}
