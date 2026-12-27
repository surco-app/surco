import type {
  PlaylistLibrary,
  RekordboxPlaylistTarget,
  RekordboxQueueUnfiled,
  RekordboxQueueWritten,
  SourceNode,
  SourcePlaylistEntry,
} from '../../../shared/types'
import type { TrackItem } from '../types'
import { trackSignature } from './dirty'
import { pathKey } from './pathKey'
import { SOURCE_PROGRAMS } from './sourcePrograms'

export interface PlaylistOption {
  id: string
  name: string
  path: string
}

export type Membership = Record<string, string[]>

const wantedOf = (t: TrackItem, library: PlaylistLibrary) => t.playlists?.[library]?.targets
const baseOf = (t: TrackItem, library: PlaylistLibrary) => t.playlists?.[library]?.base

export function playlistOptions(tree: readonly SourceNode[]): PlaylistOption[] {
  const out: PlaylistOption[] = []
  const walk = (nodes: readonly SourceNode[], trail: string[]): void => {
    for (const node of nodes) {
      if (node.kind === 'playlist' && !node.smart)
        out.push({ id: node.id, name: node.name, path: trail.join(' › ') })
      walk(node.children ?? [], [...trail, node.name])
    }
  }
  walk(tree, [])
  return out
}

// Membership without the given playlists, so an edit built on it never names them.
export function membershipWithout(membership: Membership, ids: ReadonlySet<string>): Membership {
  return Object.fromEntries(
    Object.entries(membership).map(([path, of]) => [path, of.filter((id) => !ids.has(id))]),
  )
}

// The tree without the given playlists, for pickers that must not offer them.
export function withoutPlaylists(
  tree: readonly SourceNode[],
  ids: ReadonlySet<string>,
): SourceNode[] {
  return tree.flatMap((node) =>
    ids.has(node.id)
      ? []
      : [node.children ? { ...node, children: withoutPlaylists(node.children, ids) } : node],
  )
}

const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase()

export function targetKey(target: RekordboxPlaylistTarget): string {
  return target.id ?? `new:${target.name}`
}

export function matchingOptions(
  options: readonly PlaylistOption[],
  text: string,
  chosen: readonly RekordboxPlaylistTarget[],
): PlaylistOption[] {
  const taken = new Set(
    chosen.flatMap((t) => {
      const id = resolveTarget(t, options).id
      return id ? [id] : []
    }),
  )
  const words = fold(text).split(/\s+/).filter(Boolean)
  return options.filter((o) => {
    if (taken.has(o.id)) return false
    const haystack = fold(`${o.path} ${o.name}`)
    return words.every((w) => haystack.includes(w))
  })
}

export function canCreate(
  options: readonly PlaylistOption[],
  text: string,
  chosen: readonly RekordboxPlaylistTarget[],
): boolean {
  const name = text.trim()
  return (
    name !== '' &&
    !options.some((o) => o.name === name) &&
    !chosen.some((t) => !t.id && t.name === name)
  )
}

export function rekordboxPathOf(track: Pick<TrackItem, 'inputPath' | 'outputPath'>): string {
  return track.outputPath || track.inputPath
}

function resolveTarget(
  target: RekordboxPlaylistTarget,
  options: readonly PlaylistOption[],
): RekordboxPlaylistTarget {
  if (target.id) return target
  const root = options.find((o) => o.path === '' && o.name === target.name)
  return root ? { id: root.id, name: root.name } : target
}

const namesById = new WeakMap<readonly PlaylistOption[], Map<string, string>>()

function namesOf(options: readonly PlaylistOption[]): Map<string, string> {
  let byId = namesById.get(options)
  if (!byId) {
    byId = new Map(options.map((o) => [o.id, o.name]))
    namesById.set(options, byId)
  }
  return byId
}

export function effectivePlaylists(
  track: TrackItem,
  membership: Membership | undefined,
  options: readonly PlaylistOption[] | undefined,
  library: PlaylistLibrary = 'rekordbox',
): RekordboxPlaylistTarget[] | undefined {
  if (!membership || !options) return undefined
  const path = rekordboxPathOf(track)
  const wanted = wantedOf(track, library)
  if (!wanted) return playlistsOfPath(path, membership, options)
  const targets = wanted.map((t) => resolveTarget(t, options))
  if (!SOURCE_PROGRAMS[library].stagesChanges) return targets
  return stagedOnNow(targets, baseOf(track, library), path, membership, options)
}

