import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const holder = vi.hoisted(() => ({ stretch: null as unknown }))
vi.mock('./stretch', () => ({ createStretch: vi.fn(async () => holder.stretch) }))

import { type Change, fakeContext, fakeStretch, ramp } from '../../test/deckVoiceFakes'
import { startLeadSec } from './deckClock'
import { createDeckVoice, type DeckVoice } from './deckVoice'
import { LEAD_UP_SEC, WINDOW_SEC } from './stretchWindow'

// Every change reaches the audio this far after it is made.
const LEAD = startLeadSec(fakeContext(1000).ctx as unknown as BaseAudioContext)

let fake: ReturnType<typeof fakeContext>
let pcm: ReturnType<typeof ramp>
let stretch: ReturnType<typeof fakeStretch>
let voice: DeckVoice

const make = async (seconds = 600): Promise<DeckVoice> => {
  fake = fakeContext(1000)
  stretch = fakeStretch(1000)
  holder.stretch = stretch
  pcm = ramp(seconds, 1000)
  voice = await createDeckVoice(fake.ctx as unknown as AudioContext, pcm)
  return voice
}

const lastChange = (): Change => stretch.schedule.mock.calls.at(-1)?.[0] ?? {}
const trackSecAt = (bufferSec: number): number => stretch.sampleAt(bufferSec) / 1000

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  voice?.dispose()
  vi.useRealTimers()
})

