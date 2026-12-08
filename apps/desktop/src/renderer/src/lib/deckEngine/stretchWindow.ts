import { contextNow, startLeadSec } from './deckClock'
import type { Stretch } from './stretch'

// The stretcher holds this much around the playhead instead of a second whole copy of the track.
export const WINDOW_SEC = { ahead: 30, behind: 5 }
// Whole chunks keep the window within 40 s and let dropBuffers free exactly what was asked.
const CHUNK_SEC = 1

type Loop = { start: number; end: number }

export interface StretchWindow {
  // Holds the track around `at`, a loop's start included; true when the place lay outside what
  // was held and a new window was started.
  refill(at: number, loop: Loop | null): boolean
  // A track second in the stretcher's own count of the samples it was fed.
  bufferSec(sec: number): number
  dispose(): void
}

export function createStretchWindow(
  ctx: AudioContext,
  stretch: Stretch,
  track: { left: Float32Array; right: Float32Array; rate: number; length: number },
): StretchWindow {
  const { left, right, rate, length } = track
  const ahead = (): number => contextNow(ctx) + startLeadSec(ctx)

  // Track sample at the worklet's buffer time 0, and the track samples it holds. Its buffers
  // can only grow at the end, so a jump outside them puts a new window after them, on a new base.
  let base = 0
  let heldFrom = 0
  let heldTo = 0
  // The windows jumps left behind, oldest first: where each ends in buffer samples, and the
  // context time from which nothing reads it any more. Each is heard until the jump after it is,
  // however briefly (a scrub jumps on every mouse move), and no longer.
  let stale: { to: number; after: number }[] = []
  const dropStale = (): void => {
    const now = contextNow(ctx)
    const done = stale.findLastIndex((s) => s.after <= now)
    if (done < 0) return
    void stretch.dropBuffers(stale[done].to / ctx.sampleRate)
    stale = stale.slice(done + 1)
  }
  // A playing deck refills every second, a stopped one never: what a jump left behind is let go
  // of once the jump is heard, a start lead later still as the main thread reads the context up
  // to a callback behind.
  let sweep: ReturnType<typeof setTimeout> | undefined
  const sweepSoon = (after: number): void => {
    clearTimeout(sweep)
    sweep = setTimeout(dropStale, (after - contextNow(ctx) + startLeadSec(ctx)) * 1000)
  }

  return {
    refill(at, loop) {
      const pos = Math.round(at * rate)
      const from = Math.max(
        0,
        Math.round((loop ? Math.min(loop.start, at) : at) * rate) - WINDOW_SEC.behind * rate,
      )
      // Going round, the stretcher reads the loop round and never past its end.
      const end = loop ? Math.ceil(loop.end * rate) : length
      const to = Math.min(length, end, pos + WINDOW_SEC.ahead * rate)
      const chunk = CHUNK_SEC * rate
      const reset = from < heldFrom || from > heldTo
      dropStale()
      if (reset) {
        // What sounds now goes on reading the old window until the jump is heard, a start lead on
        // (one more for a start moved to a fresh reading): dropped at once, those milliseconds read
        // the old place out of the new window's audio. Paused too: the stop it fades out into is
        // no further off.
        const end = heldTo - base
        const after = ahead() + startLeadSec(ctx)
        stale.push({ to: end, after })
        sweepSoon(after)
        base = from - end
        heldFrom = heldTo = from
      }
      while (heldTo < to) {
        const end = Math.min(length, heldTo + chunk)
        void stretch.addBuffers([left.slice(heldTo, end), right.slice(heldTo, end)])
        heldTo = end
      }
      const dropTo = base + Math.floor((from - base) / chunk) * chunk
      // Buffers go from the front: trimming this window would take the ones still sounding with it.
      if (dropTo > heldFrom && stale.length === 0) {
        heldFrom = dropTo
        void stretch.dropBuffers((dropTo - base) / ctx.sampleRate)
      }
      dropStale()
      return reset
    },
    bufferSec: (sec) => (sec * rate - base) / ctx.sampleRate,
    dispose: () => clearTimeout(sweep),
  }
}
