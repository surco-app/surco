import { describe, expect, it, vi } from 'vitest'
import type { Side } from '../../../shared/sides'
import type { NormalizeConfig } from '../../../shared/types'
import type { TrackItem } from '../types'
import { groupSides } from './sideRows'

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
const still = { searching: false, matches: () => false }
const finding = (...ids: string[]) => ({
  searching: true,
  matches: (t: TrackItem) => ids.includes(t.id),
})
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
    const { rows, dimmed, info } = groupSides([loose, two], all, [vinyl], finding('two', 'loose'))
    expect(ids(rows)).toEqual(['loose', 'rec', 'two'])
    expect([...dimmed]).toEqual(['rec'])
    expect(info.get('rec')?.side?.count).toBe(2)
  })

  it('shows every song of a side that matches', () => {
    const { rows, dimmed } = groupSides([rec], all, [vinyl], finding('rec'))
    expect(ids(rows)).toEqual(['rec', 'one', 'two'])
    expect(dimmed.size).toBe(0)
  })

  // A filter alone names nothing, so a side it lets through does not bring the songs it rejects.
  it('leaves out the songs a filter rejects though their side passes it', () => {
    const { rows } = groupSides([rec, two], all, [vinyl], finding())
    expect(ids(rows)).toEqual(['rec', 'two'])
  })

  it('opens a folded side while searching', () => {
    const folded = { ...vinyl, collapsed: true }
    const { rows, info } = groupSides([one], all, [folded], finding('one'))
    expect(ids(rows)).toEqual(['rec', 'one'])
    expect(info.get('rec')?.side?.collapsed).toBe(false)
  })

  it('shows nothing of a side the search does not find', () => {
    expect(ids(groupSides([loose], all, [vinyl], finding('loose')).rows)).toEqual(['loose'])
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
    const matches = vi.fn(() => true)
    const scope = new Proxy(all, {
      get: () => {
        throw new Error('the list was walked')
      },
    })
    expect(groupSides(all, scope, [], { searching: true, matches }).rows).toBe(all)
    expect(matches).not.toHaveBeenCalled()
  })
})
