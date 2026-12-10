import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const holder = vi.hoisted(() => ({ stretch: null as unknown }))
vi.mock('./stretch', () => ({
  createStretch: vi.fn(async () => {
    if (holder.stretch instanceof Error) throw holder.stretch
    return holder.stretch
  }),
}))

import {
  type Change,
  decoded,
  fakeContext,
  fakeStretch,
  filling,
  ramp,
} from '../../test/deckVoiceFakes'
import { LOCK_BAND, LOCK_HOLD_SEC, startLeadSec } from './deckClock'
import { CROSSFADE_SEC, createDeckVoice, DECLICK_SEC, type DeckVoice } from './deckVoice'

// Every change reaches the audio this far after it is made.
const LEAD = startLeadSec(fakeContext(1000).ctx as unknown as BaseAudioContext)
const LEAD_192 = startLeadSec(fakeContext(192_000).ctx as unknown as BaseAudioContext)

let fake: ReturnType<typeof fakeContext>
let pcm: ReturnType<typeof ramp>
let stretch: ReturnType<typeof fakeStretch>
let voice: DeckVoice

const make = async (
  seconds = 600,
  opts: { pcmRate?: number; ctxRate?: number } = {},
): Promise<DeckVoice> => {
  const ctxRate = opts.ctxRate ?? 1000
  fake = fakeContext(ctxRate)
  stretch = fakeStretch(ctxRate)
  holder.stretch = stretch
  pcm = ramp(seconds, opts.pcmRate ?? ctxRate)
  voice = await createDeckVoice(fake.ctx as unknown as AudioContext, pcm)
  return voice
}

const lastChange = (): Change => stretch.schedule.mock.calls.at(-1)?.[0] ?? {}
const trackSecAt = (bufferSec: number, pcmRate = 1000): number =>
  stretch.sampleAt(bufferSec) / pcmRate
const plainGain = () => fake.sources[0].connect.mock.calls[0][0]
const lockedGain = () => stretch.node.connect.mock.calls[0][0]

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  voice?.dispose()
  vi.useRealTimers()
})

describe('createDeckVoice: which voice plays', () => {
  it('plays key lock off through one plain buffer source from the clock position at the rate, so nothing processes the sound', async () => {
    await make()
    voice.preservesPitch = false
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 12
    await voice.play()

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].start).toHaveBeenCalledWith(100 + LEAD, 12)
    expect(fake.sources[0].playbackRate.value).toBe(1.03)
    expect(stretch.schedule).not.toHaveBeenCalled()
    expect(voice.paused).toBe(false)
  })

  it('plays key lock on at +3 % through the stretcher from the same track second, starting no buffer source', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 12
    await voice.play()

    expect(lastChange()).toMatchObject({
      output: 100 + LEAD,
      active: true,
      rate: 1.03,
      semitones: 0,
    })
    expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(12, 6)
    expect(fake.sources).toHaveLength(0)
  })

  it('hands key lock on at 0 % to the plain voice, because the stretcher is not transparent at unity', async () => {
    await make()
    voice.preservesPitch = true
    await voice.play()

    expect(fake.sources).toHaveLength(1)
    expect(stretch.schedule).not.toHaveBeenCalled()
  })
})

describe('createDeckVoice: swapping voices', () => {
  it('crosses into the stretcher when the tempo leaves 0 % with key lock on, at the same position, with a short crossfade', async () => {
    await make()
    voice.preservesPitch = true
    voice.currentTime = 30
    await voice.play()
    await fake.ctx.advance(101)
    const before = voice.currentTime

    voice.playbackRate = 1.03
    voice.tempo = 1.03

    expect(voice.currentTime).toBe(before)
    expect(lastChange()).toMatchObject({ output: 101 + LEAD, active: true, rate: 1.03 })
    expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(before, 6)
    expect(fake.sources[0].stop).toHaveBeenCalledWith(101 + LEAD + CROSSFADE_SEC)
    expect(plainGain().gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(
      0,
      101 + LEAD + CROSSFADE_SEC,
    )
    expect(lockedGain().gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(
      1,
      101 + LEAD + CROSSFADE_SEC,
    )
  })

  it('crosses back to a plain source when key lock goes off, from where the stretcher had got to', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 30
    await voice.play()
    await fake.ctx.advance(102)
    const before = voice.currentTime

    voice.preservesPitch = false
    await fake.ctx.advance(102.005)

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].start).toHaveBeenCalledWith(102 + LEAD, before)
    expect(fake.sources[0].playbackRate.value).toBe(1.03)
    expect(lastChange()).toEqual({ output: 102 + LEAD + CROSSFADE_SEC, active: false })
    expect(voice.currentTime - before).toBeLessThanOrEqual(0.005 * 1.03 + 1e-9)
    expect(plainGain().gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(
      1,
      102 + LEAD + CROSSFADE_SEC,
    )
  })

  it('crosses back to the plain voice when a locked deck returns to 0 %', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 0.98
    voice.tempo = 0.98
    await voice.play()
    await fake.ctx.advance(101)
    const before = voice.currentTime

    voice.playbackRate = 1
    voice.tempo = 1

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].start).toHaveBeenCalledWith(101 + LEAD, before)
    expect(lastChange()).toEqual({ output: 101 + LEAD + CROSSFADE_SEC, active: false })
  })

  // ♪ pressed twice inside one crossfade: the plain source crossed out was left to its fade's
  // end while a new one started on the same sample, the same audio twice, 6 dB up.
  it('never sounds two plain sources at once when key lock goes on and off inside a crossfade', async () => {
    await make()
    voice.preservesPitch = false
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()
    await fake.ctx.advance(101)

    voice.preservesPitch = true
    await fake.ctx.advance(101.005)
    voice.preservesPitch = false

    const spans = fake.sources.map((s) => ({
      from: s.start.mock.calls[0][0] as number,
      to: s.stopAt ?? Number.POSITIVE_INFINITY,
    }))
    expect(spans).toHaveLength(2)
    expect(spans[0].to).toBeLessThanOrEqual(spans[1].from)
  })

  it('bends a playing voice in place when the tempo moves without changing voice', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(101)

    voice.playbackRate = 1.02
    voice.tempo = 1.02

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].playbackRate.setValueAtTime).toHaveBeenCalledWith(1.02, 101 + LEAD)
    await fake.ctx.advance(102)
    expect(voice.currentTime).toBeCloseTo(1 + 1.02, 9)
  })
})

