import type { DjMainTable } from '../shared/djApi'
import type { DjProgram } from '../shared/djProgram'
import {
  matchesSmartList,
  type SmartList,
  type SmartListRules,
  type SmartSeparators,
} from '../shared/smartList'
import type { SourceNode, SourcePlaylistEntry } from '../shared/types'
import { planSmartList } from './smartListPlan'
import type { SmartListStore } from './smartListStore'
import type { TagIndex } from './tagIndex'

export interface SmartSyncDeps {
  store: SmartListStore
  index: TagIndex
  table: DjMainTable
  enabled(): DjProgram[]
  separators(): SmartSeparators
  createdIdOf(program: DjProgram, opId: string): string | null | undefined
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

function findNode(nodes: SourceNode[], id: string): SourceNode | null {
  for (const node of nodes) {
    if (node.id === id) return node
    const inside = node.children ? findNode(node.children, id) : null
    if (inside) return inside
  }
  return null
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

  const viewOf = async (program: DjProgram): Promise<ProgramView | null> => {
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

  const syncList = async (
    program: DjProgram,
    start: SmartList,
    view: ProgramView,
    views: Map<DjProgram, ProgramView>,
  ): Promise<boolean> => {
    let wrote = false
    const link = start.links[program]
    if (link && 'opId' in link) {
      const createdId = deps.createdIdOf(program, link.opId)
      if (createdId === undefined) return false
      if (createdId === null) store.clearLink(start.id, program)
      else store.setLink(start.id, program, { playlistId: createdId })
      wrote = true
    }
    const list = store.get(start.id)
    if (!list) return wrote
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
    if (plan.kind === 'wait') return wrote
    if (plan.kind === 'drop') {
      store.setLink(list.id, program, { dropped: true })
      return true
    }
    const save = table[program].edit?.save
    if (!save) return wrote
    for (const edit of plan.edits) {
      if (!store.get(list.id)) return wrote
      const result = await save(edit, list.name)
      if (!result.applied && !('queued' in result)) {
        console.warn(`smart list ${list.id}: ${program} refused ${edit.kind}`, result.reason)
        return wrote
      }
      wrote = true
      if (edit.kind !== 'create') continue
      if (result.applied) {
        if (result.createdId === undefined) {
          console.warn(`smart list ${list.id}: ${program} created no id`)
        } else if (store.get(list.id)) {
          store.setLink(list.id, program, { playlistId: result.createdId })
        } else {
          // The list was removed while this create was being written; remove() could not know
          // this playlist, so it is deleted here or it would be left orphaned in the program.
          await save({ kind: 'delete', playlistId: result.createdId }, list.name)
        }
      } else if ('queued' in result) {
        store.setLink(list.id, program, { opId: result.opId })
      }
    }
    return wrote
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
    let wrote = false
    for (const [program, view] of views) {
      try {
        for (const list of store.all()) {
          if (only && !only.has(list.id)) continue
          if (await syncList(program, list, view, views)) wrote = true
        }
      } catch (error) {
        console.warn(`smart lists: ${program} sync failed`, error)
      }
    }
    if (wrote) deps.changed()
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
    for (const program of editable()) {
      const link = list.links[program]
      if (!link || !('playlistId' in link)) continue
      try {
        await table[program].edit?.save({ kind: 'delete', playlistId: link.playlistId }, list.name)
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
