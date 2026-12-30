import { describe, expect, it, vi } from 'vitest'
import {
  DJ_CONFIRM_CLOSE,
  DJ_CONFIRM_CLOSE_REPLY,
  DJ_CONFIRM_CLOSE_SEEN,
  DJ_CONFIRM_CLOSE_WITHDRAWN,
  DJ_CUE_QUEUE_APPLIED,
  DJ_CUE_QUEUE_CHANGED,
  DJ_REKORDBOX_AWAITING_CHANGED,
  DJ_SYNC_ISSUE,
} from '../shared/djApi'
import { createDjApi } from './dj'

const OLD_READ_METHODS = [
  'rekordboxAvailable',
  'loadRekordboxTree',
  'rekordboxRecentCount',
  'rekordboxTrackCount',
  'loadRekordboxPlaylist',
  'rekordboxMembership',
  'loadRekordboxCollection',
  'engineAvailable',
  'loadEngineTree',
  'engineRecentCount',
  'engineTrackCount',
  'loadEnginePlaylist',
  'engineMembership',
  'traktorAvailable',
  'loadTraktorTree',
  'traktorRecentCount',
  'traktorTrackCount',
  'loadTraktorPlaylist',
  'traktorMembership',
  'loadTraktorCollection',
  'seratoAvailable',
  'loadSeratoTree',
  'seratoRecentCount',
  'seratoTrackCount',
  'loadSeratoPlaylist',
  'seratoMembership',
  'loadSeratoCollection',
]

const OLD_EDIT_METHODS = [
  'editRekordboxPlaylist',
  'editTraktorPlaylist',
  'editSeratoPlaylist',
  'rekordboxHasSeparator',
  'traktorHasSeparator',
]

const OLD_QUEUE_METHODS = ['rekordbox', 'engine', 'traktor', 'serato'].flatMap((p) => {
  const P = p[0].toUpperCase() + p.slice(1)
  const stem = p === 'rekordbox' ? `${P}Queue` : `${P}CueQueue`
  const lower = p === 'rekordbox' ? 'rekordboxQueue' : `${p}CueQueue`
  return [
    lower,
    `apply${stem}`,
    `discard${stem}`,
    `${lower}Ready`,
    `on${stem}Changed`,
    `on${stem}Applied`,
  ]
})

const OLD_PROGRAM_METHODS = [
  'exportRekordbox',
  'exportTraktor',
  'exportSerato',
  'pickEngineLibraryDir',
  'pickTraktorNmlPath',
  'pickRekordboxDbPath',
  'seratoRunning',
  'onRekordboxSyncIssue',
  'onEngineSyncIssue',
]

function fakeIpc() {
  return {
    invoke: vi.fn(async () => undefined),
    on: vi.fn(),
    removeListener: vi.fn(),
    send: vi.fn(),
  }
}

