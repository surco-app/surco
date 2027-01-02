import { useQueryClient } from '@tanstack/react-query'
import { AudioLines, CircleAlert, Loader2, Mic, RefreshCw, Usb } from 'lucide-react'
import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DjProgram } from '../../../shared/djProgram'
import type { QuitAsk } from '../../../shared/quitApi'
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '../lib/buttons'
import { keptDrafts } from '../lib/cueSession'
import { twinSettingsOf } from '../lib/cueTwins'
import {
  quitSaveRunning,
  quitSaveSettled,
  readsOtherAudio,
  saveAllCueDrafts,
} from '../lib/saveCueDrafts'
import { useAppSettings } from '../lib/settingsContext'
import { djCloseQuestionShowing } from './DjCloseConfirm'
import { ModalExit, ModalShell } from './ModalShell'

export interface QuitTrack {
  title: string
  artist: string
}

interface Question {
  ask: QuitAsk
  // The titles sounding when the question came, read then so the line never changes under the DJ.
  sounding: string[]
  tracks: (QuitTrack & { contentId: string })[]
  // An earlier Save and quit the DJ cancelled is still writing; what is pending is only
  // known once it lands.
  waiting: boolean
  failed?: SaveFailure
}

export type SaveFailure = DjProgram | 'unknown'

const SHOWN_TRACKS = 5

export const SAVE_FAILED: Record<DjProgram, string> = {
  rekordbox: 'editor.cues.saveFailed',
  engine: 'editor.cues.engine.saveFailed',
  traktor: 'editor.cues.traktor.saveFailed',
  serato: 'editor.cues.serato.saveFailed',
  virtualdj: 'editor.cues.virtualdj.saveFailed',
}

// A long translation («Ohne Speichern beenden») wrapped a label onto three lines. Labels stay
// on one line and the dialog widens for them instead: German's row measures about 580 px.
// Drawn as a plain alert: no frame of its own (the modal shadow carries the edge), the way out
// as plain text and the one action filled, all together on the right.
const PANEL = 'w-fit min-w-[440px] max-w-[600px] rounded-2xl bg-[var(--color-panel)] p-6'
const SECONDARY = `${SECONDARY_BUTTON} whitespace-nowrap`
const PRIMARY = `${PRIMARY_BUTTON} whitespace-nowrap`

// The main process's "quit with work pending?" question, in Surco's own dialog so it can
// name the tracks whose cues would be lost and save them before quitting.
export function QuitConfirm({
  trackOf,
  nowPlaying,
}: {
  trackOf: (path: string) => QuitTrack | undefined
  nowPlaying: () => string[]
}): React.JSX.Element {
  const [question, setQuestion] = useState<Question | null>(null)
  const answered = useRef(new Set<number>())
  const asked = useRef(new Set<number>())
  // Kept by hand, not from each render: a question arrives over IPC and an earlier save can
  // land before React draws it, and that save's reply must still find it current.
  const currentId = useRef<number | undefined>(undefined)
  const client = useQueryClient()

  const answer = useCallback((id: number, quit: boolean): void => {
    if (answered.current.has(id)) return
    answered.current.add(id)
    window.api.quit.answer(id, quit)
    if (currentId.current === id) currentId.current = undefined
    setQuestion((q) => (q?.ask.id === id ? null : q))
  }, [])

  useEffect(() => {
    // Taken once per question: saving empties the drafts, and the dialog must not change
    // under the DJ in the frames between the save and its exit. A track whose program analysed
    // another audio is never saved (its cues would land on the wrong audio), so it is not one
    // the dialog can promise; the draft it kept from before Surco knew goes with the quit.
    const pendingTracks = (): Question['tracks'] =>
      keptDrafts()
        .filter(({ contentId }) => !readsOtherAudio(client, contentId))
        .map(({ contentId, path, label }) => ({
          contentId,
          ...(trackOf(path) ?? { title: label, artist: '' }),
        }))
    // Main's count of unsaved cues is only what this page reported, so with no draft left,
    // nothing running, no recording and no music playing, quitting loses nothing and there is
    // nothing to ask.
    const losesNothing = (ask: QuitAsk, tracks: Question['tracks']): boolean =>
      tracks.length === 0 && ask.running === 0 && !ask.exporting && !ask.recording && !ask.playing
    return window.api.quit.onAsk((ask) => {
      const tracks = pendingTracks()
      // A save running with no track left unsaved has nothing to do with this question.
      const waiting = quitSaveRunning() && tracks.length > 0
      if (!waiting && losesNothing(ask, tracks)) {
        answered.current.add(ask.id)
        window.api.quit.answer(ask.id, true)
        return
      }
      asked.current.add(ask.id)
      currentId.current = ask.id
      setQuestion({ ask, tracks, waiting, sounding: ask.playing ? nowPlaying() : [] })
      if (!waiting) return
      void quitSaveSettled().then((result) => {
        if (answered.current.has(ask.id) || currentId.current !== ask.id) return
        const left = pendingTracks()
        if (losesNothing(ask, left)) return answer(ask.id, true)
        const failed = result?.ok === false ? (result.program ?? 'unknown') : undefined
        setQuestion((q) =>
          q?.ask.id === ask.id ? { ...q, tracks: left, waiting: false, failed } : q,
        )
      })
    })
  }, [trackOf, nowPlaying, answer, client])
  useEffect(
    () =>
      window.api.quit.onWithdrawn((id) => {
        answered.current.add(id)
        if (currentId.current === id) currentId.current = undefined
        setQuestion((q) => (q?.ask.id === id ? null : q))
      }),
    [],
  )

  // Main stops waiting for its native fallback once the dialog says it is up, so a question
  // still open when this goes away (the error screen replacing the app) is answered no, or
  // the quit would hang until Force Quit.
  useEffect(
    () => () => {
      for (const id of asked.current) {
        if (answered.current.has(id)) continue
        answered.current.add(id)
        window.api.quit.answer(id, false)
      }
    },
    [],
  )

  // Listening from mount, as DjCloseConfirm does, before any sheet that adds its own capture
  // listener on window once opened, so one Escape answers only this and never also closes
  // the sheet behind it. A DJ close question a save raised sits on top, and its Escape is its own.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const id = currentId.current
      if (e.key !== 'Escape' || id === undefined || djCloseQuestionShowing()) return
      e.preventDefault()
      e.stopImmediatePropagation()
      answer(id, false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [answer])

  return (
    <ModalExit>
      {question && <QuitDialog key={question.ask.id} question={question} answer={answer} />}
    </ModalExit>
  )
}

