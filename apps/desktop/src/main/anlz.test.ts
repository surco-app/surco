import { describe, expect, it } from 'vitest'
import {
  anlzSections,
  beatGrid,
  colorWave,
  colorWaveWords,
  heardBeats,
  maskVocals,
  phrases,
  soundEndMs,
  soundStartMs,
  wavePreview,
} from './anlz'
import {
  anlzFile,
  pqt2Section,
  pqtzSection,
  pssiSection,
  pwv5Section,
  section,
  u32,
} from './anlzFixture'
import { encodePqt2 } from './anlzWrite'

const ppth = section('PPTH', u32(4), Buffer.from('?/a\0', 'latin1'))

describe('anlzSections', () => {
  it('walks the sections after the PMAI header', () => {
    const f = anlzFile(ppth, pqtzSection([50], 154))
    expect(anlzSections(f).map((s) => s.tag)).toEqual(['PPTH', 'PQTZ'])
  })

  // A truncated file (rekordbox mid-write, a copy cut short) must not throw or loop.
  it('stops at a section that runs past the end', () => {
    const f = anlzFile(ppth, pqtzSection([50], 154))
    expect(anlzSections(f.subarray(0, f.length - 3)).map((s) => s.tag)).toEqual(['PPTH'])
    expect(anlzSections(Buffer.from('nope'))).toEqual([])
  })
})

describe('beatGrid', () => {
  // The XML's TEMPO lines come from this: a tempo change at 50 s (Hands Of Fate) must
  // survive, or the grid drifts off the beats after it.
  it('reads every beat with its tempo and time', () => {
    const f = anlzFile(ppth, pqtzSection([50, 440, 830], [154, 154, 150]))
    expect(beatGrid(f)).toEqual([
      { beat: 1, bpm: 154, ms: 50 },
      { beat: 2, bpm: 154, ms: 440 },
      { beat: 3, bpm: 150, ms: 830 },
    ])
  })

  it('has no grid without a PQTZ', () => {
    expect(beatGrid(anlzFile(ppth))).toEqual([])
  })
})

describe('heardBeats', () => {
  const exact = [100.5, 600.25, 1100.999]
  const stored = exact.map(Math.floor)
  const dat = anlzFile(ppth, pqtzSection(stored, 120))

  // rekordbox floors each beat to the millisecond in PQTZ and keeps the rest in PQT2: heard on
  // PQTZ alone, its grid sits up to a millisecond early, which moves the audit's reading as much.
  it('hears each beat with the microseconds rekordbox keeps below its millisecond', () => {
    const ext = anlzFile(
      encodePqt2(
        exact.map((ms) => ({ ms, beat: 1 })),
        120,
      ),
    )
    const heard = heardBeats(dat, ext)
    expect(heard).toHaveLength(3)
    heard.forEach((ms, i) => {
      expect(ms).toBeCloseTo(exact[i], 6)
    })
  })

  // A grid Surco saved keeps every fraction at zero: it must be heard exactly as before, or every
  // reading taken on it would change for nothing.
  it('hears a grid Surco saved, all fractions zero, on the very milliseconds of PQTZ', () => {
    const ext = anlzFile(
      encodePqt2(
        stored.map((ms) => ({ ms, beat: 1 })),
        120,
      ),
    )
    expect(heardBeats(dat, ext)).toEqual(stored)
  })

  // Ten real tracks keep a PQT2 of another beat count: its fractions belong to no beat of PQTZ,
  // even where its first and last beats are PQTZ's.
  it('hears PQTZ alone when PQT2 counts other beats', () => {
    const pqt2 = (beats: number[]) =>
      anlzFile(
        encodePqt2(
          beats.map((ms) => ({ ms, beat: 1 })),
          120,
        ),
      )
    expect(heardBeats(dat, pqt2([exact[0], exact[1], 850.1, exact[2]]))).toEqual(stored)
    expect(heardBeats(dat, pqt2([exact[0], exact[1]]))).toEqual(stored)
  })

  it('hears PQTZ alone when PQT2 starts or ends on another beat', () => {
    const later = (shift: number[]) =>
      anlzFile(
        encodePqt2(
          exact.map((ms, i) => ({ ms: ms + shift[i], beat: 1 })),
          120,
        ),
      )
    expect(heardBeats(dat, later([1, 0, 0]))).toEqual(stored)
    expect(heardBeats(dat, later([0, 0, 1]))).toEqual(stored)
  })

  // rekordbox empties PQT2 on a grid the DJ locks (797 of the 812 empty ones in a real collection).
  it('hears PQTZ alone when PQT2 keeps no beats or the file has none', () => {
    expect(heardBeats(dat, anlzFile(encodePqt2([], 120)))).toEqual(stored)
    expect(heardBeats(dat, anlzFile(ppth))).toEqual(stored)
    expect(heardBeats(dat, null)).toEqual(stored)
  })

  // A PQT2 that declares more beats than its section holds must not read the bytes behind it,
  // here two more fractions that would pass for microseconds.
  it('hears PQTZ alone when PQT2 counts more beats than its section holds', () => {
    const pqt2 = Buffer.from(
      encodePqt2(
        exact.map((ms) => ({ ms, beat: 1 })),
        120,
      ),
    )
    pqt2.writeUInt32BE(56 + 2, 8)
    expect(heardBeats(dat, anlzFile(pqt2))).toEqual(stored)
  })

  it('hears PQTZ alone when PQT2 is a header too short to hold its beat count', () => {
    const header = Buffer.from(
      encodePqt2(
        exact.map((ms) => ({ ms, beat: 1 })),
        120,
      ),
    ).subarray(0, 40)
    header.writeUInt32BE(40, 4)
    header.writeUInt32BE(40, 8)
    expect(heardBeats(dat, anlzFile(header))).toEqual(stored)
  })

  it('hears PQTZ alone when a fraction is no microsecond count below a millisecond', () => {
    expect(heardBeats(dat, anlzFile(pqt2Section(stored, 120)))).toEqual(stored)
  })
})

