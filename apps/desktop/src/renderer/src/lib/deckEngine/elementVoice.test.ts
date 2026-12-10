// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startLeadSec } from './deckClock'
import type { DeckVoice } from './deckVoice'
import { createElementVoice } from './elementVoice'

// As Chromium's media element: no duration until its metadata is read, a seek reads back at
// once, it has ended while it stands at its end, `play()` then starts again from 0, and
// preservesPitch is on by default.
class FakeAudio {
  crossOrigin: string | null = null
  // The CORS mode the element had when it was given its source: set later, Web Audio hears
  // silence from it.
  corsAtSrc: string | null | undefined = undefined
  #src = ''
  get src(): string {
    return this.#src
  }
  set src(url: string) {
    this.corsAtSrc = this.crossOrigin
    this.#src = url
  }
  currentTime = 0
  #rate = 1
  // As WebIDL takes a double: a rate that is no number throws.
  get playbackRate(): number {
    return this.#rate
  }
  set playbackRate(rate: number) {
    if (!Number.isFinite(rate)) throw new TypeError('non-finite playbackRate')
    this.#rate = rate
  }
  preservesPitch = true
  paused = true
  duration = Number.NaN
  get ended(): boolean {
    return this.currentTime >= this.duration
  }
  onloadedmetadata: (() => void) | null = null
  onerror: (() => void) | null = null
  onended: (() => void) | null = null
  loads = 0
  // Where each play started: an element sounds from there at once.
  playedFrom: number[] = []
  play = vi.fn(async () => {
    if (this.ended) this.currentTime = 0
    this.playedFrom.push(this.currentTime)
    this.paused = false
  })
  pause = vi.fn(() => {
    this.paused = true
  })
  load = vi.fn(() => {
    this.loads++
  })
  removeAttribute = vi.fn((name: string) => {
    if (name === 'src') this.#src = ''
  })
  constructor() {
    elements.push(this)
  }
  meta(duration = 4_000): void {
    this.duration = duration
    this.onloadedmetadata?.()
  }
  // The track played to its end: the element stops itself, then says so.
  runOut(): void {
    this.currentTime = this.duration
    this.paused = true
    this.onended?.()
  }
}

let elements: FakeAudio[] = []
let frames = new Map<number, FrameRequestCallback>()
let nextFrame = 0
const frame = (): void => {
  const due = [...frames.values()]
  frames.clear()
  for (const cb of due) cb(0)
}

function fakeContext() {
  const sources: { el: unknown; disconnect: ReturnType<typeof vi.fn> }[] = []
  const ctx = {
    sampleRate: 44_100,
    baseLatency: 256 / 44_100,
    currentTime: 0,
    createMediaElementSource: vi.fn((el: unknown) => {
      const source = { el, connect: vi.fn(), disconnect: vi.fn() }
      sources.push(source)
      return source
    }),
  }
  return { ctx: ctx as unknown as AudioContext, sources }
}

const URL = 'surco://media/%2Fm%2Fset.wav'
// A playing element reads this far on, as every voice does.
const LEAD = startLeadSec(fakeContext().ctx)

