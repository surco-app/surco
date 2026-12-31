import type { DjMainTable } from '../shared/djApi'
import type { DjProgram } from '../shared/djProgram'
import { playlistNameTaken } from '../shared/playlistNames'
import {
  type AddedDate,
  type DatedPlays,
  isDaysOp,
  matchesSmartList,
  SMART_ADDED_FIELD,
  SMART_DURATION_FIELD,
  SMART_FORMAT_FIELD,
  SMART_PLAYS_FIELD,
  type SmartLink,
  type SmartList,
  type SmartListCounts,
  type SmartListRules,
  type SmartSeparators,
  smartFormatOf,
  unknownForGood,
} from '../shared/smartList'
import type {
  PlaysByYear,
  RekordboxEditResult,
  RekordboxPlaylistEdit,
  SourceNode,
  SourcePlaylistEntry,
} from '../shared/types'
import type { RekordboxQueue } from './rekordboxQueue'
import { editResultOfOutcome } from './rekordboxQueueOps'
import { createParent, planSmartList } from './smartListPlan'
import type { SmartListStore } from './smartListStore'
import type { IndexedTags, TagIndex } from './tagIndex'

export interface SmartSyncDeps {
  store: SmartListStore
  index: TagIndex
  table: DjMainTable
  enabled(): DjProgram[]
  separators(): SmartSeparators
  // 'lost': the queued create left no outcome Surco can read (a restart, or the queue moved on).
  createdIdOf(program: DjProgram, opId: string): QueuedCreate
  dropQueued(program: DjProgram, opId: string): void
  // Whether edits of this playlist wait in the program's queue. Only rekordbox's reads show
  // them; elsewhere the playlist still reads as before them.
  editsQueued(program: DjProgram, playlistId: string): boolean
  changed(): void
  // The tracks a count waited on are read: the open rules dialog asks for its counts again.
  indexed(): void
  // What day it is, for the rules that ask for the plays of this year or the last, or for the
  // tracks added in the last days.
  now(): Date
}

export interface SmartSync {
  // paths: the files whose tags changed, the only ones read again; 'all', every track of every
  // collection checked against the disk, as at launch; without it, only the tracks the index has
  // not seen yet. programs: the only programs read and written.
  run(only?: string[], paths?: string[] | 'all', programs?: DjProgram[]): Promise<void>
  // Files whose write may land after the pass that reads them next: the pass after that one
  // reads them once more.
  readAgain(paths: string[]): void
  followEdit(program: DjProgram, edit: RekordboxPlaylistEdit, result: RekordboxEditResult): void
  remove(list: SmartList): Promise<void>
  previewCounts(rules: SmartListRules): Promise<SmartListCounts>
  // The name of every playlist and folder in the programs the lists are written to.
  takenNames(): Promise<Set<string>>
  // Whether a program the lists are written to would refuse the list's name where its playlist
  // is or would be made, taken there by another playlist.
  nameTaken(list: SmartListDraft): Promise<boolean>
}

// What a pass reads again from the disk before matching: every track, the tracks not seen yet, and
// the files named.
interface Sweep {
  every: boolean
  unseen: boolean
  paths: Set<string>
}

type SmartListDraft = Pick<SmartList, 'name'> & Partial<Pick<SmartList, 'id' | 'placeIn'>>

interface Held {
  collection: string[]
  // How often the program played each file; a file is left out when it cannot tell.
  plays: Map<string, number>
  // Those plays by year; a file is left out when the program does not date them.
  byYear: Map<string, PlaysByYear>
  // When the program added each file, in ms; a file is left out when it does not say.
  added: Map<string, number>
  // The stars of a program that keeps them apart from the file's; a file is left out when its
  // own tag is what counts.
  ratings: Map<string, string>
  // How long each file is, in seconds; a file is left out when the program does not say.
  durations: Map<string, number>
}

interface ProgramView extends Held {
  // The program's own id of each file its collection holds once.
  ids: Map<string, string>
  twice: Set<string>
  tree: SourceNode[]
  // The library read: a switch in Ajustes during the pass makes every id in the view foreign.
  library: string
}

// Serato and VirtualDJ take a playlist's id from its name and the names above it, so a rename
// or a move gives it a new id: the list finds it again by its name under the parent it was put in.
const NAMED_IDS: readonly DjProgram[] = ['serato', 'virtualdj']

function namePath(nodes: SourceNode[], id: string): string[] | null {
  if (id === 'root') return []
  for (const node of nodes) {
    if (node.id === id) return [node.name]
    const inside = namePath(node.children ?? [], id)
    if (inside) return [node.name, ...inside]
  }
  return null
}

function idAtPath(nodes: SourceNode[], path: string[]): string | null {
  const [name, ...rest] = path
  if (name === undefined) return 'root'
  const node = nodes.find((n) => n.name === name)
  if (!node) return null
  return rest.length === 0 ? node.id : idAtPath(node.children ?? [], rest)
}

const linkTo = (
  program: DjProgram,
  playlistId: string,
  parentId: string,
  tree: SourceNode[],
): SmartLink => {
  if (!NAMED_IDS.includes(program)) return { playlistId }
  const parentPath = namePath(tree, parentId)
  return parentPath ? { playlistId, parentId, parentPath } : { playlistId, parentId }
}

// The playlist's own name, the last of the names its id is made of: neither program allows the
// separator in a name.
const ownName = (program: DjProgram, id: string): string =>
  id.split(program === 'serato' ? '%%' : '/').pop() ?? id

