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

function gapOf({ lost, overloads, rate }: Recording, tr: TFunction, language: string): string {
  if (lost === null) return tr('recorder.gapUnknown')
  if (lost === 0) return overloads ? tr('recorder.gapMaybe') : ''
  const seconds = lost / rate
  const sec = (value: number, digits: number): string => formatUpTo(value, digits, language)
  if (seconds < SHORTEST_GAP)
    return tr('recorder.gapUnder', {
      span: tr('usbExport.span.sec', { sec: sec(SHORTEST_GAP, 1) }),
    })
  const whole = Math.round(seconds)
  const span =
    whole < 60
      ? tr('usbExport.span.sec', { sec: sec(seconds, 1) })
      : tr('usbExport.span.minSec', { min: Math.floor(whole / 60), sec: whole % 60 })
  return tr('recorder.gap', { span })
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
