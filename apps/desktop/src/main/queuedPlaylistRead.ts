import type { DjReadMain } from '../shared/djApi'
import { mediaPathFromUrl } from '../shared/media'
import { isQueuedId, queuedPlaylistId } from '../shared/queuedIds'
import type { PlaylistTrackRef, SourcePlaylistEntry } from '../shared/types'
import {
  bringsRows,
  overlaidEntries,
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

  // The count of a touched playlist needs its rows, not their previews, and is asked for on
  // every list render: read once per state of the collection. Without a stamp there is no
  // way to tell when the rows went stale, so nothing is kept.
  const held = new Map<string, { stamp: string; rows: Promise<SourcePlaylistEntry[]> }>()
  const libraryRows = (id: string): Promise<SourcePlaylistEntry[]> => {
    const stamp = deps.stamp?.() ?? null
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

  const forgetUntouched = (edits: readonly EditOp[]): void => {
    const touched = new Set(playlistsWithNewTracks(edits))
    for (const id of held.keys()) if (!touched.has(id)) held.delete(id)
  }

  // The queue is read before and after the library, and only an edit present at both ends
  // is overlaid. An edit that left the queue meanwhile was written: the library read may or
  // may not hold it, and showing it too would show it twice, so the read stands as the
  // library gave it, and the refetch that follows every flush shows the rest. An edit that
  // arrived meanwhile is overlaid by the next read.
  const settled = (first: readonly EditOp[]): EditOp[] => {
    const now = new Set(queuedEdits(deps.ops()).map((op) => op.id))
    return first.filter((op) => now.has(op.id))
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

  const overlayOf = async (
    id: string,
    before: SourcePlaylistEntry[],
    edits: readonly EditOp[],
  ): Promise<SourcePlaylistEntry[]> => {
    const mine = edits.filter((op) => targets(op, id))
    return mine.length === 0 ? before : overlaidEntries(before, id, mine, await rowsFor(mine))
  }

  return {
    ...read,
    playlist: async (id: string) => {
      const first = queuedEdits(deps.ops())
      forgetLeft(first)
      if (first.length === 0 && !isQueuedId(id)) return read.playlist(id)
      const before = isQueuedId(id) ? [] : await read.playlist(id)
      const edits = settled(first)
      forgetLeft(edits)
      return overlayOf(id, before, edits)
    },
    tree: async () => {
      const first = queuedEdits(deps.ops())
      const base = await read.tree()
      const edits = settled(first)
      forgetLeft(edits)
      forgetUntouched(edits)
      if (edits.length === 0) return base
      const touched = await Promise.all(
        playlistsWithNewTracks(edits).map(
          async (id) =>
            [id, await overlayOf(id, isQueuedId(id) ? [] : await libraryRows(id), edits)] as const,
        ),
      )
      const after = new Map(touched)
      return overlaidTree(base, edits, (id) => after.get(id) ?? [])
    },
  }
}
