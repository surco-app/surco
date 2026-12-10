import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type Clock,
  contextNow,
  DECLICK_SEC,
  heardNow,
  moved,
  positionAt,
  startLeadSec,
  startTime,
  voiceKind,
} from './deckClock'

const rolling: Clock = { pos: 10, at: 100, rate: 1.03, running: true }

describe('positionAt', () => {
  it('counts the track seconds played at the deck rate since the clock was set, so a deck at +3 % covers 2.06 s in 2 s', () => {
    expect(positionAt(rolling, 102, 600)).toBeCloseTo(12.06, 12)
  })

  it('holds still while paused, however long the context runs', () => {
    expect(positionAt({ ...rolling, running: false }, 500, 600)).toBe(10)
  })

  it('never reports past the end of the track, which is where a deck that ran out stays', () => {
    expect(positionAt(rolling, 10_000, 600)).toBe(600)
  })
})

describe('moved', () => {
  it('carries the position over a tempo change so the beat does not jump when the fader moves', () => {
    expect(moved(rolling, 102, { rate: 0.97 })).toEqual({
      pos: expect.closeTo(12.06, 12),
      at: 102,
      rate: 0.97,
      running: true,
    })
  })

  it('stays exact over a ramp of twenty tempo changes, as a sync bend or a fader sweep makes', () => {
    let clock = rolling
    let expected = rolling.pos
    let now = rolling.at
    for (let i = 1; i <= 20; i++) {
      const step = 0.05 + i * 0.013
      expected += step * clock.rate
      now += step
      clock = moved(clock, now, { rate: 1 + i * 0.004 })
    }
    expect(Math.abs(positionAt(clock, now, 600) - expected)).toBeLessThan(1e-9)
  })

  it('takes a jump and a pause as given, keeping the rate', () => {
    expect(moved(rolling, 105, { pos: 42, running: false })).toEqual({
      pos: 42,
      at: 105,
      rate: 1.03,
      running: false,
    })
  })
})

describe('voiceKind', () => {
  it('plays without processing when key lock is off or the deck is at 0 %, because the stretcher colours even unity', () => {
    expect(voiceKind(false, 1.03)).toBe('plain')
    expect(voiceKind(true, 1)).toBe('plain')
  })

  it('locks the key only when key lock is on and the tempo moved', () => {
    expect(voiceKind(true, 1.03)).toBe('locked')
  })

  // A nudge or sync's walk on a deck at 0 % moves the pitch as much as a tempo would.
  it('locks the key of a deck at 0 % whose rate is taken off 1, and only with key lock on', () => {
    expect(voiceKind(true, 1, true)).toBe('locked')
    expect(voiceKind(false, 1, true)).toBe('plain')
  })
})

describe('contextNow', () => {
  // Chromium moves the context's time on whenever the audio thread renders, halfway through a
  // task too: a deck placed from the other deck's reading and started a few lines later was a
  // render callback (5.8 ms) off its beat.
  it('reads every voice of one context at one instant for the rest of the task, and afresh after it', async () => {
    const ctx = { currentTime: 10 } as BaseAudioContext
    const other = { currentTime: 50 } as BaseAudioContext
    expect(contextNow(ctx)).toBe(10)
    ;(ctx as { currentTime: number }).currentTime = 10.0058
    expect(contextNow(ctx)).toBe(10)
    expect(contextNow(other)).toBe(50)

    await Promise.resolve()

    expect(contextNow(ctx)).toBe(10.0058)
  })
})

