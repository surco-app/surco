// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { type BrokenStore, unknownStores } from '../../../shared/recovery'
import type {
  RekordboxQueueApplied,
  RekordboxQueueState,
  RekordboxSyncIssue,
} from '../../../shared/types'
import '../i18n'
import { createActionLineStore } from '../lib/actionLine'
import { onAppliesLater } from '../lib/appliesLater'
import { expectCueSave, forgetCueSave, onCueSaveEchoed } from '../lib/cueSaveEcho'
import { keepQueueRefused, resetCueSession, useQueueRefused } from '../lib/cueSession'
import { onUnknown } from '../lib/editRefused'
import { djReads, installApi, type ProgramReads } from '../test/api'
import {
  ENGINE_CUE_QUEUE,
  PROGRAM_QUEUES,
  type QueueLine,
  SERATO_CUE_QUEUE,
  useRekordboxQueue,
  VIRTUALDJ_CUE_QUEUE,
} from './useRekordboxQueue'

afterEach(cleanup)

const lineStub = () => ({
  getState: vi.fn<QueueLine['getState']>(() => createActionLineStore().getState()),
  say: vi.fn<QueueLine['say']>(() => () => {}),
  arrive: vi.fn<QueueLine['arrive']>(() => () => {}),
  announce: vi.fn<QueueLine['announce']>(),
  record: vi.fn<QueueLine['record']>(),
})

const done = (text: string) => expect.objectContaining({ text, tone: 'done' })

const WAITING: RekordboxQueueState = {
  tracks: 1,
  changes: 0,
  items: [{ key: 'track:/m/a.wav', label: 'a', parts: [{ kind: 'collection' }] }],
}

const EMPTY: RekordboxQueueState = { tracks: 0, changes: 0, items: [] }

