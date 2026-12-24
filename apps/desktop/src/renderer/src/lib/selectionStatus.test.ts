import { describe, expect, it } from 'vitest'
import type { Verification } from '../../../shared/verification'
import type { TrackItem } from '../types'
import { selectionStatus } from './selectionStatus'

function track(over: Partial<TrackItem> & { id: string }): TrackItem {
  return {
    inputPath: `/m/${over.id}.wav`,
    fileName: `${over.id}.wav`,
    listLabel: over.id,
    query: '',
    status: 'idle',
    meta: { title: over.id },
    ...over,
  } as TrackItem
}

const ok: Verification = { status: 'ok', checks: [] }

describe('selectionStatus', () => {
  // The batch line counts what was re-read, not what was sent: each selected track lands in
  // exactly one bucket, and the programs the pending ones wait on are named once each, in the
  // order the shield lists places.
  it('tallies a batch by what its re-read found', () => {
    const v = (status: Verification['status'], checks: Verification['checks'] = []) =>
      ({ status, checks }) as Verification
    const pend = (place: 'rekordbox' | 'engine') =>
      ({ place, state: 'pending', detail: { key: 'pending' } }) as const
    const tracks = [
      track({ id: 'a', status: 'done', verification: ok }),
      track({ id: 'b', status: 'done', verification: ok }),
      track({ id: 'c', status: 'done', verification: v('mismatch') }),
      track({
        id: 'd',
        status: 'done',
        verification: v('pending', [
          { place: 'file', state: 'ok', detail: { key: 'fileIdentical' } },
          pend('engine'),
        ]),
      }),
      track({ id: 'e', status: 'done', verification: v('pending', [pend('rekordbox')]) }),
      track({ id: 'f', status: 'done', verification: v('pending', [pend('engine')]) }),
      track({ id: 'g', status: 'done', verification: v('checking') }),
      track({ id: 'h', status: 'done' }),
    ]
    expect(selectionStatus(tracks[0], tracks, true).batch).toEqual({
      ok: 2,
      mismatch: 1,
      pending: 3,
      checking: 1,
      unverified: 1,
      pendingPlaces: ['rekordbox', 'engine'],
    })
    expect(selectionStatus(tracks[0], undefined, true).batch).toBeUndefined()
  })

  // Left out of every plain batch, it kept the button dimmed over a selection with nothing left
  // to do, and Convert again never came up.
  it('counts a track pending only for a loudness that cannot be measured as done', () => {
    const loudness = { mode: 'loudness' as const, targetLufs: -9, truePeakDb: -1, peakDb: -1 }
    const converted = track({
      id: 'a',
      status: 'done',
      normalize: loudness,
      processedNormalize: loudness,
    })
    const silent = track({
      id: 'b',
      status: 'done',
      normalize: loudness,
      processedNormalize: { ...loudness, mode: 'none' },
      normalizeUnmeasured: loudness,
    })
    expect(selectionStatus(converted, [converted, silent], false).showDone).toBe(true)
    const quieter = { ...silent, normalize: { ...loudness, targetLufs: -14 } }
    expect(selectionStatus(converted, [converted, quieter], false).showDone).toBe(false)
  })

  // The source is the only copy until the result was re-read, so the clean-up offer waits.
  it('the original is not offered for cleanup unless verified', () => {
    const base = { id: 'a', status: 'done', outputPath: '/out/a.aiff' } as const
    const offered = (verification: TrackItem['verification']) =>
      selectionStatus(track({ ...base, verification }), undefined, true).canDeleteOriginal
    expect(offered({ status: 'checking', checks: [] })).toBe(false)
    expect(offered({ status: 'pending', checks: [] })).toBe(false)
    expect(offered({ status: 'mismatch', checks: [] })).toBe(false)
    expect(offered(undefined)).toBe(false)
    expect(offered(ok)).toBe(true)
  })

  // The source the Mac default superseded in Music goes on its own once the check is ok: an
  // offer beside it raced that retirement and reported a Trash failure for a file already gone.
  it('does not offer the original while Surco retires it on its own, and offers it again once that kept it', () => {
    const source = {
      id: 'a',
      status: 'done',
      inputPath: '/lib/a.aiff',
      outputPath: '/out/a.wav',
      supersededPath: '/lib/a.aiff',
      verification: ok,
    } as const
    expect(selectionStatus(track(source), undefined, true).canDeleteOriginal).toBe(false)
    expect(
      selectionStatus(track({ ...source, supersededKept: true }), undefined, true)
        .canDeleteOriginal,
    ).toBe(true)
  })

  // The done footer must only appear once EVERY selected track converted — showing it
  // while one is still pending would offer reveal/add actions for files that don't
  // exist yet.
  it('shows the done block in multi-select only when every track is done', () => {
    const a = track({ id: 'a', status: 'done', outputPath: '/out/a.aiff' })
    const pending = track({ id: 'b', status: 'idle' })
    expect(selectionStatus(a, [a, pending], true).showDone).toBe(false)
    const b = track({ id: 'b', status: 'done', outputPath: '/out/b.aiff' })
    expect(selectionStatus(a, [a, b], true).showDone).toBe(true)
  })

  // A genre changed across a converted album has to bring the convert button back: with
  // the done block still up, the only way to write the change was clearing the list and
  // dropping the same files again.
  it('drops the done block in multi-select once a converted track is edited', () => {
    const a = track({ id: 'a', status: 'done', outputPath: '/out/a.aiff' })
    const edited = track({
      id: 'b',
      status: 'done',
      outputPath: '/out/b.aiff',
      processedSignature: 'before-the-edit',
    })
    expect(selectionStatus(a, [a, edited], true).showDone).toBe(false)
  })

  // A new loudness dialled over a converted album must bring the convert button back too.
  it('drops the done block in multi-select once a converted track is given another loudness', () => {
    const loud = (targetLufs: number) =>
      ({ mode: 'loudness', targetLufs, truePeakDb: -1, peakDb: -1 }) as const
    const a = track({ id: 'a', status: 'done', outputPath: '/out/a.aiff' })
    const redialled = track({
      id: 'b',
      status: 'done',
      outputPath: '/out/b.aiff',
      processedNormalize: loud(-14),
      normalize: loud(-9),
    })
    expect(selectionStatus(a, [a, redialled], true).showDone).toBe(false)
  })

  // "Apple Music only" conversions leave no file in the output folder: a done track
  // without a path must confirm the library add instead of offering a dead reveal.
  it('flags a done selection with no output file as in-library-only', () => {
    const a = track({ id: 'a', status: 'done' })
    const s = selectionStatus(a, undefined, true)
    expect(s.revealPath).toBeUndefined()
    expect(s.inMusicLibraryOnly).toBe(true)
  })

  // An in-place export rewrote the source itself: there is no separate original left
  // to trash, so offering the button would delete the only copy.
  it('never offers delete-original for an in-place export', () => {
    const inPlace = track({ id: 'a', status: 'done', outputPath: '/m/a.wav' })
    expect(selectionStatus(inPlace, undefined, true).canDeleteOriginal).toBe(false)
    const real = track({ id: 'a', status: 'done', outputPath: '/out/a.aiff', verification: ok })
    expect(selectionStatus(real, undefined, true).canDeleteOriginal).toBe(true)
    const trashed = track({
      id: 'a',
      status: 'done',
      outputPath: '/out/a.aiff',
      verification: ok,
      originalTrashed: true,
    })
    expect(selectionStatus(trashed, undefined, true).canDeleteOriginal).toBe(false)
  })

  // The Apple Music button reflects the whole selection: busy while any add runs,
  // confirmed only when all landed, and the first failure is what surfaces.
  it('aggregates the Apple Music add state across the selection', () => {
    const added = track({ id: 'a', status: 'done', musicStatus: 'added' })
    const adding = track({ id: 'b', status: 'done', musicStatus: 'adding' })
    const failed = track({ id: 'c', status: 'done', musicStatus: 'error', musicError: 'denied' })
    expect(selectionStatus(added, [added, adding], true).musicAdding).toBe(true)
    expect(selectionStatus(added, [added, adding], true).musicAdded).toBe(false)
    expect(selectionStatus(added, [added, added], true).musicAdded).toBe(true)
    expect(selectionStatus(added, [added, failed], true).musicError).toBe('denied')
  })

  // A batch reads "updated" or "added" only when every track went that way; a mix says
  // where they are without claiming one action for all.
  it('names the Music step the whole selection shares, or none when it mixes', () => {
    const upd = track({ id: 'a', status: 'done', musicOp: 'updated', exportedTagsOnly: true })
    const upd2 = track({ id: 'b', status: 'done', musicOp: 'updated', exportedTagsOnly: true })
    const add = track({ id: 'c', status: 'done', musicOp: 'added' })
    expect(selectionStatus(upd, undefined, true).musicOp).toBe('updated')
    expect(selectionStatus(upd, [upd, upd2], true).musicOp).toBe('updated')
    expect(selectionStatus(upd, [upd, add], true).musicOp).toBeUndefined()
    expect(selectionStatus(upd, [upd, upd2], true).tagsOnly).toBe(true)
    expect(selectionStatus(upd, [upd, add], true).tagsOnly).toBe(false)
  })
})

