import type { ExistingCue, WantedCue } from './cueRules'
import { CUE_SLOTS } from './cueSlots'
import type { DjProgram } from './djProgram'
import {
  type EditableGrid,
  editableGridOf,
  GRID_BPM_MAX,
  GRID_BPM_MIN,
  SAME_CLOCK_FILE,
} from './gridEdit'
import { TRAKTOR_BUILT_IN } from './traktorContent'
import type { SourceNode, TrackCueRow, TrackCues } from './types'

// ALL_TRACKS_ID among playlistIds is the whole collection and every playlist.
export type TransferRequest =
  | { from: DjProgram; to: DjProgram; playlistIds: string[] }
  | { from: DjProgram; to: DjProgram; paths: string[] }

const NO_SURCO_LISTS: ReadonlySet<string> = new Set()

// Smart lists are rules of their program, and Traktor's built-ins (HISTORY, Preparation,
// _LOOPS, _RECORDINGS) are its own, so neither is rebuilt elsewhere as a fixed list. Surco's
// own lists (surco, their playlist ids here) already reach every synced program.
export function travels(
  program: DjProgram,
  node: SourceNode,
  atRoot: boolean,
  surco: ReadonlySet<string> = NO_SURCO_LISTS,
): boolean {
  if (node.smart || node.unsupported || surco.has(node.id)) return false
  return !(program === 'traktor' && atRoot && TRAKTOR_BUILT_IN.has(node.name))
}

// The tree the modal offers: a node that cannot travel cannot be ticked, so it is not drawn.
export function travellingTree(
  program: DjProgram,
  nodes: SourceNode[],
  atRoot = true,
  surco: ReadonlySet<string> = NO_SURCO_LISTS,
): SourceNode[] {
  return nodes.flatMap((node) =>
    !travels(program, node, atRoot, surco)
      ? []
      : node.children
        ? [{ ...node, children: travellingTree(program, node.children, false, surco) }]
        : [node],
  )
}

// Why a destination cannot take a file it does not hold yet, told before Llevar.
export type AddRefusal =
  | 'unknownDisk'
  | 'networkPath'
  | 'readOnlyDisk'
  | 'formatRefused'
  | 'silentDisk'

// A track on a disk no longer plugged in is not found, told among the missing files.
export type PlanRefusal = AddRefusal | 'missing'

// drives: the letters, upper case, the destination already keeps tracks or its library on.
// On a Mac every writer takes any disk it can write on: rekordbox and Engine store the path,
// and Traktor, Serato and VirtualDJ name the disk or make its library there; whether the disk
// takes a write is asked of the disk itself, in main. On Windows only rekordbox's
// way is known: Traktor names a drive by an id only Traktor works out, Engine stores a path
// relative to its library that cannot cross drives, VirtualDJ keeps a drive's tracks in a
// database Surco does not make there, and how any program writes a network path is not
// measured. Serato never comes here on Windows: readTransfer refuses it whole.
export function addRefusal(
  to: DjProgram,
  path: string,
  platform: string,
  drives: ReadonlySet<string>,
): AddRefusal | null {
  if (platform !== 'win32') return null
  if (/^[\\/]{2}/.test(path)) return 'networkPath'
  if (to === 'rekordbox') return null
  const letter = path.match(/^([A-Za-z]):/)?.[1]
  return letter && drives.has(letter.toUpperCase()) ? null : 'unknownDisk'
}

export interface TransferSourceTrack {
  path: string
  cues: TrackCues | null
  // The destination does not hold the file and cannot add it.
  cannotAdd?: PlanRefusal
  // The source holds the file but its cues could not be read.
  unreadable?: true
  // The file's disk did not answer in time, so nothing of it was read.
  silent?: true
  // The destination holds the file but its cues could not be read, so none are written over.
  unreadableTo?: true
  leadFrom: number | null
  leadTo: number | null
}

export interface TransferPlaylist {
  path: string[]
  tracks: string[]
}

export interface TransferInput {
  from: DjProgram
  to: DjProgram
  tracks: TransferSourceTrack[]
  playlists: TransferPlaylist[]
  inDestination: Map<
    string,
    Pick<
      TrackCues,
      'contentId' | 'fingerprint' | 'gridFingerprint' | 'analysed' | 'cues' | 'severalGridMarkers'
    >
  >
  ambiguous: Set<string>
  existingPlaylists: Set<string>
}

export interface CarriedTrack {
  path: string
  wanted: WantedCue[]
  grid?: EditableGrid
  // Added to the destination's collection only: nothing of it can be written there yet.
  bare?: true
}

