import type { DjReadMain } from '../shared/djApi'

type Membership = (paths: string[]) => Promise<Record<string, string[]>>

const keyOf = (path: string): string => path.normalize('NFC')

// While the program is open a conversion's repoint waits in its queue, and the library still
// lists the old file until it closes. Read for the new file, the playlists field showed none and
// offered to add the track to a playlist it is in; the new file is in what the old one is in,
// since the repoint carries its playlists over. Once the queue is applied nothing is queued for
// it and the new file is read for itself. A track converted again while the first repoint
// still waits is followed back through both, to the file the library lists.
function sourceListed(path: string, fromOf: ReadonlyMap<string, string>): string {
  const seen = new Set<string>()
  let at = path
  while (fromOf.has(keyOf(at)) && !seen.has(keyOf(at))) {
    seen.add(keyOf(at))
    at = fromOf.get(keyOf(at)) as string
  }
  return at
}

export function membershipFollowingQueue(
  membership: DjReadMain['membership'],
  queuedMoves: () => ReadonlyMap<string, string>,
): Membership {
  return async (paths) => {
    const fromOf = new Map([...queuedMoves()].map(([from, to]) => [keyOf(to), from]))
    const asked = paths.map((path) => sourceListed(path, fromOf))
    const read = await membership([...new Set(asked)])
    return Object.fromEntries(
      paths.flatMap((path, i) => (read[asked[i]] ? [[path, read[asked[i]]]] : [])),
    )
  }
}

export function readFollowingQueue<R extends DjReadMain>(
  read: R,
  queuedMoves: () => ReadonlyMap<string, string>,
): R {
  return { ...read, membership: membershipFollowingQueue(read.membership, queuedMoves) }
}
