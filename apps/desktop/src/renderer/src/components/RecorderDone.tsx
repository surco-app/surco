import type React from 'react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RecorderGoing, Recording } from '../../../shared/recorder'
import { useCueAudition } from '../hooks/useCueAudition'
import { useActionLine } from '../lib/actionLine'
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '../lib/buttons'
import { formatTime } from '../lib/duration'
import {
  type RecordingNote,
  recordingFormat,
  recordingName,
  recordingNotes,
} from '../lib/recording'
import { AuditionButton } from './AuditionButton'
import { FailureNote } from './FailureNote'
import { Waveform } from './Waveform'

// Pressed this close to the end, Play begins again.
const END_MS = 50

// What to do with a recording once it is stopped, in the place of the view that recorded it.
export function RecorderDone({
  recording,
  elsewhere,
  going,
  onName,
  onFinish,
  onDiscard,
}: {
  recording: Recording
  // It is not in the folder that was chosen.
  elsewhere: boolean
  going: RecorderGoing | null
  // The name it would have if the window closed now.
  onName: (path: string, name: string) => void
  onFinish: (name: string, then: 'split' | 'add') => void
  onDiscard: () => void
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const line = useActionLine()
  const { path, seconds, bits, rate } = recording
  const [proposed] = useState(() => recordingName(recording, tr, i18n.language))
  const [written, setWritten] = useState(proposed)
  const name = written.trim() || proposed
  useEffect(() => onName(path, name), [path, name, onName])
  const nameId = useId()

  // The button that stopped had it and is gone. Not to another button: a second Return would
  // already choose what to do with the recording.
  // And the same when its buttons stop taking an answer.
  const content = useRef<HTMLDivElement>(null)
  const answered = going !== null && going !== 'notDiscarded'
  // biome-ignore lint/correctness/useExhaustiveDependencies: a button that is turned off drops the focus it had
  useLayoutEffect(() => content.current?.focus(), [answered])

  const at = useRef(0)
  const [, moved] = useState(0)
  const { playing, loading, toggle, seek } = useCueAudition(path, true, (ms) => {
    at.current = ms
  })

  const notes: RecordingNote[] = [
    ...recordingNotes(recording, tr, i18n.language),
    ...(elsewhere ? [{ text: tr('recorder.notice.folder'), stopped: false }] : []),
  ]
  const said = notes.map((n) => n.text).join('. ')
  useEffect(() => {
    if (said) line.announce(said)
  }, [said, line])
  const discarded =
    going === 'notDiscarded'
      ? tr('recorder.discardFailed')
      : going === 'discardingLate' && tr('recorder.discardLate')
  useEffect(() => {
    if (discarded) line.announce(discarded)
  }, [discarded, line])

  return (
    <>
      <div
        ref={content}
        tabIndex={-1}
        className="flex min-h-0 flex-1 flex-col outline-none focus-visible:shadow-none"
      >
        <div className="flex h-12 shrink-0 items-center gap-3">
          <AuditionButton
            testid="recorder-hear"
            label={tr('recorder.hear')}
            playing={playing}
            waiting={loading}
            onClick={() => toggle(at.current > seconds * 1000 - END_MS ? 0 : at.current)}
          />
          <span
            data-testid="recorder-time"
            className="text-figure leading-12 font-semibold tabular-nums"
          >
            {formatTime(seconds)}
          </span>
          <span
            data-testid="recorder-format"
            className="ml-auto shrink-0 text-xs whitespace-nowrap text-fg-dim tabular-nums"
          >
            {recordingFormat(bits, rate, tr, i18n.language)}
          </span>
        </div>
        <div className="mt-3 mb-4 h-34 shrink-0 overflow-hidden rounded-lg bg-[var(--color-spectrum-floor)]">
          <Waveform
            inputPath={path}
            active
            tall
            audioDurationSec={seconds}
            playheadSec={at.current / 1000}
            playing={playing}
            clock={() => at.current / 1000}
            onScrub={(sec) => {
              at.current = sec * 1000
              seek(at.current)
              moved(sec)
            }}
          />
        </div>
        <label htmlFor={nameId} className="mb-1.5 shrink-0 text-xs text-fg-dim">
          {tr('recorder.name')}
        </label>
        <input
          id={nameId}
          data-testid="recorder-name"
          value={written}
          placeholder={proposed}
          spellCheck={false}
          onChange={(e) => setWritten(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !answered && !e.nativeEvent.isComposing)
              onFinish(name, 'split')
          }}
          className="h-8 w-full shrink-0 rounded-lg border border-[var(--color-input-border)] bg-[var(--color-field)] px-2.5 text-sm outline-none focus:border-[var(--color-accent)]"
        />
        <div
          data-testid="recorder-notes"
          className="mt-3 grid h-10 shrink-0 grid-cols-2 content-start gap-x-6 gap-y-1 text-xs"
        >
          {notes.map(({ text, stopped }) => (
            <FailureNote key={text} testid="recorder-note" mild={!stopped} text={text} />
          ))}
        </div>
      </div>
      <div className="-mx-6 -mb-3 mt-4 flex shrink-0 items-center gap-2 border-t border-[var(--color-line)] px-6 pt-3 whitespace-nowrap">
        <button
          type="button"
          data-testid="recorder-discard"
          disabled={answered}
          onClick={onDiscard}
          className={`${SECONDARY_BUTTON} -ml-3`}
        >
          {tr('recorder.discard')}
        </button>
        <div className="min-w-0 flex-1 text-xs">
          {discarded && (
            <FailureNote
              testid="recorder-discard-note"
              mild={going === 'discardingLate'}
              text={discarded}
            />
          )}
        </div>
        <button
          type="button"
          data-testid="recorder-add"
          disabled={answered}
          onClick={() => onFinish(name, 'add')}
          className={SECONDARY_BUTTON}
        >
          {tr('recorder.addWhole')}
        </button>
        <button
          type="button"
          data-testid="recorder-split"
          disabled={answered}
          onClick={() => onFinish(name, 'split')}
          className={PRIMARY_BUTTON}
        >
          {tr('trackList.context.splitSide')}
        </button>
      </div>
    </>
  )
}