// The pick is a change against the membership it was made on: what the track is in now keeps
// showing, minus what the pick unticked, plus what it ticked. A pick with no base is the whole
// wished set, as the writer then judges it against the membership it finds.
function stagedOnNow(
  targets: RekordboxPlaylistTarget[],
  storedBase: string[] | undefined,
  path: string,
  membership: Membership,
  options: readonly PlaylistOption[],
): RekordboxPlaylistTarget[] {
  const base = new Set(storedBase ?? membership[path] ?? [])
  const ticked = new Set(targets.flatMap((t) => (t.id ? [t.id] : [])))
  const kept = playlistsOfPath(path, membership, options).filter(
    ({ id = '' }) => ticked.has(id) || !base.has(id),
  )
  const shown = new Set(kept.map((t) => t.id))
  const byId = namesOf(options)
  const added = targets.flatMap((t): RekordboxPlaylistTarget[] => {
    if (!t.id) return [t]
    const name = byId.get(t.id)
    return base.has(t.id) || shown.has(t.id) || name === undefined ? [] : [{ id: t.id, name }]
  })
  return [...kept, ...added]
}

export function playlistsOfPath(
  path: string,
  membership: Membership,
  options: readonly PlaylistOption[],
): RekordboxPlaylistTarget[] {
  const byId = namesOf(options)
  return (membership[path] ?? []).flatMap((id) => {
    const name = byId.get(id)
    return name === undefined ? [] : [{ id, name }]
  })
}

export function linkIdsOf(
  entries: readonly SourcePlaylistEntry[],
  paths: readonly string[],
): string[] {
  const keys = new Set(paths.map(pathKey))
  return entries.flatMap((e) =>
    !e.separator && e.linkId !== undefined && e.path !== null && keys.has(pathKey(e.path))
      ? [e.linkId]
      : [],
  )
}

export function linkAfter(
  entries: readonly SourcePlaylistEntry[],
  linkIds: readonly string[],
): string | null {
  const removed = new Set(linkIds)
  const last = entries.findLastIndex((e) => e.linkId !== undefined && removed.has(e.linkId))
  if (last < 0) return null
  const next = entries.slice(last + 1).find((e) => e.linkId !== undefined && !removed.has(e.linkId))
  return next?.linkId ?? null
}

export function bulkPlaylistState(
  tracks: readonly TrackItem[],
  membership: Membership | undefined,
  options: readonly PlaylistOption[] | undefined,
  library: PlaylistLibrary = 'rekordbox',
  copyPathOf?: (t: TrackItem) => string | undefined,
): { target: RekordboxPlaylistTarget; state: 'all' | 'some' }[] | undefined {
  if (!membership || !options) return undefined
  const seen = new Map<string, { target: RekordboxPlaylistTarget; n: number }>()
  for (const t of tracks) {
    const copy = copyPathOf?.(t)
    const lists = copy
      ? playlistsOfPath(copy, membership, options)
      : (effectivePlaylists(t, membership, options, library) ?? [])
    for (const target of lists) {
      const entry = seen.get(targetKey(target)) ?? { target, n: 0 }
      entry.n += 1
      seen.set(targetKey(target), entry)
    }
  }
  return [...seen.values()].map(({ target, n }) => ({
    target,
    state: n === tracks.length ? 'all' : 'some',
  }))
}

export type PlaylistsEdit = Pick<TrackItem, 'playlists'>

export function playlistsEdit(
  track: TrackItem,
  membership: Membership,
  next: RekordboxPlaylistTarget[],
  library: PlaylistLibrary = 'rekordbox',
): PlaylistsEdit {
  const now = membership[rekordboxPathOf(track)] ?? []
  return {
    playlists: {
      [library]: {
        targets: next,
        base: SOURCE_PROGRAMS[library].stagesChanges ? now : (baseOf(track, library) ?? now),
      },
    },
  }
}

export function withTarget(
  tracks: readonly TrackItem[],
  membership: Membership | undefined,
  options: readonly PlaylistOption[] | undefined,
  target: RekordboxPlaylistTarget,
  on: boolean,
  library: PlaylistLibrary = 'rekordbox',
  copyPathOf?: (t: TrackItem) => string | undefined,
): ({ id: string } & PlaylistsEdit)[] | undefined {
  if (!membership || !options) return undefined
  // A track on its copy is written to the program at once, so nothing is staged for it.
  return tracks
    .filter((t) => !copyPathOf?.(t))
    .filter((t) => SOURCE_PROGRAMS[library].addsUncollected || rekordboxPathOf(t) in membership)
    .map((t) => {
      const rest = (effectivePlaylists(t, membership, options, library) ?? []).filter(
        (x) => targetKey(x) !== targetKey(target),
      )
      return {
        id: t.id,
        ...playlistsEdit(t, membership, on ? [...rest, target] : rest, library),
      }
    })
}

