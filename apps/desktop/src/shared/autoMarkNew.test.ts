import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DropInput, DropProposal, DropTaste } from './autoCue'
import { autoMarkNew, type NewTrackMarking } from './autoMarkNew'
import { MIX_IN, normalizeCueFlows, START_AND_END } from './cueFlows'
import { ALL_SLOTS } from './cueRules'
import { CUE_SLOTS } from './cueSlots'

const dropProposals = vi.hoisted(() =>
  vi.fn<(input: DropInput, taste: DropTaste | null) => DropProposal[]>(),
)
vi.mock('./autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./autoCue')>()
  return { ...actual, autoCue: { ...actual.autoCue, dropProposals } }
})

const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const bar = (n: number) => n * 2000
const PHRASES = [{ ms: bar(56), kind: 'up' as const }]

const marking = (over: Partial<NewTrackMarking> = {}): NewTrackMarking => ({
  read: { cues: [], grid: GRID, strong: [], phrases: PHRASES },
  input: { grid: GRID, phrases: PHRASES, words: new Uint16Array(3000) },
  taste: null,
  flowId: MIX_IN.id,
  flows: normalizeCueFlows(undefined),
  quantize: 'beat',
  lettersByTime: false,
  slots: ALL_SLOTS,
  ...over,
})

beforeEach(() => {
  dropProposals.mockReset().mockReturnValue([{ ms: bar(64), sure: true, quietBars: 8 }])
})

describe('autoMarkNew', () => {
  it('returns null when nothing is found, so a track with no break is left as it came', () => {
    dropProposals.mockReturnValue([])
    expect(autoMarkNew(marking())).toBeNull()
  })

  // A ✕ given in the editor before the track was marked is the DJ's answer for that break.
  it('leaves out what the DJ removed with its ✕, and marks nothing when that was all', () => {
    dropProposals.mockReturnValue([
      { ms: bar(64), sure: true, quietBars: 8 },
      { ms: bar(128), sure: true, quietBars: 8 },
    ])
    const calls = (refused: number[]) =>
      autoMarkNew(marking({ refused }))
        ?.filter((c) => c.kind === 0)
        .map((c) => c.ms) ?? null
    expect(calls([bar(64) + 500])).not.toContain(bar(64))
    expect(calls([bar(64) + 500])).toContain(bar(128))
    expect(calls([bar(64), bar(128)])).toBeNull()
  })

  it('keeps the DJ’s loops locked, so marking a new track never moves what they set', () => {
    const loop = { id: 'l', ms: 4000, kind: 1, color: null, loop: true }
    const result = autoMarkNew(marking({ read: { ...marking().read, cues: [loop] } }))
    expect(result).toContainEqual({ id: 'l', ms: 4000, kind: 1, color: null })
  })
})

// A grid can start beats before the music: a break heard there would leave a new track a CALL
// that starts the deck on nothing.
it('leaves a new track as it came when its only break was heard before the sound starts', () => {
  dropProposals.mockReturnValue([{ ms: bar(1), sure: true, quietBars: 8 }])
  expect(autoMarkNew(marking({ read: { ...marking().read, soundFromMs: bar(2) } }))).toBeNull()
})

// rekordbox puts the outro at bar 148: the way out of Entrada y salida is there.
it('gives a new track marked with Entrada y salida its way out where rekordbox’s outro starts', () => {
  const phrases = [...PHRASES, { ms: bar(148), kind: 'outro' as const }]
  const read = { ...marking().read, phrases }
  const result = autoMarkNew(marking({ read, flowId: START_AND_END.id })) ?? []
  expect(result.filter((c) => c.kind !== 0).map((c) => c.ms)).toContain(bar(148))
})

// rekordbox shows only the first 10 CALLs of a track, and the drop's own CALL is what keeps the
// drop: a countdown placed without it would point at a break the track no longer remembers.
describe('autoMarkNew within rekordbox’s ten CALLs', () => {
  it('leaves a new track with ten CALLs as it came, since its drop would have no CALL', () => {
    const loops = Array.from({ length: 10 }, (_, i) => ({
      id: `l${i}`,
      ms: bar(200 + i * 8),
      kind: 0,
      color: null,
      loop: true,
    }))
    const read = { ...marking().read, cues: loops }
    expect(autoMarkNew(marking({ read, slots: CUE_SLOTS.engine }))).not.toBeNull()
    expect(autoMarkNew(marking({ read, slots: CUE_SLOTS.rekordbox }))).toBeNull()
  })
})
