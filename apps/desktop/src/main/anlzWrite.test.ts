import { describe, expect, it } from 'vitest'
import { anlzSections, beatGrid } from './anlz'
import { anlzFile, pqtzSection, pwavSection } from './anlzFixture'
import {
  encodeEmptyCues,
  encodePpth,
  encodePqt2,
  encodePqtz,
  encodePvbr,
  replaceSection,
} from './anlzWrite'
import { anlzFixture, sectionOf } from './spikeAudioFixture'

const numbered = (ms: number[]) => ms.map((m, i) => ({ ms: m, beat: (i % 4) + 1 }))

describe('encodePqtz', () => {
  it('writes a grid rekordbox reads back beat for beat, because that is the grid the DJ will see', () => {
    const beats = [
      { ms: 846, beat: 3 },
      { ms: 1246, beat: 4 },
      { ms: 1646, beat: 1 },
    ]
    const file = anlzFile(encodePqtz(beats, 149.92))
    expect(beatGrid(file)).toEqual(beats.map((b) => ({ ...b, bpm: 149.92 })))
  })

  it('matches byte for byte the PQTZ fixture validated against real rekordbox files', () => {
    const ms = [112, 512, 912, 1312, 1712]
    expect(encodePqtz(numbered(ms), 149.92).equals(pqtzSection(ms, 149.92))).toBe(true)
  })

  it('stores the whole millisecond of a fractional beat position and leaves the rest to the extended grid, as rekordbox does', () => {
    const file = anlzFile(encodePqtz([{ ms: 112.6, beat: 1 }], 150))
    expect(beatGrid(file)[0].ms).toBe(112)
  })
})

describe('replaceSection', () => {
  it('swaps one section and leaves its neighbours byte for byte, so the waveform and the rest survive', () => {
    const before = pwavSection([1, 2, 3])
    const after = pwavSection([4, 5])
    const file = anlzFile(before, pqtzSection([100, 500]), after)
    const longer = encodePqtz(numbered([100, 500, 900, 1300]), 150)
    const out = replaceSection(file, 'PQTZ', longer)
    const sections = anlzSections(out)
    expect(sections.map((s) => s.tag)).toEqual(['PWAV', 'PQTZ', 'PWAV'])
    const bytes = (i: number) =>
      out.subarray(sections[i].start, sections[i].start + sections[i].length)
    expect(bytes(0).equals(before)).toBe(true)
    expect(bytes(1).equals(longer)).toBe(true)
    expect(bytes(2).equals(after)).toBe(true)
  })

  it('updates the total length in the PMAI header, which rekordbox uses to read the file', () => {
    const file = anlzFile(pqtzSection([100, 500]))
    const out = replaceSection(file, 'PQTZ', encodePqtz(numbered([100, 500, 900]), 150))
    expect(out.readUInt32BE(8)).toBe(out.length)
    expect(out.length).toBe(file.length + 8)
  })

  it('refuses a file without that section instead of writing a grid nobody reads', () => {
    expect(() => replaceSection(anlzFile(pwavSection([1])), 'PQTZ', pqtzSection([1]))).toThrow()
  })
})

describe('the mechanical sections rekordbox 7 wrote for the synthetic track', () => {
  const kinds = ['wav', 'mp3', 'm4a'] as const
  const fixtureNames = {
    wav: 'Surco spike WAV.wav',
    mp3: 'Surco spike MP3.mp3',
    m4a: 'Surco spike M4A.m4a',
  }

  it.each(kinds)('writes the path section of the %s file byte for byte', (kind) => {
    expect(encodePpth(fixtureNames[kind])).toEqual(sectionOf(anlzFixture(kind, 'DAT'), 'PPTH'))
  })

  it('writes a decomposed name in its composed form, so the same track gets the same path from any source', () => {
    expect(encodePpth('Cancio\u0301n.wav')).toEqual(encodePpth('Canci\u00f3n.wav'))
  })

  it.each(kinds)('writes the beat grid of the %s file, bar numbers included', (kind) => {
    const dat = anlzFixture(kind, 'DAT')
    expect(encodePqtz(beatGrid(dat), 128)).toEqual(sectionOf(dat, 'PQTZ'))
  })

  it.each(kinds)(
    'writes the extended grid of the %s file from exact beat times, because the body keeps the microseconds below each PQTZ millisecond',
    (kind) => {
      const pqt2 = sectionOf(anlzFixture(kind, 'EXT'), 'PQT2')
      const micros = beatGrid(anlzFixture(kind, 'DAT')).map((b, i) => ({
        ...b,
        ms: b.ms + pqt2.readUInt16BE(56 + i * 2) / 1000,
      }))
      expect(encodePqt2(micros, 128)).toEqual(pqt2)
    },
  )

  it('writes the tempo of each beat in the extended grid when a beat carries its own', () => {
    const out = encodePqt2(
      [
        { ms: 100, beat: 1 },
        { ms: 600, beat: 2, bpm: 130 },
      ],
      120,
    )
    expect(out.readUInt16BE(26)).toBe(12000)
    expect(out.readUInt16BE(34)).toBe(13000)
    expect(out.readUInt32BE(44)).toBe(1 + 12000 + 100 + 2 + 13000 + 600)
  })

  it('writes the empty cue lists of a freshly analysed track', () => {
    const dat = anlzFixture('wav', 'DAT')
    const ext = anlzFixture('wav', 'EXT')
    const { pcob, pco2 } = encodeEmptyCues()
    expect(pcob).toEqual([sectionOf(dat, 'PCOB', 0), sectionOf(dat, 'PCOB', 1)])
    expect(pco2).toEqual([sectionOf(ext, 'PCO2', 0), sectionOf(ext, 'PCO2', 1)])
  })

  it.each(['wav', 'm4a'] as const)(
    'writes the seek index of a %s file, which needs none',
    (kind) => {
      expect(encodePvbr()).toEqual(sectionOf(anlzFixture(kind, 'DAT'), 'PVBR'))
    },
  )

  it('writes the timeline length of a constant-bitrate MP3 in the last word of the seek index', () => {
    expect(encodePvbr(4064 * 1152)).toEqual(sectionOf(anlzFixture('mp3', 'DAT'), 'PVBR'))
  })
})
