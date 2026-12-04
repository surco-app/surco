import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { mediaUrl } from '../../../shared/media'
import type { CollectionTrack } from '../../../shared/types'
import { holdForAudition, stopAuditionsOf } from '../lib/auditionHolds'
import { candidateAt, dropsOf, type MixPlan, mixPlan } from '../lib/mixTest'

export type RunUpBars = 32 | 16 | 8

// The same tolerance as the declick A/B: a beat slipped by more than this is heard as two
// kicks, and re-seeking more often than this would stutter the candidate.
const MAX_DRIFT_SEC = 0.02

interface Side {
  drops: number[]
  bpm?: number
}

type Which = 'a' | 'b'

export interface MixTest {
  playingId: string | null
  toggle: (candidate: CollectionTrack) => void
  bars: RunUpBars
  setBars: (bars: RunUpBars) => void
  drops: Record<Which, number[]>
  dropIndex: Record<Which, number>
  stepDrop: (which: Which, step: number) => void
  fade: number
  setFade: (fade: number) => void
  keyLock: boolean
  setKeyLock: (on: boolean) => void
  // Seconds until the editor track's drop, null with nothing lined up.
  untilDrop: () => number | null
}

async function sideOf(track: CollectionTrack): Promise<Side> {
  const [cues, leadMs] = await Promise.all([
    window.api.cues.trackCues(track.contentId),
    window.api.cues.auditionLead(track.contentId),
  ])
  const drops = cues ? dropsOf(cues.cues).map((ms) => Math.max(0, ms - leadMs) / 1000) : []
  return { drops, bpm: track.bpm }
}

// A mixer's crossfader: both full in the middle, each end silences the other side.
const volumes = (fade: number): [number, number] => [
  Math.min(1, 2 * (1 - fade)),
  Math.min(1, 2 * fade),
]

interface Session {
  candidateId: string
  legA: HTMLAudioElement | null
  legB: HTMLAudioElement
  a: Side
  b: Side
  frame: number | null
  release: () => void
}

