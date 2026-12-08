import { describe, expect, it } from 'vitest'
import { monoWaves } from './anlzWaves'
import { anlzFixture, correlation, sectionOf, spikeAudio } from './spikeAudioFixture'

// PWV3 reaches 0.99995, and a plain-peak curve 0.91, so 0.99 tells the right curve from a close one.
const PWV3_MIN_CORRELATION = 0.99
// rekordbox's preview filter is unknown (docs/anlz-secciones.md): no reasonable curve brought PWAV
// past 0.87, so the bar sits just under it and still catches a drawing that stops following the audio.
const PWAV_MIN_CORRELATION = 0.85
// PWV2 is 15 almost everywhere, so correlation says little; the mean height gap measures 0.72.
const PWV2_MAX_MEAN_GAP = 0.8
// Whiteness approximates an unknown rule: 91 % of PWV3 entries and 90 % of PWAV columns land within
// one step of rekordbox's, so these bars sit just under that.
const PWV3_MIN_WHITENESS_NEAR = 0.9
const PWAV_MIN_WHITENESS_NEAR = 0.88
// The MP3 and M4A analyses are the same audio after lossy coding, shifted by the codec's delay
// (2257 and 1024 samples, 7.7 and 3.5 entries), so only a whole-entry lag can be aligned: 0.937
// and 0.900 at their best lag. Correlation ignores scale, so the mean height checks the gain.
const LOSSY_MIN_CORRELATION = { mp3: 0.92, m4a: 0.88 }
const MAX_GAIN_DRIFT = 0.05
// The same signal rendered at 48 and 96 kHz reaches 0.9997 and 0.9996 against 44.1 kHz.
const RATE_MIN_CORRELATION = 0.99

const body = (section: Buffer) => section.subarray(section.readUInt32BE(4))
const heights = (b: Buffer) => Array.from(body(b), (v) => v & 0x1f)
const header = (section: Buffer) => section.subarray(0, section.readUInt32BE(4))
const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length

function nearWhiteness(mine: Buffer, theirs: Buffer): number {
  const a = body(mine)
  const b = body(theirs)
  let near = 0
  for (let i = 0; i < a.length; i++) if (Math.abs((a[i] >> 5) - (b[i] >> 5)) <= 1) near++
  return near / a.length
}

function bestLag(
  mine: number[],
  theirs: number[],
): { r: number; mine: number[]; theirs: number[] } {
  let best = { r: -1, mine: [] as number[], theirs: [] as number[] }
  for (let lag = 0; lag <= 15; lag++) {
    const n = Math.min(mine.length, theirs.length - lag)
    const a = mine.slice(0, n)
    const b = theirs.slice(lag, lag + n)
    const r = correlation(a, b)
    if (r > best.r) best = { r, mine: a, theirs: b }
  }
  return best
}

