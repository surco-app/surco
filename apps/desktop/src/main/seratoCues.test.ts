import { describe, expect, it } from 'vitest'
import { seratoTrackCuesOf } from './seratoCues'

type Track = Parameters<typeof seratoTrackCuesOf>[1]

const left = async (over: Partial<Track>) =>
  (
    await seratoTrackCuesOf('serato:/no/such/file.mp3', {
      payload: null,
      markers: null,
      oldBlockDisagrees: false,
      oldBlock: null,
      tempoMap: null,
      durationMs: 200000,
      sampleRate: 44100,
      trackNo: 0,
      ...over,
    } as Track)
  ).marksLeftOut

describe('the marks a Serato file holds and the editor does not show', () => {
  it('tells of a tag it could not read, which is no track without cues', async () => {
    expect(await left({ payload: new Uint8Array([1]) })).toBe(true)
    expect(await left({ oldBlock: 'unreadable' })).toBe(true)
  })

  it('says nothing of a file with no tag', async () => {
    expect(await left({})).toBe(undefined)
  })
})
