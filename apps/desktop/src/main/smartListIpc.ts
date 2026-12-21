import { ipcMain } from 'electron'
import { DJ_PROGRAMS, type DjProgram } from '../shared/djProgram'
import {
  SMART_EXCLUDED_FIELDS,
  type SmartList,
  type SmartListRules,
  type SmartRule,
  smartFieldClass,
  smartOpsFor,
} from '../shared/smartList'
import type { SmartListStore } from './smartListStore'
import type { SmartSync } from './smartListSync'

const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

const isRule = (rule: unknown): rule is SmartRule => {
  if (typeof rule !== 'object' || rule === null) return false
  const { field, op, value, value2 } = rule as Record<string, unknown>
  if (!filled(field) || SMART_EXCLUDED_FIELDS.includes(field) || !filled(value)) return false
  if (!smartOpsFor(smartFieldClass(field)).some((fits) => fits === op)) return false
  return op !== 'between' || filled(value2)
}

function rulesOf(raw: unknown): SmartListRules {
  const { match, rules } = (raw ?? {}) as Record<string, unknown>
  // A list without rules would put the whole collection into the program.
  if (
    (match !== 'all' && match !== 'any') ||
    !Array.isArray(rules) ||
    rules.length === 0 ||
    !rules.every(isRule)
  )
    throw new Error('smart list rules are malformed')
  return {
    match,
    rules: rules.map(({ field, op, value, value2 }) => ({
      field,
      op,
      value,
      ...(op === 'between' ? { value2 } : {}),
    })),
  }
}

const isPlace = (place: unknown): place is NonNullable<SmartList['placeIn']> => {
  if (typeof place !== 'object' || place === null) return false
  const { program, parentId } = place as Record<string, unknown>
  return DJ_PROGRAMS.includes(program as DjProgram) && filled(parentId)
}

// Links are never taken from the renderer: the store keeps the ones it holds, so a save can
// neither point a list at a foreign playlist nor forget the playlists it already made.
function listOf(raw: unknown): Omit<SmartList, 'links' | 'id'> & { id?: string } {
  const { id, name, placeIn } = (raw ?? {}) as Record<string, unknown>
  if (!filled(name)) throw new Error('smart list name is empty')
  if (id !== undefined && !filled(id)) throw new Error('smart list id is malformed')
  if (placeIn !== undefined && !isPlace(placeIn)) throw new Error('smart list place is malformed')
  return {
    ...(id !== undefined ? { id } : {}),
    name: name.trim(),
    ...rulesOf(raw),
    ...(placeIn !== undefined
      ? { placeIn: { program: placeIn.program, parentId: placeIn.parentId } }
      : {}),
  }
}

export function registerSmartListIpc(deps: {
  store: SmartListStore
  sync: Pick<SmartSync, 'run' | 'remove' | 'previewCounts'>
  // The windows read the lists again only when told, and a save that changes no playlist
  // would never make the sync tell them.
  changed(): void
}): void {
  const { store, sync } = deps
  const saveAndSync = (list: Omit<SmartList, 'links' | 'id'> & { id?: string }): SmartList => {
    const saved = store.save(list)
    deps.changed()
    void sync.run([saved.id])
    return saved
  }
  ipcMain.handle('smartLists:list', () => store.all())
  ipcMain.handle('smartLists:save', (_e, list: unknown) => saveAndSync(listOf(list)))
  ipcMain.handle('smartLists:remove', (_e, id: unknown) => {
    if (typeof id !== 'string') return
    const removed = store.remove(id)
    if (!removed) return
    deps.changed()
    void sync.remove(removed)
  })
  ipcMain.handle('smartLists:duplicate', (_e, id: unknown) => {
    const source = typeof id === 'string' ? store.get(id) : undefined
    if (!source) throw new Error('smart list not found')
    const { id: _id, links: _links, ...copy } = source
    return saveAndSync(copy)
  })
  ipcMain.handle('smartLists:preview', (_e, rules: unknown) => sync.previewCounts(rulesOf(rules)))
}