// Sync sets a follower's rate every frame from the two grids' beat lengths and its bend: on an
// exactly matched pair that lands on 1 on some beats and just off it on others (468/469 ms steps
// of a 128 BPM grid in whole ms), and each crossing ran a crossfade and a stretcher start right
// after the kick. The voice is picked by the deck's tempo, which the hook sets, not by that rate.
describe('createDeckVoice: the voice follows the tempo, not the rate sync sets', () => {
  const starts = (): number =>
    stretch.schedule.mock.calls.filter(([c]) => c.active).length + fake.sources.length

  it('swaps nothing while sync walks the rate of a key-locked deck at 0 % round 1', async () => {
    await make()
    voice.preservesPitch = true
    voice.tempo = 1
    await voice.play()
    const rates = [469 / 468, 1, 468 / 469, 1, 1.0021, 1, 0.998, 1.0029, 1]
    for (const [i, rate] of rates.entries()) {
      await fake.ctx.advance(100 + (i + 1) * 0.5)
      voice.playbackRate = rate
    }

    expect(starts()).toBe(1)
    expect(stretch.schedule).not.toHaveBeenCalled()
    expect(fake.sources[0].playbackRate.setValueAtTime).toHaveBeenLastCalledWith(1, 104.5 + LEAD)
  })

  it('keeps a key-locked deck matched at +3 % in the stretcher while sync takes its rate through exactly 1', async () => {
    await make()
    voice.preservesPitch = true
    voice.tempo = 1.03
    voice.playbackRate = 1.03
    await voice.play()
    for (const [i, rate] of [1.01, 1, 0.99, 1, 1.03].entries()) {
      await fake.ctx.advance(100 + (i + 1) * 0.5)
      voice.playbackRate = rate
    }

    expect(fake.sources).toHaveLength(0)
    expect(stretch.schedule.mock.calls.every(([c]) => c.active)).toBe(true)
    expect(lastChange()).toMatchObject({ output: 102.5 + LEAD, rate: 1.03 })
  })

  it('still crosses into the stretcher once when the tempo itself leaves 0 %', async () => {
    await make()
    voice.preservesPitch = true
    voice.tempo = 1
    await voice.play()
    await fake.ctx.advance(101)

    voice.playbackRate = 1.03
    voice.tempo = 1.03

    expect(stretch.schedule.mock.calls.filter(([c]) => c.active)).toHaveLength(1)
    expect(lastChange()).toMatchObject({ output: 101 + LEAD, active: true, rate: 1.03 })
    expect(fake.sources[0].stop).toHaveBeenCalledWith(101 + LEAD + CROSSFADE_SEC)
  })
})

// At 0 % with key lock on, a nudge, sync's coarse walk or its trim move the rate past what an ear
// lets by: the stretcher holds the key for them, as the media element did, and the plain voice
// comes back once the rate has settled near 1.
describe('createDeckVoice: a key-locked deck at 0 % taken off 1', () => {
  // Each turn of the stretcher on or off is one change of voice: a crossfade.
  const swaps = (): number => {
    let on = false
    let n = 0
    for (const [c] of stretch.schedule.mock.calls) {
      if (c.active !== on) n++
      on = !!c.active
    }
    return n
  }
  const locked = (): boolean => !!lastChange().active
  // Every rate the deck was given and the instant it is heard from: where the deck is, worked out
  // apart from the voice, against which each voice a swap starts is placed.
  let rates: { at: number; rate: number }[] = []
  const rateAt = (rate: number) => {
    if (rate !== rates.at(-1)?.rate) rates.push({ at: fake.ctx.currentTime + LEAD, rate })
    voice.playbackRate = rate
  }
  const placeAt = (t: number): number => {
    let pos = 0
    for (const [i, r] of rates.entries()) {
      const end = Math.min(t, rates[i + 1]?.at ?? t)
      if (end > r.at) pos += (end - r.at) * r.rate
    }
    return pos
  }
  // To the sample, at 1000 Hz: the plain source each swap back starts, and the stretcher each swap
  // in turns on, sound where the deck is at that instant.
  const placedRight = () => {
    for (const source of fake.sources.slice(1)) {
      const [when, offset] = source.start.mock.calls[0]
      expect(Math.abs(offset - placeAt(when))).toBeLessThan(0.0005)
    }
    let on = false
    for (const [c] of stretch.schedule.mock.calls) {
      // No jump here: the stretcher's count is the track's own, read as such after the window moved on.
      if (c.active && !on)
        expect(Math.abs((c.input ?? -1) - placeAt(c.output ?? -1))).toBeLessThan(0.0005)
      on = !!c.active
    }
  }
  // The page's frames: the context and the page's timers move on together.
  const frames = async (from: number, to: number, rate: (t: number) => number) => {
    for (let t = from; t < to; t += 1 / 60) {
      await fake.ctx.advance(t)
      vi.advanceTimersByTime(1000 / 60)
      rateAt(rate(t))
    }
  }
  const atZero = async () => {
    await make()
    voice.preservesPitch = true
    voice.tempo = 1
    await voice.play()
    rates = [{ at: 100 + LEAD, rate: 1 }]
  }

  it('holds the key through a held nudge and the hold after it, then plays plain again: two swaps', async () => {
    await atZero()
    await fake.ctx.advance(101)
    rateAt(1.04)
    expect(locked()).toBe(true)
    await fake.ctx.advance(103)
    rateAt(1)

    await fake.ctx.advance(103 + LOCK_HOLD_SEC - 0.2)
    vi.advanceTimersByTime(LOCK_HOLD_SEC * 1000 - 200)
    expect(locked()).toBe(true)
    await fake.ctx.advance(103 + LOCK_HOLD_SEC)
    vi.advanceTimersByTime(200)

    expect(swaps()).toBe(2)
    expect(lastChange()).toMatchObject({
      active: false,
      output: 103 + LEAD + LOCK_HOLD_SEC + CROSSFADE_SEC,
    })
    expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(
      103 + LEAD + LOCK_HOLD_SEC,
      1 + 2 * 1.04 + LOCK_HOLD_SEC,
    )
    placedRight()
  })

  // A page busy past the hold's end: the first change after it settles the rate, here.
  it('plays plain again where the deck is when the change after the hold comes late', async () => {
    await atZero()
    await fake.ctx.advance(101)
    rateAt(1.04)
    await fake.ctx.advance(103)
    rateAt(1)
    await fake.ctx.advance(105)
    rateAt(469 / 468)

    expect(swaps()).toBe(2)
    placedRight()
  })

  // The change that comes after the hold's end takes the rate off 1 again: it stays where it is,
  // rather than handing the plain voice a moment it gives straight back.
  it('stays locked when the change after a late hold takes the rate off 1 again', async () => {
    await atZero()
    await fake.ctx.advance(101)
    rateAt(1.04)
    await fake.ctx.advance(103)
    rateAt(1)
    await fake.ctx.advance(105)
    rateAt(1.04)

    expect(swaps()).toBe(1)
    expect(fake.sources).toHaveLength(1)
    placedRight()
  })

  it("holds the key through sync's coarse walk on an exactly matched pair, then plays plain: two swaps", async () => {
    await atZero()
    const beat = (t: number) => (Math.floor(t / 0.46875) % 2 ? 469 / 468 : 1)
    await frames(100.1, 102, beat)
    expect(swaps()).toBe(0)
    await frames(102, 104.5, (t) => beat(t) * 1.04)
    expect(locked()).toBe(true)
    await frames(104.5, 108, beat)

    expect(swaps()).toBe(2)
    expect(locked()).toBe(false)
    placedRight()
  })

  it("swaps in once and out once for a rate that crosses the band's edge every frame", async () => {
    await atZero()
    await frames(100.1, 104, (t) =>
      Math.round(t * 60) % 2 ? 1 + LOCK_BAND * 1.1 : 1 + LOCK_BAND * 0.9,
    )
    await frames(104, 107, () => 1)

    expect(swaps()).toBe(2)
    placedRight()
  })

  it('plays a nudge on a deck with key lock off through the plain voice, pitch and all', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(101)
    voice.playbackRate = 1.04

    expect(stretch.schedule).not.toHaveBeenCalled()
    expect(fake.sources[0].playbackRate.setValueAtTime).toHaveBeenCalledWith(1.04, 101 + LEAD)
  })
})

