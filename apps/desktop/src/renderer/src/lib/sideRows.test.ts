import { describe, expect, it } from 'vitest'
import type { Side } from '../../../shared/sides'
import type { NormalizeConfig } from '../../../shared/types'
import type { TrackItem } from '../types'
import { groupSides, matcherOverSides, withTheirSides } from './sideRows'

const each: NormalizeConfig = { mode: 'peak', targetLufs: -9, truePeakDb: -1, peakDb: -1 }
const declick = { mode: 'off', noise: 'off' } as const

function track(id: string, over: Partial<TrackItem> = {}): TrackItem {
  return {
    id,
    inputPath: `/music/${id}.wav`,
    fileName: `${id}.wav`,
    listLabel: id,
    query: '',
    status: 'idle',
    meta: {} as TrackItem['meta'],
    ...over,
  }
}

function side(recordingId: string, songs: string[], over: Partial<Side> = {}): Side {
  return {
    recordingId,
    collapsed: false,
    cuts: [],
    declick,
    volume: 'each',
    each,
    songs: songs.map((trackId) => ({ trackId, startSec: 0, endSec: 1, declick })),
    ...over,
  }
}

const [rec, one, two, loose] = ['rec', 'one', 'two', 'loose'].map((id) => track(id))
const all = [rec, one, two, loose]
const vinyl = side('rec', ['one', 'two'])
const still = { searching: false, picked: null }
const finding = { searching: true, picked: null }
const ids = (rows: TrackItem[]) => rows.map((t) => t.id)

describe('groupSides', () => {
  // A side is listened to as it was pressed: sorting by BPM moves the side, not its songs.
  it('keeps the songs in record order under any sort', () => {
    for (const sorted of [
      [two, loose, rec, one],
      [one, two, loose, rec],
    ]) {
      const { rows } = groupSides(sorted, all, [vinyl], still)
      expect(ids(rows)).toEqual(['loose', 'rec', 'one', 'two'])
    }
  })

  it('tells each row what it is and which songs left their side', () => {
    const own = track('two', { normalize: { ...each, mode: 'none' } })
    const { info } = groupSides([rec, one, own, loose], [rec, one, own, loose], [vinyl], still)
    expect(info.get('rec')).toEqual({ side: { count: 2, collapsed: false } })
    expect(info.get('one')).toEqual({ within: 'rec', own: false })
    expect(info.get('two')).toEqual({ within: 'rec', own: true })
    expect(info.has('loose')).toBe(false)
  })

  it('marks a song whose click repair is its own', () => {
    const own = track('one', { declick: { mode: 'strong', noise: 'off' } })
    const { info } = groupSides([rec, own], [rec, own], [vinyl], still)
    expect(info.get('one')?.own).toBe(true)
  })

  it('hides the songs of a folded side and still counts them', () => {
    const folded = { ...vinyl, collapsed: true }
    const { rows, info } = groupSides(all, all, [folded], still)
    expect(ids(rows)).toEqual(['rec', 'loose'])
    expect(info.get('rec')).toEqual({ side: { count: 2, collapsed: true } })
  })

  it('counts only the songs that have a row', () => {
    const { rows, info } = groupSides(all, all, [side('rec', ['', 'two', 'gone'])], still)
    expect(ids(rows)).toEqual(['rec', 'two', 'one', 'loose'])
    expect(info.get('rec')?.side?.count).toBe(1)
  })

  it('shows a dimmed side for a matching song', () => {
    const { rows, dimmed, info } = groupSides([loose, two], all, [vinyl], finding)
    expect(ids(rows)).toEqual(['loose', 'rec', 'two'])
    expect([...dimmed]).toEqual(['rec'])
    expect(info.get('rec')?.side?.count).toBe(2)
  })

  // A side that passes a filter does not bring the songs the filter rejects.
  it('leaves out the songs that were not found though their side was', () => {
    const { rows } = groupSides([rec, two], all, [vinyl], finding)
    expect(ids(rows)).toEqual(['rec', 'two'])
  })

  it('keeps a folded side open over the picked song', () => {
    const folded = { ...vinyl, collapsed: true }
    const { rows, info } = groupSides(all, all, [folded], { searching: false, picked: 'two' })
    expect(ids(rows)).toEqual(['rec', 'one', 'two', 'loose'])
    expect(info.get('rec')?.side?.collapsed).toBe(false)
    expect(ids(groupSides(all, all, [folded], { searching: false, picked: 'loose' }).rows)).toEqual(
      ['rec', 'loose'],
    )
  })

  it('opens a folded side while searching', () => {
    const folded = { ...vinyl, collapsed: true }
    const { rows, info } = groupSides([one], all, [folded], finding)
    expect(ids(rows)).toEqual(['rec', 'one'])
    expect(info.get('rec')?.side?.collapsed).toBe(false)
  })

  it('shows nothing of a side the search does not find', () => {
    expect(ids(groupSides([loose], all, [vinyl], finding).rows)).toEqual(['loose'])
  })

  it('leaves the songs loose when the recording has no row', () => {
    const rows = [two, one, loose]
    const grouped = groupSides(rows, rows, [vinyl], still)
    expect(grouped.rows).toBe(rows)
    expect(grouped.info.size).toBe(0)
  })

  it('leaves a recording with no songs left as a plain row', () => {
    const rows = [rec, loose]
    const grouped = groupSides(rows, rows, [vinyl], still)
    expect(grouped.rows).toBe(rows)
    expect(grouped.info.size).toBe(0)
  })

  // One level only: a song split again heads its own side, and no row is lost or drawn twice.
  it('takes a song that was split itself out of its side', () => {
    const rows = [rec, one, two, loose]
    const { rows: grouped } = groupSides(rows, rows, [vinyl, side('two', ['loose'])], still)
    expect(ids(grouped)).toEqual(['rec', 'one', 'two', 'loose'])
  })

  it('keeps a song split in turn inside its side once its own pieces are gone', () => {
    const { info } = groupSides(all, all, [vinyl, side('two', ['gone'])], still)
    expect(info.get('rec')?.side?.count).toBe(2)
    expect(info.get('two')?.within).toBe('rec')
  })

  it('returns the very same rows with no sides', () => {
    const scope = new Proxy(all, {
      get: () => {
        throw new Error('the list was walked')
      },
    })
    expect(groupSides(all, scope, [], finding).rows).toBe(all)
  })
})