function withoutPlaylistEdit(t: TrackItem, library: PlaylistLibrary): TrackItem {
  const before = trackSignature(t)
  const { [library]: _, ...playlists } = t.playlists ?? {}
  const cleared: TrackItem = { ...t, playlists }
  const after = trackSignature(cleared)
  return {
    ...cleared,
    ...(t.processedSignature === before && { processedSignature: after }),
    ...(t.diskSignature === before && { diskSignature: after }),
  }
}

export function discardPlaylistEdits(
  tracks: TrackItem[],
  paths: string[],
  library: PlaylistLibrary = 'rekordbox',
): TrackItem[] {
  const discarded = new Set(paths)
  return tracks.map((t) =>
    !wantedOf(t, library) || !discarded.has(rekordboxPathOf(t))
      ? t
      : withoutPlaylistEdit(t, library),
  )
}

function sameTargets(a: RekordboxPlaylistTarget[], b: RekordboxPlaylistTarget[]): boolean {
  const keys = new Set(a.map(targetKey))
  return keys.size === new Set(b.map(targetKey)).size && b.every((t) => keys.has(targetKey(t)))
}

export function clearWrittenPlaylists(
  tracks: TrackItem[],
  written: RekordboxQueueWritten[],
  library: PlaylistLibrary = 'rekordbox',
): TrackItem[] {
  const wantedBy = new Map(written.map((w) => [w.path, w.wanted]))
  return tracks.map((t) => {
    const wanted = wantedBy.get(rekordboxPathOf(t))
    const staged = wantedOf(t, library)
    return staged && wanted && sameTargets(staged, wanted) ? withoutPlaylistEdit(t, library) : t
  })
}

type StagedPick = NonNullable<NonNullable<TrackItem['playlists']>[PlaylistLibrary]>

const wantedKey = (wanted: RekordboxPlaylistTarget[]): string =>
  wanted.map(targetKey).sort().join('\n')

// The queue sends its filed picks on every push for as long as their track ops wait. Only a
// filing not acted on yet hands a pick over, so a pick staged again with the same playlists
// after it stays on the track. A filing leaves the memory once the queue no longer names it.
export function filedPicks(
  tracks: readonly TrackItem[],
  filed: readonly RekordboxQueueWritten[],
  acted: ReadonlyMap<string, string>,
  library: PlaylistLibrary = 'rekordbox',
): { picks: Set<StagedPick>; acted: Map<string, string> } {
  const picks = new Set<StagedPick>()
  const next = new Map<string, string>()
  if (filed.length === 0) return { picks, acted: next }
  const byPath = new Map(tracks.map((t) => [rekordboxPathOf(t), t]))
  for (const { path, wanted } of filed) {
    const key = wantedKey(wanted)
    if (acted.get(path) === key) {
      next.set(path, key)
      continue
    }
    const staged = byPath.get(path)?.playlists?.[library]
    if (!staged?.targets || !sameTargets(staged.targets, wanted)) continue
    picks.add(staged)
    next.set(path, key)
  }
  return { picks, acted: next }
}

// By the pick itself rather than its playlists: a pick changed or staged again while the
// membership was being read is not the one the queue filed.
export function handOverPicks(
  tracks: TrackItem[],
  picks: ReadonlySet<StagedPick>,
  library: PlaylistLibrary = 'rekordbox',
): TrackItem[] {
  let changed = false
  const next = tracks.map((t) => {
    const staged = t.playlists?.[library]
    if (!staged || !picks.has(staged)) return t
    changed = true
    return withoutPlaylistEdit(t, library)
  })
  return changed ? next : tracks
}

// A pick still staged may be the very one a membership read in flight is about to hand over,
// so it is put back as a new object that hand-over no longer matches.
export function restagePlaylists(
  tracks: TrackItem[],
  unfiled: RekordboxQueueUnfiled[],
  library: PlaylistLibrary = 'rekordbox',
): TrackItem[] {
  const byPath = new Map(unfiled.map((u) => [u.path, u]))
  return tracks.map((t) => {
    const pick = byPath.get(rekordboxPathOf(t))
    if (!pick) return t
    const staged = t.playlists?.[library]
    return {
      ...t,
      playlists: {
        ...t.playlists,
        [library]: staged?.targets ? { ...staged } : { targets: pick.wanted, base: pick.base },
      },
    }
  })
}