describe('createDeckVoice: jumps', () => {
  it('restarts a playing plain voice at the new place at once', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(101)

    voice.currentTime = 50

    expect(fake.sources[0].stop).toHaveBeenCalledWith(101 + LEAD)
    expect(fake.sources[1].start).toHaveBeenCalledWith(101 + LEAD, 50)
    expect(voice.currentTime).toBe(50)
  })

  it('restarts a playing locked voice at the new place at once', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()
    await fake.ctx.advance(101)

    voice.currentTime = 50

    expect(lastChange()).toMatchObject({ output: 101 + LEAD, active: true, rate: 1.03 })
    expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(50, 6)
  })

  it('only moves the clock while paused', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03

    voice.currentTime = 50
    await fake.ctx.advance(110)

    expect(fake.sources).toHaveLength(0)
    expect(stretch.schedule).not.toHaveBeenCalled()
    expect(voice.currentTime).toBe(50)
    expect(voice.paused).toBe(true)
  })
})

describe('createDeckVoice: loops', () => {
  it('loops the playing plain source in place, reports the position inside the loop, and plays on once it is lifted', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 10.5
    await voice.play()

    voice.setLoop({ start: 10, end: 12 })
    await fake.ctx.advance(103)

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0]).toMatchObject({ loop: true, loopStart: 10, loopEnd: 12 })
    expect(voice.currentTime).toBeCloseTo(11.5, 9)

    voice.setLoop(null)
    await fake.ctx.advance(105)

    expect(fake.sources[0].loop).toBe(false)
    expect(voice.currentTime).toBeCloseTo(13.5, 9)
  })

  // The clock counts the old loop up to the change's instant, a lead on, but a write to the
  // playing source is taken at once: with the loop's out inside that lead, the clock went round
  // and the source did not, and the playhead, the waveform and the cues sat a whole loop off the
  // sound until the next jump. A DJ leaves a loop on the beat, right where that lead is.
  it.each([
    ['left', null, null],
    ['lengthened', { start: 10, end: 14 }, { start: 10, end: 14 }],
  ])(
    'restarts the plain source at the clock`s place when a loop is %s inside the lead before its out',
    async (_how, next, loopOfNew) => {
      await make()
      voice.preservesPitch = false
      voice.currentTime = 10.5
      await voice.play()
      voice.setLoop({ start: 10, end: 12 })
      const now = 101.5 + LEAD / 2
      await fake.ctx.advance(now)
      const old = fake.sources[0]

      voice.setLoop(next)

      expect(old).toMatchObject({ loop: true, loopStart: 10, loopEnd: 12 })
      expect(old.stop).toHaveBeenCalledWith(now + LEAD)
      const source = fake.sources[1]
      expect(source.start).toHaveBeenCalledWith(now + LEAD, expect.closeTo(10 + LEAD / 2, 9))
      expect(source.loop).toBe(loopOfNew !== null)
      if (loopOfNew) expect(source).toMatchObject({ loopStart: 10, loopEnd: 14 })
      expect(voice.currentTime).toBeCloseTo(10 + LEAD / 2, 9)
    },
  )

  it('leaves a loop well before its out on the playing source itself, with no restart and no fade', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 10.5
    await voice.play()
    voice.setLoop({ start: 10, end: 12 })
    await fake.ctx.advance(100.5 + LEAD)
    const gain = plainGain().gain
    const ramps = gain.linearRampToValueAtTime.mock.calls.length

    voice.setLoop(null)

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].loop).toBe(false)
    expect(fake.sources[0].stop).not.toHaveBeenCalled()
    expect(gain.linearRampToValueAtTime.mock.calls.length).toBe(ramps)
  })

  // The restart costs a 6 ms dip at the loop's in. Only a plain source whose loop really changes
  // goes round wrong: the same loop set again (its length set to what it was) and the stretcher,
  // told the change at the same instant the clock counts it, carry on as they are.
  it.each([
    ['the same loop set again on the plain voice', false, { start: 10, end: 12 }],
    ['a loop lengthened on the locked voice', true, { start: 10, end: 14 }],
  ])(
    'carries on with no restart and no fade for %s inside the lead before its out',
    async (_how, keyLock, next) => {
      await make()
      voice.preservesPitch = keyLock
      voice.playbackRate = keyLock ? 1.03 : 1
      voice.tempo = keyLock ? 1.03 : 1
      voice.currentTime = 10.5
      await voice.play()
      voice.setLoop({ start: 10, end: 12 })
      await fake.ctx.advance(100 + 1.5 / voice.playbackRate + LEAD / 2)
      const gain = (keyLock ? lockedGain() : plainGain()).gain
      const ramps = gain.linearRampToValueAtTime.mock.calls.length
      const sources = fake.sources.length

      voice.setLoop(next)

      expect(fake.sources).toHaveLength(sources)
      expect(gain.linearRampToValueAtTime.mock.calls.length).toBe(ramps)
      if (!keyLock) expect(fake.sources[0].stop).not.toHaveBeenCalled()
    },
  )

  it('hands the locked voice the loop in its buffer time without moving its playhead', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.25
    voice.tempo = 1.25
    voice.currentTime = 10.5
    await voice.play()
    await fake.ctx.advance(101)

    voice.setLoop({ start: 10, end: 12 })

    const change = lastChange()
    expect(change).toMatchObject({ output: 101 + LEAD, active: true, rate: 1.25 })
    expect(trackSecAt(change.input ?? -1)).toBeCloseTo(11.75, 6)
    expect(trackSecAt(change.loopStart ?? -1)).toBeCloseTo(10, 6)
    expect(trackSecAt(change.loopEnd ?? -1)).toBeCloseTo(12, 6)
    await fake.ctx.advance(102)
    expect(voice.currentTime).toBeCloseTo(10 + ((1.75 + 1.25) % 2), 9)

    voice.setLoop(null)

    expect(lastChange().loopStart).toBe(lastChange().loopEnd)
  })

  it('never ends a looping deck, however long it plays', async () => {
    await make(20)
    voice.preservesPitch = false
    voice.currentTime = 10
    const ended = vi.fn()
    voice.onended = ended
    await voice.play()
    voice.setLoop({ start: 10, end: 12 })

    await fake.ctx.advance(200.5)

    expect(ended).not.toHaveBeenCalled()
    expect(voice.paused).toBe(false)
    expect(voice.currentTime).toBeCloseTo(10.5, 9)
  })

  it('keeps counting a loop near the end once its rounds add up past the track, so a tempo change restarts where the loop is', async () => {
    await make(360)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 350
    await voice.play()
    voice.setLoop({ start: 350, end: 358 })

    await fake.ctx.advance(120)
    const inLoop = 350 + ((20 * 1.03) % 8)
    expect(voice.currentTime).toBeCloseTo(inLoop, 9)

    voice.playbackRate = 1.05
    voice.tempo = 1.05
    expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(inLoop, 6)

    voice.setLoop(null)
    await fake.ctx.advance(121)
    expect(voice.currentTime).toBeCloseTo(inLoop + 1.05, 9)
  })

  it.each([
    ['plain', false],
    ['locked', true],
  ])(
    'brings a %s playhead already past a new loop back into it, so the voice and the clock agree at once',
    async (_kind, keyLock) => {
      await make()
      voice.preservesPitch = keyLock
      voice.playbackRate = 1.03
      voice.tempo = 1.03
      voice.currentTime = 13
      await voice.play()

      voice.setLoop({ start: 10, end: 12 })

      expect(voice.currentTime).toBeCloseTo(11, 9)
      if (keyLock) expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(11, 6)
      else
        expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(100 + LEAD, expect.closeTo(11, 9))
    },
  )
})

