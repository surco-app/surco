import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type CueProgram, DJ_PROGRAMS } from '../../../shared/djProgram'
import { unknownStores } from '../../../shared/recovery'
import type {
  QueuedCreate,
  RekordboxQueueApplied,
  RekordboxQueueState,
  RekordboxQueueUnfiled,
  RekordboxQueueWritten,
  RekordboxSyncIssue,
} from '../../../shared/types'
import type { ActionLineStore } from '../lib/actionLine'
import { askPrograms, CLOSE_NOW } from '../lib/appliesLater'
import { claimCueSave } from '../lib/cueSaveEcho'
import { keepQueueWritten } from '../lib/cueSession'
import { announceUnknown } from '../lib/editRefused'
import {
  appliedResult,
  ENGINE_QUEUE_WORDS,
  issueNotices,
  type QueueNotice,
  type QueueWords,
  REFUSED_KEY,
  REKORDBOX_QUEUE_WORDS,
  refusedNotice,
  SERATO_QUEUE_WORDS,
  TRAKTOR_QUEUE_WORDS,
  VIRTUALDJ_QUEUE_WORDS,
  waits,
} from '../lib/rekordboxQueueText'
import { SOURCE_PROGRAMS } from '../lib/sourcePrograms'
import { rereadTrackFileQueries } from './useTrackCues'

const NOTHING: RekordboxQueueState = { tracks: 0, changes: 0, items: [] }

export interface QueueSource {
  program: CueProgram
  name: string
  read: () => Promise<RekordboxQueueState>
  onChanged: (cb: (state: RekordboxQueueState) => void) => () => void
  onApplied: (cb: (applied: RekordboxQueueApplied) => void) => () => void
  ready: () => Promise<void>
  // False with the program open: what waits goes on waiting.
  applyNow: () => Promise<RekordboxQueueApplied | null | false>
  isOpen: () => Promise<boolean>
  // Absent where Surco cannot close the program.
  quit?: () => Promise<boolean>
  discard: () => Promise<void>
  onIssue: (cb: (issue: RekordboxSyncIssue) => void) => () => void
  words: QueueWords
}

function queueSource(p: CueProgram, name: string, words: QueueWords): QueueSource {
  return {
    program: p,
    name,
    read: () => window.api.dj.cueQueue(p),
    onChanged: (cb) => window.api.dj.onCueQueueChanged(p, cb),
    onApplied: (cb) => window.api.dj.onCueQueueApplied(p, cb),
    ready: () => window.api.dj.cueQueueReady(p),
    // An open program would only refuse the write. Nothing new waits, so it is not announced as a
    // save: the menu says that the program is still open.
    applyNow: async () => {
      const answers = await askPrograms([p])
      if (answers[p] === 'later') return false
      return window.api.dj.applyCueQueue(p)
    },
    isOpen: () => window.api.dj.running(p),
    ...(CLOSE_NOW.has(p) && { quit: () => window.api.dj.quitProgram(p) }),
    discard: () => window.api.dj.discardCueQueue(p),
    onIssue: (cb) => window.api.dj.onSyncIssue(p, cb),
    words,
  }
}

export const REKORDBOX_QUEUE = queueSource('rekordbox', 'rekordbox queue', REKORDBOX_QUEUE_WORDS)
export const ENGINE_CUE_QUEUE = queueSource('engine', 'Engine DJ cue queue', ENGINE_QUEUE_WORDS)
export const TRAKTOR_CUE_QUEUE = queueSource('traktor', 'Traktor cue queue', TRAKTOR_QUEUE_WORDS)
export const SERATO_CUE_QUEUE = queueSource('serato', 'Serato cue queue', SERATO_QUEUE_WORDS)
export const VIRTUALDJ_CUE_QUEUE = queueSource(
  'virtualdj',
  'VirtualDJ cue queue',
  VIRTUALDJ_QUEUE_WORDS,
)

export const PROGRAM_QUEUES = {
  rekordbox: { source: REKORDBOX_QUEUE, testid: 'rekordbox-queue' },
  engine: { source: ENGINE_CUE_QUEUE, testid: 'engine-queue' },
  traktor: { source: TRAKTOR_CUE_QUEUE, testid: 'traktor-queue' },
  serato: { source: SERATO_CUE_QUEUE, testid: 'serato-queue' },
  virtualdj: { source: VIRTUALDJ_CUE_QUEUE, testid: 'virtualdj-queue' },
} satisfies Record<CueProgram, { source: QueueSource; testid: string } | null>

