import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RecorderNews, RecorderState, Recording } from '../../../shared/recorder'
import type { ActionLineStore, LineAction, LineMessage } from '../lib/actionLine'
import { recordingName, recordingNotes } from '../lib/recording'
import type { TrackItem } from '../types'
import { useStableCallback } from './useStableCallback'

const NOTICE = 'recording-notice'

// What a disk can take to say what it has before the DJ is told that the recording is not there.
const LIST_MS = 10_000

// Takes every recording to Tracks, where no file is forgotten. Main remembers each one until it
// is told that the list has it.
export function useFinishedRecordings({
  shown,
  sessionHeld,
  reopen,
  tracks,
  rowsOf,
  addToTracks,
  followFile,
  onRecovered,
  onSplit,
  line,
}: {
  // Whether the window that asks what to do with a recording is open.
  shown: boolean
  // Nothing of this run is saved as the session yet, so it would not bring back what is in the list.
  sessionHeld: boolean
  // The way back to the last session, for as long as it is offered.
  reopen: LineAction | null
  tracks: TrackItem[]
  // Those of them that are in Tracks now, before they are even drawn.
  rowsOf: (paths: string[]) => TrackItem[]
  // Quietly is without taking the DJ from what is on screen nor from what is selected.
  addToTracks: (paths: string[], quietly: boolean) => Promise<void>
  // The file of a row is somewhere else now.
  followFile: (from: string, to: string) => void
  // All the ones in Tracks because they were recovered and not because the DJ brought them, told
  // before they get there.
  onRecovered: (paths: string[]) => void
  onSplit: (track: TrackItem) => void
  line: ActionLineStore
}): {
  finishRecording: (name: string, then: 'split' | 'add') => Promise<void>
  // The name written in the window, for when it closes without an answer.
  nameRecording: (path: string, name: string) => void
} {
  const { t: tr, i18n } = useTranslation()
  const named = useRef<{ path: string; name: string } | null>(null)

  // The last one that was getting its name, and the path of each that is on its way to the list:
  // main goes on giving them until they are there.
  const naming = useRef<Promise<unknown>>(Promise.resolve())
  const taken = useRef(new Set<string>())
  // The names that landed while their recording was on its way, by the path it set out with.
  const coming = useRef(new Map<string, string | null>())
  const settled = useRef(new Set<string>())
  const settle = (path: string): void => {
    settled.current.add(path)
    void window.api.recorder.settle(path)
  }

  // Gives the path each one has in the end, with its row if it got to the list.
  const bring = async (paths: string[], quietly: boolean): Promise<Map<string, string>> => {
    for (const path of paths) {
      taken.current.add(path)
      coming.current.set(path, null)
    }
    const add = (some: string[]): Promise<void> =>
      addToTracks(some, quietly).catch((err) => console.error('recording not added', err))
    await add(paths)
    const there = new Map<string, string>()
    for (const path of paths) {
      const to = coming.current.get(path)
      coming.current.delete(path)
      if (to && rowsOf([path]).length > 0) followFile(path, to)
      else if (to) await add([to])
      const at = to ?? path
      if (rowsOf([at]).length > 0) there.set(path, at)
    }
    return there
  }
  const say = (texts: string[], tone: LineMessage['tone']): (() => void) =>
    line.arrive({ text: texts.join('. '), tone, testid: NOTICE })
  const notesOf = (recordings: Recording[]): string[] => [
    ...new Set(recordings.flatMap((r) => recordingNotes(r, tr, i18n.language).map((n) => n.text))),
  ]

  const takeBackUnlisted = useRef((): void => {})
  const tellUnlisted = (): void => {
    takeBackUnlisted.current()
    takeBackUnlisted.current = say([tr('recorder.notListed', { count: 1 })], 'warn')
  }
  // Gives its row, and says that it is safe if it gets none.
  const bringOne = async (path: string, quietly: boolean): Promise<TrackItem | undefined> => {
    const late = setTimeout(() => {
      if (rowsOf([path]).length === 0) tellUnlisted()
    }, LIST_MS)
    const at = (await bring([path], quietly)).get(path)
    clearTimeout(late)
    if (!at) {
      tellUnlisted()
      return undefined
    }
    takeBackUnlisted.current()
    settle(at)
    return rowsOf([at])[0]
  }

  const take = async (name: string, quietly: boolean): Promise<TrackItem | undefined> => {
    const keeping = window.api.recorder.keep(name).then((path) => {
      if (path) taken.current.add(path)
      return path
    })
    naming.current = keeping
    const path = await keeping
    return path ? bringOne(path, quietly) : undefined
  }
  const finishRecording = useStableCallback(
    async (name: string, then: 'split' | 'add'): Promise<void> => {
      const track = await take(name, false)
      if (track && then === 'split') onSplit(track)
    },
  )
  const nameRecording = useStableCallback((path: string, name: string): void => {
    named.current = { path, name }
  })

  // The window was closed without an answer, or there was none when it ended.
  const leaving = useRef<string | null>(null)
  const addWhole = useStableCallback(
    ({ recording, going }: Pick<RecorderState, 'going'> & { recording: Recording }): void => {
      // With an answer already given it is not to be added, or somebody is adding it.
      if (going !== null && going !== 'notDiscarded') return
      if (shown || leaving.current === recording.path) return
      leaving.current = recording.path
      taken.current.add(recording.path)
      const seen = named.current?.path === recording.path ? named.current.name : null
      // Only who closes the window on it has asked for it.
      void take(seen ?? recordingName(recording, tr, i18n.language), seen === null)
      const notes = seen === null ? notesOf([recording]) : []
      if (notes.length > 0) say(notes, 'warn')
    },
  )

  // Read after waiting for things in between.
  const sessionHeldNow = useStableCallback(() => sessionHeld)
  // Main goes on listing the recovered ones for as long as the saved session does not have them.
  const kept = useRef(new Set<string>())
  const recovered = useRef(new Set<string>())
  // biome-ignore lint/correctness/useExhaustiveDependencies: a list that changes is what can leave one of them out
  useEffect(() => {
    for (const path of kept.current) {
      const listed = rowsOf([path]).length > 0
      if (listed && sessionHeld) continue
      kept.current.delete(path)
      settle(path)
      // Brought back by an undo, it is the DJ who wants it there.
      if (!listed && recovered.current.delete(path)) onRecovered([...recovered.current])
    }
  }, [tracks, sessionHeld])

  // What is told of them, until it leaves the line.
  const [told, setTold] = useState<{ texts: string[]; warns: boolean } | null>(null)
  const redrawing = useRef(false)
  useEffect(() => {
    if (!told) return
    const takeBack = line.arrive({
      text: told.texts.join('. '),
      tone: told.warns ? 'warn' : 'done',
      testid: NOTICE,
      ...(reopen && { action: reopen, onlyWayBack: true }),
      onGone: () => {
        if (!redrawing.current) setTold(null)
      },
    })
    return () => {
      redrawing.current = true
      takeBack()
      redrawing.current = false
      // The session was reopened or is no longer offered, and that they were recovered is old news.
      if (reopen && !told.warns) setTold(null)
    }
  }, [told, reopen, line])

  const recover = useStableCallback(async (): Promise<void> => {
    const pending = await window.api.recorder.pending()
    // One that has just ended is among them, under the name it had or the one it is getting.
    await naming.current
    const left = pending.filter((r) => !taken.current.has(r.path))
    if (left.length === 0) return
    for (const { path } of left) recovered.current.add(path)
    onRecovered([...recovered.current])
    const there = await bring(
      left.map((r) => r.path),
      true,
    )
    for (const path of there.keys()) {
      if (sessionHeldNow()) kept.current.add(path)
      else settle(path)
    }
    const listed = left.filter((r) => there.has(r.path))
    const missing = left.length - listed.length
    const notes = notesOf(listed)
    setTold({
      texts: [
        ...(listed.length > 0 ? [tr('recorder.recovered', { count: listed.length })] : []),
        ...notes,
        ...(missing > 0 ? [tr('recorder.notListed', { count: missing })] : []),
      ],
      warns: notes.length > 0 || missing > 0,
    })
  })

  const onNews = useStableCallback((news: RecorderNews): void => {
    if (news.what === 'notDiscarded') say([tr('recorder.discardRefused')], 'warn')
    else if (news.what === 'notNamed') say([tr('recorder.notNamed', { name: news.name })], 'warn')
    else if (taken.current.has(news.path)) {
      const { path, to } = news
      taken.current.add(to)
      if (coming.current.has(path)) coming.current.set(path, to)
      else if (rowsOf([path]).length > 0) {
        followFile(path, to)
        settle(to)
        // Taken out of the list meanwhile, or it never got there.
      } else if (settled.current.has(path)) settle(to)
      else void bringOne(to, true)
    }
  })

  const [finished, setFinished] = useState<Parameters<typeof addWhole>[0] | null>(null)
  useEffect(() => {
    let heard = false
    const note = ({ phase, recording, going }: RecorderState): void => {
      const ended = phase === 'done' && recording ? { recording, going } : null
      setFinished(ended)
      if (ended) addWhole(ended)
      else {
        // A clock set back can give the next one a file of the same name.
        leaving.current = null
        named.current = null
      }
    }
    const offState = window.api.recorder.onState((next) => {
      heard = true
      note(next)
    })
    const offNews = window.api.recorder.onNews(onNews)
    void window.api.recorder.state().then((now) => {
      if (!heard) note(now)
      if (now.supported) void recover()
    })
    return () => {
      heard = true
      offState()
      offNews()
    }
  }, [addWhole, recover, onNews])
  // biome-ignore lint/correctness/useExhaustiveDependencies: closing the window is what leaves it without an answer
  useEffect(() => {
    if (finished) addWhole(finished)
  }, [finished, shown, addWhole])

  return { finishRecording, nameRecording }
}
