import type { ReplaceShift } from '../shared/replaceShift'
import type { CueShift } from './tags'
import type { NmlPatch } from './traktorNml'

// shiftCueStart subtracts the shift, so a replacement whose audio starts `moved` ms later
// needs the negative. A shift that could not be trusted records nothing: a doubtful
// measurement must leave the cues untouched.
export function traktorReplaceShift(shift: ReplaceShift, codecMs: number): CueShift {
  if (!('moved' in shift)) return { shiftMs: 0 }
  return { shiftMs: -Math.round(shift.moved) - codecMs }
}

// Only a shift that moves something is recorded for a replace, so a zero leaves the entry's
// CUE_V2 byte for byte as they were.
export function replacedCueShift(shift: CueShift): NmlPatch['cueShift'] {
  return shift.shiftMs !== 0 || shift.maxMs !== undefined
    ? { shiftMs: shift.shiftMs, maxMs: shift.maxMs }
    : undefined
}