describe('createDeckVoice: the end', () => {
  it('leaves at most one end marker running however often the tempo moves, as sync bends and fader sweeps do', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    for (let i = 1; i <= 200; i++) {
      await fake.ctx.advance(100 + i * 0.01)
      voice.playbackRate = 1 + (i % 7) * 0.001
      voice.tempo = 1 + (i % 7) * 0.001
      voice.currentTime = 30
    }

    const running = fake.constants.filter(
      (m) => m.stopAt === null || m.stopAt > fake.ctx.currentTime,
    )
    expect(running.length).toBeLessThanOrEqual(1)
  })

  it.each([
    ['plain', false, 1],
    ['locked', true, 1.03],
  ])(
    'starts a %s voice that ran out from the top on PLAY, as the media element does',
    async (_kind, keyLock, rate) => {
      await make(1)
      voice.preservesPitch = keyLock
      voice.playbackRate = rate
      voice.tempo = rate
      voice.currentTime = 0.9
      const ended = vi.fn()
      voice.onended = ended
      await voice.play()
      await fake.ctx.advance(101)
      expect(ended).toHaveBeenCalledTimes(1)

      await voice.play()
      await fake.ctx.advance(101.01)

      expect(voice.paused).toBe(false)
      expect(ended).toHaveBeenCalledTimes(1)
      expect(voice.currentTime).toBeCloseTo(0.01 * rate, 9)
      if (keyLock) expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(0, 6)
      else expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(101 + LEAD, 0)
    },
  )

  it('never ends a deck held at rate 0, and does not throw arming its end', async () => {
    await make(1)
    voice.preservesPitch = false
    const ended = vi.fn()
    voice.onended = ended
    await voice.play()

    expect(() => {
      voice.playbackRate = 0
      voice.tempo = 0
    }).not.toThrow()
    await fake.ctx.advance(1000)

    expect(ended).not.toHaveBeenCalled()
    expect(voice.paused).toBe(false)
  })

  // A grid with two beats on one instant gives sync a tempo of 0/0: taken, it made the deck's
  // place no number and threw arming its end, every frame.
  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    'plays on at its rate when told to play at %s',
    async (bad) => {
      await make()
      voice.preservesPitch = false
      voice.playbackRate = 1.02
      voice.tempo = 1.02
      await voice.play()
      await fake.ctx.advance(101)

      expect(() => {
        voice.playbackRate = bad
        voice.tempo = bad
      }).not.toThrow()
      await fake.ctx.advance(102)

      expect(voice.playbackRate).toBe(1.02)
      expect(voice.currentTime).toBeCloseTo(2 * 1.02, 9)
    },
  )
})

describe('createDeckVoice: review focus', () => {
  it('does not jump by the time the context slept: a suspended context holds its clock, and so does the deck', async () => {
    await make()
    voice.preservesPitch = false
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()
    await fake.ctx.advance(101)
    const before = voice.currentTime

    vi.advanceTimersByTime(30_000)

    expect(voice.currentTime).toBe(before)
    await fake.ctx.advance(101.5)
    expect(voice.currentTime).toBeCloseTo(before + 0.5 * 1.03, 9)
  })

  it('starts at a tempo moved while paused, from the same position', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 20
    voice.playbackRate = 1.05
    voice.tempo = 1.05
    await voice.play()

    expect(fake.sources[0].start).toHaveBeenCalledWith(100 + LEAD, 20)
    expect(fake.sources[0].playbackRate.value).toBe(1.05)
  })

  it.each([
    ['plain', false, 1],
    ['locked', true, 1.03],
  ])(
    'ends a 50 ms %s track played 10 ms before its end once, and leaves it paused there',
    async (_kind, keyLock, rate) => {
      await make(0.05)
      voice.preservesPitch = keyLock
      voice.playbackRate = rate
      voice.tempo = rate
      voice.currentTime = 0.04
      const ended = vi.fn()
      voice.onended = ended
      await voice.play()

      await fake.ctx.advance(100.005)
      expect(ended).not.toHaveBeenCalled()

      await fake.ctx.advance(100 + 0.01 / rate)
      await fake.ctx.advance(105)

      expect(ended).toHaveBeenCalledTimes(1)
      expect(voice.paused).toBe(true)
      expect(voice.currentTime).toBeCloseTo(0.05, 9)
      expect(voice.duration).toBeCloseTo(0.05, 9)
    },
  )

  it('moves the end with the tempo, so a deck slowed near its end does not stop early', async () => {
    await make(1)
    voice.preservesPitch = false
    voice.currentTime = 0.9
    const ended = vi.fn()
    voice.onended = ended
    await voice.play()

    voice.playbackRate = 0.5
    voice.tempo = 0.5
    await fake.ctx.advance(100.15 + LEAD)

    expect(ended).not.toHaveBeenCalled()
    await fake.ctx.advance(100.2 + LEAD)
    expect(ended).toHaveBeenCalledTimes(1)
  })

  it('plays a 48 kHz file in a 44.1 kHz context at the same place and pitch through either voice', async () => {
    await make(10, { pcmRate: 48_000, ctxRate: 44_100 })
    expect(voice.duration).toBe(10)

    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 3
    await voice.play()

    const change = lastChange()
    expect(trackSecAt(change.input ?? -1, 48_000)).toBeCloseTo(3, 4)
    const trackSecPerSec = ((change.rate ?? 0) * 44_100) / 48_000
    expect(trackSecPerSec).toBeCloseTo(1.03, 9)
    const heard = 2 ** ((change.semitones ?? 0) / 12) * (44_100 / 48_000)
    expect(heard).toBeCloseTo(1, 9)

    voice.preservesPitch = false
    expect(fake.sources[0].start).toHaveBeenCalledWith(
      100 + startLeadSec(fake.ctx as unknown as BaseAudioContext),
      3,
    )
    expect(fake.sources[0].buffer).toMatchObject({ sampleRate: 48_000 })
  })

  it('feeds both channels of a mono file, which arrives as two equal channels', async () => {
    fake = fakeContext(1000)
    stretch = fakeStretch(1000)
    holder.stretch = stretch
    const left = Float32Array.from({ length: 5000 }, (_, i) => i)
    voice = await createDeckVoice(fake.ctx as unknown as AudioContext, decoded([left, left], 1000))

    expect(stretch.channelsFed()).toBe(2)
    expect(stretch.sampleAt(1.234, 1)).toBe(1234)
  })
})

