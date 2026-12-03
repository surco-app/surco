import { ALL_SLOTS, type CueSlots, HOT_KINDS } from './cueRules'
import type { DjProgram } from './djProgram'
import { TRAKTOR_SLOTS } from './traktorContent'

const HOT_ONLY: CueSlots = { kinds: HOT_KINDS, pairCalls: false }

export const CUE_SLOTS: Record<DjProgram, CueSlots> = {
  rekordbox: ALL_SLOTS,
  traktor: TRAKTOR_SLOTS,
  engine: ALL_SLOTS,
  serato: HOT_ONLY,
  virtualdj: HOT_ONLY,
}
