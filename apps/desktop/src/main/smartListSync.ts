import type { DjMainTable } from '../shared/djApi'
import type { DjProgram } from '../shared/djProgram'
import {
  matchesSmartList,
  type SmartLink,
  type SmartList,
  type SmartListRules,
  type SmartSeparators,
} from '../shared/smartList'
import type { RekordboxEditResult, SourceNode, SourcePlaylistEntry } from '../shared/types'
import type { RekordboxQueue } from './rekordboxQueue'
import { editResultOfOutcome } from './rekordboxQueueOps'
import { createParent, planSmartList } from './smartListPlan'
import type { SmartListStore } from './smartListStore'
import type { TagIndex } from './tagIndex'

export interface SmartSyncDeps {
  store: SmartListStore
  index: TagIndex
  table: DjMainTable
  enabled(): DjProgram[]
  separators(): SmartSeparators
  // 'lost': the queued create left no outcome Surco can read (a restart, or the queue moved on).
  createdIdOf(program: DjProgram, opId: string): QueuedCreate
  dropQueued(program: DjProgram, opId: string): void
  changed(): void
}

export interface SmartSync {
  run(only?: string[]): Promise<void>
  remove(list: SmartList): Promise<void>
  previewCounts(rules: SmartListRules): Promise<Partial<Record<DjProgram, number>>>
}

interface ProgramView {
  collection: string[]
  tree: SourceNode[]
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

  const collectionOf = async (program: DjProgram): Promise<string[] | null> => {
    const read = table[program].read.collection
    if (!read) return null
    const tracks = await read()
    return tracks.flatMap((t) => (t.path === null ? [] : [t.path]))
  }

  // An unplugged drive or a missing database reads as an empty library, every playlist of the
  // lists seemingly deleted by the DJ.
  const viewOf = async (program: DjProgram): Promise<ProgramView | null> => {
    if (!(await table[program].read.available())) return null
    const collection = await collectionOf(program)
    if (collection === null) return null
    await index.refresh(collection)
    return { collection, tree: await table[program].read.tree() }
  }

