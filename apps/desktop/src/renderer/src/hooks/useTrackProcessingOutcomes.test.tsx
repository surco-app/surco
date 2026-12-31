// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type React from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { NAME_LEFT_MARKED } from '../../../shared/errorKeys'
import type { ProcessResult, Settings, TrackMetadata } from '../../../shared/types'
import i18n from '../i18n'
import type { BatchSummary } from '../lib/batch'
import type { TrackOutcome } from '../lib/trackOutcomes'
import type { TrackItem } from '../types'
import { useTrackProcessing } from './useTrackProcessing'

const META: TrackMetadata = {
  title: 'Title',
  artist: 'Artist',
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
}

// A crate whose rows take each patch, since the notes are read from the row and nowhere else.
function crate(over: Partial<TrackItem> = {}, settings: Settings | null = null) {
  const rows = {
    current: [
      {
        id: 'a',
        inputPath: '/m/a.wav',
        fileName: 'a.wav',
        listLabel: 'a.wav',
        query: '',
        status: 'idle',
        meta: META,
        ...over,
      } as TrackItem,
    ],
  }
  const processTrack = vi.fn<Api['processTrack']>()
  ;(window as unknown as { api: unknown }).api = {
    conversionPrograms: vi.fn<Api['conversionPrograms']>().mockResolvedValue([]),
    beginConversionBatch: vi.fn(),
    cancelJob: vi.fn(),
    endConversionBatch: vi.fn(async () => true),
    sourceChanged: vi.fn<Api['sourceChanged']>().mockResolvedValue(false),
    addToAppleMusic: vi.fn<Api['addToAppleMusic']>().mockResolvedValue('PID2'),
    processTrack,
  }
  const client = new QueryClient()
  const invalidated = vi.spyOn(client, 'invalidateQueries')
  const onOneLeftOut = vi.fn<(summary: BatchSummary) => void>()
  const { result } = renderHook(
    () =>
      useTrackProcessing({
        tracks: rows.current,
        tracksRef: rows,
        settings,
        onOneLeftOut,
        updateTrack: (id, patch) => {
          rows.current = rows.current.map((t) => (t.id === id ? { ...t, ...patch } : t))
        },
      }),
    {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  )
  const convert = (answer: Partial<ProcessResult> | Error) => {
    if (answer instanceof Error) processTrack.mockRejectedValueOnce(answer)
    else
      processTrack.mockResolvedValueOnce({ outputPath: '/out/a.aiff', inPlace: false, ...answer })
    return act(() => result.current.processOne('a'))
  }
  // Taken off the list while its job is under way, which the job does not wait for.
  const convertTakenOff = async (answer: Partial<ProcessResult> | Error, batch = false) => {
    processTrack.mockImplementationOnce(async () => {
      rows.current = []
      if (answer instanceof Error) throw answer
      return { outputPath: '/out/a.aiff', inPlace: false, ...answer }
    })
    await act(async () => {
      await (batch ? result.current.processAll(rows.current) : result.current.processOne('a'))
    })
    return batch ? result.current.batchSummary : onOneLeftOut.mock.calls.at(-1)?.[0]
  }
  return {
    row: () => rows.current[0],
    convert,
    convertTakenOff,
    result,
    processTrack,
    invalidated,
    onOneLeftOut,
  }
}

describe('what a conversion leaves to tell of its track', () => {
  it.each([
    [
      'the original a program still uses',
      { originalHeldBy: ['rekordbox', 'traktor'] },
      { key: 'originalHeld', tone: 'warn', params: { programs: 'rekordbox, Traktor' } },
    ],
    // An Update that only renamed the file converted nothing, and must not claim it did.
    [
      'the original a rename left behind',
      { originalHeldBy: ['serato'], tagsOnly: true },
      { key: 'originalHeldRenamed', tone: 'warn', params: { programs: 'Serato' } },
    ],
    [
      'the name a program could not follow',
      { nameHeldBy: ['serato'] },
      { key: 'nameHeld', tone: 'warn', params: { programs: 'Serato' } },
    ],
    [
      'the name kept because a library could not be read',
      { nameHeldBy: [] },
      { key: 'nameHeldUnread', tone: 'warn' },
    ],
    [
      'the mark left on a name in Music, which only the DJ can take off',
      { musicNameLeftMarked: true },
      { key: 'musicNameLeftMarked', tone: 'warn' },
    ],
    [
      'a volume that could not be measured, so the file is as loud as it was',
      { normalizeSkipped: true },
      { key: 'normalizeSkipped', tone: 'warn' },
    ],
    [
      'an old Music copy that no longer matched',
      { oldMusicCopyKept: 'mismatch' },
      { key: 'removeOldCopyMismatch', tone: 'warn' },
    ],
    [
      'an old Music copy that could not be removed',
      { oldMusicCopyKept: 'error' },
      { key: 'removeOldCopyError', tone: 'warn' },
    ],
    [
      'an old Music copy whose playlists could not be carried over',
      { oldMusicCopyKept: 'carry' },
      { key: 'removeOldCopyCarry', tone: 'warn' },
    ],
    [
      'the original left beside its copy',
      { originalKept: true },
      { key: 'originalKept', tone: 'neutral', params: { path: '/m/a.wav' } },
    ],
    [
      'the clicks repaired, the only sign the repair did something',
      { declickedSamples: 12 },
      { key: 'declicked', tone: 'neutral', params: { count: 12 } },
    ],
  ] as [string, Partial<ProcessResult>, object][])('keeps %s', async (_, answer, outcome) => {
    const { row, convert } = crate()
    await convert(answer)
    expect(row().status).toBe('done')
    expect(row().outcomes).toEqual([outcome])
  })

  // With «Remove the source file» on, silence says it went to Backups. In its own folder, or with
  // that setting off, nobody asked for it to go.
  it.each([
    [true, false, 'warn'],
    [false, false, 'neutral'],
    [true, true, 'neutral'],
  ])(
    'warns of an original still there only when the DJ asked to remove it (asked %o, in place %o)',
    async (removeSourceAfterOutput, inPlace, tone) => {
      const { row, convert } = crate({}, { removeSourceAfterOutput } as Settings)
      await convert({ originalKept: true, inPlace })
      expect(row().outcomes).toEqual([{ key: 'originalKept', tone, params: { path: '/m/a.wav' } }])
    },
  )

  // Asked to replace another file, or to list the track, the copy did neither: a finished row
  // alone reads as if it had.
  it.each([
    [{ replacesPath: '/music/old.mp3' }, true],
    [{ playlists: { rekordbox: { base: [], targets: ['Set'] } } }, true],
    [{ playlists: { rekordbox: { base: ['Set'] } } }, false],
    [{}, false],
  ] as [Partial<TrackItem>, boolean][])(
    'keeps that main copied a file instead of doing what %o asked',
    async (over, told) => {
      const { row, convert } = crate(over)
      await convert({ outputPath: '/out/a.mp3', libraryHeld: 'listed' })
      expect(row().outcomes).toEqual(told ? [{ key: 'libraryCopied', tone: 'neutral' }] : undefined)
    },
  )

  // The reason goes in the note, not in a line of its own that would make the footer grow.
  it('keeps that Apple Music was not updated, with the reason when there is one', async () => {
    const { row, convert } = crate({ musicPersistentId: 'PID1' })
    await convert({ appleMusicFailed: true, appleMusicErrorKey: 'noRoomBeforeMusicRewrite' })
    expect(row()).toMatchObject({ status: 'done', musicStatus: 'error' })
    expect(row().musicError).toBeUndefined()
    expect(row().outcomes).toEqual([
      {
        key: 'appleMusicFailedAfterConvert',
        tone: 'warn',
        detail: i18n.t('errors.noRoomBeforeMusicRewrite'),
      },
    ])
    await convert({ appleMusicFailed: true })
    expect(row().outcomes).toEqual([{ key: 'appleMusicFailedAfterConvert', tone: 'warn' }])
  })

  // A row that goes on saying Music was not updated once it was would send the DJ to add it twice.
  it('takes that back once the track is added by hand, and leaves the rest', async () => {
    const { row, convert, result } = crate()
    await convert({ appleMusicFailed: true, declickedSamples: 12 })
    await act(() => result.current.addTrackToAppleMusic('a'))
    expect(row().musicStatus).toBe('added')
    expect(row().outcomes).toEqual([{ key: 'declicked', tone: 'neutral', params: { count: 12 } }])
  })

  // The link that offers to remove the old copy reads a snapshot that named another track.
  it('reads the library again when the old copy did not match', async () => {
    const { convert, invalidated } = crate()
    await convert({ oldMusicCopyKept: 'error' })
    expect(invalidated).not.toHaveBeenCalledWith({ queryKey: ['library-membership'] })
    await convert({ oldMusicCopyKept: 'mismatch' })
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['library-membership'] })
  })

  it('keeps the marked name a failed job left, beside its real cause', async () => {
    const { row, convert } = crate()
    await convert(new Error(`Music got an error: -2753${NAME_LEFT_MARKED}`))
    expect(row()).toMatchObject({ status: 'error', error: 'Music got an error: -2753' })
    expect(row().outcomes).toEqual([{ key: 'musicNameLeftMarked', tone: 'warn' }])
  })

  // What the last run said is about a file this one writes over.
  it('the next conversion clears the notes', async () => {
    const { row, convert, processTrack, result } = crate()
    await convert({ normalizeSkipped: true })
    expect(row().outcomes).toHaveLength(1)
    let release: (answer: ProcessResult) => void = () => {}
    processTrack.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    let again: Promise<unknown> = Promise.resolve()
    await act(async () => {
      again = result.current.processOne('a')
    })
    // Until it has a result, the file is the one they are about.
    expect(row().status).toBe('processing')
    expect(row().outcomes).toHaveLength(1)
    await act(async () => {
      release({ outputPath: '/out/a.aiff', inPlace: false })
      await again
    })
    expect(row().outcomes).toBeUndefined()
  })
})