describe('monoWaves', () => {
  it('writes as many entries as rekordbox for the same audio', () => {
    const w = monoWaves(spikeAudio(44100), 44100)
    expect(w.pwav.length).toBe(420)
    expect(w.pwv2.length).toBe(120)
    expect(w.pwv3.length).toBe(15939)
  })

  it('carries the headers rekordbox writes', () => {
    const w = monoWaves(spikeAudio(44100), 44100)
    const dat = anlzFixture('wav', 'DAT')
    const ext = anlzFixture('wav', 'EXT')
    expect(header(w.pwav)).toEqual(header(sectionOf(dat, 'PWAV')))
    expect(header(w.pwv2)).toEqual(header(sectionOf(dat, 'PWV2')))
    expect(header(w.pwv3)).toEqual(header(sectionOf(ext, 'PWV3')))
  })

  it('draws the envelope rekordbox draws', () => {
    const w = monoWaves(spikeAudio(44100), 44100)
    const theirs = (file: Buffer, tag: string) => heights(sectionOf(file, tag))
    expect(correlation(heights(w.pwv3), theirs(anlzFixture('wav', 'EXT'), 'PWV3'))).toBeGreaterThan(
      PWV3_MIN_CORRELATION,
    )
    expect(correlation(heights(w.pwav), theirs(anlzFixture('wav', 'DAT'), 'PWAV'))).toBeGreaterThan(
      PWAV_MIN_CORRELATION,
    )
  })

  it('colours the detail and the preview close to rekordbox', () => {
    const w = monoWaves(spikeAudio(44100), 44100)
    expect(nearWhiteness(w.pwv3, sectionOf(anlzFixture('wav', 'EXT'), 'PWV3'))).toBeGreaterThan(
      PWV3_MIN_WHITENESS_NEAR,
    )
    expect(nearWhiteness(w.pwav, sectionOf(anlzFixture('wav', 'DAT'), 'PWAV'))).toBeGreaterThan(
      PWAV_MIN_WHITENESS_NEAR,
    )
  })

  it.each(['mp3', 'm4a'] as const)(
    'draws the envelope and the height scale rekordbox drew from the %s of the same audio',
    (kind) => {
      const mine = heights(monoWaves(spikeAudio(44100), 44100).pwv3)
      const aligned = bestLag(mine, heights(sectionOf(anlzFixture(kind, 'EXT'), 'PWV3')))
      expect(aligned.r).toBeGreaterThan(LOSSY_MIN_CORRELATION[kind])
      expect(Math.abs(mean(aligned.theirs) / mean(aligned.mine) - 1)).toBeLessThan(MAX_GAIN_DRIFT)
    },
  )

  it.each([48000, 96000])(
    'draws the same wave at %i Hz as at 44.1 kHz, so the sample rate never changes the drawing',
    (rate) => {
      const pcm = spikeAudio(rate)
      const mine = heights(monoWaves(pcm, rate).pwv3)
      const reference = heights(monoWaves(spikeAudio(44100), 44100).pwv3)
      expect(mine.length).toBe(Math.ceil((pcm.length * 150) / rate))
      const n = Math.min(mine.length, reference.length)
      expect(correlation(mine.slice(0, n), reference.slice(0, n))).toBeGreaterThan(
        RATE_MIN_CORRELATION,
      )
    },
  )

  it('draws the tiny preview within its four bits and close to rekordbox', () => {
    const mine = Array.from(body(monoWaves(spikeAudio(44100), 44100).pwv2))
    const theirs = Array.from(body(sectionOf(anlzFixture('wav', 'DAT'), 'PWV2')))
    expect(mine.every((v) => v <= 0x0f)).toBe(true)
    const gap = mine.reduce((sum, v, i) => sum + Math.abs(v - theirs[i]), 0) / mine.length
    expect(gap).toBeLessThan(PWV2_MAX_MEAN_GAP)
  })

  it('writes a flat wave for silence instead of failing, white as rekordbox draws it', () => {
    const w = monoWaves(new Float32Array(44100 * 5), 44100)
    expect(body(w.pwv3).every((v) => v === 0xe0)).toBe(true)
    expect(body(w.pwav).every((v) => v === 0xa2)).toBe(true)
    expect(body(w.pwv2).every((v) => v === 0x02)).toBe(true)
  })

  it('keeps the previews at their fixed width for a track shorter than their columns, so rekordbox can still draw them', () => {
    const w = monoWaves(new Float32Array(100).fill(0.5), 44100)
    expect(body(w.pwav).length).toBe(400)
    expect(body(w.pwv2).length).toBe(100)
    expect(body(w.pwv3).length).toBe(1)
  })

  it('writes valid empty sections for empty audio instead of throwing', () => {
    const w = monoWaves(new Float32Array(0), 44100)
    expect(w.pwv3.readUInt32BE(16)).toBe(0)
    expect(w.pwv3.length).toBe(24)
    expect(body(w.pwav).length).toBe(400)
    expect(body(w.pwv2).length).toBe(100)
  })
})
