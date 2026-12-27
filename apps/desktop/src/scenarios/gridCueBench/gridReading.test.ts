import { describe, expect, it } from 'vitest'
import { auditGrid, REKORDBOX_BEAT_AFTER_RISE_MS } from '../../main/beatGrid'
import { TEMPO_SAMPLE_RATE } from '../../main/tempo'
import { checkOfAudit, type GridCheck } from '../../shared/gridAudit'
import type { Percussion, Recipe, Section } from './recipe'
import { synthTrack, toDetectorRate } from './synth'

const CLEAN: Section[] = [
  { kind: 'kicks', bars: 16 },
  { kind: 'drop', bars: 32 },
  { kind: 'outro', bars: 16 },
]
const TEXTBOOK: Section[] = [
  { kind: 'kicks', bars: 16 },
  { kind: 'break', bars: 8 },
  { kind: 'drop', bars: 32 },
  { kind: 'break', bars: 8 },
  { kind: 'drop', bars: 16 },
  { kind: 'outro', bars: 8 },
]

function heard(bpm: number, firstBeatMs: number, sections: Section[], percussion: Percussion) {
  const recipe: Recipe = {
    id: 'reading',
    bpm,
    firstBeatMs,
    sections,
    percussion,
    programGrid: { kind: 'exact' },
    expect: { before: 'fine', outcome: 'untouched' },
  }
  const track = synthTrack(recipe)
  return { pcm: toDetectorRate(track.pcm), truth: track.truth.beats.map((b) => b.ms) }
}

// How the list and Auto read a grid: the bench's auditOf with no fine phases, so a grid it
// cannot hear reads as unmeasured and never as tempo.
function readingOf(pcm: Float32Array, beats: number[]): GridCheck {
  const audit = auditGrid(pcm, TEMPO_SAMPLE_RATE, beats, 0)
  const periodMs = (beats[beats.length - 1] - beats[0]) / (beats.length - 1)
  return checkOfAudit({ ...audit, periodMs, heardPerMinute: 0 }, beats)
}

const medianOf = (check: GridCheck): number | null =>
  check.kind === 'measured' ? check.medianMs : null

function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