describe('createDeckVoice: the stretcher window', () => {
  // A jump outside the window holds only its first seconds until the deck plays on.
  const heldAround = (
    pos: number,
    { behind, ahead }: { behind: number; ahead: number } = WINDOW_SEC,
  ) => {
    const first = Math.max(0, pos - behind)
    const last = Math.min(600, pos + ahead) - 0.001
    const input = lastChange().input ?? 0
    const offset = (sec: number) => input + (sec - voice.currentTime) / 1
    expect(trackSecAt(offset(first))).toBeCloseTo(first, 2)
    expect(trackSecAt(offset(last))).toBeCloseTo(last, 2)
  }

  it('holds only a window around the playhead of a 600 s track, played and jumped across', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()
    voice.playbackRate = 1
    voice.tempo = 1
    voice.playbackRate = 1.03
    voice.tempo = 1.03

    const jumpInPlace = () => {
      const at = voice.currentTime
      voice.currentTime = at
      heldAround(at)
    }
    let now = 100
    // A jump outside the window keeps the old one until it is heard: two start leads at this
    // context's 1000 Hz are a second.
    const heard = async () => {
      now += 2
      await fake.ctx.advance(now)
      vi.advanceTimersByTime(2000)
      expect(stretch.heldSec()).toBeLessThanOrEqual(40)
    }
    const play = async (seconds: number) => {
      for (let i = 0; i < seconds * 2; i++) {
        now += 0.5
        await fake.ctx.advance(now)
        vi.advanceTimersByTime(500)
        expect(stretch.heldSec()).toBeLessThanOrEqual(40)
      }
    }

    await play(100)
    jumpInPlace()

    voice.currentTime = 400
    heldAround(400, { behind: 0, ahead: WINDOW_SEC.jump })
    await heard()
    await play(20)
    jumpInPlace()

    voice.currentTime = 3
    heldAround(3, { behind: 0, ahead: WINDOW_SEC.jump })
    await heard()

    voice.currentTime = 590
    heldAround(590, { behind: 0, ahead: WINDOW_SEC.jump })
    await heard()
  })

  // The worklet lets go of whole buffers only: a window whose chunks do not start on the second it
  // trims to keeps most of a chunk more than it needs, for as long as the deck plays on.
  it('trims a window a jump started to whole chunks, as the first, holding no more than its seconds and one chunk', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()
    let now = 100
    const play = async (seconds: number) => {
      for (let i = 0; i < seconds * 10; i++) {
        now += 0.1
        await fake.ctx.advance(now)
        vi.advanceTimersByTime(100)
      }
    }
    await play(40)
    voice.currentTime = 400
    await play(10)

    let most = 0
    for (let i = 0; i < 400; i++) {
      await play(0.1)
      most = Math.max(most, stretch.heldSec())
    }
    expect(most).toBeLessThanOrEqual(WINDOW_SEC.behind + WINDOW_SEC.ahead + 1)
  })

  // The stretcher plays what was set before the jump until the jump's instant, a start lead on: its
  // window was dropped at once, and for those milliseconds the old place was read from the new
  // window's audio.
  it('keeps the sound in force readable until a jump outside the window is heard, then lets it go', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 100
    await voice.play()
    await fake.ctx.advance(102)
    const playing = lastChange()
    const inputAt = (t: number) => (playing.input ?? 0) + (t - (playing.output ?? 0)) * 1.03

    voice.currentTime = 400
    const jump = lastChange()

    expect(trackSecAt(inputAt((jump.output ?? 0) - 0.001))).toBeCloseTo(
      100 + (102 + LEAD - 0.001 - (100 + LEAD)) * 1.03,
      2,
    )
    expect(trackSecAt(jump.input ?? -1)).toBeCloseTo(400, 6)
    await fake.ctx.advance(104)
    vi.advanceTimersByTime(2000)
    expect(stretch.heldSec()).toBeLessThanOrEqual(40)
  })

  // Dragging across the overview strip jumps on every mouse move, a few milliseconds apart: each
  // window was kept until the latest jump was heard, so none was let go while the drag lasted
  // and every move added 35 s of audio, about a gigabyte a second of fast scrubbing.
  it('keeps each window a scrub left behind until the jump after it is heard, and no more', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 590
    await voice.play()
    let now = 101
    await fake.ctx.advance(now)
    const inputAt = (c: Change, t: number) => (c.input ?? 0) + (t - (c.output ?? 0)) * 1.03
    const startOf = (c: Change) => trackSecAt(c.input ?? -1)
    // Closer together than two start leads, each far outside the window before it.
    const step = (2 * LEAD) / 3
    for (let jump = 1; jump <= 50; jump++) {
      const before = lastChange()
      const was = startOf(before)
      voice.currentTime = 590 - 10 * jump
      const after = lastChange()
      const t = (after.output ?? 0) - 0.001
      expect(trackSecAt(inputAt(before, t))).toBeCloseTo(was + (t - (before.output ?? 0)) * 1.03, 2)
      expect(stretch.heldSec()).toBeLessThanOrEqual(5 * (WINDOW_SEC.ahead + WINDOW_SEC.behind + 1))
      now += step
      await fake.ctx.advance(now)
    }
  })

  // A drag on the overview moves the mouse every few milliseconds. With Chromium's 256-frame
  // callback at 44.1 kHz, the windows still sounding are those of the jumps of the last two
  // start leads: six at 4 ms apart, each the few seconds a jump holds, never more however long
  // the drag.
  it('holds the windows of a scrub at 4 ms a move to those of its last two start leads', async () => {
    await make(600)
    Object.assign(fake.ctx, { baseLatency: 256 / 44_100 })
    const lead = startLeadSec(fake.ctx as unknown as BaseAudioContext)
    const spacing = 0.004
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 590
    await voice.play()
    let now = 101
    await fake.ctx.advance(now)
    let most = 0
    for (let jump = 1; jump <= 50; jump++) {
      voice.currentTime = 590 - 10 * jump
      most = Math.max(most, stretch.heldSec())
      now += spacing
      await fake.ctx.advance(now)
    }
    const window = WINDOW_SEC.jump + LEAD_UP_SEC + 1
    expect(most).toBeLessThanOrEqual((Math.ceil((2 * lead) / spacing) + 1) * window)
    expect(most).toBeGreaterThan(window)
  })

  // A playing deck's refill comes once a second, at whatever phase PLAY set: a block of the
  // main thread right after a jump left the stretcher only the jump's 4 s to play from.
  it('fills the window ahead a moment after a jump on a playing deck, without waiting for the refill', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()
    vi.advanceTimersByTime(1000)

    voice.currentTime = 400
    vi.advanceTimersByTime(150)

    expect(stretch.furthestHeld() / 1000).toBeGreaterThan(400 + WINDOW_SEC.ahead - 1)
  })

  // A deck let go of right after a jump hands nothing more to a stretcher already disposed.
  it('feeds nothing once disposed, a moment after a jump', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.currentTime = 400
    const fed = stretch.fedSec()

    voice.dispose()
    vi.advanceTimersByTime(150)

    expect(stretch.fedSec()).toBe(fed)
  })

  // The moment is counted from the last jump: a scrub's moves, 10 ms apart, are each fed only
  // what they sound.
  it('still feeds a scrub of moves 10 ms apart only the seconds each sounds', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 270
    await voice.play()
    const before = stretch.fedSec()
    const moves = 120
    for (let move = 1; move <= moves; move++) {
      voice.currentTime = 270 - (210 * move) / moves
      vi.advanceTimersByTime(10)
    }

    expect((stretch.fedSec() - before) / moves).toBeLessThan(WINDOW_SEC.jump + 1)
  })

  // A stopped deck has no refill timer: what a jump left it is all the stretcher has to play
  // from until PLAY fills the window.
  it('fills the window ahead at PLAY on a stopped deck a jump left with its first seconds', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 400
    expect(stretch.furthestHeld() / 1000).toBeLessThan(400 + WINDOW_SEC.jump + 1)

    await voice.play()

    expect(stretch.furthestHeld() / 1000).toBeGreaterThan(400 + WINDOW_SEC.ahead - 1)
  })

  // Every mouse move of a scrub is a jump. Fed a whole window each, a two-second drag copied
  // over a gigabyte that the renderer kept long after it let go of it.
  it('feeds a scrub only the few seconds each move sounds, and the rest once the deck plays on', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 270
    await voice.play()
    let now = 101
    await fake.ctx.advance(now)
    const before = stretch.fedSec()
    const moves = 120
    for (let move = 1; move <= moves; move++) {
      voice.currentTime = 270 - (210 * move) / moves
      now += 0.017
      await fake.ctx.advance(now)
    }

    expect((stretch.fedSec() - before) / moves).toBeLessThan(WINDOW_SEC.jump + 1)
    await fake.ctx.advance(now + 2)
    vi.advanceTimersByTime(1000)
    expect(stretch.furthestHeld() / 1000).toBeGreaterThan(voice.currentTime + WINDOW_SEC.ahead - 1)
  })

  // The trim of a window held to the track's end falls off the chunks it counts by: it let go of
  // the window still sounding before a jump out of the track's last half minute was heard.
  it('keeps the window still sounding through the trim, for a jump out of the last half minute', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 580.4
    await voice.play()
    await fake.ctx.advance(101)
    const playing = lastChange()
    const inputAt = (t: number) => (playing.input ?? 0) + (t - (playing.output ?? 0)) * 1.03
    const was = trackSecAt(playing.input ?? -1)

    voice.currentTime = 100.3
    const jump = lastChange()
    const t = (jump.output ?? 0) - 0.001
    for (let ms = 0; ms < 2 * LEAD * 1000 - 50; ms += 50) {
      await fake.ctx.advance(101 + ms / 1000)
      vi.advanceTimersByTime(1000)
      expect(trackSecAt(inputAt(t))).toBeCloseTo(was + (t - (playing.output ?? 0)) * 1.03, 2)
    }
  })

  // A pause fades the stretcher out into its stop, a start lead on: a jump made in that time
  // let go of the window the fade still reads.
  it('keeps the window a pause is fading out of until the fade is heard', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 100
    await voice.play()
    await fake.ctx.advance(102)
    const playing = lastChange()
    const inputAt = (t: number) => (playing.input ?? 0) + (t - (playing.output ?? 0)) * 1.03
    const was = trackSecAt(playing.input ?? -1)

    voice.pause()
    const stop = lastChange()
    voice.currentTime = 400
    const t = (stop.output ?? 0) - 0.001
    expect(trackSecAt(inputAt(t))).toBeCloseTo(was + (t - (playing.output ?? 0)) * 1.03, 2)
  })

  // A stopped deck refills on no timer: the window a jump left behind stayed until the next
  // PLAY, 35 s of audio for every far jump the DJ made with the deck stopped.
  it('lets go of the window a jump on a stopped deck left behind once the jump is heard', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 100
    await voice.play()
    await fake.ctx.advance(102)
    voice.pause()
    await fake.ctx.advance(104)

    voice.currentTime = 400
    expect(stretch.heldSec()).toBeGreaterThan(WINDOW_SEC.jump + 1)
    await fake.ctx.advance(106)
    vi.advanceTimersByTime(2000)

    // The new window from its lead-up, filled a moment after the jump, and nothing of the old.
    expect(stretch.heldSec()).toBeLessThanOrEqual(WINDOW_SEC.ahead + 1)
    expect(trackSecAt(stretch.dropBuffers.mock.calls.at(-1)?.[0] ?? -1)).toBeCloseTo(
      400 - LEAD_UP_SEC,
      6,
    )
  })

  // The mixer suspends its context 3 s after nothing plays, and a fresh one rests too: its time
  // stands still, so the instant a window is let go of never came, and a scrub on the stopped
  // deck kept every window it left behind (170 MB over 120 moves), forward moves too, as the
  // front of the window is not trimmed while an old one waits.
  it('lets go of every window a scrub on a stopped deck leaves behind while the mixer rests', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    fake.ctx.state = 'suspended'
    const window = WINDOW_SEC.ahead + WINDOW_SEC.behind + 1
    let most = 0
    const move = (to: number) => {
      voice.currentTime = to
      vi.advanceTimersByTime(200)
      most = Math.max(most, stretch.heldSec())
    }

    for (let i = 1; i <= 120; i++) move(590 - 4 * i)
    for (let i = 1; i <= 120; i++) move(110 + 4 * i)

    expect(most).toBeLessThanOrEqual(window)
    expect(stretch.heldSec()).toBeGreaterThan(WINDOW_SEC.jump)
  })

  // Going round, nothing past the loop's end is read: the window grew on with the playhead
  // anyway, up to the loop's length over its 35 s.
  it("holds nothing past a loop's end while it goes round", async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.setLoop({ start: 100, end: 116 })
    voice.currentTime = 100
    await voice.play()

    let now = 100
    for (let i = 0; i < 120; i++) {
      now += 0.5
      await fake.ctx.advance(now)
      vi.advanceTimersByTime(500)
      expect(stretch.furthestHeld()).toBeLessThan(116 * 1000)
    }
  })

  it('keeps a long loop whole in the window, so going round never needs audio it dropped', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    voice.currentTime = 100
    await voice.play()
    voice.setLoop({ start: 100, end: 116 })
    const resets = () => stretch.dropBuffers.mock.calls.filter((c) => c[0] === undefined).length
    const before = resets()

    let now = 100
    for (let i = 0; i < 120; i++) {
      now += 0.5
      await fake.ctx.advance(now)
      vi.advanceTimersByTime(500)
      expect(stretch.sampleAt(lastChange().loopStart ?? -1)).toBe(100_000)
    }
    expect(resets()).toBe(before)
  })
})

describe('createDeckVoice: the stretcher`s chunks', () => {
  // The stretcher takes its chunks over, detaching them: a chunk cut as a view of the decoded
  // track would take the whole track with it.
  it('feeds chunks of their own, leaving the decoded track whole and playable', async () => {
    await make(10)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.tempo = 1.03
    await voice.play()

    expect(stretch.addBuffers).toHaveBeenCalled()
    expect(pcm.buffer.getChannelData(0)).toHaveLength(10_000)
    expect(pcm.buffer.getChannelData(1)[9_999]).toBe(9_999)
    expect(stretch.sampleAt(7)).toBe(7_000)
  })
})
