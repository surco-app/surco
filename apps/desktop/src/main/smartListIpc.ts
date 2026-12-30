import { ipcMain } from 'electron'
import { DJ_PROGRAMS, type DjProgram } from '../shared/djProgram'
import { playlistNameRefused } from '../shared/playlistNames'
import { uniqueName } from '../shared/sessionName'
import {
  isSmartPeriods,
  SMART_EXCLUDED_FIELDS,
  SMART_PLAYS_FIELD,
  type SmartList,
  type SmartListRules,
  type SmartRule,
  smartFieldClass,
  smartNumberProblem,
  smartOpsFor,
} from '../shared/smartList'
import type { SmartListStore } from './smartListStore'
import type { SmartSync } from './smartListSync'

const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

const isRule = (rule: unknown): rule is SmartRule => {
  if (typeof rule !== 'object' || rule === null) return false
  const { field, op, value, value2, period } = rule as Record<string, unknown>
  if (!filled(field) || SMART_EXCLUDED_FIELDS.includes(field) || !filled(value)) return false
  if (!smartOpsFor(smartFieldClass(field)).some((fits) => fits === op)) return false
  if (op === 'between' && !filled(value2)) return false
  if (field === SMART_PLAYS_FIELD && period !== undefined && !isSmartPeriods(period)) return false
  return smartNumberProblem(rule as SmartRule) === null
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
    rules: rules.map(({ field, op, value, value2, period }) => ({
      field,
      op,
      value,
      ...(op === 'between' ? { value2 } : {}),
      ...(field === SMART_PLAYS_FIELD && period !== undefined ? { period } : {}),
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
function listOf(
  raw: unknown,
  refused: (name: string) => boolean,
): Omit<SmartList, 'links' | 'id'> & { id?: string } {
  const { id, name, placeIn } = (raw ?? {}) as Record<string, unknown>
  if (!filled(name)) throw new Error('smart list name is empty')
  if (refused(name.trim())) throw new Error('smart list name is refused by a program')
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
  sync: Pick<SmartSync, 'run' | 'remove' | 'previewCounts' | 'takenNames' | 'nameTaken'>
  enabled(): DjProgram[]
  platform: string
  // The windows read the lists again only when told, and a save that changes no playlist
  // would never make the sync tell them.
  changed(): void
}): void {
  const { store, sync } = deps
  // A program that refuses the name would refuse the list's playlist on every sync, silently.
  const refused = (name: string): boolean =>
    deps.enabled().some((program) => playlistNameRefused(program, name, deps.platform))
  const saveAndSync = (list: Omit<SmartList, 'links' | 'id'> & { id?: string }): SmartList => {
    const saved = store.save(list)
    deps.changed()
    void sync.run([saved.id])
    return saved
  }
  ipcMain.handle('smartLists:list', () => store.all())
  // Where the playlist is or would go, as the sync sees it; the list's rules play no part.
  const placeOf = (list: { id?: string; name: string; placeIn?: SmartList['placeIn'] }) => ({
    ...(list.id !== undefined && { id: list.id }),
    name: list.name,
    ...(list.placeIn && { placeIn: list.placeIn }),
  })
  ipcMain.handle('smartLists:save', async (_e, raw: unknown) => {
    const list = listOf(raw, refused)
    if (await sync.nameTaken(placeOf(list)))
      throw new Error('smart list name is taken where its playlist goes')
    return saveAndSync(list)
  })
  ipcMain.handle('smartLists:nameTaken', (_e, raw: unknown) => {
    const { id, name, placeIn } = (raw ?? {}) as Record<string, unknown>
    if (!filled(name)) return false
    return sync.nameTaken(
      placeOf({
        name: name.trim(),
        ...(typeof id === 'string' && { id }),
        ...(isPlace(placeIn) && {
          placeIn: { program: placeIn.program, parentId: placeIn.parentId },
        }),
      }),
    )
  })
  ipcMain.handle('smartLists:remove', (_e, id: unknown) => {
    if (typeof id !== 'string') return
    const removed = store.remove(id)
    if (!removed) return
    deps.changed()
    void sync.remove(removed)
  })
  // Engine DJ, Serato and VirtualDJ refuse a second playlist of a name in one folder, so the
  // copy takes a name no list and no playlist of any program has.
  ipcMain.handle('smartLists:duplicate', async (_e, id: unknown) => {
    const source = typeof id === 'string' ? store.get(id) : undefined
    if (!source) throw new Error('smart list not found')
    const { id: _id, links: _links, ...copy } = source
    const taken = await sync.takenNames()
    for (const list of store.all()) taken.add(list.name)
    return saveAndSync({ ...copy, name: uniqueName(copy.name, taken) })
  })
  ipcMain.handle('smartLists:preview', (_e, rules: unknown) => sync.previewCounts(rulesOf(rules)))
}
