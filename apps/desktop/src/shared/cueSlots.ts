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
