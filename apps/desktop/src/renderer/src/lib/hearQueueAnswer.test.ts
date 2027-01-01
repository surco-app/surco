import { afterEach, expect, it, vi } from 'vitest'
import type { RekordboxQueueApplied } from '../../../shared/types'
import { hearQueueAnswer } from './hearQueueAnswer'

afterEach(() => vi.unstubAllGlobals())

const applied = (cues: string[], rest?: 'write-failed'): RekordboxQueueApplied => ({
  tracks: cues.length,
  changes: 0,
  notices: [],
  written: [],
  cues,
  ...(rest && { rest }),
})

function hearing() {
  let say: (applied: RekordboxQueueApplied) => void = () => {}
  vi.stubGlobal('window', {
    api: {
      dj: {
        onCueQueueApplied: (_: string, cb: typeof say) => {
          say = cb
          return () => {}
        },
      },
    },
  })
  const answer = hearQueueAnswer({
    contentId: 'serato:/m/a.wav',
    path: '/m/a.wav',
    label: 'Alpha',
  })
  return { say: (a: RekordboxQueueApplied) => say(a), answer }
}

// The next batch is of another track: taken as this one's answer, cues that are in the program
// would be told as not saved, and the DJ would mark them again.
it.each([applied(['/m/b.wav']), applied([], 'write-failed'), { refused: 'write-failed' } as const])(
  'keeps that the save went in when what comes after does not name it',
  (later) => {
    const { say, answer } = hearing()
    say(applied(['/m/a.wav']))
    say(later)
    expect(answer()).toBe('written')
  },
)

// What went in was an older save, and this one came after it.
it('tells it turned down when a later notice names the track', () => {
  const { say, answer } = hearing()
  say(applied(['/m/a.wav']))
  say({ ...applied([]), notices: [{ code: 'cues-changed', track: 'Alpha' }] })
  expect(answer()).toBe('turnedDown')
})

// It may be of a save asked for before this one.
it('goes by the last word until the save goes in', () => {
  const { say, answer } = hearing()
  say(applied(['/m/b.wav']))
  say({ refused: 'write-failed' })
  expect(answer()).toBe('refused')
  say(applied(['/m/a.wav']))
  expect(answer()).toBe('written')
})