// The old copy is as much in Music as before a run that wrote nothing.
describe('the notes of the run before', () => {
  const before: TrackOutcome = { key: 'removeOldCopyError', tone: 'warn' }
  const noted = { status: 'done', outcomes: [before] } as const

  it.each([
    ['cancelled', new Error('SURCO_ERR:conversionCancelled')],
    ['declined over a file already there', { skipped: true, outputPath: '' }],
  ] as [string, Partial<ProcessResult> | Error][])('stand after a run %s', async (_, answer) => {
    const { row, convert } = crate({ ...noted, outcomes: [before] })
    await convert(answer)
    expect(row().outcomes).toEqual([before])
  })

  it('stand after one that did not start for a field left empty, which is all it tells', async () => {
    const { row, convert, onOneLeftOut } = crate(
      { ...noted, outcomes: [before], meta: { ...META, title: '' } },
      { requiredFields: ['title'] } as Settings,
    )
    await convert({})
    expect(row()).toMatchObject({ status: 'error', outcomes: [before] })
    expect(onOneLeftOut.mock.calls[0][0].leftOut[0].reason).toBe(row().error)
  })

  it('stand beside the name a cancelled run left marked in Music', async () => {
    const { row, convert } = crate({ ...noted, outcomes: [before] })
    await convert(new Error(`SURCO_ERR:conversionCancelled${NAME_LEFT_MARKED}`))
    expect(row().outcomes).toEqual([before, { key: 'musicNameLeftMarked', tone: 'warn' }])
  })

  it('go with the reason of a conversion that failed', async () => {
    const { row, convert } = crate({ ...noted, outcomes: [before] })
    await convert(new Error('disk full'))
    expect(row().outcomes).toBeUndefined()
  })
})

