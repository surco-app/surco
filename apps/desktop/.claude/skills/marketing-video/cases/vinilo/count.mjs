// The count the reel writes: the key of each part and the beats of the music it falls on.
export const BPM = 130
export const BEAT = 60 / BPM
// The first part goes a stroke a beat, so the gesture is read, and the rest twice as fast.
const PARTS = [
  ['b', 4, 1],
  ['r', 8, 0.5],
  ['ArrowDown', 2, 0.5],
  ['r', 8, 0.5],
  ['b', 2, 0.5],
]
export const KEYS = []
let at = 0
for (const [key, times, every] of PARTS)
  for (let i = 0; i < times; i++) {
    KEYS.push({ key, beat: at })
    at += every
  }
