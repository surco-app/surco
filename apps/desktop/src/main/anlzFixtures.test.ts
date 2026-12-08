import { describe, expect, it } from 'vitest'
import { beatGrid } from './anlz'
import { anlzFixture, sectionOf, spikeAudio, tags } from './spikeAudioFixture'

// What rekordbox 7 wrote for the spike's synthetic track: the target Surco's own analysis
// has to match section by section.
describe('rekordbox 7 analysis fixtures', () => {
  it('lists the sections rekordbox 7 writes, in order', () => {
    expect(tags(anlzFixture('wav', 'DAT'))).toEqual([
      'PPTH',
      'PVBR',
      'PQTZ',
      'PWAV',
      'PWV2',
      'PCOB',
      'PCOB',
    ])
    expect(tags(anlzFixture('wav', 'EXT'))).toEqual([
      'PPTH',
      'PWV3',
      'PCOB',
      'PCOB',
      'PCO2',
      'PCO2',
      'PQT2',
      'PWV5',
      'PWV4',
      'PSSI',
    ])
    expect(tags(anlzFixture('wav', '2EX'))).toEqual(['PPTH', 'PWV7', 'PWV6', 'PWVC'])
  })

  it('keeps the grid rekordbox laid on the synthetic kick', () => {
    const beats = beatGrid(anlzFixture('wav', 'DAT'))
    expect(beats).toHaveLength(227)
    expect(beats[0]).toMatchObject({ ms: 99, beat: 1 })
    expect(beatGrid(anlzFixture('mp3', 'DAT'))[0].ms).toBe(150)
    expect(beatGrid(anlzFixture('m4a', 'DAT'))[0].ms).toBe(122)
  })

  it('finds a whole section, header included, by tag and position', () => {
    const ext = anlzFixture('wav', 'EXT')
    expect(sectionOf(ext, 'PQT2')).toHaveLength(56 + 227 * 2)
    expect(sectionOf(ext, 'PCOB', 1).toString('hex')).toBe(
      '50434f4200000018000000180000000000000000ffffffff',
    )
    expect(sectionOf(anlzFixture('wav', '2EX'), 'PWVC').subarray(14).toString('hex')).toBe(
      '006500e301f4',
    )
  })
})

describe('spikeAudio', () => {
  // rekordbox put the WAV's first beat at 99 ms: the audio must be silent until the kick at
  // 100 ms, or a grid built on it would not land where rekordbox's did.
  it('stays silent until the first kick at 0.1 s', () => {
    const audio = spikeAudio(44100)
    expect(audio.subarray(0, 4410).every((v) => v === 0)).toBe(true)
    expect(Math.abs(audio[4411])).toBeGreaterThan(0)
  })
})
