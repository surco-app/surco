import { describe, expect, it } from 'vitest'
import { hotCueArgb } from '../shared/rekordboxCueColors'
import { rekordboxColorOf } from './traktorNmlCues'

describe('rekordboxColorOf', () => {
  it('turns a Traktor colour into the rekordbox swatch closest to it', () => {
    expect(rekordboxColorOf('#FFFFFF')).not.toBeNull()
    expect(hotCueArgb(rekordboxColorOf('#305AFF'))).toBe(0xff305aff)
  })

  it('has no swatch for a cue Traktor gave no colour or an unreadable one', () => {
    expect(rekordboxColorOf(null)).toBeNull()
    expect(rekordboxColorOf('blue')).toBeNull()
  })
})
