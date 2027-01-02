import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RecorderNews, RecorderState, Recording } from '../../../shared/recorder'
import type { ActionLineStore, LineAction, LineMessage } from '../lib/actionLine'
import { recordingName, recordingNotes, recoveredNote } from '../lib/recording'
import type { TrackItem } from '../types'
import { useStableCallback } from './useStableCallback'

const NOTICE = 'recording-notice'

// What a disk can take to say what it has before the DJ is told that the recording is not there.
const LIST_MS = 10_000

const NONE_UNSAVED: ReadonlyMap<string, string> = new Map()

// Takes every recording to Tracks, where no file is forgotten. Main remembers each one until it
// is told that the list has it.
export function useFinishedRecordings({
  shown,
  saved,
  recallEdits,
  reopen,
  reopening,
  tracks,
  rowsOf,
  rowById,
  addToTracks,
  followFile,
  onRecovered,
  onSplit,
  line,
}: {
  // Whether the window that asks what to do with a recording is open.
  shown: boolean
  // What the saved session would bring back, by their path in NFC.
  saved: ReadonlySet<string>
  // Gives the rows these are about to have what was done to them the last time.
  recallEdits: (paths: string[]) => Promise<void>
  // The way back to the last session, for as long as it is offered.
  reopen: LineAction | null
  // It is being taken, and there is no telling yet whether it led anywhere.
  reopening: boolean
  tracks: TrackItem[]
  // Those of them that are in Tracks now, before they are even drawn.
  rowsOf: (paths: string[]) => TrackItem[]
  rowById: (id: string) => TrackItem | undefined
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

  // Those in the list that main goes on listing for as long as the saved session does not have
  // them, with their rows. A crash before that would leave them in neither.
  const [unsaved, setUnsaved] = useState<ReadonlyMap<string, string>>(NONE_UNSAVED)
  // The rows they all have had, by the path each one had then.
  const rowIds = useRef(new Map<string, string>())
  const settleOnceSaved = (path: string): void => {
    const [row] = rowsOf([path])
    if (!row) return
    rowIds.current.set(path, row.id)
    setUnsaved((was) => new Map([...was].filter(([, id]) => id !== row.id)).set(path, row.id))
  }
  // All the ones in the list because they were recovered.
  const recovered = useRef(new Set<string>())
  const goesBy = (path: string, to: string): void => {
    taken.current.add(to)
    if (!recovered.current.delete(path)) return
    recovered.current.add(to)
    onRecovered([...recovered.current])
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: a list that changes is what can take one of them out or to another file
  useEffect(() => {
    const left = new Map(unsaved)
    for (const [path, id] of unsaved) {
      // Dropping its changes gives it a new row in the same place.
      const row = rowById(id) ?? rowsOf([path])[0]
      const at = row?.inputPath
      if (at && at.normalize('NFC') !== path.normalize('NFC')) {
        // It was converted in its place. One that got its name late is listed under it already.
        left.delete(path)
        left.set(at, id)
        rowIds.current.set(at, id)
        void window.api.recorder.settle(path, at)
        goesBy(path, at)
      } else if (!at || saved.has(path.normalize('NFC'))) {
        left.delete(path)
        void window.api.recorder.settle(path)
        // Brought back by an undo, it is the DJ who wants it there.
        if (!at && recovered.current.delete(path)) onRecovered([...recovered.current])
      } else if (row && row.id !== id) {
        left.set(path, row.id)
        rowIds.current.set(path, row.id)
      } else continue
      setUnsaved(left)
    }
  }, [unsaved, tracks, saved])

  const setOut = (paths: string[]): void => {
    for (const path of paths) {
      taken.current.add(path)
      if (!coming.current.has(path)) coming.current.set(path, null)
    }
  }
  // Gives the path each one has in the end, with its row if it got to the list.
  const bring = async (paths: string[], quietly: boolean): Promise<Map<string, string>> => {
    setOut(paths)
    const add = (some: string[]): Promise<void> =>
      addToTracks(some, quietly).catch((err) => console.error('recording not added', err))
    await add(paths)
    const there = new Map<string, string>()
    for (const path of paths) {
      const to = coming.current.get(path)
      coming.current.delete(path)
      if (to) followFile(path, to)
      if (to && rowsOf([to]).length === 0) await add([to])
      const at = to ?? path
      if (rowsOf([at]).length > 0) there.set(path, at)
    }
    return there
  }
  const say = (texts: string[], tone: LineMessage['tone']): (() => void) =>
    line.arrive({ text: texts.join('. '), tone, testid: NOTICE })

  const sayUnlisted = (count: number): (() => void) =>
    say([tr('recorder.notListed', { count })], 'warn')
  const takeBackUnlisted = useRef((): void => {})
  const tellUnlisted = (): void => {
    takeBackUnlisted.current()
    takeBackUnlisted.current = sayUnlisted(1)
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
    settleOnceSaved(at)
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
      const notes = recordingNotes(recording, tr, i18n.language).map((n) => n.text)
      if (seen === null && notes.length > 0) say(notes, 'warn')
    },
  )

  // What is told of them, until it leaves the line. With a session to reopen it does not leave.
  const [told, setTold] = useState<{ texts: string[]; warns: boolean } | null>(null)
  const redrawing = useRef(false)
  const offered = useRef(false)
  useEffect(() => {
    if (!told || reopening) return
    // The session was reopened or the DJ has brought something else, and that they were recovered
    // is old news.
    if (!reopen && offered.current && !told.warns) {
      setTold(null)
      return
    }
    offered.current ||= reopen !== null
    const takeBack = line.arrive({
      text: told.texts.join('. '),
      tone: told.warns ? 'warn' : 'done',
      testid: NOTICE,
      ...(reopen && { action: reopen, onlyWayBack: true, returns: true }),
      onGone: () => {
        if (!reopen && !redrawing.current) setTold(null)
      },
    })
    return () => {
      redrawing.current = true
      takeBack()
      redrawing.current = false
    }
  }, [told, reopen, reopening, line])

  const recover = useStableCallback(async (): Promise<void> => {
    const pending = await window.api.recorder.pending()
    // One that has just ended is among them, under the name it had or the one it is getting.
    await naming.current
    const left = pending.filter((r) => !taken.current.has(r.path))
    if (left.length === 0) return
    for (const { path } of left) recovered.current.add(path)
    onRecovered([...recovered.current])
    const paths = left.map((r) => r.path)
    // Before the wait, which can be long and see one of them get its name.
    setOut(paths)
    let takeBackLate = (): void => {}
    const late = setTimeout(() => {
      const away = paths.filter((path) => rowsOf([coming.current.get(path) ?? path]).length === 0)
      if (away.length > 0) takeBackLate = sayUnlisted(away.length)
    }, LIST_MS)
    await recallEdits(paths).catch((err) => console.error('last session not read', err))
    const there = await bring(paths, true)
    clearTimeout(late)
    takeBackLate()
    for (const at of there.values()) settleOnceSaved(at)
    const listed = left.filter((r) => there.has(r.path))
    const missing = left.length - listed.length
    if (missing > 0) sayUnlisted(missing)
    if (listed.length === 0) return
    const note = recoveredNote(listed, tr, i18n.language)
    setTold({
      texts: [tr('recorder.recovered', { count: listed.length }), ...(note ? [note] : [])],
      warns: note !== '',
    })
  })

  const onNews = useStableCallback((news: RecorderNews): void => {
    if (news.what === 'notDiscarded') say([tr('recorder.discardRefused')], 'warn')
    else if (news.what === 'notNamed') say([tr('recorder.notNamed', { name: news.name })], 'warn')
    else if (taken.current.has(news.path)) {
      const { path, to } = news
      goesBy(path, to)
      if (coming.current.has(path)) {
        coming.current.set(path, to)
        return
      }
      followFile(path, to)
      const id = rowIds.current.get(path)
      if (rowsOf([to]).length > 0) settleOnceSaved(to)
      // Taken out of the list by hand.
      else if (id && !rowById(id)) void window.api.recorder.settle(to)
      // It never got there, or its row is now what it was converted to.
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