async function ready(): Promise<{
  voice: DeckVoice
  el: FakeAudio
  sources: ReturnType<typeof fakeContext>['sources']
}> {
  const { ctx, sources } = fakeContext()
  const made = createElementVoice(ctx, URL)
  const el = elements[0]
  el.meta()
  return { voice: await made, el, sources }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

beforeEach(() => {
  elements = []
  frames = new Map()
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(++nextFrame, cb)
    return nextFrame
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createElementVoice: a track too long to hold in memory', () => {
  // Web Audio outputs silence for media it may not read: the CORS mode has to be there before
  // the source, and the deck's mixer channel takes the element through its own source node.
  it('streams the file with CORS set first, out through a media element source', async () => {
    const { voice, el, sources } = await ready()
    expect(el.corsAtSrc).toBe('anonymous')
    expect(el.src).toBe(URL)
    expect(sources).toHaveLength(1)
    expect(sources[0].el).toBe(elements[0])
    expect(voice.output).toBe(sources[0])
  })

  // A seek is only legal once the element knows its duration: the deck counts as loaded, and
  // runs the PLAY pressed meanwhile, only from then on.
  it('is ready only once the element has read its metadata', async () => {
    const { ctx } = fakeContext()
    let settled = false
    const made = createElementVoice(ctx, URL).then(() => {
      settled = true
    })
    await flush()
    expect(settled).toBe(false)
    elements[0].meta(3_600)
    await made
    expect(settled).toBe(true)
  })

  // An element that cannot open the file is a file gone or unreadable: the deck reports it,
  // and the element lets go of it so a conversion can rename it on Windows.
  it('fails when the element cannot read the file, and lets go of it', async () => {
    const { ctx } = fakeContext()
    const made = createElementVoice(ctx, URL)
    elements[0].onerror?.()
    await expect(made).rejects.toThrow()
    expect(elements[0].src).toBe('')
    expect(elements[0].loads).toBeGreaterThan(0)
  })

  // A deck that lets go of its file or takes another track while the element still opens
  // this one: nothing may keep the file open.
  it('lets go of the file when abandoned before it is ready', async () => {
    const { ctx } = fakeContext()
    const abandon = new AbortController()
    const made = createElementVoice(ctx, URL, abandon.signal)
    abandon.abort()
    await expect(made).rejects.toThrow()
    expect(elements[0].src).toBe('')
    expect(elements[0].loads).toBeGreaterThan(0)
  })

  // The element has no key lock the decks can trust, so it never holds the pitch: the tempo
  // moves the pitch with it, and a deck's key lock setting cannot turn it on.
  it('never holds the pitch, whatever the deck asks', async () => {
    const { voice, el } = await ready()
    expect(el.preservesPitch).toBe(false)
    expect(voice.preservesPitch).toBe(false)
    voice.preservesPitch = true
    expect(el.preservesPitch).toBe(false)
    expect(voice.preservesPitch).toBe(false)
  })

  // The hook drives every voice the same way: tempo, place, length and the transport are the
  // element's own.
  it('plays, pauses, moves and changes rate on the element', async () => {
    const { voice, el } = await ready()
    expect(voice.duration).toBe(4_000)
    expect(voice.paused).toBe(true)
    voice.playbackRate = 1.06
    expect(el.playbackRate).toBe(1.06)
    expect(voice.playbackRate).toBe(1.06)
    voice.currentTime = 1_234.5
    expect(el.currentTime).toBe(1_234.5)
    expect(voice.currentTime).toBe(1_234.5)
    await voice.play()
    expect(voice.paused).toBe(false)
    voice.pause()
    expect(el.pause).toHaveBeenCalled()
    expect(voice.paused).toBe(true)
  })

  // A grid with two beats on one instant gives sync a tempo of 0/0: the element threw on it,
  // every frame.
  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    'plays on at its rate when told to play at %s',
    async (bad) => {
      const { voice, el } = await ready()
      voice.playbackRate = 1.02
      await voice.play()
      expect(() => {
        voice.playbackRate = bad
      }).not.toThrow()
      expect(el.playbackRate).toBe(1.02)
    },
  )

  // Sync reads both decks at once and places one from the other: a memory voice reads where it
  // will be when a change made now is heard, and an element read where it is now would be held
  // a start lead off the other deck for good.
  it('reads a playing element where it will be one start lead on, as the memory voice reads', async () => {
    const { voice, el } = await ready()
    voice.playbackRate = 1.04
    voice.currentTime = 100
    expect(voice.currentTime).toBeCloseTo(100, 12)
    await voice.play()
    el.currentTime = 100.5
    expect(voice.currentTime).toBeCloseTo(100.5 + LEAD * 1.04, 12)
  })

  // The hook reads a deck and writes the reading back (a reload, a placement found aligned) and
  // places decks from readings taken a lead on: the element is put where it will be at the
  // value one lead on, so what is read is what was written.
  it.each([
    ['playing', true],
    ['stopped', false],
  ])('moves nothing when %s and given back its own reading', async (_state, playing) => {
    const { voice, el } = await ready()
    voice.playbackRate = 1.04
    voice.currentTime = 100
    if (playing) await voice.play()
    el.currentTime = 100.5
    const read = voice.currentTime

    voice.currentTime = read

    expect(el.currentTime).toBeCloseTo(100.5, 12)
    expect(voice.currentTime).toBeCloseTo(read, 12)
  })

  // A cue, a hot cue or a seek on a stopped element sounds from the cue itself: put a lead
  // before it, the deck played a beat's fraction of what comes before the cue, unfaded.
  it('starts a stopped element exactly at the place it was sent', async () => {
    const { voice, el } = await ready()
    voice.playbackRate = 1.06
    voice.currentTime = 1_234.5
    await voice.play()
    expect(el.playedFrom).toEqual([1_234.5])
  })

  it('places a playing element so it is where it was sent one lead on', async () => {
    const { voice, el } = await ready()
    voice.playbackRate = 1.04
    await voice.play()
    voice.currentTime = 50
    expect(el.currentTime).toBeCloseTo(50 - LEAD * 1.04, 12)
  })

  // The reading stepped back by a lead when the element stopped: a deck paused read a beat's
  // fraction behind where it had just been.
  // Stopped, the element stands where its reading said: PLAY then sounds from there, and the
  // reading, a lead on, runs on from it at once, as the element does.
  it('reads the same across a pause, standing where it was read, and runs on from there at PLAY', async () => {
    const { voice, el } = await ready()
    voice.playbackRate = 1.04
    await voice.play()
    el.currentTime = 100.5
    const playing = voice.currentTime
    voice.pause()
    expect(voice.currentTime).toBeCloseTo(playing, 12)
    expect(el.currentTime).toBeCloseTo(playing, 12)
    voice.pause()
    expect(el.currentTime).toBeCloseTo(playing, 12)
    await voice.play()
    expect(el.playedFrom.at(-1)).toBeCloseTo(playing, 12)
    expect(voice.currentTime).toBeCloseTo(playing + LEAD * 1.04, 12)
  })

  // Paused in the last start lead of the track, the element was moved on to where it was read,
  // at or past its end: it had ended, and the next PLAY started the track over from 0.
  it('stays short of the end when paused in its last start lead, and plays the end out at PLAY', async () => {
    const { voice, el } = await ready()
    await voice.play()
    el.currentTime = 4_000 - LEAD / 2
    voice.pause()

    expect(el.ended).toBe(false)
    expect(voice.paused).toBe(true)
    await voice.play()
    expect(el.playedFrom.at(-1)).toBeGreaterThanOrEqual(4_000 - LEAD / 2)
  })

  // A pause read past a loop's end stands where the loop has gone round to, as the reading does.
  it('stands inside the loop when paused as it goes round', async () => {
    const { voice, el } = await ready()
    voice.currentTime = 10
    await voice.play()
    voice.setLoop({ start: 10, end: 12 })
    el.currentTime = 12 - LEAD / 2
    voice.pause()

    expect(el.currentTime).toBeCloseTo(10 + LEAD / 2, 9)
    expect(voice.currentTime).toBeCloseTo(10 + LEAD / 2, 9)
  })

  // The memory voice takes the context's lead afresh on every reading: a pair of the two kinds
  // must never be read on two different leads.
  it('takes the start lead from the context on every reading', async () => {
    const { ctx } = fakeContext()
    const made = createElementVoice(ctx, URL)
    elements[0].meta()
    const voice = await made
    await voice.play()
    elements[0].currentTime = 50
    ;(ctx as unknown as { baseLatency: number }).baseLatency = 512 / 44_100
    expect(voice.currentTime).toBeCloseTo(50 + startLeadSec(ctx), 12)
    expect(startLeadSec(ctx)).toBeCloseTo(1024 / 44_100, 12)
  })

  it('draws the element where it sounds, the reading one lead behind', async () => {
    const { voice, el } = await ready()
    await voice.play()
    voice.setLoop({ start: 10, end: 12 })
    el.currentTime = 12.03
    expect(voice.soundingTime).toBeCloseTo(10.03, 9)
    el.currentTime = 11
    expect(voice.soundingTime).toBe(11)
  })

  // A set too long for memory plays from the element, whose time moves in steps of its audio
  // callbacks: drawn as read, the deck's wave shuddered as the editor's did.
  it('draws a playing element moving evenly from frame to frame while its time steps unevenly', async () => {
    const { voice, el } = await ready()
    await voice.play()
    const now = vi.spyOn(performance, 'now')
    const frame = 1000 / 60
    const shown: number[] = []
    for (let i = 0; i < 120; i++) {
      const at = 5000 + i * frame
      now.mockReturnValue(at)
      el.currentTime = 30 + Math.floor((i * frame) / 23.2) * 0.0232
      shown.push(voice.soundingTime)
    }
    now.mockRestore()
    const moves = shown.slice(60).map((s, i) => (s - shown[59 + i]) * 1000)
    for (const m of moves) expect(Math.abs(m - frame)).toBeLessThan(2)
  })

  // The memory voice draws what the speakers play, one output latency behind what goes into the
  // graph; the element's time is what goes in. Drawn as read, a pair of the two kinds lined up by
  // ear looked that far apart, and their beat counters turned at different moments.
  it('draws a playing element where its output is heard, as the memory voice does', async () => {
    const { ctx } = fakeContext()
    const made = createElementVoice(ctx, URL)
    elements[0].meta()
    const voice = await made
    await voice.play()
    Object.assign(ctx, {
      state: 'running',
      currentTime: 100,
      getOutputTimestamp: () => ({ contextTime: 99.96, performanceTime: 5000 }),
    })
    const now = vi.spyOn(performance, 'now').mockReturnValue(5000)
    elements[0].playbackRate = 1.05
    elements[0].currentTime = 30
    const shown = voice.soundingTime
    now.mockRestore()
    expect(shown).toBeCloseTo(30 - 0.04 * 1.05, 9)
  })

  it('draws a loop just gone round where it is heard, still near its end', async () => {
    const { ctx } = fakeContext()
    const made = createElementVoice(ctx, URL)
    elements[0].meta()
    const voice = await made
    await voice.play()
    voice.setLoop({ start: 10, end: 12 })
    Object.assign(ctx, {
      state: 'running',
      currentTime: 100,
      getOutputTimestamp: () => ({ contextTime: 99.96, performanceTime: 5000 }),
    })
    const now = vi.spyOn(performance, 'now').mockReturnValue(5000)
    elements[0].currentTime = 10.01
    const shown = voice.soundingTime
    now.mockRestore()
    expect(shown).toBeCloseTo(11.97, 9)
  })

  it('draws a short loop going round on its own place, not running past its end', async () => {
    const { voice, el } = await ready()
    await voice.play()
    voice.setLoop({ start: 10, end: 10.06 })
    const now = vi.spyOn(performance, 'now')
    for (let i = 0; i < 40; i++) {
      now.mockReturnValue(5000 + i * 16.7)
      el.currentTime = 10 + ((i * 0.0167) % 0.06)
      expect(voice.soundingTime).toBeLessThan(10.06)
      expect(voice.soundingTime).toBeGreaterThanOrEqual(10)
      for (const [k, f] of [...frames]) {
        frames.delete(k)
        f(0)
      }
    }
    now.mockRestore()
  })

  // The deck stops at the track's end, and PLAY then starts it over, as the memory voice does.
  it('tells the deck when the track ran out, and plays it again from the start', async () => {
    const { voice, el } = await ready()
    const ended = vi.fn()
    voice.onended = ended
    voice.currentTime = 3_999
    await voice.play()
    el.currentTime = 4_000
    el.runOut()
    expect(ended).toHaveBeenCalledTimes(1)
    await voice.play()
    expect(voice.currentTime).toBe(LEAD)
  })

  // The element cannot loop a region: the voice sends it back on the next frame, carrying the
  // overshoot so the loop never slips off the grid, and reads the place as already gone round,
  // as the memory voice does. Sync counts the rounds from that place falling back.
  it('goes round a loop on the next frame, carrying the overshoot', async () => {
    const { voice, el } = await ready()
    voice.currentTime = 10
    await voice.play()
    voice.setLoop({ start: 10, end: 12 })
    el.currentTime = 11.5
    frame()
    expect(el.currentTime).toBe(11.5)
    el.currentTime = 12.03
    expect(voice.currentTime).toBeCloseTo(10.03 + LEAD, 9)
    frame()
    expect(el.currentTime).toBeCloseTo(10.03, 9)
    expect(voice.currentTime).toBeCloseTo(10.03 + LEAD, 9)
    // A frame held back (a hidden window) still lands where the loop would be by now.
    el.currentTime = 16.5
    frame()
    expect(el.currentTime).toBeCloseTo(10.5, 9)
  })

  // A loop that runs into the track's end would let the element stop: it goes round instead,
  // as a CDJ's loop does, and the deck is never told the track ended.
  it('goes round a loop closed at the end of the track instead of ending', async () => {
    const { voice, el } = await ready()
    const ended = vi.fn()
    voice.onended = ended
    voice.currentTime = 3_996
    await voice.play()
    voice.setLoop({ start: 3_996, end: 4_000 })
    el.currentTime = 4_000
    el.runOut()
    expect(ended).not.toHaveBeenCalled()
    expect(el.currentTime).toBe(3_996)
    expect(voice.paused).toBe(false)
  })

  // A loop that is left, or a voice stopped or let go of, keeps no frame awake and never sends
  // the element back again.
  it.each([
    ['the loop is left', (voice: DeckVoice) => voice.setLoop(null)],
    ['the deck stops', (voice: DeckVoice) => voice.pause()],
    ['the voice is let go of', (voice: DeckVoice) => voice.dispose()],
  ])('stops watching the loop when %s', async (_when, end) => {
    const { voice } = await ready()
    voice.currentTime = 10
    await voice.play()
    voice.setLoop({ start: 10, end: 12 })
    expect(frames.size).toBe(1)
    end(voice)
    expect(frames.size).toBe(0)
  })

  it('plays on past the old loop once it is left', async () => {
    const { voice, el } = await ready()
    voice.currentTime = 10
    await voice.play()
    voice.setLoop({ start: 10, end: 12 })
    voice.setLoop(null)
    el.currentTime = 12.5
    expect(voice.currentTime).toBeCloseTo(12.5 + LEAD, 12)
    frame()
    expect(el.currentTime).toBe(12.5)
  })

  // A loop set on a stopped deck goes round once PLAY starts it.
  it('starts watching a loop set while stopped when the deck plays', async () => {
    const { voice, el } = await ready()
    voice.currentTime = 10
    voice.setLoop({ start: 10, end: 12 })
    expect(frames.size).toBe(0)
    await voice.play()
    el.currentTime = 12.2
    frame()
    expect(el.currentTime).toBeCloseTo(10.2, 9)
  })

  // Chromium does not pause on a read that fails mid-play (a NAS dropping out): the deck would
  // read as playing in silence. The voice tells the deck once, and keeps its place readable so
  // the deck reopens the file where it was.
  it('tells the deck once when the file fails while it plays, keeping its place', async () => {
    const { voice, el } = await ready()
    const failed = vi.fn()
    voice.onerror = failed
    voice.currentTime = 1_234
    await voice.play()
    el.onerror?.()
    el.onerror?.()
    expect(failed).toHaveBeenCalledOnce()
    expect(failed.mock.calls[0][0]).toBeInstanceOf(Error)
    expect(voice.currentTime).toBeCloseTo(1_234 + LEAD, 9)
  })

  // A voice let go of is the deck's choice: the element's empty-source error that follows is
  // no file gone.
  it('tells the deck nothing once it is let go of', async () => {
    const { voice, el } = await ready()
    const failed = vi.fn()
    voice.onerror = failed
    const onerror = el.onerror
    voice.dispose()
    el.onerror?.()
    onerror?.()
    expect(failed).not.toHaveBeenCalled()
  })

  // A pause landing while the loop's restart at the track's end is still pending makes the
  // element turn that play down: expected, and never an unhandled rejection in the renderer.
  it('lets a pause turn down the restart of a loop closed at the end', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const { voice, el } = await ready()
      voice.currentTime = 3_996
      await voice.play()
      voice.setLoop({ start: 3_996, end: 4_000 })
      el.play.mockImplementationOnce(() =>
        Promise.reject(new DOMException('interrupted by pause', 'AbortError')),
      )
      el.currentTime = 4_000
      el.runOut()
      voice.pause()
      await new Promise((done) => setTimeout(done, 0))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  // Only a pause turns the restart down on purpose: the element refusing it for any other
  // reason leaves the deck reading as playing in silence, as a read failing does.
  it('tells the deck when the restart of a loop closed at the end fails for another reason', async () => {
    const { voice, el } = await ready()
    const failed = vi.fn()
    voice.onerror = failed
    voice.currentTime = 3_996
    await voice.play()
    voice.setLoop({ start: 3_996, end: 4_000 })
    const refused = new DOMException('no supported source', 'NotSupportedError')
    el.play.mockImplementationOnce(() => Promise.reject(refused))
    el.currentTime = 4_000
    el.runOut()
    await flush()

    expect(failed).toHaveBeenCalledOnce()
    expect(String(failed.mock.calls[0][0])).toMatch(/no supported source/)
  })

  // On Windows an open file blocks a conversion's rename of it: a voice let go of closes the
  // file and leaves the mixer.
  it('lets go of the file and leaves the mixer when disposed', async () => {
    const { voice, el, sources } = await ready()
    await voice.play()
    const loads = el.loads
    voice.dispose()
    expect(el.paused).toBe(true)
    expect(el.removeAttribute).toHaveBeenCalledWith('src')
    expect(el.src).toBe('')
    expect(el.loads).toBe(loads + 1)
    expect(sources[0].disconnect).toHaveBeenCalled()
  })
})
