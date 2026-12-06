import { describe, expect, it } from 'vitest'
import { matchOrder } from './matchOrder'

describe('matchOrder', () => {
  // A pair the DJ saved is the surest B, the history comes next and the engine's guess last:
  // a track in two groups is listed once, in the surer one, and the seed is already on its deck.
  it('lists saved, then played, then sounds, each path once and without the seed', () => {
    const { paths, reasons } = matchOrder('/m/a.wav', {
      saved: ['/m/c.wav'],
      played: ['/m/d.wav', '/m/c.wav'],
      sounds: ['/m/d.wav', '/m/a.wav', '/m/b.wav'],
    })
    expect(paths).toEqual(['/m/c.wav', '/m/d.wav', '/m/b.wav'])
    expect([...reasons]).toEqual([
      ['/m/c.wav', 'saved'],
      ['/m/d.wav', 'played'],
      ['/m/b.wav', 'sounds'],
    ])
  })

  // rekordbox and the file system can spell the same accented name two ways.
  it('takes two spellings of one accented path as the same track', () => {
    const nfd = '/m/e\u0301clair.wav'
    const nfc = '/m/\u00e9clair.wav'
    expect(matchOrder('/m/a.wav', { saved: [nfd], played: [], sounds: [nfc] }).paths).toEqual([nfc])
    expect(matchOrder(nfd, { saved: [], played: [], sounds: [nfc] }).paths).toEqual([])
  })
})
