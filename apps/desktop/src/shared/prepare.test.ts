import { describe, expect, it } from 'vitest'
import {
  isPreparedTrack,
  samePrepared,
  withoutPrepared,
  withPrepared,
  withRestored,
} from './prepare'

const a = { contentId: 'engine:1', path: '/m/a.flac' }
const b = { contentId: 'engine:2', path: '/m/b.flac' }
const c = { contentId: 'engine:3', path: '/m/c.flac' }

describe('the prepare list', () => {
  it('adds in the order sent and leaves out the ones already there', () => {
    expect(withPrepared([a], [b, a, c])).toEqual({ list: [a, b, c], added: [b, c] })
  })

  it('adds once a track sent twice in the same gesture', () => {
    expect(withPrepared([], [a, a]).added).toEqual([a])
  })

  it('knows a track by its path in either Unicode form', () => {
    expect(
      samePrepared({ path: '/m/é.flac'.normalize('NFD') }, { path: '/m/é.flac'.normalize('NFC') }),
    ).toBe(true)
  })

  it('knows a relocated track by its program id while its file keeps its name', () => {
    expect(samePrepared(a, { contentId: 'engine:1', path: '/nas/a.aiff' })).toBe(true)
    expect(samePrepared(a, { contentId: 'engine:1', path: '/other/z.flac' })).toBe(false)
  })

  it('reads the file name of a Windows path when a track has moved', () => {
    expect(
      samePrepared(
        { contentId: 'engine:1', path: 'C:\\m\\a.flac' },
        { contentId: 'engine:1', path: 'D:\\nas\\a.aiff' },
      ),
    ).toBe(true)
  })

  it('never takes two tracks without a program id for one because their files share a name', () => {
    expect(samePrepared({ path: '/m/a.flac' }, { path: '/other/a.flac' })).toBe(false)
  })

  it('puts removed tracks back in their places, after what came in meanwhile', () => {
    const { list, removed } = withoutPrepared([a, b, c], [a, c])
    expect(list).toEqual([b])
    expect(removed).toEqual([
      { ...a, at: 0 },
      { ...c, at: 2 },
    ])
    expect(withRestored(list, removed)).toEqual([a, b, c])
    expect(withRestored([a, b], removed)).toEqual([a, b, c])
  })

  it('takes for a track only a row that names a file', () => {
    expect(isPreparedTrack(a)).toBe(true)
    expect(isPreparedTrack({ path: '/m/a.flac' })).toBe(true)
    for (const bad of [null, 'a', {}, { path: 7 }, { path: '' }, { path: '/a', contentId: 1 }])
      expect(isPreparedTrack(bad)).toBe(false)
  })
})
