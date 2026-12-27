// Loudness presets cover the common delivery targets; peak presets are just a safe
// ceiling. Picking one fills the numbers, which stay editable for anything in between —
// that is the "maximum flexibility" the user asked for.
export const LOUDNESS_PRESETS = [
  { id: 'streaming', lufs: -14, tp: -1 },
  { id: 'club', lufs: -9, tp: -1 },
  { id: 'broadcast', lufs: -23, tp: -1 },
] as const

export const PEAK_PRESETS = [
  { id: 'safe', peak: -1 },
  { id: 'hot', peak: -0.1 },
] as const
