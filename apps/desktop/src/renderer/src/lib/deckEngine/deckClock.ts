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

// A key-locked deck at 0 % is handed rates near 1 all the time: sync's ratio of two grids in whole
// ms moves 0.21 % from beat to beat (468/469), which no ear hears as pitch, and swapping voices
// for it ran a crossfade and a stretcher start after the kick. Within 0.3 % of 1 (about 5 cents)
// it stays plain; a nudge, sync's walk or its trim go past that and would be heard, so they take
// the stretcher.
export const LOCK_BAND = 0.003
// Back to plain only once the rate has stayed inside the band this long, in context time from
// the change that brought it in: a nudge tapped again or a walk that swings back takes no swap
// each time it passes through 1.
export const LOCK_HOLD_SEC = 1

// The stretcher is not transparent even at unity (clicks came out 45 % louder), so it only
// plays when there is a key to hold.
export const voiceKind = (keyLock: boolean, tempo: number, offOne = false): 'plain' | 'locked' =>
  keyLock && (tempo !== 1 || offOne) ? 'locked' : 'plain'

// A jump on a playing deck cut the waveform with a step up to seven times the tone's own: the
// old audio fades out into the jump and the new in from it, short enough not to be heard as a
// gap.
export const DECLICK_SEC = 0.003

// What the audio thread renders at once: the main thread reads the context up to one of these
// behind what was already rendered (two quanta at the 256 frames Chromium uses here, measured).
const callbackSec = (ctx: BaseAudioContext): number =>
  (ctx as AudioContext).baseLatency || 128 / ctx.sampleRate

// A source started in the past begins at the next quantum with its offset unmoved: hot cues
// landed 0, 128 or 256 frames late and sync could not see it. Every change is scheduled this far
// ahead of the task's reading: one callback for the lag, one for the context moving on inside
// the task (one callback, 5.8 ms, measured). Never less than a callback and a declick, so the
// fade into a change is never in what was rendered, at rates where callbacks are short.
export const startLeadSec = (ctx: BaseAudioContext): number =>
  Math.max(2 * callbackSec(ctx), callbackSec(ctx) + DECLICK_SEC)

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

// What the speakers play at `now`, in context time. The context's own time moves by whole render
// callbacks (11.6 to 23.2 ms between two frames 16.7 ms apart, measured) and runs ahead of the
// speakers by the output's latency: a playhead drawn from it shuddered and passed a kick before
// it was heard. The output timestamp pairs a context time with the performance.now() it is heard
// at; carried on to `now` it moves evenly. Never past what was rendered. A resting context's
// timestamp grows old while its time stands still, so there, and before the output has played
// a first callback, it is the context's own time.
export function heardNow(ctx: BaseAudioContext, now = performance.now()): number {
  const rendered = contextNow(ctx)
  const stamp = (ctx as AudioContext).getOutputTimestamp?.()
  if (ctx.state !== 'running' || !stamp?.performanceTime) return rendered
  return Math.min(rendered, (stamp.contextTime ?? 0) + (now - stamp.performanceTime) / 1000)
}

// A task slower than the lead (a garbage collection, a long commit) would schedule into audio
// already rendered. Such a start is moved to a fresh reading, and the rest of the task reads
// there, so the clock and the sound still agree; it is logged, as it costs a placement made
// earlier in the task its exactness.
export function startTime(ctx: BaseAudioContext): number {
  const when = contextNow(ctx) + startLeadSec(ctx)
  const fresh = ctx.currentTime
  // In frames: the audio thread renders whole ones, and a start exactly a callback ahead, as a
  // task that ran a whole callback leaves it, compared in seconds fell a rounding short.
  const frames = (sec: number): number => Math.round(sec * ctx.sampleRate)
  if (frames(when - fresh) >= frames(callbackSec(ctx))) return when
  console.warn(
    `mix deck: start re-anchored, ${((fresh + callbackSec(ctx) - when) * 1000).toFixed(2)} ms late`,
  )
  instants.set(ctx, fresh)
  return fresh + startLeadSec(ctx)
}
