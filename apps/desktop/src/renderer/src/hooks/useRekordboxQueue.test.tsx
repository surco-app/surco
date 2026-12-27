// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { RekordboxQueueApplied, RekordboxQueueState } from '../../../shared/types'
import '../i18n'
import { expectCueSave, forgetCueSave, onCueSaveEchoed } from '../lib/cueSaveEcho'
import { keepQueueRefused, resetCueSession, useQueueRefused } from '../lib/cueSession'
import { djReads, installApi, type ProgramReads } from '../test/api'
import {
  ENGINE_CUE_QUEUE,
  SERATO_CUE_QUEUE,
  useRekordboxQueue,
  VIRTUALDJ_CUE_QUEUE,
} from './useRekordboxQueue'

afterEach(cleanup)

const WAITING: RekordboxQueueState = {
  tracks: 1,
  changes: 0,
  items: [{ key: 'track:/m/a.wav', label: 'a', parts: [{ kind: 'collection' }] }],
}

function setup(over: Partial<ProgramReads> = {}, apiOver: Partial<Api> = {}) {
  let changed: (s: RekordboxQueueState) => void = () => {}
  let applied: (a: RekordboxQueueApplied) => void = () => {}
  const api = installApi({
    dj: djReads({
      rekordbox: {
        cueQueue: vi.fn<ProgramReads['cueQueue']>(async () => WAITING),
        onCueQueueChanged: (cb) => {
          changed = cb
          return () => {}
        },
        onCueQueueApplied: (cb) => {
          applied = cb
          return () => {}
        },
        ...over,
      },
    }),
    ...apiOver,
  })
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const notify = vi.fn()
  const onDiscarded = vi.fn()
  const onWritten = vi.fn()
  const onCreated = vi.fn()
  const onUnfiled = vi.fn()
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const hook = renderHook(
    () => useRekordboxQueue(notify, onDiscarded, onWritten, undefined, onCreated, onUnfiled),
    { wrapper },
  )
  return {
    hook,
    api,
    notify,
    onDiscarded,
    onWritten,
    onCreated,
    onUnfiled,
    invalidate,
    changed: (s: RekordboxQueueState) => changed(s),
    applied: (a: RekordboxQueueApplied) => applied(a),
  }
}