// What each writer takes on a track its program has not analysed, which every track Surco
// has just added is. Engine refuses any cue there (engineCuesWrite); rekordbox refuses a grid,
// which goes into the analysis files only its analysis makes (planCuesOp). Serato's and
// VirtualDJ's writers take no grid on any track.
export const ON_UNANALYSED: Record<DjProgram, { cues: boolean; grid: boolean }> = {
  rekordbox: { cues: true, grid: false },
  traktor: { cues: true, grid: true },
  engine: { cues: false, grid: false },
  serato: { cues: true, grid: false },
  virtualdj: { cues: true, grid: false },
}

export interface TransferPlan {
  existing: (CarriedTrack & { contentId: string; fingerprint: string; gridFingerprint: string })[]
  added: CarriedTrack[]
  playlists: (TransferPlaylist & { replaces: boolean })[]
  counts: { tracks: number; existing: number; added: number; playlists: number }
  warnings: {
    missing: string[]
    unreadable: string[]
    ambiguous: string[]
    noGrid: string[]
    // Travel without cues until the destination analyses them.
    unanalysed: string[]
    // Not taken by the destination, each for its reason.
    unknownDisk: string[]
    networkPath: string[]
    readOnlyDisk: string[]
    formatRefused: string[]
    silentDisk: string[]
    // Carry no cues or grid, so a file the destination holds keeps its own: the source's
    // clock, then the destination's, is still to be measured for these files; a file missing
    // both is the source's.
    unmeasuredFrom: string[]
    unmeasuredTo: string[]
    calls: number
    slots: number
    // The tracks the CALLs and the hot cues that do not fit belong to.
    callsIn: string[]
    slotsIn: string[]
    // Rows a playlist repeats that a Serato crate or an Engine list cannot hold, and the
    // tracks they repeat.
    repeats: number
    repeatsIn: string[]
  }
}

// Only rekordbox has CALLs among the destinations; a Traktor cue without a pad arrives as
// kind 0 and becomes one there. rekordbox shows only its first CALLs by time, so the rest are
// counted instead of written. Loops do not travel: WantedCue has no length. The ones the
// destination holds stay where they are, since its writers refuse a set without them, and a cue
// that wanted their place is one that does not fit.
export function carryCues(
  cues: TrackCueRow[],
  to: DjProgram,
  shiftMs: number,
  held: ExistingCue[] = [],
): { wanted: WantedCue[]; calls: number; slots: number } {
  const loops = held.filter((c) => c.loop)
  const wanted: WantedCue[] = []
  let calls = 0
  let slots = 0
  let keptCalls = loops.filter((l) => l.kind === 0).length
  const callLimit = to === 'rekordbox' ? (CUE_SLOTS[to].calls ?? Number.POSITIVE_INFINITY) : 0
  for (const cue of [...cues].sort((a, b) => a.ms - b.ms)) {
    if (cue.loop) continue
    if (cue.kind === 0 && keptCalls >= callLimit) {
      calls++
      continue
    }
    if (cue.kind === 0) keptCalls++
    const fits = CUE_SLOTS[to].kinds.includes(cue.kind) && !loops.some((l) => l.kind === cue.kind)
    if (cue.kind !== 0 && !fits) {
      slots++
      continue
    }
    // Rounded as seratoCuesWrite rounds a cue moved onto another clock.
    wanted.push({ ms: Math.max(0, Math.round(cue.ms + shiftMs)), kind: cue.kind, color: cue.color })
  }
  wanted.push(...loops.map(({ id, ms, kind, color }) => ({ id, ms, kind, color })))
  return { wanted, calls, slots }
}

// A writer refuses the grid outside these tempos, and with it the cues it came with.
const tempoTaken = (grid: EditableGrid): boolean =>
  [grid, ...(grid.zones ?? [])].every(({ bpm }) => bpm >= GRID_BPM_MIN && bpm <= GRID_BPM_MAX)

// The source's grid travels, since the source's cues sit on it. Serato's and VirtualDJ's
// writers refuse any grid, so nothing is said about it there. Traktor and Engine refuse tempo
// changes, Traktor also a track where it holds several grid markers (fixed), and Engine's clock
// is only known for files without a codec offset.
function carryGrid(
  path: string,
  cues: TrackCues,
  to: DjProgram,
  shiftMs: number,
  fixed: boolean,
): { grid?: EditableGrid; warn: boolean } {
  if (to === 'serato' || to === 'virtualdj') return { warn: false }
  if (!cues.analysed || fixed) return { warn: true }
  if (to === 'engine' && !SAME_CLOCK_FILE.test(path)) return { warn: true }
  const grid = editableGridOf(cues.grid.map((b) => ({ ...b, ms: b.ms + shiftMs })))
  if (!grid || !tempoTaken(grid)) return { warn: true }
  if (grid.zones && (to === 'traktor' || to === 'engine')) return { warn: true }
  return { grid, warn: false }
}

