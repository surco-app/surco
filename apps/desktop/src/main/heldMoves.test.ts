import { describe, expect, it } from 'vitest'
import { chainsOf, type LibraryRow, type MoveDeps, markedSteps, planMoves } from './heldMoves'
import { REPOINT_MOVES, type RekordboxRepoint, SERATO_MOVES } from './rekordboxBatch'
import { NML_MOVES, type QueuedNmlPatch, queuedNmlPatch, traktorFileKey } from './traktorPatchQueue'

const move = (
  from: string,
  to: string,
  shift: number,
  held?: RekordboxRepoint['held'],
): RekordboxRepoint => ({
  from,
  to,
  audio: { cueShiftMs: shift },
  ...(held && { held }),
})

const library = (rows: Record<string, LibraryRow>): MoveDeps<RekordboxRepoint> => ({
  ...REPOINT_MOVES,
  holds: async (_, paths) => paths.map((path) => rows[path]),
})

const plan = async (steps: RekordboxRepoint[], rows: Record<string, LibraryRow>) => {
  const deps = library(rows)
  const [only] = await planMoves('library', chainsOf(steps, deps), deps)
  return only
}
const row = (bytes: number | null): LibraryRow => ({ row: true, bytes })

describe('the moves of one track while its library is on hold', () => {
  // Rewritten twice where it is: a library put back between them holds the file under the one path.
  const TWICE = [move('/a', '/a', -1500, { was: 100, is: 90 }), move('/a', '/a', -1000, { is: 80 })]

  it.each([
    ['all of them, from the first state', 100, -2500],
    ['only the second, from a middle one', 90, -1000],
  ])('asks for %s, so that no cue moves twice', async (_, bytes, shift) => {
    const { moves, unsure } = await plan(TWICE, { '/a': row(bytes) })
    expect(moves.map((r) => r.audio?.cueShiftMs)).toEqual([shift])
    expect(unsure).toBe(false)
  })

  it('asks for nothing once the library is at the last one', async () => {
    expect(await plan(TWICE, { '/a': row(80) })).toMatchObject({ moves: [], there: true })
  })

  // The size is all that tells one state from another. With none that matches, either guess could
  // leave the cues wrong in silence.
  it('moves no cue when it cannot tell which state it is', async () => {
    for (const bytes of [77, null])
      expect(await plan(TWICE, { '/a': row(bytes) })).toMatchObject({ moves: [], unsure: true })
  })

  it('still takes the track to its last file when its cues cannot be told', async () => {
    const steps = [...TWICE, move('/a', '/b', -700)]
    const { moves, unsure } = await plan(steps, { '/a': row(77) })
    expect(unsure).toBe(true)
    expect(moves).toMatchObject([{ from: '/a', to: '/b', audio: { cueShiftMs: 0 } }])
  })

  // The file in the middle is gone by now: the library only needs the last one.
  it('goes from the first file to the last whatever became of the one between', async () => {
    const steps = [
      move('/a', '/b', -1500, { was: 100, is: 90 }),
      move('/b', '/c', -1000, { is: 80 }),
    ]
    expect((await plan(steps, { '/a': row(100) })).moves).toMatchObject([
      { from: '/a', to: '/c', audio: { cueShiftMs: -2500 } },
    ])
  })

  // A list and the row of a track are in different files, and only one of them was put back.
  it('moves a list that is behind its row without touching the cues', async () => {
    const steps = [move('/a', '/b', -1500, { was: 100, is: 90 })]
    const { moves } = await plan(steps, { '/a': { row: false, bytes: null }, '/b': row(90) })
    expect(moves).toMatchObject([{ from: '/a', to: '/b', audio: { cueShiftMs: 0 } }])
  })

  // Serato turns down a file put onto itself, and its rows have nothing else to change.
  it('asks nothing of Serato when a track ends at the file it left', async () => {
    const deps = { ...library({ '/a': row(null) }), ...SERATO_MOVES }
    const steps = [move('/a', '/b', 0, { is: 90 }), move('/b', '/a', 0)]
    const [asked] = await planMoves('library', chainsOf(steps, deps), deps)
    expect(asked).toMatchObject({ moves: [], there: true })
  })

  // A conversion undone and made again starts from the first file.
  it('follows the last way a track went when it starts again from an earlier file', () => {
    const steps = [move('/a', '/b', 0), move('/b', '/c', 0), move('/a', '/d', 0)]
    expect(chainsOf(steps, library({}))).toEqual([[steps[2]]])
  })

  // The write may have gone in before the disk went, so the next try has to look first.
  it('leaves a move whose own write broke to be told by the size the library had', async () => {
    const deps = library({ '/a': row(100) })
    const steps = [move('/a', '/a', -1500)]
    const [asked] = await planMoves('library', chainsOf(steps, deps), deps)
    const kept = markedSteps(asked, 90, deps, true)
    expect(await plan(kept, { '/a': row(90) })).toMatchObject({ moves: [], unsure: false })
    expect((await plan(kept, { '/a': row(100) })).moves).toMatchObject([
      { audio: { cueShiftMs: -1500 } },
    ])
  })
})

describe('the patches of one track of Traktor while its collection is on hold', () => {
  const patch = (p: Partial<QueuedNmlPatch['patch']>): QueuedNmlPatch =>
    queuedNmlPatch({ volume: 'Mac', dir: '/:Music/:', file: 'a.mp3', ...p } as never, '/Music/x')

  it('joins them from the file the collection knows to the last one, adding what each cut', () => {
    const first = patch({ newFile: 'b.aiff', cueShift: { shiftMs: -1500 } })
    const second = patch({ file: 'b.aiff', newFile: 'c.wav', cueShift: { shiftMs: -1000 } })
    const both = NML_MOVES.join(first, second)
    expect(both.from).toBe(traktorFileKey('Mac', '/:Music/:', 'a.mp3'))
    expect(both.patch).toMatchObject({
      file: 'a.mp3',
      newFile: 'c.wav',
      cueShift: { shiftMs: -2500 },
    })
    expect(NML_MOVES.endOf(both)).toBe(traktorFileKey('Mac', '/:Music/:', 'c.wav'))
  })

  it('keeps the folder a track went to when it is converted there again', () => {
    const first = patch({
      relocates: true,
      outputVolume: 'Mac',
      outputDir: '/:Out/:',
      outputFile: 'b.aiff',
    })
    const second = patch({ dir: '/:Out/:', file: 'b.aiff', newFile: 'c.wav' })
    expect(NML_MOVES.endOf(NML_MOVES.join(first, second))).toBe(
      traktorFileKey('Mac', '/:Out/:', 'c.wav'),
    )
  })
})
