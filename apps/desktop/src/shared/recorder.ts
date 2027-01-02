// The recorder: what the main process, which owns it, tells the page.

export interface RecorderInput {
  // Two inputs can share a name. The id is unique, and the same the next time.
  id: string
  name: string
  channels: number
  // The one the device has now, whatever program chose it.
  rate: number
  // The ones it can be asked for, out of those for music.
  rates: number[]
  default: boolean
}

// What an expert sets and everybody else leaves alone. It holds for every recording, whichever
// window it is started from.
export interface RecorderOptions {
  // Not before the input sounds.
  onSound: boolean
  // Null leaves the device at the one it has.
  rate: number | null
  // Null is the usual folder.
  folder: string | null
}

export const RECORDER_DEFAULTS: RecorderOptions = { onSound: false, rate: null, folder: null }

export function normalizeRecorderOptions(value: unknown): RecorderOptions | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { onSound, rate, folder } = value as Record<string, unknown>
  return {
    onSound: onSound === true,
    rate: typeof rate === 'number' ? rate : null,
    folder: typeof folder === 'string' && folder ? folder : null,
  }
}

export interface Recording {
  path: string
  rate: number
  seconds: number
  // How deep the samples really were, whatever the device calls itself. Null when nobody could
  // tell, as in a recording that was cut short.
  bits: number | null
  peak: number
  clips: number
  // Frames that never came, or that the disk was too slow for. They are silence in the file. Null
  // as in bits.
  lost: number | null
  // How many times the computer was too busy to take the sound. Something can be missing there even
  // when `lost` is 0, because it is not always known how much. Null as in bits.
  overloads: number | null
  why: 'asked' | 'device' | 'write' | 'closed'
}

export type RecorderProblem = 'permission' | 'noInputs' | 'device' | 'write' | 'missing'

// What is being done with the finished recording, which takes no other answer meanwhile. Late is
// when its disk does not answer in the time a person waits for something.
export type RecorderGoing = 'naming' | 'discarding' | 'discardingLate' | 'notDiscarded'

// What comes of a recording after its answer was given.
export type RecorderNews =
  // Its name landed when it had already been handed over under the one before.
  | { what: 'named'; path: string; to: string }
  | { what: 'notNamed'; path: string; name: string }
  // With no window left to say it in. It is still listed for the next start.
  | { what: 'notDiscarded'; path: string }

export interface RecorderState {
  supported: boolean
  // Waiting is a recording asked for that has not begun, as nothing sounds yet.
  phase: 'off' | 'listening' | 'waiting' | 'recording' | 'paused' | 'done'
  inputs: RecorderInput[]
  input: string | null
  // Counted from 0, as in pairsOf.
  pair: number
  rate: number
  // As of the last change of phase. RecorderLevels brings the running time.
  seconds: number
  clipped: boolean
  recording: Recording | null
  // Null while it waits for an answer.
  going: RecorderGoing | null
  problem: RecorderProblem | null
  // Something the DJ has to know of a recording that goes on all the same: the folder chosen could
  // not be written, and it is in the usual one.
  notice: 'folder' | null
  options: RecorderOptions
  usualFolder: string
}

export interface RecorderLevels {
  // One per channel of the device, not only those of the chosen pair.
  peaks: number[]
  // The highest of the chosen pair since it is listened to or its recording began.
  peak: number
  seconds: number
}

export interface RecorderApi {
  state: () => Promise<RecorderState>
  // Asks for the microphone permission, lists the inputs and listens to one.
  open: () => Promise<void>
  // Stops listening, unless it is recording.
  close: () => Promise<void>
  choose: (id: string, pair: number) => Promise<void>
  start: () => Promise<void>
  pause: () => Promise<void>
  resume: () => Promise<void>
  // Done once the file is closed.
  stop: () => Promise<void>
  clearClip: () => Promise<void>
  // Nothing changes while there is a recording, waiting or not.
  setOptions: (patch: Partial<RecorderOptions>) => Promise<void>
  // Asks for a folder in the dialog of the system and keeps it.
  pickFolder: () => Promise<void>
  // The path it has now, which is the one before when the name fails or is late, or null when
  // there is no finished recording to keep.
  keep: (name: string) => Promise<string | null>
  // How it goes is in the state.
  discard: () => Promise<void>
  // The recordings nobody kept nor discarded whose file can be read now. Each one comes back
  // until the page settles it.
  pending: () => Promise<Recording[]>
  // The page has taken charge of this one. With a second path it has not yet, and it is that file
  // the one to hand over from then on.
  settle: (path: string, movedTo?: string) => Promise<void>
  openPrivacy: () => Promise<void>
  onState: (cb: (state: RecorderState) => void) => () => void
  onLevels: (cb: (levels: RecorderLevels) => void) => () => void
  onNews: (cb: (news: RecorderNews) => void) => () => void
}

export const pairsOf = (channels: number): string[] =>
  Array.from({ length: Math.ceil(channels / 2) }, (_, pair) => {
    const left = pair * 2 + 1
    return left < channels ? `${left}/${left + 1}` : `${left}`
  })

// A mixer can send the same mix on several pairs, sample by sample, so the first one will do.
export const firstSounding = (pairPeaks: number[]): number =>
  Math.max(0, pairPeaks.indexOf(Math.max(...pairPeaks)))

// With no memory of this desk, the one with most channels is the mixer and not the webcam.
export const preferredInput = (inputs: RecorderInput[], saved?: string): RecorderInput | null =>
  inputs.find((i) => i.id === saved) ??
  inputs.reduce<RecorderInput | null>(
    (best, i) => (best && best.channels >= i.channels ? best : i),
    null,
  )