// Where what went in is told: said when the DJ asked for it, arriving when the program's
// closing applied it. What is kept in the pill is only read aloud.
export type QueueLine = Pick<ActionLineStore, 'getState' | 'say' | 'arrive' | 'announce' | 'record'>

export interface QueueHandle {
  state: RekordboxQueueState
  notices: QueueNotice[]
  closeNotice: (key: string) => void
  // Closing the program or writing what waits, at the DJ's request.
  busy: boolean
  // What the DJ asked for could not be done because the program stays open.
  stillOpen: boolean
  // Nor with it closed: a file of it is in use. Nobody says when it will be written, as after a
  // refusal main only tries again once the program has been opened.
  stillWaits: boolean
  isOpen: () => Promise<boolean>
  // True once there is nothing else to do in the menu.
  applyNow: () => Promise<boolean>
  closeProgram?: () => Promise<boolean>
  discard: () => Promise<void>
}

export function useRekordboxQueue(
  line: QueueLine,
  onDiscarded: (paths: string[]) => void,
  onWritten: (written: RekordboxQueueWritten[]) => void,
  source: QueueSource = REKORDBOX_QUEUE,
  onCreated?: (created: QueuedCreate[]) => void,
  onUnfiled?: (unfiled: RekordboxQueueUnfiled[]) => void,
): QueueHandle {
  const queryClient = useQueryClient()
  const { t: tr } = useTranslation()
  const [state, setState] = useState<RekordboxQueueState>(NOTHING)
  const brokeNow = useRef(state.broke)
  brokeNow.current = state.broke
  const [notices, setNotices] = useState<QueueNotice[]>([])
  const [busy, setBusy] = useState(false)
  const [unmet, setUnmet] = useState<'open' | 'waiting' | null>(null)
  const closeNotice = useCallback(
    (key: string) => setNotices((kept) => kept.filter((n) => n.key !== key)),
    [],
  )
  const keep = useCallback((added: QueueNotice[]) => {
    if (added.length === 0) return
    const keys = new Set(added.map((n) => n.key))
    setNotices((kept) => [...kept.filter((n) => !keys.has(n.key)), ...added])
  }, [])
  const tell = useCallback(
    (added: QueueNotice[]) => {
      keep(added)
      for (const { text, why, rows } of added)
        line.announce(
          [text, why, ...rows.flatMap((r) => [r.title, r.sub])].filter(Boolean).join(' · '),
        )
    },
    [keep, line],
  )
  // Activity has it once the pill lets it go. What a conversion could not point at its new files is
  // left out, as main writes its row.
  const tellRefused = useCallback(
    (added: QueueNotice[]) => {
      tell(added)
      for (const { tone, text, why } of added)
        if (tone === 'bad') line.record({ text, ...(why && { why }) })
    },
    [tell, line],
  )

  useEffect(() => {
    let live = true
    let pushed = false
    void source
      .read()
      .then((s) => {
        if (live && !pushed) setState(s)
      })
      .catch((e: unknown) => {
        window.api.logError(
          `${source.name}: first read failed (${e instanceof Error ? e.message : String(e)})`,
        )
      })
    const off = source.onChanged((s) => {
      pushed = true
      setState(s)
      // Kept, it would be said of the next change that waits, which nobody asked to write yet.
      if (s.items.length === 0) setUnmet(null)
    })
    return () => {
      live = false
      off()
    }
  }, [source])

  const reread = useCallback(
    () =>
      Promise.all([
        ...DJ_PROGRAMS.map((p) =>
          queryClient.invalidateQueries({ queryKey: [SOURCE_PROGRAMS[p].membershipKey] }),
        ),
        queryClient.invalidateQueries({ queryKey: ['source-tree'] }),
        queryClient.invalidateQueries({ queryKey: ['source-playlist'] }),
        queryClient.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] }),
        ...rereadTrackFileQueries(queryClient),
        queryClient.invalidateQueries({ queryKey: ['source-collection', source.program] }),
      ]),
    [queryClient, source],
  )

  // What the DJ asked for is said, and read aloud where it would take the only way back of
  // something else off the line.
  const sayAsked = useCallback<QueueLine['say']>(
    (message) => {
      if (!line.getState().message?.onlyWayBack) return line.say(message)
      line.announce(message.text)
      return () => {}
    },
    [line],
  )
  const askedToClose = useRef(false)
  const announce = useCallback(
    (
      applied: RekordboxQueueApplied | null,
      sayDone: QueueLine['say'] = sayAsked,
      asked = false,
    ) => {
      if (!applied) return
      askedToClose.current = false
      setUnmet(null)
      const confirmedByEditor = !('refused' in applied) && claimCueSave(source.program, applied)
      const {
        done,
        unknown,
        notices: left,
      } = appliedResult(
        tr,
        confirmedByEditor ? { ...applied, tracks: 0, changes: 0 } : applied,
        source.words,
      )
      if (done) sayDone({ text: done, tone: 'done', testid: 'rekordbox-edit-notice' })
      if (!('refused' in applied) && !applied.rest) closeNotice(REFUSED_KEY)
      if (unknown) {
        // One failure says both things: that the last write is not known and what went in before.
        const refused = left.find(({ key }) => key === REFUSED_KEY)
        announceUnknown(source.program, {
          broke: applied.broke ?? unknownStores(source.program),
          queue: true,
          ...(asked && { asked }),
          ...(refused && { text: refused.text, why: refused.why }),
        })
        keep(left.filter((n) => n === refused))
        tellRefused(left.filter((n) => n !== refused))
      } else tellRefused(left)
      if ('written' in applied) onWritten(applied.written)
      if ('cues' in applied && applied.cues) keepQueueWritten(applied.cues)
      if ('created' in applied && applied.created) onCreated?.(applied.created)
      if ('unfiled' in applied && applied.unfiled) onUnfiled?.(applied.unfiled)
      void reread()
    },
    [tr, sayAsked, keep, tellRefused, closeNotice, reread, onWritten, source, onCreated, onUnfiled],
  )

  useEffect(
    () =>
      source.onApplied((applied) =>
        announce(applied, askedToClose.current ? sayAsked : line.arrive),
      ),
    [source, announce, sayAsked, line],
  )

  useEffect(
    () =>
      source.onIssue((issue) => {
        if (issue.blocked === 'write-unknown')
          announceUnknown(source.program, {
            broke: brokeNow.current ?? unknownStores(source.program),
          })
        else tell(issueNotices(tr, issue, source.words))
      }),
    [source, tell, tr],
  )

  useEffect(() => {
    void source.ready().catch(() => undefined)
  }, [source])

  const tellUnmet = useCallback(
    (why: 'open' | 'waiting') => {
      setUnmet(why)
      line.announce(
        why === 'open'
          ? tr('queuePill.stillOpen', { program: source.words.program })
          : tr('queuePill.stillWaits'),
      )
    },
    [line, tr, source],
  )

  const applyNow = useCallback(async () => {
    setBusy(true)
    setUnmet(null)
    try {
      const applied = await source.applyNow()
      if (applied === false) {
        tellUnmet('open')
        return false
      }
      announce(applied, sayAsked, true)
      const refusal = applied && ('refused' in applied ? applied.refused : applied.rest)
      if (refusal && waits(refusal)) {
        tellUnmet((await source.isOpen().catch(() => false)) ? 'open' : 'waiting')
        return false
      }
    } catch {
      tellRefused([refusedNotice(tr, 'write-failed', source.words)])
    } finally {
      setBusy(false)
    }
    return true
  }, [announce, sayAsked, tellRefused, tellUnmet, tr, source])

  // Once closed, main finds it out by itself and writes what waits.
  const closeProgram = useCallback(async () => {
    setBusy(true)
    setUnmet(null)
    // Closed by hand since its menu was drawn, there is nothing to close and only the write is left.
    if (!(await source.isOpen().catch(() => true))) return applyNow()
    askedToClose.current = true
    const closed = (await source.quit?.().catch(() => false)) ?? false
    setBusy(false)
    if (!closed) {
      askedToClose.current = false
      tellUnmet('open')
    }
    return closed
  }, [applyNow, tellUnmet, source])

  const discard = useCallback(async () => {
    const paths = state.items.flatMap((i) =>
      i.key.startsWith('track:') ? [i.key.slice('track:'.length)] : [],
    )
    try {
      await source.discard()
    } catch {
      tellRefused([refusedNotice(tr, 'write-failed', source.words)])
      return
    }
    askedToClose.current = false
    setUnmet(null)
    closeNotice(REFUSED_KEY)
    onDiscarded(paths)
    void reread()
  }, [state, onDiscarded, reread, tellRefused, closeNotice, tr, source])

  // One object while nothing changes, so the pills built with it are not drawn anew.
  return useMemo(
    () => ({
      state,
      notices,
      closeNotice,
      busy,
      stillOpen: unmet === 'open',
      stillWaits: unmet === 'waiting',
      isOpen: source.isOpen,
      applyNow,
      ...(source.quit && { closeProgram }),
      discard,
    }),
    [state, notices, closeNotice, busy, unmet, source, applyNow, closeProgram, discard],
  )
}
