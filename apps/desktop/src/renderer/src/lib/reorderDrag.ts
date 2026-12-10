import type { DjProgram } from '../../../shared/types'
import { trackIdOfKey } from './playlistView'

// The rows a drag out of the list carries, recorded by the list when the drag starts, each
// by its row key: a playlist can hold a track twice and the drag moves the copy grabbed. That
// drag hands the OS the files (so a row lands in Spek or Finder), and whether the OS then
// also delivers them as files to Surco's own window is not something to build on: the tree
// reads the rows from here instead. Module state, because the list and the tree share no
// component, and a drag is one at a time.
let dragged: {
  keys: string[]
  grabbed: string | undefined
  aliases: Set<string>
  deck?: DraggedDeckTrack
} | null = null

// The paths are the dragged rows' files. Their other spellings (resolved through the
// symlinked music folder) arrive from main a moment later, long before any drop can.
// `grabbed` is the track of the row the drag started from: a deck takes one track, and with a
// selection dragged it is that row's, not the first one picked.
export function setDraggedRows(
  keys: string[],
  paths: string[] = [],
  grabbed = keys.map(trackIdOfKey)[0],
): void {
  const record = { keys, grabbed, aliases: new Set(paths.map((p) => p.normalize('NFC'))) }
  dragged = record
  if (paths.length === 0) return
  window.api
    .pathAliases(paths)
    .then((all) => {
      for (const p of all) record.aliases.add(p.normalize('NFC'))
    })
    // Main not answering leaves the plain paths, which the record already holds.
    .catch(() => {})
}

// A deck's track dragged by its title. It is no row of the list, which may show another
// playlist by then: the tree adds it by its file, the list moves nothing for it and no deck
// takes it, while the window still knows the file coming back down as no import.
// Its entry in the program the deck plays it from goes with it, so the playlist gets that
// entry and not whichever the file matches.
const DECK_TRACK_KEY = 'deck-track'

export interface DraggedDeckTrack {
  path: string
  contentId: string
  program: DjProgram
}

export function setDraggedDeckTrack(track: DraggedDeckTrack): void {
  setDraggedRows([DECK_TRACK_KEY], [track.path])
  if (dragged) {
    dragged.grabbed = undefined
    dragged.deck = { ...track, path: track.path.normalize('NFC') }
  }
}

export function draggedDeckTrack(): DraggedDeckTrack | null {
  return dragged?.deck ?? null
}

export function draggedRows(): string[] | null {
  return dragged?.keys ?? null
}

export function grabbedRow(): string | null {
  return dragged?.grabbed ?? null
}

export function clearDraggedRows(): void {
  dragged = null
}

// Whether a path is one of the dragged rows' files, in whichever spelling the OS hands it
// back (NFD, or resolved through a symlink).
export function isDraggedPath(path: string): boolean {
  return dragged?.aliases.has(path.normalize('NFC')) ?? false
}

// A drag of the list's rows carries files or nothing. One that brings no files but a link
// or text (from a browser) is another app's drag, even while a stale record is held.
export function carriesOnlyFiles(e: { dataTransfer?: DataTransfer | null }): boolean {
  return Array.from(e.dataTransfer?.types ?? []).every((t) => t === 'Files')
}

// The dragged rows when this drop is that drag coming back down in Surco's window: every
// file it carries is one of theirs. A record left by a drag-out that ended outside the
// window tells this window nothing, so Finder files dropped later are not taken for it.
export function ownRowsDropped(
  e: { dataTransfer?: DataTransfer | null },
  pathOf: (id: string) => string | undefined,
): string[] | null {
  if (!dragged) return null
  const { keys, aliases } = dragged
  const held = new Set([
    ...aliases,
    ...keys.flatMap((key) => pathOf(trackIdOfKey(key))?.normalize('NFC') ?? []),
  ])
  const files = Array.from(e.dataTransfer?.files ?? [])
  if (files.length === 0 && !carriesOnlyFiles(e)) return null
  return files.every((f) => held.has(window.api.getPathForFile(f).normalize('NFC'))) ? keys : null
}

// A separator dragged to reorder the open playlist. It has no file to hand the OS, so it is
// a plain drag inside the list carrying this type, which the window's import does not
// treat as files arriving and the tree does not take as tracks to add.
export const REORDER_TYPE = 'application/x-surco-reorder'

export function isReorderDrag(e: { dataTransfer?: DataTransfer | null }): boolean {
  return e.dataTransfer?.types?.includes(REORDER_TYPE) ?? false
}

export const TREE_NODE_TYPE = 'application/x-surco-tree-node'

export function isTreeNodeDrag(e: { dataTransfer?: DataTransfer | null }): boolean {
  return e.dataTransfer?.types?.includes(TREE_NODE_TYPE) ?? false
}