describe('matcherOverSides', () => {
  const named = (t: TrackItem) => t.id === 'rec'

  it('shows every song of a side that matches', () => {
    const matches = matcherOverSides(named, [vinyl], all)
    const { rows, dimmed } = groupSides(all.filter(matches), all, [vinyl], finding)
    expect(ids(rows)).toEqual(['rec', 'one', 'two'])
    expect(dimmed.size).toBe(0)
  })

  // The text finds the side and the filter its songs, so the side leads to those that pass alone.
  it('brings only the songs that pass the filter, under a side that does not', () => {
    const matches = matcherOverSides(named, [vinyl], all)
    const { rows, dimmed } = groupSides([two, loose].filter(matches), all, [vinyl], finding)
    expect(ids(rows)).toEqual(['rec', 'two'])
    expect([...dimmed]).toEqual(['rec'])
  })

  it('finds a song by its own name without its sisters', () => {
    const matches = matcherOverSides((t) => t.id === 'one', [vinyl], all)
    expect(ids(all.filter(matches))).toEqual(['one'])
  })

  it('returns the very same matcher with no sides', () => {
    expect(matcherOverSides(named, [], all)).toBe(named)
  })
})

describe('withTheirSides', () => {
  it('brings in where it stands the recording of a song that passed, and no other', () => {
    expect(ids(withTheirSides([loose, two], [vinyl], all))).toEqual(['rec', 'two', 'loose'])
    const onlyLoose = [loose]
    expect(withTheirSides(onlyLoose, [vinyl], all)).toBe(onlyLoose)
  })

  it('gives back the same rows with no sides, without looking at the list', () => {
    const passed = [one, loose]
    const unread = new Proxy(all, {
      get() {
        throw new Error('walked')
      },
    })
    expect(withTheirSides(passed, [], unread)).toBe(passed)
  })
})