function parentOf(nodes: SourceNode[], id: string, parentId = 'root'): string | null {
  for (const node of nodes) {
    if (node.id === id) return parentId
    const inside = parentOf(node.children ?? [], id, node.id)
    if (inside !== null) return inside
  }
  return null
}

// The edits the DJ makes in the tree, seen after they are written, so a list's playlist moved
// there is followed.
export function followingSmartMoves(
  table: DjMainTable,
  seen: SmartSync['followEdit'],
): DjMainTable {
  const followed = { ...table }
  for (const program of Object.keys(table) as DjProgram[]) {
    const edit = table[program].edit
    if (!edit) continue
    followed[program] = {
      ...table[program],
      edit: {
        ...edit,
        save: async (change, label) => {
          const result = await edit.save(change, label)
          seen(program, change, result)
          return result
        },
      },
    }
  }
  return followed
}

function playlistsNamed(
  nodes: SourceNode[],
  name: string,
  parentId = 'root',
): { node: SourceNode; parentId: string }[] {
  return nodes.flatMap((node) => [
    ...(node.kind === 'playlist' && !node.smart && node.name.trim() === name.trim()
      ? [{ node, parentId }]
      : []),
    ...playlistsNamed(node.children ?? [], name, node.id),
  ])
}

const nfc = (path: string): string => path.normalize('NFC')

function datedIn({ byYear }: Held, path: string, thisYear: number): DatedPlays | undefined {
  const years = byYear.get(nfc(path))
  return years && { byYear: years, thisYear }
}

const addedIn = ({ added }: Held, path: string, now: number): AddedDate => ({
  at: added.get(nfc(path)),
  now,
})

function findNode(nodes: SourceNode[], id: string): SourceNode | null {
  for (const node of nodes) {
    if (node.id === id) return node
    const inside = node.children ? findNode(node.children, id) : null
    if (inside) return inside
  }
  return null
}

// Kept apart from playlist ids, which some programs take from names a DJ can type.
export type QueuedCreate = { id: string } | 'refused' | 'waiting' | 'lost'

// A file that could not be read may be on a drive that is back by now. Asked for on every pass,
// a collection whose drive stays unplugged would be a stat of each file each time.
const RETRY_UNREAD_MS = 5 * 60_000

export function createdIdInQueue(
  queue: Pick<RekordboxQueue, 'peekOutcome' | 'busy' | 'everyQueuedOp'>,
  opId: string,
): QueuedCreate {
  const outcome = queue.peekOutcome(opId)
  if (outcome) {
    const result = editResultOfOutcome(outcome)
    if (!result.applied) return 'refused'
    return result.createdId ? { id: result.createdId } : 'lost'
  }
  if (queue.busy() || queue.everyQueuedOp().some((op) => op.id === opId)) return 'waiting'
  // A discard clears the smart list's link (forgetDiscarded), so a create gone without an outcome
  // was most likely written before a restart: outcomes live in memory only. Only the program's
  // tree can tell.
  return 'lost'
}

// The queue remembers a discard only until Surco quits; the link must not outlive it, or after a
// restart the create would read as lost and a playlist of the DJ's could be adopted.
export function forgetDiscarded(
  store: Pick<SmartListStore, 'all' | 'clearLink'>,
  program: DjProgram,
  opIds: string[],
): boolean {
  const gone = new Set(opIds)
  const lists = store.all().filter((list) => {
    const link = list.links[program]
    return link !== undefined && 'opId' in link && gone.has(link.opId)
  })
  for (const list of lists) store.clearLink(list.id, program)
  return lists.length > 0
}