// The row is back to idle, and only the DJ can take the mark off that name.
describe('a cancelled run that left a name marked in Music', () => {
  it.each([false, true])('is told with its reason, in a batch %o', async (batch) => {
    const { row, result, processTrack, onOneLeftOut } = crate()
    processTrack.mockRejectedValueOnce(
      new Error(`SURCO_ERR:conversionCancelled${NAME_LEFT_MARKED}`),
    )
    await act(async () => {
      await (batch ? result.current.processAll([row()]) : result.current.processOne('a'))
    })
    const summary = batch ? result.current.batchSummary : onOneLeftOut.mock.calls[0]?.[0]
    expect(summary).toMatchObject({ converted: 0, skipped: 1, warned: 1 })
    expect(summary?.leftOut).toEqual([
      {
        id: 'a',
        outcome: 'warned',
        name: 'a.wav',
        reason: expect.stringContaining(i18n.t('outcomes.musicNameLeftMarked.what')),
      },
      expect.objectContaining({ id: 'a', outcome: 'skipped' }),
    ])
  })
})

// Its last run may be hours old, and what it left may have been mended since.
describe('a batch cancelled before the turn of a track', () => {
  const cancelled = async ({ result, row }: ReturnType<typeof crate>) => {
    await act(async () => {
      const run = result.current.processAll(
        [row()],
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      )
      result.current.cancelBatch()
      await run
    })
    return result.current.batchSummary
  }

  it('says it was cancelled, not the conflict declined before', async () => {
    const c = crate()
    await c.convert({ skipped: true, outputPath: '' })
    expect(c.row().skipReason).toBe(i18n.t('trackList.skipReason.conflictDeclined'))
    const summary = await cancelled(c)
    expect(summary?.leftOut).toEqual([
      {
        id: 'a',
        outcome: 'skipped',
        name: 'a.wav',
        reason: i18n.t('trackList.skipReason.cancelled'),
      },
    ])
  })

  it('does not say again what its last conversion left', async () => {
    const c = crate({}, { removeSourceAfterOutput: true } as Settings)
    await c.convert({ originalKept: true })
    expect(c.onOneLeftOut).toHaveBeenCalledTimes(1)
    const summary = await cancelled(c)
    expect(c.processTrack).toHaveBeenCalledTimes(1)
    expect(summary).toMatchObject({ skipped: 1, warned: 0 })
    expect(JSON.stringify(summary?.leftOut)).not.toContain(i18n.t('outcomes.originalKept.what'))
  })
})

