import { describe, expect, it } from 'vitest'
import {
  isPhraseCount,
  phraseCount,
  phraseCountIn,
  phrasedComment,
  withPhraseCount,
} from './phraseCount'

const BEAT = 60000 / 128
const steady = (beats: number) =>
  Array.from({ length: beats }, (_, i) => ({ ms: 120 + i * BEAT, beat: (i % 4) + 1 }))
const call = (grid: { ms: number }[], beat: number, driftMs = 0) => ({
  ms: grid[beat].ms + driftMs,
  kind: 0,
})

describe('phraseCount', () => {
  it('counts whole 32-beat phrases between consecutive CALLs, so two tracks with the same numbers drop together', () => {
    const grid = steady(900)
    const cues = [0, 64, 320, 576].map((b) => call(grid, b))
    expect(phraseCount(cues, grid)).toBe('2 - 8 - 8')
  })

  it('writes the spare beats in brackets when a stretch is not a whole number of phrases', () => {
    const grid = steady(900)
    const cues = [0, 64, 304, 564].map((b) => call(grid, b))
    expect(phraseCount(cues, grid)).toBe('2 - 7 (16) - 8 (4)')
  })

  it('rounds up to the next phrase past 16 spare beats and writes what is missing, because 8 (-4) reads closer to the truth than 7 (28)', () => {
    const grid = steady(400)
    const cues = [0, 252].map((b) => call(grid, b))
    expect(phraseCount(cues, grid)).toBe('8 (-4)')
  })

  it('ignores hot cues and loops, since only the memory cues mark where the track breaks', () => {
    const grid = steady(400)
    const cues = [
      call(grid, 0),
      { ...call(grid, 32), kind: 1 },
      { ...call(grid, 48), kind: 0, loop: true },
      call(grid, 128),
    ]
    expect(phraseCount(cues, grid)).toBe('4')
  })

  it('snaps a CALL a few milliseconds off the beat to that beat, since rekordbox rounds cue times to the millisecond', () => {
    const grid = steady(400)
    const cues = [call(grid, 0, 3), call(grid, 64, -4)]
    expect(phraseCount(cues, grid)).toBe('2')
  })

  it('counts beats on the grid rather than time, so a tempo change inside a stretch does not bend the count', () => {
    const slow = Array.from({ length: 64 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
    const fast = Array.from({ length: 64 }, (_, i) => ({ ms: 32000 + i * 400, beat: (i % 4) + 1 }))
    const grid = [...slow, ...fast]
    expect(phraseCount([call(grid, 0), call(grid, 96)], grid)).toBe('3')
  })

  it('sorts the CALLs by position, because programs list them in the order they were placed', () => {
    const grid = steady(400)
    const cues = [128, 0, 64].map((b) => call(grid, b))
    expect(phraseCount(cues, grid)).toBe('2 - 2')
  })

  it('counts two CALLs on the same beat as one, so a doubled cue does not add a 0 stretch', () => {
    const grid = steady(400)
    const cues = [0, 64, 64].map((b) => call(grid, b))
    expect(phraseCount(cues, grid)).toBe('2')
  })

  it('has nothing to count with fewer than two CALLs or without a grid', () => {
    const grid = steady(400)
    expect(phraseCount([call(grid, 0)], grid)).toBeNull()
    expect(phraseCount([call(grid, 0), call(grid, 64)], [])).toBeNull()
  })
})

describe('withPhraseCount', () => {
  it('puts the count in front of the comment, so it reads first in the comment column', () => {
    expect(withPhraseCount('Vocal fuerte', '2 - 8 - 8')).toBe('2 - 8 - 8 · Vocal fuerte')
  })

  it('fills an empty comment with the count alone', () => {
    expect(withPhraseCount('', '2 - 8')).toBe('2 - 8')
  })

  it('puts the count alone on a comment that is only blank space, since a separator with nothing after it reads as a mistake', () => {
    expect(withPhraseCount(' ', '6 - 2')).toBe('6 - 2')
    expect(withPhraseCount('  \t', '6 - 2')).toBe('6 - 2')
  })

  it('leaves no separator when the text after an old count is only blank space', () => {
    expect(withPhraseCount('4 - 2 ·  ', '6 - 2')).toBe('6 - 2')
  })

  it('knows its old count when the comment was trimmed down to the count and a bare separator, as the tag reader hands it over', () => {
    expect(withPhraseCount('4 - 2 \u00b7', '6 - 2')).toBe('6 - 2')
    expect(withPhraseCount('4 - 2 \u00b7  ', '6 - 2')).toBe('6 - 2')
  })

  it('gives the form and the file the same comment, though the form reads it trimmed and the file does not', () => {
    expect(withPhraseCount('4 - 2 \u00b7 '.trim(), '6 - 2')).toBe(
      withPhraseCount('4 - 2 \u00b7 ', '6 - 2'),
    )
  })

  it('knows its old count behind blank space, as rekordbox can hold it, instead of piling a second one in front', () => {
    expect(withPhraseCount(' 4 - 2 \u00b7 Peak', '6 - 2')).toBe('6 - 2 \u00b7 Peak')
  })

  it('leaves a separator the DJ wrote after their own words alone', () => {
    expect(withPhraseCount('Peak \u00b7', '6 - 2')).toBe('6 - 2 \u00b7 Peak \u00b7')
  })

  it('keeps the blank space around real text, which is the DJ’s to trim', () => {
    expect(withPhraseCount(' Peak ', '2')).toBe('2 ·  Peak ')
  })

  it('replaces the count it wrote before instead of piling a second one in front', () => {
    expect(withPhraseCount('2 - 7 (16) - 8 (4) · Vocal fuerte', '2 - 8 (-4)')).toBe(
      '2 - 8 (-4) · Vocal fuerte',
    )
    expect(withPhraseCount('2 - 8', '4 - 8')).toBe('4 - 8')
  })

  it('leaves a comment that only starts with a number alone, since that number is the DJ’s own note', () => {
    expect(withPhraseCount('128 BPM vocal', '2 - 8')).toBe('2 - 8 · 128 BPM vocal')
  })

  it('keeps a comment that is only a number, since an energy rating or a BPM is the DJ’s and a count never stands alone without its separator', () => {
    expect(withPhraseCount('7', '6 - 2')).toBe('6 - 2 · 7')
    expect(withPhraseCount('128', '6 - 2')).toBe('6 - 2 · 128')
  })

  it('keeps a lone number behind blank space too, as rekordbox can hold it, so trimming does not turn the DJ’s note into an old count', () => {
    expect(withPhraseCount(' 7 ', '6 - 2')).toBe('6 - 2 ·  7 ')
    expect(withPhraseCount('128\t', '6 - 2')).toBe('6 - 2 · 128\t')
  })

  it('takes a comment that is exactly the count for done, so a track with two CALLs does not pile its own count', () => {
    expect(withPhraseCount('8', '8')).toBe('8')
    expect(withPhraseCount(' 8 ', '8')).toBe(' 8 ')
  })

  it('still keeps a lone number that differs from the count, since that one is the DJ’s', () => {
    expect(withPhraseCount('7', '8')).toBe('8 · 7')
  })

  it('still replaces a lone-number count it wrote before when its separator follows, so a two-CALL count does not pile up', () => {
    expect(withPhraseCount('7 · Peak', '6 - 2')).toBe('6 - 2 · Peak')
    expect(withPhraseCount('7 ·', '6 - 2')).toBe('6 - 2')
  })

  it('still replaces a count with stretches or spare beats standing alone, since no DJ note looks like that', () => {
    expect(withPhraseCount('2 - 8', '6 - 2')).toBe('6 - 2')
    expect(withPhraseCount('2 (4)', '6 - 2')).toBe('6 - 2')
  })
})

describe('phraseCountIn', () => {
  it('finds the count at the head of a comment, so a batch can tell when the form has moved on to another', () => {
    expect(phraseCountIn('2 - 8 · Vocal fuerte')).toBe('2 - 8')
    expect(phraseCountIn('2 - 8')).toBe('2 - 8')
    expect(phraseCountIn('2 (4)')).toBe('2 (4)')
  })

  it('finds a count behind blank space or before a bare separator, as rekordbox and the tag reader hand it over', () => {
    expect(phraseCountIn(' 4 - 2 · Peak')).toBe('4 - 2')
    expect(phraseCountIn('4 - 2 ·')).toBe('4 - 2')
  })

  it('finds a lone number only with its separator, by the same rule that keeps the DJ’s rating', () => {
    expect(phraseCountIn('7 · Peak')).toBe('7')
    expect(phraseCountIn('7 ·')).toBe('7')
    expect(phraseCountIn('7')).toBeNull()
  })

  it('finds no count in the DJ’s own text, so typing over the comment is not taken for a newer count', () => {
    expect(phraseCountIn('')).toBeNull()
    expect(phraseCountIn('Mine now')).toBeNull()
    expect(phraseCountIn('128 BPM vocal')).toBeNull()
  })
})

describe('isPhraseCount', () => {
  it('takes a whole text shaped like a count for one, lone number included, so a form left with only a count reads as that count', () => {
    expect(isPhraseCount('8')).toBe(true)
    expect(isPhraseCount('2 - 8 (-4)')).toBe(true)
    expect(isPhraseCount(' 8 ')).toBe(true)
  })

  it('takes no text with words in it for a count, so what the DJ typed is never read as one', () => {
    expect(isPhraseCount('')).toBe(false)
    expect(isPhraseCount('Mine now')).toBe(false)
    expect(isPhraseCount('2 - 8 · Peak')).toBe(false)
  })
})

describe('phrasedComment', () => {
  it('prepends like withPhraseCount so today\u2019s saves keep working', () => {
    expect(phrasedComment('Remix vinilo 2019', '2 - 8', 'prepend')).toBe(
      '2 - 8 \u00b7 Remix vinilo 2019',
    )
    expect(phrasedComment('1 - 4 \u00b7 Remix vinilo 2019', '2 - 8', 'prepend')).toBe(
      '2 - 8 \u00b7 Remix vinilo 2019',
    )
  })

  it('keeps a lone number through the prepend mode every save uses, so no save wipes the DJ’s rating', () => {
    expect(phrasedComment('7', '6 - 2', 'prepend')).toBe('6 - 2 · 7')
    expect(phrasedComment('7 · Peak', '6 - 2', 'prepend')).toBe('6 - 2 · Peak')
    expect(phrasedComment('2 (4)', '6 - 2', 'prepend')).toBe('6 - 2')
  })

  it('still replaces a lone number on replace, since that mode asks for the count alone', () => {
    expect(phrasedComment('7', '6 - 2', 'replace')).toBe('6 - 2')
  })

  it('replaces the whole comment with the count when asked, as Enrique wants', () => {
    expect(phrasedComment('Remix vinilo 2019', '2 - 8', 'replace')).toBe('2 - 8')
    expect(phrasedComment('', '2 - 8', 'replace')).toBe('2 - 8')
  })

  it('puts the count alone through the prepend mode on a blank comment, the mode every save uses', () => {
    expect(phrasedComment(' ', '6 - 2', 'prepend')).toBe('6 - 2')
    expect(phrasedComment('4 - 2 \u00b7', '6 - 2', 'prepend')).toBe('6 - 2')
  })

  it('puts the count alone on replace when the My Tags block holds no tag, since a separator before an empty block reads as a mistake', () => {
    expect(phrasedComment('Remix /* */', '6 - 2', 'replace')).toBe('6 - 2')
    expect(phrasedComment('Remix /**/', '6 - 2', 'replace')).toBe('6 - 2')
  })

  it('keeps rekordbox\u2019s My Tags block on replace, so the tags still show in its comment', () => {
    expect(phrasedComment('Remix vinilo 2019 /* Base / Melodia */', '2 - 8', 'replace')).toBe(
      '2 - 8 \u00b7 /* Base / Melodia */',
    )
    expect(phrasedComment('1 - 4 \u00b7 Remix /* Base */', '2 - 8', 'replace')).toBe(
      '2 - 8 \u00b7 /* Base */',
    )
  })
})
