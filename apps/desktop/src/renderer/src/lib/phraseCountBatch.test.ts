// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { withCutFirstBeat } from '../../../shared/cueBeats'
import { beatsOfDraft, startDraft } from '../../../shared/cueDraft'
import type { QueuedCues, TrackCues } from '../../../shared/types'
import { installApi } from '../test/api'
import { commentsAfterSave, handOverSavedCues, phraseCountsOf } from './phraseCountBatch'

const grid = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const calls = (...beats: number[]) =>
  beats.map((b) => ({ id: `c${b}`, ms: b * 500, kind: 0, color: null }))

function read(contentId: string, cues: TrackCues['cues'], analysed = true): TrackCues {
  return {
    contentId,
    analysed,
    grid,
    strong: [],
    phrases: [],
    cues,
    wave: null,
    durationMs: 400000,
    fingerprint: 'f',
    gridFingerprint: 'g',
  }
}

function setup(reads: Record<string, TrackCues | null>, queued: Record<string, QueuedCues> = {}) {
  const api = installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => reads[id] ?? null),
      queued: vi.fn<Api['cues']['queued']>(async (id) => queued[id] ?? null),
    },
  })
  return { api, client: new QueryClient() }
}

// The first kick cut at 0: rekordbox's first beat one interval in, the cut one at 0.
const cutGrid = grid.map((b) => ({ ...b, ms: b.ms + 500 }))
const cutCalls = [0, cutGrid[64].ms].map((ms, i) => ({ id: `k${i}`, ms, kind: 0, color: null }))

describe('one grid for every count', () => {
  it('counts the batch and a save on the same beats when the first kick is cut, so the comment never gets two counts for one track', async () => {
    const { client } = setup({ '1': { ...read('1', cutCalls), grid: cutGrid } })
    const counts = await phraseCountsOf(client, [{ id: 'a', contentId: '1' }])
    const saved = commentsAfterSave(
      [
        {
          contentId: '1',
          cues: cutCalls,
          grid: beatsOfDraft(startDraft(cutCalls, 'mine'), {
            ...read('1', cutCalls),
            grid: cutGrid,
          }),
        },
      ],
      [{ id: 'a', contentId: '1', comment: '' }],
    )
    expect(counts.get('a')).toBe('2 (1)')
    expect(saved.get('a')).toBe('2 (1)')
  })

  it('hands a saved track with no kept draft over on the cut first beat too, so its count is on the beats the row counts on', async () => {
    const onSaved = vi.fn()
    await handOverSavedCues(
      [{ contentId: '1', path: '/m/a.wav', label: 'a', fingerprint: 'f', wanted: cutCalls }],
      () => undefined,
      () => ({ ...read('1', cutCalls), grid: cutGrid }),
      onSaved,
      () => false,
    )
    expect(onSaved).toHaveBeenCalledWith([
      { contentId: '1', cues: cutCalls, grid: withCutFirstBeat(cutGrid) },
    ])
  })
})

// Counted on the grid of another master, a phrase count says nothing of the file that plays,
// and it would go to the program's comments and to the file's tags.
describe('a track whose program analysed another audio', () => {
  const OTHER = { analysisMs: 389_170, fileMs: 411_340 }

  it('is not counted for the comments', async () => {
    const { client } = setup({
      '1': read('1', calls(0, 64, 320)),
      '2': { ...read('2', calls(0, 64, 320)), ...OTHER },
    })
    const counts = await phraseCountsOf(client, [
      { id: 'a', contentId: '1' },
      { id: 'b', contentId: '2' },
    ])
    expect([...counts.keys()]).toEqual(['a'])
  })

  it('is not handed over after a save', async () => {
    const onSaved = vi.fn()
    const saved = (contentId: string) => ({
      contentId,
      path: `/m/${contentId}.wav`,
      label: contentId,
      fingerprint: 'f',
      wanted: calls(0, 64),
    })
    await handOverSavedCues(
      [saved('1'), saved('2')],
      () => undefined,
      (id) => (id === '2' ? { ...read('2', calls(0, 64)), ...OTHER } : read(id, calls(0, 64))),
      onSaved,
      () => false,
    )
    expect(onSaved.mock.calls[0][0].map((s: { contentId: string }) => s.contentId)).toEqual(['1'])
  })
})