// Its row is where it is read, and with no row the DJ would never know the original is still there
// or that Music has to be mended by hand.
describe('a track taken off the list while it converts', () => {
  it.each([false, true])('gives its warning with its name, in a batch %o', async (batch) => {
    const { convertTakenOff } = crate()
    const summary = await convertTakenOff({ appleMusicFailed: true }, batch)
    expect(summary).toMatchObject({ converted: 1, warned: 1 })
    expect(summary?.leftOut).toEqual([
      {
        id: 'a',
        outcome: 'warned',
        name: 'a.wav',
        reason: expect.stringContaining(i18n.t('outcomes.appleMusicFailedAfterConvert.what')),
        gone: true,
      },
    ])
  })

  it.each([false, true])('gives the reason it failed, in a batch %o', async (batch) => {
    const { convertTakenOff } = crate()
    const summary = await convertTakenOff(new Error('disk full'), batch)
    expect(summary?.leftOut).toEqual([
      { id: 'a', outcome: 'failed', name: 'a.wav', reason: 'disk full', gone: true },
    ])
  })

  it('has nothing to tell when it came out well', async () => {
    const { convertTakenOff } = crate()
    expect(await convertTakenOff({})).toBeUndefined()
  })
})

// Neither marks its row, and with the list emptied after the run the row is gone too: Activity is
// then the only place left to read that the old file was not replaced or the original not removed.
describe('what a run says of a track left with only a neutral note', () => {
  const replaced = { replacesPath: '/music/old.mp3' }

  it.each([false, true])('names it with its reason, in a batch %o', async (batch) => {
    const { row, result, processTrack, onOneLeftOut } = crate(replaced)
    processTrack.mockResolvedValueOnce({
      outputPath: '/out/a.mp3',
      inPlace: false,
      libraryHeld: 'listed',
      originalKept: true,
    })
    await act(async () => {
      await (batch ? result.current.processAll([row()]) : result.current.processOne('a'))
    })
    const summary = batch ? result.current.batchSummary : onOneLeftOut.mock.calls[0]?.[0]
    expect(summary).toMatchObject({ converted: 1, warned: 0, leftOut: [] })
    const [note] = summary?.noted ?? []
    expect(note.name).toBe('a.wav')
    expect(note.reason).toContain(i18n.t('outcomes.libraryCopied.what'))
    expect(note.reason).toContain(i18n.t('outcomes.originalKept.what'))
  })

  it('adds it to the reason of one that has a warning too', async () => {
    const { convert, onOneLeftOut } = crate(replaced)
    await convert({ libraryHeld: 'listed', appleMusicFailed: true })
    const [summary] = onOneLeftOut.mock.calls[0]
    expect(summary.noted).toBeUndefined()
    expect(summary.leftOut[0].reason).toContain(i18n.t('outcomes.libraryCopied.what'))
  })

  // A repair is something that was done, and a crate of vinyl would fill Activity with them.
  it('says nothing of the clicks repaired', async () => {
    const { convert, onOneLeftOut } = crate()
    await convert({ declickedSamples: 12 })
    expect(onOneLeftOut).not.toHaveBeenCalled()
  })
})