function setup(over: Partial<ProgramReads> = {}, apiOver: Partial<Api> = {}) {
  let changed: (s: RekordboxQueueState) => void = () => {}
  let applied: (a: RekordboxQueueApplied) => void = () => {}
  let issue: (i: RekordboxSyncIssue) => void = () => {}
  const api = installApi({
    dj: djReads({
      rekordbox: {
        running: async () => true,
        cueQueue: vi.fn<ProgramReads['cueQueue']>(async () => WAITING),
        onCueQueueChanged: (cb) => {
          changed = cb
          return () => {}
        },
        onCueQueueApplied: (cb) => {
          applied = cb
          return () => {}
        },
        onSyncIssue: (cb) => {
          issue = cb
          return () => {}
        },
        ...over,
      },
    }),
    ...apiOver,
  })
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const line = lineStub()
  const onDiscarded = vi.fn()
  const onWritten = vi.fn()
  const onCreated = vi.fn()
  const onUnfiled = vi.fn()
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const hook = renderHook(
    () => useRekordboxQueue(line, onDiscarded, onWritten, undefined, onCreated, onUnfiled),
    { wrapper },
  )
  return {
    hook,
    api,
    line,
    onDiscarded,
    onWritten,
    onCreated,
    onUnfiled,
    invalidate,
    changed: (s: RekordboxQueueState) => changed(s),
    applied: (a: RekordboxQueueApplied) => applied(a),
    issue: (i: RekordboxSyncIssue) => issue(i),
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
    const { line, invalidate, applied } = setup()
    act(() => applied({ tracks: 2, changes: 0, notices: [], written: [] }))
    expect(line.arrive).toHaveBeenCalledWith(done('Done in rekordbox · 2 tracks'))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-membership'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['source-tree'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['source-playlist'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-track-cues'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-queued-cues'] })
  })

  it('says nothing when the cues that landed are the ones the open editor just sent, because the editor confirms them beside its Save button', () => {
    const { line, invalidate, applied } = setup()
    const echoed = vi.fn()
    const off = onCueSaveEchoed(echoed)
    expectCueSave('rekordbox', ['/m/a.wav'])
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [], cues: ['/m/a.wav'] }))
    off()
    expect(line.say).not.toHaveBeenCalled()
    expect(line.arrive).not.toHaveBeenCalled()
    expect(echoed).toHaveBeenCalledWith('rekordbox', ['/m/a.wav'])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-track-cues'] })
  })

  it('still tells the user when more landed than the open editor sent, because nothing on screen shows the rest', () => {
    const { line, applied } = setup()
    expectCueSave('rekordbox', ['/m/a.wav'])
    act(() =>
      applied({ tracks: 2, changes: 0, notices: [], written: [], cues: ['/m/a.wav', '/m/b.wav'] }),
    )
    forgetCueSave('rekordbox', ['/m/a.wav'])
    expect(line.arrive).toHaveBeenCalledWith(done('Done in rekordbox · 2 tracks'))
  })

  it('still tells the user when the cues land after the editor that sent them is gone, because nobody is looking at that button', () => {
    const { line, applied } = setup()
    expectCueSave('rekordbox', ['/m/a.wav'])
    forgetCueSave('rekordbox', ['/m/a.wav'])
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [], cues: ['/m/a.wav'] }))
    expect(line.arrive).toHaveBeenCalledWith(done('Done in rekordbox · 1 track'))
  })

  it('keeps the warnings of a save the editor confirms, since the Saved mark cannot carry them', () => {
    const { hook, line, applied } = setup()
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
    expect(line.arrive).not.toHaveBeenCalled()
    expect(hook.result.current.notices).toMatchObject([
      { tone: 'warn', text: '', rows: [{ title: 'Makina not changed' }] },
    ])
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
    const { hook, line, applied } = setup()
    const unfit = { code: 'cues-unfit' as const, track: 'Pray', count: 1, contentId: '7', ms: 1000 }
    act(() => applied({ tracks: 0, changes: 1, notices: [unfit], written: [] }))
    expect(hook.result.current.notices).toEqual([
      expect.objectContaining({
        tone: 'warn',
        text: 'Done in rekordbox · 1 change',
        rows: [
          expect.objectContaining({
            sub: expect.stringContaining('Pray'),
            goTo: { contentId: '7', ms: 1000 },
          }),
        ],
      }),
    ])
    expect(line.announce).toHaveBeenCalledWith(expect.stringContaining('Pray'))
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
    const { hook, line } = setup({
      applyCueQueue: vi.fn<ProgramReads['applyCueQueue']>(async () => ({
        tracks: 1,
        changes: 0,
        notices: [],
        written: [],
      })),
    })
    await act(() => hook.result.current.applyNow())
    expect(line.say).toHaveBeenCalledWith(done('Done in rekordbox · 1 track'))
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

  // With rekordbox open the write would only be refused, and red is for what went wrong.
  it('says rekordbox is still open instead of writing when Apply now finds it so', async () => {
    const applyCueQueue = vi.fn<ProgramReads['applyCueQueue']>(async () => null)
    const { hook, api, line } = setup({ applyCueQueue })
    vi.mocked(api.dj.askToApply).mockResolvedValue({ rekordbox: 'later' })
    await act(async () => expect(await hook.result.current.applyNow()).toBe(false))
    expect(hook.result.current.stillOpen).toBe(true)
    expect(line.announce).toHaveBeenCalledWith('rekordbox is still open')
    expect(applyCueQueue).not.toHaveBeenCalled()
    expect(line.say).not.toHaveBeenCalled()
    expect(line.arrive).not.toHaveBeenCalled()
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
      const hook = renderHook(() => useRekordboxQueue(lineStub(), vi.fn(), vi.fn(), source), {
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
    const { hook } = setup({
      applyCueQueue: vi.fn<ProgramReads['applyCueQueue']>(async () => {
        throw new Error('ipc')
      }),
    })
    await act(() => hook.result.current.applyNow())
    expect(hook.result.current.notices).toMatchObject([
      { tone: 'bad', text: 'Changes not saved to rekordbox' },
    ])
  })

  it('keeps the edits when discarding fails, because nothing was discarded', async () => {
    const { hook, onDiscarded } = setup({
      discardCueQueue: vi.fn<ProgramReads['discardCueQueue']>(async () => {
        throw new Error('ipc')
      }),
    })
    await waitFor(() => expect(hook.result.current.state).toEqual(WAITING))
    await act(() => hook.result.current.discard())
    expect(hook.result.current.notices).toMatchObject([
      { tone: 'bad', text: 'Changes not saved to rekordbox' },
    ])
    expect(onDiscarded).not.toHaveBeenCalled()
  })

  const LANDED = { tracks: 1, changes: 0, notices: [], written: [] }

  // The DJ pressed and looks at the bar for the answer, so it comes as the answer to a press.
  it('says what went in once the DJ closes the program from here', async () => {
    const { hook, api, line, applied } = setup()
    vi.mocked(api.dj.quitProgram).mockResolvedValue(true)
    await act(async () => expect(await hook.result.current.closeProgram?.()).toBe(true))
    expect(api.dj.quitProgram).toHaveBeenCalledExactlyOnceWith('rekordbox')
    act(() => applied(LANDED))
    expect(line.say).toHaveBeenCalledWith(done('Done in rekordbox · 1 track'))
    act(() => applied(LANDED))
    expect(line.say).toHaveBeenCalledOnce()
    expect(line.arrive).toHaveBeenCalledOnce()
  })

  it('only reads it aloud over a message that is the only way back', async () => {
    const { hook, api, line, applied } = setup()
    vi.mocked(api.dj.quitProgram).mockResolvedValue(true)
    const store = createActionLineStore()
    store.say({ text: 'Moved to the Trash', tone: 'done', onlyWayBack: true })
    line.getState.mockImplementation(store.getState)
    await act(async () => void (await hook.result.current.closeProgram?.()))
    act(() => applied(LANDED))
    expect(line.say).not.toHaveBeenCalled()
    expect(line.announce).toHaveBeenCalledWith('Done in rekordbox · 1 track')
  })

  // rekordbox was closed by hand with the menu open, and its write refused: closing it again
  // answers true, the menu goes and nothing was written.
  it('writes what waits when the program it is asked to close is closed already', async () => {
    const applyCueQueue = vi.fn<ProgramReads['applyCueQueue']>(async () => LANDED)
    const { hook, api, line } = setup({ applyCueQueue, running: async () => false })
    await act(async () => expect(await hook.result.current.closeProgram?.()).toBe(true))
    expect(api.dj.quitProgram).not.toHaveBeenCalled()
    expect(applyCueQueue).toHaveBeenCalledOnce()
    expect(line.say).toHaveBeenCalledWith(done('Done in rekordbox · 1 track'))
    expect(hook.result.current.busy).toBe(false)
  })

  // The DJ kept it playing. What waits goes on waiting, and the menu has to say why.
  it('says the program is still open when it does not close, until it does', async () => {
    const { hook, api, applied } = setup()
    vi.mocked(api.dj.quitProgram).mockResolvedValue(false)
    await act(async () => expect(await hook.result.current.closeProgram?.()).toBe(false))
    expect(hook.result.current.stillOpen).toBe(true)
    act(() => applied(LANDED))
    expect(hook.result.current.stillOpen).toBe(false)
  })

  // Said of the next change that waits, it would answer a press nobody made.
  it.each([
    ['discarded', async (t: ReturnType<typeof setup>) => t.hook.result.current.discard()],
    ['emptied', async (t: ReturnType<typeof setup>) => t.changed(EMPTY)],
  ])('forgets that the program stayed open once what waited is %s', async (_how, end) => {
    const t = setup({ running: async () => true })
    await waitFor(() => expect(t.hook.result.current.state).toEqual(WAITING))
    vi.mocked(t.api.dj.quitProgram).mockResolvedValue(false)
    await act(async () => void (await t.hook.result.current.closeProgram?.()))
    expect(t.hook.result.current.stillOpen).toBe(true)
    await act(() => end(t))
    act(() => t.changed(WAITING))
    expect(t.hook.result.current.stillOpen).toBe(false)
  })

  it('says that the program is open once, though the press is also a save that waits', async () => {
    const later = vi.fn()
    const off = onAppliesLater(later)
    const { hook, api, line } = setup()
    vi.mocked(api.dj.askToApply).mockResolvedValue({ rekordbox: 'later' })
    await act(async () => void (await hook.result.current.applyNow()))
    off()
    expect(later).not.toHaveBeenCalled()
    expect(line.announce).toHaveBeenCalledExactlyOnceWith('rekordbox is still open')
  })

  // The program opened between the question and the write. A menu that goes away says it is in.
  it.each(['cancelled', 'rekordbox-running'] as const)(
    'keeps the menu and says why when the write is told %s',
    async (refused) => {
      const { hook, line } = setup({
        applyCueQueue: async () => ({ refused }),
        running: async () => true,
      })
      await act(async () => expect(await hook.result.current.applyNow()).toBe(false))
      expect(hook.result.current.stillOpen).toBe(true)
      expect(hook.result.current.notices).toEqual([])
      expect(line.announce).toHaveBeenCalledExactlyOnceWith('rekordbox is still open')
    },
  )

  it('says what went in and that the rest waits when the program opens halfway', async () => {
    const { hook, line } = setup({
      applyCueQueue: async () => ({ ...LANDED, rest: 'cancelled' }),
      running: async () => true,
    })
    await act(async () => expect(await hook.result.current.applyNow()).toBe(false))
    expect(line.say).toHaveBeenCalledWith(done('Done in rekordbox · 1 track'))
    expect(hook.result.current.stillOpen).toBe(true)
    expect(hook.result.current.notices).toEqual([])
  })

  // Serato waits for a file that is being converted with the program closed. Said nothing, the
  // press looks like one that did not land.
  it('says that it still waits when that is not for an open program, until it is written', async () => {
    const { hook, line, applied } = setup({
      applyCueQueue: async () => ({ refused: 'cancelled' }),
      running: async () => false,
    })
    await act(async () => expect(await hook.result.current.applyNow()).toBe(false))
    expect(hook.result.current.stillOpen).toBe(false)
    expect(hook.result.current.stillWaits).toBe(true)
    expect(line.announce).toHaveBeenCalledExactlyOnceWith('Not saved yet, still waiting')
    act(() => applied(LANDED))
    expect(hook.result.current.stillWaits).toBe(false)
  })

  it('closes the menu when there was nothing to write', async () => {
    const { hook } = setup({ applyCueQueue: async () => null })
    await act(async () => expect(await hook.result.current.applyNow()).toBe(true))
  })

  it('offers to close only the programs Surco can close', () => {
    const offers = Object.fromEntries(
      Object.entries(PROGRAM_QUEUES).map(([p, { source }]) => [p, !!source.quit]),
    )
    expect(offers).toEqual({
      rekordbox: true,
      traktor: true,
      engine: true,
      serato: false,
      virtualdj: false,
    })
  })

  const LEFT = {
    tracks: 1,
    changes: 0,
    notices: [{ code: 'cues-changed' as const, track: 'Tengo' }],
    written: [],
  }

  // rekordbox can close twice while the DJ looks elsewhere: the second result would take away
  // the only word about the cues the first one left out.
  it('keeps what each closing left out until it is closed by hand, and then only that one', () => {
    const { hook, applied } = setup()
    act(() => applied(LEFT))
    act(() => applied({ ...LEFT, notices: [{ code: 'cues-changed', track: 'Oxia' }] }))
    act(() => applied({ tracks: 2, changes: 0, notices: [], written: [] }))
    const [first, second] = hook.result.current.notices
    expect(first.rows[0].sub).toContain('Tengo')
    act(() => hook.result.current.closeNotice(first.key))
    expect(hook.result.current.notices).toEqual([second])
  })

  // Told here too, one refusal would be heard twice and have two rows in Activity.
  it('leaves to one failure what went in before rekordbox was left on hold, and keeps it in the pill', () => {
    const { hook, line, applied } = setup()
    const unknown = vi.fn()
    const stop = onUnknown(unknown)
    act(() => applied({ ...LANDED, tracks: 300, rest: 'write-unknown' }))
    expect(hook.result.current.notices).toMatchObject([{ why: 'Done in rekordbox · 300 tracks' }])
    expect(unknown).toHaveBeenCalledExactlyOnceWith('rekordbox', {
      broke: unknownStores('rekordbox'),
      queue: true,
      text: 'Not all saved to rekordbox',
      why: 'Done in rekordbox · 300 tracks',
    })
    act(() => applied({ refused: 'write-unknown' }))
    stop()
    expect(unknown).toHaveBeenLastCalledWith('rekordbox', {
      broke: unknownStores('rekordbox'),
      queue: true,
    })
    expect(line.announce).not.toHaveBeenCalled()
    expect(line.record).not.toHaveBeenCalled()
  })

  // A conversion, a removal or a tag sync that reached a library on hold: the same failure as an
  // edit it turns down, with the steps it was left with, and no second one beside it.
  it('tells a write turned down by the hold as the failure of the library, with its own steps', async () => {
    const files = [{ path: '/rb/master.db', copies: [{ path: '/copies/master.db', at: 1 }] }]
    const broke: BrokenStore[] = [{ store: 'library', files }]
    const { hook, line, issue } = setup({
      cueQueue: async () => ({ tracks: 0, changes: 0, items: [], halted: true, broke }),
    })
    await waitFor(() => expect(hook.result.current.state.halted).toBe(true))
    const unknown = vi.fn()
    const stop = onUnknown(unknown)
    act(() => issue({ blocked: 'write-unknown', ambiguous: [] }))
    stop()
    expect(unknown).toHaveBeenCalledExactlyOnceWith('rekordbox', { broke })
    expect(hook.result.current.notices).toEqual([])
    expect(line.announce).not.toHaveBeenCalled()
  })

  it('says that the DJ asked when writing what is on hold fails again', async () => {
    const { hook } = setup({ applyCueQueue: async () => ({ refused: 'write-unknown' }) })
    const unknown = vi.fn()
    const stop = onUnknown(unknown)
    await act(() => hook.result.current.applyNow())
    stop()
    expect(unknown).toHaveBeenCalledExactlyOnceWith('rekordbox', {
      broke: unknownStores('rekordbox'),
      queue: true,
      asked: true,
    })
  })

  // The pill lets it go once closed, and then nothing would say what was not saved that night.
  it('leaves each refusal in Activity with what it was about, and nothing that only waits', () => {
    const { line, applied } = setup()
    act(() => applied({ refused: 'cancelled' }))
    expect(line.record).not.toHaveBeenCalled()
    act(() => applied({ refused: 'write-failed' }))
    expect(line.record).toHaveBeenCalledExactlyOnceWith({
      text: 'Changes not saved to rekordbox',
      why: 'Its library is as it was',
    })
  })

  it('tells a refusal once however many times the queue is refused', () => {
    const { hook, applied } = setup()
    act(() => applied({ refused: 'backup-failed' }))
    act(() => applied({ refused: 'write-failed' }))
    expect(hook.result.current.notices).toMatchObject([{ why: 'Its library is as it was' }])
  })

  // Left there, it would say that changes which are already in could not be saved.
  it('takes a refusal away once the queue goes in or is discarded', async () => {
    const { hook, applied } = setup()
    act(() => applied({ refused: 'write-failed' }))
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [] }))
    expect(hook.result.current.notices).toEqual([])
    act(() => applied({ refused: 'write-failed' }))
    await act(() => hook.result.current.discard())
    expect(hook.result.current.notices).toEqual([])
  })

  it('keeps the tracks a conversion left on their old file in the program', () => {
    let issue: (i: RekordboxSyncIssue) => void = () => {}
    const { hook, line } = setup({
      onSyncIssue: (cb) => {
        issue = cb
        return () => {}
      },
    })
    act(() => issue({ ambiguous: ['/m/Tengo.aiff'] }))
    expect(hook.result.current.notices).toMatchObject([
      { tone: 'bad', rows: [{ sub: 'Twice in rekordbox · Tengo.aiff' }] },
    ])
    expect(line.announce).toHaveBeenCalledWith(expect.stringContaining('Tengo.aiff'))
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
    const line = lineStub()
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const hook = renderHook(() => useRekordboxQueue(line, vi.fn(), vi.fn(), ENGINE_CUE_QUEUE), {
      wrapper,
    })
    await waitFor(() => expect(hook.result.current.state).toEqual(WAITING))
    expect(engineCueQueueReady).toHaveBeenCalled()
    act(() => applied({ tracks: 1, changes: 0, notices: [], written: [] }))
    expect(line.arrive).toHaveBeenCalledWith(done('Done in Engine DJ · 1 track'))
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
    const hook = renderHook(
      () => useRekordboxQueue(lineStub(), vi.fn(), vi.fn(), ENGINE_CUE_QUEUE),
      {
        wrapper,
      },
    )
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
    const line = lineStub()
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const hook = renderHook(() => useRekordboxQueue(line, vi.fn(), vi.fn(), SERATO_CUE_QUEUE), {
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
    expect(hook.result.current.notices).toMatchObject([
      {
        text: 'Done in Serato · 1 track',
        rows: [
          {
            title: 'Cues of 1 track not saved',
            sub: 'Surco could not write the file · Tengo',
          },
        ],
      },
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
    const hook = renderHook(
      () => useRekordboxQueue(lineStub(), vi.fn(), vi.fn(), SERATO_CUE_QUEUE),
      {
        wrapper,
      },
    )
    await act(() => hook.result.current.applyNow())
    await act(() => hook.result.current.discard())
    expect(applySeratoCueQueue).toHaveBeenCalled()
    expect(discardSeratoCueQueue).toHaveBeenCalled()
    expect(applyRekordboxQueue).not.toHaveBeenCalled()
  })
})