describe('useRekordboxQueue', () => {
  // The editor of a track the queue could not write marks it, and only that editor cleared it.
  // Written while another track was open, the mark stayed, and a later save of it waiting in the
  // queue read as refused. The window hears every write, so it clears the tracks written.
  it('clears the refusal of a track once the queue writes it, whatever editor is open', () => {
    resetCueSession()
    const { applied } = setup()
    const refused = renderHook(() => [useQueueRefused('103'), useQueueRefused('104')])
    act(() => {
      keepQueueRefused('103', true, '/m/a.wav')
      keepQueueRefused('104', true, '/m/b.wav')
    })
    expect(refused.result.current).toEqual([true, true])
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [], cues: ['/m/a.wav'] }))
    expect(refused.result.current).toEqual([false, true])
    resetCueSession()
  })

  it('tells main it listens only after subscribing to what lands, so the startup apply reaches the window', async () => {
    let listening = false
    const seen: boolean[] = []
    const cueQueueReady = vi.fn<ProgramReads['cueQueueReady']>(async () => {
      seen.push(listening)
    })
    setup({
      cueQueueReady,
      onCueQueueApplied: () => {
        listening = true
        return () => {}
      },
    })
    await waitFor(() => expect(seen).toEqual([true]))
  })

  it('reads the queue and follows its changes', async () => {
    const { hook, changed } = setup()
    await waitFor(() => expect(hook.result.current.state).toEqual(WAITING))
    act(() => changed({ tracks: 0, changes: 0, items: [] }))
    expect(hook.result.current.state.tracks).toBe(0)
  })

  it('tells the user and re-reads rekordbox when the queue lands, because the collection is the only truth', async () => {
    const { notify, invalidate, applied } = setup()
    act(() => applied({ tracks: 2, changes: 0, notices: [], written: [] }))
    expect(notify).toHaveBeenCalledWith('Done in rekordbox · 2 tracks', 'neutral')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-membership'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['source-tree'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['source-playlist'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-track-cues'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-queued-cues'] })
  })

  it('says nothing when the cues that landed are the ones the open editor just sent, because the editor confirms them beside its Save button', () => {
    const { notify, invalidate, applied } = setup()
    const echoed = vi.fn()
    const off = onCueSaveEchoed(echoed)
    expectCueSave('rekordbox', ['/m/a.wav'])
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [], cues: ['/m/a.wav'] }))
    off()
    expect(notify).not.toHaveBeenCalled()
    expect(echoed).toHaveBeenCalledWith('rekordbox', ['/m/a.wav'])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-track-cues'] })
  })

  it('still tells the user when more landed than the open editor sent, because nothing on screen shows the rest', () => {
    const { notify, applied } = setup()
    expectCueSave('rekordbox', ['/m/a.wav'])
    act(() =>
      applied({ tracks: 2, changes: 0, notices: [], written: [], cues: ['/m/a.wav', '/m/b.wav'] }),
    )
    forgetCueSave('rekordbox', ['/m/a.wav'])
    expect(notify).toHaveBeenCalledWith('Done in rekordbox · 2 tracks', 'neutral')
  })

  it('still tells the user when the cues land after the editor that sent them is gone, because nobody is looking at that button', () => {
    const { notify, applied } = setup()
    expectCueSave('rekordbox', ['/m/a.wav'])
    forgetCueSave('rekordbox', ['/m/a.wav'])
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [], cues: ['/m/a.wav'] }))
    expect(notify).toHaveBeenCalledWith('Done in rekordbox · 1 track', 'neutral')
  })

  it('keeps the warnings of a save the editor confirms, since the Saved mark cannot carry them', () => {
    const { notify, applied } = setup()
    expectCueSave('rekordbox', ['/m/a.wav'])
    act(() =>
      applied({
        tracks: 1,
        changes: 0,
        notices: [{ code: 'edit-changed', playlist: 'Makina' }],
        written: [],
        cues: ['/m/a.wav'],
      }),
    )
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).not.toContain('Done in rekordbox')
  })

  it('re-reads the crates of every DJ library when a queue lands, so a crate field never shows the membership from before the write', () => {
    const { invalidate, applied } = setup()
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [] }))
    for (const key of [
      'rekordbox-membership',
      'traktor-membership',
      'engine-membership',
      'serato-membership',
    ])
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] })
  })

  // A queued repoint moves the row onto the converted file and empties its analysis: the
  // waveform, the decoder lead and the grids read for the old file no longer belong to it.
  it('re-reads what the cue editor draws from the track’s file and analysis when a queue lands', () => {
    const { invalidate, applied } = setup()
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [] }))
    for (const key of [
      'rekordbox-cue-wave-detail',
      'rekordbox-audition-lead',
      'rekordbox-surco-grid',
      'rekordbox-grid-fit',
    ])
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] })
  })

  // The fine waveform, the grid audit and the drop detector read the repointed file too: kept
  // from the old file, the DJ would place cues against audio that is no longer the one played.
  it('re-reads the fine waveform, the grid audit and the drop input when a queue lands', () => {
    const { invalidate, applied } = setup()
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [] }))
    for (const key of [
      'rekordbox-cue-wave-fine',
      'grid-audit',
      'rekordbox-cue-drop-input',
      'cue-preview-drop-input',
    ])
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] })
  })

  it('re-reads the rekordbox collection when a queue lands, so a track it just added shows in the editor', () => {
    const { invalidate, applied } = setup()
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [] }))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['source-collection', 'rekordbox'] })
  })

  it('hands the notice the cue rekordbox left off its grid, so the DJ can go straight to it', async () => {
    const { notify, applied } = setup()
    const unfit = { code: 'cues-unfit' as const, track: 'Pray', count: 1, contentId: '7', ms: 1000 }
    act(() => applied({ tracks: 0, changes: 1, notices: [unfit], written: [] }))
    expect(notify).toHaveBeenCalledWith('Done in rekordbox · 1 change', 'neutral', [
      expect.objectContaining({
        sub: expect.stringContaining('Pray'),
        goTo: { contentId: '7', ms: 1000 },
      }),
    ])
  })

  it('hands back what landed so the fields the collection now holds are cleared', async () => {
    const { onWritten, applied } = setup()
    const written = [{ path: '/m/a.wav', wanted: [{ name: 'Surco prueba A' }] }]
    act(() => applied({ tracks: 1, changes: 0, notices: [], written }))
    expect(onWritten).toHaveBeenCalledWith(written)
  })

  it('hands back the playlists a queued create made, so a session waiting on one can open it', async () => {
    const { onCreated, applied } = setup()
    const created = [{ opId: 'op1', createdId: '9001' }]
    act(() => applied({ tracks: 0, changes: 1, notices: [], written: [], created }))
    expect(onCreated).toHaveBeenCalledWith(created)
  })

  it('hands back the picks a flush could not file, so the DJ’s choice goes back to its track', async () => {
    const { onUnfiled, applied } = setup()
    const unfiled = [{ path: '/m/a.wav', wanted: [{ id: '3000', name: 'House' }], base: ['2000'] }]
    act(() => applied({ tracks: 0, changes: 0, notices: [], written: [], unfiled }))
    expect(onUnfiled).toHaveBeenCalledWith(unfiled)
  })

  it('hands back the discarded tracks so their edits go back to rekordbox', async () => {
    const discardCueQueue = vi.fn<ProgramReads['discardCueQueue']>(async () => {})
    const { hook, onDiscarded } = setup({ discardCueQueue })
    await waitFor(() => expect(hook.result.current.state).toEqual(WAITING))
    await act(() => hook.result.current.discard())
    expect(discardCueQueue).toHaveBeenCalled()
    expect(onDiscarded).toHaveBeenCalledWith(['/m/a.wav'])
  })

  it('announces the answer of Apply now', async () => {
    const { hook, notify } = setup({
      applyCueQueue: vi.fn<ProgramReads['applyCueQueue']>(async () => ({
        tracks: 1,
        changes: 0,
        notices: [],
        written: [],
      })),
    })
    await act(() => hook.result.current.applyNow())
    expect(notify).toHaveBeenCalledWith('Done in rekordbox · 1 track', 'neutral')
  })

  it('asks to close rekordbox before Apply now writes, and applies once it is answered', async () => {
    const calls: string[] = []
    const applyCueQueue = vi.fn<ProgramReads['applyCueQueue']>(async () => {
      calls.push('apply')
      return null
    })
    const { hook, api } = setup({ applyCueQueue })
    vi.mocked(api.dj.askToApply).mockImplementation(async () => {
      calls.push('ask')
      return { rekordbox: 'now' }
    })
    await act(() => hook.result.current.applyNow())
    expect(api.dj.askToApply).toHaveBeenCalledWith(['rekordbox'])
    expect(calls).toEqual(['ask', 'apply'])
  })

  // With rekordbox open the write would only be refused and add a red line under the
  // notice that already says the queue waits for it to close and offers to close it.
  it('leaves Apply now to the waiting notice while rekordbox is open', async () => {
    const applyCueQueue = vi.fn<ProgramReads['applyCueQueue']>(async () => null)
    const { hook, api, notify } = setup({ applyCueQueue })
    vi.mocked(api.dj.askToApply).mockResolvedValue({ rekordbox: 'later' })
    await act(() => hook.result.current.applyNow())
    expect(applyCueQueue).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('asks before Apply now in Serato and VirtualDJ, which only checked silently before', async () => {
    const applyCueQueue = vi.fn<ProgramReads['applyCueQueue']>(async () => null)
    const api = installApi({
      dj: djReads({ serato: { applyCueQueue }, virtualdj: { applyCueQueue } }),
    })
    const client = new QueryClient()
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    for (const [source, program] of [
      [SERATO_CUE_QUEUE, 'serato'],
      [VIRTUALDJ_CUE_QUEUE, 'virtualdj'],
    ] as const) {
      const hook = renderHook(() => useRekordboxQueue(vi.fn(), vi.fn(), vi.fn(), source), {
        wrapper,
      })
      await act(() => hook.result.current.applyNow())
      expect(api.dj.askToApply).toHaveBeenLastCalledWith([program])
    }
  })

  it('keeps the pushed state when the first read answers late with an older one', async () => {
    let answer: (s: RekordboxQueueState) => void = () => {}
    const { hook, changed } = setup({
      cueQueue: vi.fn<ProgramReads['cueQueue']>(
        () =>
          new Promise((resolve) => {
            answer = resolve
          }),
      ),
    })
    act(() => changed({ tracks: 0, changes: 0, items: [] }))
    await act(async () => answer(WAITING))
    expect(hook.result.current.state.tracks).toBe(0)
  })

  it('says so instead of rejecting when applying now fails', async () => {
    const { hook, notify } = setup({
      applyCueQueue: vi.fn<ProgramReads['applyCueQueue']>(async () => {
        throw new Error('ipc')
      }),
    })
    await act(() => hook.result.current.applyNow())
    expect(notify).toHaveBeenCalledWith(expect.any(String), 'danger')
  })

  it('keeps the edits when discarding fails, because nothing was discarded', async () => {
    const { hook, notify, onDiscarded } = setup({
      discardCueQueue: vi.fn<ProgramReads['discardCueQueue']>(async () => {
        throw new Error('ipc')
      }),
    })
    await waitFor(() => expect(hook.result.current.state).toEqual(WAITING))
    await act(() => hook.result.current.discard())
    expect(notify).toHaveBeenCalledWith(expect.any(String), 'danger')
    expect(onDiscarded).not.toHaveBeenCalled()
  })

  it('logs a first read that fails instead of swallowing it', async () => {
    const logError = vi.fn<Api['logError']>()
    setup(
      {
        cueQueue: vi.fn<ProgramReads['cueQueue']>(async () => {
          throw new Error('ipc down')
        }),
      },
      { logError },
    )
    await waitFor(() => expect(logError).toHaveBeenCalledWith(expect.stringContaining('ipc down')))
  })
})

