import { ALL_TRACKS_ID } from '../shared/allTracks'
import type { DjReadMain } from '../shared/djApi'
import type { DjProgram } from '../shared/djProgram'
import {
  type PlanRefusal,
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
import { askDisk, bounded, DISK_BOUND_MS, diskOfPath } from './macDrive'

export interface TransferReadDeps {
  read: Record<DjProgram, Pick<DjReadMain, 'tree' | 'playlist'>>
  cues: Record<DjProgram, Pick<CueReader, 'trackCues'>>
  tracksIn: (program: DjProgram, paths: string[]) => Promise<TracksIn>
  pathKey: (path: string) => string
  leadOf: (program: DjProgram, file: string) => Promise<number | null>
  stat: (path: string) => Promise<unknown>
  // Whether the destination can add a file it does not hold yet, asked once per plan.
  addsOn: (to: DjProgram, paths: string[]) => Promise<(path: string) => PlanRefusal | null>
  platform: string
  // The playlists of the source that Surco's smart lists keep from travelling to the destination.
  smartListIds: (from: DjProgram, to: DjProgram) => ReadonlySet<string>
  // How long a disk is waited on for a file before its tracks are told as not answering.
  diskBoundMs?: number
}

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

const ROWS_PER_TURN = 500

type Turn = () => Promise<void>

// A plan a newer one replaced stops at its next turn instead of reading on for nothing.
const turnUnless =
  (stale: () => boolean): Turn =>
  async () => {
    await nextTurn()
    if (stale()) throw new Error('superseded')
  }

// One modal's reads, kept while it stays open: ticking another playlist reads only the tracks
// it adds. Trees and playlists are read again, since they are what the ticks change.
export function sessionReads(deps: TransferReadDeps): {
  reads: TransferReadDeps
  // For start: the destination read again, so the fingerprints are those the writer will meet.
  fresh: (to: DjProgram) => TransferReadDeps
} {
  const once = <T>(memo: Map<string, Promise<T>>, key: string, read: () => Promise<T>) => {
    let held = memo.get(key)
    if (!held) {
      held = read()
      memo.set(key, held)
      held.catch(() => memo.delete(key))
    }
    return held
  }
  const stats = new Map<string, Promise<unknown>>()
  const leads = new Map<string, Promise<number | null>>()
  const cues = new Map<string, Promise<Awaited<ReturnType<CueReader['trackCues']>>>>()
  const ids = new Map<string, string | 'twice' | null>()
  const at = (program: DjProgram, key: string): string => `${program}\u0000${key}`
  const reads: TransferReadDeps = {
    ...deps,
    stat: (path) => once(stats, path, () => deps.stat(path)),
    leadOf: (program, file) => once(leads, at(program, file), () => deps.leadOf(program, file)),
    cues: Object.fromEntries(
      Object.entries(deps.cues).map(([program, reader]) => [
        program,
        {
          trackCues: (id: string) =>
            once(cues, at(program as DjProgram, id), () => reader.trackCues(id)),
        },
      ]),
    ) as TransferReadDeps['cues'],
    tracksIn: async (program, paths) => {
      const unread = paths.filter((path) => !ids.has(at(program, path)))
      if (unread.length > 0) {
        const read = await deps.tracksIn(program, unread)
        for (const path of unread)
          ids.set(
            at(program, path),
            read.found.get(path) ?? (read.ambiguous.has(path) ? 'twice' : null),
          )
      }
      const out: TracksIn = { found: new Map(), ambiguous: new Set() }
      for (const path of paths) {
        const id = ids.get(at(program, path))
        if (id === 'twice') out.ambiguous.add(path)
        else if (id) out.found.set(path, id)
      }
      return out
    },
  }
  return {
    reads,
    fresh: (to) => ({
      ...reads,
      tracksIn: (program, paths) =>
        program === to ? deps.tracksIn(program, paths) : reads.tracksIn(program, paths),
      cues: { ...reads.cues, [to]: deps.cues[to] },
    }),
  }
}

// Each track's grid is fitted while planning: a few hundred at a time keep main answering.
const PLANNED_PER_TURN = 200

export async function planInTurns(
  input: TransferInput,
  turn: Turn = nextTurn,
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
  surco: ReadonlySet<string>,
  parents: string[] = [],
  selected = false,
): { id: string; path: string[] }[] {
  return nodes.flatMap((node) => {
    if (!travels(program, node, parents.length === 0, surco)) return []
    const path = [...parents, node.name]
    const chosen = selected || wanted(node.id)
    if (node.kind === 'folder')
      return playlistsIn(program, node.children ?? [], wanted, surco, path, chosen)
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
  surco: ReadonlySet<string>,
  turn: Turn,
): Promise<{ tracks: string[]; playlists: TransferPlaylist[] }> {
  if ('paths' in req) return { tracks: [...new Set(req.paths)], playlists: [] }
  const all = req.playlistIds.includes(ALL_TRACKS_ID)
  const ids = new Set(req.playlistIds)
  const picked = playlistsIn(req.from, await read.tree(), (id) => all || ids.has(id), surco)
  const playlists: TransferPlaylist[] = []
  for (const { id, path } of picked) {
    playlists.push({ path, tracks: await pathsOf(read, id) })
    await turn()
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
  turn: Turn,
): Promise<Set<string>> {
  if (to !== 'serato' && to !== 'virtualdj') return new Set()
  const rows = new Map<string, number>()
  const held = await pathsOf(deps.read[to], ALL_TRACKS_ID)
  for (const [i, path] of held.entries()) {
    if (i % ROWS_PER_TURN === 0) await turn()
    const key = deps.pathKey(path)
    rows.set(key, (rows.get(key) ?? 0) + 1)
  }
  const twice = new Set<string>()
  for (const [i, path] of paths.entries()) {
    if (i % ROWS_PER_TURN === 0) await turn()
    if ((rows.get(deps.pathKey(path)) ?? 0) > 1) twice.add(path)
  }
  return twice
}

const systemDrive = () => process.env.SystemDrive?.toUpperCase() ?? 'C:'

// The boot disk is not one place: a cloud folder or a share mounted under home can keep its
// files waiting while the internal disk answers. A file that waits silences its folder and
// below for as long as its question waits, across plans and the run, so a hung share holds
// one thread and not one per track or per preview. With two still waiting home itself is in
// trouble, and a third question could take the threads every file read in Surco waits on, so
// home is asked no more until one answers.
const hungHome = new Map<string, Promise<unknown>>()

// A file in home or at the root names no folder of its own: silencing it would tell all home.
function hungFolderOf(path: string): string {
  const end = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const folder = path.slice(0, end)
  const depth = folder.split(/[\\/]/).filter((part) => part && !/^[A-Za-z]:$/.test(part)).length
  return depth > 2 ? folder : path
}

async function askHome(
  path: string,
  found: () => Promise<boolean>,
  bound: number,
): Promise<boolean | 'timeout'> {
  const under = [...hungHome.keys()].some(
    (key) => path === key || path.startsWith(`${key}/`) || path.startsWith(`${key}\\`),
  )
  if (under || hungHome.size >= 2) return 'timeout'
  const asked = found()
  const answer = await bounded(asked, bound)
  if (answer === 'timeout') {
    const key = hungFolderOf(path)
    hungHome.set(key, asked)
    void asked.finally(() => {
      if (hungHome.get(key) === asked) hungHome.delete(key)
    })
  }
  return answer
}

// stale: a newer plan was asked, so this one stops at its next turn with 'superseded'.
export async function readTransfer(
  req: TransferRequest,
  deps: TransferReadDeps,
  stale: () => boolean = () => false,
): Promise<TransferPlan> {
  const turn = turnUnless(stale)
  const { from, to } = req
  // How Serato keeps a library on Windows is not measured: no crate or cue is written there.
  if (to === 'serato' && deps.platform === 'win32') throw new Error('not-on-windows')
  const { tracks: paths, playlists } = await selection(
    req,
    deps.read[from],
    deps.smartListIds(from, to),
    turn,
  )
  const onDisk: string[] = []
  // A disk that kept one file waiting past the bound is asked no more: its tracks are told
  // for not answering, and a sleeping NAS no longer stalls the plan track by track.
  const silentDisks = new Set<string>()
  const silent = new Set<string>()
  for (const path of paths) {
    const disk = diskOfPath(path)
    const found = () =>
      deps.stat(path).then(
        () => true,
        () => false,
      )
    const bound = deps.diskBoundMs ?? DISK_BOUND_MS
    const boot = disk === '/' || (deps.platform === 'win32' && disk === systemDrive())
    const answer = silentDisks.has(disk)
      ? 'timeout'
      : boot
        ? await askHome(path, found, bound)
        : await askDisk(disk, found, bound)
    if (answer === 'timeout') {
      if (!boot) silentDisks.add(disk)
      silent.add(path)
    } else if (answer) onDisk.push(path)
    await turn()
  }
  const source = await deps.tracksIn(from, onDisk)
  const destination = await deps.tracksIn(to, onDisk)
  // A file the source holds twice has two cue sets and no way to tell which one the DJ means.
  const ambiguous = new Set([
    ...source.ambiguous,
    ...destination.ambiguous,
    ...(await heldTwice(to, deps, onDisk, turn)),
  ])
  const tracks: TransferSourceTrack[] = []
  const inDestination: TransferInput['inDestination'] = new Map()
  // The tracks of a disk that did not answer are told already: asking it again what the
  // destination can add would only wait on it once more.
  const refusal = await deps.addsOn(
    to,
    paths.filter((path) => !silent.has(path)),
  )
  for (const path of paths) {
    const sourceId = source.found.get(path)
    const cues = sourceId ? await deps.cues[from].trackCues(sourceId) : null
    const writes = cues !== null && !ambiguous.has(path)
    const leadFrom = writes ? await deps.leadOf(from, path) : null
    const leadTo = writes ? await deps.leadOf(to, path) : null
    const contentId = destination.found.get(path)
    const there = writes && contentId ? await deps.cues[to].trackCues(contentId) : null
    const cannotAdd = writes && !contentId ? refusal(path) : null
    tracks.push({
      path,
      ...(silent.has(path) ? { silent: true as const } : {}),
      cues,
      ...(sourceId && !cues ? { unreadable: true as const } : {}),
      ...(writes && contentId && !there ? { unreadableTo: true as const } : {}),
      ...(cannotAdd ? { cannotAdd } : {}),
      leadFrom,
      leadTo,
    })
    if (contentId && there) {
      inDestination.set(path, {
        contentId,
        fingerprint: there.fingerprint,
        gridFingerprint: there.gridFingerprint,
        analysed: there.analysed,
      })
    }
    await turn()
  }
  return planInTurns(
    {
      from,
      to,
      tracks,
      playlists,
      inDestination,
      ambiguous,
      existingPlaylists: new Set(replaceable(to, await deps.read[to].tree())),
    },
    turn,
  )
}
