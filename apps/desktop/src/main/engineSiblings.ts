export interface Linked {
  id: number
  next: number
}

export function chainOrder<T extends Linked | { id: string; next: string }>(items: T[]): T[] {
  const byId = new Map<T['id'], T>(items.map((i) => [i.id, i]))
  const pointed = new Set(items.map((i) => i.next))
  const sorted = [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const seen = new Set<T['id']>()
  const out: T[] = []
  const walk = (start: T): void => {
    let at: T | undefined = start
    while (at && !seen.has(at.id)) {
      seen.add(at.id)
      out.push(at)
      at = byId.get(at.next)
    }
  }
  for (const head of sorted.filter((i) => !pointed.has(i.id))) walk(head)
  for (const rest of sorted) walk(rest)
  return out
}

export type EngineSibling = { list: number } | { smart: string }

export interface ChainedList {
  id: number
  path: string | null
}

export interface PointedSmart {
  id: string
  nextPath: string
  nextUuid: string
}

// Engine keeps a smart list among its sibling playlists by naming the playlist right after it
// (nextPlaylistPath, hidden playlists included) or the smart list after it (nextListUuid);
// both empty means the end of the folder. A chain of smart lists sits in front of whatever
// its last one points to.
export function mergeSiblings(lists: ChainedList[], smart: PointedSmart[]): EngineSibling[] {
  const groups: PointedSmart[][] = []
  for (const s of chainOrder(smart.map((p) => ({ ...p, next: p.nextUuid })))) {
    const group = groups[groups.length - 1]
    if (group && group[group.length - 1].nextUuid === s.id) group.push(s)
    else groups.push([s])
  }
  const known = new Set(lists.flatMap((l) => (l.path === null ? [] : [l.path])))
  const before = new Map<string, PointedSmart[][]>()
  const atEnd: PointedSmart[][] = []
  for (const group of groups) {
    const target = group[group.length - 1].nextPath
    if (!known.has(target)) atEnd.push(group)
    else before.set(target, [...(before.get(target) ?? []), group])
  }
  const smartOf = (group: PointedSmart[]): EngineSibling[] => group.map((s) => ({ smart: s.id }))
  return [
    ...lists.flatMap((l): EngineSibling[] => [
      ...(l.path === null ? [] : (before.get(l.path) ?? [])).flatMap(smartOf),
      { list: l.id },
    ]),
    ...atEnd.flatMap(smartOf),
  ]
}

export function smartPointers(
  order: EngineSibling[],
  pathOf: (list: number) => string,
): Map<string, { nextPlaylistPath: string; nextListUuid: string }> {
  const out = new Map<string, { nextPlaylistPath: string; nextListUuid: string }>()
  order.forEach((at, i) => {
    if (!('smart' in at)) return
    const after = order[i + 1]
    if (after === undefined) out.set(at.smart, { nextPlaylistPath: '', nextListUuid: '' })
    else if ('list' in after)
      out.set(at.smart, { nextPlaylistPath: pathOf(after.list), nextListUuid: '' })
    else out.set(at.smart, { nextPlaylistPath: '', nextListUuid: after.smart })
  })
  return out
}

// Engine 3.x libraries made before smart lists existed have no Smartlist table at all.
export const SMARTLIST_TABLE =
  "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'Smartlist'"