describe('useRekordboxQueue on the Engine DJ cue queue', () => {
  it('follows the Engine queue and announces what landed in Engine DJ’s words, re-reading the cues', async () => {
    let applied: (a: RekordboxQueueApplied) => void = () => {}
    const engineCueQueueReady = vi.fn<ProgramReads['cueQueueReady']>(async () => {})
    installApi({
      dj: djReads({
        engine: {
          cueQueue: vi.fn<ProgramReads['cueQueue']>(async () => WAITING),
          onCueQueueApplied: (cb) => {
            applied = cb
            return () => {}
          },
          cueQueueReady: engineCueQueueReady,
        },
      }),
    })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const notify = vi.fn()
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const hook = renderHook(() => useRekordboxQueue(notify, vi.fn(), vi.fn(), ENGINE_CUE_QUEUE), {
      wrapper,
    })
    await waitFor(() => expect(hook.result.current.state).toEqual(WAITING))
    expect(engineCueQueueReady).toHaveBeenCalled()
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [] }))
    expect(notify).toHaveBeenCalledWith('Done in Engine DJ · 1 track', 'neutral')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-track-cues'] })
  })

  it('applies and discards through the Engine queue, never rekordbox’s', async () => {
    const applyEngineCueQueue = vi.fn<ProgramReads['applyCueQueue']>(async () => null)
    const discardEngineCueQueue = vi.fn<ProgramReads['discardCueQueue']>(async () => {})
    const applyRekordboxQueue = vi.fn<ProgramReads['applyCueQueue']>(async () => null)
    installApi({
      dj: djReads({
        engine: { applyCueQueue: applyEngineCueQueue, discardCueQueue: discardEngineCueQueue },
        rekordbox: { applyCueQueue: applyRekordboxQueue },
      }),
    })
    const client = new QueryClient()
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const hook = renderHook(() => useRekordboxQueue(vi.fn(), vi.fn(), vi.fn(), ENGINE_CUE_QUEUE), {
      wrapper,
    })
    await act(() => hook.result.current.applyNow())
    await act(() => hook.result.current.discard())
    expect(applyEngineCueQueue).toHaveBeenCalled()
    expect(discardEngineCueQueue).toHaveBeenCalled()
    expect(applyRekordboxQueue).not.toHaveBeenCalled()
  })
})

