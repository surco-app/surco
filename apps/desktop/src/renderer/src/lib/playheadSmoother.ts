// A media element's time moves in steps of its audio callbacks, 11 to 23 ms in a 16.7 ms frame
// (measured), and a wave drawn from it shuddered. The playhead runs on the frames' own clock at
// the rate the track plays and leans a little towards each reading, so it moves evenly and
// stays with the sound; a reading this far off is a jump, landed on at once.
const JUMP_MS = 150
const LEAN = 0.05

export interface PlayheadSmoother {
  at: (readMs: number, frameMs: number, rate: number) => number
  reset: () => void
}

export function playheadSmoother(): PlayheadSmoother {
  let last: { ms: number; at: number } | null = null
  return {
    at(readMs, frameMs, rate) {
      if (last) {
        const going = last.ms + (frameMs - last.at) * rate
        const off = readMs - going
        if (Math.abs(off) <= JUMP_MS) {
          last = { ms: Math.max(last.ms, going + off * LEAN), at: frameMs }
          return last.ms
        }
      }
      last = { ms: readMs, at: frameMs }
      return readMs
    },
    reset() {
      last = null
    },
  }
}