export function createSmartSync(deps: SmartSyncDeps): SmartSync {
  const { store, index, table } = deps
  const editable = (): DjProgram[] => deps.enabled().filter((p) => table[p].edit)

  // What each program's collection held when last read, which the counts of the rules dialog
  // reuse while the DJ types.
  const lastCollections = new Map<DjProgram, Held>()
  const collectionOf = async (
    program: DjProgram,
  ): Promise<(Held & Pick<ProgramView, 'ids' | 'twice'>) | null> => {
    const read = table[program].read.collection
    if (!read) return null
    const tracks = await read()
    const collection = tracks.flatMap((t) => (t.path === null ? [] : [t.path]))
    const plays = new Map<string, number>()
    const byYear = new Map<string, PlaysByYear>()
    const added = new Map<string, number>()
    const ratings = new Map<string, string>()
    const durations = new Map<string, number>()
    lastCollections.set(program, { collection, plays, byYear, added, ratings, durations })
    const ids = new Map<string, string>()
    const twice = new Set<string>()
    for (const {
      path,
      contentId,
      playCount,
      playsByYear,
      addedAt,
      rating,
      durationSec,
    } of tracks) {
      if (path === null) continue
      const own = nfc(path)
      if (playCount !== undefined) plays.set(own, playCount)
      if (playsByYear !== undefined) byYear.set(own, playsByYear)
      if (addedAt !== undefined) added.set(own, addedAt)
      if (rating !== undefined) ratings.set(own, rating)
      if (durationSec) durations.set(own, durationSec)
      if (ids.has(own)) twice.add(own)
      else ids.set(own, contentId)
    }
    for (const own of twice) ids.delete(own)
    return { collection, plays, byYear, added, ratings, durations, ids, twice }
  }

  const tagsIn = ({ ratings, durations }: Held, path: string): IndexedTags => {
    const tags = index.tagsOf(path)
    if (tags === 'unknown') return tags
    const own = nfc(path)
    const rating = ratings.get(own)
    const custom = {
      ...tags.custom,
      [SMART_FORMAT_FIELD]: smartFormatOf(path),
      [SMART_DURATION_FIELD]: String(durations.get(own) ?? ''),
    }
    return { ...tags, custom, ...(rating !== undefined && { rating }) }
  }

  // The dialog's counts read the tracks the index has not seen, whether or not a list exists
  // (a pass with none reads nothing). Counts asked meanwhile share the read, and are pending
  // until it ends rather than wait minutes on a big collection.
  const reading = new Map<DjProgram, Promise<string[]>>()
  // Tracks the counts tried to read once, whatever came of it: a file offline or unreadable,
  // read again for every count, would keep the count pending and asking again for ever.
  const tried = new Set<string>()
  const readingUnseen = (program: DjProgram, collection: string[]): Promise<string[]> => {
    const running = reading.get(program)
    if (running) return running
    const unseen = index
      .unseen(collection)
      .then((paths) => paths.filter((path) => !tried.has(nfc(path))))
    reading.set(program, unseen)
    void unseen
      .then(async (paths) => {
        if (paths.length === 0) return false
        try {
          await index.refresh(paths)
        } catch (error) {
          console.warn(`smart lists: ${program} tags unread`, error)
        }
        for (const path of paths) tried.add(nfc(path))
        return true
      })
      .catch((error) => {
        console.warn(`smart lists: ${program} tags unread`, error)
        return false
      })
      .then((read) => {
        reading.delete(program)
        if (read) deps.indexed()
      })
    return unseen
  }

  // When each program was last asked for the files that could not be read.
  const askedUnread = new Map<DjProgram, number>()

  // An unplugged drive or a missing database reads as an empty library, every playlist of the
  // lists seemingly deleted by the DJ.
  const viewOf = async (program: DjProgram, sweep: Sweep): Promise<ProgramView | null> => {
    const library = store.library(program)
    if (!(await table[program].read.available())) return null
    const read = await collectionOf(program)
    if (read === null) return null
    const { collection } = read
    const now = deps.now().getTime()
    // The first pass only starts the wait: what it has not seen it reads in any case.
    const asked = askedUnread.get(program)
    const retries = asked !== undefined && now - asked >= RETRY_UNREAD_MS
    if (sweep.every || (sweep.unseen && (retries || asked === undefined)))
      askedUnread.set(program, now)
    if (sweep.every) await index.refresh(collection)
    else if (sweep.unseen) {
      const unseen = collection.filter(
        (path) => !index.complete([path]) || (retries && index.tagsOf(path) === 'unknown'),
      )
      if (unseen.length > 0) await index.refresh(unseen)
    }
    return { ...read, tree: await table[program].read.tree(), library }
  }

  // The folder chosen in one program is matched by name in the others, which have their own ids.
  // A folder id means that folder only in the library it was chosen in; anywhere else the list
  // goes by the folder's name, kept from when that library was read.
  const placedHere = (list: SmartList): boolean =>
    list.placeIn?.library === undefined ||
    list.placeIn.library === store.library(list.placeIn.program)
  const placed = (list: SmartList): SmartList =>
    placedHere(list) ? list : { ...list, placeIn: undefined }
  const placeInFolder = (list: SmartList, views: Map<DjProgram, ProgramView>): string | null => {
    if (!list.placeIn || list.placeIn.parentId === 'root') return null
    if (!placedHere(list)) return list.placeIn.name ?? null
    const tree = views.get(list.placeIn.program)?.tree
    const name = (tree && findNode(tree, list.placeIn.parentId)?.name) ?? null
    if (name !== null && name !== list.placeIn.name) store.setPlaceName(list.id, name)
    return name ?? list.placeIn.name ?? null
  }

  const entriesOf = async (
    program: DjProgram,
    list: SmartList,
  ): Promise<SourcePlaylistEntry[] | null> => {
    const link = list.links[program]
    if (!link || !('playlistId' in link)) return null
    try {
      return await table[program].read.playlist(link.playlistId)
    } catch (error) {
      console.warn(`smart list ${list.id}: ${program} playlist unreadable`, error)
      return null
    }
  }

  // Recreating blindly would duplicate a playlist written before a restart, and taking any
  // playlist of that name could take the DJ's own and empty it. Only a single playlist of the
  // name, where the create would have put it and held by no other smart list, is taken. With none
  // anywhere nothing can be harmed, so the list is made again; anything else waits.
  const heldByOthers = (program: DjProgram, listId: string): Set<string> =>
    new Set(
      store.all().flatMap((other) => {
        const link = other.links[program]
        return other.id !== listId && link && 'playlistId' in link ? [link.playlistId] : []
      }),
    )

  // Whether the list's rules pick every track of the playlist in this collection: the one test
  // that tells Surco's own playlist from a DJ's playlist of the same name. An empty playlist
  // passes; a track whose tags are not known, or that is not in the collection, does not. The
  // plays change on their own as the DJ plays, and the last days as they go by, so both are left
  // out while another rule still tells the playlists apart; alone, they are all there is to go by.
  const holdsOnlyMatches = async (
    program: DjProgram,
    rules: SmartListRules,
    playlistId: string,
    held: Held,
  ): Promise<boolean> => {
    const { collection, plays } = held
    const entries = await table[program].read.playlist(playlistId)
    const inCollection = new Map(collection.map((path) => [nfc(path), path]))
    const separators = deps.separators()
    const now = deps.now()
    const thisYear = now.getFullYear()
    const lasting = rules.rules.filter(
      ({ field, op }) =>
        field !== SMART_PLAYS_FIELD && !(field === SMART_ADDED_FIELD && isDaysOp(op)),
    )
    const telling =
      rules.match === 'all' && lasting.length > 0 ? { ...rules, rules: lasting } : rules
    return entries.every((entry) => {
      if (entry.separator) return true
      const own = entry.path === null ? undefined : inCollection.get(nfc(entry.path))
      if (own === undefined) return false
      const tags = tagsIn(held, own)
      if (tags === 'unknown') return false
      const dated = datedIn(held, own, thisYear)
      const added = addedIn(held, own, now.getTime())
      return matchesSmartList(telling, tags, separators, plays.get(nfc(own)), dated, added) === true
    })
  }

  const adoptable = async (
    program: DjProgram,
    list: SmartList,
    view: ProgramView,
    views: Map<DjProgram, ProgramView>,
  ): Promise<{ adopt: string; parentId: string } | 'create' | 'wait'> => {
    const held = heldByOthers(program, list.id)
    const parentId = createParent(placed(list), program, view.tree, placeInFolder(list, views))
    const named = playlistsNamed(view.tree, list.name).filter(({ node }) => !held.has(node.id))
    if (named.length === 0) return 'create'
    const only = named.length === 1 ? named[0] : undefined
    if (!only || only.parentId !== parentId) return 'wait'
    // A playlist of the name with a track the rules would not pick is the DJ's: Surco makes its
    // own beside it rather than empty it.
    return (await holdsOnlyMatches(program, list, only.node.id, view))
      ? { adopt: only.node.id, parentId }
      : 'create'
  }

  // The link as the tree now shows it in a program of named ids: found again after a rename or
  // a move of the playlist or of a folder above it, or given what a link written before parents
  // were kept lacks. It is looked for under the parent it was put in, then under the folder at
  // the names it had, then anywhere, and taken only where a single playlist of its name is.
  // Found anywhere, the playlist may as well be one the DJ made of that name: it is taken only
  // when the rules pick every track in it, and otherwise the link waits as it is. Two or more
  // of the name leave it unclear which one is the list's, so the link waits too; it is dropped
  // only when the name is nowhere in the tree.
  const followed = async (
    program: DjProgram,
    list: SmartList,
    view: ProgramView,
  ): Promise<SmartLink | 'wait' | null> => {
    const { tree } = view
    const link = list.links[program]
    if (!NAMED_IDS.includes(program) || !link || !('playlistId' in link)) return null
    // A playlist whose new name the program refused still has its old one, and the refusal
    // goes with it wherever it is found, or every pass would ask for that name again.
    const { refusedName } = link
    const relinked = (playlistId: string, parentId: string): SmartLink => ({
      ...linkTo(program, playlistId, parentId, tree),
      ...(refusedName !== undefined && { refusedName }),
    })
    const name = refusedName === undefined ? list.name : ownName(program, link.playlistId)
    if (findNode(tree, link.playlistId)) {
      if (link.parentId !== undefined && link.parentPath !== undefined) return null
      // A move still queued has named its parent already; only what is missing is filled in.
      const parentId =
        link.parentId !== undefined && (link.parentId === 'root' || findNode(tree, link.parentId))
          ? link.parentId
          : parentOf(tree, link.playlistId)
      return parentId === null ? null : relinked(link.playlistId, parentId)
    }
    const held = heldByOthers(program, list.id)
    const named = playlistsNamed(tree, name).filter(({ node }) => !held.has(node.id))
    const parents = [
      link.parentId !== undefined && (link.parentId === 'root' || findNode(tree, link.parentId))
        ? link.parentId
        : null,
      link.parentPath ? idAtPath(tree, link.parentPath) : null,
    ]
    for (const parent of parents) {
      if (parent === null) continue
      const under = named.filter(({ parentId }) => parentId === parent)
      if (under.length === 1) return relinked(under[0].node.id, parent)
      if (under.length > 1) return 'wait'
    }
    if (named.length === 0) return renamedByHand(program, list, view, held, parents)
    if (named.length > 1) return 'wait'
    return (await holdsOnlyMatches(program, list, named[0].node.id, view))
      ? relinked(named[0].node.id, named[0].parentId)
      : 'wait'
  }

  // Renamed by the DJ inside the program, the playlist has a name Surco does not know: it is the
  // only playlist under the list's parent, held by no other list, whose tracks the rules all
  // pick. Linked again, the plan gives it back the list's name. An empty one tells nothing.
  const renamedByHand = async (
    program: DjProgram,
    list: SmartList,
    view: ProgramView,
    held: Set<string>,
    parents: (string | null)[],
  ): Promise<SmartLink | null> => {
    const link = list.links[program]
    const parent = parents.find((id) => id !== null)
    if (!link || !('playlistId' in link) || parent === undefined || parent === null) return null
    const siblings = parent === 'root' ? view.tree : (findNode(view.tree, parent)?.children ?? [])
    const found: string[] = []
    for (const node of siblings) {
      if (node.kind !== 'playlist' || held.has(node.id)) continue
      const entries = await table[program].read.playlist(node.id)
      if (!entries.some((entry) => !entry.separator)) continue
      if (await holdsOnlyMatches(program, list, node.id, view)) found.push(node.id)
    }
    const [only] = found
    if (found.length !== 1 || only === undefined) return null
    return {
      ...linkTo(program, only, parent, view.tree),
      ...(link.refusedName !== undefined && { refusedName: link.refusedName }),
    }
  }

  const switched = (program: DjProgram, view: ProgramView): boolean =>
    store.library(program) !== view.library

  const syncList = async (
    program: DjProgram,
    start: SmartList,
    view: ProgramView,
    views: Map<DjProgram, ProgramView>,
    state: { wrote: boolean },
  ): Promise<void> => {
    if (switched(program, view)) return
    const today = deps.now()
    const thisYear = today.getFullYear()
    // Every link is written to the library this view was read from, and every save or delete
    // waits for no read in between: the program may switch library during any await, and its
    // playlist ids name other playlists there.
    const { library } = view
    const link = start.links[program]
    if (link && 'opId' in link) {
      const created = deps.createdIdOf(program, link.opId)
      if (created === 'waiting') return
      let adopted = typeof created === 'object' ? created.id : null
      if (created === 'lost') {
        const found = await adoptable(program, start, view, views)
        if (found === 'wait') {
          console.warn(`smart list ${start.id}: ${program} queued create lost, no single playlist`)
          return
        }
        if (found !== 'create') adopted = found.adopt
      }
      if (adopted === null) store.clearLink(start.id, program, library)
      else {
        const parentId = createParent(
          placed(start),
          program,
          view.tree,
          placeInFolder(start, views),
        )
        store.setLink(start.id, program, linkTo(program, adopted, parentId, view.tree), library)
      }
      state.wrote = true
    } else if (!link && store.linkedElsewhere(start.id, program)) {
      // Made in another library: this one may be a copy of it, already holding the playlist.
      const found = await adoptable(program, start, view, views)
      if (found === 'wait') return
      if (found !== 'create') {
        store.setLink(
          start.id,
          program,
          linkTo(program, found.adopt, found.parentId, view.tree),
          library,
        )
        state.wrote = true
      }
    }
    if (switched(program, view)) return
    const current = store.get(start.id)
    if (!current) return
    const moved = await followed(program, current, view)
    if (moved === 'wait') return
    if (moved) {
      store.setLink(current.id, program, moved, library)
      state.wrote = true
    }
    if (switched(program, view)) return
    const named = store.get(start.id)
    if (!named) return
    const refusal = named.links[program]
    if (refusal && 'refusedName' in refusal) {
      if (refusal.refusedName === named.name.trim()) {
        if (!('playlistId' in refusal)) return
      } else if ('playlistId' in refusal) {
        const { refusedName: _gone, ...link } = refusal
        store.setLink(named.id, program, link, library)
      } else store.clearLink(named.id, program, library)
    }
    const kept = store.get(start.id)
    if (!kept) return
    const keptLink = kept.links[program]
    // A name the program refused stays the playlist's own there until the list's name changes.
    const list =
      keptLink && 'playlistId' in keptLink && keptLink.refusedName !== undefined
        ? { ...kept, name: findNode(view.tree, keptLink.playlistId)?.name ?? kept.name }
        : kept
    const linked = list.links[program]
    // Planned against a playlist read without them, the same edits would be queued again on
    // every pass until the program closes.
    if (linked && 'playlistId' in linked && deps.editsQueued(program, linked.playlistId)) return
    const plan = planSmartList({
      list: placed(list),
      program,
      tree: view.tree,
      entries: await entriesOf(program, list),
      collection: view.collection,
      idOf: (path) => view.ids.get(nfc(path)),
      heldTwice: (path) => view.twice.has(nfc(path)),
      tagsOf: (path) => tagsIn(view, path),
      playsOf: (path) => view.plays.get(nfc(path)),
      datedPlaysOf: (path) => datedIn(view, path, thisYear),
      addedOf: (path) => addedIn(view, path, today.getTime()),
      indexComplete: index.complete(view.collection),
      separators: deps.separators(),
      placeInFolder: placeInFolder(list, views),
    })
    if (plan.kind === 'wait') return
    if (plan.kind === 'drop') {
      store.setLink(list.id, program, { dropped: true }, library)
      state.wrote = true
      return
    }
    const save = table[program].edit?.save
    if (!save) return
    const refused = (kind: string, result: RekordboxEditResult): boolean => {
      if (result.applied || 'queued' in result) return false
      console.warn(`smart list ${list.id}: ${program} refused ${kind}`, result.reason)
      // Asked again it would be refused again, every pass, until the DJ renames the list. After a
      // switch the link at hand is the other library's; the next pass there is refused again.
      if (
        result.reason === 'bad-name' &&
        (kind === 'create' || kind === 'rename') &&
        !switched(program, view)
      ) {
        const now = store.get(list.id)?.links[program]
        const refusedName = list.name.trim()
        store.setLink(
          list.id,
          program,
          now && 'playlistId' in now ? { ...now, refusedName } : { refusedName },
          library,
        )
      }
      return true
    }
    for (const edit of plan.edits) {
      if (!store.get(list.id) || switched(program, view)) return
      const result = await save(edit, list.name)
      if (refused(edit.kind, result)) return
      state.wrote = true
      if (edit.kind === 'rename' && result.applied && NAMED_IDS.includes(program)) {
        if (switched(program, view)) return
        // The rest of the plan names the old id: plan again on the tree the rename left.
        const fresh = { ...view, tree: await table[program].read.tree() }
        views.set(program, fresh)
        return syncList(program, list, fresh, views, state)
      }
      if (edit.kind !== 'create') continue
      if (result.applied) {
        if (result.createdId === undefined) {
          // Without the id Surco cannot recognise this playlist, so another run would create
          // a second copy; the list stops syncing to this program instead.
          console.warn(`smart list ${list.id}: ${program} created no id`)
          store.setLink(list.id, program, { dropped: true }, library)
        } else if (store.get(list.id)) {
          store.setLink(
            list.id,
            program,
            linkTo(program, result.createdId, edit.parentId, view.tree),
            library,
          )
        } else if (!switched(program, view)) {
          // The list was removed while this create was being written; remove() could not know
          // this playlist, so it is deleted here or it would be left orphaned in the program.
          refused('delete', await save({ kind: 'delete', playlistId: result.createdId }, list.name))
        }
      } else if ('queued' in result) {
        store.setLink(list.id, program, { opId: result.opId }, library)
      }
    }
  }

  // A delete written or queued settles the playlist; a refusal leaves it for the next pass.
  // The id names the playlist in the library given; after a switch it may name another.
  const deleteLeft = async (
    program: DjProgram,
    listId: string,
    name: string,
    playlistId: string,
    library: string,
  ): Promise<void> => {
    if (store.library(program) !== library) return
    const result = await table[program].edit?.save({ kind: 'delete', playlistId }, name)
    if (!result || result.applied || 'queued' in result) store.unbury(listId, program, library)
    else console.warn(`smart list ${listId}: ${program} refused delete`, result.reason)
  }

  // A queued create that never lands leaves nothing to delete, and so does a playlist the DJ
  // already deleted.
  // A create that left no outcome may have been written before a restart: the playlist it made
  // is the only one of the list's name where the create would have put it, holding only tracks
  // the rules pick. Anything else may be the DJ's and is left alone.
  const madeByLostCreate = async (
    program: DjProgram,
    list: SmartList,
    view: ProgramView,
  ): Promise<string | null> => {
    const views = new Map([[program, view]])
    const parentId = createParent(placed(list), program, view.tree, placeInFolder(list, views))
    const held = heldByOthers(program, list.id)
    const here = playlistsNamed(view.tree, list.name).filter(
      ({ node, parentId: parent }) => parent === parentId && !held.has(node.id),
    )
    const [only] = here
    if (here.length !== 1 || only === undefined) return null
    return (await holdsOnlyMatches(program, list, only.node.id, view)) ? only.node.id : null
  }

  const sweepBuried = async (program: DjProgram, view: ProgramView): Promise<void> => {
    const { tree, library } = view
    for (const { listId, name, link, rules, placeIn } of store.buried(program)) {
      if (switched(program, view)) return
      try {
        let playlistId = 'playlistId' in link ? link.playlistId : null
        if ('opId' in link) {
          const created = deps.createdIdOf(program, link.opId)
          if (typeof created === 'object') playlistId = created.id
          else {
            deps.dropQueued(program, link.opId)
            if (created === 'lost' && rules) {
              const gone = { id: listId, name, ...rules, ...(placeIn && { placeIn }), links: {} }
              playlistId = await madeByLostCreate(program, gone, view)
            }
          }
        }
        if (playlistId === null || !findNode(tree, playlistId))
          store.unbury(listId, program, library)
        else if (
          // A crate named like the list, made by hand since, takes the very same id here.
          NAMED_IDS.includes(program) &&
          !(rules && (await holdsOnlyMatches(program, rules, playlistId, view)))
        )
          store.unbury(listId, program, library)
        else await deleteLeft(program, listId, name, playlistId, library)
      } catch (error) {
        console.warn(`smart list ${listId}: ${program} delete failed`, error)
      }
    }
  }

  // Writes of a pass and removals take turns: a pass writing while a list is removed could
  // recreate or refill its playlist after the delete, an orphan the user cannot manage from
  // Surco. Reading the tags, which on a network drive can take minutes, holds up no removal.
  let writing: Promise<void> = Promise.resolve()
  const exclusive = (task: () => Promise<void>): Promise<void> => {
    const done = writing.then(task)
    writing = done.catch(() => {})
    return done
  }

  // What the passes that ran with no list were asked to read. The index may hold those files
  // all the same, read for the counts of the rules dialog or for lists since removed, and the
  // first list would match on the tags from before.
  // The check of every track stays owed to each program until a pass has read it: one that is
  // closed, or whose drive is unplugged, when the check runs is checked once it answers.
  const owed = { every: new Set<DjProgram>(), paths: new Set<string>() }

  // Read by a pass and owed to the next: see readAgain. Kept apart from what is owed above,
  // which the rules dialog reads for its counts: read then, before the late write landed, the
  // file would not be read again.
  const again = new Set<string>()
  const readNext = new Set<string>()

  // The pass after one that left the check owed pays it, to the programs that are owed it and
  // to no other: joined to a pass already waiting, a check asked as one of every track became
  // one of every program's, minutes of a NAS each time while one program could not be read.
  let payOwed = false

  const pass = async (
    only: Set<string> | null,
    asked: Sweep,
    among: Set<DjProgram> | null,
  ): Promise<void> => {
    const paying = payOwed
    payOwed = false
    const programs = editable().filter((program) => !among || among.has(program))
    // With nothing to write and nothing to delete, a pass would only read the collections.
    if (store.all().length === 0 && programs.every((p) => store.buried(p).length === 0)) {
      if (asked.every) for (const program of programs) owed.every.add(program)
      for (const path of asked.paths) owed.paths.add(path)
      // Nor would the rules dialog hear of what changed: it reads the collection again.
      lastCollections.clear()
      return
    }
    // A pass of some programs only would leave the others unread.
    const sweep = among
      ? asked
      : { ...asked, paths: new Set([...asked.paths, ...owed.paths, ...readNext]) }
    if (!among) {
      owed.paths.clear()
      readNext.clear()
    }
    for (const path of again) {
      if (!sweep.paths.has(path)) continue
      again.delete(path)
      readNext.add(path)
    }
    if (sweep.every) for (const program of programs) owed.every.add(program)
    if (!sweep.every && sweep.paths.size > 0) await index.refresh([...sweep.paths])
    const views = new Map<DjProgram, ProgramView>()
    for (const program of programs) {
      try {
        const every = sweep.every || (paying && owed.every.has(program))
        const view = await viewOf(program, every ? { ...sweep, every } : sweep)
        if (!view) continue
        views.set(program, view)
        if (every) owed.every.delete(program)
      } catch (error) {
        console.warn(`smart lists: ${program} unreadable`, error)
      }
    }
    // The check of every track owed is minutes on a NAS, and the list just saved would show
    // nowhere in the tree until it ended: this pass makes it, and a pass after it checks them.
    // Only to the programs read just now: one that cannot be read stays owed, with no pass of
    // its own behind every pass until it can.
    const late =
      paying || among || asked.every
        ? []
        : [...views.keys()].filter((program) => owed.every.has(program))
    const state = { wrote: false }
    await exclusive(async () => {
      for (const [program, view] of views) {
        await sweepBuried(program, view)
        for (const list of store.all()) {
          if (switched(program, view)) break
          if (only && !only.has(list.id)) continue
          try {
            await syncList(program, list, view, views, state)
          } catch (error) {
            console.warn(`smart list ${list.id}: ${program} sync failed`, error)
          }
        }
      }
    })
    if (state.wrote) deps.changed()
    if (late.length > 0) {
      payOwed = true
      run(undefined, [], late).catch((error) =>
        console.warn('smart lists: late check failed', error),
      )
    }
  }

  let tail: Promise<void> | null = null
  let pending: {
    only: Set<string> | null
    sweep: Sweep
    programs: Set<DjProgram> | null
    done: Promise<void>
  } | null = null

  const union = <T>(a: Set<T> | null, b: Set<T> | null): Set<T> | null =>
    a && b ? new Set([...a, ...b]) : null

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const done = (tail ? tail.then(task) : task())
      .catch((error) => console.warn('smart lists: sync failed', error))
      .finally(() => {
        if (tail === done) tail = null
      })
    tail = done
    return done
  }

  const removeNow = async (list: SmartList): Promise<void> => {
    const programs = editable()
    for (const [program, link] of Object.entries(list.links) as [DjProgram, SmartLink][]) {
      const library = store.library(program)
      let playlistId = 'playlistId' in link ? link.playlistId : null
      if ('opId' in link) {
        // A create still queued would land after the list is gone, a playlist Surco no longer
        // knows; one already written but not yet linked is deleted like a linked one.
        const created = deps.createdIdOf(program, link.opId)
        if (typeof created === 'object') playlistId = created.id
        else {
          deps.dropQueued(program, link.opId)
          // A program that is off looks for what a lost create made once it is on (sweepBuried).
          if (created === 'lost' && !programs.includes(program)) continue
          const view =
            created === 'lost'
              ? await viewOf(program, { every: false, unseen: false, paths: new Set() })
              : null
          if (created === 'lost' && view === null) continue
          playlistId = view && (await madeByLostCreate(program, { ...list, links: {} }, view))
          if (playlistId === null) store.unbury(list.id, program, library)
        }
      }
      // A program that is off keeps the list's tombstone until it is on again (sweepBuried).
      if (playlistId === null || !programs.includes(program)) continue
      try {
        // A crate named like the list, made by hand since, takes the very same id here.
        if (NAMED_IDS.includes(program)) {
          const held = await collectionOf(program)
          if (held === null || !(await holdsOnlyMatches(program, list, playlistId, held))) {
            store.unbury(list.id, program, library)
            continue
          }
        }
        await deleteLeft(program, list.id, list.name, playlistId, library)
      } catch (error) {
        console.warn(`smart list ${list.id}: ${program} delete failed`, error)
      }
    }
  }

  const run = (
    only?: string[],
    paths?: string[] | 'all',
    programs?: DjProgram[],
  ): Promise<void> => {
    const wanted = only ? new Set(only) : null
    const sweep: Sweep = {
      every: paths === 'all',
      unseen: paths === undefined,
      paths: new Set(Array.isArray(paths) ? paths : []),
    }
    const among = programs ? new Set(programs) : null
    if (pending) {
      pending.only = union(pending.only, wanted)
      pending.sweep = {
        every: pending.sweep.every || sweep.every,
        unseen: pending.sweep.unseen || sweep.unseen,
        paths: new Set([...pending.sweep.paths, ...sweep.paths]),
      }
      pending.programs = union(pending.programs, among)
      return pending.done
    }
    if (!tail) return enqueue(() => pass(wanted, sweep, among))
    // Calls during a pass share a single follow-up pass, which still reads the programs
    // afresh after whatever the running pass wrote.
    const next = { only: wanted, sweep, programs: among, done: Promise.resolve() }
    pending = next
    next.done = enqueue(() => {
      pending = null
      return pass(next.only, next.sweep, next.programs)
    })
    return next.done
  }

  return {
    run,

    readAgain(paths) {
      for (const path of paths) again.add(path)
    },

    // A rename or a move written now, of a list's playlist or of a folder above one, is followed
    // by a pass at once; a queued one once it is written, the list then found under the parent
    // it was moved to, or by its name.
    followEdit(program, edit, result) {
      if (edit.kind !== 'moveNode' && edit.kind !== 'rename') return
      if (!NAMED_IDS.includes(program)) return
      if (!result.applied && !('queued' in result)) return
      const list = store.all().find((l) => {
        const link = l.links[program]
        return link && 'playlistId' in link && link.playlistId === edit.playlistId
      })
      const link = list?.links[program]
      if (list && link && 'playlistId' in link && edit.kind === 'moveNode') {
        // The program has written the move by now: a store that cannot be written must not
        // turn it into a failed one. The pass below finds the playlist where it went.
        try {
          store.setLink(list.id, program, {
            playlistId: edit.playlistId,
            parentId: edit.parentId,
            ...(link.refusedName !== undefined && { refusedName: link.refusedName }),
          })
        } catch (error) {
          console.warn(`smart list ${list.id}: ${program} move not kept`, error)
        }
      }
      const linkedHere = store.all().some((l) => {
        const link = l.links[program]
        return link !== undefined && 'playlistId' in link
      })
      // No tag changed and no other program moved: the pass only finds the playlists again there.
      if (result.applied && linkedHere) void run(undefined, [], [program])
    },

    remove: (list) =>
      exclusive(() => removeNow(list)).catch((error) =>
        console.warn('smart lists: remove failed', error),
      ),

    async takenNames() {
      const names = new Set<string>()
      const add = (nodes: SourceNode[]): void => {
        for (const node of nodes) {
          names.add(node.name)
          add(node.children ?? [])
        }
      }
      for (const program of editable()) {
        try {
          add(await table[program].read.tree())
        } catch (error) {
          console.warn(`smart lists: ${program} tree unreadable`, error)
        }
      }
      return names
    },

    async nameTaken(draft) {
      const name = draft.name.trim()
      const saved = draft.id === undefined ? undefined : store.get(draft.id)
      const samePlace =
        draft.placeIn &&
        saved?.placeIn?.program === draft.placeIn.program &&
        saved.placeIn.parentId === draft.placeIn.parentId
      const list: SmartList = {
        match: 'all',
        rules: [],
        ...saved,
        id: draft.id ?? '',
        name,
        placeIn: samePlace ? saved?.placeIn : draft.placeIn,
        links: saved?.links ?? {},
      }
      // A tree read can wait seconds behind the tags read off a network drive, and the rules
      // dialog waits for this answer. A program that takes a second playlist of a name tells
      // nothing, except the name of the folder the list goes in, which the others look for.
      const refusing = editable().filter((program) => playlistNameTaken(program, name, [name]))
      if (refusing.length === 0) return false
      const folder = list.placeIn && list.placeIn.parentId !== 'root' ? list.placeIn.program : null
      const views = new Map<DjProgram, ProgramView>()
      for (const program of editable()) {
        if (!refusing.includes(program) && program !== folder) continue
        try {
          const tree = await table[program].read.tree()
          views.set(program, {
            tree,
            collection: [],
            plays: new Map(),
            byYear: new Map(),
            added: new Map(),
            ratings: new Map(),
            durations: new Map(),
            ids: new Map(),
            twice: new Set(),
            library: store.library(program),
          })
        } catch (error) {
          console.warn(`smart lists: ${program} tree unreadable`, error)
        }
      }
      return [...views].some(([program, { tree }]) => {
        const link = list.links[program]
        const own = link && 'playlistId' in link && findNode(tree, link.playlistId) ? link : null
        const parent = own
          ? parentOf(tree, own.playlistId)
          : createParent(placed(list), program, tree, placeInFolder(list, views))
        const siblings = parent === 'root' ? tree : (findNode(tree, parent ?? '')?.children ?? [])
        const names = siblings.filter((n) => n.id !== own?.playlistId).map((n) => n.name)
        return playlistNameTaken(program, name, names)
      })
    },

    async previewCounts(rules) {
      const counts: SmartListCounts = {}
      const separators = deps.separators()
      const now = deps.now()
      const thisYear = now.getFullYear()
      // Written while there was no list, and so not read by any pass: forgotten once the saved
      // index is in, they are read with the tracks not seen yet, the count pending meanwhile.
      if (owed.paths.size > 0) {
        const paths = [...owed.paths]
        owed.paths.clear()
        await index.unseen([])
        index.forget(paths)
        for (const path of paths) tried.delete(nfc(path))
      }
      for (const program of editable()) {
        try {
          const held = lastCollections.get(program) ?? (await collectionOf(program))
          if (held === null) continue
          const { collection, plays } = held
          const unseen = readingUnseen(program, collection)
          if ((await unseen).length > 0 && reading.get(program) === unseen) {
            counts[program] = null
            continue
          }
          const answers = collection.map((path) => {
            const tags = tagsIn(held, path)
            if (tags === 'unknown') return false
            const dated = datedIn(held, path, thisYear)
            const total = plays.get(nfc(path))
            const added = addedIn(held, path, now.getTime())
            const answer = matchesSmartList(rules, tags, separators, total, dated, added)
            return answer === null && unknownForGood(rules, total, dated) ? false : answer
          })
          // Without the plays a number would undercount, and nothing is on its way to wait for.
          if (answers.includes(null)) continue
          counts[program] = answers.filter(Boolean).length
        } catch (error) {
          console.warn(`smart lists: ${program} collection unreadable`, error)
        }
      }
      return counts
    },
  }
}
