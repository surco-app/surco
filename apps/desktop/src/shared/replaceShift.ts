// cuesLeftBehind is never measured: it is how To review shows a program whose cues stayed in
// the old file (Serato keeps them in the file's tags), whatever the other programs moved by.
export type UnmovedReason = 'noMatch' | 'drift' | 'unreadable' | 'cuesLeftBehind'
// `lined` and `offBy` only report a conversion that landed beside the copy a program held:
// nothing moved its cues, so no program's cue writing may ever read them.
export type ReplaceShift =
  | { moved: number; master?: 'other' }
  | { unmoved: UnmovedReason }
  | { lined: true }
  | { offBy: number }

// How far a Replace searches for the shift between the old file and the new one, both in its
// window search and in its whole-master search (main/replaceShiftMeasure). A copy whose music
// starts further off than this would keep its cues off by the difference.
export const REPLACE_REACH_SECONDS = 5
