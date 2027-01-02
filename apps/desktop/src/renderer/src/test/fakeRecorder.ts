import { vi } from 'vitest'
import {
  RECORDER_DEFAULTS,
  type RecorderApi,
  type RecorderInput,
  type RecorderLevels,
  type RecorderNews,
  type RecorderState,
} from '../../../shared/recorder'

export const MIXER: RecorderInput = {
  id: 'mixer',
  name: 'Xone:96',
  channels: 12,
  rate: 44_100,
  rates: [44_100, 48_000, 96_000],
  default: false,
}

// The recorder of the main process as the page sees it. The test says what happens there.
export function createFakeRecorder(initial: Partial<RecorderState> = {}) {
  let state: RecorderState = {
    supported: true,
    phase: 'listening',
    inputs: [MIXER],
    input: MIXER.id,
    pair: 0,
    rate: MIXER.rate,
    seconds: 0,
    clipped: false,
    recording: null,
    going: null,
    problem: null,
    notice: null,
    options: RECORDER_DEFAULTS,
    usualFolder: '/Users/dj/Music/Surco Recordings',
    ...initial,
  }
  const onState = new Set<(state: RecorderState) => void>()
  const onLevels = new Set<(levels: RecorderLevels) => void>()
  const onNews = new Set<(news: RecorderNews) => void>()
  const subscribe =
    <T>(all: Set<T>) =>
    (cb: T) => {
      all.add(cb)
      return () => {
        all.delete(cb)
      }
    }
  const api: RecorderApi = {
    state: vi.fn(async () => state),
    open: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    choose: vi.fn(async () => {}),
    start: vi.fn(async () => {}),
    pause: vi.fn(async () => {}),
    resume: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    clearClip: vi.fn(async () => {}),
    setOptions: vi.fn(async () => {}),
    pickFolder: vi.fn(async () => {}),
    keep: vi.fn(async () => null),
    discard: vi.fn(async () => {}),
    pending: vi.fn(async () => []),
    settle: vi.fn(async () => {}),
    openPrivacy: vi.fn(async () => {}),
    onState: subscribe(onState),
    onLevels: subscribe(onLevels),
    onNews: subscribe(onNews),
  }
  return {
    api,
    state: () => state,
    listeners: () => onState.size + onLevels.size,
    set: (patch: Partial<RecorderState>) => {
      state = { ...state, ...patch }
      for (const cb of onState) cb(state)
    },
    news: (news: RecorderNews) => {
      for (const cb of onNews) cb(news)
    },
    levels: (peaks: number[], seconds = 0, peak = Math.max(...peaks)) => {
      for (const cb of onLevels) cb({ peaks, peak, seconds })
    },
  }
}
