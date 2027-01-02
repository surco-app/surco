import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  RECORDER_DEFAULTS,
  type RecorderLevels,
  type RecorderOptions,
  type RecorderState,
  type Recording,
} from '../shared/recorder'
import { registerRecorderIpc } from './recorderIpc'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, ...args: unknown[]) => unknown>(),
  sent: [] as [string, unknown][],
  askForMediaAccess: vi.fn(async () => true),
  getMediaAccessStatus: vi.fn(() => 'granted'),
  openExternal: vi.fn(async () => {}),
  trashItem: vi.fn(async () => {}),
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: () => unknown) => electron.handlers.set(channel, handler),
  },
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: { send: (c: string, v: unknown) => electron.sent.push([c, v]) },
      },
      {
        isDestroyed: () => true,
        get webContents(): never {
          throw new TypeError('Object has been destroyed')
        },
      },
    ],
  },
  shell: { openExternal: electron.openExternal, trashItem: electron.trashItem },
  systemPreferences: {
    askForMediaAccess: electron.askForMediaAccess,
    getMediaAccessStatus: electron.getMediaAccessStatus,
  },
}))

const releaseMediaFile = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('./mediaStreams', () => ({ releaseMediaFile }))
const renameWithRetry = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('./renameRetry', () => ({ renameWithRetry }))

// A surco-rec with one input, silent and for ever listening. It records nothing but says it did.
const FAKE_REC = `
const say = (o) => console.log(JSON.stringify(o))
if (process.argv[2] === 'list') {
  say({ event: 'devices', devices: [{ id: 'mixer', name: 'V10', channels: 12, rate: 44100, rates: [44100], default: true }] })
} else {
  say({ event: 'listening', channels: 12, rate: 44100 })
  const beat = setInterval(() => say({ event: 'levels', peaks: Array(12).fill(0), frames: 0, clips: 0 }), 20)
  process.stdin.on('end', () => clearInterval(beat)).on('data', (lines) => {
    for (const line of String(lines).trim().split('\\n')) {
      const { cmd, path } = JSON.parse(line)
      if (cmd === 'record') say({ event: 'recording', path: (globalThis.path = path), rate: 44100 })
      if (cmd === 'stop') say({ event: 'stopped', why: 'asked', path: globalThis.path, rate: 44100, frames: 44100, bits: 24, peak: 0.5, clips: 0, lost: 0, overloads: 0 })
    }
  })
}
`

function setup(platform: NodeJS.Platform = 'darwin') {
  const dir = mkdtempSync(join(tmpdir(), 'surco-rec-ipc-'))
  const script = join(dir, 'rec.cjs')
  writeFileSync(script, FAKE_REC)
  let options: RecorderOptions = RECORDER_DEFAULTS
  const pickFolder = vi.fn(async (): Promise<string | null> => null)
  const allowMedia = vi.fn()
  const recorder = registerRecorderIpc({
    platform,
    command: () => ({ file: process.execPath, prefixArgs: [script] }),
    folder: () => join(dir, 'Surco Recordings'),
    userData: dir,
    savedInput: () => undefined,
    saveInput: () => {},
    savedOptions: () => options,
    saveOptions: (next) => {
      options = next
    },
    pickFolder,
    allowMedia,
    keepAwake: { hold: (work) => work(() => {}) },
  })
  const call = (channel: string, ...args: unknown[]): unknown =>
    electron.handlers.get(channel)?.({}, ...args)
  return { recorder, call, pickFolder, allowMedia }
}

beforeEach(() => {
  electron.handlers.clear()
  electron.sent.length = 0
  vi.clearAllMocks()
})

const listening = (): Promise<unknown> =>
  vi.waitFor(() => {
    const states = electron.sent.filter(([c]) => c === 'recorder:state')
    expect((states[states.length - 1]?.[1] as RecorderState)?.phase).toBe('listening')
  }, 5000)

