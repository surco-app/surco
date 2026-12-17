import type { WantedCue } from './cueRules'
import { CUE_SLOTS } from './cueSlots'
import type { DjProgram } from './djProgram'
import { type EditableGrid, editableGridOf, SAME_CLOCK_FILE } from './gridEdit'
import type { TrackCueRow, TrackCues } from './types'

export interface TransferSourceTrack {
  path: string
  cues: TrackCues | null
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
  inDestination: Map<string, { contentId: string; fingerprint: string; gridFingerprint: string }>
  ambiguous: Set<string>
  existingPlaylists: Set<string>
}

export interface CarriedTrack {
  path: string
  wanted: WantedCue[]
  grid?: EditableGrid
}

export interface TransferPlan {
  existing: (CarriedTrack & { contentId: string; fingerprint: string; gridFingerprint: string })[]
  added: CarriedTrack[]
  playlists: (TransferPlaylist & { replaces: boolean })[]
  counts: { tracks: number; existing: number; added: number; playlists: number }
  warnings: {
    missing: string[]
    ambiguous: string[]
    noGrid: string[]
    calls: number
    slots: number
  }
}

// Only rekordbox has CALLs among the destinations; a Traktor cue without a pad arrives as
// kind 0 and becomes one there. Loops do not travel: WantedCue has no length.
export function carryCues(
  cues: TrackCueRow[],
  to: DjProgram,
  shiftMs: number,
): { wanted: WantedCue[]; calls: number; slots: number } {
  const wanted: WantedCue[] = []
  let calls = 0
  let slots = 0
  for (const cue of cues) {
    if (cue.loop) continue
    if (cue.kind === 0 && to !== 'rekordbox') {
      calls++
      continue
    }
    if (cue.kind !== 0 && !CUE_SLOTS[to].kinds.includes(cue.kind)) {
      slots++
      continue
    }
    // Rounded as seratoCuesWrite rounds a cue moved onto another clock.
    wanted.push({ ms: Math.max(0, Math.round(cue.ms + shiftMs)), kind: cue.kind, color: cue.color })
  }
  return { wanted, calls, slots }
}

// The source's grid travels, since the source's cues sit on it. Serato's and VirtualDJ's
// writers refuse any grid, so nothing is said about it there. Traktor and Engine refuse tempo
// changes, and Engine's clock is only known for files without a codec offset.
function carryGrid(
  path: string,
  cues: TrackCues,
  to: DjProgram,
  shiftMs: number,
): EditableGrid | null | 'none' {
  if (to === 'serato' || to === 'virtualdj') return 'none'
  if (!cues.analysed) return null
  if (to === 'engine' && !SAME_CLOCK_FILE.test(path)) return null
  const grid = editableGridOf(cues.grid.map((b) => ({ ...b, ms: b.ms + shiftMs })))
  if (!grid) return null
  if (grid.zones && (to === 'traktor' || to === 'engine')) return null
  return grid
}

export function planTransfer(input: TransferInput): TransferPlan {
  const { to } = input
  const plan: TransferPlan = {
    existing: [],
    added: [],
    playlists: input.playlists.map((p) => ({
      ...p,
      replaces: input.existingPlaylists.has(p.path.join('\u0000')),
    })),
    counts: { tracks: 0, existing: 0, added: 0, playlists: input.playlists.length },
    warnings: { missing: [], ambiguous: [], noGrid: [], calls: 0, slots: 0 },
  }
  const seen = new Set<string>()
  for (const source of input.tracks) {
    if (seen.has(source.path)) continue
    seen.add(source.path)
    if (!source.cues) {
      plan.warnings.missing.push(source.path)
      continue
    }
    if (source.leadFrom === null || source.leadTo === null) throw new Error('unmeasured-clock')
    if (input.ambiguous.has(source.path)) {
      plan.warnings.ambiguous.push(source.path)
      continue
    }
    const shiftMs = source.leadTo - source.leadFrom
    const { wanted, calls, slots } = carryCues(source.cues.cues, to, shiftMs)
    plan.warnings.calls += calls
    plan.warnings.slots += slots
    const grid = carryGrid(source.path, source.cues, to, shiftMs)
    if (grid === null) plan.warnings.noGrid.push(source.path)
    const carried: CarriedTrack = {
      path: source.path,
      wanted,
      ...(grid && grid !== 'none' ? { grid } : {}),
    }
    const there = input.inDestination.get(source.path)
    if (there) plan.existing.push({ ...carried, ...there })
    else plan.added.push(carried)
  }
  plan.counts.existing = plan.existing.length
  plan.counts.added = plan.added.length
  plan.counts.tracks = plan.existing.length + plan.added.length
  return plan
}
