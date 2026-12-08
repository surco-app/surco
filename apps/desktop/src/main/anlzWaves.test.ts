import { describe, expect, it } from 'vitest'
import { monoWaves } from './anlzWaves'
import { anlzFixture, correlation, sectionOf, spikeAudio } from './spikeAudioFixture'

// rekordbox's preview filter is unknown: no reasonable curve brought PWAV past 0.87 (PWV3 reaches
// 0.9999), so the bar sits just under it and still catches a drawing that stops following the audio.
const MIN_CORRELATION = 0.85

const body = (section: Buffer) => section.subarray(section.readUInt32BE(4))
const heights = (b: Buffer) => Array.from(body(b), (v) => v & 0x1f)
const header = (section: Buffer) => section.subarray(0, section.readUInt32BE(4))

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
      MIN_CORRELATION,
    )
    expect(correlation(heights(w.pwav), theirs(anlzFixture('wav', 'DAT'), 'PWAV'))).toBeGreaterThan(
      MIN_CORRELATION,
    )
  })

  it('writes a flat wave for silence instead of failing', () => {
    expect(heights(monoWaves(new Float32Array(44100 * 5), 44100).pwv3).every((h) => h === 0)).toBe(
      true,
    )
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