describe('heardNow', () => {
  const output = (currentTime: number, stamp: { contextTime: number; performanceTime: number }) =>
    ({
      currentTime,
      state: 'running',
      getOutputTimestamp: () => stamp,
    }) as unknown as BaseAudioContext

  // The context's time moves by whole render callbacks: between two frames 16.7 ms apart it
  // stepped 11.6, 14.5, 17.4 or 23.2 ms (measured), and a playhead drawn from it shuddered.
  it('carries the output`s last timestamp on to this instant, so two frames apart it moves by the time between them', async () => {
    const ctx = output(10.05, { contextTime: 10, performanceTime: 5000 })
    expect(heardNow(ctx, 5016.7)).toBeCloseTo(10.0167, 9)
    await Promise.resolve()
    expect(heardNow(ctx, 5033.4)).toBeCloseTo(10.0334, 9)
  })

  // The context renders ahead of the speakers by its output's latency: drawn from its time, the
  // wave passed a kick before the kick was heard.
  it('is behind the context`s own time by what the output has yet to play', () => {
    const ctx = output(10.04, { contextTime: 10, performanceTime: 5000 })
    expect(heardNow(ctx, 5000)).toBe(10)
  })

  it('never runs past what the context has rendered', () => {
    const ctx = output(10.01, { contextTime: 10, performanceTime: 5000 })
    expect(heardNow(ctx, 5500)).toBe(10.01)
  })

  // A resting context's time stands still and its last timestamp grows old: carried on, the
  // playhead of a deck moved while the mixer rests would have run on its own.
  it('is the context`s own time while the context rests or has no timestamp yet', async () => {
    const resting = {
      ...output(10.04, { contextTime: 10, performanceTime: 5000 }),
      state: 'suspended',
    }
    expect(heardNow(resting as unknown as BaseAudioContext, 9000)).toBe(10.04)
    await Promise.resolve()
    expect(heardNow(output(0.02, { contextTime: 0, performanceTime: 0 }), 9000)).toBe(0.02)
    await Promise.resolve()
    expect(heardNow({ currentTime: 3, state: 'running' } as BaseAudioContext, 9000)).toBe(3)
  })
})

describe('startLeadSec', () => {
  // The main thread's reading of the context lags what the audio thread rendered by up to one
  // callback (two quanta at Chromium's 256-frame callback, measured), and a task moves the
  // context on by up to one more before it schedules.
  it('is two of the context`s own callbacks: 512 frames where the callback is 256', () => {
    expect(startLeadSec(context(44_100, 256))).toBeCloseTo(512 / 44_100, 12)
    expect(startLeadSec(context(48_000, 512))).toBeCloseTo(1024 / 48_000, 12)
  })

  it('leaves at least one callback and a whole declick ahead, so a fade never starts in the past at a high rate', () => {
    expect(startLeadSec(context(192_000, 256))).toBeCloseTo(256 / 192_000 + DECLICK_SEC, 12)
  })

  it('takes one render quantum as the callback where the context does not say', () => {
    expect(startLeadSec(context(44_100, 0))).toBeCloseTo(128 / 44_100 + DECLICK_SEC, 12)
  })
})

describe('startTime', () => {
  afterEach(() => vi.restoreAllMocks())

  it('schedules one lead after the task`s reading while that is still a callback ahead of the context', () => {
    const ctx = context(1000, 100)
    expect(contextNow(ctx)).toBe(10)
    move(ctx, 10.09)
    expect(startTime(ctx)).toBeCloseTo(10.2, 12)
  })

  // Measured on the real output: the context moved on one whole callback inside a task, leaving
  // the start exactly a callback ahead, which lands on its sample. Compared in seconds, rounding
  // put it a hair short, and a start on time was moved a callback off where its deck was placed.
  it('keeps a start exactly one callback ahead of the context where it was set', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ctx = context(44_100, 256)
    move(ctx, 2_000_000 / 44_100)
    const instant = contextNow(ctx)
    move(ctx, (2_000_000 + 256) / 44_100)
    expect(startTime(ctx)).toBe(instant + startLeadSec(ctx))
    expect(warn).not.toHaveBeenCalled()
  })

  // A slow task (a garbage collection, a long commit) can outlast the lead: the start would be
  // in the audio already rendered, begun a quantum late with its offset unmoved, unseen by the
  // clock.
  it('re-anchors a start the context has caught up with on a fresh reading, says so, and reads the rest of the task there', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ctx = context(1000, 100)
    expect(contextNow(ctx)).toBe(10)
    move(ctx, 10.15)

    expect(startTime(ctx)).toBeCloseTo(10.35, 12)
    expect(contextNow(ctx)).toBe(10.15)
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/^mix deck: start re-anchored, \d+(\.\d+)? ms late$/),
    )
  })
})

function context(sampleRate: number, callbackFrames: number): BaseAudioContext {
  return {
    currentTime: 10,
    sampleRate,
    baseLatency: callbackFrames / sampleRate,
  } as unknown as BaseAudioContext
}
function move(ctx: BaseAudioContext, to: number): void {
  ;(ctx as { currentTime: number }).currentTime = to
}
