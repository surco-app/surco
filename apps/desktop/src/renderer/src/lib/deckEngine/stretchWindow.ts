import { contextNow, startLeadSec } from './deckClock'
import type { Stretch } from './stretch'

// The stretcher holds this much around the playhead instead of a second whole copy of the track.
// A jump starts a window with only what sounds before the next refill (a second on, at any
// tempo): a scrub jumps on every mouse move, and a whole window each was over a gigabyte copied
// in a two-second drag, kept by the renderer long after it was let go of.
export const WINDOW_SEC = { ahead: 30, behind: 5, jump: 4 }
// Whole chunks keep the window within 40 s and let dropBuffers free exactly what was asked.
const CHUNK_SEC = 1
// The spectra that lead up to a start read the track up to a stretcher block before it (with the
// served worklet: 75 ms of track at half speed, 120 ms at double). A window a jump starts begins
// this far before the target, twice the most measured, so they read the audio that leads there
// and not the end of the window before it in the worklet's count.
export const LEAD_UP_SEC = 0.25

type Loop = { start: number; end: number }

export interface StretchWindow {
  // Holds the track around `at`, a loop's start included; true when the place lay outside what
  // was held and a new window was started.
  refill(at: number, loop: Loop | null): boolean
  // A track second in the stretcher's own count of the samples it was fed.
  bufferSec(sec: number): number
  dispose(): void
}

// The track from `from` to `to`, silence where that lies before its first sample.
const samples = (channel: Float32Array, from: number, to: number): Float32Array => {
  if (from >= 0) return channel.slice(from, to)
  const out = new Float32Array(to - from)
  out.set(channel.subarray(0, Math.max(0, to)), -from)
  return out
}

export function createStretchWindow(
  ctx: AudioContext,
  stretch: Stretch,
  // `length` is what is decoded so far: the decode may still be writing the channels, and what
  // it has not reached yet is fed on a later refill.
  track: {
    left: Float32Array
    right: Float32Array
    rate: number
    length: () => number
    done: () => boolean
  },
): StretchWindow {
  const { left, right, rate } = track
  const ahead = (): number => contextNow(ctx) + startLeadSec(ctx)

  // Track sample at the worklet's buffer time 0, and the track samples it holds. Its buffers
  // can only grow at the end, so a jump outside them puts a new window after them, on a new base.
  let base = 0
  let heldFrom = 0
  let heldTo = 0
  // Track sample the window's whole chunks start on: its target, past the lead-up. The worklet
  // lets go of whole buffers only, so a trim off this grid kept most of a chunk more for good.
  let grid = 0
  // The windows jumps left behind, oldest first: where each ends in buffer samples, and the
  // context time from which nothing reads it any more. Each is heard until the jump after it is,
  // however briefly (a scrub jumps on every mouse move), and no longer.
  let stale: { to: number; after: number }[] = []
  const dropStale = (): void => {
    // A suspended context's time stands still, so the instant each waits for never comes; but
    // nothing renders, so nothing reads any of them.
    const now = ctx.state === 'running' ? contextNow(ctx) : Number.POSITIVE_INFINITY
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
      const length = track.length()
      const pos = Math.round(at * rate)
      const need = Math.round((loop ? Math.min(loop.start, at) : at) * rate)
      const from = Math.max(0, need - WINDOW_SEC.behind * rate)
      // Its lead-up held too: one landing just past where a window begins would read before it,
      // the window before in the stretcher's count. Only a window the stretcher was fed nothing
      // before, from the track's start, has before it what the track has there: silence.
      const leadUp = Math.round(LEAD_UP_SEC * rate)
      const silenceBefore = heldFrom === base && heldFrom <= 0
      const reset = (need - leadUp < heldFrom && !silenceBefore) || from > heldTo
      // Going round, the stretcher reads the loop round and never past its end.
      const end = loop ? Math.ceil(loop.end * rate) : length
      const span = (reset ? WINDOW_SEC.jump : WINDOW_SEC.ahead) * rate
      const to = Math.min(length, end, pos + span)
      const chunk = CHUNK_SEC * rate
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
        // Before the track's first sample the lead-up is silence, fed as such.
        const first = need - leadUp
        base = first - end
        heldFrom = heldTo = first
        grid = need
      }
      while (heldTo < to) {
        // The lead-up is a chunk of its own: the chunks after it start on the target, as a jump's
        // window always did, and are trimmed whole.
        const whole = reset && heldTo < need ? need : heldTo + chunk
        // While the decode writes on, only chunks written whole: the stretcher keeps what it is
        // fed, and a part of a chunk put every chunk after it off the grid they are trimmed on.
        if (whole > length && !track.done()) break
        const next = Math.min(length, whole)
        void stretch.addBuffers([samples(left, heldTo, next), samples(right, heldTo, next)])
        heldTo = next
      }
      const dropTo = grid + Math.floor((from - grid) / chunk) * chunk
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
