import { describe, expect, it } from 'vitest'
import { type Clock, contextNow, moved, positionAt, voiceKind } from './deckClock'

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
