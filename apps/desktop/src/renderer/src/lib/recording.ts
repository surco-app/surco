import type { TFunction } from 'i18next'
import type { Recording } from '../../../shared/recorder'
import { formatUpTo } from './numberFormat'

// What a recording has to have brought to be as good as its file.
export const FULL_BITS = 24

// It is of the day it began, which can be the one before.
export function recordingName(
  { seconds }: Recording,
  tr: TFunction,
  language: string,
  endedAt = Date.now(),
): string {
  const date = new Intl.DateTimeFormat(language, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(endedAt - seconds * 1000)
  return tr('recorder.proposedName', { date })
}

// Only the bits that really came. Silence has none, and sometimes nobody could tell.
export function recordingFormat(
  bits: number | null,
  rate: number,
  tr: TFunction,
  language: string,
): string {
  return [
    'WAV',
    ...(bits ? [tr('editor.propBitDepthValue', { bits })] : []),
    `${formatUpTo(rate / 1000, 3, language)} kHz`,
  ].join(' · ')
}

export interface RecordingNote {
  text: string
  // It cut the recording short, and did not only leave something out.
  stopped: boolean
}

const SHORTEST_GAP = 0.1

function spanOf(seconds: number, tr: TFunction, language: string): string {
  const whole = Math.round(seconds)
  return whole < 60
    ? tr('usbExport.span.sec', { sec: formatUpTo(seconds, 1, language) })
    : tr('usbExport.span.minSec', { min: Math.floor(whole / 60), sec: whole % 60 })
}

function gapOf({ lost, overloads, rate }: Recording, tr: TFunction, language: string): string {
  if (lost === null) return tr('recorder.gapUnknown')
  if (lost === 0) return overloads ? tr('recorder.gapMaybe') : ''
  const seconds = lost / rate
  if (seconds < SHORTEST_GAP)
    return tr('recorder.gapUnder', { span: spanOf(SHORTEST_GAP, tr, language) })
  return tr('recorder.gap', { span: spanOf(seconds, tr, language) })
}

// What the DJ would not know by looking at the recording, and nothing when all went well.
export function recordingNotes(
  recording: Recording,
  tr: TFunction,
  language: string,
): RecordingNote[] {
  const { bits, why } = recording
  const notes: RecordingNote[] = []
  const add = (text: string, stopped = false): void => {
    if (text) notes.push({ text, stopped })
  }
  if (why === 'device') add(tr('recorder.stoppedDevice'), true)
  if (why === 'write') add(tr('recorder.stoppedWrite'), true)
  add(gapOf(recording, tr, language))
  if (bits === 0) add(tr('recorder.silent'))
  else if (bits !== null && bits < FULL_BITS) add(tr('recorder.bits', { bits }))
  return notes
}

// The gravest thing there is to tell of the recordings recovered at launch, and nothing when all
// went well. The bar holds no more beside the way back to the last session.
export function recoveredNote(recordings: Recording[], tr: TFunction, language: string): string {
  const seconds = recordings.reduce((sum, { lost, rate }) => sum + (lost ?? 0) / rate, 0)
  if (seconds > 0)
    return tr('recorder.recoveredGap', {
      span: spanOf(Math.max(seconds, SHORTEST_GAP), tr, language),
    })
  // One cut short by its input or its disk can lack what came after.
  const unsure = recordings.some(
    ({ lost, overloads, why }) =>
      lost === null || overloads !== 0 || why === 'device' || why === 'write',
  )
  if (unsure) return tr('recorder.gapMaybe')
  return recordings.flatMap((r) => recordingNotes(r, tr, language))[0]?.text ?? ''
}