  // The folder chosen in one program is matched by name in the others, which have their own ids.
  const placeInFolder = (list: SmartList, views: Map<DjProgram, ProgramView>): string | null => {
    if (!list.placeIn || list.placeIn.parentId === 'root') return null
    const tree = views.get(list.placeIn.program)?.tree
    return (tree && findNode(tree, list.placeIn.parentId)?.name) ?? null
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
  const adoptable = (
    program: DjProgram,
    list: SmartList,
    view: ProgramView,
    views: Map<DjProgram, ProgramView>,
  ): { adopt: string } | 'create' | 'wait' => {
    const held = new Set(
      store.all().flatMap((other) => {
        const link = other.links[program]
        return other.id !== list.id && link && 'playlistId' in link ? [link.playlistId] : []
      }),
    )
    const parentId = createParent(list, program, view.tree, placeInFolder(list, views))
    const named = playlistsNamed(view.tree, list.name).filter(({ node }) => !held.has(node.id))
    if (named.length === 0) return 'create'
    const only = named.length === 1 ? named[0] : undefined
    return only && only.parentId === parentId ? { adopt: only.node.id } : 'wait'
  }

  const syncList = async (
    program: DjProgram,
    start: SmartList,
    view: ProgramView,
    views: Map<DjProgram, ProgramView>,
    state: { wrote: boolean },
  ): Promise<void> => {
    const link = start.links[program]
    if (link && 'opId' in link) {
      const created = deps.createdIdOf(program, link.opId)
      if (created === 'waiting') return
      let adopted = typeof created === 'object' ? created.id : null
      if (created === 'lost') {
        const found = adoptable(program, start, view, views)
        if (found === 'wait') {
          console.warn(`smart list ${start.id}: ${program} queued create lost, no single playlist`)
          return
        }
        if (found !== 'create') adopted = found.adopt
      }
      if (adopted === null) store.clearLink(start.id, program)
      else store.setLink(start.id, program, { playlistId: adopted })
      state.wrote = true
    } else if (!link && store.linkedElsewhere(start.id, program)) {
      // Made in another library: this one may be a copy of it, already holding the playlist.
      const found = adoptable(program, start, view, views)
      if (found === 'wait') return
      if (found !== 'create') {
        store.setLink(start.id, program, { playlistId: found.adopt })
        state.wrote = true
      }
    }
    const list = store.get(start.id)
    if (!list) return
    const plan = planSmartList({
      list,
      program,
      tree: view.tree,
      entries: await entriesOf(program, list),
      collection: view.collection,
      tagsOf: index.tagsOf,
      indexComplete: index.complete(view.collection),
      separators: deps.separators(),
      placeInFolder: placeInFolder(list, views),
    })
    if (plan.kind === 'wait') return
    if (plan.kind === 'drop') {
      store.setLink(list.id, program, { dropped: true })
      state.wrote = true
      return
    }
    const save = table[program].edit?.save
    if (!save) return
    const refused = (kind: string, result: RekordboxEditResult): boolean => {
      if (result.applied || 'queued' in result) return false
      console.warn(`smart list ${list.id}: ${program} refused ${kind}`, result.reason)
      return true
    }
    for (const edit of plan.edits) {
      if (!store.get(list.id)) return
      const result = await save(edit, list.name)
      if (refused(edit.kind, result)) return
      state.wrote = true
      if (edit.kind !== 'create') continue
      if (result.applied) {
        if (result.createdId === undefined) {
          // Without the id Surco cannot recognise this playlist, so another run would create
          // a second copy; the list stops syncing to this program instead.
          console.warn(`smart list ${list.id}: ${program} created no id`)
          store.setLink(list.id, program, { dropped: true })
        } else if (store.get(list.id)) {
          store.setLink(list.id, program, { playlistId: result.createdId })
        } else {
          // The list was removed while this create was being written; remove() could not know
          // this playlist, so it is deleted here or it would be left orphaned in the program.
          refused('delete', await save({ kind: 'delete', playlistId: result.createdId }, list.name))
        }
      } else if ('queued' in result) {
        store.setLink(list.id, program, { opId: result.opId })
      }
    }
  }

  // A delete written or queued settles the playlist; a refusal leaves it for the next pass.
  const deleteLeft = async (
    program: DjProgram,
    listId: string,
    name: string,
    playlistId: string,
  ): Promise<void> => {
    const result = await table[program].edit?.save({ kind: 'delete', playlistId }, name)
    if (!result || result.applied || 'queued' in result) store.unbury(listId, program)
    else console.warn(`smart list ${listId}: ${program} refused delete`, result.reason)
  }

  // A queued create that never lands leaves nothing to delete, and so does a playlist the DJ
  // already deleted.
  const sweepBuried = async (program: DjProgram, tree: SourceNode[]): Promise<void> => {
    for (const { listId, name, link } of store.buried(program)) {
      try {
        let playlistId = 'playlistId' in link ? link.playlistId : null
        if ('opId' in link) {
          const created = deps.createdIdOf(program, link.opId)
          if (typeof created === 'object') playlistId = created.id
          else deps.dropQueued(program, link.opId)
        }
        if (playlistId === null || !findNode(tree, playlistId)) store.unbury(listId, program)
        else await deleteLeft(program, listId, name, playlistId)
      } catch (error) {
        console.warn(`smart list ${listId}: ${program} delete failed`, error)
      }
    }
  }

  const pass = async (only: Set<string> | null): Promise<void> => {
    const programs = editable()
    const views = new Map<DjProgram, ProgramView>()
    for (const program of programs) {
      try {
        const view = await viewOf(program)
        if (view) views.set(program, view)
      } catch (error) {
        console.warn(`smart lists: ${program} unreadable`, error)
      }
    }
    const state = { wrote: false }
    for (const [program, view] of views) {
      await sweepBuried(program, view.tree)
      for (const list of store.all()) {
        if (only && !only.has(list.id)) continue
        try {
          await syncList(program, list, view, views, state)
        } catch (error) {
          console.warn(`smart list ${list.id}: ${program} sync failed`, error)
        }
      }
    }
    if (state.wrote) deps.changed()
  }

  let tail: Promise<void> | null = null
  let pending: { only: Set<string> | null; done: Promise<void> } | null = null

  // Runs and removals share one chain: a run writing while a list is removed could recreate
  // or refill its playlist after the delete, an orphan the user cannot manage from Surco.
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
      let playlistId = 'playlistId' in link ? link.playlistId : null
      if ('opId' in link) {
        // A create still queued would land after the list is gone, a playlist Surco no longer
        // knows; one already written but not yet linked is deleted like a linked one.
        const created = deps.createdIdOf(program, link.opId)
        if (typeof created === 'object') playlistId = created.id
        else {
          deps.dropQueued(program, link.opId)
          store.unbury(list.id, program)
        }
      }
      // A program that is off keeps the list's tombstone until it is on again (sweepBuried).
      if (playlistId === null || !programs.includes(program)) continue
      try {
        await deleteLeft(program, list.id, list.name, playlistId)
      } catch (error) {
        console.warn(`smart list ${list.id}: ${program} delete failed`, error)
      }
    }
  }

  return {
    run(only) {
      const wanted = only ? new Set(only) : null
      if (pending) {
        const queued = pending.only
        pending.only = queued && wanted ? new Set([...queued, ...wanted]) : null
        return pending.done
      }
      if (!tail) return enqueue(() => pass(wanted))
      // Calls during a pass share a single follow-up pass, which still reads the programs
      // afresh after whatever the running pass wrote.
      const next = { only: wanted, done: Promise.resolve() }
      pending = next
      next.done = enqueue(() => {
        pending = null
        return pass(next.only)
      })
      return next.done
    },

    remove: (list) => enqueue(() => removeNow(list)),

    async previewCounts(rules) {
      const counts: Partial<Record<DjProgram, number>> = {}
      const separators = deps.separators()
      for (const program of editable()) {
        try {
          const collection = await collectionOf(program)
          if (collection === null) continue
          counts[program] = collection.filter((path) => {
            const tags = index.tagsOf(path)
            return tags !== 'unknown' && matchesSmartList(rules, tags, separators)
          }).length
        } catch (error) {
          console.warn(`smart lists: ${program} collection unreadable`, error)
        }
      }
      return counts
    },
  }
}