describe('createDeckVoice: the decoded track', () => {
  // A second copy of the track in the voice is 150 MB a deck for seven minutes.
  it('plays the buffer the track was decoded into, never a copy of it', async () => {
    await make(10)
    voice.preservesPitch = false
    await voice.play()

    expect(fake.ctx.createBuffer).not.toHaveBeenCalled()
    expect(fake.sources[0].buffer).toBe(pcm.buffer)
  })

  it('lasts as long as the frames decoded, not the room the buffer was given', async () => {
    fake = fakeContext(1000)
    stretch = fakeStretch(1000)
    holder.stretch = stretch
    const left = Float32Array.from({ length: 3000 }, (_, i) => i)
    voice = await createDeckVoice(
      fake.ctx as unknown as AudioContext,
      decoded([left, left.slice()], 1000, 1000),
    )
    const ended = vi.fn()
    voice.onended = ended
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()

    expect(voice.duration).toBe(1)
    expect(stretch.heldSec()).toBe(1)
    await fake.ctx.advance(100 + LEAD + 1 / 1.03)
    expect(ended).toHaveBeenCalledOnce()
    expect(voice.currentTime).toBe(1)
  })
})

// PLAY waited for the whole track decoded, 1.8 s for five minutes from a NAS: the voice plays the
// buffer while the decode still writes it, about 180 times faster than it plays.
describe('createDeckVoice: a track still decoding', () => {
  let track: ReturnType<typeof filling>
  const makeFilling = async (written: number): Promise<DeckVoice> => {
    fake = fakeContext(1000)
    stretch = fakeStretch(1000)
    holder.stretch = stretch
    track = filling(300, 1000)
    await track.write(written)
    voice = await createDeckVoice(fake.ctx as unknown as AudioContext, track.pcm)
    return voice
  }

  it('plays the buffer being decoded into from its first seconds, at once', async () => {
    await makeFilling(2)
    voice.preservesPitch = false
    await voice.play()

    expect(voice.paused).toBe(false)
    expect(fake.sources[0].buffer).toBe(track.pcm.buffer)
    expect(fake.sources[0].start).toHaveBeenCalledWith(100 + LEAD, 0)
  })

  // The frames decoded so far are not where the track ends: read as its length, a deck sent past
  // them stood clamped there, and the end came seconds in.
  it('lasts the room it was given while decoding, and the frames that came once done', async () => {
    await makeFilling(2)
    expect(voice.duration).toBe(301)
    voice.currentTime = 120
    expect(voice.currentTime).toBe(120)

    await track.write(300)
    await track.finish()

    expect(voice.duration).toBe(300)
  })

  // An end armed at the frames decoded when PLAY came stopped the deck two seconds in. The end is
  // known once the decode is done, and a deck playing then is armed to stop there.
  it('ends only once the decode is done, where the track does', async () => {
    await makeFilling(2)
    voice.preservesPitch = false
    const ended = vi.fn()
    voice.onended = ended
    await voice.play()
    await fake.ctx.advance(103)
    expect(ended).not.toHaveBeenCalled()

    await track.write(300)
    await track.finish()
    await fake.ctx.advance(399)
    expect(ended).not.toHaveBeenCalled()
    await fake.ctx.advance(100 + LEAD + 300)

    expect(ended).toHaveBeenCalledOnce()
    expect(voice.currentTime).toBe(300)
  })

  // The stretcher keeps what it is fed: samples handed over before they are written would be
  // silence for good, and a part of a chunk fed puts every chunk after it off the grid it is
  // trimmed on.
  it('feeds the stretcher whole chunks of what is written, and the rest on a later refill', async () => {
    await makeFilling(2.5)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()
    expect(stretch.fedSec()).toBe(2)

    await track.write(60)
    vi.advanceTimersByTime(1000)

    expect(stretch.fedSec()).toBeGreaterThanOrEqual(30)
    expect(stretch.sampleAt(2.5)).toBe(2500)
    expect(stretch.sampleAt(29.999)).toBe(29_999)
  })

  // A track rarely ends on a whole chunk: once the decode is done its last part is fed as it
  // is, or the stretcher ran dry before the end.
  it('feeds the stretcher the last part of the track once the decode is done', async () => {
    fake = fakeContext(1000)
    stretch = fakeStretch(1000)
    holder.stretch = stretch
    track = filling(20.5, 1000)
    await track.write(20.5)
    voice = await createDeckVoice(fake.ctx as unknown as AudioContext, track.pcm)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()
    expect(stretch.furthestHeld()).toBe(19_999)

    await track.finish()
    vi.advanceTimersByTime(1000)

    expect(stretch.furthestHeld()).toBe(20_499)
  })

  // A decode behind the deck playing it never happens in practice: the deck plays on what the
  // buffer holds, past the room too, for where the track ends is not known yet, and the log says
  // how far the decode got, once.
  it('logs once that the deck played past what was decoded', async () => {
    const logError = vi.fn()
    vi.stubGlobal('window', { api: { logError } })
    await makeFilling(2)
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(104)
    vi.advanceTimersByTime(3000)

    expect(voice.paused).toBe(false)
    expect(logError).toHaveBeenCalledOnce()
    expect(logError).toHaveBeenCalledWith(expect.stringMatching(/decoded to 2\.0 s/))
    await fake.ctx.advance(500)
    expect(voice.paused).toBe(false)
    vi.unstubAllGlobals()
  })
})

// The stretcher is a worklet and its WASM: when it cannot be made, every deck lost its sound
// with it, though the plain voice needs neither.
describe('createDeckVoice: no stretcher', () => {
  const makeWithout = async (): Promise<Error> => {
    fake = fakeContext(1000)
    const failure = new Error('the stretcher was not up after 5000 ms')
    holder.stretch = failure
    pcm = ramp(600, 1000)
    voice = await createDeckVoice(fake.ctx as unknown as AudioContext, pcm)
    return failure
  }

  it('plays through the plain voice with key lock asked for, and says why it cannot hold the key', async () => {
    const failure = await makeWithout()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 12
    await voice.play()

    expect(voice.noKeyLock).toBe(failure)
    expect(voice.preservesPitch).toBe(false)
    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].start).toHaveBeenCalledWith(100 + LEAD, 12)
    expect(fake.sources[0].playbackRate.value).toBe(1.03)
  })

  it('jumps, loops, bends, pauses and lets go like any plain voice', async () => {
    await makeWithout()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()
    voice.currentTime = 300
    voice.setLoop({ start: 300, end: 302 })
    voice.playbackRate = 0.97
    voice.tempo = 0.97
    voice.preservesPitch = false
    voice.pause()
    voice.dispose()

    expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(100 + LEAD, 300)
    expect(fake.sources.at(-1)?.playbackRate.setValueAtTime).toHaveBeenCalledWith(0.97, 100 + LEAD)
    expect(voice.paused).toBe(true)
  })

  it('names no reason when the stretcher was made', async () => {
    await make()
    expect(voice.noKeyLock).toBeNull()
  })
})

describe('createDeckVoice: dispose', () => {
  it('stops and disconnects both voices and lets go of the stretcher', async () => {
    await make()
    voice.preservesPitch = false
    const ended = vi.fn()
    voice.onended = ended
    await voice.play()
    const source = fake.sources[0]

    voice.dispose()
    await fake.ctx.advance(10_000)
    vi.advanceTimersByTime(60_000)

    expect(source.stop).toHaveBeenCalled()
    expect(source.disconnect).toHaveBeenCalled()
    expect(plainGain().disconnect).toHaveBeenCalled()
    expect(lockedGain().disconnect).toHaveBeenCalled()
    expect(stretch.dispose).toHaveBeenCalled()
    expect(ended).not.toHaveBeenCalled()
    const adds = stretch.addBuffers.mock.calls.length
    vi.advanceTimersByTime(60_000)
    expect(stretch.addBuffers.mock.calls.length).toBe(adds)
  })
})

