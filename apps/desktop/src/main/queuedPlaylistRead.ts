import type { DjReadMain } from '../shared/djApi'
import { mediaPathFromUrl } from '../shared/media'
import { isQueuedId, queuedPlaylistId } from '../shared/queuedIds'
import { subtreeIds } from '../shared/playlistTree'
import type { PlaylistTrackRef, SourcePlaylistEntry } from '../shared/types'
import {
  bringsRows,
  overlaidEntries,
  overlaidMembership,
  overlaidTree,
  playlistsWithNewTracks,
  queuedEdits,
  type RowsOf,
} from './queuedPlaylistOverlay'
import type { EditOp, QueueOp } from './rekordboxQueueOps'

export interface QueuedReadDeps {
  ops: () => readonly QueueOp[]
  rows: (arg: {
    refs: PlaylistTrackRef[]
    surcoSeparator?: string
  }) => Promise<(SourcePlaylistEntry | null)[]>
  allowMedia?: (paths: string[]) => void
  // Changes whenever the collection does; null when there is no collection to read.
  stamp?: () => string | null
  // The collection entry of each file asked about, as the library's own membership finds it.
  contentIds?: (paths: string[]) => Promise<Record<string, string>>
}

const SEPARATOR: PlaylistTrackRef = { separator: true, paths: [] }

const targets = (op: EditOp, playlistId: string): boolean =>
  op.edit.kind === 'create'
    ? queuedPlaylistId(op.id) === playlistId
    : 'playlistId' in op.edit && op.edit.playlistId === playlistId

// The reads the renderer draws from, with the playlist edits waiting in the program's queue
// applied: the library does not hold them until the program closes, and what the DJ did
// must not go back meanwhile. With nothing queued each read is the library's own answer.
export function readWithQueuedEdits<R extends DjReadMain>(read: R, deps: QueuedReadDeps): R {
  const slots = new Map<
    string,
    { stamp: string | null; rows: Promise<(SourcePlaylistEntry | null)[]> }
  >()

  // Counts and membership need the rows of each touched playlist, not their previews, and
  // are asked for on every list render: read once per state of the collection.
  const held = new Map<string, { stamp: string; rows: Promise<SourcePlaylistEntry[]> }>()
  const libraryRows = (id: string): Promise<SourcePlaylistEntry[]> => {
    const stamp = deps.stamp ? deps.stamp() : 'unstamped'
    if (stamp === null) return Promise.resolve(read.playlist(id))
    const kept = held.get(id)
    if (kept && kept.stamp === stamp) return kept.rows
    const made = { stamp, rows: Promise.resolve(read.playlist(id)) }
    held.set(id, made)
    made.rows.catch(() => {
      if (held.get(id) === made) held.delete(id)
    })
    return made.rows
  }

  const forgetLeft = (edits: readonly EditOp[]): void => {
    const live = new Set(edits.map((op) => op.id))
    for (const id of slots.keys()) if (!live.has(id)) slots.delete(id)
  }

  const rowsFor = async (edits: readonly EditOp[]): Promise<RowsOf> => {
    const wanted = edits.filter(bringsRows)
    const found = new Map<string, (SourcePlaylistEntry | null)[]>()
    await Promise.all(
      wanted.map(async (op) => {
        const stamp = deps.stamp ? deps.stamp() : 'unstamped'
        let slot = slots.get(op.id)
        if (!slot || stamp === null || slot.stamp !== stamp) {
          const { edit } = op
          const refs =
            edit.kind === 'insertSeparator'
              ? [SEPARATOR]
              : 'tracks' in edit
                ? (edit.tracks ?? [])
                : []
          const made = { stamp, rows: deps.rows({ refs, surcoSeparator: op.separator?.path }) }
          slot = made
          slots.set(op.id, made)
          made.rows.catch(() => {
            if (slots.get(op.id) === made) slots.delete(op.id)
          })
        }
        const resolved = await slot.rows
        deps.allowMedia?.(
          resolved.flatMap((e) => [
            ...(e?.path && !e.separator ? [e.path] : []),
            ...(e?.preview?.coverUrl ? [mediaPathFromUrl(e.preview.coverUrl)] : []),
          ]),
        )
        found.set(op.id, resolved)
      }),
    )
    return (op) => found.get(op.id) ?? []
  }

  const entriesOf = async (
    id: string,
    edits: readonly EditOp[],
    ofLibrary: (id: string) => Promise<SourcePlaylistEntry[]> = async (own) => read.playlist(own),
  ): Promise<{ before: SourcePlaylistEntry[]; after: SourcePlaylistEntry[] }> => {
    const before = isQueuedId(id) ? [] : await ofLibrary(id)
    const mine = edits.filter((op) => targets(op, id))
    if (mine.length === 0) return { before, after: before }
    return { before, after: overlaidEntries(before, id, mine, await rowsFor(mine)) }
  }

  return {
    ...read,
    playlist: async (id: string) => {
      const edits = queuedEdits(deps.ops())
      forgetLeft(edits)
      if (edits.length === 0 && !isQueuedId(id)) return read.playlist(id)
      return (await entriesOf(id, edits)).after
    },
    // The queue is read before the library: a read that straddles the write can then pair
    // the library from before it with the queue from before it, never with an emptied one,
    // which would take a playlist on screen for deleted.
    tree: async () => {
      const edits = queuedEdits(deps.ops())
      const base = await read.tree()
      forgetLeft(edits)
      if (edits.length === 0) return base
      const touched = await Promise.all(
        playlistsWithNewTracks(edits).map(
          async (id) => [id, (await entriesOf(id, edits, libraryRows)).after] as const,
        ),
      )
      const after = new Map(touched)
      return overlaidTree(base, edits, (id) => after.get(id) ?? [])
    },
    membership: async (paths: string[]) => {
      const edits = queuedEdits(deps.ops())
      const base = await read.membership(paths)
      forgetLeft(edits)
      if (edits.length === 0) return base
      const lists = new Map(
        await Promise.all(
          playlistsWithNewTracks(edits).map(
            async (id) => [id, await entriesOf(id, edits, libraryRows)] as const,
          ),
        ),
      )
      const deleted = edits.filter((op) => op.edit.kind === 'delete')
      const tree = deleted.length > 0 ? await read.tree() : []
      const gone = new Set(
        deleted.flatMap((op) =>
          'playlistId' in op.edit ? subtreeIds(tree, op.edit.playlistId) : [],
        ),
      )
      const idOf = new Map(Object.entries((await deps.contentIds?.(paths)) ?? {}))
      return overlaidMembership(base, paths, lists, gone, idOf)
    },
  }
}
