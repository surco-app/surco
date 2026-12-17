import { describe, expect, it } from 'vitest'
import { REKORDBOX_BEAT_AFTER_RISE_MS } from '../../main/beatGrid'
import { basicEngine } from '../../shared/autoCue/basic'
import type { AutoCueEngine } from '../../shared/autoCue/engine'
import type { DropProposal } from '../../shared/autoCue/types'
import { MY_FLOW_ID, START_AND_DROP, START_AND_END } from '../../shared/cueFlows'
import { type CueMetrics, cueCounts, perfectOf, runCues } from './cueRun'
import type { GridAlteration, Recipe, Section, Truth } from './recipe'
import { synthTrack } from './synth'

const recipe = (over: Partial<Recipe> = {}): Recipe => ({
  id: 'cue-run',
  bpm: 128,
  firstBeatMs: 250,
  sections: [
    { kind: 'kicks', bars: 16 },
    { kind: 'break', bars: 8 },
    { kind: 'drop', bars: 32 },
    { kind: 'break', bars: 8 },
    { kind: 'drop', bars: 32 },
    { kind: 'outro', bars: 8 },
  ],
  programGrid: { kind: 'exact' },
  expect: { before: 'fine', outcome: 'untouched' },
  ...over,
})

const engineOf = (propose: (truth: Truth) => DropProposal[], truth: Truth): AutoCueEngine => ({
  canLearn: false,
  minTasteTracks: 0,
  dropProposals: () => propose(truth),
  tasteTrackOf: () => null,
  tuneDropTaste: () => null,
})

const sureDrops = (truth: Truth): DropProposal[] =>
  truth.drops.map((ms) => ({ ms, sure: true, quietBars: 0 }))

const barsLater = (truth: Truth, bars: number) => (ms: number) => {
  const at = truth.beats.findIndex((b) => b.ms === ms)
  return truth.beats[at + bars * 4].ms
}

// Walked by hand: JSON.stringify would write a NaN as null and hide it.
const numbersOf = (value: unknown): number[] => {
  if (typeof value === 'number') return [value]
  if (value === null || typeof value !== 'object') return []
  return Object.values(value).flatMap(numbersOf)
}

const nothingFound = (metrics: CueMetrics) => {
  const { cues } = metrics
  return cues.exact + cues.otherBeat + cues.extra + cues.inSilence + cues.outside
}

const textbook = recipe()
const textbookTrack = synthTrack(textbook)