// Loading over a playing deck, or leaving the player mid-play, let go of the voice at once: the
// waveform was cut wherever it stood.
describe('createDeckVoice: let go of while it plays', () => {
  it.each([
    ['plain', false],
    ['locked', true],
  ])(
    'fades the %s voice out into a stop, and cuts it from the graph only once that is heard',
    async (_kind, keyLock) => {
      await make()
      voice.preservesPitch = keyLock
      voice.playbackRate = 1.03
      voice.tempo = 1.03
      await voice.play()
      await fake.ctx.advance(102)
      const gain = keyLock ? lockedGain() : plainGain()
      const silent = voice.dispose()

      expect(silent).toBeCloseTo(102 + LEAD, 12)
      expect(gain.gain.at(102 + LEAD - DECLICK_SEC)).toBeCloseTo(1, 9)
      expect(gain.gain.at(102 + LEAD)).toBe(0)
      if (keyLock) expect(lastChange()).toMatchObject({ output: 102 + LEAD, active: false })
      else expect(fake.sources[0].stopAt).toBeCloseTo(102 + LEAD, 12)
      expect(gain.disconnect).not.toHaveBeenCalled()
      expect(stretch.node.disconnect).not.toHaveBeenCalled()
      expect(stretch.dispose).not.toHaveBeenCalled()

      await fake.ctx.advance(102 + 2 * LEAD)
      vi.advanceTimersByTime(2 * LEAD * 1000)
      expect(gain.disconnect).toHaveBeenCalled()
      expect(stretch.dispose).toHaveBeenCalled()
    },
  )

  // A suspended context renders nothing, so there is nothing to click and nothing to wait for.
  it('lets go at once on a context that is not running', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    fake.ctx.state = 'suspended'

    expect(voice.dispose()).toBe(fake.ctx.currentTime)
    expect(plainGain().disconnect).toHaveBeenCalled()
    expect(stretch.dispose).toHaveBeenCalled()
  })
})

describe('createDeckVoice: starting ahead of the audio thread', () => {
  // Read on the main thread, the context's time is up to two render quanta behind what the
  // audio thread already rendered: a source started there begins at the next quantum with its
  // offset unmoved, and the deck's clock never sees the slip.
  it('starts both voices a few render quanta ahead of the context time, from the place asked', async () => {
    expect(LEAD).toBeCloseTo(0.512, 12)
    expect(startLeadSec(fakeContext(48_000).ctx as unknown as BaseAudioContext)).toBeCloseTo(
      512 / 48_000,
      12,
    )

    await make()
    voice.preservesPitch = false
    voice.currentTime = 12
    await voice.play()
    expect(fake.sources[0].start).toHaveBeenCalledWith(100 + LEAD, 12)

    voice.pause()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()
    expect(lastChange()).toMatchObject({ output: 100 + LEAD, active: true })
  })

  it('reads where the deck is when a press made now is heard, so the place never stalls, steps or runs back', async () => {
    await make()
    voice.preservesPitch = false
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 12
    const reads = [voice.currentTime]
    await voice.play()
    reads.push(voice.currentTime)
    for (const t of [100.1, 100.3, 100.5, 100.9, 101.5]) {
      await fake.ctx.advance(t)
      reads.push(voice.currentTime)
    }

    expect(reads).toEqual([
      12,
      12,
      ...[0.1, 0.3, 0.5, 0.9, 1.5].map((s) => expect.closeTo(12 + s * 1.03, 9)),
    ])
  })

  // Sync places one deck from where the other reads: both readings have to be of one instant,
  // or the deck that just started lands a lead off the other's beat.
  it('keeps a deck started from another deck`s reading in step with it from the first sample', async () => {
    await make()
    const a = voice
    a.preservesPitch = false
    await a.play()
    await fake.ctx.advance(103)
    const fakeA = fake
    await fakeA.ctx.advance(103.2)
    const placedFrom = a.currentTime
    const ctxTime = fakeA.ctx.currentTime

    const b = await createDeckVoice(fakeA.ctx as unknown as AudioContext, ramp(600, 1000))
    b.preservesPitch = false
    b.currentTime = 50
    await b.play()
    const bSource = fakeA.sources.at(-1)
    expect(bSource?.start).toHaveBeenCalledWith(ctxTime + LEAD, 50)

    for (const t of [103.3, 103.7, 104.5]) {
      await fakeA.ctx.advance(t)
      expect(b.currentTime - 50).toBeCloseTo(a.currentTime - placedFrom, 9)
    }
    b.dispose()
  })

  it('starts a deck placed from the other`s reading at that reading`s instant, though the context moved on in the same task', async () => {
    await make()
    const a = voice
    a.preservesPitch = false
    await a.play()
    await fake.ctx.advance(103.2)
    const b = await createDeckVoice(fake.ctx as unknown as AudioContext, ramp(600, 1000))
    b.preservesPitch = false
    const placedFrom = a.currentTime

    fake.ctx.currentTime = 103.2058
    b.currentTime = 50
    await b.play()

    expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(103.2 + LEAD, 50)
    await fake.ctx.advance(104)
    expect(b.currentTime - 50).toBeCloseTo(a.currentTime - placedFrom, 9)
    b.dispose()
  })

  it('stops a deck paused inside its lead at the pause, leaving no source sounding past it', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 12
    await voice.play()
    await fake.ctx.advance(100.2)
    const at = voice.currentTime

    voice.pause()
    await fake.ctx.advance(110)

    expect(fake.sources[0].stopAt).toBeCloseTo(100.2 + LEAD, 12)
    expect(voice.currentTime).toBe(at)
    expect(voice.paused).toBe(true)
  })

  it('never leaves two sources sounding at once after two jumps inside one lead', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(100.1)
    voice.currentTime = 50
    await fake.ctx.advance(100.2)
    voice.currentTime = 80

    const spans = fake.sources.map((s) => ({
      from: s.start.mock.calls[0][0] as number,
      to: s.stopAt ?? Number.POSITIVE_INFINITY,
    }))
    for (const [i, x] of spans.entries())
      for (const y of spans.slice(i + 1)) expect(x.to <= y.from || y.to <= x.from).toBe(true)
    expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(100.2 + LEAD, 80)
    expect(voice.currentTime).toBe(80)
  })

  it('bends a playing plain voice with a param write at the instant its clock takes the rate', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(101)

    voice.playbackRate = 1.02
    voice.tempo = 1.02

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].playbackRate.setValueAtTime).toHaveBeenCalledWith(1.02, 101 + LEAD)
    await fake.ctx.advance(102)
    expect(voice.currentTime).toBeCloseTo(1 + 1.02, 9)
  })

  it('ends the track when its last sample is heard, counting the lead it started with', async () => {
    await make(1)
    voice.preservesPitch = false
    voice.currentTime = 0.5
    const ended = vi.fn()
    voice.onended = ended
    await voice.play()

    expect(fake.constants[0].start).toHaveBeenCalledWith(100 + LEAD)
    expect(fake.constants[0].stopAt).toBeCloseTo(100 + LEAD + 0.5, 12)
    await fake.ctx.advance(100 + LEAD + 0.499)
    expect(ended).not.toHaveBeenCalled()
    await fake.ctx.advance(100 + LEAD + 0.5)
    expect(ended).toHaveBeenCalledTimes(1)
  })
})

