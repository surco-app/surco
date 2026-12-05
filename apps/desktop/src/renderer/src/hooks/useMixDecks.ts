import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HOT_KINDS } from '../../../shared/cueRules'
import { mediaUrl } from '../../../shared/media'
import type { CollectionTrack, TrackCueRow } from '../../../shared/types'
import { holdForAudition, stopAuditionsOf } from '../lib/auditionHolds'
import { beatAt, candidateAt, dropsOf, mixPlan, quantizeTo } from '../lib/mixTest'

export type RunUpBars = 32 | 16 | 8
export type Which = 'a' | 'b'

// The same tolerance as the declick A/B: a beat slipped by more than this is heard as two
// kicks, and re-seeking more often than this would stutter deck B.
const MAX_DRIFT_SEC = 0.02
const MEMORY = 0
// A quantized jump lands up to half a beat from the CALL it was aimed at, so a CALL nearer
// than this is the one the deck is on: stepping from it has to reach the one beyond.
const ON_CALL_BEATS = 0.6

type Beat = { ms: number; beat: number; bpm?: number }

interface DeckInfo {
  track: CollectionTrack
  cues: TrackCueRow[]
  grid: Beat[]
  durationMs: number
  bpm?: number
  // Program ms of the CALLs no hot cue sits on, where a DJ marks the track breaking.
  drops: number[]
}

export interface MixDeckControls {
  track: CollectionTrack | undefined
  playing: boolean
  cues: TrackCueRow[]
  grid: Beat[]
  durationMs: number
  bpm: number | undefined
  drops: number[]
  rate: number
  play: () => void
  pause: () => void
  toggle: () => void
  // Track ms on the program clock, as the cues are.
  seek: (ms: number) => void
  cue: () => void
  jumpCall: (step: 1 | -1) => void
  // 0 is hot cue A.
  jumpHot: (letter: number) => void
  // Read every frame by the view, so not React state.
  position: () => number
}

export interface MixDecks {
  a: MixDeckControls
  b: MixDeckControls
  // Deck B's track while it plays: the row whose ▶ shows as playing.
  playingId: string | null
  // Without a candidate only the editor track is opened.
  load: (candidate?: CollectionTrack) => void
  mix: (candidate: CollectionTrack) => void
  // Either deck playing: the full-screen play shows pause.
  playing: boolean
  // The full-screen play: both decks together, from where the DJ placed them, or lined up on
  // their first drops when neither was moved.
  toggle: () => void
  bars: RunUpBars
  setBars: (bars: RunUpBars) => void
  quantize: boolean
  setQuantize: (on: boolean) => void
  sync: boolean
  setSync: (on: boolean) => void
  keyLock: boolean
  setKeyLock: (on: boolean) => void
  fade: number
  setFade: (fade: number) => void
}

interface Deck {
  which: Which
  // Known before its cues are read, so a deck on its way is told apart from another track.
  contentId: string
  path: string
  closed: boolean
  info: DeckInfo | null
  leadMs: number
  el: HTMLAudioElement | null
  loaded: boolean
  released: boolean
  // Element seconds the element is put back at whenever it (re)loads.
  at: number
  // Program ms CUE takes the deck back to.
  cueMs: number
  // Moved by the DJ or by a line-up since it opened: the pair's play keeps it there.
  placed: boolean
  queue: (() => void)[]
  unhold: () => void
}

// A mixer's crossfader: both full in the middle, each end silences the other deck.
const volumes = (fade: number): [number, number] => [
  Math.min(1, 2 * (1 - fade)),
  Math.min(1, 2 * fade),
]

const syncRate = (sync: boolean, a?: number, b?: number): number => (sync && a && b ? a / b : 1)

const positionOf = (deck: Deck): number =>
  (deck.el && !deck.released ? deck.el.currentTime : deck.at) * 1000 + deck.leadMs

const live = (deck: Deck): boolean => !deck.closed

const rolling = (deck: Deck | null): boolean => !!deck?.el && !deck.el.paused

const pinning = (decks: Record<Which, Deck | null>, sync: boolean): boolean => {
  const { a, b } = decks
  return sync && !!a?.loaded && !!b?.loaded && rolling(a) && rolling(b)
}

const NO_DECK = { cues: [], grid: [], durationMs: 0, bpm: undefined, drops: [] }

