import { useEffect, useMemo, useRef, useState } from 'react'
import { type AudioPair, audioCandidates, type RecordingItem } from '../lib/duplicates'
import type { TrackItem } from '../types'

const FIELD = '\u0000'
const ROW = '\u0001'
const NONE: readonly AudioPair[] = []

const pairId = ([a, b]: AudioPair) => `${a}${FIELD}${b}`

interface Answer {
  files: string
  round: number
  same: boolean
}

// Which of the pairs only the audio can settle are one recording. One question at a time:
// each decodes two files, often from a NAS. Coming back to the window asks again, because the
// disk may be back or a file replaced meanwhile; the main process answers from its cache, keyed
// on both files' dates, so only what changed is decoded.
export function useSameAudioPairs(
  items: RecordingItem[],
  locate: (id: string) => string | Promise<string>,
): readonly AudioPair[] {
  const found = useMemo(() => audioCandidates(items), [items])
  // The items are rebuilt far more often than the pairs in them change, and a new array would
  // regroup everything downstream.
  const signature = found.map(pairId).join(ROW)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature is what found says.
  const candidates = useMemo(() => found, [signature])
  const [answers, setAnswers] = useState<ReadonlyMap<string, Answer>>(() => new Map())
  const latest = useRef(answers)
  const [round, setRound] = useState(0)
  // Shared by every pass, so a list still loading its tags neither asks a pair twice nor runs
  // two questions side by side.
  const asking = useRef(new Map<string, Promise<boolean | null>>())
  const last = useRef<Promise<unknown>>(Promise.resolve())

  useEffect(() => {
    const again = () => setRound((n) => n + 1)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [])

  // One lookup per file and source: Music answers each with its own AppleScript.
  const located = useMemo(() => {
    const paths = new Map<string, string>()
    return async (id: string) => {
      const known = paths.get(id)
      if (known) return known
      const path = await locate(id)
      paths.set(id, path)
      return path
    }
  }, [locate])

  useEffect(() => {
    let stopped = false
    const keep = (id: string, answer: Answer | null) => {
      const next = new Map(latest.current)
      if (answer) next.set(id, answer)
      else next.delete(id)
      latest.current = next
      setAnswers(next)
    }
    const ask = (files: string, a: string, b: string) => {
      const pending = asking.current.get(files)
      if (pending) return pending
      const answer = last.current
        .then(() => window.api.sameAudio(a, b))
        .catch(() => null)
        .finally(() => asking.current.delete(files))
      asking.current.set(files, answer)
      last.current = answer
      return answer
    }
    const run = async () => {
      for (const pair of candidates) {
        const id = pairId(pair)
        const paths = await Promise.all(pair.map(located)).catch(() => null)
        if (stopped) return
        const [a, b] = paths ?? []
        if (!a || !b || a === b) continue
        const files = `${a}${FIELD}${b}`
        const known = latest.current.get(id)
        if (known?.files === files && known.round === round) continue
        // The row points at another file now: what was said of the old one does not hold.
        if (known && known.files !== files) keep(id, null)
        const same = await ask(files, a, b)
        if (stopped) return
        // Null is a file that could not be read, asked again on the next round.
        if (same !== null) keep(id, { files, round, same })
      }
    }
    void run()
    return () => {
      stopped = true
    }
  }, [candidates, located, round])

  const same = candidates.filter((pair) => answers.get(pairId(pair))?.same)
  const confirmed = same.map(pairId).join(ROW)
  // biome-ignore lint/correctness/useExhaustiveDependencies: confirmed is what same says.
  return useMemo(() => (same.length ? same : NONE), [confirmed])
}

export function useTrackAudioPairs(tracks: TrackItem[]): readonly AudioPair[] {
  // Every progress tick hands over a new tracks array; only these fields decide the pairs.
  const signature = useMemo(
    () =>
      tracks
        .map((t) =>
          [t.id, t.meta.artist ?? '', t.meta.title ?? '', t.duration ?? '', t.inputPath].join(
            FIELD,
          ),
        )
        .join(ROW),
    [tracks],
  )
  const { items, paths } = useMemo(() => {
    const rows = signature ? signature.split(ROW).map((r) => r.split(FIELD)) : []
    return {
      items: rows.map(([id, artist, title, duration]) => ({
        id,
        artist,
        title,
        durationSec: duration === '' ? undefined : Number(duration),
      })),
      paths: new Map(rows.map(([id, , , , path]) => [id, path])),
    }
  }, [signature])
  const locate = useMemo(() => (id: string) => paths.get(id) ?? '', [paths])
  return useSameAudioPairs(items, locate)
}