describe('createDeckVoice: jumps without a click', () => {
  const dipped = (gain: ReturnType<typeof plainGain>, at: number) => {
    expect(gain.gain.cancelAndHoldAtTime).toHaveBeenLastCalledWith(at - DECLICK_SEC)
    expect(gain.gain.linearRampToValueAtTime.mock.calls.slice(-2)).toEqual([
      [0, at],
      [1, at + DECLICK_SEC],
    ])
  }

  // A ramp left to start from the last fade, seconds before, dropped the deck to near silence the
  // moment the press landed and held it there for the whole lead: a click and a gap.
  const heardLevel = (gain: ReturnType<typeof plainGain>, now: number, at: number) => {
    const level = gain.gain.at
    expect(level(now)).toBe(1)
    expect(level(at - DECLICK_SEC - 1e-6)).toBeCloseTo(1, 6)
    expect(level(at - DECLICK_SEC / 2)).toBeCloseTo(0.5, 6)
    expect(level(at)).toBe(0)
    expect(level(at + DECLICK_SEC / 2)).toBeCloseTo(0.5, 6)
    expect(level(at + DECLICK_SEC)).toBe(1)
  }

  it.each([
    ['plain', false, 1],
    ['locked', true, 1.03],
  ])(
    'keeps a playing %s deck at full level until the fade into a jump, seconds after its last one',
    async (_kind, keyLock, rate) => {
      await make()
      voice.preservesPitch = keyLock
      voice.playbackRate = rate
      voice.tempo = rate
      await voice.play()
      await fake.ctx.advance(101.5)
      voice.currentTime = 50
      await fake.ctx.advance(103.2)

      voice.currentTime = 80

      heardLevel(keyLock ? lockedGain() : plainGain(), 103.2, 103.2 + LEAD)
    },
  )

  it('keeps full level until a pause fades out, and the voice swapped out until its crossfade', async () => {
    await make()
    voice.preservesPitch = true
    await voice.play()
    await fake.ctx.advance(102)
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    expect(plainGain().gain.at(102)).toBe(1)
    expect(plainGain().gain.at(102 + LEAD + CROSSFADE_SEC / 2)).toBeCloseTo(0.5, 6)
    expect(lockedGain().gain.at(102 + LEAD + CROSSFADE_SEC)).toBe(1)
    await fake.ctx.advance(104)

    voice.pause()

    const level = lockedGain().gain.at
    expect(level(104)).toBe(1)
    expect(level(104 + LEAD - DECLICK_SEC / 2)).toBeCloseTo(0.5, 6)
    expect(level(104 + LEAD)).toBe(0)
  })

  it('fades the old audio out into the jump and the new in from it, the new still starting at its place on time', async () => {
    expect(DECLICK_SEC).toBeGreaterThanOrEqual(0.003)
    expect(DECLICK_SEC).toBeLessThanOrEqual(0.005)
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(101)

    voice.currentTime = 50

    dipped(plainGain(), 101 + LEAD)
    expect(fake.sources[0].stopAt).toBeCloseTo(101 + LEAD, 12)
    expect(fake.sources[1].start).toHaveBeenCalledWith(101 + LEAD, 50)
  })

  it('fades a key-locked jump the same way around the stretcher`s new place', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()
    await fake.ctx.advance(101)

    voice.currentTime = 50

    dipped(lockedGain(), 101 + LEAD)
    expect(lastChange()).toMatchObject({ output: 101 + LEAD, active: true })
    expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(50, 6)
  })

  it('fades in from silence on PLAY, so a start inside the waveform does not click', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 12.3456
    await voice.play()

    dipped(plainGain(), 100 + LEAD)
  })

  it('fades out into a pause instead of cutting the waveform', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(102)

    voice.pause()

    expect(plainGain().gain.cancelAndHoldAtTime).toHaveBeenLastCalledWith(102 + LEAD - DECLICK_SEC)
    expect(plainGain().gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 102 + LEAD)
    expect(fake.sources[0].stopAt).toBeCloseTo(102 + LEAD, 12)
  })
})