describe('phraseCountsOf', () => {
  it('counts every selected track that has two CALLs and leaves out the rest, so those comments stay untouched', async () => {
    const { client } = setup({
      '1': read('1', calls(0, 64, 320)),
      '2': read('2', calls(0)),
      '3': read('3', calls(0, 64), false),
      '4': null,
    })
    const counts = await phraseCountsOf(client, [
      { id: 'a', contentId: '1' },
      { id: 'b', contentId: '2' },
      { id: 'c', contentId: '3' },
      { id: 'd', contentId: '4' },
    ])
    expect([...counts]).toEqual([['a', '2 - 8']])
  })

  it('counts the CALLs waiting in the queue, because those are what rekordbox will get', async () => {
    const { client } = setup(
      { '1': read('1', calls(0, 64)) },
      { '1': { wanted: calls(0, 128), fingerprint: 'f' } },
    )
    const counts = await phraseCountsOf(client, [{ id: 'a', contentId: '1' }])
    expect(counts.get('a')).toBe('4')
  })

  it('skips a track rekordbox cannot read and goes on with the rest, so one moved file does not stop the playlist', async () => {
    const { api, client } = setup({ '2': read('2', calls(0, 64)) })
    vi.mocked(api.cues.trackCues).mockRejectedValueOnce(new Error('ENOENT'))
    vi.mocked(api.cues.queued).mockRejectedValueOnce(new Error('locked'))
    const counts = await phraseCountsOf(client, [
      { id: 'a', contentId: '1' },
      { id: 'b', contentId: '2' },
    ])
    expect([...counts]).toEqual([['b', '2']])
  })

  it('reuses a track already open in the cue editor without asking rekordbox again', async () => {
    const { api, client } = setup({})
    client.setQueryData(['rekordbox-track-cues', '1'], read('1', calls(0, 32)))
    client.setQueryData(['rekordbox-queued-cues', '1'], null)
    const counts = await phraseCountsOf(client, [{ id: 'a', contentId: '1' }])
    expect(counts.get('a')).toBe('1')
    expect(api.cues.trackCues).not.toHaveBeenCalled()
  })

  it('keeps what it reads out of the cache, since a playlist of thousands would hold every waveform in memory', async () => {
    const { client } = setup({ '1': read('1', calls(0, 64)) })
    await phraseCountsOf(client, [{ id: 'a', contentId: '1' }])
    expect(client.getQueryData(['rekordbox-track-cues', '1'])).toBeUndefined()
  })
})

describe('commentsAfterSave', () => {
  it('puts the count of the saved cues in front of what the DJ wrote, on the track that was saved', () => {
    const comments = commentsAfterSave(
      [{ contentId: 'c1', cues: calls(0, 64, 320), grid }],
      [
        { id: 'a', contentId: 'c1', comment: 'Vocal fuerte' },
        { id: 'b', contentId: 'c2', comment: 'Otra' },
      ],
    )
    expect([...comments]).toEqual([['a', '2 - 8 · Vocal fuerte']])
  })

  it('puts the count alone on a comment left as a count and a bare separator, the way the tag reader trims it', () => {
    expect(
      commentsAfterSave(
        [{ contentId: 'c1', cues: calls(0, 64, 320), grid }],
        [{ id: 'a', contentId: 'c1', comment: '4 - 2 \u00b7' }],
      ).get('a'),
    ).toBe('2 - 8')
  })

  it('counts on the grid the cues were saved on, because a grid moved in the editor moves the phrases with it', () => {
    const moved = grid.map((b) => ({ ...b, ms: b.ms + 250 }))
    const cues = [0, 64, 320].map((b) => ({ ms: b * 500 + 250, kind: 0, color: null }))
    expect(
      commentsAfterSave(
        [{ contentId: 'c1', cues, grid: moved }],
        [{ id: 'a', contentId: 'c1', comment: '' }],
      ).get('a'),
    ).toBe('2 - 8')
  })

  it('reaches every track of a lot saved at once, so Save all leaves none without its count', () => {
    const comments = commentsAfterSave(
      [
        { contentId: 'c1', cues: calls(0, 64), grid },
        { contentId: 'c2', cues: calls(0, 128), grid },
      ],
      [
        { id: 'a', contentId: 'c1', comment: '' },
        { id: 'b', contentId: 'c2', comment: 'Peak' },
      ],
    )
    expect([...comments]).toEqual([
      ['a', '2'],
      ['b', '4 · Peak'],
    ])
  })

  it('leaves out a comment that already carries the saved count, so saving twice records nothing to undo', () => {
    const comments = commentsAfterSave(
      [{ contentId: 'c1', cues: calls(0, 64, 320), grid }],
      [{ id: 'a', contentId: 'c1', comment: '2 - 8 · Vocal fuerte' }],
    )
    expect(comments.size).toBe(0)
  })

  it('leaves the comment alone with fewer than two CALLs, as the button under the cues does', () => {
    const comments = commentsAfterSave(
      [{ contentId: 'c1', cues: calls(64), grid }],
      [{ id: 'a', contentId: 'c1', comment: '2 - 8 · Vocal fuerte' }],
    )
    expect(comments.size).toBe(0)
  })
})
