import { describe, expect, it } from 'vitest'
import { phrases } from './anlz'
import { anlzFile, pssiSection } from './anlzFixture'
import { reindexedPhrases } from './phraseReindex'
import { anlzFixture, sectionOf } from './spikeAudioFixture'

const BEAT = 60_000 / 128
const beatsFrom = (firstMs: number, count: number) =>
  Array.from({ length: count }, (_, i) => firstMs + i * BEAT)
const OLD = beatsFrom(25, 260)
const PHRASES = [
  { beat: 1, kind: 1 },
  { beat: 33, kind: 5 },
  { beat: 97, kind: 2 },
]
const ext = (masked = false) => anlzFile(pssiSection(1, PHRASES, masked))

// rekordbox's phrases point at beats of its grid by number. The relocated save moves the audio
// the grid sits on; a phrase left on its number would start on other music, whole beats off.
describe('reindexedPhrases', () => {
  it('puts each phrase on the beat of the new grid at the same music, when a piece moved by more than half a beat', () => {
    const shift = 22_170
    const now = beatsFrom(25 + shift - Math.floor((25 + shift) / BEAT) * BEAT, 320)
    const pssi = reindexedPhrases(ext(), OLD, now, [{ fromMs: 0, shiftMs: shift }])
    if (!pssi) throw new Error('not reindexed')
    const moved = phrases(anlzFile(pssi))?.entries ?? []
    for (const [i, p] of moved.entries()) {
      const was = OLD[PHRASES[i].beat - 1] + shift
      expect(Math.abs(now[p.beat - 1] - was)).toBeLessThan(BEAT / 2)
      expect(p.kind).toBe(PHRASES[i].kind)
    }
    expect(moved.map((p) => p.beat)).toEqual([48, 80, 144])
  })

  it('leaves the phrases as they are when no piece moves them to another beat', () => {
    expect(
      reindexedPhrases(ext(), OLD, OLD, [
        { fromMs: 0, shiftMs: -76 },
        { fromMs: 162_000, shiftMs: 69 },
      ]),
    ).toBeNull()
  })

  // rekordbox masks the phrases on export; read either way, a masked section is written back
  // masked, with the same count, so the key stays the same.
  it('writes a masked section back masked', () => {
    const pssi = reindexedPhrases(ext(true), OLD, OLD, [{ fromMs: 0, shiftMs: BEAT * 2 }])
    if (!pssi) throw new Error('not reindexed')
    const read = phrases(anlzFile(pssi))
    expect(read?.masked).toBe(true)
    expect(read?.entries.map((p) => p.beat)).toEqual([3, 35, 99])
  })

  // The end of the last phrase and the fill beats each entry keeps are beats too.
  it("moves the last phrase's end and the fill beats with the phrases", () => {
    const real = sectionOf(anlzFixture('wav', 'EXT'), 'PSSI')
    const pssi = reindexedPhrases(anlzFile(Buffer.from(real)), OLD, OLD, [
      { fromMs: 0, shiftMs: BEAT * 4 },
    ])
    if (!pssi) throw new Error('not reindexed')
    expect(pssi.readUInt16BE(26)).toBe(real.readUInt16BE(26) + 4)
    const third = 32 + 2 * 24
    for (const at of [12, 14, 16])
      expect(pssi.readUInt16BE(third + at)).toBe(real.readUInt16BE(third + at) + 4)
    expect(pssi.subarray(0, 26).equals(real.subarray(0, 26))).toBe(true)
  })

  it('answers null for an analysis without phrases', () => {
    expect(reindexedPhrases(anlzFile(), OLD, OLD, [{ fromMs: 0, shiftMs: 5000 }])).toBeNull()
  })
})
