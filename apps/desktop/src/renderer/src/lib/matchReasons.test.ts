import { describe, expect, it } from 'vitest'
import { matchReasons } from './matchReasons'

describe('matchReasons', () => {
  // A pair the DJ saved is the surest B, the history comes next and the engine's guess last:
  // a track in two groups has one reason, the surer one, and the seed is already on its deck.
  it('gives each path its surest reason and leaves the seed out', () => {
    const reasons = matchReasons('/m/a.wav', {
      saved: ['/m/c.wav'],
      played: ['/m/d.wav', '/m/c.wav'],
      sounds: ['/m/d.wav', '/m/a.wav', '/m/b.wav'],
    })
    expect([...reasons]).toEqual([
      ['/m/c.wav', 'saved'],
      ['/m/d.wav', 'played'],
      ['/m/b.wav', 'sounds'],
    ])
  })

  // rekordbox and the file system can spell the same accented name two ways.
  it('takes two spellings of one accented path as the same track', () => {
    const nfd = '/m/éclair.wav'
    const nfc = '/m/éclair.wav'
    expect([
      ...matchReasons('/m/a.wav', { saved: [nfd], played: [], sounds: [nfc] }).keys(),
    ]).toEqual([nfc])
    expect(matchReasons(nfd, { saved: [], played: [], sounds: [nfc] }).size).toBe(0)
  })
})