describe('createDjApi', () => {
  it.each([
    ['available', 'dj:available', []],
    ['tree', 'dj:tree', []],
    ['recentCount', 'dj:recentCount', []],
    ['trackCount', 'dj:trackCount', []],
    ['playlist', 'dj:playlist', ['p1']],
    ['membership', 'dj:membership', [['/m/a.wav']]],
    ['collection', 'dj:collection', []],
    ['matching', 'dj:matching', []],
    ['playYears', 'dj:playYears', []],
    ['playedTogether', 'dj:playedTogether', [['p1']]],
    ['editPlaylist', 'dj:editPlaylist', [{ kind: 'delete', playlistId: 'p' }, 'Friday']],
    ['hasSeparator', 'dj:hasSeparator', []],
    ['match', 'dj:match', ['add', ['1', '2'], 'x']],
    ['matchAll', 'dj:matchAll', ['remove', [{ pair: ['1', '2'], label: 'x' }]]],
    ['cueQueue', 'dj:cueQueue', []],
    ['applyCueQueue', 'dj:applyCueQueue', []],
    ['discardCueQueue', 'dj:discardCueQueue', []],
    ['withdrawEdits', 'dj:withdrawEdits', [['op1']]],
    ['cueQueueReady', 'dj:cueQueueReady', []],
    ['exportCollection', 'dj:exportCollection', ['<xml/>']],
    ['pickLibraryPath', 'dj:pickLibraryPath', []],
    ['running', 'dj:running', []],
  ] as const)(
    'invokes the shared channel with the program first for %s, so one channel serves every program',
    async (op, channel, rest) => {
      const ipc = fakeIpc()
      const api = createDjApi(ipc)
      const call = api[op] as (...a: unknown[]) => Promise<unknown>
      await call('serato', ...rest)
      expect(ipc.invoke).toHaveBeenCalledWith(channel, 'serato', ...rest)
    },
  )

  it('sends every program in one call to its own channel, so the main process can ask them in order', async () => {
    const ipc = fakeIpc()
    await createDjApi(ipc).askToApply(['traktor', 'serato'])
    expect(ipc.invoke).toHaveBeenCalledWith('dj:ask-to-apply', ['traktor', 'serato'])
  })

  it('asks the main process to close the program, so a waiting change can be applied without leaving Surco', async () => {
    const ipc = fakeIpc()
    await createDjApi(ipc).quitProgram('rekordbox')
    expect(ipc.invoke).toHaveBeenCalledWith('dj:quit-program', 'rekordbox')
  })

  it('asks the main process to open rekordbox, so the DJ can analyse what Surco added without leaving Surco', async () => {
    const ipc = fakeIpc()
    await createDjApi(ipc).openRekordbox()
    expect(ipc.invoke).toHaveBeenCalledWith('dj:open-rekordbox')
  })

  it("hands the main process's close question to the renderer and stops after unsubscribing, so a closed dialog never answers twice", () => {
    const ipc = fakeIpc()
    const cb = vi.fn()
    const off = createDjApi(ipc).onConfirmClose(cb)
    const [channel, listener] = ipc.on.mock.calls[0]
    expect(channel).toBe(DJ_CONFIRM_CLOSE)
    const question = { id: 3, title: 't', message: 'm', confirmLabel: 'c', cancelLabel: 'x' }
    listener({}, question)
    expect(cb).toHaveBeenCalledWith(question)
    off()
    expect(ipc.removeListener).toHaveBeenCalledWith(DJ_CONFIRM_CLOSE, listener)
  })

  // Only a mounted dialog listens, so the main process learns the page can show the question
  // and does not fall back to the native one.
  it('tells the main process the question arrived only while a dialog listens for it', () => {
    const ipc = fakeIpc()
    const off = createDjApi(ipc).onConfirmClose(vi.fn())
    const [, listener] = ipc.on.mock.calls[0]
    listener({}, { id: 3, title: 't', message: 'm', confirmLabel: 'c', cancelLabel: 'x' })
    expect(ipc.send).toHaveBeenCalledWith(DJ_CONFIRM_CLOSE_SEEN, 3)
    off()
  })

  it('hands the renderer a question the main process took back, so the dialog stops asking it', () => {
    const ipc = fakeIpc()
    const cb = vi.fn()
    const off = createDjApi(ipc).onConfirmCloseWithdrawn(cb)
    const [channel, listener] = ipc.on.mock.calls[0]
    expect(channel).toBe(DJ_CONFIRM_CLOSE_WITHDRAWN)
    listener({}, 3)
    expect(cb).toHaveBeenCalledWith(3)
    off()
    expect(ipc.removeListener).toHaveBeenCalledWith(DJ_CONFIRM_CLOSE_WITHDRAWN, listener)
  })

  it('sends the answer back with the question id, so the main process resumes the write that asked', () => {
    const ipc = fakeIpc()
    createDjApi(ipc).answerConfirmClose(3, true)
    expect(ipc.send).toHaveBeenCalledWith(DJ_CONFIRM_CLOSE_REPLY, 3, true)
  })
})

