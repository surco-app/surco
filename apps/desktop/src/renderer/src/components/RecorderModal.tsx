import { Circle, Pause } from 'lucide-react'
import type React from 'react'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RecorderLevels, RecorderProblem, RecorderState } from '../../../shared/recorder'
import { useMenuEscape } from '../hooks/useMenuEscape'
import { useLevels, useRecorder } from '../hooks/useRecorder'
import { useActionLine } from '../lib/actionLine'
import { stopAuditionsOf } from '../lib/auditionHolds'
import { PRIMARY_BUTTON, SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { formatTime } from '../lib/duration'
import { isWindows } from '../lib/platform'
import { formatDb } from '../lib/quality'
import { FULL_BITS, recordingFormat } from '../lib/recording'
import { ConfirmDialog } from './ConfirmDialog'
import { FailureNote } from './FailureNote'
import { GRADE_MARK } from './LoudnessReadout'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalExit, ModalShell, useModalLeaving } from './ModalShell'
import { RecorderDone } from './RecorderDone'
import { RecorderInputMenu } from './RecorderInputMenu'
import { RecorderMeter } from './RecorderMeter'
import { RecorderOptions } from './RecorderOptions'
import { RecorderWave } from './RecorderWave'
import { Tooltip } from './Tooltip'
import { useFocusHandBack } from './useFocusTrap'
import { ICON_BUTTON } from './vinylLabelStyles'

const WAVE_HEIGHT = 136
const DOT = 'h-3 w-3 shrink-0 rounded-full'

type Levels = RefObject<RecorderLevels | null>

