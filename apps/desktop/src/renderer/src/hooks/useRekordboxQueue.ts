import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type CueProgram, DJ_PROGRAMS } from '../../../shared/djProgram'
import type {
  QueuedCreate,
  RekordboxQueueApplied,
  RekordboxQueueState,
  RekordboxQueueUnfiled,
  RekordboxQueueWritten,
  RekordboxSyncIssue,
} from '../../../shared/types'
import type { ActionLineStore } from '../lib/actionLine'
import { askToApply } from '../lib/appliesLater'
import { claimCueSave } from '../lib/cueSaveEcho'
import { keepQueueWritten } from '../lib/cueSession'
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
  applyNow: () => Promise<RekordboxQueueApplied | null>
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
    // An open program would only refuse the write; the waiting notice askToApply raises
    // already says so and offers Close now.
    applyNow: async () => {
      const answers = await askToApply([p])
      if (answers[p] === 'later') return null
      return window.api.dj.applyCueQueue(p)
    },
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
export type QueueLine = Pick<ActionLineStore, 'say' | 'arrive' | 'announce'>

export interface QueueHandle {
  state: RekordboxQueueState
  notices: QueueNotice[]
  closeNotice: (key: string) => void
  applyNow: () => Promise<void>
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
  const [notices, setNotices] = useState<QueueNotice[]>([])
  const closeNotice = useCallback(
    (key: string) => setNotices((kept) => kept.filter((n) => n.key !== key)),
    [],
  )
  const keep = useCallback(
    (added: QueueNotice[]) => {
      if (added.length === 0) return
      const keys = new Set(added.map((n) => n.key))
      setNotices((kept) => [...kept.filter((n) => !keys.has(n.key)), ...added])
      for (const { text, why, detail, rows } of added)
        line.announce(
          [text, why, detail, ...rows.flatMap((r) => [r.title, r.sub])].filter(Boolean).join(' · '),
        )
    },
    [line],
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

  const announce = useCallback(
    (applied: RekordboxQueueApplied | null, tell: QueueLine['say'] = line.say) => {
      if (!applied) return
      const confirmedByEditor = !('refused' in applied) && claimCueSave(source.program, applied)
      const {
        done,
        onHold,
        notices: left,
      } = appliedResult(
        tr,
        confirmedByEditor ? { ...applied, tracks: 0, changes: 0 } : applied,
        source.words,
      )
      if (done) tell({ text: done, tone: 'done', testid: 'rekordbox-edit-notice' })
      if (onHold) line.announce(onHold)
      if (!('refused' in applied) && !applied.rest) closeNotice(REFUSED_KEY)
      keep(left)
      if ('written' in applied) onWritten(applied.written)
      if ('cues' in applied && applied.cues) keepQueueWritten(applied.cues)
      if ('created' in applied && applied.created) onCreated?.(applied.created)
      if ('unfiled' in applied && applied.unfiled) onUnfiled?.(applied.unfiled)
      void reread()
    },
    [tr, line, keep, closeNotice, reread, onWritten, source, onCreated, onUnfiled],
  )

  useEffect(
    () => source.onApplied((applied) => announce(applied, line.arrive)),
    [source, announce, line],
  )

  useEffect(
    () => source.onIssue((issue) => keep(issueNotices(tr, issue, source.words))),
    [source, keep, tr],
  )

  useEffect(() => {
    void source.ready().catch(() => undefined)
  }, [source])

  const applyNow = useCallback(async () => {
    try {
      announce(await source.applyNow())
    } catch {
      keep([refusedNotice(tr, 'write-failed', source.words)])
    }
  }, [announce, keep, tr, source])

  const discard = useCallback(async () => {
    const paths = state.items.flatMap((i) =>
      i.key.startsWith('track:') ? [i.key.slice('track:'.length)] : [],
    )
    try {
      await source.discard()
    } catch {
      keep([refusedNotice(tr, 'write-failed', source.words)])
      return
    }
    closeNotice(REFUSED_KEY)
    onDiscarded(paths)
    void reread()
  }, [state, onDiscarded, reread, keep, closeNotice, tr, source])

  // One object while nothing changes, so the pills built with it are not drawn anew.
  return useMemo(
    () => ({ state, notices, closeNotice, applyNow, discard }),
    [state, notices, closeNotice, applyNow, discard],
  )
}
