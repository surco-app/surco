import { describe, expect, it, vi } from 'vitest'
import type { NormalizeConfig } from '../../../shared/types'
import type { TrackItem, TrackStatus } from '../types'
import {
  isDeclickStale,
  isDialStale,
  isNormalizeStale,
  isStale,
  normalizeChanged,
  trackSignature,
  withSignatureCover,
} from './dirty'

// A freshly converted track: its snapshot equals its own current values, so it is
// non-stale by construction. Tests then spread an edit on top to diverge from it.
function converted(overrides: Partial<TrackItem> = {}): TrackItem {
  const base: TrackItem = {
    id: 'a',
    inputPath: '/a.aiff',
    fileName: 'a',
    listLabel: 'Still Can’t',
    query: '',
    status: 'done',
    outputPath: '/out/a.aiff',
    meta: {
      title: 'Still Can’t',
      artist: 'DJ Carlos',
      album: '',
      albumArtist: '',
      year: '',
      genre: '',
      grouping: '',
      comment: '',
      trackNumber: '',
      discNumber: '',
      bpm: '',
      key: '',
      publisher: '',
      catalogNumber: '',
      remixArtist: '',
    },
    ...overrides,
  }
  return { ...base, processedSignature: trackSignature(base) }
}

describe('isStale', () => {
  it('is false right after conversion, when the editor still matches the file', () => {
    expect(isStale(converted())).toBe(false)
  })

  it('is true once a metadata field is edited after conversion', () => {
    const t = converted()
    expect(isStale({ ...t, meta: { ...t.meta, title: 'Still Can’t (Extended Mix)' } })).toBe(true)
  })

  it('is true when the output name changes', () => {
    expect(isStale({ ...converted(), outputName: 'renamed' })).toBe(true)
  })

  it('is true when the cover changes', () => {
    expect(isStale({ ...converted(), coverUrl: 'https://example.com/new.jpg' })).toBe(true)
  })

  // Swapping one embedded (base64 data URL) cover for another must still read as stale —
  // the change-detecting proxy has to distinguish them without carrying the payload.
  it('is true when an embedded base64 cover is swapped for a different one', () => {
    const t = converted({ coverUrl: `data:image/jpeg;base64,${'A'.repeat(50000)}` })
    expect(isStale({ ...t, coverUrl: `data:image/jpeg;base64,${'B'.repeat(50000)}` })).toBe(true)
  })

  // The whole point of Finding 4: the signature must NOT embed the ~40–110 KB base64
  // cover, or every staleness check and session save stringifies it per track (tens of MB
  // across a crate). A proxy keeps the signature small while still detecting change.
  it('keeps the signature small instead of embedding the base64 cover', () => {
    const big = `data:image/jpeg;base64,${'A'.repeat(80000)}`
    expect(trackSignature({ ...converted(), coverUrl: big }).length).toBeLessThan(1000)
  })

  // The trim lives on the track (unlike the declick/normalize dials), so it rides the
  // signature: dragging a handle after an export must bring the Update button back —
  // and, through the same signature in hasStagedEdits, get the edit into session.json.
  it('is true when the silence trim changes after conversion', () => {
    expect(isStale({ ...converted(), trim: { startSec: 1.2 } })).toBe(true)
  })

  // Deleting a single foreign tag in the inspector on an already-converted track must
  // bring the Update button back — without foreignRemoved in the signature, the file's
  // own frame delete never diverges from the snapshot and the pending removal is stuck.
  it('is true when a foreign tag is marked removed after conversion', () => {
    expect(isStale({ ...converted(), foreignRemoved: ['SERATO_MARKERS_V2'] })).toBe(true)
  })

  // An absent foreignRemoved and an empty array both mean "nothing marked for removal",
  // matching the trim normalization above — the signature must read them identically.
  it('reads an absent foreignRemoved the same as an empty one', () => {
    expect(trackSignature(converted({ foreignRemoved: [] }))).toBe(
      trackSignature(converted({ foreignRemoved: undefined })),
    )
  })

  it('is never stale before a track is done, since those states already show a convert button', () => {
    for (const status of ['idle', 'processing', 'error'] as TrackStatus[]) {
      expect(isStale(converted({ status }))).toBe(false)
    }
  })

  it('treats a done track with no snapshot as fresh rather than stale', () => {
    expect(isStale({ ...converted(), processedSignature: undefined })).toBe(false)
  })

  it('serializes an unchanged track once, so a whole-library recount on every flush does not restringify 8000 tracks', () => {
    const t = converted()
    const stringify = vi.spyOn(JSON, 'stringify')
    try {
      isStale(t)
      isStale(t)
      trackSignature(t)
      expect(stringify).toHaveBeenCalledTimes(1)
    } finally {
      stringify.mockRestore()
    }
  })

  it('reads an edit made as a new track object even after the old one was serialized', () => {
    const t = converted()
    expect(isStale(t)).toBe(false)
    expect(isStale({ ...t, meta: { ...t.meta, title: 'Other' } })).toBe(true)
  })
})