describe('registerRecorderIpc', () => {
  // macOS shows its question once: asked at launch, it would come with no reason in sight.
  it('asks for the microphone only when the recorder is opened', async () => {
    const { recorder, call } = setup()
    expect(call('recorder:state')).toMatchObject({ supported: true, phase: 'off' })
    call('recorder:pending')
    expect(electron.askForMediaAccess).not.toHaveBeenCalled()
    await call('recorder:open')
    expect(electron.askForMediaAccess).toHaveBeenCalledWith('microphone')
    await listening()
    await recorder.close()
  })

  it('tells the page the state and the levels on a channel each', async () => {
    const { recorder, call } = setup()
    await call('recorder:open')
    await listening()
    await vi.waitFor(() =>
      expect(electron.sent.filter(([c]) => c === 'recorder:levels').length).toBeGreaterThan(5),
    )
    const level = electron.sent.find(([c]) => c === 'recorder:levels')?.[1] as RecorderLevels
    expect(level.peaks).toHaveLength(12)
    expect(electron.sent.filter(([c]) => c === 'recorder:state').length).toBeLessThan(5)
    await call('recorder:close')
    expect(recorder.state().phase).toBe('off')
  })

  // The page can only play and draw files it was given, and this one is not in the list yet.
  it('lets the page hear a recording as soon as it is finished', async () => {
    const { recorder, call, allowMedia } = setup()
    await call('recorder:open')
    await listening()
    await call('recorder:start')
    await call('recorder:stop')
    const { recording } = recorder.state()
    expect(recording?.path).toMatch(/\.wav$/)
    expect(allowMedia).toHaveBeenCalledWith(recording?.path)
    await recorder.close()
  })

  // The page goes on with the file under its new name, which nobody had given it.
  it('tells the page a name that came late, and lets it read the file there', async () => {
    const { recorder, call, allowMedia } = setup()
    await call('recorder:open')
    await listening()
    await call('recorder:start')
    await call('recorder:stop')
    const { path } = recorder.state().recording as Recording
    let land = (): void => {}
    renameWithRetry.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          land = resolve
        }),
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const keeping = call('recorder:keep', 'Late')
    await vi.waitFor(() => expect(renameWithRetry).toHaveBeenCalled())
    await vi.advanceTimersByTimeAsync(5000)
    vi.useRealTimers()
    expect(await keeping).toBe(path)
    const to = join(dirname(path), 'Late.wav')
    expect(allowMedia).not.toHaveBeenCalledWith(to)
    land()
    await vi.waitFor(() =>
      expect(electron.sent).toContainEqual(['recorder:news', { what: 'named', path, to }]),
    )
    expect(allowMedia).toHaveBeenCalledWith(to)
    await recorder.close()
  })

  // Surco may have been playing it a moment ago, and Windows moves no file that is open.
  it('lets go of a recording before it goes to the trash', async () => {
    const { recorder, call } = setup()
    await call('recorder:open')
    await listening()
    await call('recorder:start')
    await call('recorder:stop')
    const path = recorder.state().recording?.path
    let released: unknown[] = []
    electron.trashItem.mockImplementationOnce(async () => {
      released = releaseMediaFile.mock.calls.flat()
    })
    await call('recorder:discard')
    expect(electron.trashItem).toHaveBeenCalledExactlyOnceWith(path)
    expect(released).toEqual([path])
    await recorder.close()
  })

  // Windows has no question to ask, only a switch in its settings that can be off.
  it('reads the switch of Windows instead of asking', async () => {
    electron.getMediaAccessStatus.mockReturnValueOnce('denied')
    const { recorder, call } = setup('win32')
    await call('recorder:open')
    expect(electron.askForMediaAccess).not.toHaveBeenCalled()
    expect(recorder.state().problem).toBe('permission')
  })

  it('opens the page of the system settings where the microphone is allowed', async () => {
    await setup().call('recorder:openPrivacy')
    expect(electron.openExternal).toHaveBeenLastCalledWith(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    )
    await setup('win32').call('recorder:openPrivacy')
    expect(electron.openExternal).toHaveBeenLastCalledWith('ms-settings:privacy-microphone')
  })

  it('forgets a recording of an earlier run once the page says it has it', () => {
    const { recorder, call } = setup()
    const settle = vi.spyOn(recorder, 'settle')
    call('recorder:settle', '/m/take.wav', '/m/take.aiff')
    expect(settle).toHaveBeenCalledWith('/m/take.wav', '/m/take.aiff')
  })

  it('keeps the folder picked in the dialog of the system, and the one of before when it is cancelled', async () => {
    const { recorder, call, pickFolder } = setup()
    pickFolder.mockResolvedValueOnce('/Volumes/Crates')
    await call('recorder:pickFolder')
    expect(recorder.state().options.folder).toBe('/Volumes/Crates')
    await call('recorder:pickFolder')
    expect(recorder.state().options.folder).toBe('/Volumes/Crates')
    await call('recorder:setOptions', { folder: null })
    expect(recorder.state().options.folder).toBeNull()
  })

  it('is not there on Linux', async () => {
    const { recorder, call } = setup('linux')
    await call('recorder:open')
    expect(recorder.state()).toMatchObject({ supported: false, phase: 'off' })
  })
})

// A page that reloads, dies or closes sends no close, and the microphone light would stay on.
describe('recorder wiring in index.ts', () => {
  const source = readFileSync(join(__dirname, 'index.ts'), 'utf-8')

  it('stops listening when the page that opened it goes', () => {
    expect(source).toContain('const letRecorderGo = (): void => void recorder?.close()')
    expect(source).toContain("win.on('closed', letRecorderGo)")
    expect(source).toContain("win.webContents.on('render-process-gone', letRecorderGo)")
    expect(source).toContain("win.webContents.on('did-start-loading', letRecorderGo)")
  })
})
