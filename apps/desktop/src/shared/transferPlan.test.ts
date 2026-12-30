import { describe, expect, it } from 'vitest'
import { validWantedSet } from './cueRules'
import {
  addRefusal,
  carryCues,
  type TransferInput,
  type TransferSourceTrack,
  transferPlanner,
  travellingTree,
} from './transferPlan'
import type { SourceNode, TrackCueRow, TrackCues } from './types'

const planTransfer = (input: TransferInput) => {
  const planner = transferPlanner(input)
  for (const source of input.tracks) planner.add(source)
  return planner.done()
}

type HeldTrack = ReturnType<TransferInput['inDestination']['get']>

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

// A track the destination holds and has analysed, so its cues and grid can be replaced.
const held = (path: string, analysed = true) =>
  new Map([
    [path, { contentId: 'dst-1', fingerprint: 'f', gridFingerprint: 'g', analysed, cues: [] }],
  ])

const there = (path: string) => held(path).get(path) as NonNullable<HeldTrack>

describe('travellingTree', () => {
  it('leaves out the Surco lists, which reach every program through their sync', () => {
    const tree: SourceNode[] = [
      {
        id: 'f',
        name: 'Sets',
        kind: 'folder',
        children: [
          { id: 'mine', name: 'Mine', kind: 'playlist' },
          { id: 'surco', name: 'House', kind: 'playlist' },
        ],
      },
    ]
    expect(travellingTree('engine', tree, true, new Set(['surco']))).toEqual([
      { ...tree[0], children: [{ id: 'mine', name: 'Mine', kind: 'playlist' }] },
    ])
  })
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

describe('transferPlanner', () => {
  it("carries a Traktor cue to rekordbox on rekordbox's clock", () => {
    const plan = planTransfer(
      input({
        tracks: [track('/m/a.mp3', { leadFrom: 0, leadTo: 51.18 })],
        inDestination: held('/m/a.mp3'),
      }),
    )
    expect(plan.existing[0].wanted).toEqual([{ ms: 30051, kind: 1, color: 3 }])
    expect(plan.existing[0].grid?.anchorMs).toBeCloseTo(151.18, 2)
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

  // A Serato crate and an Engine list hold a track once: the rows a playlist repeats are left
  // out there, and the plan says how many, under the tracks they repeat.
  it('tells the repeated rows a Serato crate or an Engine list cannot hold, and none elsewhere', () => {
    const lists = [
      { path: ['90s'], tracks: ['/m/a.mp3', '/m/b.mp3', '/m/a.mp3', '/m/a.mp3'] },
      { path: ['Peak'], tracks: ['/m/b.mp3', '/m/b.mp3'] },
    ]
    const tracks = [track('/m/a.mp3'), track('/m/b.mp3')]
    for (const to of ['serato', 'engine'] as const) {
      const plan = planTransfer(input({ to, tracks, playlists: lists }))
      expect(plan.warnings.repeats).toBe(3)
      expect(plan.warnings.repeatsIn).toEqual(['/m/a.mp3', '/m/b.mp3'])
    }
    for (const to of ['traktor', 'virtualdj', 'rekordbox'] as const) {
      const plan = planTransfer(input({ to, tracks, playlists: lists }))
      expect(plan.warnings.repeats).toBe(0)
      expect(plan.warnings.repeatsIn).toEqual([])
    }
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
          [
            '/m/a.mp3',
            {
              contentId: 'rb-9',
              fingerprint: 'f9',
              gridFingerprint: 'g9',
              analysed: true,
              cues: [],
            },
          ],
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
    const plan = planTransfer(
      input({
        from: 'traktor',
        to: 'rekordbox',
        tracks: [changing],
        inDestination: held('/m/a.mp3'),
      }),
    )
    expect(plan.existing[0].grid?.zones).toHaveLength(1)
    expect(plan.warnings.noGrid).toEqual([])
  })

  // The writers refuse a tempo out of the range they know, and with it the cues of the track.
  it.each([32, 320])('a grid at %s BPM stays behind, and the cues travel without it', (bpm) => {
    const slow = track('/m/a.flac', {
      cues: cuesOf([row(30000, 1)], { grid: steadyBeats(64, 100, bpm) }),
    })
    for (const to of ['rekordbox', 'traktor', 'engine'] as const) {
      const plan = planTransfer(
        input({ from: 'serato', to, tracks: [slow], inDestination: held('/m/a.flac') }),
      )
      expect(plan.existing[0].grid).toBeUndefined()
      expect(plan.existing[0].wanted).toHaveLength(1)
      expect(plan.warnings.noGrid).toEqual(['/m/a.flac'])
    }
  })

  it('a grid stays behind where Traktor holds several grid markers, and the cues travel', () => {
    const plan = planTransfer(
      input({
        from: 'rekordbox',
        to: 'traktor',
        tracks: [track('/m/a.flac')],
        inDestination: new Map([
          ['/m/a.flac', { ...there('/m/a.flac'), severalGridMarkers: true as const }],
        ]),
      }),
    )
    expect(plan.existing[0].grid).toBeUndefined()
    expect(plan.existing[0].wanted).toHaveLength(1)
    expect(plan.warnings.noGrid).toEqual(['/m/a.flac'])
  })

  // No writer takes a set that drops a loop, so one the destination holds stays on its pad and
  // the cue that wanted that pad is told as one that did not fit.
  it('the loops the destination holds stay, and only the cue on their pad is left out', () => {
    const loop = { id: 'l', ms: 8000, kind: 2, color: 1, loop: true }
    const plan = planTransfer(
      input({
        tracks: [track('/m/a.mp3', { cues: cuesOf([row(1000, 1), row(2000, 2)]) })],
        inDestination: new Map([['/m/a.mp3', { ...there('/m/a.mp3'), cues: [row(500, 1), loop] }]]),
      }),
    )
    const { wanted } = plan.existing[0]
    expect(wanted).toEqual([
      { ms: 1000, kind: 1, color: 3 },
      { id: 'l', ms: 8000, kind: 2, color: 1 },
    ])
    expect(validWantedSet(wanted, [row(500, 1), loop])).toEqual({ ok: true })
    expect(plan.warnings.slots).toBe(1)
    expect(plan.warnings.slotsIn).toEqual(['/m/a.mp3'])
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
      input({
        to: 'engine',
        tracks: [track('/m/a.mp3'), track('/m/b.flac')],
        inDestination: new Map([...held('/m/a.mp3'), ...held('/m/b.flac')]),
      }),
    )
    expect(plan.existing.map((t) => t.grid !== undefined)).toEqual([false, true])
    expect(plan.warnings.noGrid).toEqual(['/m/a.mp3'])
  })

  it('counts dropped CALLs and slots across the whole batch', () => {
    const tracks = ['/m/a.mp3', '/m/b.mp3'].map((p) =>
      track(p, { cues: cuesOf([row(1000, 0), row(2000, 9)]) }),
    )
    const plan = planTransfer(input({ from: 'rekordbox', to: 'traktor', tracks }))
    expect(plan.warnings.calls).toBe(2)
    expect(plan.warnings.slots).toBe(2)
    expect(plan.warnings.callsIn).toEqual(['/m/a.mp3', '/m/b.mp3'])
    expect(plan.warnings.slotsIn).toEqual(['/m/a.mp3', '/m/b.mp3'])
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
    const plan = planTransfer(
      input({
        from: 'rekordbox',
        to: 'engine',
        tracks: [changing],
        inDestination: held('/m/a.flac'),
      }),
    )
    expect(plan.existing[0].grid).toBeUndefined()
    expect(plan.existing[0].wanted).toEqual([{ ms: 30000, kind: 1, color: 3 }])
    expect(plan.warnings.noGrid).toEqual(['/m/a.flac'])
  })

  // Engine refuses any cue on a track it has not analysed, and every track Surco has just
  // added is one: queued, its cues would only come back refused as changed.
  it('a new track goes into Engine without cues and is listed until Engine analyses it', () => {
    const plan = planTransfer(
      input({
        to: 'engine',
        tracks: [track('/m/a.flac', { cues: cuesOf([row(1000, 0), row(2000, 9)]) })],
        playlists: [{ path: ['Set'], tracks: ['/m/a.flac'] }],
      }),
    )
    expect(plan.added).toEqual([{ path: '/m/a.flac', wanted: [], bare: true }])
    expect(plan.warnings.unanalysed).toEqual(['/m/a.flac'])
    expect(plan.counts).toMatchObject({ tracks: 1, added: 1 })
    expect(plan.playlists[0].tracks).toEqual(['/m/a.flac'])
    expect(plan.warnings).toMatchObject({ calls: 0, slots: 0, noGrid: [] })
  })

  it('a track Engine holds but never analysed is not written, only listed and kept in its playlists', () => {
    const plan = planTransfer(
      input({
        to: 'engine',
        tracks: [track('/m/a.flac')],
        inDestination: held('/m/a.flac', false),
        playlists: [{ path: ['Set'], tracks: ['/m/a.flac'] }],
      }),
    )
    expect(plan.existing).toEqual([])
    expect(plan.added).toEqual([])
    expect(plan.warnings.unanalysed).toEqual(['/m/a.flac'])
    expect(plan.counts).toMatchObject({ tracks: 0, existing: 0, added: 0 })
    expect(plan.playlists[0].tracks).toEqual(['/m/a.flac'])
  })

  // rekordbox writes a grid into the track's analysis files, which only its analysis makes.
  it('a new track goes into rekordbox with its cues but without its grid, which is listed', () => {
    const plan = planTransfer(input({ to: 'rekordbox', tracks: [track('/m/a.mp3')] }))
    expect(plan.added[0].wanted).toHaveLength(1)
    expect(plan.added[0].grid).toBeUndefined()
    expect(plan.warnings.noGrid).toEqual(['/m/a.mp3'])
    expect(plan.warnings.unanalysed).toEqual([])
  })

  it('a new track goes into Traktor with its cues and its grid', () => {
    const plan = planTransfer(
      input({ from: 'rekordbox', to: 'traktor', tracks: [track('/m/a.mp3')] }),
    )
    expect(plan.added[0].wanted).toHaveLength(1)
    expect(plan.added[0].grid).toBeDefined()
    expect(plan.warnings.noGrid).toEqual([])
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

  // A cue on a clock still to measure could land off the beat, but the track itself belongs in
  // the set: leaving it out of the playlist broke the DJ's order for one missing measurement.
  it('a new track on a clock still to measure travels without cues or grid and keeps its place in the playlist', () => {
    const plan = planTransfer(
      input({
        tracks: [track('/m/a.m4a', { leadTo: null }), track('/m/b.wav')],
        playlists: [{ path: ['Set'], tracks: ['/m/a.m4a', '/m/b.wav'] }],
      }),
    )
    expect(plan.warnings.unmeasuredTo).toEqual(['/m/a.m4a'])
    expect(plan.added).toEqual([
      { path: '/m/a.m4a', wanted: [], bare: true },
      expect.objectContaining({ path: '/m/b.wav' }),
    ])
    expect(plan.counts.tracks).toBe(2)
    expect(plan.playlists[0].tracks).toEqual(['/m/a.m4a', '/m/b.wav'])
    expect(plan.warnings.noGrid).not.toContain('/m/a.m4a')
  })

  // Replacing a playlist without a track the program already holds would take it out of the set.
  it('a track on a clock still to measure stays in its playlists when the destination holds it', () => {
    const plan = planTransfer(
      input({
        tracks: [track('/m/a.mp3', { leadTo: null })],
        playlists: [{ path: ['MP3'], tracks: ['/m/a.mp3'] }],
        inDestination: held('/m/a.mp3'),
        existingPlaylists: new Set(['MP3']),
      }),
    )
    expect(plan.warnings.unmeasuredTo).toEqual(['/m/a.mp3'])
    expect(plan.existing).toEqual([])
    expect(plan.counts.tracks).toBe(0)
    expect(plan.playlists[0].tracks).toEqual(['/m/a.mp3'])
  })

  // Nothing of a track Engine has not analysed is written, so no clock is needed to add it.
  it('a new track into Engine needs no measured clock, since only the file is added', () => {
    const plan = planTransfer(
      input({ to: 'engine', tracks: [track('/m/a.mp3', { leadTo: null })] }),
    )
    expect(plan.warnings.unmeasuredTo).toEqual([])
    expect(plan.warnings.unmeasuredFrom).toEqual([])
    expect(plan.warnings.unanalysed).toEqual(['/m/a.mp3'])
  })

  // The DJ is told which program's clock is missing, both when the selection lacks each.
  it('names the program whose clock is still to measure, each for its own tracks', () => {
    const plan = planTransfer(
      input({
        tracks: [
          track('/m/a.m4a', { leadTo: null }),
          track('/m/b.m4a', { leadFrom: null }),
          track('/m/c.m4a', { leadFrom: null, leadTo: null }),
        ],
      }),
    )
    expect(plan.warnings.unmeasuredTo).toEqual(['/m/a.m4a'])
    expect(plan.warnings.unmeasuredFrom).toEqual(['/m/b.m4a', '/m/c.m4a'])
  })
})

// The plan is what the DJ agrees to: a track it counts as new must be one the destination can
// take, or the result contradicts it with a refusal Llevar never warned of.
describe('a track the destination cannot take', () => {
  it('is listed with its reason and left out of the new tracks, the count and the playlists', () => {
    const plan = planTransfer(
      input({
        to: 'traktor',
        tracks: [
          track('D:\\Music\\a.mp3', { cannotAdd: 'unknownDisk' }),
          track('\\\\nas\\music\\b.mp3', { cannotAdd: 'networkPath' }),
          track('C:\\Music\\c.mp3'),
        ],
        playlists: [
          {
            path: ['Set'],
            tracks: ['D:\\Music\\a.mp3', '\\\\nas\\music\\b.mp3', 'C:\\Music\\c.mp3'],
          },
        ],
      }),
    )
    expect(plan.warnings.unknownDisk).toEqual(['D:\\Music\\a.mp3'])
    expect(plan.warnings.networkPath).toEqual(['\\\\nas\\music\\b.mp3'])
    expect(plan.added.map((t) => t.path)).toEqual(['C:\\Music\\c.mp3'])
    expect(plan.counts).toMatchObject({ tracks: 1, added: 1 })
    expect(plan.playlists[0].tracks).toEqual(['C:\\Music\\c.mp3'])
  })

  // An unmeasured clock or an unanalysed destination would add the file bare: it still cannot.
  it('stays out even when it would have travelled bare', () => {
    const plan = planTransfer(
      input({
        to: 'engine',
        tracks: [
          track('D:\\a.mp3', { cannotAdd: 'unknownDisk' }),
          track('D:\\b.mp3', { cannotAdd: 'unknownDisk', leadTo: null }),
        ],
      }),
    )
    expect(plan.warnings.unknownDisk).toEqual(['D:\\a.mp3', 'D:\\b.mp3'])
    expect(plan.added).toEqual([])
    expect(plan.warnings.unanalysed).toEqual([])
    expect(plan.warnings.unmeasuredTo).toEqual([])
  })

  it('only matters for a track the destination does not hold, whose cues still travel', () => {
    const plan = planTransfer(
      input({
        tracks: [track('/m/a.mp3', { cannotAdd: 'networkPath' })],
        inDestination: held('/m/a.mp3'),
      }),
    )
    expect(plan.existing.map((t) => t.path)).toEqual(['/m/a.mp3'])
    expect(plan.warnings.networkPath).toEqual([])
  })

  // An unplugged disk is not one Surco cannot write on: its tracks are not found.
  it('tells a new track on a disk no longer plugged in among the files not found', () => {
    const plan = planTransfer(
      input({ tracks: [track('/Volumes/Gone/a.mp3', { cannotAdd: 'missing' })] }),
    )
    expect(plan.warnings.missing).toEqual(['/Volumes/Gone/a.mp3'])
    expect(plan.added).toEqual([])
  })
})

describe('addRefusal', () => {
  it('lets every destination take a file on any disk of a Mac, boot disk, external drive or NAS', () => {
    for (const to of ['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj'] as const)
      for (const path of ['/Users/dj/a.mp3', '/Volumes/USB/a.mp3', '/Volumes/Public/Music/a.mp3'])
        expect(addRefusal(to, path, 'darwin', new Set())).toBeNull()
  })

  // How each program writes a network path on Windows is not measured yet.
  it('refuses a Windows network path for every destination', () => {
    for (const to of ['rekordbox', 'traktor', 'engine', 'virtualdj'] as const) {
      expect(addRefusal(to, '\\\\nas\\music\\a.mp3', 'win32', new Set(['C']))).toBe('networkPath')
      expect(addRefusal(to, '//nas/music/a.mp3', 'win32', new Set(['C']))).toBe('networkPath')
    }
  })

  it('refuses a drive the destination keeps nothing on yet, its letter in any case', () => {
    for (const to of ['traktor', 'engine', 'virtualdj'] as const) {
      expect(addRefusal(to, 'D:\\Music\\a.mp3', 'win32', new Set(['C']))).toBe('unknownDisk')
      expect(addRefusal(to, 'c:\\Music\\a.mp3', 'win32', new Set(['C']))).toBeNull()
    }
  })

  it('lets rekordbox take a file on any Windows drive, as it stores the letter itself', () => {
    expect(addRefusal('rekordbox', 'D:\\Music\\a.mp3', 'win32', new Set())).toBeNull()
  })
})