describe('the reading of a grid', () => {
  // rekordbox keeps each beat floored to the millisecond and other programs round or keep
  // decimals: the same grid reaches the audit up to a millisecond apart beat by beat. Read in
  // whole steps of a 192nd of a beat (2.4 ms at 128), that tipped one step in one case in six,
  // and near the tolerance it flipped whether the track showed in «Rejilla mal».
  it('moves by less than a millisecond when every beat moves by less than one', () => {
    const random = seeded(17)
    const off: string[] = []
    let read = 0
    for (let n = 0; n < 12; n++) {
      const bpm = 120 + 55 * random()
      const percussion: Percussion = n % 2 === 0 ? {} : { offbeatBass: true, sixteenthHats: true }
      const { pcm, truth } = heard(bpm, 200 + 300 * random(), CLEAN, percussion)
      for (let k = 0; k < 4; k++) {
        const lateMs = 15 * random()
        const exact = truth.map((ms) => ms + REKORDBOX_BEAT_AFTER_RISE_MS + lateMs)
        const asRead = [exact, exact.map(Math.floor), exact.map(Math.round)].map((beats) =>
          medianOf(readingOf(pcm, beats)),
        )
        const [fromExact, ...others] = asRead
        if (fromExact === null) continue
        read++
        for (const other of others)
          if (other === null || Math.abs(other - fromExact) >= 1)
            off.push(`${bpm.toFixed(1)} BPM, ${lateMs.toFixed(2)} ms late: ${asRead.join(' / ')}`)
      }
    }
    expect(read).toBeGreaterThanOrEqual(36)
    expect(off).toEqual([])
  }, 60_000)

  // What the tolerance means was set on the reading in whole 192nds of a beat, which on average
  // over where the bins fall put this kick 1.12 ms before the line. A reading that follows the
  // beats must keep that mean: read earlier, every grid slightly late would cross 10 ms sooner
  // and Auto would save grids that were within it.
  it('reads on average where the whole-bin reading did, so the tolerance keeps its meaning', () => {
    const { pcm, truth } = heard(128, 210, CLEAN, {})
    const residuals: number[] = []
    for (let tenths = -50; tenths <= 50; tenths++) {
      const lateMs = tenths / 10
      const beats = truth.map((ms) => ms + REKORDBOX_BEAT_AFTER_RISE_MS + lateMs)
      for (const w of auditGrid(pcm, TEMPO_SAMPLE_RATE, beats, 0).windows)
        residuals.push(w.offsetMs + lateMs)
    }
    const mean = residuals.reduce((a, b) => a + b, 0) / residuals.length
    expect(Math.abs(mean - -1.12)).toBeLessThan(0.3)
  }, 60_000)

  // A kick on the beat and a sixteenth of nearly its strength: the whole-bin audit was sure of
  // which one is the beat in some windows and dropped the rest, about two in five kept over
  // where its bins could fall. A window sure at only a few of the offsets is one the old audit
  // mostly dropped; counting it would put readings of a coin toss into the median, and the
  // «Rejilla mal» tolerance was set without them.
  it('keeps a window where two hits compete as often as the whole-bin reading kept it', () => {
    const { pcm, truth } = heard(128, 201.3, TEXTBOOK, { denseOffKick: true })
    let kept = 0
    let total = 0
    for (let halves = 0; halves <= 30; halves++) {
      const lateMs = halves / 2
      const audit = auditGrid(
        pcm,
        TEMPO_SAMPLE_RATE,
        truth.map((ms) => ms + REKORDBOX_BEAT_AFTER_RISE_MS + lateMs),
        0,
      )
      kept += audit.windows.length
      total += audit.total
    }
    expect(kept / total).toBeGreaterThan(0.34)
    expect(kept / total).toBeLessThan(0.46)
  }, 60_000)

  // The tolerance is 10 ms: a grid 9.6 ms late and the same grid 10.4 ms late must read 0.8 ms
  // apart, so the verdict changes there and only there.
  it('follows a grid moved by less than a millisecond near the tolerance by as much as it moved', () => {
    const { pcm, truth } = heard(128, 250.37, CLEAN, {})
    const at = (lateMs: number) =>
      medianOf(
        readingOf(
          pcm,
          truth.map((ms) => ms + REKORDBOX_BEAT_AFTER_RISE_MS + lateMs),
        ),
      )
    for (const lateMs of [9.6, 9.9, 10.2]) {
      const before = at(lateMs)
      const after = at(lateMs + 0.8)
      expect(before).not.toBeNull()
      expect(after).not.toBeNull()
      expect((before ?? 0) - (after ?? 0)).toBeGreaterThan(0.5)
      expect((before ?? 0) - (after ?? 0)).toBeLessThan(1.1)
    }
  })

  // A beat's frames were taken from the one at or before its first half beat, and that frame
  // fell before the beat and was skipped, so one frame of each off-beat went unheard; which one
  // changed with every 1.45 ms the grid moved. Where an off-beat sound competes with the kick,
  // that hole tipped readings a whole bin and the median swayed by 0.9 ms while the grid moved
  // by a few tenths, landing the reading either side of the tolerance by where the frames fell.
  it('holds a clean kick still while the grid moves across the tolerance', () => {
    const { pcm, truth } = heard(128, 250.37, CLEAN, {})
    const residuals: number[] = []
    for (let tenths = 60; tenths <= 130; tenths++) {
      const lateMs = tenths / 10
      const median = medianOf(
        readingOf(
          pcm,
          truth.map((ms) => ms + REKORDBOX_BEAT_AFTER_RISE_MS + lateMs),
        ),
      )
      if (median !== null) residuals.push(median + lateMs)
    }
    expect(residuals).toHaveLength(71)
    expect(Math.max(...residuals) - Math.min(...residuals)).toBeLessThan(0.3)
  }, 60_000)

  // Kicks on every sixteenth, the louder one on the beat: each window chose between two rises,
  // and hearing them in whole steps tipped the choice back and forth as the grid moved by a
  // tenth of a millisecond. The windows split between readings 15 ms apart and the median
  // jumped from one side to the other.
  it('does not jump by tens of milliseconds when the grid moves by a tenth of one over dense kicks', () => {
    const { pcm, truth } = heard(136, 201.3, TEXTBOOK, { denseOffKick: true })
    const jumps: string[] = []
    let previous: number | null = null
    let read = 0
    for (let tenths = 0; tenths <= 150; tenths++) {
      const lateMs = tenths / 10
      const median = medianOf(
        readingOf(
          pcm,
          truth.map((ms) => ms + REKORDBOX_BEAT_AFTER_RISE_MS + lateMs),
        ),
      )
      const reading = median === null ? null : median + lateMs
      if (reading === null) continue
      read++
      if (previous !== null && Math.abs(reading - previous) >= 1)
        jumps.push(`${lateMs.toFixed(1)} ms late: ${previous.toFixed(2)} -> ${reading.toFixed(2)}`)
      previous = reading
    }
    expect(read).toBeGreaterThan(140)
    expect(jumps).toEqual([])
  }, 60_000)

  // A 128 BPM kick on every beat, each followed by a second hit where `atMs` puts it, read on a
  // grid on the kick.
  const kickAnd = (
    second: {
      atMs: (beatMs: number, random: () => number) => number
      hz: number
      strength: number
    } | null,
  ) => {
    const periodMs = 60_000 / 128
    const pcm = new Float32Array(TEMPO_SAMPLE_RATE * 90)
    const random = seeded(7)
    const hit = (ms: number, hz: number, strength: number) => {
      const start = Math.round((ms / 1000) * TEMPO_SAMPLE_RATE)
      for (let i = 0; i < TEMPO_SAMPLE_RATE * 0.2 && start + i < pcm.length; i++) {
        const t = i / TEMPO_SAMPLE_RATE
        pcm[start + i] +=
          strength *
          (Math.sin(2 * Math.PI * hz * t) * Math.exp(-(t * 1000) / 60) +
            0.3 * (random() * 2 - 1) * Math.exp(-(t * 1000) / 3))
      }
    }
    const beats: number[] = []
    for (let ms = 300.4; ms < pcm.length / (TEMPO_SAMPLE_RATE / 1000) - 300; ms += periodMs) {
      beats.push(ms)
      hit(ms, 60, 1)
      if (second) hit(second.atMs(ms, random), second.hz, second.strength)
    }
    for (let i = 0; i < pcm.length; i++) pcm[i] += 0.003 * (random() * 2 - 1)
    return medianOf(
      readingOf(
        pcm,
        beats.map((ms) => ms + REKORDBOX_BEAT_AFTER_RISE_MS),
      ),
    )
  }
  // A low hit past the off-beat, weaker than the kick: the offsets hear the kick, and the
  // reading must stay where the kick alone reads, neither pulled toward the other hit nor
  // dropped, or a right grid over a busy off-beat would read off or leave the list unmeasured.
  it('reads the kick past a weaker hit after the off-beat', () => {
    const alone = kickAnd(null)
    expect(alone).not.toBeNull()
    const median = kickAnd({
      atMs: (beatMs, random) => beatMs + 60_000 / 128 / 2 + 15 + 1.5 * (random() * 2 - 1),
      hz: 70,
      strength: 0.6,
    })
    expect(median).not.toBeNull()
    expect(Math.abs((median ?? 0) - (alone ?? 0))).toBeLessThan(1)
  }, 60_000)

  // A kick layered with a second attack 6 ms after it, as strong: a real track like that read
  // fine and lost its measure to a rule that dropped every window whose offsets spread. Read on
  // the grid of its first attack, it must stay measured and read there.
  it('reads a layered kick on its first attack', () => {
    const alone = kickAnd(null)
    const median = kickAnd({ atMs: (beatMs) => beatMs + 6, hz: 60, strength: 1 })
    expect(median).not.toBeNull()
    expect(Math.abs((median ?? 0) - (alone ?? 0))).toBeLessThan(1)
  }, 60_000)
})