describe('wavePreview', () => {
  const pwav = (heights: number[]): Buffer =>
    section(
      'PWAV',
      Buffer.concat([u32(heights.length), u32(0x10000)]),
      Buffer.from(heights.map((h) => 0xa0 | h)),
    )

  // 400 columns become 100 bars by taking each group's highest, so a short peak still shows;
  // the top three bits are rekordbox's whiteness, not height.
  it('keeps the highest column of each group, scaled to 0..1', () => {
    const heights = Array.from({ length: 400 }, (_, i) => (i === 5 ? 31 : 0))
    const bars = wavePreview(anlzFile(ppth, pwav(heights)))
    expect(bars).toHaveLength(100)
    expect(bars?.[1]).toBe(1)
    expect(bars?.[0]).toBe(0)
  })

  it('answers null without a preview, so the row draws a flat bar', () => {
    expect(wavePreview(anlzFile(ppth))).toBeNull()
  })
})

describe('maskVocals', () => {
  // A real PVDI header (rekordbox 7.2.19, Hands Of Fate) shortened to 40 bytes of data, all
  // zero as that track's first bytes are: rekordbox's export sets 0x80 at byte 12 and the
  // data becomes the key itself.
  const plain = Buffer.concat([
    Buffer.from('505644490000001800000040000004005622000100000028', 'hex'),
    Buffer.alloc(40),
  ])
  const masked = Buffer.concat([
    Buffer.from('505644490000001800000040800004005622000100000028', 'hex'),
    Buffer.from(
      '1edd1e1902191b11192318192411fb111e2a151edd1e1902191b11192318192411fb111e2a151edd',
      'hex',
    ),
  ])

  it('masks the vocal section as rekordbox does when it exports', () => {
    const out = maskVocals(anlzFile(ppth, plain))
    expect(anlzSections(out).map((s) => s.tag)).toEqual(['PPTH', 'PVDI'])
    const s = anlzSections(out)[1]
    expect(out.subarray(s.start, s.start + s.length)).toEqual(masked)
  })

  // A staged copy masked twice would come out plain again: XOR undoes itself.
  it('leaves an already masked section alone', () => {
    const once = maskVocals(anlzFile(ppth, plain))
    expect(maskVocals(once)).toEqual(once)
  })

  // rekordbox writes an empty 24-byte PVDI for a track without vocal data, last in the file,
  // and the file's total length has to grow with it.
  it('appends the empty section when there is none', () => {
    const before = anlzFile(ppth)
    const out = maskVocals(before)
    expect(out.subarray(before.length).toString('hex')).toBe(
      '505644490000001800000018000004005622000100000000',
    )
    expect(out.readUInt32BE(8)).toBe(before.length + 24)
  })

  it('never changes the buffer it was given', () => {
    const input = anlzFile(ppth, plain)
    const copy = Buffer.from(input)
    maskVocals(input)
    expect(input).toEqual(copy)
  })
})