// A batch of replacements leaves one orphan per track: each superseded file is out of
// Apple Music and rekordbox now follows the new one, so nothing references them. Asked
// 15/09 — "vamos a tener ficheros en disco, pero no en apple music; eso al final es un
// problema" — and with the batch rule in place a single convert can strand ten of them at
// once, so the footer offers them together rather than one link per track.
describe('selectionStatus superseded files', () => {
  const replaced = (id: string) =>
    track({
      id,
      status: 'done',
      outputPath: `/m/${id}.aiff`,
      replacesPath: `/m/${id}-old.mp3`,
      verification: ok,
      supersededKept: true,
    })

  it('collects every superseded file across the selection with the track that replaced it', () => {
    const a = replaced('a')
    const b = replaced('b')

    expect(selectionStatus(a, [a, b], true).superseded).toEqual([
      { trackId: 'a', path: '/m/a-old.mp3' },
      { trackId: 'b', path: '/m/b-old.mp3' },
    ])
  })

  it('collects the file a format change superseded in Apple Music', () => {
    const a = replaced('a')
    const b = track({
      id: 'b',
      status: 'done',
      supersededPath: '/lib/b.aiff',
      verification: ok,
      supersededKept: true,
    })

    expect(selectionStatus(a, [a, b], true).superseded).toEqual([
      { trackId: 'a', path: '/m/a-old.mp3' },
      { trackId: 'b', path: '/lib/b.aiff' },
    ])
  })

  // A track still converting has not superseded anything yet, and one that failed must
  // leave every file where it was — offering those would invite deleting an original
  // whose replacement never happened.
  it('leaves out tracks whose conversion has not finished', () => {
    const done = replaced('a')
    const running = track({ id: 'b', status: 'processing', replacesPath: '/m/b-old.mp3' })

    expect(selectionStatus(done, [done, running], true).superseded).toEqual([
      { trackId: 'a', path: '/m/a-old.mp3' },
    ])
  })

  // Already trashed drops out, so the offer shrinks as files go and retires when none are
  // left rather than asking again about something that is gone.
  it('leaves out files already trashed', () => {
    const a = replaced('a')
    const gone = { ...replaced('b'), supersededTrashed: true }

    expect(selectionStatus(a, [a, gone], true).superseded).toEqual([
      { trackId: 'a', path: '/m/a-old.mp3' },
    ])
  })

  // Same rule as the single-track link: while the old Music entry may still play the file
  // (the Music step failed, or the old entry had to be kept) it is not stranded at all.
  it('leaves out files the old Music entry may still play', () => {
    const a = replaced('a')
    const failed = { ...replaced('b'), musicStatus: 'error' as const }
    const kept = { ...replaced('c'), oldMusicCopyKept: 'carry' as const }

    expect(selectionStatus(a, [a, failed, kept], true).superseded).toEqual([
      { trackId: 'a', path: '/m/a-old.mp3' },
    ])
  })

  // An ordinary batch supersedes nothing, so there is no offer at all.
  it('collects nothing when the batch replaced no copies', () => {
    const a = track({ id: 'a', status: 'done', outputPath: '/m/a.aiff' })

    expect(selectionStatus(a, [a], true).superseded).toEqual([])
  })

  // Single-select keeps its own per-track link (supersededFile), so the aggregate stays
  // empty there and the two offers can never both appear.
  it('stays empty in single-select', () => {
    const a = replaced('a')

    expect(selectionStatus(a, undefined, true).superseded).toEqual([])
  })
})
