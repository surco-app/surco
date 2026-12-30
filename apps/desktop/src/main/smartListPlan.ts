import type { DjProgram } from '../shared/djProgram'
import {
  type AddedDate,
  type DatedPlays,
  matchesSmartList,
  type SmartList,
  type SmartSeparators,
  unknownForNoDate,
} from '../shared/smartList'
import type {
  PlaylistTrackRef,
  RekordboxPlaylistEdit,
  SourceNode,
  SourcePlaylistEntry,
} from '../shared/types'
import type { IndexedTags } from './tagIndex'

export interface PlanInput {
  list: SmartList
  program: DjProgram
  tree: SourceNode[]
  entries: SourcePlaylistEntry[] | null
  collection: string[]
  // Named by its id, a track needs no lookup by path, which on a network drive resolves every
  // file through its folders in the main process.
  idOf?(path: string): string | undefined
  // Two rows of the collection for one file: the program refuses to guess which one a playlist
  // takes, so asking would only resolve the file on the drive again on every pass.
  heldTwice?(path: string): boolean
  tagsOf(path: string): IndexedTags
  playsOf?(path: string): number | undefined
  datedPlaysOf?(path: string): DatedPlays | undefined
  addedOf?(path: string): AddedDate | undefined
  indexComplete: boolean
  separators: SmartSeparators
  placeInFolder: string | null
}

export type SmartPlan =
  | { kind: 'wait' }
  | { kind: 'drop' }
  | { kind: 'edits'; edits: RekordboxPlaylistEdit[] }

const nfc = (path: string): string => path.normalize('NFC')

function findNode(nodes: SourceNode[], id: string): SourceNode | null {
  for (const node of nodes) {
    if (node.id === id) return node
    const inside = node.children ? findNode(node.children, id) : null
    if (inside) return inside
  }
  return null
}

const hasPlaylist = (nodes: SourceNode[]): boolean =>
  nodes.some((node) => node.kind === 'playlist' || hasPlaylist(node.children ?? []))

// A Serato crate holding subcrates reads as a playlist, having tracks of its own, but it is
// where the DJ keeps the crates below it.
const holdsLists = (node: SourceNode): boolean =>
  node.kind === 'folder' || (node.children?.length ?? 0) > 0

function findFolder(nodes: SourceNode[], name: string): SourceNode | null {
  for (const node of nodes) {
    if (holdsLists(node) && node.name.toLowerCase() === name.toLowerCase()) return node
    const inside = node.children ? findFolder(node.children, name) : null
    if (inside) return inside
  }
  return null
}

export function placementParent(tree: SourceNode[], folderName: string | null): string {
  if (folderName === null) return 'root'
  return findFolder(tree, folderName)?.id ?? 'root'
}

// Where a create for this list goes in this program, the parent an adoption looks under too.
export function createParent(
  list: SmartList,
  program: DjProgram,
  tree: SourceNode[],
  placeInFolder: string | null,
): string {
  const chosen = list.placeIn?.program === program ? list.placeIn.parentId : null
  if (chosen === null) return placementParent(tree, placeInFolder)
  return chosen === 'root' || findNode(tree, chosen) ? chosen : 'root'
}

export function planSmartList(input: PlanInput): SmartPlan {
  const { list, program, tree, entries, collection, tagsOf, separators } = input
  const link = list.links[program]
  const verdictOf = (path: string): boolean | null => {
    const tags = tagsOf(path)
    return tags === 'unknown'
      ? null
      : matchesSmartList(
          list,
          tags,
          separators,
          input.playsOf?.(path),
          input.datedPlaysOf?.(path),
          input.addedOf?.(path),
        )
  }
  const matches = (path: string): boolean => verdictOf(path) === true && !input.heldTwice?.(path)
  const refOf = (path: string): PlaylistTrackRef => {
    const contentId = input.idOf?.(path)
    return contentId === undefined ? { paths: [path] } : { contentId, paths: [path] }
  }

  if (!link) {
    if (!input.indexComplete) return { kind: 'wait' }
    // Made without knowing the plays, the playlist would be missing tracks.
    const waitsFor = (path: string): boolean =>
      tagsOf(path) !== 'unknown' &&
      verdictOf(path) === null &&
      !unknownForNoDate(list, input.playsOf?.(path), input.datedPlaysOf?.(path))
    if (collection.some(waitsFor)) return { kind: 'wait' }
    const parentId = createParent(list, program, tree, input.placeInFolder)
    const tracks = collection.filter(matches).map(refOf)
    return {
      kind: 'edits',
      edits: [{ kind: 'create', parentId, name: list.name, folder: false, tracks }],
    }
  }
  if ('opId' in link) return { kind: 'wait' }
  if ('dropped' in link) return { kind: 'edits', edits: [] }
  if (!('playlistId' in link)) return { kind: 'wait' }

  const node = findNode(tree, link.playlistId)
  // Engine DJ and VirtualDJ read a library that is not there as one without playlists; only a
  // tree that still holds some can tell that the DJ deleted this one.
  if (!node) return hasPlaylist(tree) ? { kind: 'drop' } : { kind: 'wait' }

  if (entries === null) return { kind: 'wait' }

  const edits: RekordboxPlaylistEdit[] = []
  // Engine DJ and VirtualDJ store a name trimmed; comparing untrimmed would rename it every pass.
  if (node.name.trim() !== list.name.trim()) {
    edits.push({ kind: 'rename', playlistId: link.playlistId, name: list.name.trim() })
  }

  const present = entries.filter((e) => !e.separator && e.path !== null)
  const inCollection = new Map(collection.map((path) => [nfc(path), path]))
  const presentPaths = new Set(present.map((e) => nfc(e.path as string)))

  const linkIds = present.flatMap((e) => {
    const own = inCollection.get(nfc(e.path as string))
    if (own === undefined || e.linkId === undefined) return []
    return verdictOf(own) === false ? [e.linkId] : []
  })
  if (linkIds.length > 0) edits.push({ kind: 'remove', playlistId: link.playlistId, linkIds })

  const tracks = collection
    .filter((path) => !presentPaths.has(nfc(path)) && matches(path))
    .map(refOf)
  if (tracks.length > 0) edits.push({ kind: 'add', playlistId: link.playlistId, tracks })

  return { kind: 'edits', edits }
}
