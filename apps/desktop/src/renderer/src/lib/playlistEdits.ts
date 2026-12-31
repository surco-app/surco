import type { TFunction } from 'i18next'
import type {
  PlaylistTrackRef,
  RekordboxEditRefusal,
  RekordboxEditResult,
  RekordboxPlaylistEdit,
  SourceNode,
  SourcePlaylistEntry,
} from '../../../shared/types'
import type { EditMessagePrefix } from './sourcePrograms'

export { moveBefore, movedEntries, reorderedEntries } from '../../../shared/playlistOrder'
export {
  editedTree,
  isPendingNode,
  movedCrateId,
  PENDING_NODE,
  subtreeIds,
} from '../../../shared/playlistTree'

// Every playlist id at or under a node: a folder stands for all it holds.
export function playlistIdsUnder(node: SourceNode): string[] {
  return [
    ...(node.kind === 'playlist' ? [node.id] : []),
    ...(node.children ?? []).flatMap(playlistIdsUnder),
  ]
}

// The drop target that moves `moving` one line up or down, so ⌥⌘↑/↓ writes what a drag
// would: null for the end, undefined when the block already sits at that edge. Down lands
// before the line two past the block's last one, skipping lines of the block itself.
export function stepBefore(
  order: readonly string[],
  moving: ReadonlySet<string>,
  dir: -1 | 1,
): string | null | undefined {
  if (dir === -1) {
    const i = order.findIndex((k) => moving.has(k))
    return i <= 0 ? undefined : order[i - 1]
  }
  const j = order.findLastIndex((k) => moving.has(k))
  if (j === -1 || j === order.length - 1) return undefined
  return order.slice(j + 2).find((k) => !moving.has(k)) ?? null
}

// The entry of the playlist a track being added already is, if any. A track counts by its
// collection entry or by any of its files (the converted one included, since a conversion
// moves the entry to it). Both copies of a track the set plays twice find the same entry.
function heldIn(entries: SourcePlaylistEntry[]): (t: PlaylistTrackRef) => number | undefined {
  const ids = new Map<string, number>()
  const files = new Map<string, number>()
  entries.forEach((e, i) => {
    if (e.separator) return
    if (e.contentId && !ids.has(e.contentId)) ids.set(e.contentId, i)
    const file = e.path?.normalize('NFC')
    if (file && !files.has(file)) files.set(file, i)
  })
  return (t) =>
    (t.contentId !== undefined ? ids.get(t.contentId) : undefined) ??
    t.paths.map((p) => files.get(p.normalize('NFC'))).find((i) => i !== undefined)
}

// How many tracks the playlist already holds of those being added, so the DJ is asked about
// repeats only when there are some. A track the set plays twice is one track there.
export function alreadyIn(entries: SourcePlaylistEntry[], tracks: PlaylistTrackRef[]): number {
  const held = heldIn(entries)
  return new Set(tracks.map(held).filter((i) => i !== undefined)).size
}

// The tracks being added that the playlist does not hold yet, in their order: «Saltar
// repetidas» leaves out what the playlist had and keeps a repeat the set itself plays.
export function notIn(
  entries: SourcePlaylistEntry[],
  tracks: PlaylistTrackRef[],
): PlaylistTrackRef[] {
  const held = heldIn(entries)
  return tracks.filter((t) => held(t) === undefined)
}

const REFUSED: Record<Exclude<RekordboxEditRefusal, 'nothing-to-add'>, string> = {
  cancelled: 'sources.edit.refused.cancelled',
  'rekordbox-running': 'sources.edit.refused.running',
  unreadable: 'sources.edit.refused.unreadable',
  'backup-failed': 'sources.edit.refused.backupFailed',
  'write-failed': 'sources.edit.refused.writeFailed',
  'write-unknown': 'sources.edit.refused.writeUnknown',
  'read-only': 'sources.edit.refused.readOnly',
  stale: 'sources.edit.refused.stale',
  'no-separator': 'sources.edit.refused.noSeparator',
  'bad-name': 'sources.edit.refused.badName',
}