// The editor track and a candidate heard together the way a DJ tries a mix: the
// candidate at the editor track's tempo with its key kept, both from the same bars before
// their drops, so the two break on the same beat.
export function useMixTest(seed: CollectionTrack | undefined, onStart: () => void): MixTest {
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [bars, setBarsState] = useState<RunUpBars>(16)
  const [dropIndex, setDropIndex] = useState<Record<Which, number>>({ a: 0, b: 0 })
  const [drops, setDrops] = useState<Record<Which, number[]>>({ a: [], b: [] })
  const [fade, setFadeState] = useState(0.5)
  const [keyLock, setKeyLockState] = useState(true)
  const session = useRef<Session | null>(null)
  const settings = useRef({ bars, dropIndex, fade, keyLock })
  settings.current = { bars, dropIndex, fade, keyLock }
  const ask = useRef(0)

  const planOf = useCallback((s: Session): MixPlan | null => {
    const { bars, dropIndex } = settings.current
    const dropA = s.a.drops[dropIndex.a]
    const dropB = s.b.drops[dropIndex.b]
    if (!s.legA || dropA === undefined || dropB === undefined) return null
    return mixPlan(
      { dropMs: dropA * 1000, bpm: s.a.bpm, leadMs: 0 },
      { dropMs: dropB * 1000, bpm: s.b.bpm, leadMs: 0 },
      bars,
    )
  }, [])

  const stopAll = useCallback(() => {
    const s = session.current
    if (!s) return
    session.current = null
    if (s.frame !== null) cancelAnimationFrame(s.frame)
    s.release()
    for (const leg of [s.legA, s.legB]) {
      if (!leg) continue
      leg.pause()
      leg.removeAttribute('src')
      leg.load()
    }
  }, [])

  const stop = useCallback(() => {
    ask.current++
    stopAll()
    setPlayingId(null)
  }, [stopAll])

  const seedId = seed?.contentId
  // biome-ignore lint/correctness/useExhaustiveDependencies: a mix belongs to the track the editor shows; another one ends it.
  useEffect(() => stop, [seedId, stop])

  const pin = useCallback(
    (s: Session) => {
      const run = (): void => {
        const plan = planOf(s)
        if (session.current !== s || !s.legA || s.legA.paused || !plan) {
          s.frame = null
          return
        }
        const expected = candidateAt(plan, s.legA.currentTime)
        if (Math.abs(s.legB.currentTime - expected) > MAX_DRIFT_SEC) s.legB.currentTime = expected
        s.frame = requestAnimationFrame(run)
      }
      if (s.frame === null) s.frame = requestAnimationFrame(run)
    },
    [planOf],
  )

  const restart = useCallback(() => {
    const s = session.current
    const plan = s && planOf(s)
    if (!s?.legA || !plan) return
    s.legA.currentTime = plan.startA
    s.legB.currentTime = plan.startB
  }, [planOf])

  const toggle = useCallback(
    (candidate: CollectionTrack) => {
      const current = session.current
      if (current?.candidateId === candidate.contentId) {
        stop()
        return
      }
      if (!seed?.path || !candidate.path) return
      const seedPath = seed.path
      const candidatePath = candidate.path
      const asked = ++ask.current
      // The editor track keeps playing under a candidate swapped in mid-run.
      const keptA = current?.legA && !current.legA.paused ? current.legA : null
      const keptSide = keptA ? current?.a : undefined
      if (current) {
        if (keptA) current.legA = null
        stopAll()
      }
      void Promise.all([keptSide ?? sideOf(seed), sideOf(candidate)]).then(([a, b]) => {
        if (asked !== ask.current) {
          if (keptA) {
            keptA.pause()
            keptA.removeAttribute('src')
            keptA.load()
          }
          return
        }
        const aligned = a.drops.length > 0 && b.drops.length > 0
        const legA = aligned ? (keptA ?? new Audio(mediaUrl(seedPath))) : null
        if (!aligned && keptA) {
          keptA.pause()
          keptA.removeAttribute('src')
          keptA.load()
        }
        const legB = new Audio(mediaUrl(candidatePath))
        const index = { a: keptA ? settings.current.dropIndex.a : 0, b: 0 }
        settings.current.dropIndex = index
        setDropIndex(index)
        setDrops({ a: a.drops, b: b.drops })
        const [volA, volB] = volumes(settings.current.fade)
        if (legA) legA.volume = volA
        legB.volume = legA ? volB : 1
        legB.playbackRate = a.bpm && b.bpm ? a.bpm / b.bpm : 1
        legB.preservesPitch = settings.current.keyLock
        if (!keptA) stopAuditionsOf(seedPath)
        stopAuditionsOf(candidatePath)
        const holds = [holdForAudition(candidatePath, stop)]
        if (legA) holds.push(holdForAudition(seedPath, stop))
        const s: Session = {
          candidateId: candidate.contentId,
          legA,
          legB,
          a,
          b,
          frame: null,
          release: () => {
            for (const unhold of holds) unhold()
          },
        }
        session.current = s
        const fresh = [legA === keptA ? null : legA, legB].filter(
          (leg): leg is HTMLAudioElement => leg !== null,
        )
        for (const leg of [legA, legB]) {
          if (!leg) continue
          leg.onended = stop
          leg.onerror = stop
        }
        let loaded = 0
        const onLoad = (): void => {
          if (++loaded < fresh.length || session.current !== s) return
          const plan = planOf(s)
          if (legA && plan) {
            if (keptA) legB.currentTime = candidateAt(plan, legA.currentTime)
            else {
              legA.currentTime = plan.startA
              legB.currentTime = plan.startB
            }
          }
          if (!keptA) onStart()
          void Promise.all(fresh.map((leg) => leg.play()))
            .then(() => {
              if (session.current !== s) return
              setPlayingId(candidate.contentId)
              pin(s)
            })
            .catch(() => {
              if (session.current === s) stop()
            })
        }
        for (const leg of fresh) leg.onloadedmetadata = onLoad
      })
    },
    [seed, onStart, stop, stopAll, planOf, pin],
  )

  const setBars = useCallback(
    (next: RunUpBars) => {
      settings.current.bars = next
      setBarsState(next)
      restart()
    },
    [restart],
  )

  const stepDrop = useCallback(
    (which: Which, step: number) => {
      const s = session.current
      if (!s) return
      const count = s[which].drops.length
      const at = settings.current.dropIndex[which]
      const to = Math.min(Math.max(at + step, 0), count - 1)
      if (to === at || to < 0) return
      const next = { ...settings.current.dropIndex, [which]: to }
      settings.current.dropIndex = next
      setDropIndex(next)
      restart()
    },
    [restart],
  )

  const setFade = useCallback((next: number) => {
    setFadeState(next)
    const s = session.current
    if (!s?.legA) return
    const [volA, volB] = volumes(next)
    s.legA.volume = volA
    s.legB.volume = volB
  }, [])

  const setKeyLock = useCallback((on: boolean) => {
    setKeyLockState(on)
    if (session.current) session.current.legB.preservesPitch = on
  }, [])

  const untilDrop = useCallback(() => {
    const s = session.current
    const drop = s?.a.drops[settings.current.dropIndex.a]
    if (!s?.legA || drop === undefined) return null
    return drop - s.legA.currentTime
  }, [])

  return useMemo(
    () => ({
      playingId,
      toggle,
      bars,
      setBars,
      drops,
      dropIndex,
      stepDrop,
      fade,
      setFade,
      keyLock,
      setKeyLock,
      untilDrop,
    }),
    [
      playingId,
      toggle,
      bars,
      setBars,
      drops,
      dropIndex,
      stepDrop,
      fade,
      setFade,
      keyLock,
      setKeyLock,
      untilDrop,
    ],
  )
}
