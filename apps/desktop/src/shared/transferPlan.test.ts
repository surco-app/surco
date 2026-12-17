import { describe, expect, it } from 'vitest'
import {
  carryCues,
  planTransfer,
  type TransferInput,
  type TransferSourceTrack,
} from './transferPlan'
import type { TrackCueRow, TrackCues } from './types'

const row = (ms: number, kind: number): TrackCueRow => ({ id: `c${ms}`, ms, kind, color: 3 })

const steadyBeats = (count: number, fromMs = 100, bpm = 120) =>
  Array.from({ length: count }, (_, i) => ({ ms: fromMs + (60000 / bpm) * i, beat: (i % 4) + 1 }))

const changingBeats = () => {
  const first = steadyBeats(16, 100, 120).map((b) => ({ ...b, bpm: 120 }))
  const start = first[15].ms + 500
  const second = steadyBeats(16, start, 125).map((b) => ({ ...b, bpm: 125 }))
  return [...first, ...second]
}

const cuesOf = (cues: TrackCueRow[], over: Partial<TrackCues> = {}): TrackCues => ({
  contentId: 'src-1',
  analysed: true,
  grid: steadyBeats(16),
  strong: [],
  phrases: [],
  cues,
  wave: null,
  durationMs: 300000,
  fingerprint: 'fp',
  gridFingerprint: 'gfp',
  ...over,
})

const track = (path: string, over: Partial<TransferSourceTrack> = {}): TransferSourceTrack => ({
  path,
  cues: cuesOf([row(30000, 1)]),
  leadFrom: 0,
  leadTo: 0,
  ...over,
})

const input = (over: Partial<TransferInput>): TransferInput => ({
  from: 'traktor',
  to: 'rekordbox',
  tracks: [],
  playlists: [],
  inDestination: new Map(),
  ambiguous: new Set(),
  existingPlaylists: new Set(),
  ...over,
})

describe('carryCues', () => {
  it('drops CALLs into a program that has none and counts them', () => {
    const out = carryCues([row(1000, 0), row(2000, 0), row(3000, 0), row(4000, 1)], 'traktor', 0)
    expect(out.calls).toBe(3)
    expect(out.wanted.map((c) => c.kind)).toEqual([1])
  })

  it('drops H into Traktor without renumbering', () => {
    const hot = [1, 2, 3, 5, 6, 7, 8, 9].map((kind, i) => row(1000 * (i + 1), kind))
    const out = carryCues(hot, 'traktor', 0)
    expect(out.slots).toBe(1)
    expect(out.wanted.map((c) => c.kind)).toEqual([1, 2, 3, 5, 6, 7, 8])
    expect(out.wanted.map((c) => c.ms)).toEqual([1000, 2000, 3000, 4000, 5000, 6000, 7000])
  })

  it('a loop stays behind because no cue writer takes its length', () => {
    const out = carryCues([{ ...row(1000, 1), loop: true }, row(2000, 2)], 'rekordbox', 0)
    expect(out.wanted.map((c) => c.kind)).toEqual([2])
    expect(out.slots).toBe(0)
  })

  it('rekordbox shows only its first ten CALLs, so the later ones are counted, not written', () => {
    const calls = Array.from({ length: 12 }, (_, i) => row(1000 * (12 - i), 0))
    const out = carryCues(calls, 'rekordbox', 0)
    expect(out.wanted.map((c) => c.ms)).toEqual(
      Array.from({ length: 10 }, (_, i) => 1000 * (i + 1)),
    )
    expect(out.calls).toBe(2)
  })

  it('a Traktor cue without a pad becomes a CALL in rekordbox', () => {
    const out = carryCues([row(5000, 0)], 'rekordbox', 0)
    expect(out.wanted).toEqual([{ ms: 5000, kind: 0, color: 3 }])
    expect(out.calls).toBe(0)
  })
})

