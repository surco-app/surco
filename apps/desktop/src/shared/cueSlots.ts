import { ALL_SLOTS, type CueSlots, HOT_KINDS } from './cueRules'
import type { DjProgram } from './djProgram'
import { TRAKTOR_SLOTS } from './traktorContent'

const HOT_ONLY: CueSlots = { kinds: HOT_KINDS, pairCalls: false }

// rekordbox shows only the first 10 memory cues of a track: the rest stay in master.db but
// never show in rekordbox.
const REKORDBOX_SLOTS: CueSlots = { ...ALL_SLOTS, calls: 10 }

export const CUE_SLOTS: Record<DjProgram, CueSlots> = {
  rekordbox: REKORDBOX_SLOTS,
  traktor: TRAKTOR_SLOTS,
  engine: ALL_SLOTS,
  serato: HOT_ONLY,
  virtualdj: HOT_ONLY,
}

// The slots no program of a selection goes past: the fewest hot cue letters, a CALL beside each
// hot cue only if every program takes one, and the lowest CALL cap. What fits these is placed in
// every program of the selection.
export function strictestSlots(all: CueSlots[]): CueSlots {
  if (all.length === 0) return ALL_SLOTS
  const caps = all.flatMap((s) => (s.calls === undefined ? [] : [s.calls]))
  return {
    kinds: all.reduce((a, s) => (s.kinds.length < a.length ? s.kinds : a), all[0].kinds),
    pairCalls: all.every((s) => s.pairCalls),
    ...(caps.length > 0 ? { calls: Math.min(...caps) } : {}),
  }
}
