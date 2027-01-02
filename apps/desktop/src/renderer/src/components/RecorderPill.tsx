import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useRecorder } from '../hooks/useRecorder'
import { Pill } from './Pill'
import { RecorderDot, RecorderTime } from './RecorderClock'

// A recording that goes on with none of its windows open, and the way back to it.
export function RecorderPill({
  hidden,
  onOpen,
}: {
  hidden: boolean
  onOpen: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { state, levels } = useRecorder()
  const { phase } = state
  const going = phase === 'recording' || phase === 'paused' || phase === 'waiting'
  return (
    <Pill
      testid="recorder-pill"
      hidden={hidden || !going}
      said={going ? `${tr(`recorder.${phase}`)} · ${tr('recorder.back')}` : ''}
      onPress={onOpen}
    >
      <RecorderDot phase={phase} size="h-2.5 w-2.5" />
      {/* As wide from the start as it gets past an hour. */}
      <span className="grid text-left">
        <span
          data-testid="recorder-pill-room"
          aria-hidden="true"
          className="invisible col-start-1 row-start-1 tabular-nums"
        >
          0:00:00
        </span>
        <RecorderTime
          state={state}
          levels={levels}
          testid="recorder-pill-time"
          className="col-start-1 row-start-1"
        />
      </span>
    </Pill>
  )
}
