import { matchingBlocks, withBlockSeparators } from '../../../shared/matchingBlocks'
import type { SourcePlaylistEntry } from '../../../shared/types'
import type { MatchingPartner } from './matchingPartners'

const nfc = (path: string): string => path.normalize('NFC')
const key = (a: string, b: string): string => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`)

export function unionPathPairs(
  surco: readonly (readonly [string, string])[],
  rekordbox: readonly (readonly [string, string])[],
  pathOfId: ReadonlyMap<string, string>,
): [string, string][] {
  const seen = new Set<string>()
  const out: [string, string][] = []
  const add = (a: string, b: string): void => {
    const [x, y] = [nfc(a), nfc(b)]
    if (x === y || seen.has(key(x, y))) return
    seen.add(key(x, y))
    out.push([x, y])
  }
  for (const [a, b] of surco) add(a, b)
  for (const [a, b] of rekordbox) {
    const [x, y] = [pathOfId.get(a), pathOfId.get(b)]
    if (x && y) add(x, y)
  }
  return out
}

const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path
export const titleOf = (e: SourcePlaylistEntry): string =>
  e.preview?.title || (e.path ? fileName(e.path) : '')

function byPath(entries: readonly SourcePlaylistEntry[]): Map<string, SourcePlaylistEntry> {
  const map = new Map<string, SourcePlaylistEntry>()
  for (const e of entries) if (e.path && !e.separator) map.set(nfc(e.path), e)
  return map
}

export function matchingEntriesFor(
  entries: readonly SourcePlaylistEntry[],
  pairs: readonly (readonly [string, string])[],
): SourcePlaylistEntry[] {
  const here = byPath(entries)
  const held = pairs.filter(([a, b]) => here.has(nfc(a)) && here.has(nfc(b)))
  const blocks = matchingBlocks(
    held.map(([a, b]) => [nfc(a), nfc(b)] as const),
    (path) => titleOf(here.get(path) as SourcePlaylistEntry),
  )
  return withBlockSeparators(
    blocks.map((block) => block.map((path) => here.get(path) as SourcePlaylistEntry)),
  )
}

// Indexes the collection and the pairs once, so asking for every file of a ⌘A selection costs
// one lookup each instead of a walk over the whole collection each.
export function pathPartners(
  pairs: readonly (readonly [string, string])[],
  entries: readonly SourcePlaylistEntry[],
): (path: string) => MatchingPartner[] {
  const here = byPath(entries)
  const othersOf = new Map<string, Set<string>>()
  const link = (from: string, to: string): void => {
    const others = othersOf.get(from) ?? new Set<string>()
    others.add(to)
    othersOf.set(from, others)
  }
  for (const [a, b] of pairs) {
    const [x, y] = [nfc(a), nfc(b)]
    link(x, y)
    link(y, x)
  }
  return (path) =>
    [...(othersOf.get(nfc(path)) ?? [])].flatMap((p) => {
      const e = here.get(p)
      if (!e) return []
      return [
        {
          contentId: p,
          path: p,
          title: titleOf(e),
          artist: e.preview?.artist ?? '',
          key: e.meta.key ?? '',
        },
      ]
    })
}