describe.each([
  ['onCueQueueChanged', DJ_CUE_QUEUE_CHANGED],
  ['onCueQueueApplied', DJ_CUE_QUEUE_APPLIED],
  ['onSyncIssue', DJ_SYNC_ISSUE],
] as const)('%s', (op, channel) => {
  function subscribed() {
    const listeners = new Set<(e: unknown, p: unknown) => void>()
    const ipc = {
      invoke: vi.fn(async () => undefined),
      on: vi.fn((ch: string, l: (e: unknown, p: unknown) => void) => {
        if (ch === channel) listeners.add(l)
      }),
      removeListener: vi.fn((_ch: string, l: (e: unknown, p: unknown) => void) => {
        listeners.delete(l)
      }),
    }
    const api = createDjApi(ipc as unknown as Parameters<typeof createDjApi>[0])
    const emit = (payload: unknown) => {
      for (const listener of [...listeners]) listener({}, payload)
    }
    return { ipc, api, emit }
  }

  it('delivers a queue event only to listeners of its program, so one program never repaints another pill', () => {
    const { api, emit } = subscribed()
    const serato = vi.fn()
    const engine = vi.fn()
    api[op]('serato', serato)
    api[op]('engine', engine)
    const value = { tracks: 1, changes: 0, items: [] }
    emit({ program: 'engine', value })
    expect(engine).toHaveBeenCalledWith(value)
    expect(serato).not.toHaveBeenCalled()
  })

  it('stops delivering after the returned unsubscribe', () => {
    const { ipc, api, emit } = subscribed()
    const cb = vi.fn()
    const off = api[op]('traktor', cb)
    const listener = ipc.on.mock.calls[0][1]
    off()
    expect(ipc.removeListener).toHaveBeenCalledWith(channel, listener)
    emit({ program: 'traktor', value: {} })
    expect(cb).not.toHaveBeenCalled()
  })
})

describe('rekordbox awaiting', () => {
  it('asks the main process for the tracks waiting on rekordbox', async () => {
    const waiting = { tracks: 2, withCues: 1, paths: ['/m/a.wav', '/m/b.wav'] }
    const ipc = { invoke: vi.fn(async () => waiting), on: vi.fn(), removeListener: vi.fn() }
    const api = createDjApi(ipc as unknown as Parameters<typeof createDjApi>[0])
    expect(await api.rekordboxAwaiting()).toBe(waiting)
    expect(ipc.invoke).toHaveBeenCalledWith('dj:rekordboxAwaiting')
  })

  it('hands the renderer each new state and stops after the returned unsubscribe, so the pill follows the list', () => {
    const ipc = { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() }
    const api = createDjApi(ipc as unknown as Parameters<typeof createDjApi>[0])
    const cb = vi.fn()
    const off = api.onRekordboxAwaitingChanged(cb)
    const [channel, listener] = ipc.on.mock.calls[0]
    expect(channel).toBe(DJ_REKORDBOX_AWAITING_CHANGED)
    const state = { tracks: 1, withCues: 0, paths: ['/m/a.wav'] }
    listener({}, state)
    expect(cb).toHaveBeenCalledWith(state)
    off()
    expect(ipc.removeListener).toHaveBeenCalledWith(channel, listener)
  })
})

describe('the preload bridge', () => {
  it('no longer exposes the per-program read methods, so nothing can reach a channel main stopped serving', async () => {
    vi.resetModules()
    const exposed = vi.fn()
    vi.doMock('electron', () => ({
      contextBridge: { exposeInMainWorld: exposed },
      ipcRenderer: {
        invoke: vi.fn(),
        on: vi.fn(),
        removeListener: vi.fn(),
        send: vi.fn(),
        sendSync: vi.fn(() => '0.0.0'),
      },
      webUtils: { getPathForFile: vi.fn() },
    }))
    await import('./index')
    const api = exposed.mock.calls[0][1] as Record<string, unknown>
    expect(Object.keys(api).filter((k) => OLD_READ_METHODS.includes(k))).toEqual([])
    expect(Object.keys(api).filter((k) => OLD_EDIT_METHODS.includes(k))).toEqual([])
    expect(Object.keys(api).filter((k) => OLD_QUEUE_METHODS.includes(k))).toEqual([])
    expect(Object.keys(api).filter((k) => OLD_PROGRAM_METHODS.includes(k))).toEqual([])
    expect(typeof api.dj).toBe('object')
    vi.doUnmock('electron')
  })
})
