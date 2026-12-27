import { describe, expect, it } from 'vitest'
import { beatGrid, heardBeats } from './anlz'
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

  // rekordbox laid the first beat on samples 4388, 6644 and 5412 at 44.1 kHz (docs/anlz-secciones.md):
  // heard with PQT2 it is there to the microsecond, where PQTZ alone has it up to 0.66 ms early.
  it('hears the first beat on the sample rekordbox laid it, to the microsecond', () => {
    const early = (kind: 'wav' | 'mp3' | 'm4a', sample: number) =>
      (sample / 44100) * 1000 - heardBeats(anlzFixture(kind, 'DAT'), anlzFixture(kind, 'EXT'))[0]
    for (const [kind, sample] of [
      ['wav', 4388],
      ['mp3', 6644],
      ['m4a', 5412],
    ] as const) {
      expect(early(kind, sample)).toBeGreaterThanOrEqual(0)
      expect(early(kind, sample)).toBeLessThan(0.001)
    }
    expect(heardBeats(anlzFixture('wav', 'DAT'), anlzFixture('wav', 'EXT'))).toHaveLength(227)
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

  // The fixtures are rekordbox's analysis of the 16-bit WAV gen.mjs wrote; these samples are
  // read from that WAV (kick, hat and bass, break chord, outro), so a drift in the port shows
  // here before it shows as an analysis that no longer matches rekordbox's.
  it('reproduces the samples of the WAV rekordbox analysed', () => {
    const audio = spikeAudio(44100)
    expect(audio).toHaveLength(4679010)
    const pcm = (i: number) => Math.round(audio[i] * 32767)
    expect([4411, 4500, 15000, 1000000, 1010000, 2000000, 2500000, 3000000].map(pcm)).toEqual([
      1380, 18387, -849, 2832, -5072, 10987, -6363, -3378,
    ])
  })
})
