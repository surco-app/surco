// The recorder: what the main process, which owns it, tells the page.

export interface RecorderInput {
  // Two inputs can share a name. The id is unique, and the same the next time.
  id: string
  name: string
  channels: number
  rate: number
  default: boolean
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
  // Samples the disk was too slow for. They are silence in the file. Null as in bits.
  lost: number | null
  why: 'asked' | 'device' | 'write' | 'closed'
}

export type RecorderProblem = 'permission' | 'noInputs' | 'device' | 'write' | 'missing'

export interface RecorderState {
  supported: boolean
  phase: 'off' | 'listening' | 'recording' | 'paused' | 'done'
  inputs: RecorderInput[]
  input: string | null
  // Counted from 0, as in pairsOf.
  pair: number
  rate: number
  // As of the last change of phase. RecorderLevels brings the running time.
  seconds: number
  clipped: boolean
  recording: Recording | null
  problem: RecorderProblem | null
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
  // The final path, or null when there is no finished recording to keep.
  keep: (name: string) => Promise<string | null>
  discard: () => Promise<void>
  // The recordings nobody kept nor discarded whose file can be read now. Each one comes back
  // until the page settles it.
  pending: () => Promise<Recording[]>
  // The page has taken charge of this one.
  settle: (path: string) => Promise<void>
  openPrivacy: () => Promise<void>
  onState: (cb: (state: RecorderState) => void) => () => void
  onLevels: (cb: (levels: RecorderLevels) => void) => () => void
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
