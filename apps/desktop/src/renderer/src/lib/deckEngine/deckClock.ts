export interface Clock {
  pos: number
  at: number
  rate: number
  running: boolean
}

export const positionAt = (c: Clock, now: number, duration: number): number =>
  c.running ? Math.min(duration, c.pos + (now - c.at) * c.rate) : c.pos

export const moved = (
  c: Clock,
  now: number,
  change: Partial<Pick<Clock, 'pos' | 'rate' | 'running'>>,
): Clock => ({
  pos: change.pos ?? positionAt(c, now, Number.POSITIVE_INFINITY),
  at: now,
  rate: change.rate ?? c.rate,
  running: change.running ?? c.running,
})

// The stretcher is not transparent even at unity (clicks came out 45 % louder), so it only
// plays when there is a key to hold.
export const voiceKind = (keyLock: boolean, rate: number): 'plain' | 'locked' =>
  keyLock && rate !== 1 ? 'locked' : 'plain'

// The main thread reads the context's time up to two render quanta behind what the audio thread
// already rendered (measured in the built app), and a source started in the past begins at the
// next quantum with its offset unmoved: hot cues landed 0, 128 or 256 frames late and sync could
// not see it. Every change is scheduled this far ahead, twice what was measured, so it lands on
// its sample. Quanta, not milliseconds: the audio thread renders in frames at any rate.
const START_LEAD_QUANTA = 4
export const startLeadSec = (sampleRate: number): number => (START_LEAD_QUANTA * 128) / sampleRate

// Chromium moves the context's time on whenever the audio thread renders, halfway through a task
// too: a deck placed from the other deck's reading and started a few lines later in the same task
// was a render callback (5.8 ms, measured) off its beat. Every reading in one task is of the first
// one's instant; the lead covers the few milliseconds a task can take after it.
const instants = new WeakMap<BaseAudioContext, number>()
export function contextNow(ctx: BaseAudioContext): number {
  let t = instants.get(ctx)
  if (t === undefined) {
    t = ctx.currentTime
    instants.set(ctx, t)
    queueMicrotask(() => instants.delete(ctx))
  }
  return t
}
