import { hashKey, type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { DJ_PROGRAMS, type DjProgram } from '../../../shared/djProgram'
import type {
  RekordboxEditResult,
  RekordboxPlaylistEdit,
  SourceNode,
  SourcePlaylistEntry,
} from '../../../shared/types'
import { announceAppliesLater } from '../lib/appliesLater'
import { markOwnRemovals, takeOwnRemoval } from '../lib/ownRemovals'
import {
  type EditTone,
  editedTree,
  editMessage,
  movedEntries,
  reorderedEntries,
  subtreeIds,
} from '../lib/playlistEdits'
import { SOURCE_PROGRAMS } from '../lib/sourcePrograms'

// Moves still waiting for their write, per playlist query. Kept per client, not per hook,
// because App edits through two of these hooks over the same cache.
const pendingMoves = new WeakMap<QueryClient, Map<string, number>>()

function movesOf(client: QueryClient): Map<string, number> {
  let moves = pendingMoves.get(client)
  if (!moves) {
    moves = new Map()
    pendingMoves.set(client, moves)
  }
  return moves
}

// Reads every list again. `own` ends with the playlist given, for whoever goes on over its rows
// alone: another one can be the whole collection, or on a volume that hangs.
export function rereadPlaylists(
  client: QueryClient,
  playlistHash: string | null,
  due: (hash: string) => boolean = () => true,
): { own: Promise<unknown>; all: Promise<unknown> } {
  const read = (its: boolean): Promise<void> =>
    client.invalidateQueries({
      queryKey: ['source-playlist'],
      predicate: (q) => (q.queryHash === playlistHash) === its && due(q.queryHash),
    })
  const own = read(true)
  return { own, all: Promise.all([own, read(false)]) }
}

// Sends one edit to rekordbox and then re-reads what rekordbox holds: the collection is the
// only truth, so the tree, the open playlist and the separator check are fetched again
// whatever the answer. A move and the tree edits (create, rename, delete, moveNode) are drawn
// before the answer (the dragged row must not snap back during the write); the re-read
// corrects them if the write was refused. An undo does not wait for the re-read: the ones after it
// wait for it, and a collection on a volume that hangs would hold them all. The undo of an order
// still waits for its playlist where the rows drawn are not the ones there: an order not taken,
// or a program that names a row by its place.
export function useRekordboxEdits(
  notify: (text: string, tone: EditTone) => void,
  source: DjProgram = 'rekordbox',
  beforeWrite?: () => Promise<unknown>,
): (
  edit: RekordboxPlaylistEdit,
  playlistName: string,
  opts?: { waitsForReread?: boolean },
) => Promise<RekordboxEditResult> {
  const queryClient = useQueryClient()
  const { t: tr } = useTranslation()
  const asks = useRef<Promise<unknown>>(Promise.resolve())
  return useCallback(
    async (edit, playlistName, { waitsForReread = true } = {}) => {
      const sourceEdit = SOURCE_PROGRAMS[source].edit
      if (sourceEdit?.kinds && !sourceEdit.kinds.has(edit.kind))
        return { applied: false, reason: 'read-only' }
      const moving = movesOf(queryClient)
      const movingKey =
        edit.kind === 'move' || edit.kind === 'reorder'
          ? hashKey(['source-playlist', source, edit.playlistId])
          : null
      if (movingKey !== null) moving.set(movingKey, (moving.get(movingKey) ?? 0) + 1)
      let markedIds: string[] = []
      let result: RekordboxEditResult
      // The count comes down however the edit ends, or the playlist is never read again.
      try {
        if (edit.kind === 'move' || edit.kind === 'reorder') {
          const key = ['source-playlist', source, edit.playlistId]
          // A re-read already in flight (a refocus) carries the order from before the move
          // and would land over it; it is dropped, and the re-read after the write replaces it.
          void queryClient.cancelQueries({ queryKey: key })
          queryClient.setQueryData<SourcePlaylistEntry[]>(
            key,
            (prev) =>
              prev &&
              (edit.kind === 'move'
                ? movedEntries(prev, edit.linkIds, edit.beforeLinkId)
                : reorderedEntries(prev, edit.linkIds)),
          )
        }
        const treeKey = ['source-tree', source]
        const { crates } = SOURCE_PROGRAMS[source]
        void queryClient.cancelQueries({ queryKey: treeKey })
        queryClient.setQueryData<SourceNode[]>(treeKey, (prev) => {
          if (!prev) return prev
          if (edit.kind === 'delete' || (edit.kind === 'moveNode' && crates)) {
            markedIds = subtreeIds(prev, edit.playlistId)
            markOwnRemovals(markedIds)
          }
          return editedTree(prev, edit, { crates }) ?? prev
        })
        try {
          if (beforeWrite) {
            const turn = asks.current.then(beforeWrite)
            asks.current = turn.catch(() => {})
            await turn
          }
          result = sourceEdit
            ? await sourceEdit.save(edit, playlistName)
            : { applied: false, reason: 'read-only' }
        } catch {
          result = { applied: false, reason: 'write-failed' }
        }
      } finally {
        if (movingKey !== null) {
          const left = (moving.get(movingKey) ?? 1) - 1
          if (left > 0) moving.set(movingKey, left)
          else moving.delete(movingKey)
        }
      }
      // While moves of a playlist are still queued (a held ⌥⌘↑), a re-read would bring the
      // order from before them and send the rows back a step; the last write's re-read
      // brings them all. A refused write re-reads at once, so its row does not sit where
      // the playlist no longer has it.
      const refused = 'reason' in result
      const rows = rereadPlaylists(
        queryClient,
        movingKey,
        (hash) => refused || !moving.has(hash),
      )
      const reread = Promise.all([
        queryClient.invalidateQueries({ queryKey: ['source-tree'] }),
        rows.all,
        queryClient.invalidateQueries({ queryKey: ['source-separator'] }),
        ...DJ_PROGRAMS.filter((p) => SOURCE_PROGRAMS[p].invalidatesOnEdit).map((p) =>
          queryClient.invalidateQueries({ queryKey: [SOURCE_PROGRAMS[p].membershipKey] }),
        ),
      ]).then(() => {
        for (const id of markedIds) takeOwnRemoval(id)
      })
      if (waitsForReread) await reread
      else if (movingKey !== null && (!result.applied || SOURCE_PROGRAMS[source].linksByPlace))
        await rows.own
      // The ask before the write already says so, but the program can open between the two.
      if (!result.applied && 'queued' in result) announceAppliesLater(source)
      const message = editMessage(tr, edit, result, playlistName, sourceEdit?.messagePrefix)
      if (message) notify(message.text, message.tone)
      return result
    },
    [queryClient, tr, notify, source, beforeWrite],
  )
}