function QuitDialog({
  question: { ask, tracks, waiting, sounding, failed: earlierFailed },
  answer,
}: {
  question: Question
  answer: (id: number, quit: boolean) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const client = useQueryClient()
  const settings = useAppSettings()
  const [savingHere, setSaving] = useState(false)
  const saving = savingHere || waiting
  // Until the DJ saves from this dialog, the failure shown is the earlier save's, if it failed.
  const [ownFailure, setFailed] = useState<SaveFailure | null | undefined>(undefined)
  const failed = ownFailure === undefined ? (earlierFailed ?? null) : ownFailure
  const saveRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const busy = ask.running > 0 || ask.exporting || ask.recording
  const cues = tracks.length > 0

  // After the shell's focus trap. Enter saves when only cues are at stake, but a conversion
  // can have run for minutes, so then a reflex Enter only cancels.
  // While an earlier save runs Save does nothing, so Enter cancels then too.
  // With only music playing, Enter keeps it playing.
  useEffect(() => {
    ;(busy || waiting || !cues ? cancelRef : saveRef).current?.focus()
  }, [busy, waiting, cues])

  // Sent once the dialog is up and not when the question arrives: main then shows its window
  // and stops waiting to ask in the native box instead.
  useEffect(() => window.api.quit.seen(ask.id), [ask.id])

  const savingNow = useRef(false)
  const save = async (): Promise<void> => {
    if (savingNow.current || waiting) return
    savingNow.current = true
    setSaving(true)
    setFailed(null)
    const { rekordboxDbPath, engineLibraryDir, traktorNmlPath } = settings
    const result = await saveAllCueDrafts(client, {
      ...twinSettingsOf(settings),
      rekordboxDbPath,
      engineLibraryDir,
      traktorNmlPath,
    })
    if (result.ok) return answer(ask.id, true)
    savingNow.current = false
    setSaving(false)
    setFailed(result.program ?? 'unknown')
  }

  const discard = (primary: boolean): React.JSX.Element => (
    <button
      type="button"
      data-testid="quit-discard"
      disabled={savingHere}
      onClick={() => answer(ask.id, true)}
      className={primary ? PRIMARY : SECONDARY}
    >
      {tr(cues ? 'quit.discard' : busy ? 'quit.quitAnyway' : 'quit.quit')}
    </button>
  )

  const list = cues && (
    <ul className={`${busy ? 'mt-2 ml-[26px]' : 'mt-4'} flex flex-col gap-0.5 text-section`}>
      {tracks.slice(0, SHOWN_TRACKS).map((track) => (
        <li
          key={track.contentId}
          data-testid="quit-track"
          className="flex min-w-0 items-baseline gap-2 rounded-lg bg-[color-mix(in_srgb,var(--color-fg)_4%,transparent)] px-2.5 py-[5px]"
        >
          <span className="shrink truncate font-medium">{track.title}</span>
          <span className="shrink-[2] truncate text-fg-faint">{track.artist}</span>
        </li>
      ))}
      {tracks.length > SHOWN_TRACKS && (
        <li data-testid="quit-more" className="px-2.5 py-[5px] text-fg-faint">
          {tr('quit.more', { count: tracks.length - SHOWN_TRACKS })}
        </li>
      )}
    </ul>
  )

  return (
    <ModalShell
      onClose={() => answer(ask.id, false)}
      backdropTestId="quit-backdrop"
      dialogTestId="quit-dialog"
      backdropCloses={false}
      labelledBy="quit-title"
      className={PANEL}
    >
      {/* Zero intrinsic width, so only the buttons decide how wide the dialog grows. */}
      <div className="w-0 min-w-full">
        <h2 id="quit-title" className="break-words text-base font-semibold">
          {tr(busy ? 'quit.busyTitle' : cues ? 'quit.cuesTitle' : 'quit.playingTitle')}
        </h2>
        {busy ? (
          <div className="mt-3 flex flex-col gap-2 text-sm text-fg-dim">
            {ask.running > 0 && (
              <Line testId="quit-converting" icon={RefreshCw}>
                {tr('quit.converting', { count: ask.running })}
              </Line>
            )}
            {ask.exporting && (
              <Line testId="quit-usb" icon={Usb}>
                {tr('quit.usb')}
              </Line>
            )}
            {ask.recording && (
              <Line testId="quit-recording" icon={Mic}>
                {tr('quit.recording')}
              </Line>
            )}
            {cues && (
              <Line testId="quit-cues" icon={AudioLines}>
                {tr('quit.cues')}
              </Line>
            )}
          </div>
        ) : cues ? (
          <p className="mt-2 break-words text-sm leading-6 text-fg-dim">{tr('quit.cuesMessage')}</p>
        ) : (
          sounding.length > 0 && (
            <p
              data-testid="quit-playing"
              className="mt-2 break-words text-sm leading-6 text-fg-dim"
            >
              {sounding.length > 1
                ? tr('quit.playingDecks')
                : tr('quit.playingOne', { title: sounding[0] })}
            </p>
          )
        )}
        {list}
        {failed && (
          <p
            role="alert"
            className="mt-4 flex items-center gap-2 text-section text-[var(--color-danger)]"
          >
            <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
            {tr(failed === 'unknown' ? 'quit.saveFailed' : SAVE_FAILED[failed])}
          </p>
        )}
      </div>
      <div className="mt-6 flex items-center justify-end gap-2">
        {cues && discard(false)}
        <button
          ref={cancelRef}
          type="button"
          data-testid="quit-cancel"
          onClick={() => answer(ask.id, false)}
          className={SECONDARY}
        >
          {tr(
            cues
              ? 'common.cancel'
              : ask.running > 0
                ? 'quit.keepConverting'
                : ask.exporting
                  ? 'quit.keepExporting'
                  : ask.recording
                    ? 'quit.keepRecording'
                    : 'quit.keepListening',
          )}
        </button>
        {cues ? (
          <button
            ref={saveRef}
            type="button"
            data-testid="quit-save"
            aria-busy={saving}
            onClick={() => void save()}
            className={`${PRIMARY} relative`}
          >
            {/* The label stays under the spinner so the button never changes width. */}
            <span
              data-testid="quit-save-label"
              style={{ visibility: saving ? 'hidden' : 'visible' }}
            >
              {tr('quit.save')}
            </span>
            {saving && (
              <Loader2
                data-testid="quit-saving"
                aria-label={tr('quit.saving')}
                className="absolute inset-0 m-auto size-4 animate-spin"
              />
            )}
          </button>
        ) : (
          discard(true)
        )}
      </div>
    </ModalShell>
  )
}

function Line({
  testId,
  icon: Icon,
  children,
}: {
  testId: string
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div data-testid={testId} className="flex items-center gap-2.5">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-warn" />
      <span>{children}</span>
    </div>
  )
}
