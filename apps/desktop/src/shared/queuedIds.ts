import type { RekordboxPlaylistEdit } from './types'

// A playlist or row that only exists in a program's queue has no id of the program's own
// until the queue is written, so it is named by the op that makes it. The id is derived
// from the op id, which is stored with the op: it is the same on every read and the writer
// can map it to the real id the moment it creates the thing. Program ids never hold a colon.
const PREFIX = 'queued:'

export const queuedPlaylistId = (opId: string): string => `${PREFIX}${opId}`

export const queuedLinkId = (opId: string, ref: number): string => `${PREFIX}${opId}:${ref}`

export const isQueuedId = (id: string): boolean => id.startsWith(PREFIX)

export function queuedOpOf(id: string): string | null {
  if (!isQueuedId(id)) return null
  return id.slice(PREFIX.length).split(':')[0]
}

export function idsNamedBy(edit: RekordboxPlaylistEdit): string[] {
  switch (edit.kind) {
    case 'add':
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
  }
}

export const namesQueued = (edit: RekordboxPlaylistEdit): boolean =>
  idsNamedBy(edit).some(isQueuedId)

// A queued id only means something while the op that makes it is still queued: once that op
// was written or dropped, the id has no real one to stand for.
export const makersQueued = (
  edit: RekordboxPlaylistEdit,
  queuedOps: ReadonlySet<string>,
): boolean =>
  idsNamedBy(edit).every((id) => {
    const maker = queuedOpOf(id)
    return maker === null || queuedOps.has(maker)
  })

// The edit with every queued id swapped for the real one; null when one has no real id,
// because the op that makes it was refused or dropped.
export function resolvedEdit(
  edit: RekordboxPlaylistEdit,
  real: ReadonlyMap<string, string>,
): RekordboxPlaylistEdit | null {
  let missing = false
  const one = (id: string): string => {
    if (!isQueuedId(id)) return id
    const found = real.get(id)
    if (found === undefined) missing = true
    return found ?? id
  }
  const many = (ids: string[]): string[] => ids.map(one)
  const orNull = (id: string | null): string | null => (id === null ? null : one(id))
  let out: RekordboxPlaylistEdit
  switch (edit.kind) {
    case 'add':
      out = { ...edit, playlistId: one(edit.playlistId) }
      break
    case 'rename':
    case 'delete':
      out = { ...edit, playlistId: one(edit.playlistId) }
      break
    case 'create':
      out = { ...edit, parentId: one(edit.parentId) }
      break
    case 'move':
      out = {
        ...edit,
        playlistId: one(edit.playlistId),
        linkIds: many(edit.linkIds),
        beforeLinkId: orNull(edit.beforeLinkId),
      }
      break
    case 'reorder':
    case 'remove':
      out = { ...edit, playlistId: one(edit.playlistId), linkIds: many(edit.linkIds) }
      break
    case 'insertSeparator':
      out = { ...edit, playlistId: one(edit.playlistId), beforeLinkId: one(edit.beforeLinkId) }
      break
    case 'moveNode':
      out = {
        ...edit,
        playlistId: one(edit.playlistId),
        parentId: one(edit.parentId),
        beforeId: orNull(edit.beforeId),
      }
      break
  }
  return missing ? null : out
}

// What a track operation may keep of the playlists it names: a queued id is turned into the
// playlist's name while the op that makes it is still queued (the writer files by name, after
// the create), and dropped once it is not.
export function settledTargets(
  wanted: { id?: string; name: string }[],
  known: string[],
  queuedOps: ReadonlySet<string>,
): { wanted: { id?: string; name: string }[]; known: string[] } {
  return {
    wanted: wanted.flatMap((t) => {
      if (t.id === undefined || !isQueuedId(t.id)) return [t]
      const maker = queuedOpOf(t.id)
      return maker !== null && queuedOps.has(maker) ? [{ name: t.name }] : []
    }),
    known: known.filter((id) => !isQueuedId(id)),
  }
}
