import type { RekordboxPlaylistEdit, RekordboxPlaylistTarget } from '../shared/types'
import type { openRekordboxDb } from './rekordboxDb'
import { hexId } from './rekordboxMasterXml'
import { randomPlaylistId } from './rekordboxPlaylistEdit'
import type { EditMade, QueueOp, TrackMade } from './rekordboxQueueOps'

type Db = NonNullable<ReturnType<typeof openRekordboxDb>>

export interface IdSource {
  playlist: () => string
  link: () => string
}

const many = (count: number, next: () => string): string[] =>
  Array.from({ length: count }, () => next())

export function editMade(edit: RekordboxPlaylistEdit, ids: IdSource): EditMade | undefined {
  if (edit.kind === 'add') return { linkIds: many(edit.tracks.length, ids.link) }
  if (edit.kind === 'create')
    return { playlistId: ids.playlist(), linkIds: many(edit.tracks?.length ?? 0, ids.link) }
  if (edit.kind === 'insertSeparator') return { linkIds: [ids.link()] }
  return undefined
}

export function trackMade(wanted: readonly RekordboxPlaylistTarget[], ids: IdSource): TrackMade {
  return {
    playlistIds: wanted.map((t) => (t.id ? null : ids.playlist())),
    linkIds: many(wanted.length, ids.link),
  }
}

// A playlist a queued op will make holds its id from the moment it is queued, so a later op
// drawing at random cannot take it.
export function reservedPlaylistIds(ops: readonly QueueOp[]): string[] {
  return ops.flatMap(madePlaylistIds)
}

export function madePlaylistIds(op: QueueOp): string[] {
  if (op.kind === 'edit') return op.made?.playlistId ? [op.made.playlistId] : []
  if (op.kind === 'track') return (op.made?.playlistIds ?? []).flatMap((id) => (id ? [id] : []))
  return []
}

export function idsNamedBy(edit: RekordboxPlaylistEdit): string[] {
  switch (edit.kind) {
    case 'add':
      return [edit.playlistId, ...(edit.beforeLinkId ? [edit.beforeLinkId] : [])]
    case 'rename':
    case 'delete':
      return [edit.playlistId]
    case 'create':
      return [edit.parentId]
    case 'move':
      return [edit.playlistId, ...edit.linkIds, ...(edit.beforeLinkId ? [edit.beforeLinkId] : [])]
    case 'reorder':
    case 'remove':
      return [edit.playlistId, ...edit.linkIds]
    case 'insertSeparator':
      return [edit.playlistId, edit.beforeLinkId]
    case 'moveNode':
      return [edit.playlistId, edit.parentId, ...(edit.beforeId ? [edit.beforeId] : [])]
    case 'sortNodes':
      return [edit.parentId, ...edit.ids]
  }
}

export function touchedBy(op: QueueOp): string[] {
  if (op.kind === 'edit') {
    const { edit } = op
    return [
      ...('playlistId' in edit ? [edit.playlistId] : []),
      ...('parentId' in edit ? [edit.parentId] : []),
      ...(op.made?.playlistId ? [op.made.playlistId] : []),
    ]
  }
  if (op.kind === 'track')
    return [
      ...op.wanted.flatMap((t) => (t.id ? [t.id] : [])),
      ...op.known,
      ...(op.made?.playlistIds ?? []).flatMap((id) => (id ? [id] : [])),
    ]
  return []
}

export function freePlaylistIds(
  db: Db,
  xmlIds: ReadonlySet<string>,
  count: number,
  avoid: readonly string[],
  draw: () => string = randomPlaylistId,
): string[] {
  const taken = db.prepare('SELECT 1 FROM djmdPlaylist WHERE ID = ?')
  const chosen: string[] = []
  while (chosen.length < count) {
    const id = draw()
    if (taken.get(id) || xmlIds.has(hexId(id)) || avoid.includes(id) || chosen.includes(id))
      continue
    chosen.push(id)
  }
  return chosen
}