const cfg = (over: Partial<NormalizeConfig> = {}): NormalizeConfig => ({
  mode: 'none',
  targetLufs: -14,
  truePeakDb: -1,
  peakDb: -1,
  ...over,
})

// Djotas's re-normalize flow: after exporting at one loudness, dialing in another
// value must bring the Update button back — without it, applying a new target means
// pretending to edit a tag or reloading the file.
describe('isNormalizeStale', () => {
  it('is false right after conversion, when the dial still matches the file', () => {
    const applied = cfg({ mode: 'loudness', targetLufs: -14 })
    const t = converted({ processedNormalize: applied })
    expect(isNormalizeStale(t, applied)).toBe(false)
  })

  it('is true once the loudness target changes after conversion', () => {
    const t = converted({ processedNormalize: cfg({ mode: 'loudness', targetLufs: -14 }) })
    expect(isNormalizeStale(t, cfg({ mode: 'loudness', targetLufs: -9 }))).toBe(true)
  })

  it('is true when the mode changes after conversion', () => {
    const t = converted({ processedNormalize: cfg() })
    expect(isNormalizeStale(t, cfg({ mode: 'loudness' }))).toBe(true)
  })

  it('ignores the numbers of a mode that is not active', () => {
    const t = converted({ processedNormalize: cfg({ peakDb: -1 }) })
    expect(isNormalizeStale(t, cfg({ peakDb: -0.1 }))).toBe(false)
  })

  it('is true when a peak option (DC removal, independent channels) is toggled', () => {
    const t = converted({ processedNormalize: cfg({ mode: 'peak' }) })
    expect(isNormalizeStale(t, cfg({ mode: 'peak', peakRemoveDc: true }))).toBe(true)
    expect(isNormalizeStale(t, cfg({ mode: 'peak', peakPerChannel: true }))).toBe(true)
  })

  it('treats a missing peak option as off, so old exports do not read as stale', () => {
    const t = converted({ processedNormalize: cfg({ mode: 'peak' }) })
    expect(isNormalizeStale(t, cfg({ mode: 'peak', peakRemoveDc: false }))).toBe(false)
  })

  // Centring applies in both modes, unlike the peak-only options above, and it changes
  // the written audio — so toggling it after an export has to bring the Update button
  // back like any other dial. Left out of the signature, the user ticked the box, saw
  // nothing offer to re-run, and kept a file that was never centred.
  it('is true when DC removal is toggled, in either mode', () => {
    const peak = converted({ processedNormalize: cfg({ mode: 'peak' }) })
    expect(isNormalizeStale(peak, cfg({ mode: 'peak', removeDcOffset: true }))).toBe(true)
    const loud = converted({ processedNormalize: cfg({ mode: 'loudness' }) })
    expect(isNormalizeStale(loud, cfg({ mode: 'loudness', removeDcOffset: true }))).toBe(true)
  })

  it('treats a missing DC removal flag as off, so old exports do not read as stale', () => {
    const t = converted({ processedNormalize: cfg({ mode: 'loudness' }) })
    expect(isNormalizeStale(t, cfg({ mode: 'loudness', removeDcOffset: false }))).toBe(false)
  })

  // With no normalization there is nothing to centre, so the flag is inert there and
  // must not flag an update the export would not change.
  it('ignores DC removal when no normalization is active', () => {
    const t = converted({ processedNormalize: cfg({ mode: 'none' }) })
    expect(isNormalizeStale(t, cfg({ mode: 'none', removeDcOffset: true }))).toBe(false)
  })

  it('is never stale before a track is done', () => {
    const t = converted({ status: 'idle', processedNormalize: cfg() })
    expect(isNormalizeStale(t, cfg({ mode: 'peak' }))).toBe(false)
  })

  it('treats a track converted before the config was recorded as fresh', () => {
    expect(isNormalizeStale(converted(), cfg({ mode: 'loudness' }))).toBe(false)
  })
})

// Which option the converted file was made with, whatever happened to the track since: a file
// of another option stays on it all through a new conversion, and after one that failed.
describe('normalizeChanged', () => {
  it.each(['processing', 'error', 'idle', 'done'] as const)('compares while %s', (status) => {
    const t = converted({ status, processedNormalize: cfg() })
    expect(normalizeChanged(t, cfg({ mode: 'peak' }))).toBe(true)
    expect(normalizeChanged(t, cfg())).toBe(false)
  })

  it('claims no change for a file whose option was never recorded', () => {
    expect(normalizeChanged(converted(), cfg({ mode: 'peak' }))).toBe(false)
  })
})

