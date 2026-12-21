import { withCutFirstBeat } from '../../../shared/cueBeats'
import type { CueFlow } from '../../../shared/cueFlows'
import {
  type FlowOutcome,
  type FlowTrack,
  findDrops,
  flowOutcome,
  SAME_POSITION_MS,
} from '../../../shared/cueRules'
import { foldAccents } from '../../../shared/foldAccents'
import { type LearnTrack, learnFlowFromTrack } from '../../../shared/learnFlow'
import type { SourcePlaylistEntry, TrackCues } from '../../../shared/types'
import { parseFileName } from './filename'

export function trackOfCues(read: TrackCues): FlowTrack {
  const live = read.cues.filter((c) => !c.loop)
  const grid = withCutFirstBeat(read.grid)
  return {
    beats: grid.map((b) => b.ms),
    drops: findDrops(
      live.filter((c) => c.kind === 0).map((c) => c.ms),
      live.filter((c) => c.kind !== 0).map((c) => c.ms),
    ),
    strong: read.strong,
    phrases: read.phrases,
    soundFromMs: read.soundFromMs,
    soundToMs: read.soundToMs,
  }
}

export function learnTrackOf(read: TrackCues): LearnTrack {
  return {
    beats: withCutFirstBeat(read.grid).map((b) => b.ms),
    cues: read.cues.filter((c) => !c.loop).map(({ ms, kind, color }) => ({ ms, kind, color })),
    strong: read.strong,
    phrases: read.phrases,
    soundFromMs: read.soundFromMs,
  }
}

export function flowFromTrack(read: TrackCues, marks?: number[]): CueFlow | null {
  return learnFlowFromTrack(learnTrackOf(read), marks)
}

export function collectionChoices(
  entries: Pick<SourcePlaylistEntry, 'path' | 'contentId' | 'preview'>[],
): { contentId: string; label: string; artist?: string }[] {
  const seen = new Set<string>()
  return entries
    .flatMap(({ path, contentId, preview }) => {
      if (!contentId || seen.has(contentId)) return []
      seen.add(contentId)
      const label = preview?.title || (path ? parseFileName(path).fileName : '')
      const artist = preview?.artist ? { artist: preview.artist } : {}
      return [{ contentId, label, ...artist, name: foldAccents(label).toLowerCase() }]
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(({ name: _, ...choice }) => choice)
}

export function trackPlan(flow: CueFlow, track: FlowTrack): FlowOutcome {
  return flowOutcome({
    existing: track.drops.map((ms, i) => ({ id: `mark-${i}`, ms, kind: 0, color: null })),
    drops: track.drops,
    previousDrops: [],
    beats: track.beats,
    strong: track.strong,
    phrases: track.phrases,
    flow,
    soundFromMs: track.soundFromMs,
    soundToMs: track.soundToMs,
  })
}

export const samePosition = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_POSITION_MS

export function hotDiff(
  planned: number[],
  existing: number[],
): { added: number[]; gone: number[] } {
  return {
    added: planned.filter((p) => !existing.some((e) => samePosition(p, e))),
    gone: existing
      .filter((e) => !planned.some((p) => samePosition(p, e)))
      .filter((e, i, all) => all.findIndex((o) => samePosition(o, e)) === i),
  }
}

export function differingHot(planned: number[], existing: number[]): number {
  const { added, gone } = hotDiff(planned, existing)
  return added.length + gone.length
}