// How an edit ended: it went in, something was left out, it waits for the program, it failed.
export type EditTone = 'done' | 'warn' | 'neutral' | 'danger'

const WAITING: ReadonlySet<RekordboxEditRefusal> = new Set(['cancelled', 'rekordbox-running'])

export function subtreeCounts(node: SourceNode): { playlists: number; folders: number } {
  let playlists = 0
  let folders = 0
  const walk = (nodes: readonly SourceNode[]): void => {
    for (const n of nodes) {
      if (n.kind === 'folder') folders += 1
      else playlists += 1
      walk(n.children ?? [])
    }
  }
  walk(node.children ?? [])
  return { playlists, folders }
}

export function refusalKey(reason: Exclude<RekordboxEditRefusal, 'nothing-to-add'>): string {
  return REFUSED[reason]
}

// The line a refused edit says, or null when there is none of its own: an add that found
// nothing to add reports elsewhere, and a refusal told in the queue's notice of what earlier
// writes of the batch put in would only cover that notice and say nothing changed.
export function refusalMessage(
  tr: TFunction | ((key: string) => string),
  result: RekordboxEditResult,
  messagePrefix: EditMessagePrefix = 'sources.edit.',
): { text: string; tone: EditTone } | null {
  if (result.applied || 'queued' in result || result.reason === 'nothing-to-add' || result.told)
    return null
  return {
    text: tr(REFUSED[result.reason].replace('sources.edit.', messagePrefix)),
    tone: WAITING.has(result.reason) ? 'neutral' : 'danger',
  }
}

// The line the user reads after an edit, or null when the list itself already shows what
// happened. An add always reports, because tracks it could not add vanish from the gesture
// with no other trace. A queued edit has its own notice, which can close the program.
export function editMessage(
  tr: TFunction,
  edit: RekordboxPlaylistEdit,
  result: RekordboxEditResult,
  playlistName: string,
  messagePrefix: EditMessagePrefix = 'sources.edit.',
): { text: string; tone: EditTone } | null {
  const own = (key: string): string => key.replace('sources.edit.', messagePrefix)
  if (!result.applied && 'queued' in result) return null
  if (!result.applied && result.reason !== 'nothing-to-add')
    return refusalMessage(tr, result, messagePrefix)
  if ((edit.kind !== 'add' && edit.kind !== 'create') || !result.report) return null
  const r = result.report
  const parts = [
    r.added > 0
      ? tr(own('sources.edit.added'), { count: r.added, name: playlistName })
      : tr(own('sources.edit.noneAdded'), { name: playlistName }),
  ]
  if (r.already > 0) parts.push(tr(own('sources.edit.already'), { count: r.already }))
  if (r.notInCollection > 0)
    parts.push(tr(own('sources.edit.notInCollection'), { count: r.notInCollection }))
  if (r.ambiguous > 0) parts.push(tr(own('sources.edit.ambiguous'), { count: r.ambiguous }))
  return {
    text: parts.join('. '),
    tone: r.added === 0 || r.ambiguous > 0 ? 'warn' : 'done',
  }
}

export function reopenedPlaylist(
  open: { id: string; name: string; folders: string[] } | null,
  node: SourceNode,
  to: { id: string; name: string; folders: string[] },
  join: string,
): { node: SourceNode; folders: string[] } | null {
  if (!open) return null
  if (open.id === node.id)
    return { node: { ...node, id: to.id, name: to.name }, folders: to.folders }
  if (!open.id.startsWith(`${node.id}${join}`)) return null
  const depth = node.id.split(join).length - 1
  return {
    node: {
      id: to.id + open.id.slice(node.id.length),
      name: open.name,
      kind: 'playlist',
      count: 0,
    },
    folders: [...to.folders, to.name, ...open.folders.slice(depth + 1)],
  }
}