describe('createDeckVoice: what is drawn', () => {
  // The playhead is drawn where the sound is: reading it a lead ahead, as placements are read,
  // put the drawing ahead of the sound by the lead.
  it('draws a deck started where it stands until its start is heard, then running from there', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 10
    await voice.play()

    expect(voice.soundingTime).toBe(10)
    await fake.ctx.advance(100 + LEAD / 2)
    expect(voice.soundingTime).toBe(10)
    await fake.ctx.advance(101 + LEAD)
    expect(voice.soundingTime).toBeCloseTo(11, 9)
    expect(voice.currentTime).toBeCloseTo(11 + LEAD, 9)
  })

  // Each place set is kept until its instant is heard, and a suspended context's time stands
  // still: a scrub on a stopped deck while the mixer rests kept one more per mouse move, and the
  // playhead looked through all of them on every frame.
  it('keeps no more than the newest place of a stopped deck moved while the mixer rests', async () => {
    await make()
    voice.preservesPitch = false
    fake.ctx.state = 'suspended'
    for (let i = 0; i < 1000; i++) voice.currentTime = 500 - i * 0.25
    const seen: number[] = []
    const original = Array.prototype.findLastIndex
    const scan = vi.spyOn(Array.prototype, 'findLastIndex').mockImplementation(function (
      this: unknown[],
      ...args: Parameters<typeof original>
    ) {
      seen.push(this.length)
      return original.apply(this, args)
    })
    const shown = voice.soundingTime
    scan.mockRestore()

    expect(shown).toBeCloseTo(250.25, 9)
    expect(Math.max(...seen)).toBeLessThanOrEqual(2)
  })

  it('draws the old place running on until a jump is heard, and the new one from then', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(102)

    voice.currentTime = 50

    expect(voice.currentTime).toBe(50)
    expect(voice.soundingTime).toBeCloseTo(2 - LEAD, 9)
    await fake.ctx.advance(102 + LEAD / 2)
    expect(voice.soundingTime).toBeCloseTo(2 - LEAD / 2, 9)
    await fake.ctx.advance(103 + LEAD)
    expect(voice.soundingTime).toBeCloseTo(51, 9)
  })

  it('draws a paused deck running on until the pause is heard, then still, never stepping back', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(105)

    voice.pause()

    const stopped = voice.currentTime
    const drawn = [voice.soundingTime]
    for (const t of [105.1, 105 + LEAD, 106, 110]) {
      await fake.ctx.advance(t)
      drawn.push(voice.soundingTime)
    }
    expect(drawn.at(-1)).toBeCloseTo(stopped, 9)
    expect(drawn.every((d, i) => i === 0 || d >= drawn[i - 1])).toBe(true)
  })

  // PLAY and a pause a moment later, both inside one start lead: the stopped deck showed the
  // pause's place at once, fell back to the start when it was heard, and ran on to the pause.
  it('draws a deck started and paused inside one lead from its start, never ahead and back', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 10
    await voice.play()
    await fake.ctx.advance(100 + LEAD / 2)
    voice.pause()
    const stopped = voice.currentTime

    const drawn = [voice.soundingTime]
    for (const t of [100 + LEAD, 100 + (5 * LEAD) / 4, 100 + 2 * LEAD, 101 + 2 * LEAD]) {
      await fake.ctx.advance(t)
      drawn.push(voice.soundingTime)
    }
    expect(drawn[0]).toBe(10)
    expect(drawn.at(-1)).toBeCloseTo(stopped, 9)
    expect(drawn.every((d, i) => i === 0 || d >= drawn[i - 1])).toBe(true)
  })

  // Every reading in a task is of its first instant: a change made after the context moved on
  // in the task forgot the place still sounding at that instant, and the playhead jumped ahead
  // to the new one before it was heard.
  it('draws the place sounding at the task`s instant, though the context moved on before a change in it', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(102)
    voice.currentTime = 50
    await fake.ctx.advance(102 + LEAD - 0.01)

    const before = voice.soundingTime
    fake.ctx.currentTime = 102 + LEAD + 0.01
    voice.playbackRate = 1.02
    voice.tempo = 1.02

    expect(before).toBeCloseTo(2 - 0.01, 9)
    expect(voice.soundingTime).toBeCloseTo(before, 9)
  })

  // Drawn from the context's time the wave stepped by whole render callbacks and ran ahead of the
  // speakers; the output's timestamp says what is heard and moves evenly frame to frame.
  it('draws a playing deck where its output is heard, moving evenly between render callbacks', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 10
    await voice.play()
    await fake.ctx.advance(102)
    const stamp = { contextTime: 101.96, performanceTime: 7000 }
    Object.assign(fake.ctx, { getOutputTimestamp: () => stamp })
    const now = vi.spyOn(performance, 'now')

    now.mockReturnValue(7010)
    const first = voice.soundingTime
    await Promise.resolve()
    now.mockReturnValue(7026.7)
    const second = voice.soundingTime
    now.mockRestore()

    expect(first).toBeCloseTo(10 + 1.97 - LEAD, 9)
    expect(second - first).toBeCloseTo(0.0167, 9)
  })

  // A change made while the start is rendered but not yet heard must not drop the start from
  // what is drawn: the deck was then drawn before the place it started from, stepping back.
  it('never draws a deck before its start when a change follows it inside the output latency', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 10
    await voice.play()
    await fake.ctx.advance(100 + LEAD + 0.005)
    const stamp = { contextTime: fake.ctx.currentTime - 0.04, performanceTime: 7000 }
    Object.assign(fake.ctx, { getOutputTimestamp: () => stamp })
    const now = vi.spyOn(performance, 'now').mockReturnValue(7000)
    voice.playbackRate = 1.03
    const shown = voice.soundingTime
    now.mockRestore()
    expect(shown).toBeGreaterThanOrEqual(10)
  })

  it('draws a loop going round where it is heard', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 10
    voice.setLoop({ start: 10, end: 12 })
    await voice.play()
    await fake.ctx.advance(100 + LEAD + 5)
    expect(voice.soundingTime).toBeCloseTo(11, 9)
  })
})

describe('createDeckVoice: fades that meet', () => {
  // A jump or a pause landing inside the 20 ms swap crossfade cut the voice fading out from
  // wherever its fade had reached straight to silence: a click.
  it('fades the voice crossed out over a declick when a jump lands inside its crossfade', async () => {
    await make()
    voice.preservesPitch = true
    await voice.play()
    await fake.ctx.advance(101)
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await fake.ctx.advance(101.01)

    voice.currentTime = 50

    const at = 101.01 + LEAD
    expect(plainGain().gain.at(at - DECLICK_SEC)).toBeGreaterThan(0.3)
    expect(plainGain().gain.at(at - 1e-4)).toBeLessThan(0.05)
    expect(plainGain().gain.at(at)).toBe(0)
  })

  it('fades both voices out into a pause landing inside their crossfade', async () => {
    await make()
    voice.preservesPitch = true
    await voice.play()
    await fake.ctx.advance(101)
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await fake.ctx.advance(101.01)

    voice.pause()

    const at = 101.01 + LEAD
    for (const gain of [plainGain(), lockedGain()]) {
      expect(gain.gain.at(at - DECLICK_SEC)).toBeGreaterThan(0.3)
      expect(gain.gain.at(at - 1e-4)).toBeLessThan(0.05)
      expect(gain.gain.at(at)).toBe(0)
    }
  })

  // At 192 kHz four quanta are 2.7 ms, shorter than the declick: its fade began in audio
  // already rendered.
  it('never schedules a fade before the context`s time, at a high rate', async () => {
    await make(60, { ctxRate: 192_000, pcmRate: 192_000 })
    voice.preservesPitch = false
    const fadeTimes = () =>
      fake.gains.flatMap((g) => [
        ...g.gain.setValueAtTime.mock.calls.map(([, t]) => t),
        ...g.gain.cancelAndHoldAtTime.mock.calls.map(([t]) => t),
      ])
    await voice.play()
    expect(Math.min(...fadeTimes())).toBeGreaterThanOrEqual(100)
    await fake.ctx.advance(101)
    for (const g of fake.gains) {
      g.gain.setValueAtTime.mockClear()
      g.gain.cancelAndHoldAtTime.mockClear()
    }

    voice.currentTime = 30
    voice.pause()

    expect(Math.min(...fadeTimes())).toBeGreaterThanOrEqual(101)
  })

  // A task that moved the context on, though not past its start, leaves less ahead of the start
  // than a declick at a high rate: the fade is cut short rather than set in rendered audio.
  it('starts a fade at the context`s time when the task moved it on into the declick', async () => {
    await make(60, { ctxRate: 192_000, pcmRate: 192_000 })
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(101)
    expect(voice.currentTime).toBeGreaterThan(0)
    for (const g of fake.gains) g.gain.cancelAndHoldAtTime.mockClear()
    fake.ctx.currentTime = 101.0025

    voice.pause()

    expect(fake.sources[0].stopAt).toBeCloseTo(101 + LEAD_192, 12)
    const from = fake.gains.flatMap((g) => g.gain.cancelAndHoldAtTime.mock.calls.map(([t]) => t))
    expect(Math.min(...from)).toBeCloseTo(101.0025, 12)
  })
})

describe('createDeckVoice: a task slower than the lead', () => {
  afterEach(() => vi.restoreAllMocks())

  // Scheduled from the task's first reading after the context moved past it, the start would
  // land in rendered audio, a quantum late, unseen by the clock.
  it('starts from a fresh reading instead, and reads the deck from there', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await make()
    voice.preservesPitch = false
    voice.currentTime = 20
    expect(voice.currentTime).toBe(20)
    fake.ctx.currentTime = 100.4

    await voice.play()

    expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(100.4 + LEAD, 20)
    expect(voice.currentTime).toBe(20)
    expect(warn).toHaveBeenCalledOnce()
    await fake.ctx.advance(101.4 + LEAD)
    expect(voice.currentTime).toBeCloseTo(21 + LEAD, 9)
  })
})
