import { describe, expect, it } from 'vitest'
import type { Side } from '../../../shared/sides'
import type { DeclickConfig, NormalizeConfig, SavedSide } from '../../../shared/types'
import type { TrackItem } from '../types'
import { restoredSides, savedSides } from './sideSession'

const each: NormalizeConfig = { mode: 'peak', targetLufs: -9, truePeakDb: -1, peakDb: -1 }
const soft: DeclickConfig = { mode: 'soft', noise: 'off' }

function track(id: string, inputPath: string): TrackItem {
  return {
    id,
    inputPath,
    fileName: inputPath,
    listLabel: id,
    query: '',
    status: 'idle',
    meta: {} as TrackItem['meta'],
  }
}

const side: Side = {
  recordingId: 'rec',
  collapsed: true,
  cuts: [{ sec: 201, gap: true, pinned: true }],
  declick: soft,
  volume: 'whole',
  each,
  songs: [
    { trackId: 'one', startSec: 0, endSec: 200, declick: soft, trim: { startSec: 1 } },
    { trackId: 'two', startSec: 202, endSec: 400, declick: soft },
  ],
}
const rec = track('rec', '/m/Side A.wav')
const one = track('one', '/m/Side A/A1.wav')
const two = track('two', '/m/Side A/A2.wav')

// What the file of the session holds is JSON, and every row has another id the next time.
const reopen = (saved: SavedSide[], tracks: TrackItem[]): Side[] =>
  restoredSides(
    JSON.parse(JSON.stringify(saved)),
    tracks.map((t) => ({ ...t, id: `${t.id}-again` })),
  )

describe('the sides of a session', () => {
  it('keeps a side with its songs across a reopen', () => {
    const saved = savedSides([side], [two, rec, one])
    expect(saved[0]).not.toHaveProperty('recordingId')
    expect(saved[0].songs[0]).not.toHaveProperty('trackId')
    expect(reopen(saved, [two, rec, one])).toEqual([
      {
        ...side,
        recordingId: 'rec-again',
        songs: [
          { ...side.songs[0], trackId: 'one-again' },
          { ...side.songs[1], trackId: 'two-again' },
        ],
      },
    ])
  })

  it("keeps the side when one song's file is gone", () => {
    const [saved] = savedSides([side], [rec, one, two])
    const gone = { ...saved, songs: [{ ...saved.songs[0], path: null }, saved.songs[1]] }
    const [back] = reopen([gone], [rec, two])
    expect(back.songs.map((song) => song.trackId)).toEqual(['', 'two-again'])
    expect(back.songs[0].endSec).toBe(200)
  })

  it('opens the songs loose when the recording is gone', () => {
    const saved = savedSides([side], [rec, one, two])
    expect(reopen(saved, [one, two])).toEqual([])
    expect(reopen(saved, [rec])).toEqual([])
  })

  it('follows a song whose file moved on converting', () => {
    const moved = { ...one, inputPath: '/converted/Marea baja.aiff' }
    const saved = savedSides([side], [rec, moved, two])
    expect(saved[0].songs[0].path).toBe('/converted/Marea baja.aiff')
    expect(reopen(saved, [rec, moved, two])[0].songs[0].trackId).toBe('one-again')
  })

  it('saves the place of a song that left the list, and no side with nothing to hold', () => {
    expect(savedSides([side], [rec, two])[0].songs.map((song) => song.path)).toEqual([
      null,
      '/m/Side A/A2.wav',
    ])
    expect(savedSides([side], [one, two])).toEqual([])
    expect(savedSides([side], [rec])).toEqual([])
  })
})