// Records what comes in by an input of the computer. The recorder is in the main process: this
// draws it, and closing the window leaves a recording going.
export function RecorderModal({
  onClose,
  onFinish,
  onName,
}: {
  // With a recording finished in it, whoever closes it also keeps the recording.
  onClose: () => void
  onFinish: (name: string, then: 'split' | 'add') => void
  onName: (path: string, name: string) => void
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const line = useActionLine()
  const { state: now, levels } = useRecorder()
  // What it was closed with sends the recorder back to listening while the window still fades.
  const leaving = useModalLeaving()
  const last = useRef(now)
  if (!leaving) last.current = now
  const state = last.current
  const { phase, pair, rate, problem, notice, clipped } = state
  useEffect(() => {
    void window.api.recorder.open()
    return () => void window.api.recorder.close()
  }, [])

  // Nothing is ready to press yet when it opens, and the focus would stay on the ✕.
  const content = useRef<HTMLDivElement>(null)
  const finished = phase === 'done' ? state.recording : null
  const done = finished !== null
  // biome-ignore lint/correctness/useExhaustiveDependencies: a recording thrown away takes its buttons with it
  useLayoutEffect(() => content.current?.focus(), [done])

  const [asking, setAsking] = useState(false)
  useMenuEscape(asking, () => setAsking(false))
  // The recording that could not be thrown away.
  const [stuck, setStuck] = useState<string | null>(null)
  const discard = (path: string): void => {
    setStuck(null)
    // Windows throws away no file that somebody has open.
    stopAuditionsOf(path)
    void window.api.recorder.discard().catch(() => setStuck(path))
  }

  // Once it is stopped, what went wrong is said of the recording.
  const wrong = !done && problem && tr(`recorder.problem.${problem}`)
  useEffect(() => {
    if (wrong) line.announce(wrong)
  }, [wrong, line])
  useEffect(() => {
    if (phase === 'recording' || phase === 'waiting') line.announce(tr(`recorder.${phase}`))
  }, [phase, line, tr])
  const noted = !done && notice && tr(`recorder.notice.${notice}`)
  useEffect(() => {
    if (noted) line.announce(noted)
  }, [noted, line])
  useEffect(() => {
    if (clipped) line.announce(tr('recorder.clipped'))
  }, [clipped, line, tr])

  // The mark of a clip and the button of the permission go once they have done their job. Not to
  // the button that stops, which a second Return would press.
  const { onFocus, onBlur, handBack } = useFocusHandBack(content)
  // biome-ignore lint/correctness/useExhaustiveDependencies: they are what takes a control away
  useLayoutEffect(() => handBack(), [clipped, problem, handBack])

  const recording = phase === 'recording' || phase === 'paused'
  const taking = recording || phase === 'waiting'
  const pauseLabel = tr(phase === 'paused' ? 'recorder.resume' : 'recorder.pause')

  return (
    <>
      <ModalShell
        onClose={onClose}
        backdropTestId="recorder-backdrop"
        dialogTestId="recorder-modal"
        labelledBy="recorder-title"
        className="flex h-[464px] w-[720px] max-w-[94vw] flex-col rounded-2xl bg-[var(--color-panel)] p-6"
      >
        <ModalHeader id="recorder-title" title={tr('recorder.title')}>
          <ModalCloseButton testid="recorder-close" onClose={onClose} />
        </ModalHeader>
        {finished ? (
          <RecorderDone
            key={finished.path}
            recording={finished}
            elsewhere={notice === 'folder'}
            notDiscarded={stuck === finished.path}
            onName={onName}
            onFinish={onFinish}
            onDiscard={() => setAsking(true)}
          />
        ) : (
          <>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: it only follows the focus of what it holds */}
            <div
              ref={content}
              tabIndex={-1}
              onFocus={onFocus}
              onBlur={onBlur}
              className="flex min-h-0 flex-1 flex-col outline-none focus-visible:shadow-none"
            >
              <div className="flex h-12 shrink-0 items-center gap-3">
                <Dot phase={phase} />
                <Time state={state} levels={levels} />
                <span
                  data-testid="recorder-format"
                  className="ml-auto shrink-0 text-xs whitespace-nowrap text-fg-dim tabular-nums"
                >
                  {phase === 'waiting'
                    ? tr('recorder.waiting')
                    : rate > 0 && recordingFormat(FULL_BITS, rate, tr, i18n.language)}
                </span>
              </div>
              <div className="mt-3 mb-4">
                <RecorderWave levels={levels} height={WAVE_HEIGHT} phase={phase} pair={pair} />
              </div>
              {problem && wrong ? (
                <Problem problem={problem} text={wrong} />
              ) : (
                <div data-testid="recorder-levels" className="flex h-10 shrink-0 gap-3 text-xs">
                  <div className="flex min-w-0 flex-1 flex-col text-fg-dim">
                    {(['left', 'right'] as const).map((side) => (
                      <div key={side} className="flex h-5 items-center gap-2">
                        <span aria-hidden="true" className="w-3 shrink-0">
                          {tr(`recorder.${side}`)}
                        </span>
                        <Side levels={levels} state={state} side={side} />
                      </div>
                    ))}
                  </div>
                  <div className="flex w-26 shrink-0 items-center justify-end">
                    {clipped ? <Clipped /> : <Peak levels={levels} />}
                  </div>
                </div>
              )}
              <div className="relative mt-6 flex shrink-0 items-center gap-3">
                <span className="shrink-0 text-xs text-fg-dim">{tr('recorder.input')}</span>
                <div className="w-60 shrink-0">
                  <RecorderInputMenu
                    state={state}
                    levels={levels}
                    onChoose={(id, next) => void window.api.recorder.choose(id, next)}
                  />
                </div>
                {noted && (
                  <div className="min-w-0 text-xs">
                    <FailureNote mild testid="recorder-notice" text={noted} />
                  </div>
                )}
                <RecorderOptions state={state} />
              </div>
            </div>
            <div className="-mx-6 -mb-3 mt-4 flex shrink-0 items-center justify-end gap-2 border-t border-[var(--color-line)] px-6 pt-3">
              <button
                type="button"
                data-testid="recorder-pause"
                disabled={!recording}
                aria-label={pauseLabel}
                onClick={() =>
                  void (phase === 'paused'
                    ? window.api.recorder.resume()
                    : window.api.recorder.pause())
                }
                className={ICON_BUTTON}
              >
                {phase === 'paused' ? (
                  <Circle className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Pause className="h-4 w-4" aria-hidden="true" />
                )}
                <Tooltip label={pauseLabel} />
              </button>
              <button
                type="button"
                data-testid="recorder-toggle"
                disabled={!taking && phase !== 'listening'}
                onClick={() =>
                  void (taking ? window.api.recorder.stop() : window.api.recorder.start())
                }
                className={`${PRIMARY_BUTTON} grid min-w-24 shrink-0 whitespace-nowrap`}
              >
                {/* Both words share one cell, so the button is as wide as the longer one from the start. */}
                {(['record', 'stop'] as const).map((word) => {
                  const shown = (word === 'stop') === taking
                  return (
                    <span
                      key={word}
                      data-shown={shown}
                      aria-hidden={!shown}
                      className={`col-start-1 row-start-1 ${shown ? '' : 'invisible'}`}
                    >
                      {tr(`recorder.${word}`)}
                    </span>
                  )
                })}
              </button>
            </div>
          </>
        )}
      </ModalShell>
      <ModalExit>
        {asking && finished && (
          <ConfirmDialog
            title={tr('recorder.discardTitle')}
            message={tr('recorder.discardBody')}
            confirmLabel={tr('recorder.discard')}
            destructive
            onConfirm={() => discard(finished.path)}
            onClose={() => setAsking(false)}
          />
        )}
      </ModalExit>
    </>
  )
}