// Two decks the way a DJ tries a mix on a pair of CDJs: deck A holds the editor track, deck
// B a candidate, each played, stopped and moved on its own, with quantize keeping jumps on
// the groove and sync holding B at A's tempo and beat. mix() is the shortcut the rows' ▶
// takes: both cued the same bars before their drops, so they break together.
export function useMixDecks(seed: CollectionTrack | undefined, onStart: () => void): MixDecks {
  const [info, setInfo] = useState<Record<Which, DeckInfo | null>>({ a: null, b: null })
  const [playing, setPlaying] = useState<Record<Which, boolean>>({ a: false, b: false })
  const [bars, setBarsState] = useState<RunUpBars>(16)
  const [quantize, setQuantizeState] = useState(true)
  const [sync, setSyncState] = useState(true)
  const [keyLock, setKeyLockState] = useState(true)
  const [fade, setFadeState] = useState(0.5)
  // The drop of each deck the last mix lined up.
  const settings = useRef({ bars, dropIndex: { a: 0, b: 0 }, quantize, sync, keyLock, fade })
  const decks = useRef<Record<Which, Deck | null>>({ a: null, b: null })
  const seedRef = useRef(seed)
  seedRef.current = seed
  const onStartRef = useRef(onStart)
  onStartRef.current = onStart
  // A's and B's element times when the DJ last placed one against the other: sync corrects
  // drift from this offset, never the offset itself.
  const anchor = useRef<{ a: number; b: number } | null>(null)
  const frame = useRef<number | null>(null)

  const mark = useCallback((which: Which, on: boolean) => {
    setPlaying((p) => (p[which] === on ? p : { ...p, [which]: on }))
  }, [])

  const applySettings = useCallback(() => {
    const { a, b } = decks.current
    const [volA, volB] = volumes(settings.current.fade)
    if (a?.el) a.el.volume = volA
    if (b?.el) {
      b.el.volume = volB
      b.el.playbackRate = syncRate(settings.current.sync, a?.info?.bpm, b.info?.bpm)
      b.el.preservesPitch = settings.current.keyLock
    }
  }, [])

  const setAnchor = useCallback(() => {
    const { a, b } = decks.current
    anchor.current = a?.el && b?.el ? { a: a.el.currentTime, b: b.el.currentTime } : null
  }, [])

  // Runs only while both decks play with sync: started by whatever makes that true, and
  // falling out on the first frame it is not, so an idle mix keeps no frame loop awake.
  const kick = useCallback(() => {
    const run = (): void => {
      const { a, b } = decks.current
      if (!pinning(decks.current, settings.current.sync) || !a?.el || !b?.el || !anchor.current) {
        frame.current = null
        return
      }
      const expected = candidateAt(
        { startA: anchor.current.a, startB: anchor.current.b, rate: b.el.playbackRate },
        a.el.currentTime,
      )
      if (Math.abs(b.el.currentTime - expected) > MAX_DRIFT_SEC) b.el.currentTime = expected
      frame.current = requestAnimationFrame(run)
    }
    if (frame.current === null && pinning(decks.current, settings.current.sync))
      frame.current = requestAnimationFrame(run)
  }, [])

  const stopFrames = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
  }, [])

  const halt = useCallback(
    (deck: Deck) => {
      deck.el?.pause()
      stopFrames()
      if (live(deck)) mark(deck.which, false)
    },
    [mark, stopFrames],
  )

  // On Windows an open element blocks a conversion's rename of its file, paused or not. The
  // deck keeps its place and opens the file again the next time it is used.
  const letGo = useCallback(
    (deck: Deck) => {
      halt(deck)
      if (!deck.el || deck.released) return
      deck.at = deck.el.currentTime
      deck.released = true
      deck.loaded = false
      deck.el.removeAttribute('src')
      deck.el.load()
    },
    [halt],
  )

  const close = useCallback(
    (which: Which) => {
      const deck = decks.current[which]
      if (!deck) return
      decks.current[which] = null
      deck.closed = true
      deck.unhold()
      if (deck.el) {
        deck.el.pause()
        deck.el.removeAttribute('src')
        deck.el.load()
      }
      anchor.current = null
      stopFrames()
      setInfo((i) => ({ ...i, [which]: null }))
      mark(which, false)
    },
    [mark, stopFrames],
  )

  const open = useCallback(
    (which: Which, track: CollectionTrack): Deck | null => {
      const path = track.path
      if (!path) return null
      const deck: Deck = {
        which,
        contentId: track.contentId,
        path,
        closed: false,
        info: null,
        leadMs: 0,
        el: null,
        loaded: false,
        released: false,
        at: 0,
        cueMs: 0,
        placed: false,
        queue: [],
        unhold: () => {},
      }
      decks.current[which] = deck
      void Promise.all([
        window.api.cues.trackCues(track.contentId),
        window.api.cues.auditionLead(track.contentId),
      ]).then(([read, leadMs]) => {
        if (!live(deck)) return
        const grid = read?.grid ?? []
        const cues = read?.cues ?? []
        const deckInfo: DeckInfo = {
          track,
          cues,
          grid,
          durationMs: read?.durationMs ?? 0,
          bpm: grid.find((b) => b.bpm)?.bpm ?? track.bpm,
          drops: dropsOf(cues),
        }
        deck.info = deckInfo
        deck.leadMs = leadMs
        const el = new Audio(mediaUrl(path))
        deck.el = el
        el.onloadedmetadata = () => {
          if (!live(deck)) return
          // A seek is only legal once the element knows its duration, hence here.
          el.currentTime = deck.at
          deck.loaded = true
          for (const run of deck.queue.splice(0)) run()
        }
        el.onended = () => halt(deck)
        el.onerror = () => letGo(deck)
        deck.unhold = holdForAudition(path, () => letGo(deck))
        applySettings()
        setInfo((i) => ({ ...i, [which]: deckInfo }))
      })
      return deck
    },
    [applySettings, halt, letGo],
  )

  // Runs `fn` once the deck's element can be seeked and played, reopening a file a
  // conversion made it let go of.
  const whenReady = useCallback((deck: Deck, fn: (el: HTMLAudioElement) => void) => {
    const go = (): void => {
      if (live(deck) && deck.el) fn(deck.el)
    }
    if (deck.released && deck.el) {
      deck.released = false
      deck.el.src = mediaUrl(deck.path)
    }
    if (deck.loaded) go()
    else deck.queue.push(go)
  }, [])

  const deckOf = useCallback(
    (which: Which): Deck | null => {
      const deck = decks.current[which]
      if (deck || which === 'b' || !seedRef.current) return deck
      return open('a', seedRef.current)
    },
    [open],
  )

  const start = useCallback(
    (deck: Deck) => {
      whenReady(deck, (el) => {
        // Its own hold would stop it: the hold is taken again once the others are stopped.
        deck.unhold()
        stopAuditionsOf(deck.path)
        deck.unhold = holdForAudition(deck.path, () => letGo(deck))
        onStartRef.current()
        void el
          .play()
          .then(() => {
            if (!live(deck) || el.paused) return
            mark(deck.which, true)
            kick()
          })
          .catch(() => halt(deck))
        setAnchor()
        kick()
      })
    },
    [whenReady, letGo, mark, kick, halt, setAnchor],
  )

  const place = useCallback((deck: Deck, ms: number) => {
    if (!deck.el) return
    deck.el.currentTime = Math.max(0, ms - deck.leadMs) / 1000
    deck.placed = true
    if (deck.el.paused) deck.cueMs = ms
  }, [])

  const quantized = useCallback((deck: Deck, ms: number): number => {
    const beats = deck.info?.grid.map((b) => b.ms) ?? []
    if (!settings.current.quantize || beats.length < 2) return ms
    const other = decks.current[deck.which === 'a' ? 'b' : 'a']
    const otherBeats = other?.info?.grid.map((b) => b.ms) ?? []
    let phase = 0
    if (other?.el && other.loaded && !other.el.paused && otherBeats.length >= 2) {
      const at = beatAt(otherBeats, positionOf(other))
      phase = at - Math.floor(at)
    }
    return quantizeTo(beats, ms, phase)
  }, [])

  const seek = useCallback(
    (which: Which, ms: number) => {
      const deck = deckOf(which)
      if (!deck) return
      whenReady(deck, () => {
        place(deck, quantized(deck, ms))
        setAnchor()
      })
    },
    [deckOf, whenReady, place, quantized, setAnchor],
  )

  const play = useCallback(
    (which: Which) => {
      const deck = deckOf(which)
      if (deck) start(deck)
    },
    [deckOf, start],
  )

  const pause = useCallback(
    (which: Which) => {
      const deck = decks.current[which]
      if (deck) halt(deck)
    },
    [halt],
  )

  const toggle = useCallback(
    (which: Which) => {
      const deck = decks.current[which]
      if (deck?.el && !deck.el.paused) halt(deck)
      else play(which)
    },
    [halt, play],
  )

  // A CDJ's CUE, kept to its simplest: back to where the deck was last placed while
  // stopped, and stopped there.
  const cue = useCallback(
    (which: Which) => {
      const deck = decks.current[which]
      if (!deck) return
      whenReady(deck, () => {
        halt(deck)
        place(deck, deck.cueMs)
      })
    },
    [whenReady, halt, place],
  )

  const jumpCall = useCallback(
    (which: Which, step: 1 | -1) => {
      const deck = deckOf(which)
      if (!deck) return
      whenReady(deck, () => {
        const calls = (deck.info?.cues ?? [])
          .filter((c) => c.kind === MEMORY)
          .map((c) => c.ms)
          .sort((x, y) => x - y)
        const near = (ON_CALL_BEATS * 60_000) / (deck.info?.bpm || 120)
        const at = positionOf(deck)
        const to =
          step > 0 ? calls.find((c) => c > at + near) : calls.filter((c) => c < at - near).at(-1)
        if (to !== undefined) seek(which, to)
      })
    },
    [deckOf, whenReady, seek],
  )

  const jumpHot = useCallback(
    (which: Which, letter: number) => {
      const deck = deckOf(which)
      if (!deck) return
      whenReady(deck, () => {
        const hot = deck.info?.cues.find((c) => c.kind === HOT_KINDS[letter])
        if (hot) seek(which, hot.ms)
      })
    },
    [deckOf, whenReady, seek],
  )

  // Cues both decks the run-up before the drops chosen, so the two break on the same beat.
  const lineUp = useCallback(
    (andPlay: boolean): boolean => {
      const { a, b } = decks.current
      if (!a?.el || !b?.el || !a.info || !b.info) return false
      const index = settings.current.dropIndex
      const dropA = a.info.drops[index.a]
      const dropB = b.info.drops[index.b]
      if (dropA === undefined || dropB === undefined) return false
      // Without sync B keeps its own tempo: its run-up lasts as many seconds as A's.
      const plan = mixPlan(
        { dropMs: dropA, bpm: a.info.bpm, leadMs: a.leadMs },
        {
          dropMs: dropB,
          bpm: settings.current.sync ? b.info.bpm : a.info.bpm,
          leadMs: b.leadMs,
        },
        settings.current.bars,
      )
      a.el.currentTime = plan.startA
      b.el.currentTime = plan.startB
      a.cueMs = positionOf(a)
      b.cueMs = positionOf(b)
      a.placed = true
      b.placed = true
      setAnchor()
      if (andPlay) {
        start(a)
        start(b)
      }
      return true
    },
    [setAnchor, start],
  )

  const pickDrops = useCallback((index: Record<Which, number>) => {
    settings.current.dropIndex = index
  }, [])

  const load = useCallback(
    (candidate: CollectionTrack | undefined): Deck | null => {
      deckOf('a')
      if (!candidate) return null
      const current = decks.current.b
      if (current?.contentId === candidate.contentId) return current
      close('b')
      return open('b', candidate)
    },
    [deckOf, close, open],
  )

  const mix = useCallback(
    (candidate: CollectionTrack) => {
      const current = decks.current.b
      if (
        current?.el &&
        !current.el.paused &&
        current.info?.track.contentId === candidate.contentId
      ) {
        pause('a')
        pause('b')
        return
      }
      const a = deckOf('a')
      if (!a) return
      const aRolling = a.loaded && !!a.el && !a.el.paused
      const b = load(candidate)
      if (!b) return
      whenReady(a, () =>
        whenReady(b, () => {
          if (!a.info || !b.info || !a.el || !b.el) return
          if (a.info.drops.length === 0 || b.info.drops.length === 0) {
            halt(a)
            place(b, 0)
            start(b)
            return
          }
          // The editor track keeps playing under a candidate swapped in mid-run: B comes in
          // where it would be had it started with A, against the drop A is heading to.
          if (aRolling && !a.el.paused) {
            const at = positionOf(a)
            const ahead = a.info.drops.findIndex((d) => d >= at)
            const indexA = ahead >= 0 ? ahead : a.info.drops.length - 1
            pickDrops({ a: indexA, b: 0 })
            const plan = mixPlan(
              { dropMs: a.info.drops[indexA], bpm: a.info.bpm, leadMs: a.leadMs },
              {
                dropMs: b.info.drops[0],
                bpm: settings.current.sync ? b.info.bpm : a.info.bpm,
                leadMs: b.leadMs,
              },
              0,
            )
            b.el.currentTime = candidateAt(plan, a.el.currentTime)
            start(b)
            return
          }
          pickDrops({ a: 0, b: 0 })
          lineUp(true)
        }),
      )
    },
    [deckOf, load, whenReady, halt, place, start, pickDrops, lineUp, pause],
  )

  const togglePair = useCallback(() => {
    const { a, b } = decks.current
    if (rolling(a) || rolling(b)) {
      pause('a')
      pause('b')
      return
    }
    const first = deckOf('a')
    if (!first) return
    const second = decks.current.b
    if (!second) {
      start(first)
      return
    }
    whenReady(first, () =>
      whenReady(second, () => {
        if (!first.placed && !second.placed) {
          pickDrops({ a: 0, b: 0 })
          if (lineUp(true)) return
        }
        start(first)
        start(second)
      }),
    )
  }, [deckOf, whenReady, start, pause, pickDrops, lineUp])

  const setBars = useCallback(
    (next: RunUpBars) => {
      settings.current.bars = next
      setBarsState(next)
      if (rolling(decks.current.b)) lineUp(true)
    },
    [lineUp],
  )

  const setQuantize = useCallback((on: boolean) => {
    settings.current.quantize = on
    setQuantizeState(on)
  }, [])

  const setSync = useCallback(
    (on: boolean) => {
      settings.current.sync = on
      setSyncState(on)
      applySettings()
      setAnchor()
      kick()
    },
    [applySettings, setAnchor, kick],
  )

  const setKeyLock = useCallback(
    (on: boolean) => {
      settings.current.keyLock = on
      setKeyLockState(on)
      applySettings()
    },
    [applySettings],
  )

  const setFade = useCallback(
    (next: number) => {
      settings.current.fade = next
      setFadeState(next)
      applySettings()
    },
    [applySettings],
  )

  const seedId = seed?.contentId
  // biome-ignore lint/correctness/useExhaustiveDependencies: the decks belong to the track the editor shows; another one ends them.
  useEffect(
    () => () => {
      close('a')
      close('b')
    },
    [seedId, close],
  )

  const rateB = syncRate(sync, info.a?.bpm, info.b?.bpm)

  const controls = (
    which: Which,
    deckInfo: DeckInfo | null,
    rate: number,
    track?: CollectionTrack,
  ): MixDeckControls => ({
    ...NO_DECK,
    ...deckInfo,
    track: deckInfo?.track ?? track,
    playing: playing[which],
    rate,
    play: () => play(which),
    pause: () => pause(which),
    toggle: () => toggle(which),
    seek: (ms) => seek(which, ms),
    cue: () => cue(which),
    jumpCall: (step) => jumpCall(which, step),
    jumpHot: (letter) => jumpHot(which, letter),
    position: () => {
      const deck = decks.current[which]
      return deck ? positionOf(deck) : 0
    },
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: the callbacks are stable; what a deck shows changes with its read, its state and its tempo.
  const a = useMemo(() => controls('a', info.a, 1, seed), [info.a, playing.a, seed])
  // biome-ignore lint/correctness/useExhaustiveDependencies: as deck A.
  const b = useMemo(() => controls('b', info.b, rateB), [info.b, playing.b, rateB])
  const playingId = playing.b && info.b ? info.b.track.contentId : null

  return useMemo(
    () => ({
      a,
      b,
      playingId,
      load: (candidate?: CollectionTrack) => {
        load(candidate)
      },
      mix,
      playing: playing.a || playing.b,
      toggle: togglePair,
      bars,
      setBars,
      quantize,
      setQuantize,
      sync,
      setSync,
      keyLock,
      setKeyLock,
      fade,
      setFade,
    }),
    [
      a,
      b,
      playingId,
      load,
      mix,
      playing.a,
      playing.b,
      togglePair,
      bars,
      setBars,
      quantize,
      setQuantize,
      sync,
      setSync,
      keyLock,
      setKeyLock,
      fade,
      setFade,
    ],
  )
}
