import { describe, expect, it } from 'vitest'
import {
  HOT_CUE_DEFAULT_COLOR,
  HOT_CUE_DEFAULT_INDEX,
  HOT_CUE_PICKER,
  hotCueArgb,
  hotCueColor,
  MEMORY_CUE_COLOR,
  nearestHotCueColor,
  padLetterColor,
} from './rekordboxCueColors'

describe('rekordbox cue colours', () => {
  it('paints the four countdown colours as rekordbox shows them', () => {
    expect(hotCueColor(1)).toBe('#305aff')
    expect(hotCueColor(22)).toBe('#28e214')
    expect(hotCueColor(32)).toBe('#c3af04')
    expect(hotCueColor(42)).toBe('#e62828')
  })

  it('covers rekordbox whole table, first to last', () => {
    expect(hotCueColor(2)).toBe('#5073ff')
    expect(hotCueColor(62)).toBe('#6473ff')
  })

  it('falls back to rekordbox default for a cue with no colour or an unknown index', () => {
    expect(hotCueColor(null)).toBe(HOT_CUE_DEFAULT_COLOR)
    expect(hotCueColor(0)).toBe(HOT_CUE_DEFAULT_COLOR)
    expect(hotCueColor(63)).toBe(HOT_CUE_DEFAULT_COLOR)
  })

  it('draws memory cues red, as rekordbox does', () => {
    expect(MEMORY_CUE_COLOR).toBe('#e62828')
  })

  it('offers the 16 colours of rekordbox picker, the four of the countdown among them', () => {
    expect(HOT_CUE_PICKER).toHaveLength(16)
    expect(HOT_CUE_PICKER).toEqual(expect.arrayContaining([1, 22, 32, 42]))
    expect(new Set(HOT_CUE_PICKER.map(hotCueColor)).size).toBe(16)
  })

  it('lays the colours out as rekordbox picker does, four rows from the pinks to the reds', () => {
    expect(HOT_CUE_PICKER).toEqual([48, 52, 56, 60, 1, 5, 9, 14, 18, 22, 26, 30, 32, 38, 42, 45])
  })

  it('gives a new hot cue the colour rekordbox draws a cue without one', () => {
    expect(hotCueColor(HOT_CUE_DEFAULT_INDEX)).toBe(HOT_CUE_DEFAULT_COLOR)
  })

  it('writes each colour to Engine DJ as the opaque ARGB of the same swatch, so the pad lights as Surco drew it', () => {
    expect(hotCueArgb(22)).toBe(0xff28e214)
    expect(hotCueArgb(1)).toBe(0xff305aff)
    expect(hotCueArgb(null)).toBe(0xff28e214)
  })

  it('reads every colour Surco writes back as the same index, so an untouched cue never looks recoloured', () => {
    for (let index = 1; index <= 62; index++)
      expect(nearestHotCueColor(hotCueArgb(index))).toBe(index)
  })

  it('reads an Engine DJ pad colour as the closest swatch of the table, since Engine has its own palette', () => {
    expect(nearestHotCueColor(0xfff4d338)).toBe(33)
    expect(nearestHotCueColor(0xffef8130)).toBe(38)
  })

  // A white letter on rekordbox's default green read at 1.8:1, so the A on the commonest pad
  // was hard to make out. Each colour takes the ink, dark or light, that WCAG says reads best,
  // which on every swatch of the table reaches the 4.5:1 of body text.
  it('letters every pad of the table in an ink that reads at 4.5:1 or more on its colour', () => {
    const luminance = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a: string, b: string): number => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (hi + 0.05) / (lo + 0.05)
    }
    for (let index = 1; index <= 62; index++) {
      const colour = hotCueColor(index)
      expect(contrast(padLetterColor(colour), colour), colour).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(padLetterColor(HOT_CUE_DEFAULT_COLOR), HOT_CUE_DEFAULT_COLOR)).toBeGreaterThan(
      10,
    )
  })
})