function Dot({ phase }: { phase: RecorderState['phase'] }): React.JSX.Element {
  const { t: tr } = useTranslation()
  if (phase === 'recording')
    return <span role="img" aria-label={tr('recorder.recording')} className={`${DOT} bg-danger`} />
  if (phase === 'paused' || phase === 'waiting')
    return (
      <span
        role="img"
        aria-label={tr(`recorder.${phase}`)}
        className={`${DOT} border-2 border-danger`}
      />
    )
  return <span aria-hidden="true" className={`${DOT} bg-[var(--color-line-strong)]`} />
}

// Written by hand, as the levels bring it.
function Time({
  state: { phase, seconds },
  levels,
}: {
  state: RecorderState
  levels: Levels
}): React.JSX.Element {
  const words = useRef<HTMLSpanElement>(null)
  const write = (now: number): void => {
    if (words.current) words.current.textContent = formatTime(now)
  }
  useLevels(levels, (now) => {
    if (phase === 'recording') write(now.seconds)
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: a phase can begin at the second the last one did, with another written meanwhile
  useLayoutEffect(() => {
    // The state can be older than the last levels, and the time would go back.
    write((phase === 'recording' && levels.current?.seconds) || seconds)
  }, [phase, seconds])
  return (
    <span
      ref={words}
      data-testid="recorder-time"
      className="text-figure leading-12 font-semibold tabular-nums"
    />
  )
}

function Side({
  levels,
  state: { inputs, input, pair },
  side,
}: {
  levels: Levels
  state: RecorderState
  side: 'left' | 'right'
}): React.JSX.Element {
  const left = pair * 2
  const channels = inputs.find((i) => i.id === input)?.channels ?? 0
  // A channel with no partner is recorded on both sides.
  const channel = side === 'right' && left + 1 < channels ? left + 1 : left
  return <RecorderMeter levels={levels} channels={[channel]} />
}

function Peak({ levels }: { levels: Levels }): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const words = useRef<HTMLSpanElement>(null)
  useLevels(levels, ({ peak }) => {
    if (words.current)
      words.current.textContent = `${formatDb(20 * Math.log10(peak), i18n.language)} dB`
  })
  return (
    <span className="relative whitespace-nowrap text-fg-dim tabular-nums">
      <span ref={words} data-testid="recorder-peak" />
      <Tooltip label={tr('recorder.peak')} />
    </span>
  )
}

function Clipped(): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <button
      type="button"
      data-testid="recorder-clipped"
      onClick={() => void window.api.recorder.clearClip()}
      className="press relative -mr-2 flex h-7 items-center gap-1.5 rounded-md px-2 whitespace-nowrap text-danger hover:bg-[var(--color-hover)]"
    >
      <span
        aria-hidden="true"
        data-testid="recorder-clip-mark"
        data-shape={GRADE_MARK.bad.shape}
        className={`shrink-0 ${GRADE_MARK.bad.className}`}
      />
      {tr('recorder.clipped')}
      <Tooltip label={tr('recorder.clearClip')} />
    </button>
  )
}

// In the very place of the levels, so that nothing moves with it.
function Problem({ problem, text }: { problem: RecorderProblem; text: string }): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 text-xs">
      <FailureNote testid="recorder-problem" text={text} />
      {problem === 'permission' && (
        <button
          type="button"
          data-testid="recorder-privacy"
          onClick={() => void window.api.recorder.openPrivacy()}
          className={`${SECONDARY_BUTTON_SMALL} shrink-0 whitespace-nowrap`}
        >
          {tr(isWindows() ? 'recorder.openPrivacyWin' : 'recorder.openPrivacy')}
        </button>
      )}
    </div>
  )
}