// One track at a time, so main can give way between them (planInTurns).
export function transferPlanner(input: TransferInput): {
  add: (source: TransferSourceTrack) => void
  done: () => TransferPlan
} {
  const { to } = input
  const plan: TransferPlan = {
    existing: [],
    added: [],
    playlists: [],
    counts: { tracks: 0, existing: 0, added: 0, playlists: input.playlists.length },
    warnings: {
      missing: [],
      unreadable: [],
      ambiguous: [],
      noGrid: [],
      unanalysed: [],
      unknownDisk: [],
      networkPath: [],
      readOnlyDisk: [],
      formatRefused: [],
      silentDisk: [],
      unmeasuredFrom: [],
      unmeasuredTo: [],
      calls: 0,
      slots: 0,
      callsIn: [],
      slotsIn: [],
      repeats: 0,
      repeatsIn: [],
    },
  }
  const seen = new Set<string>()
  const held: string[] = []
  const add = (source: TransferSourceTrack): void => {
    if (seen.has(source.path)) return
    seen.add(source.path)
    if (source.silent) {
      plan.warnings.silentDisk.push(source.path)
      return
    }
    if (input.ambiguous.has(source.path)) {
      plan.warnings.ambiguous.push(source.path)
      return
    }
    if (source.unreadable) {
      plan.warnings.unreadable.push(source.path)
      return
    }
    if (!source.cues) {
      plan.warnings.missing.push(source.path)
      return
    }
    if (source.unreadableTo) {
      plan.warnings.unreadable.push(source.path)
      held.push(source.path)
      return
    }
    const there = input.inDestination.get(source.path)
    if (!there && source.cannotAdd) {
      plan.warnings[source.cannotAdd].push(source.path)
      return
    }
    const takes = there?.analysed ? { cues: true, grid: true } : ON_UNANALYSED[to]
    if (!takes.cues) {
      plan.warnings.unanalysed.push(source.path)
      if (!there) plan.added.push({ path: source.path, wanted: [], bare: true })
      return
    }
    if (source.leadFrom === null || source.leadTo === null) {
      if (source.leadFrom === null) plan.warnings.unmeasuredFrom.push(source.path)
      else plan.warnings.unmeasuredTo.push(source.path)
      if (there) held.push(source.path)
      else plan.added.push({ path: source.path, wanted: [], bare: true })
      return
    }
    const shiftMs = source.leadTo - source.leadFrom
    const { wanted, calls, slots } = carryCues(source.cues.cues, to, shiftMs, there?.cues)
    plan.warnings.calls += calls
    plan.warnings.slots += slots
    if (calls > 0) plan.warnings.callsIn.push(source.path)
    if (slots > 0) plan.warnings.slotsIn.push(source.path)
    const carriedGrid = carryGrid(
      source.path,
      source.cues,
      to,
      shiftMs,
      there?.severalGridMarkers === true,
    )
    const grid = takes.grid ? carriedGrid.grid : undefined
    if (carriedGrid.warn || (carriedGrid.grid && !grid)) plan.warnings.noGrid.push(source.path)
    const carried: CarriedTrack = { path: source.path, wanted, ...(grid ? { grid } : {}) }
    if (there) {
      const { contentId, fingerprint, gridFingerprint } = there
      plan.existing.push({ ...carried, contentId, fingerprint, gridFingerprint })
    } else plan.added.push(carried)
  }
  const done = (): TransferPlan => {
    // A track the destination holds unanalysed, on a clock still to measure or with cues it
    // could not read is not written, but it is there to be listed.
    const carried = new Set([
      ...[...plan.existing, ...plan.added].map((t) => t.path),
      ...plan.warnings.unanalysed,
      ...held,
    ])
    plan.playlists = input.playlists.map((p) => ({
      path: p.path,
      tracks: p.tracks.filter((path) => carried.has(path)),
      replaces: input.existingPlaylists.has(p.path.join('\u0000')),
    }))
    // A Serato crate holds a file once and Engine's lists are unique per track (its schema's
    // C_NAME_UNIQUE_FOR_LIST): there a repeat is left out, and told.
    if (to === 'serato' || to === 'engine') {
      const repeated = new Set<string>()
      for (const p of plan.playlists) {
        const inList = new Set<string>()
        for (const path of p.tracks) {
          if (inList.has(path)) {
            plan.warnings.repeats++
            repeated.add(path)
          }
          inList.add(path)
        }
      }
      plan.warnings.repeatsIn = [...repeated]
    }
    plan.counts.existing = plan.existing.length
    plan.counts.added = plan.added.length
    // The headline counts the tracks something is written for; the lines of the held back
    // ones carry the rest.
    plan.counts.tracks = plan.existing.length + plan.added.length
    return plan
  }
  return { add, done }
}
