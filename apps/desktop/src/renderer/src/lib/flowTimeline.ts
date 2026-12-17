import type { CueFlow, FlowPhrase } from '../../../shared/cueFlows'
import { flowOutcome } from '../../../shared/cueRules'

// The track the flow picker draws every flow on, the one the shipped flows' own tests pin:
// 6 minutes at 128 BPM, sound from the first beat, drops at 2:00 and 4:15 and rekordbox's
// outro at 5:00.
export const TIMELINE_MS = 360000
export const TIMELINE_DROPS = [120000, 255000]
const BEAT_MS = 60000 / 128
const BEATS = Array.from({ length: Math.floor(TIMELINE_MS / BEAT_MS) }, (_, i) => i * BEAT_MS)
export const TIMELINE_PHRASES: FlowPhrase[] = [
  { ms: 0, kind: 'intro' },
  { ms: 30000, kind: 'up' },
  { ms: 120000, kind: 'chorus' },
  { ms: 210000, kind: 'down' },
  { ms: 255000, kind: 'chorus' },
  { ms: 300000, kind: 'outro' },
]

export interface TimelineHot {
  ms: number
  kind: number
  color: number | null
}

export interface FlowTimeline {
  calls: number[]
  hots: TimelineHot[]
  needsPhrases: boolean
}

function marksOf(flow: CueFlow, phrases: FlowPhrase[]): Omit<FlowTimeline, 'needsPhrases'> {
  const out = flowOutcome({
    existing: [],
    drops: TIMELINE_DROPS,
    previousDrops: [],
    beats: BEATS,
    strong: [],
    phrases,
    flow,
    soundFromMs: 0,
    soundToMs: TIMELINE_MS,
  })
  const wanted = out.status === 'plan' ? [...out.wanted].sort((a, b) => a.ms - b.ms) : []
  return {
    calls: wanted.filter((c) => c.kind === 0).map((c) => c.ms),
    hots: wanted
      .filter((c) => c.kind !== 0)
      .map((c) => ({ ms: c.ms, kind: c.kind, color: c.color })),
  }
}

// The editor builds its flow picker on every render, playing included, and a flow is the same
// object until Settings changes it, so each one is planned once.
const planned = new WeakMap<CueFlow, FlowTimeline>()

// Whatever the flow hangs on rekordbox's phrases is gone on a track without them, as in any
// program but rekordbox, so the picker says which flows lose marks there.
export function flowTimeline(flow: CueFlow): FlowTimeline {
  const known = planned.get(flow)
  if (known) return known
  const marks = marksOf(flow, TIMELINE_PHRASES)
  const bare = marksOf(flow, [])
  const plan = { ...marks, needsPhrases: JSON.stringify(marks) !== JSON.stringify(bare) }
  planned.set(flow, plan)
  return plan
}