describe('phrases', () => {
  const PHRASES = [
    { beat: 1, kind: 1 },
    { beat: 33, kind: 5 },
    { beat: 65, kind: 3 },
  ]

  it('reads mood and phrases from a local analysis, which rekordbox leaves in the clear', () => {
    expect(phrases(anlzFile(pssiSection(1, PHRASES)))).toEqual({
      mood: 1,
      masked: false,
      entries: PHRASES,
    })
  })

  it('unmasks a masked section so the strong parts do not depend on where it came from', () => {
    expect(phrases(anlzFile(pssiSection(2, PHRASES, true)))).toEqual({
      mood: 2,
      masked: true,
      entries: PHRASES,
    })
  })

  it('is null without a PSSI', () => {
    expect(phrases(anlzFile())).toBeNull()
  })

  it('is null for a mood rekordbox does not define, so no strong part is guessed', () => {
    expect(phrases(anlzFile(pssiSection(7, PHRASES)))).toBeNull()
    expect(phrases(anlzFile(pssiSection(7, PHRASES, true)))).toBeNull()
  })
})

describe('colorWave', () => {
  it('keeps the tallest entry of each column with its colour, as the CDJ draws it', () => {
    const wave = colorWave(
      anlzFile(
        pwv5Section([
          { r: 7, g: 0, b: 0, h: 31 },
          { r: 0, g: 7, b: 0, h: 10 },
          { r: 0, g: 0, b: 7, h: 0 },
          { r: 0, g: 0, b: 7, h: 16 },
        ]),
      ),
      2,
    )
    expect(wave).toEqual([
      { h: 1, rgb: [255, 0, 0] },
      { h: 16 / 31, rgb: [0, 0, 255] },
    ])
  })

  it('is null without a PWV5', () => {
    expect(colorWave(anlzFile())).toBeNull()
  })
})

describe('colorWaveWords', () => {
  it('hands over every PWV5 entry untouched, 150 a second, for the zoomed wave', () => {
    const words = colorWaveWords(
      anlzFile(
        pwv5Section([
          { r: 7, g: 0, b: 0, h: 31 },
          { r: 0, g: 0, b: 7, h: 16 },
          { r: 1, g: 2, b: 3, h: 4 },
        ]),
      ),
    )
    expect(words).toBeInstanceOf(Uint16Array)
    expect([...(words as Uint16Array)]).toEqual([
      (7 << 13) | (31 << 2),
      (7 << 7) | (16 << 2),
      (1 << 13) | (2 << 10) | (3 << 7) | (4 << 2),
    ])
  })

  it('is null for a PWV5 cut short before its entry count, instead of throwing on a damaged file', () => {
    expect(colorWaveWords(anlzFile(section('PWV5', u32(0), Buffer.alloc(0))))).toBeNull()
  })

  it('is null without a PWV5', () => {
    expect(colorWaveWords(anlzFile())).toBeNull()
  })
})

describe('soundStartMs', () => {
  const silence = { r: 0, g: 0, b: 0, h: 0 }
  const quiet = { r: 0, g: 0, b: 0, h: 1 }
  const kick = { r: 7, g: 0, b: 0, h: 6 }

  it('tells where the track starts to sound, so a cue for the first beat is not left in the silence before it', () => {
    const ext = anlzFile(pwv5Section([...Array(150).fill(silence), kick]))
    expect(soundStartMs(ext)).toBe(1000)
  })

  it('counts a quiet intro as sound, since a cue must not skip music that is only low', () => {
    const ext = anlzFile(
      pwv5Section([...Array(150).fill(silence), ...Array(600).fill(quiet), kick]),
    )
    expect(soundStartMs(ext)).toBe(1000)
  })

  it('is 0 for a track that sounds from its first column', () => {
    expect(soundStartMs(anlzFile(pwv5Section([kick, silence])))).toBe(0)
  })

  it('is null for a wave with no sound in it, and without a PWV5', () => {
    expect(soundStartMs(anlzFile(pwv5Section([silence, silence])))).toBeNull()
    expect(soundStartMs(anlzFile())).toBeNull()
  })
})

describe('soundEndMs', () => {
  const silence = { r: 0, g: 0, b: 0, h: 0 }
  const quiet = { r: 0, g: 0, b: 0, h: 1 }
  const kick = { r: 7, g: 0, b: 0, h: 6 }

  it('tells where the track stops sounding, so a way-out cue is not counted from the silence after it', () => {
    const ext = anlzFile(
      pwv5Section([kick, ...Array(149).fill(quiet), ...Array(300).fill(silence)]),
    )
    expect(soundEndMs(ext)).toBe(1000)
  })

  it('is the end of the wave for a track that sounds to its last column', () => {
    expect(soundEndMs(anlzFile(pwv5Section([silence, kick])))).toBe(2000 / 150)
  })

  it('is null for a wave with no sound in it, and without a PWV5', () => {
    expect(soundEndMs(anlzFile(pwv5Section([silence, silence])))).toBeNull()
    expect(soundEndMs(anlzFile())).toBeNull()
  })
})
