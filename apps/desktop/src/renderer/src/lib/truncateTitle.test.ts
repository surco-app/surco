import { describe, expect, it } from 'vitest'
import { truncatePathMiddle, truncateTitleMiddle } from './truncateTitle'

const graphemes = (s: string): string[] =>
  Array.from(
    new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s),
    (g) => g.segment,
  )
const width = (s: string): number => graphemes(s).length

describe('truncateTitleMiddle', () => {
  it('keeps the closing words of the mix, where versions of one track tell apart', () => {
    expect(truncateTitleMiddle('Pray (W.I.P. In The Church Mix)', 22, width)).toBe(
      'Pray (W.I.P. In … Mix)',
    )
  })

  it('fills the width it is given and never more', () => {
    for (let room = 8; room < 31; room++) {
      const out = truncateTitleMiddle('Pray (W.I.P. In The Church Mix)', room, width)
      if (out === 'Pray (W.I.P. In The Church Mix)') continue
      expect(width(out)).toBeLessThanOrEqual(room)
      expect(width(out)).toBeGreaterThanOrEqual(room - 1)
    }
  })

  it('leaves a title that fits as it is', () => {
    expect(truncateTitleMiddle('Pray (Radio Edit)', 40, width)).toBe('Pray (Radio Edit)')
  })

  it('leaves a title without a closing parenthesis to the usual end truncation', () => {
    expect(truncateTitleMiddle('A very long title that has no version at all', 12, width)).toBe(
      'A very long title that has no version at all',
    )
    expect(truncateTitleMiddle('Pray (W.I.P. In The Church Mix) Live', 12, width)).toBe(
      'Pray (W.I.P. In The Church Mix) Live',
    )
  })

  it('gives up when the kept end alone would not fit, so the row still shows the start', () => {
    expect(truncateTitleMiddle('Pray (W.I.P. In The Church Mix)', 6, width)).toBe(
      'Pray (W.I.P. In The Church Mix)',
    )
  })

  it('keeps the version alone when asked, for a row under a release that already names the track', () => {
    expect(
      truncateTitleMiddle('Pray (W.I.P. In The Church Dub)', 6, width, { tailAlone: true }),
    ).toBe('… Dub)')
    expect(truncateTitleMiddle('Pray (Original Version)', 6, width, { tailAlone: true })).toBe(
      'Pray (Original Version)',
    )
  })

  it('keeps the whole parenthesis when it is a single word', () => {
    expect(truncateTitleMiddle('Somebody That I Used To Know (Remix)', 20, width)).toBe(
      'Somebody Th… (Remix)',
    )
  })

  it('reads the outer parenthesis when another one is nested inside it', () => {
    const out = truncateTitleMiddle('Children (Robert Miles (UK) Dream Version)', 24, width)
    expect(out.startsWith('Children (')).toBe(true)
    expect(out.endsWith('… Version)')).toBe(true)
    expect(width(out)).toBeLessThanOrEqual(24)
  })

  it('leaves a title whose closing parenthesis opens nowhere', () => {
    expect(truncateTitleMiddle('Pray W.I.P. In The Church Mix)', 12, width)).toBe(
      'Pray W.I.P. In The Church Mix)',
    )
  })

  it('never splits a letter from its accent', () => {
    const title = 'Cafe\u0301 Cafe\u0301 Cafe\u0301 Cafe\u0301 (Ope\u0301ra Mix)'
    const units = (s: string): number => s.length
    for (let room = 10; room < 30; room++) {
      const out = truncateTitleMiddle(title, room, units)
      expect(out.endsWith('… Mix)')).toBe(true)
      expect(out.slice(0, out.indexOf('…')).endsWith('e')).toBe(false)
    }
  })

  it('never splits an emoji', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'
    const title = `Party ${family.repeat(5)} Anthem (Club Mix)`
    for (let room = 8; room < 20; room++) {
      const out = truncateTitleMiddle(title, room, width)
      expect(out.endsWith('… Mix)')).toBe(true)
      const head = out.slice(0, out.indexOf('…'))
      expect(graphemes(head).every((g) => g === family || g.length === 1)).toBe(true)
    }
  })

  it('keeps a version written in square brackets, the way stores tag remasters, so two releases of one track still tell apart', () => {
    expect(truncateTitleMiddle('Strings of Life [Remastered 2026]', 24, width)).toBe(
      'Strings of Life [… 2026]',
    )
  })

  it('leaves an Arabic or Hebrew title to the browser, since cutting it here puts the brackets and the ellipsis on the wrong side', () => {
    expect(truncateTitleMiddle('ليلة في القاهرة (ريمكس ممتد)', 12, width)).toBe(
      'ليلة في القاهرة (ريمكس ممتد)',
    )
    expect(truncateTitleMiddle('לילה בתל אביב (רמיקס מורחב)', 12, width)).toBe(
      'לילה בתל אביב (רמיקס מורחב)',
    )
  })

  it('measures with the width it is handed, not with the letter count', () => {
    const wide = (s: string): number => graphemes(s).reduce((n, g) => n + (g === 'W' ? 3 : 1), 0)
    const out = truncateTitleMiddle('WWWW WWWW WWWW (Extended Mix)', 20, wide)
    expect(wide(out)).toBeLessThanOrEqual(20)
    expect(out.endsWith('… Mix)')).toBe(true)
  })
})

describe('truncatePathMiddle', () => {
  const path = '/var/folders/bx/s98wgcyn5f/T/Surco Exports'

  it('keeps the last folder of a long path, the one that says where the files go', () => {
    expect(truncatePathMiddle(path, path, 30, width)).toBe('/var/folders/bx…/Surco Exports')
  })

  it('cuts the path inside a sentence and leaves the words after it whole', () => {
    const text = `Die Dateien werden in ${path} gespeichert`
    const out = truncatePathMiddle(text, path, 54, width)
    expect(out.startsWith('Die Dateien werden in /var')).toBe(true)
    expect(out.endsWith('…/Surco Exports gespeichert')).toBe(true)
    expect(width(out)).toBeLessThanOrEqual(54)
  })

  it('reads a Windows path the same way', () => {
    const windows = 'C:\\Users\\dj\\AppData\\Roaming\\Surco'
    expect(truncatePathMiddle(windows, windows, 18, width)).toBe('C:\\Users\\dj…\\Surco')
  })

  it('leaves a path that fits, and a value with no folder in it, as they are', () => {
    expect(truncatePathMiddle(path, path, 60, width)).toBe(path)
    expect(truncatePathMiddle('Default folder', 'Default folder', 5, width)).toBe('Default folder')
  })

  it('keeps the folder a file sits in as well, since every Traktor version names its file collection.nml', () => {
    const nml = '/Users/dj/Documents/Native Instruments/Traktor 4.0.2/collection.nml'
    expect(truncatePathMiddle(nml, nml, 40, width)).toBe('/Users/dj/…/Traktor 4.0.2/collection.nml')
    expect(truncatePathMiddle(nml, nml, 20, width)).toBe('/Use…/collection.nml')
  })

  it('gives up when the last folder alone would not fit, so the start still shows', () => {
    expect(truncatePathMiddle(path, path, 12, width)).toBe(path)
  })
})