describe('runCues', () => {
  // With the engine right and the grid true, every cue the flow places is the one it should:
  // anything else the bench counts would be its own error, not the app's.
  it('counts a perfect track as perfect', () => {
    const engine = engineOf(sureDrops, textbookTrack.truth)

    const metrics = runCues(textbookTrack, textbook, engine, {
      flowId: 'mix-in',
      grid: 'truth',
      accept: 'all',
    })

    expect(metrics.perfect).toBe(true)
    expect(metrics.cues.expected).toBeGreaterThan(0)
    expect(metrics.cues.exact).toBe(metrics.cues.expected)
    expect(metrics.cues.offDownbeat).toBe(0)
    expect(metrics.drops).toEqual({ expected: 2, found: 2, right: 2, sure: 2, sureRight: 2 })
  })

  // The hand-written list is the judge where there is one: a flow that puts its countdown 16
  // bars back where the DJ wanted it 15 back is wrong, though the rules agree with themselves.
  it('judges the cues against the hand-written list when the recipe has one', () => {
    const engine = engineOf(sureDrops, textbookTrack.truth)
    const run = (handCues: Recipe['handCues']) =>
      runCues(textbookTrack, { ...textbook, handCues }, engine, {
        flowId: 'mix-in',
        grid: 'truth',
        accept: 'all',
      })
    const asWritten = run({
      'mix-in': [
        { bar: 8, place: 'hot' },
        { bar: 24, place: 'call' },
        { bar: 48, place: 'hot' },
        { bar: 64, place: 'call' },
      ],
    })
    const otherwise = run({
      'mix-in': [
        { bar: 9, place: 'hot' },
        { bar: 24, place: 'call' },
        { bar: 49, place: 'hot' },
        { bar: 64, place: 'call' },
        { bar: 70, place: 'both' },
      ],
    })

    expect(asWritten.perfect).toBe(true)
    expect(otherwise.cues.expected).toBe(6)
    expect(otherwise.cues.exact).toBe(2)
    expect(otherwise.cues.barsOff[8]).toBe(0)
    expect(otherwise.cues.missing).toBe(4)
    expect(otherwise.cues.extra).toBe(2)
    expect(otherwise.perfect).toBe(false)
  })

  // A bar past the end of the track is a typo in the list, and judged as written it would read
  // as a cue the app missed.
  it('names the recipe and the bar when a hand-written cue is outside the track', () => {
    const engine = engineOf(sureDrops, textbookTrack.truth)
    const handCues = { 'mix-in': [{ bar: 500, place: 'hot' as const }] }

    expect(() =>
      runCues(textbookTrack, { ...textbook, handCues }, engine, {
        flowId: 'mix-in',
        grid: 'truth',
        accept: 'all',
      }),
    ).toThrow(/cue-run.*bar 500/)
  })

  // My flow is the one shipped flow with a first-beat rule, kept for users who still use it, and
  // that rule is the only one that reads where the sound starts: it puts the start cue on the
  // first beat that sounds.
  it('places My flow with its start cue on the first beat that sounds', () => {
    const silent = recipe({
      bpm: 138.93,
      firstBeatMs: 0,
      leadSilenceMs: 1300,
      sections: [
        { kind: 'kicks', bars: 8 },
        { kind: 'drop', bars: 32 },
        { kind: 'outro', bars: 8 },
      ],
      handCues: {
        [MY_FLOW_ID]: [
          { bar: 0, place: 'both' },
          { bar: 8, place: 'call' },
        ],
      },
    })
    const track = synthTrack(silent)

    const metrics = runCues(track, silent, engineOf(sureDrops, track.truth), {
      flowId: MY_FLOW_ID,
      grid: 'program',
      accept: 'all',
    })

    expect(metrics.cues.expected).toBe(3)
    expect(metrics.perfect).toBe(true)
  })

  // A grid runs on to the end of the file, past where the music stops. Entrada y salida counts
  // its way out from the bar line where the music ends, so 32 bars before bar 104, not before
  // bar 112.
  it('places the way out of Entrada y salida from where the music ends, on a grid that runs on into silence', () => {
    const tail = recipe({
      sections: [...textbook.sections, { kind: 'silence', bars: 8 }],
      handCues: {
        [START_AND_END.id]: [
          { bar: 0, place: 'hot' },
          { bar: 8, place: 'hot' },
          { bar: 24, place: 'call' },
          { bar: 48, place: 'hot' },
          { bar: 64, place: 'call' },
          { bar: 72, place: 'hot' },
        ],
      },
    })
    const track = synthTrack(tail)

    const metrics = runCues(track, tail, engineOf(sureDrops, track.truth), {
      flowId: START_AND_END.id,
      grid: 'truth',
      accept: 'all',
    })

    expect(metrics.cues.inSilence).toBe(0)
    expect(metrics.perfect).toBe(true)
  })

  // Auto mark runs again on a track it already marked, in a batch or on a second click, and a
  // flow that moves or adds a cue each time leaves the DJ a track that never settles.
  it('counts what a second Auto mark changes, only when asked', () => {
    const engine = engineOf(sureDrops, textbookTrack.truth)
    const run = (secondPass: boolean) =>
      runCues(textbookTrack, textbook, engine, {
        flowId: START_AND_DROP.id,
        grid: 'program',
        accept: 'all',
        secondPass,
      })

    expect(run(true).secondPassChanges).toBe(0)
    expect(run(false)).not.toHaveProperty('secondPassChanges')
  })

  // The app no longer places a cue before the sound, so the bench is handed one directly: a CALL
  // two bars before the first kick, where the deck would start on nothing. It must show it.
  it('counts a cue before the sound as in silence', () => {
    const early = recipe({
      bpm: 180,
      firstBeatMs: 500,
      leadSilenceMs: 5000,
      sections: [
        { kind: 'kicks', bars: 12 },
        { kind: 'drop', bars: 16 },
        { kind: 'outro', bars: 8 },
      ],
    })
    const { truth } = synthTrack(early)
    const onApp = (ms: number) => ms + REKORDBOX_BEAT_AFTER_RISE_MS
    const expected = truth.drops.map((ms) => ({ ms: onApp(ms), kind: 0 }))
    const beforeTheSound = { ms: onApp(truth.soundFromMs - 2 * (240000 / early.bpm)), kind: 0 }
    const heardRight = { expected: 1, found: 1, right: 1, sure: 1, sureRight: 1 }

    const counted = cueCounts([beforeTheSound, ...expected], expected, truth)

    expect(counted.inSilence).toBe(1)
    expect(counted.outside).toBe(0)
    expect(perfectOf(heardRight, counted)).toBe(false)
    // No cue where nothing sounds is ever expected, so the one placed there is one nobody asked
    // for, and every cue that was asked for is found where it should be.
    expect(counted.exact).toBe(counted.expected)
    expect(counted.missing).toBe(0)
    expect(counted.extra).toBe(1)
  })

  // The brief's own case at 128 BPM: the four bars before the first beat (7.5 s) do not fit in
  // the 5 s of silence, so the countdown falls before 0 ms and the flow's walk rejects it as
  // 'start' (cueRules.ts:333). Only the drop's CALL is left, where the music plays.
  it('finds no cue in silence when the countdown would fall before the track', () => {
    const early = recipe({
      leadSilenceMs: 5000,
      sections: [
        { kind: 'kicks', bars: 12 },
        { kind: 'drop', bars: 16 },
        { kind: 'outro', bars: 8 },
      ],
    })
    const track = synthTrack(early)

    const metrics = runCues(track, early, engineOf(sureDrops, track.truth), {
      flowId: 'mix-in',
      grid: 'truth',
      accept: 'all',
    })

    expect(metrics.cues.inSilence).toBe(0)
    expect(metrics.cues.expected).toBe(1)
    expect(metrics.perfect).toBe(true)
  })

  // Carte Blanche: the program's 1 sits on the third beat, so a flow counting bars from it puts
  // every cue two beats off the bar the DJ hears.
  it('counts a grid whose 1 is on beat 3', () => {
    const barOn3 = recipe({ programGrid: { kind: 'barOn', beat: 3 } })
    const track = synthTrack(barOn3)

    const metrics = runCues(track, barOn3, engineOf(sureDrops, track.truth), {
      flowId: 'mix-in',
      grid: 'program',
      accept: 'all',
    })

    expect(metrics.cues.offDownbeat).toBe(4)
    expect(metrics.cues.otherBeat).toBe(4)
    expect(metrics.cues.extra).toBe(0)
    expect(metrics.cues.missing).toBe(0)
    expect(metrics.drops.right).toBe(2)
    expect(metrics.perfect).toBe(false)
  })

  // A drop heard a phrase late drags its countdown with it: the DJ mixes in 16 bars late.
  it('counts a drop found 16 bars late', () => {
    const late = (truth: Truth) =>
      sureDrops(truth).map((p) => ({ ...p, ms: barsLater(truth, 16)(p.ms) }))

    const metrics = runCues(textbookTrack, textbook, engineOf(late, textbookTrack.truth), {
      flowId: 'mix-in',
      grid: 'truth',
      accept: 'all',
    })

    expect(metrics.cues.barsOff[16]).toBeGreaterThan(0)
    expect(metrics.drops.right).toBe(0)
    expect(metrics.drops.found).toBe(0)
  })

  // The batch's "accept the sure ones" leaves the doubtful breaks for the DJ to check.
  it('accepts only the sure ones when asked', () => {
    const mixed = (truth: Truth) => sureDrops(truth).map((p, i) => ({ ...p, sure: i === 0 }))
    const engine = engineOf(mixed, textbookTrack.truth)
    const run = (accept: 'sure' | 'all') =>
      runCues(textbookTrack, textbook, engine, { flowId: 'mix-in', grid: 'truth', accept })

    const sure = run('sure')
    const all = run('all')

    expect(sure.cues.exact).toBeLessThan(all.cues.exact)
    expect(sure.cues.missing).toBeGreaterThan(0)
    expect(all.cues.missing).toBe(0)
    expect(sure.drops).toEqual(all.drops)
    // perfectOf counts on this: every expected cue is matched in one way or counted missing.
    const { cues } = sure
    const matched = cues.exact + cues.otherBeat + cues.barsOff[8] + cues.barsOff[16]
    expect(matched + cues.barsOff[32] + cues.missing).toBe(cues.expected)
  })

  // An engine may propose the same break twice; the drop is still one drop heard right.
  it('counts each drop once however many proposals land on it', () => {
    const twice = (truth: Truth) => [...sureDrops(truth), ...sureDrops(truth)]

    const metrics = runCues(textbookTrack, textbook, engineOf(twice, textbookTrack.truth), {
      flowId: 'mix-in',
      grid: 'truth',
      accept: 'all',
    })

    expect(metrics.drops).toEqual({ expected: 2, found: 2, right: 2, sure: 4, sureRight: 2 })
  })

  // The public engine hears no audio, so with no rekordbox phrases it proposes
  // nothing. That is a track left unmarked, never a perfect one.
  it('counts nothing and no perfect track when the engine proposes nothing', () => {
    const metrics = runCues(textbookTrack, textbook, basicEngine, {
      flowId: 'mix-in',
      grid: 'truth',
      accept: 'all',
    })

    expect(nothingFound(metrics)).toBe(0)
    expect(metrics.cues.missing).toBe(metrics.cues.expected)
    expect(metrics.cues.expected).toBeGreaterThan(0)
    expect(metrics.drops).toEqual({ expected: 2, found: 0, right: 0, sure: 0, sureRight: 0 })
    expect(metrics.perfect).toBe(false)
    expect(numbersOf(metrics).every(Number.isFinite)).toBe(true)
  })

  // A track with no kick and no drop has nothing to mark, whatever the engine,
  // and leaving it unmarked is exactly right.
  it('expects and finds no cue on a track of pads alone', () => {
    const pads = recipe({ sections: [{ kind: 'pads', bars: 64 } satisfies Section] })
    const track = synthTrack(pads)
    const engines = [basicEngine, engineOf(sureDrops, track.truth)]

    for (const engine of engines) {
      const metrics = runCues(track, pads, engine, {
        flowId: 'mix-in',
        grid: 'truth',
        accept: 'all',
      })
      expect(metrics.cues.expected).toBe(0)
      expect(nothingFound(metrics)).toBe(0)
      expect(metrics.cues.missing).toBe(0)
      expect(metrics.drops.expected).toBe(0)
      expect(metrics.perfect).toBe(true)
      expect(numbersOf(metrics).every(Number.isFinite)).toBe(true)
    }
  })

  // The public engine's only source: rekordbox phrases, placed where rekordbox would put them.
  it('lets the public engine propose from the recipe’s chorus phrases', () => {
    const withPhrases = recipe({
      phrases: [
        { bar: 0, kind: 'intro' },
        { bar: 24, kind: 'chorus' },
        { bar: 56, kind: 'down' },
        { bar: 64, kind: 'chorus' },
      ],
    })
    const track = synthTrack(withPhrases)

    const metrics = runCues(track, withPhrases, basicEngine, {
      flowId: 'mix-in',
      grid: 'truth',
      accept: 'all',
    })

    expect(metrics.drops).toEqual({ expected: 2, found: 2, right: 2, sure: 0, sureRight: 0 })
    expect(metrics.perfect).toBe(true)
  })

  // The same track read on the true grid and on its program's grid must differ when the program
  // is off, or every 'program' figure in the baseline would only repeat the 'truth' one.
  it('places the grid the recipe asks for', () => {
    const shifted: GridAlteration = { kind: 'shifted', ms: 40 }
    const late = recipe({ programGrid: shifted })
    const track = synthTrack(late)
    const engine = engineOf(sureDrops, track.truth)

    const onTruth = runCues(track, late, engine, { flowId: 'mix-in', grid: 'truth', accept: 'all' })
    const onProgram = runCues(track, late, engine, {
      flowId: 'mix-in',
      grid: 'program',
      accept: 'all',
    })

    expect(onTruth.perfect).toBe(true)
    expect(onProgram.cues.exact).toBe(0)
    expect(onProgram.drops.right).toBe(0)
  })
})

