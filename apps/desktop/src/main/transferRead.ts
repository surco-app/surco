import { ALL_TRACKS_ID } from '../shared/allTracks'
import type { DjReadMain } from '../shared/djApi'
import type { DjProgram } from '../shared/djProgram'
import {
  type TransferInput,
  type TransferPlan,
  type TransferPlaylist,
  type TransferRequest,
  type TransferSourceTrack,
  transferPlanner,
  travels,
} from '../shared/transferPlan'
import type { SourceNode } from '../shared/types'
import type { CueReader } from './cueSource'
import type { TracksIn } from './libraryFileUse'

export interface TransferReadDeps {
  read: Record<DjProgram, Pick<DjReadMain, 'tree' | 'playlist'>>
  cues: Record<DjProgram, Pick<CueReader, 'trackCues'>>
  tracksIn: (program: DjProgram, paths: string[]) => Promise<TracksIn>
  pathKey: (path: string) => string
  leadOf: (program: DjProgram, file: string) => Promise<number | null>
  stat: (path: string) => Promise<unknown>
}

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

const ROWS_PER_TURN = 500

// Each track's grid is fitted while planning: a few hundred at a time keep main answering.
const PLANNED_PER_TURN = 200

export async function planInTurns(
  input: TransferInput,
  turn: () => Promise<void> = nextTurn,
): Promise<TransferPlan> {
  const planner = transferPlanner(input)
  for (const [i, source] of input.tracks.entries()) {
    if (i % PLANNED_PER_TURN === 0) await turn()
    planner.add(source)
  }
  return planner.done()
}

function playlistsIn(
  program: DjProgram,
  nodes: SourceNode[],
  wanted: (id: string) => boolean,
  parents: string[] = [],
  selected = false,
): { id: string; path: string[] }[] {
  return nodes.flatMap((node) => {
    if (!travels(program, node, parents.length === 0)) return []
    const path = [...parents, node.name]
    const chosen = selected || wanted(node.id)
    if (node.kind === 'folder')
      return playlistsIn(program, node.children ?? [], wanted, path, chosen)
    return chosen ? [{ id: node.id, path }] : []
  })
}

async function pathsOf(read: Pick<DjReadMain, 'playlist'>, id: string): Promise<string[]> {
  const entries = await read.playlist(id)
  return entries.flatMap((e) => (e.path && !e.separator ? [e.path] : []))
}

async function selection(
  req: TransferRequest,
  read: Pick<DjReadMain, 'tree' | 'playlist'>,
): Promise<{ tracks: string[]; playlists: TransferPlaylist[] }> {
  if ('paths' in req) return { tracks: [...new Set(req.paths)], playlists: [] }
  const all = req.playlistIds.includes(ALL_TRACKS_ID)
  const ids = new Set(req.playlistIds)
  const picked = playlistsIn(req.from, await read.tree(), (id) => all || ids.has(id))
  const playlists: TransferPlaylist[] = []
  for (const { id, path } of picked) {
    playlists.push({ path, tracks: await pathsOf(read, id) })
    await nextTurn()
  }
  const tracks = all ? await pathsOf(read, ALL_TRACKS_ID) : playlists.flatMap((p) => p.tracks)
  return { tracks: [...new Set(tracks)], playlists }
}

// What a travelling playlist may replace: never a smart list, which is the DJ's rule, nor a
// Traktor built-in, whose deletion Traktor refuses.
function replaceable(program: DjProgram, nodes: SourceNode[], parents: string[] = []): string[] {
  return nodes.flatMap((node) => {
    if (!travels(program, node, parents.length === 0)) return []
    const path = [...parents, node.name]
    if (node.kind === 'folder') return replaceable(program, node.children ?? [], path)
    return [path.join('\u0000')]
  })
}

// Serato's and VirtualDJ's lookups answer the first row holding a file, so a file they hold
// twice only shows by counting every path they hold.
async function heldTwice(
  to: DjProgram,
  deps: TransferReadDeps,
  paths: string[],
): Promise<Set<string>> {
  if (to !== 'serato' && to !== 'virtualdj') return new Set()
  const rows = new Map<string, number>()
  const held = await pathsOf(deps.read[to], ALL_TRACKS_ID)
  for (const [i, path] of held.entries()) {
    if (i % ROWS_PER_TURN === 0) await nextTurn()
    const key = deps.pathKey(path)
    rows.set(key, (rows.get(key) ?? 0) + 1)
  }
  const twice = new Set<string>()
  for (const [i, path] of paths.entries()) {
    if (i % ROWS_PER_TURN === 0) await nextTurn()
    if ((rows.get(deps.pathKey(path)) ?? 0) > 1) twice.add(path)
  }
  return twice
}

export async function readTransfer(
  req: TransferRequest,
  deps: TransferReadDeps,
): Promise<TransferPlan> {
  const { from, to } = req
  const { tracks: paths, playlists } = await selection(req, deps.read[from])
  const onDisk: string[] = []
  for (const path of paths) {
    await deps.stat(path).then(
      () => onDisk.push(path),
      () => {},
    )
    await nextTurn()
  }
  const source = await deps.tracksIn(from, onDisk)
  const destination = await deps.tracksIn(to, onDisk)
  // A file the source holds twice has two cue sets and no way to tell which one the DJ means.
  const ambiguous = new Set([
    ...source.ambiguous,
    ...destination.ambiguous,
    ...(await heldTwice(to, deps, onDisk)),
  ])
  const tracks: TransferSourceTrack[] = []
  const inDestination: TransferInput['inDestination'] = new Map()
  for (const path of paths) {
    const sourceId = source.found.get(path)
    const cues = sourceId ? await deps.cues[from].trackCues(sourceId) : null
    const writes = cues !== null && !ambiguous.has(path)
    tracks.push({
      path,
      cues,
      ...(sourceId && !cues ? { unreadable: true as const } : {}),
      leadFrom: writes ? await deps.leadOf(from, path) : null,
      leadTo: writes ? await deps.leadOf(to, path) : null,
    })
    const contentId = destination.found.get(path)
    if (writes && contentId) {
      const there = await deps.cues[to].trackCues(contentId)
      if (!there) throw new Error('destination-unreadable')
      inDestination.set(path, {
        contentId,
        fingerprint: there.fingerprint,
        gridFingerprint: there.gridFingerprint,
      })
    }
    await nextTurn()
  }
  return planInTurns({
    from,
    to,
    tracks,
    playlists,
    inDestination,
    ambiguous,
    existingPlaylists: new Set(replaceable(to, await deps.read[to].tree())),
  })
}
