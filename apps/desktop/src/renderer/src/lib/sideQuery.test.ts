import { describe, expect, it } from 'vitest'
import type { TrackMetadata } from '../../../shared/types'
import { parseFileName } from './filename'
import { sideQuery } from './sideQuery'

const query = (inputPath: string, tags: Partial<TrackMetadata> = {}): string => {
  const { title, artist } = parseFileName(inputPath)
  return sideQuery({ inputPath, meta: { title, artist, album: '', ...tags } as TrackMetadata })
}

describe('sideQuery', () => {
  it('looks for the album of the recording, with its artist', () => {
    expect(query('/m/rec 01.wav', { title: 'x', artist: 'Ana', album: 'Luz de costa' })).toBe(
      'Ana Luz de costa',
    )
  })

  it('looks for the title when no album is tagged', () => {
    expect(query('/m/rec 01.wav', { title: 'Luz de costa', artist: 'Ana' })).toBe(
      'Ana Luz de costa',
    )
  })

  it('reads the file name when there are no tags', () => {
    expect(query('/m/Ana - Luz de costa.wav')).toBe('Ana Luz de costa')
    expect(query('/m/Luz_de_costa.wav')).toBe('Luz de costa')
    expect(query('/m/Luz de costa [24-96].wav')).toBe('Luz de costa')
  })

  // No catalog lists a release by the side it was recorded from.
  it.each([
    ['/m/Luz de costa Side A.wav', 'Luz de costa'],
    ['/m/Ana - Luz de costa (cara B).wav', 'Ana Luz de costa'],
    ['/m/Side A - Luz de costa.wav', 'Luz de costa'],
    ['/m/Side 1.wav', ''],
    ['/m/Ana - Luz de costa - Side A.wav', 'Ana Luz de costa'],
    ['/m/Luz de costa Side AA.wav', 'Luz de costa'],
    ['/m/Luz de costa A Side.wav', 'Luz de costa'],
    ['/m/Ana - Luz de costa (B-Side).wav', 'Ana Luz de costa'],
    ['/m/Luz de costa Side1.wav', 'Luz de costa'],
    ['/m/Luz de costa_Side_A.wav', 'Luz de costa'],
  ])('leaves out which side %s is', (path, expected) => {
    expect(query(path)).toBe(expected)
  })

  it.each([
    ['/m/Lola - Cara a cara.wav', 'Lola Cara a cara'],
    ['/m/Boiler Room - Face 2 Face.wav', 'Boiler Room Face 2 Face'],
    ['/m/Dark Side of the Moon.wav', 'Dark Side of the Moon'],
    ['/m/Ana - B-Side Collection.wav', 'Ana B-Side Collection'],
    ['/m/Inside A Dream.wav', 'Inside A Dream'],
    ['/m/Ana - Inside A.wav', 'Ana Inside A'],
    ['/m/Ana - Take a Side.wav', 'Ana Take a Side'],
    ['/m/Ana - The Dark Side.wav', 'Ana The Dark Side'],
  ])('keeps %s, where the word is of the title', (path, expected) => {
    expect(query(path)).toBe(expected)
  })
})