describe('useRekordboxQueue on the Serato cue queue', () => {
  it('watches a Serato queue left from the last session and tells the DJ which track it could not write', async () => {
    let applied: (a: RekordboxQueueApplied) => void = () => {}
    let changed: (s: RekordboxQueueState) => void = () => {}
    const seratoCueQueueReady = vi.fn<ProgramReads['cueQueueReady']>(async () => {})
    installApi({
      dj: djReads({
        serato: {
          cueQueue: vi.fn<ProgramReads['cueQueue']>(async () => WAITING),
          onCueQueueChanged: (cb) => {
            changed = cb
            return () => {}
          },
          onCueQueueApplied: (cb) => {
            applied = cb
            return () => {}
          },
          cueQueueReady: seratoCueQueueReady,
        },
      }),
    })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const notify = vi.fn()
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const hook = renderHook(() => useRekordboxQueue(notify, vi.fn(), vi.fn(), SERATO_CUE_QUEUE), {
      wrapper,
    })
    await waitFor(() => expect(hook.result.current.state).toEqual(WAITING))
    expect(seratoCueQueueReady).toHaveBeenCalled()
    act(() => changed({ ...WAITING, tracks: 2 }))
    expect(hook.result.current.state.tracks).toBe(2)
    act(() =>
      applied({
        tracks: 1,
        changes: 0,
        notices: [{ code: 'cues-write-failed', track: 'Tengo' }],
        written: [],
      }),
    )
    expect(notify).toHaveBeenCalledWith('Done in Serato · 1 track', 'neutral', [
      expect.objectContaining({
        title: 'Cues of 1 track not saved',
        sub: 'Surco could not write the file · Tengo',
      }),
    ])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-track-cues'] })
  })

  it('applies and discards through the Serato queue, never rekordbox’s', async () => {
    const applySeratoCueQueue = vi.fn<ProgramReads['applyCueQueue']>(async () => null)
    const discardSeratoCueQueue = vi.fn<ProgramReads['discardCueQueue']>(async () => {})
    const applyRekordboxQueue = vi.fn<ProgramReads['applyCueQueue']>(async () => null)
    installApi({
      dj: djReads({
        serato: { applyCueQueue: applySeratoCueQueue, discardCueQueue: discardSeratoCueQueue },
        rekordbox: { applyCueQueue: applyRekordboxQueue },
      }),
    })
    const client = new QueryClient()
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const hook = renderHook(() => useRekordboxQueue(vi.fn(), vi.fn(), vi.fn(), SERATO_CUE_QUEUE), {
      wrapper,
    })
    await act(() => hook.result.current.applyNow())
    await act(() => hook.result.current.discard())
    expect(applySeratoCueQueue).toHaveBeenCalled()
    expect(discardSeratoCueQueue).toHaveBeenCalled()
    expect(applyRekordboxQueue).not.toHaveBeenCalled()
  })
})