describe('planTransfer', () => {
  it("carries a Traktor cue to rekordbox on rekordbox's clock", () => {
    const plan = planTransfer(
      input({ tracks: [track('/m/a.mp3', { leadFrom: 0, leadTo: 51.18 })] }),
    )
    expect(plan.added[0].wanted).toEqual([{ ms: 30051, kind: 1, color: 3 }])
    expect(plan.added[0].grid?.anchorMs).toBeCloseTo(151.18, 2)
  })

  it('a track in five selected playlists is added once and listed in all five', () => {
    const lists = ['A', 'B', 'C', 'D', 'E'].map((name) => ({ path: [name], tracks: ['/m/a.mp3'] }))
    const plan = planTransfer(
      input({ tracks: [track('/m/a.mp3'), track('/m/a.mp3')], playlists: lists }),
    )
    expect(plan.added.map((t) => t.path)).toEqual(['/m/a.mp3'])
    expect(plan.counts).toEqual({ tracks: 1, existing: 0, added: 1, playlists: 5 })
    expect(plan.playlists.every((p) => p.tracks.includes('/m/a.mp3'))).toBe(true)
  })

  it('a playlist inside an unselected folder keeps its folder path', () => {
    const plan = planTransfer(
      input({ playlists: [{ path: ['Clubs', 'Verano', 'Warm up'], tracks: [] }] }),
    )
    expect(plan.playlists[0].path).toEqual(['Clubs', 'Verano', 'Warm up'])
  })

  it('a same-name destination playlist is replaced', () => {
    const plan = planTransfer(
      input({
        playlists: [
          { path: ['Clubs', 'Warm up'], tracks: [] },
          { path: ['Warm up'], tracks: [] },
        ],
        existingPlaylists: new Set(['Clubs\u0000Warm up']),
      }),
    )
    expect(plan.playlists.map((p) => p.replaces)).toEqual([true, false])
  })

  it('a track already in the destination keeps its id and fingerprints for the cue write', () => {
    const plan = planTransfer(
      input({
        tracks: [track('/m/a.mp3')],
        inDestination: new Map([
          ['/m/a.mp3', { contentId: 'rb-9', fingerprint: 'f9', gridFingerprint: 'g9' }],
        ]),
      }),
    )
    expect(plan.added).toEqual([])
    expect(plan.existing).toMatchObject([
      { path: '/m/a.mp3', contentId: 'rb-9', fingerprint: 'f9', gridFingerprint: 'g9' },
    ])
  })

  it('a file twice in the destination is skipped and listed', () => {
    const plan = planTransfer(
      input({ tracks: [track('/m/a.mp3')], ambiguous: new Set(['/m/a.mp3']) }),
    )
    expect(plan.existing).toEqual([])
    expect(plan.added).toEqual([])
    expect(plan.warnings.ambiguous).toEqual(['/m/a.mp3'])
    expect(plan.counts.tracks).toBe(0)
  })

  // A file the source holds twice has no one cue set to read; telling the DJ it was not
  // found would send him looking for a file that is right there.
  it('a file held twice with no cues read is listed as ambiguous, not missing', () => {
    const plan = planTransfer(
      input({
        tracks: [track('/m/a.mp3', { cues: null, leadFrom: null, leadTo: null })],
        ambiguous: new Set(['/m/a.mp3']),
      }),
    )
    expect(plan.warnings.ambiguous).toEqual(['/m/a.mp3'])
    expect(plan.warnings.missing).toEqual([])
  })

  // The file is there and the source holds it; sending the DJ to look for it on disk would be
  // wrong.
  it('a track whose cues could not be read is listed as unreadable, not missing', () => {
    const plan = planTransfer(
      input({
        tracks: [track('/m/a.mp3', { cues: null, unreadable: true, leadFrom: null, leadTo: null })],
      }),
    )
    expect(plan.warnings.unreadable).toEqual(['/m/a.mp3'])
    expect(plan.warnings.missing).toEqual([])
    expect(plan.counts.tracks).toBe(0)
  })

  it('a missing file is listed and not planned', () => {
    const plan = planTransfer(
      input({ tracks: [track('/m/gone.mp3', { cues: null, leadFrom: null, leadTo: null })] }),
    )
    expect(plan.added).toEqual([])
    expect(plan.warnings.missing).toEqual(['/m/gone.mp3'])
  })

  it('no grid travels to Serato or VirtualDJ and no warning says so', () => {
    for (const to of ['serato', 'virtualdj'] as const) {
      const plan = planTransfer(input({ to, tracks: [track('/m/a.mp3')] }))
      expect(plan.added[0].grid).toBeUndefined()
      expect(plan.warnings.noGrid).toEqual([])
    }
  })

  it('a grid with tempo changes into Traktor leaves the cues and warns noGrid', () => {
    const changing = track('/m/a.mp3', { cues: cuesOf([row(30000, 1)], { grid: changingBeats() }) })
    const plan = planTransfer(input({ from: 'rekordbox', to: 'traktor', tracks: [changing] }))
    expect(plan.added[0].grid).toBeUndefined()
    expect(plan.added[0].wanted).toEqual([{ ms: 30000, kind: 1, color: 3 }])
    expect(plan.warnings.noGrid).toEqual(['/m/a.mp3'])
  })

  it('a grid with tempo changes still travels to rekordbox, which takes zones', () => {
    const changing = track('/m/a.mp3', { cues: cuesOf([], { grid: changingBeats() }) })
    const plan = planTransfer(input({ from: 'traktor', to: 'rekordbox', tracks: [changing] }))
    expect(plan.added[0].grid?.zones).toHaveLength(1)
    expect(plan.warnings.noGrid).toEqual([])
  })

  it('a track the source never analysed travels without a grid and warns noGrid', () => {
    const raw = track('/m/a.mp3', { cues: cuesOf([row(30000, 1)], { analysed: false, grid: [] }) })
    const plan = planTransfer(input({ tracks: [raw] }))
    expect(plan.added[0].grid).toBeUndefined()
    expect(plan.added[0].wanted).toHaveLength(1)
    expect(plan.warnings.noGrid).toEqual(['/m/a.mp3'])
  })

  it('Engine takes a grid only on files whose clock it knows', () => {
    const plan = planTransfer(
      input({ to: 'engine', tracks: [track('/m/a.mp3'), track('/m/b.flac')] }),
    )
    expect(plan.added.map((t) => t.grid !== undefined)).toEqual([false, true])
    expect(plan.warnings.noGrid).toEqual(['/m/a.mp3'])
  })

  it('counts dropped CALLs and slots across the whole batch', () => {
    const tracks = ['/m/a.mp3', '/m/b.mp3'].map((p) =>
      track(p, { cues: cuesOf([row(1000, 0), row(2000, 9)]) }),
    )
    const plan = planTransfer(input({ from: 'rekordbox', to: 'traktor', tracks }))
    expect(plan.warnings.calls).toBe(2)
    expect(plan.warnings.slots).toBe(2)
  })

  it('a playlist never lists a track that was skipped', () => {
    const plan = planTransfer(
      input({
        tracks: [
          track('/m/a.mp3'),
          track('/m/gone.mp3', { cues: null, leadFrom: null, leadTo: null }),
          track('/m/twice.mp3'),
        ],
        ambiguous: new Set(['/m/twice.mp3']),
        playlists: [{ path: ['Set'], tracks: ['/m/gone.mp3', '/m/a.mp3', '/m/twice.mp3'] }],
      }),
    )
    expect(plan.playlists[0].tracks).toEqual(['/m/a.mp3'])
  })

  it('a grid with tempo changes into Engine leaves the cues and warns noGrid', () => {
    const changing = track('/m/a.flac', {
      cues: cuesOf([row(30000, 1)], { grid: changingBeats() }),
    })
    const plan = planTransfer(input({ from: 'rekordbox', to: 'engine', tracks: [changing] }))
    expect(plan.added[0].grid).toBeUndefined()
    expect(plan.added[0].wanted).toEqual([{ ms: 30000, kind: 1, color: 3 }])
    expect(plan.warnings.noGrid).toEqual(['/m/a.flac'])
  })

  it('a skipped twin needs no measured clock, since nothing of it is written', () => {
    const plan = planTransfer(
      input({
        tracks: [track('/m/twice.m4a', { leadTo: null })],
        ambiguous: new Set(['/m/twice.m4a']),
      }),
    )
    expect(plan.warnings.ambiguous).toEqual(['/m/twice.m4a'])
  })

  it('an unmeasured clock fails loud', () => {
    expect(() => planTransfer(input({ tracks: [track('/m/a.m4a', { leadTo: null })] }))).toThrow(
      'unmeasured-clock',
    )
  })

  // The DJ is told which program's clock is missing, not that the transfer failed.
  it('an unmeasured clock names the program whose clock is missing', () => {
    expect(() => planTransfer(input({ tracks: [track('/m/a.m4a', { leadTo: null })] }))).toThrow(
      'unmeasured-clock:rekordbox',
    )
    expect(() => planTransfer(input({ tracks: [track('/m/a.m4a', { leadFrom: null })] }))).toThrow(
      'unmeasured-clock:traktor',
    )
  })
})
