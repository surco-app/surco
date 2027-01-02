import { afterEach, describe, expect, it } from 'vitest'
import type { Recording } from '../../../shared/recorder'
import i18n from '../i18n'
import { recordingFormat, recordingName, recordingNotes, recoveredNote } from './recording'

const WHOLE: Recording = {
  path: '/r.wav',
  rate: 44_100,
  seconds: 1800,
  bits: 24,
  peak: 0.5,
  clips: 0,
  lost: 0,
  overloads: 0,
  why: 'asked',
}
const notes = (over: Partial<Recording>): string[] =>
  recordingNotes({ ...WHOLE, ...over }, i18n.t, i18n.language).map((n) => n.text)

afterEach(() => i18n.changeLanguage('en'))

describe('the name a recording is offered', () => {
  const at = new Date(2027, 0, 2, 0, 10).getTime()

  it.each([
    ['es', 'Grabación 1 ene 2027'],
    ['en', 'Recording Jan 1, 2027'],
    ['ja', '録音 2027年1月1日'],
  ])('has the word and the date of %s', async (language, name) => {
    await i18n.changeLanguage(language)
    // Half an hour that ends past midnight is of the night it began.
    expect(recordingName(WHOLE, i18n.t, language, at)).toBe(name)
  })
})

describe('what has to be told of a recording', () => {
  it('is nothing when nothing is wrong', () => {
    expect(notes({})).toEqual([])
    // Recorded at full scale it clips, and that was told while it could be helped.
    expect(notes({ clips: 3 })).toEqual([])
  })

  it('is how long the gap is, whatever the rate', async () => {
    await i18n.changeLanguage('es')
    expect(notes({ lost: 13_230 })).toEqual(['Falta sonido, 0,3 s en total'])
    expect(notes({ lost: 28_800, rate: 96_000 })).toEqual(['Falta sonido, 0,3 s en total'])
    expect(notes({ lost: 44_100 * 65 })).toEqual(['Falta sonido, 1 min 5 s en total'])
  })

  // 0,0 s would say there is no gap.
  it('never rounds a gap to nothing', async () => {
    await i18n.changeLanguage('es')
    expect(notes({ lost: 64 })).toEqual(['Falta sonido, menos de 0,1 s en total'])
  })

  it('is a known gap alone when the computer was also busy', async () => {
    expect(notes({ lost: 44_100, overloads: 2 })).toHaveLength(1)
    expect(notes({ overloads: 2 })).toEqual(['Some sound may be missing'])
  })

  it('is that nobody can tell, with no number', () => {
    expect(notes({ bits: null, lost: null, overloads: null, why: 'closed' })).toEqual([
      'Not known if sound is missing',
    ])
  })

  it('is how deep the sound really came, or that none did', () => {
    expect(notes({ bits: 16 })).toEqual(['Only 16 bits came in'])
    expect(notes({ bits: 0 })).toEqual(['Nothing sounded'])
  })

  it('is why it stopped before anything else, unless it was asked to', () => {
    expect(notes({ why: 'device', bits: 16 })).toEqual([
      'Stopped when the input was disconnected',
      'Only 16 bits came in',
    ])
    expect(notes({ why: 'write' })).toEqual(['Stopped because the disk is not writable'])
  })
})

// It shares the bar with the way back to the last session, so there is room for one thing.
describe('what has to be told of the recordings recovered', () => {
  const note = (...all: Partial<Recording>[]): string =>
    recoveredNote(
      all.map((over) => ({ ...WHOLE, ...over })),
      i18n.t,
      i18n.language,
    )

  it('is nothing when nothing is wrong with any of them', () => {
    expect(note({}, {})).toBe('')
  })

  it('is all the sound that is known to be missing, before anything else', () => {
    const gaps = [{ lost: 44_100 }, { rate: 96_000, lost: 48_000 }]
    expect(note({ lost: null, why: 'device' }, ...gaps, { bits: 16 })).toBe(
      'Sound is missing, 1.5 s',
    )
    expect(note({ lost: 1 })).toBe('Sound is missing, 0.1 s')
  })

  it.each([
    ['nobody could tell', { lost: null }],
    ['the computer was busy', { overloads: 2 }],
    ['the input was disconnected', { why: 'device' }],
    ['the disk failed', { why: 'write' }],
  ] as const)('is that some may be missing when %s', (_, over) => {
    expect(note({}, over)).toBe('Some sound may be missing')
  })

  it('is how deep the sound came, or that none did, when none is missing', () => {
    expect(note({}, { bits: 16 })).toBe('Only 16 bits came in')
    expect(note({ bits: 0 }, {})).toBe('Nothing sounded')
  })
})

describe('the format of a recording', () => {
  it('says the bits that came, and none that nobody could tell', () => {
    const of = (bits: number | null) => recordingFormat(bits, 44_100, i18n.t, 'es')
    expect(of(24)).toBe('WAV · 24-bit · 44,1 kHz')
    expect(of(16)).toBe('WAV · 16-bit · 44,1 kHz')
    expect(of(0)).toBe('WAV · 44,1 kHz')
    expect(of(null)).toBe('WAV · 44,1 kHz')
  })
})