// Same flow for click repair: switching the intensity after an export must bring
// the Update button back, without pretending to edit a tag first.
describe('isDeclickStale', () => {
  it('is false right after conversion, when the pick still matches the file', () => {
    expect(
      isDeclickStale(converted({ processedDeclick: { mode: 'standard', noise: 'off' } }), {
        mode: 'standard',
        noise: 'off',
      }),
    ).toBe(false)
  })

  it('is true once the intensity changes after conversion', () => {
    expect(
      isDeclickStale(converted({ processedDeclick: { mode: 'off', noise: 'off' } }), {
        mode: 'standard',
        noise: 'off',
      }),
    ).toBe(true)
    expect(
      isDeclickStale(converted({ processedDeclick: { mode: 'standard', noise: 'off' } }), {
        mode: 'soft',
        noise: 'off',
      }),
    ).toBe(true)
  })

  it('is never stale before a track is done', () => {
    const t = converted({
      status: 'idle',
      processedDeclick: { mode: 'off', noise: 'off' },
    })
    expect(isDeclickStale(t, { mode: 'strong', noise: 'off' })).toBe(false)
  })

  it('treats a track converted before the mode was recorded as fresh', () => {
    expect(isDeclickStale(converted(), { mode: 'strong', noise: 'off' })).toBe(false)
  })
})

describe('trackSignature with rekordbox playlists', () => {
  it('reads the same as before for a track whose playlists were never touched, so no converted track turns stale on upgrade', () => {
    const t = converted()
    expect(trackSignature(t)).toBe(trackSignature({ ...t, playlists: undefined }))
    expect(JSON.parse(trackSignature(t))).toHaveLength(6)
  })

  it('changes when the wanted playlists change, because that brings Actualizar back and is how they are written', () => {
    const t = converted()
    expect(
      trackSignature({
        ...t,
        playlists: { rekordbox: { targets: [{ id: '3000', name: 'Makina' }] } },
      }),
    ).not.toBe(trackSignature(t))
  })

  it('writes rekordbox’s wanted playlists bare and Traktor’s and Engine’s under their names, so every signature saved before still matches its track', () => {
    const t = converted({
      playlists: {
        rekordbox: { targets: [{ id: '3000', name: 'Makina' }] },
        traktor: { targets: [{ id: 'fri', name: 'Friday' }] },
        engine: { targets: [{ name: 'Cierre' }] },
      },
    })
    expect(JSON.parse(trackSignature(t)).slice(6)).toEqual([
      [{ id: '3000', name: 'Makina' }],
      ['traktor', [{ id: 'fri', name: 'Friday' }]],
      ['engine', [{ name: 'Cierre' }]],
    ])
    expect(
      JSON.parse(
        trackSignature({
          ...t,
          playlists: { traktor: { targets: [] }, engine: { targets: [{ name: 'Cierre' }] } },
        }),
      ).slice(6),
    ).toEqual([
      ['traktor', []],
      ['engine', [{ name: 'Cierre' }]],
    ])
  })
})

describe('trackSignature with Serato crates', () => {
  it('changes when a crate is picked, so a converted track goes stale and Update comes back', () => {
    const t = converted({})
    expect(
      trackSignature({ ...t, playlists: { serato: { targets: [{ id: 'A', name: 'A' }] } } }),
    ).not.toBe(trackSignature(t))
  })
})

describe('withSignatureCover', () => {
  it('changes only the cover of a snapshot, so art read from the file is not an edit while a typed tag still is', () => {
    const meta = { title: 'A' } as TrackItem['meta']
    const typed = { title: 'B' } as TrackItem['meta']
    const snapshot = trackSignature({ meta, outputName: 'a', trim: { startSec: 1 } })
    const patched = withSignatureCover(snapshot, 'surco://cover/a.jpg')
    expect(patched).toBe(
      trackSignature({
        meta,
        outputName: 'a',
        trim: { startSec: 1 },
        coverUrl: 'surco://cover/a.jpg',
      }),
    )
    expect(patched).not.toBe(
      trackSignature({
        meta: typed,
        outputName: 'a',
        trim: { startSec: 1 },
        coverUrl: 'surco://cover/a.jpg',
      }),
    )
  })
})

// The loudness and click repair picked for a track are staged on the track itself. Only the
// open track's editor compared them with what the file was converted with, so a batch and
// the keyboard shortcut took a re-dialled track for finished and did nothing.
describe('isDialStale', () => {
  it('is true once the track is given another loudness than it was converted with', () => {
    const t = converted({
      processedNormalize: cfg({ mode: 'loudness', targetLufs: -14 }),
      normalize: cfg({ mode: 'loudness', targetLufs: -9 }),
    })
    expect(isDialStale(t)).toBe(true)
  })

  it('is false while the track keeps the loudness it was converted with', () => {
    const applied = cfg({ mode: 'loudness', targetLufs: -14 })
    expect(isDialStale(converted({ processedNormalize: applied, normalize: applied }))).toBe(false)
  })

  // Another track's dial, or a Settings default changed since, is no reason to convert
  // this file again: only a dial set on the track itself is.
  it('is false for a track that carries no dial of its own', () => {
    expect(isDialStale(converted({ processedNormalize: cfg({ mode: 'loudness' }) }))).toBe(false)
  })

  it('is true once the track is given another click repair than it was converted with', () => {
    const t = converted({
      processedDeclick: { mode: 'off', noise: 'off' },
      declick: { mode: 'standard', noise: 'off' },
    })
    expect(isDialStale(t)).toBe(true)
  })
})