describe('perfectOf', () => {
  const drops = (over: Partial<CueMetrics['drops']> = {}): CueMetrics['drops'] => ({
    expected: 2,
    found: 2,
    right: 2,
    sure: 2,
    sureRight: 2,
    ...over,
  })
  const cues = (over: Partial<CueMetrics['cues']> = {}): CueMetrics['cues'] => ({
    expected: 4,
    exact: 4,
    otherBeat: 0,
    barsOff: { 8: 0, 16: 0, 32: 0 },
    inSilence: 0,
    extra: 0,
    missing: 0,
    offDownbeat: 0,
    outside: 0,
    ...over,
  })

  it('calls a track perfect when every drop is heard right and every cue is exact', () => {
    expect(perfectOf(drops(), cues())).toBe(true)
  })

  // A track with no drop is marked right by leaving it alone.
  it('calls a track with no drop and nothing proposed perfect', () => {
    const none = { expected: 0, found: 0, right: 0, sure: 0, sureRight: 0 }
    expect(perfectOf(none, cues({ expected: 0, exact: 0 }))).toBe(true)
  })

  // A flow may place nothing on a drop it heard right; nothing was asked of it, nothing is wrong.
  it('calls a track whose flow places nothing perfect when its drops were heard right', () => {
    expect(perfectOf(drops(), cues({ expected: 0, exact: 0 }))).toBe(true)
  })

  // Each reason alone is enough: a DJ meets any one of them on the deck.
  it.each([
    ['a cue past the end of the track', cues({ outside: 1 })],
    ['a flow cue off the true 1', cues({ offDownbeat: 1 })],
    ['a cue where nothing sounds', cues({ inSilence: 1 })],
    ['a cue nobody asked for', cues({ extra: 1 })],
    ['a cue left out', cues({ exact: 3, missing: 1 })],
    ['a cue on the wrong beat', cues({ exact: 3, otherBeat: 1 })],
  ])('does not call a track with %s perfect', (_, counted) => {
    expect(perfectOf(drops(), counted)).toBe(false)
  })

  it('does not call a track perfect when a true drop was not heard right', () => {
    expect(perfectOf(drops({ right: 1 }), cues())).toBe(false)
  })
})