describe('what updating the copy of a library leaves to tell', () => {
  const copy = { path: '/r/Song.aif', musicPersistentId: 'PID1' } as Parameters<
    ReturnType<typeof useTrackProcessing>['updateLibraryCopy']
  >[1]
  const update = (c: ReturnType<typeof crate>) =>
    act(() => c.result.current.updateLibraryCopy('a', copy))

  // The row's own file was never in play, so its state comes back and only the note is left to
  // tell the copy still carries the old tags.
  it('keeps the failure on a row that goes back to its own state', async () => {
    const c = crate()
    c.processTrack.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'process:track': Error: SURCO_ERR:libraryCopyAudioWouldChange: /r/Song.aif",
      ),
    )
    await update(c)
    expect(c.row().status).toBe('idle')
    expect(c.row().outcomes).toEqual([
      {
        key: 'libraryCopyFailed',
        tone: 'bad',
        detail: i18n.t('errors.libraryCopyAudioWouldChange'),
        technical: 'SURCO_ERR:libraryCopyAudioWouldChange: /r/Song.aif',
      },
    ])
  })

  it('keeps the technical detail apart, for a report', async () => {
    const c = crate()
    const raw = "ENOSPC: no space left on device, write '/r/Song.aif'"
    c.processTrack.mockRejectedValueOnce(new Error(raw))
    await update(c)
    expect(c.row().outcomes).toEqual([
      {
        key: 'libraryCopyFailed',
        tone: 'bad',
        detail: i18n.t('errors.diskFull'),
        technical: raw,
      },
    ])
  })

  it('keeps the failure of a copy written that Engine DJ did not take', async () => {
    const c = crate({ status: 'done' })
    c.processTrack.mockResolvedValueOnce({
      outputPath: '/r/Song.aif',
      inPlace: true,
      engineDjError: 'the database is locked',
    })
    await update(c)
    expect(c.row().status).toBe('done')
    expect(c.row().outcomes).toEqual([
      { key: 'libraryCopyFailed', tone: 'bad', detail: 'the database is locked' },
    ])
  })

  // The update writes to the copy, and what the conversion left is about other files.
  it('leaves the notes of the conversion', async () => {
    const before: TrackOutcome = { key: 'originalHeld', tone: 'warn' }
    const c = crate({ status: 'done', outcomes: [before] })
    c.processTrack.mockRejectedValueOnce(new Error('disk full'))
    await update(c)
    expect(c.row().outcomes).toEqual([
      before,
      expect.objectContaining({ key: 'libraryCopyFailed', detail: 'disk full' }),
    ])
    c.processTrack.mockRejectedValueOnce(new Error('SURCO_ERR:conversionCancelled'))
    await update(c)
    expect(c.row().outcomes).toHaveLength(2)
    c.processTrack.mockResolvedValueOnce({ outputPath: '/r/Song.aif', inPlace: true })
    await update(c)
    expect(c.row().outcomes).toEqual([before])
  })

  // Updating the entry writes its whole name again, without the mark.
  it.each([
    ['takes back the name left marked in Music once that entry is updated', 'PID1', {}, 0],
    ['keeps it when Music was not updated', undefined, { appleMusicFailed: true }, 1],
    ['keeps it when the copy went in as another entry', 'PID2', {}, 1],
  ] as [string, string | undefined, Partial<ProcessResult>, number][])(
    '%s',
    async (_, musicPersistentId, answer, left) => {
      const c = crate({ outcomes: [{ key: 'musicNameLeftMarked', tone: 'warn' }] })
      c.processTrack.mockResolvedValueOnce({
        outputPath: '/r/Song.aif',
        inPlace: true,
        musicPersistentId,
        ...answer,
      })
      await update(c)
      const notes = c.row().outcomes ?? []
      expect(notes.filter((o) => o.key === 'musicNameLeftMarked')).toHaveLength(left)
    },
  )

  it('takes back that Apple Music was not updated once it is', async () => {
    const c = crate({ outcomes: [{ key: 'appleMusicFailedAfterConvert', tone: 'warn' }] })
    c.processTrack.mockResolvedValueOnce({ outputPath: '/r/Song.aif', inPlace: true })
    await update(c)
    expect(c.row().outcomes).toBeUndefined()
  })

  it('keeps that Apple Music was not updated with it', async () => {
    const c = crate()
    c.processTrack.mockResolvedValueOnce({
      outputPath: '/r/Song.aif',
      inPlace: true,
      appleMusicFailed: true,
    })
    await update(c)
    expect(c.row().outcomes).toEqual([{ key: 'appleMusicFailedAfterConvert', tone: 'warn' }])
  })

  it('keeps the marked name of a cancelled one, which failed at nothing', async () => {
    const c = crate()
    c.processTrack.mockRejectedValueOnce(
      new Error(`SURCO_ERR:conversionCancelled${NAME_LEFT_MARKED}`),
    )
    await update(c)
    expect(c.row().outcomes).toEqual([{ key: 'musicNameLeftMarked', tone: 'warn' }])
  })
})
